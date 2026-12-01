const crypto = require('node:crypto');
const { toPlain, toPlainList, runInTransaction } = require('../db/database');
const { dispatchNotification } = require('./notifications');
const { recordAudit } = require('./audit');

const REFURBISHMENT_STATUSES = ['pending', 'in_inspection', 'refurbishing', 'refurbished', 'completed'];
const RECYCLING_STATUSES = ['pending', 'sorting', 'dismantling', 'recycled', 'completed'];

function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function hydrateTransaction(db, txnRow) {
  if (!txnRow) return null;
  const payment = toPlain(
    db.prepare('SELECT * FROM payments WHERE transaction_id = ?').get(txnRow.transaction_id)
  );
  const pickup = toPlain(
    db.prepare('SELECT * FROM pickups WHERE transaction_id = ?').get(txnRow.transaction_id)
  );
  const processingUpdates = toPlainList(
    db
      .prepare(
        `SELECT p.*, u.name AS updated_by_name
         FROM processing_updates p
         LEFT JOIN users u ON u.user_id = p.updated_by
         WHERE p.transaction_id = ?
         ORDER BY p.update_id ASC`
      )
      .all(txnRow.transaction_id)
  );
  return {
    ...txnRow,
    payment,
    pickup,
    processing_updates: processingUpdates
  };
}

function getTransactionAuthorized(db, transactionId, user) {
  const row = toPlain(
    db
      .prepare(
        `SELECT t.*, l.item_type, l.brand_name, l.condition, l.quantity, l.pickup_location,
                s.name AS seller_name, s.phone AS seller_phone, s.email AS seller_email,
                b.name AS buyer_name, b.role AS buyer_role, b.company_name AS buyer_company, b.phone AS buyer_phone
         FROM transactions t
         JOIN listings l ON l.listing_id = t.listing_id
         JOIN users s ON s.user_id = t.seller_id
         JOIN users b ON b.user_id = t.buyer_id
         WHERE t.transaction_id = ?`
      )
      .get(transactionId)
  );

  if (!row) throw httpError('Transaction not found.', 404);
  if (user.role !== 'admin' && row.seller_id !== user.user_id && row.buyer_id !== user.user_id) {
    throw httpError('You do not have access to this transaction.', 403);
  }
  return hydrateTransaction(db, row);
}

function listTransactionsForUser(db, user) {
  let where = '';
  const params = [];
  if (user.role === 'seller') {
    where = 'WHERE t.seller_id = ?';
    params.push(user.user_id);
  } else if (user.role === 'refurbisher' || user.role === 'recycler') {
    where = 'WHERE t.buyer_id = ?';
    params.push(user.user_id);
  }

  const rows = db
    .prepare(
      `SELECT t.*, l.item_type, l.brand_name, l.condition, l.quantity, l.pickup_location,
              s.name AS seller_name, s.phone AS seller_phone,
              b.name AS buyer_name, b.role AS buyer_role, b.company_name AS buyer_company
       FROM transactions t
       JOIN listings l ON l.listing_id = t.listing_id
       JOIN users s ON s.user_id = t.seller_id
       JOIN users b ON b.user_id = t.buyer_id
       ${where}
       ORDER BY t.transaction_date DESC, t.transaction_id DESC`
    )
    .all(...params);

  return toPlainList(rows).map((r) => hydrateTransaction(db, r));
}

/**
 * Buyer submits payment via simulated Payment Service (FR-6.6, FR-7.6, FR-9.1).
 */
function submitBuyerPayment(db, buyerId, transactionId, { payment_method, payment_reference = '' }) {
  if (!['bank_transfer', 'upi'].includes(payment_method)) {
    throw httpError('payment_method must be "bank_transfer" or "upi".', 400);
  }
  const txn = toPlain(db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(transactionId));
  if (!txn) throw httpError('Transaction not found.', 404);
  if (txn.buyer_id !== buyerId) throw httpError('Only the buyer can submit payment.', 403);
  if (!['initiated', 'payment_rejected'].includes(txn.status)) {
    throw httpError(`Payment cannot be submitted in "${txn.status}" status.`, 400);
  }

  const ref =
    payment_reference && payment_reference.trim()
      ? payment_reference.trim()
      : `PAY-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

  return runInTransaction(db, () => {
    const existing = db.prepare('SELECT payment_id FROM payments WHERE transaction_id = ?').get(transactionId);
    if (existing) {
      db.prepare(
        `UPDATE payments
         SET payment_method = ?, payment_reference = ?, amount = ?, payment_status = 'completed',
             review_status = 'pending_review', review_remarks = NULL, reviewed_by = NULL,
             reviewed_at = NULL, paid_at = datetime('now')
         WHERE transaction_id = ?`
      ).run(payment_method, ref, txn.amount, transactionId);
    } else {
      db.prepare(
        `INSERT INTO payments (transaction_id, payment_method, payment_reference, amount, payment_status, review_status, paid_at)
         VALUES (?, ?, ?, ?, 'completed', 'pending_review', datetime('now'))`
      ).run(transactionId, payment_method, ref, txn.amount);
    }

    db.prepare(`UPDATE transactions SET status = 'payment_submitted', updated_at = datetime('now') WHERE transaction_id = ?`).run(
      transactionId
    );

    // Notify Admins for FR-9.4 payment review
    const admins = db.prepare(`SELECT user_id FROM users WHERE role = 'admin'`).all();
    for (const admin of admins) {
      dispatchNotification(db, {
        userId: admin.user_id,
        eventType: 'payment_pending_review',
        title: 'Payment Awaiting Administrator Review',
        message: `Buyer submitted ₹${txn.amount.toFixed(2)} (${payment_method}, Ref: ${ref}) for transaction ${transactionId}.`,
        channels: ['in_app'],
        relatedEntityType: 'transaction',
        relatedEntityId: transactionId
      });
    }

    // Notify Seller (FR-10.6)
    dispatchNotification(db, {
      userId: txn.seller_id,
      eventType: 'payment_submitted',
      title: 'Buyer Payment Submitted',
      message: `Payment of ₹${txn.amount.toFixed(2)} for transaction ${transactionId} was submitted and awaits administrator verification.`,
      channels: ['in_app', 'email'],
      relatedEntityType: 'transaction',
      relatedEntityId: transactionId
    });

    recordAudit(db, {
      actorId: buyerId,
      action: 'PAYMENT_SUBMITTED',
      entityType: 'transaction',
      entityId: transactionId,
      details: { payment_method, payment_reference: ref, amount: txn.amount }
    });

    return hydrateTransaction(
      db,
      toPlain(db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(transactionId))
    );
  });
}

/**
 * Administrator reviews payment (FR-9.4).
 */
function reviewPayment(db, adminId, transactionId, { decision, remarks = '' }) {
  if (!['approved', 'rejected'].includes(decision)) {
    throw httpError('Decision must be "approved" or "rejected".', 400);
  }
  const txn = toPlain(db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(transactionId));
  if (!txn) throw httpError('Transaction not found.', 404);

  const payment = toPlain(db.prepare('SELECT * FROM payments WHERE transaction_id = ?').get(transactionId));
  if (!payment) throw httpError('No payment record found for this transaction.', 400);

  return runInTransaction(db, () => {
    db.prepare(
      `UPDATE payments
       SET review_status = ?, reviewed_by = ?, review_remarks = ?, reviewed_at = datetime('now')
       WHERE transaction_id = ?`
    ).run(decision, adminId, remarks ? remarks.trim() : null, transactionId);

    const nextTxnStatus = decision === 'approved' ? 'payment_verified' : 'payment_rejected';
    db.prepare(`UPDATE transactions SET status = ?, updated_at = datetime('now') WHERE transaction_id = ?`).run(
      nextTxnStatus,
      transactionId
    );

    const msg =
      decision === 'approved'
        ? `Payment for transaction ${transactionId} (₹${txn.amount.toFixed(2)}) has been verified by an administrator.`
        : `Payment for transaction ${transactionId} was rejected.${remarks ? ` Remarks: ${remarks}` : ''}`;

    for (const uid of [txn.seller_id, txn.buyer_id]) {
      dispatchNotification(db, {
        userId: uid,
        eventType: decision === 'approved' ? 'payment_verified' : 'payment_rejected',
        title: decision === 'approved' ? 'Payment Verified' : 'Payment Rejected',
        message: msg,
        channels: ['in_app', 'email'],
        relatedEntityType: 'transaction',
        relatedEntityId: transactionId
      });
    }

    recordAudit(db, {
      actorId: adminId,
      action: decision === 'approved' ? 'PAYMENT_APPROVED' : 'PAYMENT_REJECTED',
      entityType: 'transaction',
      entityId: transactionId,
      details: { remarks }
    });

    return hydrateTransaction(
      db,
      toPlain(db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(transactionId))
    );
  });
}

/**
 * Confirms or updates pickup details & collection status (FR-6.4, FR-7.4, FR-10.5).
 */
function updatePickup(db, user, transactionId, { location, scheduled_datetime, action = 'confirm', notes = '' }) {
  const txn = toPlain(db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(transactionId));
  if (!txn) throw httpError('Transaction not found.', 404);
  if (user.role !== 'admin' && txn.seller_id !== user.user_id && txn.buyer_id !== user.user_id) {
    throw httpError('Access denied.', 403);
  }

  const pickup = toPlain(db.prepare('SELECT * FROM pickups WHERE transaction_id = ?').get(transactionId));
  if (!pickup) throw httpError('Pickup record not found.', 404);

  if (!['confirm', 'collect', 'mark_unavailable'].includes(action)) {
    throw httpError('action must be confirm, collect, or mark_unavailable.', 400);
  }
  if (action === 'collect' && user.user_id !== txn.buyer_id && user.role !== 'admin') {
    throw httpError('Only the buyer (or admin) can mark the item as collected.', 403);
  }

  return runInTransaction(db, () => {
    const nextLocation = location && location.trim() ? location.trim() : pickup.location;
    const nextDatetime =
      scheduled_datetime && scheduled_datetime.trim() ? scheduled_datetime.trim() : pickup.scheduled_datetime;
    let buyerConfirmed = pickup.buyer_confirmed;
    let sellerConfirmed = pickup.seller_confirmed;
    let nextPickupStatus = pickup.pickup_status;

    if (action === 'confirm') {
      if (user.user_id === txn.buyer_id) buyerConfirmed = 1;
      if (user.user_id === txn.seller_id) sellerConfirmed = 1;
      if (user.role === 'admin') {
        buyerConfirmed = 1;
        sellerConfirmed = 1;
      }
      nextPickupStatus = buyerConfirmed && sellerConfirmed ? 'confirmed' : 'scheduled';
      if (['initiated', 'payment_verified'].includes(txn.status)) {
        db.prepare(`UPDATE transactions SET status = 'in_pickup', updated_at = datetime('now') WHERE transaction_id = ?`).run(
          transactionId
        );
      }
    } else if (action === 'collect') {
      buyerConfirmed = 1;
      nextPickupStatus = 'collected';
      db.prepare(`UPDATE transactions SET status = 'processing', updated_at = datetime('now') WHERE transaction_id = ?`).run(
        transactionId
      );
    } else if (action === 'mark_unavailable') {
      nextPickupStatus = 'unavailable';
    }

    db.prepare(
      `UPDATE pickups
       SET location = ?, scheduled_datetime = ?, buyer_confirmed = ?, seller_confirmed = ?,
           pickup_status = ?, notes = ?, updated_at = datetime('now')
       WHERE transaction_id = ?`
    ).run(
      nextLocation,
      nextDatetime,
      buyerConfirmed,
      sellerConfirmed,
      nextPickupStatus,
      notes ? notes.trim() : pickup.notes,
      transactionId
    );

    const otherUserId = user.user_id === txn.buyer_id ? txn.seller_id : txn.buyer_id;
    dispatchNotification(db, {
      userId: otherUserId,
      eventType: 'pickup_updated',
      title: `Pickup ${nextPickupStatus === 'collected' ? 'Collected' : 'Updated'}`,
      message: `Pickup for transaction ${transactionId} is now "${nextPickupStatus}" at "${nextLocation}" (${nextDatetime}).`,
      channels: ['in_app', 'sms'],
      relatedEntityType: 'transaction',
      relatedEntityId: transactionId
    });

    recordAudit(db, {
      actorId: user.user_id,
      action: `PICKUP_${action.toUpperCase()}`,
      entityType: 'transaction',
      entityId: transactionId,
      details: { location: nextLocation, scheduled_datetime: nextDatetime, pickup_status: nextPickupStatus }
    });

    return hydrateTransaction(
      db,
      toPlain(db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(transactionId))
    );
  });
}

/**
 * Updates refurbishment or recycling status of the item (FR-6.5, FR-7.5).
 */
function addProcessingUpdate(db, user, transactionId, { processing_status, notes = '' }) {
  const txn = toPlain(db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(transactionId));
  if (!txn) throw httpError('Transaction not found.', 404);
  if (user.role !== 'admin' && txn.buyer_id !== user.user_id) {
    throw httpError('Only the assigned Refurbisher or Recycler can update processing status.', 403);
  }

  const buyer = toPlain(db.prepare('SELECT role FROM users WHERE user_id = ?').get(txn.buyer_id));
  const processorType = buyer.role === 'recycler' ? 'recycling' : 'refurbishment';
  const validList = processorType === 'recycling' ? RECYCLING_STATUSES : REFURBISHMENT_STATUSES;

  if (!validList.includes(processing_status)) {
    throw httpError(`Invalid ${processorType} status. Allowed: ${validList.join(', ')}`, 400);
  }

  return runInTransaction(db, () => {
    db.prepare(
      `INSERT INTO processing_updates (transaction_id, updated_by, processor_type, processing_status, notes)
       VALUES (?, ?, ?, ?, ?)`
    ).run(transactionId, user.user_id, processorType, processing_status, notes ? notes.trim() : null);

    if (processing_status === 'completed') {
      db.prepare(`UPDATE transactions SET status = 'completed', updated_at = datetime('now') WHERE transaction_id = ?`).run(
        transactionId
      );
      db.prepare(`UPDATE listings SET status = 'completed', updated_at = datetime('now') WHERE listing_id = ?`).run(
        txn.listing_id
      );
    } else {
      db.prepare(`UPDATE transactions SET status = 'processing', updated_at = datetime('now') WHERE transaction_id = ?`).run(
        transactionId
      );
    }

    // Notify seller of processing progress (FR-10.6)
    dispatchNotification(db, {
      userId: txn.seller_id,
      eventType: 'processing_status_updated',
      title: `${processorType === 'recycling' ? 'Recycling' : 'Refurbishment'} Status Updated`,
      message: `Transaction ${transactionId} ${processorType} status is now "${processing_status}".${notes ? ` Notes: ${notes}` : ''}`,
      channels: ['in_app', 'email'],
      relatedEntityType: 'transaction',
      relatedEntityId: transactionId
    });

    recordAudit(db, {
      actorId: user.user_id,
      action: 'PROCESSING_STATUS_UPDATED',
      entityType: 'transaction',
      entityId: transactionId,
      details: { processor_type: processorType, processing_status, notes }
    });

    return hydrateTransaction(
      db,
      toPlain(db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(transactionId))
    );
  });
}

module.exports = {
  getTransactionAuthorized,
  listTransactionsForUser,
  submitBuyerPayment,
  reviewPayment,
  updatePickup,
  addProcessingUpdate,
  REFURBISHMENT_STATUSES,
  RECYCLING_STATUSES
};
