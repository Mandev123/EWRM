const fs = require('node:fs');
const path = require('node:path');
const config = require('../config');
const { recordAudit } = require('./audit');

/**
 * Creates a timestamped backup of the SQLite database file and uploads directory (NFR-2.3, NFR-7.2).
 */
function createBackup(db, { dbPath = config.DB_PATH, backupDir = config.BACKUP_DIR, uploadDir = config.UPLOAD_DIR, actorId = null } = {}) {
  fs.mkdirSync(backupDir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const snapshotDir = path.join(backupDir, `ewrm-backup-${timestamp}`);
  fs.mkdirSync(snapshotDir, { recursive: true });

  // Flush WAL into main DB file before copying for consistent backup
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {
    // Ignore if in-memory
  }

  let dbBackedUp = false;
  if (dbPath !== ':memory:' && fs.existsSync(dbPath)) {
    fs.copyFileSync(dbPath, path.join(snapshotDir, 'ewrm.db'));
    dbBackedUp = true;
  }

  let uploadsCopied = 0;
  if (fs.existsSync(uploadDir)) {
    const destUploads = path.join(snapshotDir, 'uploads');
    fs.mkdirSync(destUploads, { recursive: true });
    for (const entry of fs.readdirSync(uploadDir)) {
      const src = path.join(uploadDir, entry);
      if (fs.statSync(src).isFile()) {
        fs.copyFileSync(src, path.join(destUploads, entry));
        uploadsCopied++;
      }
    }
  }

  const manifest = {
    created_at: new Date().toISOString(),
    snapshot_name: path.basename(snapshotDir),
    db_backed_up: dbBackedUp,
    uploads_copied: uploadsCopied,
    rpo_target_hours: 24,
    rto_target_hours: 4
  };
  fs.writeFileSync(path.join(snapshotDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  if (db) {
    recordAudit(db, {
      actorId,
      action: 'BACKUP_CREATED',
      entityType: 'system',
      entityId: manifest.snapshot_name,
      details: manifest
    });
  }

  return {
    ...manifest,
    path: snapshotDir
  };
}

function listBackups(backupDir = config.BACKUP_DIR) {
  if (!fs.existsSync(backupDir)) return [];
  const entries = fs.readdirSync(backupDir, { withFileTypes: true });
  const backups = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const manifestPath = path.join(backupDir, entry.name, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      try {
        backups.push(JSON.parse(fs.readFileSync(manifestPath, 'utf8')));
      } catch {
        // Ignore malformed manifest
      }
    }
  }
  return backups.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

function restoreBackup(snapshotName, { dbPath = config.DB_PATH, backupDir = config.BACKUP_DIR, uploadDir = config.UPLOAD_DIR } = {}) {
  const snapshotDir = path.join(backupDir, path.basename(snapshotName));
  const backupDb = path.join(snapshotDir, 'ewrm.db');
  if (!fs.existsSync(backupDb)) {
    throw new Error(`Backup snapshot "${snapshotName}" does not contain ewrm.db`);
  }

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.copyFileSync(backupDb, dbPath);

  const backupUploads = path.join(snapshotDir, 'uploads');
  if (fs.existsSync(backupUploads)) {
    fs.mkdirSync(uploadDir, { recursive: true });
    for (const file of fs.readdirSync(backupUploads)) {
      fs.copyFileSync(path.join(backupUploads, file), path.join(uploadDir, file));
    }
  }
  return { restored: snapshotName, restored_at: new Date().toISOString() };
}

module.exports = {
  createBackup,
  listBackups,
  restoreBackup
};
