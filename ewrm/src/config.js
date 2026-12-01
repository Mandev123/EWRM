const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT_DIR = path.resolve(__dirname, '..');
const defaultStorageRoot = /gemini|antigravity/i.test(ROOT_DIR)
  ? path.join(os.homedir(), 'ewrm-storage')
  : path.join(ROOT_DIR, 'storage');
const DATA_DIR = process.env.EWRM_DATA_DIR || defaultStorageRoot;

module.exports = {
  PORT: Number(process.env.PORT || 3000),
  HOST: process.env.HOST || '127.0.0.1',
  USE_HTTPS: process.env.USE_HTTPS === 'true',
  ROOT_DIR,
  DATA_DIR,
  DB_PATH: process.env.EWRM_DB_PATH || path.join(DATA_DIR, 'ewrm.db'),
  UPLOAD_DIR: process.env.EWRM_UPLOAD_DIR || path.join(DATA_DIR, 'uploads'),
  BACKUP_DIR: process.env.EWRM_BACKUP_DIR || path.join(DATA_DIR, 'backups'),
  CERT_DIR: process.env.EWRM_CERT_DIR || path.join(DATA_DIR, 'certs'),
  PUBLIC_DIR: path.join(ROOT_DIR, 'public'),
  TOKEN_SECRET:
    process.env.EWRM_TOKEN_SECRET ||
    crypto.createHash('sha256').update(`ewrm-dev-secret:${ROOT_DIR}`).digest('hex'),
  TOKEN_TTL_SECONDS: Number(process.env.EWRM_TOKEN_TTL || 60 * 60 * 12), // 12 hours
  MAX_FAILED_LOGINS: 5, // NFR-3.3: lock after 5 consecutive failed attempts
  LOCKOUT_MINUTES: 15,
  BACKUP_INTERVAL_MS: 24 * 60 * 60 * 1000, // NFR-2.3: daily backups (RPO 24h)
  MAX_UPLOAD_BYTES: 5 * 1024 * 1024 // 5 MB per uploaded file
};
