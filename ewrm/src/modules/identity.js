const crypto = require('node:crypto');
const config = require('../config');
const { toPlain, toPlainList, runInTransaction } = require('../db/database');
const {
  validatePasswordStrength,
  hashPassword,
  verifyPassword,
  signToken
} = require('../utils/security');
const { saveUploadedFile } = require('../utils/uploads');
const mailer = require('../utils/mailer');
const { dispatchNotification } = require('./notifications');
const { recordAudit } = require('./audit');

const PUBLIC_ROLES = ['seller', 'refurbisher', 'recycler'];

function sanitizeUser(user) {
  if (!user) return null;
  const { password_hash, ...safe } = user;
  return safe;
}

function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

/**
 * Registers a new user in 'pending' verification status (FR-1.1, FR-1.2).
 */
function registerUser(db, payload) {
  const {
    username,
    name,
    email,
    phone,
    password,
    role,
    account_type = 'individual',
    company_name = null,
    certification_id = null,
    service_area = null
  } = payload || {};

  if (!username || !name || !email || !phone || !password || !role) {
    throw httpError('username, name, email, phone, password, and role are required.', 400);
  }
  if (!PUBLIC_ROLES.includes(role)) {
    throw httpError('Role must be seller, refurbisher, or recycler.', 400);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw httpError('Please enter a valid email address.', 400);
  }
  if (!/^[+0-9\-\s]{7,20}$/.test(String(phone))) {
    throw httpError('Please enter a valid phone number.', 400);
  }
  if ((role === 'refurbisher' || role === 'recycler') && !certification_id) {
    throw httpError('Refurbishers and Recyclers must provide a certification/license ID.', 400);
  }
  if (account_type === 'company' && !company_name) {
    throw httpError('Company name is required for company accounts.', 400);
  }

  const strength = validatePasswordStrength(password);
  if (!strength.valid) {
    throw httpError(strength.reason, 400);
  }

  const existing = db
    .prepare('SELECT user_id FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)')
    .get(username.trim(), email.trim());
  if (existing) {
    throw httpError('Username or email is already registered.', 409);
  }

  const passwordHash = hashPassword(password);

  return runInTransaction(db, () => {
    const info = db
      .prepare(
        `INSERT INTO users (
          username, name, email, phone, password_hash, role, account_type,
          company_name, certification_id, service_area, verification_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`
      )
      .run(
        username.trim(),
        name.trim(),
        email.trim().toLowerCase(),
        String(phone).trim(),
        passwordHash,
        role,
        account_type,
        company_name ? company_name.trim() : null,
        certification_id ? certification_id.trim() : null,
        service_area ? service_area.trim() : null
      );

    const userId = Number(info.lastInsertRowid);

    // Notify all admins of pending credential verification
    const admins = db.prepare(`SELECT user_id FROM users WHERE role = 'admin'`).all();
    for (const admin of admins) {
      dispatchNotification(db, {
        userId: admin.user_id,
        eventType: 'registration_pending',
        title: 'New User Verification Request',
        message: `${name.trim()} (${role}) registered and awaits credential verification.`,
        channels: ['in_app'],
        relatedEntityType: 'user',
        relatedEntityId: userId
      });
    }

    recordAudit(db, {
      actorId: userId,
      action: 'USER_REGISTERED',
      entityType: 'user',
      entityId: userId,
      details: { role, account_type }
    });

    const user = toPlain(db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId));
    return sanitizeUser(user);
  });
}

/**
 * Authenticates a user, enforcing NFR-3.3 (5 consecutive failed attempts lock).
 */
function loginUser(db, { username, password }) {
  if (!username || !password) {
    throw httpError('Username/email and password are required.', 400);
  }

  const user = toPlain(
    db
      .prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)')
      .get(username.trim(), username.trim())
  );

  if (!user) {
    throw httpError('Invalid username or password.', 401);
  }

  // Check active temporary lockout (NFR-3.3)
  if (user.locked_until) {
    const lockExpiry = new Date(user.locked_until).getTime();
    if (Number.isFinite(lockExpiry) && lockExpiry > Date.now()) {
      const remainingMin = Math.ceil((lockExpiry - Date.now()) / 60000);
      throw httpError(
        `Account temporarily locked due to ${config.MAX_FAILED_LOGINS} consecutive failed login attempts. Try again in ${remainingMin} minute(s).`,
        423
      );
    }
    // Lockout window elapsed -> reset counter before verifying re-authentication
    db.prepare(`UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE user_id = ?`).run(
      user.user_id
    );
    user.failed_login_attempts = 0;
    user.locked_until = null;
  }

  const passwordMatches = verifyPassword(password, user.password_hash);
  if (!passwordMatches) {
    const nextAttempts = (user.failed_login_attempts || 0) + 1;
    if (nextAttempts >= config.MAX_FAILED_LOGINS) {
      const lockUntilIso = new Date(Date.now() + config.LOCKOUT_MINUTES * 60 * 1000).toISOString();
      db.prepare(
        `UPDATE users SET failed_login_attempts = ?, locked_until = ?, updated_at = datetime('now') WHERE user_id = ?`
      ).run(nextAttempts, lockUntilIso, user.user_id);

      recordAudit(db, {
        actorId: user.user_id,
        action: 'ACCOUNT_LOCKED',
        entityType: 'user',
        entityId: user.user_id,
        details: { attempts: nextAttempts, locked_until: lockUntilIso }
      });

      throw httpError(
        `Account locked after ${config.MAX_FAILED_LOGINS} consecutive failed login attempts. Try again in ${config.LOCKOUT_MINUTES} minutes.`,
        423
      );
    }

    db.prepare(
      `UPDATE users SET failed_login_attempts = ?, updated_at = datetime('now') WHERE user_id = ?`
    ).run(nextAttempts, user.user_id);

    const remaining = config.MAX_FAILED_LOGINS - nextAttempts;
    throw httpError(`Invalid username or password. ${remaining} attempt(s) remaining before lockout.`, 401);
  }

  // Enforce Admin credential verification gate (FR-1.3 & Alternate Flow)
  if (user.verification_status === 'pending') {
    throw httpError('Your account credentials are still pending administrator verification.', 403);
  }
  if (user.verification_status === 'rejected') {
    throw httpError(
      `Your registration was rejected by an administrator.${user.verification_remarks ? ` Reason: ${user.verification_remarks}` : ''}`,
      403
    );
  }

  // Reset failed login counter on successful authentication
  db.prepare(
    `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, updated_at = datetime('now') WHERE user_id = ?`
  ).run(user.user_id);

  const token = signToken({
    user_id: user.user_id,
    username: user.username,
    role: user.role
  });

  recordAudit(db, {
    actorId: user.user_id,
    action: 'USER_LOGGED_IN',
    entityType: 'user',
    entityId: user.user_id
  });

  dispatchNotification(db, {
    userId: user.user_id,
    eventType: 'login_alert',
    title: 'Successful Login Alert',
    message: `A successful login to your EWRM account (@${user.username}) occurred at ${new Date().toISOString()}.`,
    channels: ['in_app', 'email'],
    relatedEntityType: 'user',
    relatedEntityId: user.user_id
  });

  const refreshed = toPlain(db.prepare('SELECT * FROM users WHERE user_id = ?').get(user.user_id));
  return {
    token,
    user: sanitizeUser(refreshed)
  };
}

/**
 * Administrator verifies or rejects user credentials (FR-1.3, FR-1.4, FR-10.1).
 */
function verifyUserCredentials(db, adminId, targetUserId, { decision, remarks = '' }) {
  if (!['verified', 'rejected'].includes(decision)) {
    throw httpError('Decision must be "verified" or "rejected".', 400);
  }

  const target = toPlain(db.prepare('SELECT * FROM users WHERE user_id = ?').get(Number(targetUserId)));
  if (!target) {
    throw httpError('User not found.', 404);
  }
  if (target.role === 'admin') {
    throw httpError('Administrator accounts cannot be modified via verification queue.', 400);
  }

  return runInTransaction(db, () => {
    db.prepare(
      `UPDATE users
       SET verification_status = ?, verification_remarks = ?, verified_by = ?,
           verified_at = datetime('now'), updated_at = datetime('now')
       WHERE user_id = ?`
    ).run(decision, remarks ? remarks.trim() : null, adminId, target.user_id);

    // FR-1.4 & FR-10.1: Send SMS and Email confirmation upon registration approval/rejection
    const title =
      decision === 'verified' ? 'Registration Approved' : 'Registration Rejected';
    const message =
      decision === 'verified'
        ? `Welcome to EWRM, ${target.name}! Your ${target.role} credentials have been verified. You may now log in.`
        : `Your EWRM registration was rejected.${remarks ? ` Remarks: ${remarks}` : ''}`;

    dispatchNotification(db, {
      userId: target.user_id,
      eventType: decision === 'verified' ? 'registration_approved' : 'registration_rejected',
      title,
      message,
      channels: ['in_app', 'email', 'sms'],
      relatedEntityType: 'user',
      relatedEntityId: target.user_id
    });

    recordAudit(db, {
      actorId: adminId,
      action: decision === 'verified' ? 'USER_VERIFIED' : 'USER_REJECTED',
      entityType: 'user',
      entityId: target.user_id,
      details: { remarks }
    });

    const updated = toPlain(db.prepare('SELECT * FROM users WHERE user_id = ?').get(target.user_id));
    return sanitizeUser(updated);
  });
}

function getUserById(db, userId) {
  const user = toPlain(db.prepare('SELECT * FROM users WHERE user_id = ?').get(Number(userId)));
  return sanitizeUser(user);
}

function listUsers(db, { status = null, role = null } = {}) {
  const conditions = [];
  const params = [];
  if (status) {
    conditions.push('verification_status = ?');
    params.push(status);
  }
  if (role) {
    conditions.push('role = ?');
    params.push(role);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM users ${where} ORDER BY user_id DESC`).all(...params);
  return toPlainList(rows).map(sanitizeUser);
}

/**
 * Updates phone, email, or profile picture (FR-2.1).
 */
function updateProfile(db, userId, payload, uploadDir = config.UPLOAD_DIR) {
  const user = toPlain(db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId));
  if (!user) throw httpError('User not found.', 404);

  const nextEmail = payload.email ? payload.email.trim().toLowerCase() : user.email;
  const nextPhone = payload.phone ? String(payload.phone).trim() : user.phone;
  const nextName = payload.name ? payload.name.trim() : user.name;
  const nextServiceArea =
    payload.service_area !== undefined ? (payload.service_area ? payload.service_area.trim() : null) : user.service_area;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
    throw httpError('Invalid email address.', 400);
  }
  if (!/^[+0-9\-\s]{7,20}$/.test(nextPhone)) {
    throw httpError('Invalid phone number.', 400);
  }

  const emailConflict = db
    .prepare('SELECT user_id FROM users WHERE LOWER(email) = LOWER(?) AND user_id != ?')
    .get(nextEmail, userId);
  if (emailConflict) {
    throw httpError('Email address is already in use by another account.', 409);
  }

  let nextPicture = user.profile_picture;
  if (payload.profile_picture_file && payload.profile_picture_file.dataUrl) {
    const saved = saveUploadedFile(payload.profile_picture_file, uploadDir);
    nextPicture = saved.storage_reference;
  } else if (typeof payload.profile_picture === 'string') {
    nextPicture = payload.profile_picture.trim() || null;
  }

  db.prepare(
    `UPDATE users
     SET name = ?, email = ?, phone = ?, service_area = ?, profile_picture = ?, updated_at = datetime('now')
     WHERE user_id = ?`
  ).run(nextName, nextEmail, nextPhone, nextServiceArea, nextPicture, userId);

  recordAudit(db, {
    actorId: userId,
    action: 'PROFILE_UPDATED',
    entityType: 'user',
    entityId: userId
  });

  return getUserById(db, userId);
}

/**
 * Changes password with current password check and FR-2.2 strength validation.
 */
function changePassword(db, userId, { current_password, new_password }) {
  if (!current_password || !new_password) {
    throw httpError('Current password and new password are required.', 400);
  }
  const user = toPlain(db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId));
  if (!user) throw httpError('User not found.', 404);

  if (!verifyPassword(current_password, user.password_hash)) {
    throw httpError('Current password is incorrect.', 401);
  }

  const strength = validatePasswordStrength(new_password);
  if (!strength.valid) {
    throw httpError(strength.reason, 400);
  }
  if (current_password === new_password) {
    throw httpError('New password must be different from the current password.', 400);
  }

  const newHash = hashPassword(new_password);
  db.prepare(`UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE user_id = ?`).run(
    newHash,
    userId
  );

  recordAudit(db, {
    actorId: userId,
    action: 'PASSWORD_CHANGED',
    entityType: 'user',
    entityId: userId
  });

  return { updated: true };
}

function completeOnboarding(db, userId) {
  db.prepare(`UPDATE users SET onboarding_completed = 1, updated_at = datetime('now') WHERE user_id = ?`).run(
    userId
  );
  return getUserById(db, userId);
}

function unlockUserAccount(db, adminId, targetUserId) {
  db.prepare(
    `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, updated_at = datetime('now') WHERE user_id = ?`
  ).run(Number(targetUserId));
  recordAudit(db, {
    actorId: adminId,
    action: 'USER_UNLOCKED',
    entityType: 'user',
    entityId: targetUserId
  });
  return getUserById(db, targetUserId);
}

function hashOtp(email, code) {
  return crypto.createHash('sha256').update(`${email.toLowerCase()}:${String(code).trim()}`).digest('hex');
}

/**
 * Initiates Forgot Password flow by sending a 6-digit verification code to the user's registered email.
 */
function requestPasswordReset(db, { email }) {
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
    throw httpError('Please enter a valid registered email address.', 400);
  }
  const normalizedEmail = String(email).trim().toLowerCase();
  const user = toPlain(db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(normalizedEmail));
  if (!user) {
    throw httpError('No account found with that registered email address.', 404);
  }
  if (user.verification_status !== 'verified') {
    throw httpError('Only administrator-verified accounts can reset their password.', 403);
  }

  const code = String(crypto.randomInt(100000, 999999));
  const otpHash = hashOtp(normalizedEmail, code);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  runInTransaction(db, () => {
    // Invalidate previous unused reset codes for this user
    db.prepare(`UPDATE password_reset_tokens SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL`).run(
      user.user_id
    );

    db.prepare(
      `INSERT INTO password_reset_tokens (user_id, otp_hash, expires_at) VALUES (?, ?, ?)`
    ).run(user.user_id, otpHash, expiresAt);

    dispatchNotification(db, {
      userId: user.user_id,
      eventType: 'password_reset_requested',
      title: 'EWRM Password Reset Verification Code',
      message: `Your password reset verification code is ${code}. It expires in 15 minutes. If you did not request this, ignore this message.`,
      channels: ['email', 'in_app'],
      relatedEntityType: 'user',
      relatedEntityId: user.user_id
    });

    recordAudit(db, {
      actorId: user.user_id,
      action: 'PASSWORD_RESET_REQUESTED',
      entityType: 'user',
      entityId: user.user_id
    });
  });

  const externalMail = mailer.isExternalEmailConfigured();
  return {
    message: externalMail
      ? `A 6-digit verification code has been sent to ${normalizedEmail}.`
      : `Verification code generated for ${normalizedEmail} (local dev mail preview active because SMTP_HOST is not configured).`,
    email: normalizedEmail,
    expires_in_minutes: 15,
    mail_transport: externalMail ? 'external' : 'local_preview',
    dev_verification_code: externalMail ? undefined : code
  };
}

function validateResetRecord(db, email, code, consumeOnSuccess = false) {
  if (!email || !code) {
    throw httpError('Registered email and 6-digit verification code are required.', 400);
  }
  const normalizedEmail = String(email).trim().toLowerCase();
  const user = toPlain(db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(normalizedEmail));
  if (!user) {
    throw httpError('No account found with that registered email address.', 404);
  }

  const record = toPlain(
    db
      .prepare(
        `SELECT * FROM password_reset_tokens
         WHERE user_id = ? AND used_at IS NULL
         ORDER BY reset_id DESC
         LIMIT 1`
      )
      .get(user.user_id)
  );

  if (!record) {
    throw httpError('No active password reset code found. Please request a new code.', 400);
  }
  if (record.attempts >= 5) {
    throw httpError('Too many invalid verification attempts. Please request a new code.', 429);
  }
  if (new Date(record.expires_at).getTime() < Date.now()) {
    throw httpError('Verification code has expired. Please request a new code.', 400);
  }

  const expectedHash = hashOtp(normalizedEmail, code);
  const matches = crypto.timingSafeEqual(Buffer.from(record.otp_hash), Buffer.from(expectedHash));
  if (!matches) {
    db.prepare(`UPDATE password_reset_tokens SET attempts = attempts + 1 WHERE reset_id = ?`).run(
      record.reset_id
    );
    throw httpError('Invalid verification code.', 400);
  }

  if (consumeOnSuccess) {
    db.prepare(`UPDATE password_reset_tokens SET used_at = datetime('now') WHERE reset_id = ?`).run(
      record.reset_id
    );
  }

  return user;
}

/**
 * Verifies the 6-digit reset code sent to the user's registered email.
 */
function verifyPasswordResetCode(db, { email, code }) {
  validateResetRecord(db, email, code, false);
  return { verified: true, email: String(email).trim().toLowerCase() };
}

/**
 * Completes password reset after verifying the registered-email code and enforcing password policy.
 */
function resetPasswordWithCode(db, { email, code, new_password }) {
  if (!new_password) {
    throw httpError('New password is required.', 400);
  }
  const strength = validatePasswordStrength(new_password);
  if (!strength.valid) {
    throw httpError(strength.reason, 400);
  }

  return runInTransaction(db, () => {
    const user = validateResetRecord(db, email, code, true);
    const newHash = hashPassword(new_password);

    db.prepare(
      `UPDATE users
       SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL, updated_at = datetime('now')
       WHERE user_id = ?`
    ).run(newHash, user.user_id);

    dispatchNotification(db, {
      userId: user.user_id,
      eventType: 'password_reset_completed',
      title: 'Password Successfully Reset',
      message: `Your EWRM account password (@${user.username}) was reset via email verification.`,
      channels: ['in_app', 'email'],
      relatedEntityType: 'user',
      relatedEntityId: user.user_id
    });

    recordAudit(db, {
      actorId: user.user_id,
      action: 'PASSWORD_RESET_COMPLETED',
      entityType: 'user',
      entityId: user.user_id
    });

    return { reset: true, username: user.username };
  });
}

module.exports = {
  registerUser,
  loginUser,
  verifyUserCredentials,
  getUserById,
  listUsers,
  updateProfile,
  changePassword,
  completeOnboarding,
  unlockUserAccount,
  requestPasswordReset,
  verifyPasswordResetCode,
  resetPasswordWithCode,
  sanitizeUser
};
