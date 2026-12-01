const crypto = require('node:crypto');
const { toPlain, toPlainList, runInTransaction } = require('../db/database');
const { dispatchNotification } = require('./notifications');
const { recordAudit } = require('./audit');

function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function generateTransactionId() {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `TXN-${stamp}-${rand}`;
}

/**
 * Verified Refurbisher or Recycler submits an offer on an approved listing (FR-6.2, FR-7.2).
 */
function submitOffer(db, buyer, listingId, { offer_amount, remarks = '', expected_pickup_datetime }) {
  if (!['refurbisher', 'recycler'].includes(buyer.role)) {
    throw httpError('Only verified Refurbishers or Recyclers can submit offers.', 403);
  }
  const listing = toPlain(db.prepare('SELECT * FROM listings WHERE listing_id = ?').get(Number(listingId)));
  if (!listing) {
    throw httpError('Listing not found.', 404);
  }
  if (listing.status !== 'approved') {
    throw httpError('Offers can only be submitted on approved marketplace listings.', 400);
  }

  const amount = Number(offer_amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw httpError('Offer amount must be a positive number.', 400);
  }
  if (!expected_pickup_datetime || !String(expected_pickup_datetime).trim()) {
    throw httpError('Expected pickup date/time is required.', 400);
  }

  return runInTransaction(db, () => {
    const info = db
      .prepare(
        `INSERT INTO offers (listing_id, buyer_id, offer_amount, remarks, expected_pickup_datetime, status)
         VALUES (?, ?, ?, ?, ?, 'pending')`
      )
      .run(
        listing.listing_id,
        buyer.user_id,
        amount,
        remarks ? remarks.trim() : null,
        String(expected_pickup_datetime).trim()
      );

    const offerId = Number(info.lastInsertRowid);

    // FR-10.3: Notify seller about new offer
    dispatchNotification(db, {
      userId: listing.seller_id,
      eventType: 'new_offer_received',
      title: 'New Offer Received on Your Listing',
      message: `${buyer.name} (${buyer.role}) offered ₹${amount.toFixed(2)} for "${listing.brand_name} ${listing.item_type}" with pickup on ${expected_pickup_datetime}.`,
      channels: ['in_app', 'email'],
      relatedEntityType: 'offer',
      relatedEntityId: offerId
    });

    recordAudit(db, {
      actorId: buyer.user_id,
      action: 'OFFER_SUBMITTED',
      entityType: 'offer',
      entityId: offerId,
      details: { listing_id: listing.listing_id, offer_amount: amount }
    });

    return toPlain(
      db
        .prepare(
          `SELECT o.*, u.name AS buyer_name, u.role AS buyer_role, u.company_name AS buyer_company, u.certification_id AS buyer_certification
           FROM offers o
           JOIN users u ON u.user_id = o.buyer_id
           WHERE o.offer_id = ?`
        )
        .get(offerId)
    );
  });
}

/**
 * Lists offers for a specific listing (Seller sees all offers to compare; Buyer sees own offers; Admin sees all).
 */
function listListingOffers(db, listingId, user) {
  const listing = toPlain(db.prepare('SELECT * FROM listings WHERE listing_id = ?').get(Number(listingId)));
  if (!listing) throw httpError('Listing not found.', 404);

  if (user.role === 'seller' && listing.seller_id !== user.user_id) {
    throw httpError('You can only view offers on your own listings.', 403);
  }

  let sql = `
    SELECT o.*, u.name AS buyer_name, u.role AS buyer_role, u.company_name AS buyer_company,
           u.certification_id AS buyer_certification, u.phone AS buyer_phone, u.service_area AS buyer_service_area
    FROM offers o
    JOIN users u ON u.user_id = o.buyer_id
    WHERE o.listing_id = ?
  `;
  const params = [listing.listing_id];

  if (user.role === 'refurbisher' || user.role === 'recycler') {
    sql += ' AND o.buyer_id = ?';
    params.push(user.user_id);
  }
  sql += ' ORDER BY o.offer_amount DESC, o.offer_id ASC';

  return toPlainList(db.prepare(sql).all(...params));
}

function listBuyerOffers(db, buyerId) {
  const rows = db
    .prepare(
      `SELECT o.*, l.item_type, l.brand_name, l.approved_base_price, l.pickup_location, l.status AS listing_status,
              u.name AS seller_name
       FROM offers o
       JOIN listings l ON l.listing_id = o.listing_id
       JOIN users u ON u.user_id = l.seller_id
       WHERE o.buyer_id = ?
       ORDER BY o.offer_id DESC`
    )
    .all(buyerId);
  return toPlainList(rows);
}

/**
 * Seller accepts a preferred offer (FR-4.5).
 * Automatically creates a unique Transaction (FR-6.3, FR-7.3, FR-9.2) and Pickup schedule,
 * declines competing pending offers, and notifies all relevant parties (FR-10.4).
 */
function acceptOffer(db, sellerId, offerId) {
  const offer = toPlain(
    db
      .prepare(
        `SELECT o.*, l.seller_id, l.status AS listing_status, l.item_type, l.brand_name, l.pickup_location
         FROM offers o
         JOIN listings l ON l.listing_id = o.listing_id
         WHERE o.offer_id = ?`
      )
      .get(Number(offerId))
  );

  if (!offer) throw httpError('Offer not found.', 404);
  if (offer.seller_id !== sellerId) {
    throw httpError('Only the listing owner can accept an offer.', 403);
  }
  if (offer.listing_status !== 'approved') {
    throw httpError(`Cannot accept offer because listing is in "${offer.listing_status}" status.`, 400);
  }
  if (offer.status !== 'pending') {
    throw httpError(`Offer is already "${offer.status}".`, 400);
  }

  return runInTransaction(db, () => {
    db.prepare(`UPDATE offers SET status = 'accepted', updated_at = datetime('now') WHERE offer_id = ?`).run(
      offer.offer_id
    );

    const declinedOffers = toPlainList(
      db
        .prepare(`SELECT offer_id, buyer_id FROM offers WHERE listing_id = ? AND offer_id != ? AND status = 'pending'`)
        .all(offer.listing_id, offer.offer_id)
    );

    db.prepare(
      `UPDATE offers SET status = 'declined', updated_at = datetime('now')
       WHERE listing_id = ? AND offer_id != ? AND status = 'pending'`
    ).run(offer.listing_id, offer.offer_id);

    db.prepare(`UPDATE listings SET status = 'offer_accepted', updated_at = datetime('now') WHERE listing_id = ?`).run(
      offer.listing_id
    );

    const transactionId = generateTransactionId();
    db.prepare(
      `INSERT INTO transactions (transaction_id, listing_id, accepted_offer_id, seller_id, buyer_id, amount, status)
       VALUES (?, ?, ?, ?, ?, ?, 'initiated')`
    ).run(transactionId, offer.listing_id, offer.offer_id, sellerId, offer.buyer_id, offer.offer_amount);

    db.prepare(
      `INSERT INTO pickups (transaction_id, location, scheduled_datetime, pickup_status)
       VALUES (?, ?, ?, 'scheduled')`
    ).run(transactionId, offer.pickup_location, offer.expected_pickup_datetime);

    // FR-10.4: Notify accepted buyer
    dispatchNotification(db, {
      userId: offer.buyer_id,
      eventType: 'offer_accepted',
      title: 'Your Offer Was Accepted!',
      message: `Your offer of ₹${offer.offer_amount.toFixed(2)} for "${offer.brand_name} ${offer.item_type}" was accepted. Transaction ${transactionId} has been created; please complete payment and confirm pickup.`,
      channels: ['in_app', 'email', 'sms'],
      relatedEntityType: 'transaction',
      relatedEntityId: transactionId
    });

    // Notify declined buyers
    for (const declined of declinedOffers) {
      dispatchNotification(db, {
        userId: declined.buyer_id,
        eventType: 'offer_declined',
        title: 'Offer Not Selected',
        message: `Another offer was selected for "${offer.brand_name} ${offer.item_type}".`,
        channels: ['in_app', 'email'],
        relatedEntityType: 'listing',
        relatedEntityId: offer.listing_id
      });
    }

    // Notify seller of transaction creation
    dispatchNotification(db, {
      userId: sellerId,
      eventType: 'transaction_created',
      title: 'Transaction Created',
      message: `Transaction ${transactionId} (₹${offer.offer_amount.toFixed(2)}) created for "${offer.brand_name} ${offer.item_type}".`,
      channels: ['in_app', 'email'],
      relatedEntityType: 'transaction',
      relatedEntityId: transactionId
    });

    recordAudit(db, {
      actorId: sellerId,
      action: 'OFFER_ACCEPTED',
      entityType: 'transaction',
      entityId: transactionId,
      details: { offer_id: offer.offer_id, listing_id: offer.listing_id, amount: offer.offer_amount }
    });

    const txn = toPlain(db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(transactionId));
    return txn;
  });
}

module.exports = {
  submitOffer,
  listListingOffers,
  listBuyerOffers,
  acceptOffer
};
