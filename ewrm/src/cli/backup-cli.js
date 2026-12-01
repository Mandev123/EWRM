#!/usr/bin/env node
const { createDatabase } = require('../db/database');
const { createBackup, listBackups, restoreBackup } = require('../modules/backup');

const command = process.argv[2] || 'list';

if (command === 'backup') {
  const db = createDatabase();
  const result = createBackup(db);
  console.log('Backup created:', JSON.stringify(result, null, 2));
  db.close();
} else if (command === 'list') {
  console.log(JSON.stringify(listBackups(), null, 2));
} else if (command === 'restore') {
  const snapshot = process.argv[3];
  if (!snapshot) {
    console.error('Usage: npm run restore -- <snapshot_name>');
    process.exit(1);
  }
  const result = restoreBackup(snapshot);
  console.log('Backup restored:', JSON.stringify(result, null, 2));
} else {
  console.error(`Unknown command: ${command}`);
  process.exit(1);
}
