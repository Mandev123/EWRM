const { toPlain, toPlainList, runInTransaction } = require('../db/database');
const { dispatchNotification } = require('./notifications');
const { recordAudit } = require('./audit');
const { hydrateListing } = require('./listings');

function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

/**
 * Administrator reviews item condition/specifications and approves or rejects valuation (FR-8.1, FR-8.2).
 * Approved listings are published to the marketplace and relevant verified buyers are notified (FR-10.2).
 */
function reviewListingValuation(db, adminId, listingId, { decision, approved_base_price, remarks = '' }) {
  if (!['approved', 'rejected'].includes(decision)) {
    throw httpError('Decision must be "approved" or "rejected".', 400);
  }

  const listing = toPlain(db.prepare('SELECT * FROM listings WHERE listing_id = ?').get(Number(listingId)));
  if (!listing) {
    throw httpError('Listing not found.', 404);
  }
  if (!['pending_valuation', 'approved', 'valuation_rejected'].includes(listing.status)) {
    throw httpError(`Cannot valuate listing in "${listing.status}" status.`, 400);
  }

  let finalPrice = null;
  if (decision === 'approved') {
    finalPrice = Number(approved_base_price);
    if (!Number.isFinite(finalPrice) || finalPrice <= 0) {
      throw httpError('Approved base price must be greater than zero.', 400);
    }
  }

  return runInTransaction(db, () => {
    db.prepare(
      `INSERT INTO valuations (listing_id, admin_id, approved_base_price, review_status, remarks)
       VALUES (?, ?, ?, ?, ?)`
    ).run(listing.listing_id, adminId, finalPrice, decision, remarks ? remarks.trim() : null);

    const nextStatus = decision === 'approved' ? 'approved' : 'valuation_rejected';
    db.prepare(
      `UPDATE listings
       SET approved_base_price = ?, status = ?, updated_at = datetime('now')
       WHERE listing_id = ?`
    ).run(finalPrice, nextStatus, listing.listing_id);

    // Notify seller about valuation decision
    dispatchNotification(db, {
      userId: listing.seller_id,
      eventType: decision === 'approved' ? 'valuation_approved' : 'valuation_rejected',
      title: decision === 'approved' ? 'E-Waste Valuation Approved' : 'E-Waste Valuation Rejected',
      message:
        decision === 'approved'
          ? `Your listing "${listing.brand_name} ${listing.item_type}" was approved with a base price of ₹${finalPrice.toFixed(2)} and is now live in the marketplace.`
          : `Your listing "${listing.brand_name} ${listing.item_type}" was not approved.${remarks ? ` Remarks: ${remarks}` : ''}`,
      channels: ['in_app', 'email'],
      relatedEntityType: 'listing',
      relatedEntityId: listing.listing_id
    });

    // FR-10.2: Notify verified buyers (refurbishers & recyclers) about relevant new listings
    if (decision === 'approved') {
      const buyers = toPlainList(
        db
          .prepare(
            `SELECT user_id, role, service_area FROM users
             WHERE role IN ('refurbisher', 'recycler') AND verification_status = 'verified'`
          )
          .all()
      );
      for (const buyer of buyers) {
        dispatchNotification(db, {
          userId: buyer.user_id,
          eventType: 'relevant_listing_published',
          title: 'New Valuated E-Waste Listing Available',
          message: `${listing.brand_name} ${listing.item_type} (Qty: ${listing.quantity}, Base Price: ₹${finalPrice.toFixed(2)}) in ${listing.pickup_location} is now open for offers.`,
          channels: ['in_app', 'email'],
          relatedEntityType: 'listing',
          relatedEntityId: listing.listing_id
        });
      }
    }

    recordAudit(db, {
      actorId: adminId,
      action: decision === 'approved' ? 'VALUATION_APPROVED' : 'VALUATION_REJECTED',
      entityType: 'listing',
      entityId: listing.listing_id,
      details: { approved_base_price: finalPrice, remarks }
    });

    const updated = toPlain(
      db
        .prepare(
          `SELECT l.*, u.name AS seller_name, u.company_name AS seller_company
           FROM listings l JOIN users u ON u.user_id = l.seller_id
           WHERE l.listing_id = ?`
        )
        .get(listing.listing_id)
    );
    return hydrateListing(db, updated);
  });
}

module.exports = {
  reviewListingValuation
};
