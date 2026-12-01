const { toPlain, toPlainList } = require('../db/database');
const mailer = require('../utils/mailer');

/**
 * Dispatches notifications across requested channels (in_app, email, sms),
 * persists delivery records for FR-10.1 through FR-10.6, and forwards email/SMS
 * via configured external transports (SMTP, Twilio, or webhooks) when enabled.
 */
function dispatchNotification(
  db,
  {
    userId,
    eventType,
    title,
    message,
    channels = ['in_app'],
    relatedEntityType = null,
    relatedEntityId = null
  }
) {
  const recipient = toPlain(db.prepare('SELECT email, phone, name FROM users WHERE user_id = ?').get(userId));

  const stmt = db.prepare(
    `INSERT INTO notifications (
      user_id, event_type, title, message, channel, delivery_status, related_entity_type, related_entity_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const created = [];
  for (const channel of channels) {
    let status = 'delivered';
    if (channel === 'email' && !mailer.isExternalEmailConfigured()) {
      status = 'delivered_local';
    } else if (channel === 'sms' && !mailer.isExternalSmsConfigured()) {
      status = 'delivered_local';
    }

    const info = stmt.run(
      userId,
      eventType,
      title,
      message,
      channel,
      status,
      relatedEntityType,
      relatedEntityId !== null && relatedEntityId !== undefined ? String(relatedEntityId) : null
    );
    const notificationId = Number(info.lastInsertRowid);

    if (channel === 'email' && recipient && recipient.email && mailer.isExternalEmailConfigured()) {
      mailer
        .sendEmail({
          to: recipient.email,
          subject: `[EWRM] ${title}`,
          text: `Hello ${recipient.name || ''},\n\n${message}\n\n— Electronic Waste Reverse Marketplace (EWRM)`
        })
        .catch((err) => {
          console.error(`External email delivery failed for notification #${notificationId}:`, err.message);
          try {
            db.prepare(`UPDATE notifications SET delivery_status = 'failed' WHERE notification_id = ?`).run(
              notificationId
            );
          } catch {
            // DB may already be closed during tests
          }
        });
    }

    if (channel === 'sms' && recipient && recipient.phone && mailer.isExternalSmsConfigured()) {
      mailer
        .sendSms({
          to: recipient.phone,
          text: `[EWRM] ${title}: ${message}`
        })
        .catch((err) => {
          console.error(`External SMS delivery failed for notification #${notificationId}:`, err.message);
          try {
            db.prepare(`UPDATE notifications SET delivery_status = 'failed' WHERE notification_id = ?`).run(
              notificationId
            );
          } catch {
            // DB may already be closed during tests
          }
        });
    }

    created.push({
      notification_id: notificationId,
      user_id: userId,
      event_type: eventType,
      title,
      message,
      channel,
      delivery_status: status
    });
  }
  return created;
}

/**
 * Lists notifications for a given user, defaulting to in-app inbox plus channel filter if requested.
 */
function listUserNotifications(db, userId, { channel = null, unreadOnly = false, limit = 50 } = {}) {
  const conditions = ['user_id = ?'];
  const params = [userId];

  if (channel) {
    conditions.push('channel = ?');
    params.push(channel);
  }
  if (unreadOnly) {
    conditions.push('is_read = 0');
  }
  params.push(limit);

  const rows = db
    .prepare(
      `SELECT * FROM notifications
       WHERE ${conditions.join(' AND ')}
       ORDER BY notification_id DESC
       LIMIT ?`
    )
    .all(...params);

  return toPlainList(rows);
}

function getUnreadCount(db, userId) {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM notifications
       WHERE user_id = ? AND channel = 'in_app' AND is_read = 0`
    )
    .get(userId);
  return row ? Number(row.count) : 0;
}

function markAsRead(db, userId, notificationId) {
  if (notificationId === 'all') {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ?`).run(userId);
    return { updated: true };
  }
  const res = db
    .prepare(`UPDATE notifications SET is_read = 1 WHERE notification_id = ? AND user_id = ?`)
    .run(Number(notificationId), userId);
  return { updated: res.changes > 0 };
}

module.exports = {
  dispatchNotification,
  listUserNotifications,
  getUnreadCount,
  markAsRead
};
