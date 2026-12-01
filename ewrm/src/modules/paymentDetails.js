const { toPlain } = require('../db/database');
const { maskSensitive } = require('../utils/security');
const { recordAudit } = require('./audit');

function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

/**
 * Formats a PaymentProfile row, masking sensitive bank account digits for display.
 */
function formatPaymentProfile(row) {
  if (!row) return null;
  return {
    ...row,
    is_company: Boolean(row.is_company),
    account_number_masked: row.account_number ? maskSensitive(row.account_number) : null
  };
}

function getPaymentProfile(db, userId) {
  const row = toPlain(db.prepare('SELECT * FROM payment_profiles WHERE user_id = ?').get(userId));
  return formatPaymentProfile(row);
}

/**
 * Creates or updates user's bank / UPI payment preferences (FR-3.1–FR-3.3).
 */
function upsertPaymentProfile(db, userId, payload) {
  const {
    preferred_method,
    is_company = false,
    company_name = null,
    account_holder_name = null,
    bank_name = null,
    account_number = null,
    ifsc_code = null,
    bank_branch = null,
    upi_id = null,
    upi_phone = null
  } = payload || {};

  if (!['bank_transfer', 'upi', 'both'].includes(preferred_method)) {
    throw httpError('preferred_method must be bank_transfer, upi, or both.', 400);
  }

  if (is_company && !company_name) {
    throw httpError('Company name is required when providing company bank details.', 400);
  }

  const needsBank = preferred_method === 'bank_transfer' || preferred_method === 'both';
  const needsUpi = preferred_method === 'upi' || preferred_method === 'both';

  if (needsBank) {
    if (!account_number || !ifsc_code || !bank_branch) {
      throw httpError(
        'Bank account number, IFSC code, and Bank branch are required for bank transfers.',
        400
      );
    }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(String(ifsc_code).trim())) {
      throw httpError('IFSC code must follow standard 11-character format (e.g., SBIN0001234).', 400);
    }
  }

  if (needsUpi) {
    if (!upi_id || !upi_phone) {
      throw httpError('UPI ID and linked phone number are required for UPI payments.', 400);
    }
    if (!/^[a-zA-Z0-9._-]+@[a-zA-Z0-9]+$/.test(String(upi_id).trim())) {
      throw httpError('UPI ID must be in valid handle format (e.g., name@bank).', 400);
    }
  }

  const existing = db
    .prepare('SELECT payment_profile_id FROM payment_profiles WHERE user_id = ?')
    .get(userId);

  if (existing) {
    db.prepare(
      `UPDATE payment_profiles
       SET preferred_method = ?, is_company = ?, company_name = ?, account_holder_name = ?,
           bank_name = ?, account_number = ?, ifsc_code = ?, bank_branch = ?,
           upi_id = ?, upi_phone = ?, updated_at = datetime('now')
       WHERE user_id = ?`
    ).run(
      preferred_method,
      is_company ? 1 : 0,
      company_name ? company_name.trim() : null,
      account_holder_name ? account_holder_name.trim() : null,
      bank_name ? bank_name.trim() : null,
      account_number ? String(account_number).trim() : null,
      ifsc_code ? String(ifsc_code).trim().toUpperCase() : null,
      bank_branch ? bank_branch.trim() : null,
      upi_id ? upi_id.trim() : null,
      upi_phone ? String(upi_phone).trim() : null,
      userId
    );
  } else {
    db.prepare(
      `INSERT INTO payment_profiles (
        user_id, preferred_method, is_company, company_name, account_holder_name,
        bank_name, account_number, ifsc_code, bank_branch, upi_id, upi_phone
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      userId,
      preferred_method,
      is_company ? 1 : 0,
      company_name ? company_name.trim() : null,
      account_holder_name ? account_holder_name.trim() : null,
      bank_name ? bank_name.trim() : null,
      account_number ? String(account_number).trim() : null,
      ifsc_code ? String(ifsc_code).trim().toUpperCase() : null,
      bank_branch ? bank_branch.trim() : null,
      upi_id ? upi_id.trim() : null,
      upi_phone ? String(upi_phone).trim() : null
    );
  }

  recordAudit(db, {
    actorId: userId,
    action: 'PAYMENT_PROFILE_SAVED',
    entityType: 'payment_profile',
    entityId: userId,
    details: { preferred_method, is_company: Boolean(is_company) }
  });

  return getPaymentProfile(db, userId);
}

module.exports = {
  getPaymentProfile,
  upsertPaymentProfile
};
