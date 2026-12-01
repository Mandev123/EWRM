const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('../config');

const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS users (
  user_id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('seller', 'refurbisher', 'recycler', 'admin')),
  account_type TEXT NOT NULL DEFAULT 'individual' CHECK(account_type IN ('individual', 'company')),
  company_name TEXT,
  certification_id TEXT,
  service_area TEXT,
  profile_picture TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK(verification_status IN ('pending', 'verified', 'rejected')),
  verification_remarks TEXT,
  verified_by INTEGER REFERENCES users(user_id),
  verified_at TEXT,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  onboarding_completed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS payment_profiles (
  payment_profile_id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(user_id) ON DELETE CASCADE,
  preferred_method TEXT NOT NULL CHECK(preferred_method IN ('bank_transfer', 'upi', 'both')),
  is_company INTEGER NOT NULL DEFAULT 0,
  company_name TEXT,
  account_holder_name TEXT,
  bank_name TEXT,
  account_number TEXT,
  ifsc_code TEXT,
  bank_branch TEXT,
  upi_id TEXT,
  upi_phone TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS listings (
  listing_id INTEGER PRIMARY KEY AUTOINCREMENT,
  seller_id INTEGER NOT NULL REFERENCES users(user_id),
  item_type TEXT NOT NULL,
  brand_name TEXT NOT NULL,
  purchase_date TEXT NOT NULL,
  condition TEXT NOT NULL CHECK(condition IN ('working', 'partially_working', 'non_functioning', 'scrap')),
  description TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  seller_base_price REAL NOT NULL CHECK(seller_base_price >= 0),
  approved_base_price REAL,
  pickup_location TEXT NOT NULL,
  preferred_pickup_time TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_valuation' CHECK(
    status IN ('pending_valuation', 'approved', 'valuation_rejected', 'offer_accepted', 'completed', 'withdrawn')
  ),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_listings_status ON listings(status);
CREATE INDEX IF NOT EXISTS idx_listings_seller ON listings(seller_id);
CREATE INDEX IF NOT EXISTS idx_listings_type ON listings(item_type);

CREATE TABLE IF NOT EXISTS listing_media (
  media_id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL REFERENCES listings(listing_id) ON DELETE CASCADE,
  media_type TEXT NOT NULL CHECK(media_type IN ('photo', 'purchase_bill')),
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  storage_reference TEXT NOT NULL,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS valuations (
  valuation_id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL REFERENCES listings(listing_id) ON DELETE CASCADE,
  admin_id INTEGER NOT NULL REFERENCES users(user_id),
  approved_base_price REAL,
  review_status TEXT NOT NULL CHECK(review_status IN ('approved', 'rejected')),
  remarks TEXT,
  reviewed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS offers (
  offer_id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL REFERENCES listings(listing_id) ON DELETE CASCADE,
  buyer_id INTEGER NOT NULL REFERENCES users(user_id),
  offer_amount REAL NOT NULL CHECK(offer_amount > 0),
  remarks TEXT,
  expected_pickup_datetime TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'declined', 'withdrawn')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_offers_listing ON offers(listing_id);
CREATE INDEX IF NOT EXISTS idx_offers_buyer ON offers(buyer_id);

CREATE TABLE IF NOT EXISTS transactions (
  transaction_id TEXT PRIMARY KEY,
  listing_id INTEGER NOT NULL REFERENCES listings(listing_id),
  accepted_offer_id INTEGER NOT NULL UNIQUE REFERENCES offers(offer_id),
  seller_id INTEGER NOT NULL REFERENCES users(user_id),
  buyer_id INTEGER NOT NULL REFERENCES users(user_id),
  amount REAL NOT NULL CHECK(amount > 0),
  status TEXT NOT NULL DEFAULT 'initiated' CHECK(
    status IN ('initiated', 'payment_submitted', 'payment_verified', 'payment_rejected', 'in_pickup', 'processing', 'completed', 'cancelled')
  ),
  transaction_date TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_transactions_seller ON transactions(seller_id);
CREATE INDEX IF NOT EXISTS idx_transactions_buyer ON transactions(buyer_id);

CREATE TABLE IF NOT EXISTS payments (
  payment_id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  payment_method TEXT NOT NULL CHECK(payment_method IN ('bank_transfer', 'upi')),
  payment_reference TEXT NOT NULL,
  amount REAL NOT NULL,
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK(payment_status IN ('pending', 'completed', 'failed')),
  review_status TEXT NOT NULL DEFAULT 'pending_review' CHECK(review_status IN ('pending_review', 'approved', 'rejected')),
  reviewed_by INTEGER REFERENCES users(user_id),
  review_remarks TEXT,
  paid_at TEXT,
  reviewed_at TEXT
);

CREATE TABLE IF NOT EXISTS pickups (
  pickup_id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  location TEXT NOT NULL,
  scheduled_datetime TEXT NOT NULL,
  buyer_confirmed INTEGER NOT NULL DEFAULT 0,
  seller_confirmed INTEGER NOT NULL DEFAULT 0,
  pickup_status TEXT NOT NULL DEFAULT 'scheduled' CHECK(pickup_status IN ('scheduled', 'confirmed', 'collected', 'unavailable')),
  notes TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS processing_updates (
  update_id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_id TEXT NOT NULL REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  updated_by INTEGER NOT NULL REFERENCES users(user_id),
  processor_type TEXT NOT NULL CHECK(processor_type IN ('refurbishment', 'recycling')),
  processing_status TEXT NOT NULL,
  notes TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notifications (
  notification_id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  channel TEXT NOT NULL CHECK(channel IN ('in_app', 'email', 'sms')),
  delivery_status TEXT NOT NULL DEFAULT 'delivered',
  related_entity_type TEXT,
  related_entity_id TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);

CREATE TABLE IF NOT EXISTS audit_logs (
  audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER REFERENCES users(user_id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  reset_id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  otp_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

/**
 * Opens or initializes a SQLite database connection with the EWRM schema.
 */
function createDatabase(dbPath = config.DB_PATH) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA_SQL);
  return db;
}

/**
 * Executes a callback inside an explicit SQLite transaction.
 */
function runInTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors if transaction already closed
    }
    throw err;
  }
}

/**
 * Converts null-prototype SQLite row objects into plain JS objects.
 */
function toPlain(row) {
  if (!row) return null;
  return { ...row };
}

function toPlainList(rows) {
  return rows.map((r) => ({ ...r }));
}

module.exports = {
  createDatabase,
  runInTransaction,
  toPlain,
  toPlainList,
  SCHEMA_SQL
};
