const { toPlainList } = require('../db/database');

/**
 * Records an immutable audit trail entry for accountability (NFR-8.2, Section 3.5).
 */
function recordAudit(db, { actorId = null, action, entityType, entityId = null, details = null }) {
  db.prepare(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    actorId,
    action,
    entityType,
    entityId !== null && entityId !== undefined ? String(entityId) : null,
    details ? JSON.stringify(details) : null
  );
}

function listAuditLogs(db, limit = 100) {
  const rows = db
    .prepare(
      `SELECT a.*, u.username AS actor_username, u.role AS actor_role
       FROM audit_logs a
       LEFT JOIN users u ON u.user_id = a.actor_id
       ORDER BY a.audit_id DESC
       LIMIT ?`
    )
    .all(limit);
  return toPlainList(rows).map((row) => ({
    ...row,
    details: row.details ? JSON.parse(row.details) : null
  }));
}

module.exports = {
  recordAudit,
  listAuditLogs
};
