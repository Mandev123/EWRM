const config = require('../config');
const { toPlain, toPlainList, runInTransaction } = require('../db/database');
const { saveUploadedFile } = require('../utils/uploads');
const { dispatchNotification } = require('./notifications');
const { recordAudit } = require('./audit');

const VALID_CONDITIONS = ['working', 'partially_working', 'non_functioning', 'scrap'];

function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function hydrateListing(db, listingRow) {
  if (!listingRow) return null;
  const media = toPlainList(
    db.prepare('SELECT * FROM listing_media WHERE listing_id = ? ORDER BY media_id ASC').all(listingRow.listing_id)
  );
  const valuations = toPlainList(
    db
      .prepare(
        `SELECT v.*, u.name AS admin_name
         FROM valuations v
         LEFT JOIN users u ON u.user_id = v.admin_id
         WHERE v.listing_id = ?
         ORDER BY v.valuation_id DESC`
      )
      .all(listingRow.listing_id)
  );
  const offerCountRow = db
    .prepare(`SELECT COUNT(*) AS count FROM offers WHERE listing_id = ? AND status = 'pending'`)
    .get(listingRow.listing_id);

  return {
    ...listingRow,
    media,
    valuations,
    pending_offer_count: offerCountRow ? Number(offerCountRow.count) : 0
  };
}

/**
 * Seller creates a new e-waste listing (FR-4.1–FR-4.4).
 * Enters 'pending_valuation' until an Administrator reviews & approves base price (FR-8.1–FR-8.2).
 */
function createListing(db, sellerId, payload, uploadDir = config.UPLOAD_DIR) {
  const {
    item_type,
    brand_name,
    purchase_date,
    condition,
    description,
    quantity,
    seller_base_price,
    pickup_location,
    preferred_pickup_time,
    photo_file = null,
    bill_file = null
  } = payload || {};

  if (
    !item_type ||
    !brand_name ||
    !purchase_date ||
    !condition ||
    !description ||
    quantity === undefined ||
    seller_base_price === undefined ||
    !pickup_location ||
    !preferred_pickup_time
  ) {
    throw httpError('All item, pricing, and pickup fields are required.', 400);
  }
  if (!VALID_CONDITIONS.includes(condition)) {
    throw httpError(`Invalid condition. Must be one of: ${VALID_CONDITIONS.join(', ')}`, 400);
  }
  const qty = Number(quantity);
  const basePrice = Number(seller_base_price);
  if (!Number.isInteger(qty) || qty <= 0) {
    throw httpError('Quantity must be a positive integer.', 400);
  }
  if (!Number.isFinite(basePrice) || basePrice < 0) {
    throw httpError('Base price must be a non-negative number.', 400);
  }

  return runInTransaction(db, () => {
    const info = db
      .prepare(
        `INSERT INTO listings (
          seller_id, item_type, brand_name, purchase_date, condition,
          description, quantity, seller_base_price, pickup_location, preferred_pickup_time, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_valuation')`
      )
      .run(
        sellerId,
        item_type.trim(),
        brand_name.trim(),
        purchase_date.trim(),
        condition,
        description.trim(),
        qty,
        basePrice,
        pickup_location.trim(),
        preferred_pickup_time.trim()
      );

    const listingId = Number(info.lastInsertRowid);

    const mediaStmt = db.prepare(
      `INSERT INTO listing_media (listing_id, media_type, file_name, mime_type, storage_reference)
       VALUES (?, ?, ?, ?, ?)`
    );

    if (photo_file && (photo_file.dataUrl || photo_file.base64)) {
      const savedPhoto = saveUploadedFile(photo_file, uploadDir);
      mediaStmt.run(listingId, 'photo', savedPhoto.file_name, savedPhoto.mime_type, savedPhoto.storage_reference);
    }

    if (bill_file && (bill_file.dataUrl || bill_file.base64)) {
      const savedBill = saveUploadedFile(bill_file, uploadDir);
      mediaStmt.run(
        listingId,
        'purchase_bill',
        savedBill.file_name,
        savedBill.mime_type,
        savedBill.storage_reference
      );
    }

    // Notify Admins that a listing awaits valuation
    const admins = db.prepare(`SELECT user_id FROM users WHERE role = 'admin'`).all();
    for (const admin of admins) {
      dispatchNotification(db, {
        userId: admin.user_id,
        eventType: 'listing_pending_valuation',
        title: 'New E-Waste Listing Awaiting Valuation',
        message: `Listing #${listingId} (${brand_name.trim()} ${item_type.trim()}) was submitted for valuation.`,
        channels: ['in_app'],
        relatedEntityType: 'listing',
        relatedEntityId: listingId
      });
    }

    recordAudit(db, {
      actorId: sellerId,
      action: 'LISTING_CREATED',
      entityType: 'listing',
      entityId: listingId,
      details: { item_type, brand_name, quantity: qty, seller_base_price: basePrice }
    });

    const row = toPlain(
      db
        .prepare(
          `SELECT l.*, u.name AS seller_name, u.company_name AS seller_company
           FROM listings l JOIN users u ON u.user_id = l.seller_id
           WHERE l.listing_id = ?`
        )
        .get(listingId)
    );
    return hydrateListing(db, row);
  });
}

/**
 * Search, filter, and sort listings (FR-5.1–FR-5.4).
 * Buyers only see 'approved' listings; sellers see their own; admins see all.
 */
function searchListings(db, user, query = {}) {
  const { q = '', item_type = '', pickup_location = '', condition = '', status = '', sort = 'newest' } = query;
  const conditions = [];
  const params = [];

  if (user.role === 'refurbisher' || user.role === 'recycler') {
    conditions.push(`l.status = 'approved'`);
  } else if (user.role === 'seller') {
    if (query.mine === 'true' || !status) {
      conditions.push('l.seller_id = ?');
      params.push(user.user_id);
    }
    if (status) {
      conditions.push('l.status = ?');
      params.push(status);
    }
  } else if (user.role === 'admin' && status) {
    conditions.push('l.status = ?');
    params.push(status);
  }

  if (q && q.trim()) {
    const term = `%${q.trim()}%`;
    conditions.push(
      `(l.item_type LIKE ? OR l.brand_name LIKE ? OR l.description LIKE ? OR l.pickup_location LIKE ?)`
    );
    params.push(term, term, term, term);
  }
  if (item_type && item_type.trim()) {
    conditions.push('LOWER(l.item_type) = LOWER(?)');
    params.push(item_type.trim());
  }
  if (pickup_location && pickup_location.trim()) {
    conditions.push('l.pickup_location LIKE ?');
    params.push(`%${pickup_location.trim()}%`);
  }
  if (condition && VALID_CONDITIONS.includes(condition)) {
    conditions.push('l.condition = ?');
    params.push(condition);
  }

  const orderMap = {
    newest: 'l.listing_id DESC',
    oldest: 'l.listing_id ASC',
    price_asc: 'COALESCE(l.approved_base_price, l.seller_base_price) ASC',
    price_desc: 'COALESCE(l.approved_base_price, l.seller_base_price) DESC',
    quantity_desc: 'l.quantity DESC'
  };
  const orderBy = orderMap[sort] || orderMap.newest;
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = db
    .prepare(
      `SELECT l.*, u.name AS seller_name, u.company_name AS seller_company, u.phone AS seller_phone
       FROM listings l
       JOIN users u ON u.user_id = l.seller_id
       ${where}
       ORDER BY ${orderBy}`
    )
    .all(...params);

  return toPlainList(rows).map((r) => hydrateListing(db, r));
}

function getListingById(db, listingId, requestingUser) {
  const row = toPlain(
    db
      .prepare(
        `SELECT l.*, u.name AS seller_name, u.company_name AS seller_company, u.phone AS seller_phone, u.email AS seller_email
         FROM listings l
         JOIN users u ON u.user_id = l.seller_id
         WHERE l.listing_id = ?`
      )
      .get(Number(listingId))
  );
  if (!row) {
    throw httpError('Listing not found.', 404);
  }
  if (
    (requestingUser.role === 'refurbisher' || requestingUser.role === 'recycler') &&
    row.status !== 'approved'
  ) {
    // Allow buyer who has an offer or accepted transaction on this listing to view it
    const hasOffer = db
      .prepare('SELECT offer_id FROM offers WHERE listing_id = ? AND buyer_id = ?')
      .get(row.listing_id, requestingUser.user_id);
    if (!hasOffer) {
      throw httpError('This listing is not currently available in the marketplace.', 403);
    }
  }
  if (requestingUser.role === 'seller' && row.seller_id !== requestingUser.user_id) {
    throw httpError('You do not have permission to view another seller’s listing.', 403);
  }
  return hydrateListing(db, row);
}

/**
 * Allows a seller to withdraw an active listing before an offer is accepted (SRS Alternate Flow).
 */
function withdrawListing(db, sellerId, listingId) {
  const listing = toPlain(db.prepare('SELECT * FROM listings WHERE listing_id = ?').get(Number(listingId)));
  if (!listing) throw httpError('Listing not found.', 404);
  if (listing.seller_id !== sellerId) throw httpError('Only the listing owner can withdraw it.', 403);
  if (['offer_accepted', 'completed', 'withdrawn'].includes(listing.status)) {
    throw httpError(`Cannot withdraw listing in "${listing.status}" status.`, 400);
  }

  return runInTransaction(db, () => {
    db.prepare(`UPDATE listings SET status = 'withdrawn', updated_at = datetime('now') WHERE listing_id = ?`).run(
      listing.listing_id
    );
    db.prepare(
      `UPDATE offers SET status = 'declined', updated_at = datetime('now') WHERE listing_id = ? AND status = 'pending'`
    ).run(listing.listing_id);

    recordAudit(db, {
      actorId: sellerId,
      action: 'LISTING_WITHDRAWN',
      entityType: 'listing',
      entityId: listing.listing_id
    });

    const updated = toPlain(db.prepare('SELECT * FROM listings WHERE listing_id = ?').get(listing.listing_id));
    return hydrateListing(db, updated);
  });
}

module.exports = {
  createListing,
  searchListings,
  getListingById,
  withdrawListing,
  hydrateListing,
  VALID_CONDITIONS
};
