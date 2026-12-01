const { URL } = require('node:url');
const { verifyToken } = require('./utils/security');
const { toPlain } = require('./db/database');
const identity = require('./modules/identity');
const paymentDetails = require('./modules/paymentDetails');
const listings = require('./modules/listings');
const valuation = require('./modules/valuation');
const offers = require('./modules/offers');
const transactions = require('./modules/transactions');
const notifications = require('./modules/notifications');
const backup = require('./modules/backup');
const audit = require('./modules/audit');

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Request payload too large.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON request body.'), { statusCode: 400 }));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function authenticateRequest(req, db) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    throw Object.assign(new Error('Authentication required.'), { statusCode: 401 });
  }
  const token = header.slice('Bearer '.length).trim();
  const payload = verifyToken(token);
  if (!payload || !payload.user_id) {
    throw Object.assign(new Error('Invalid or expired session token.'), { statusCode: 401 });
  }
  const user = toPlain(db.prepare('SELECT * FROM users WHERE user_id = ?').get(payload.user_id));
  if (!user) {
    throw Object.assign(new Error('Account no longer exists.'), { statusCode: 401 });
  }
  if (user.verification_status !== 'verified') {
    throw Object.assign(new Error('Account is not verified.'), { statusCode: 403 });
  }
  return identity.sanitizeUser(user);
}

function requireRoles(user, allowedRoles) {
  if (!allowedRoles.includes(user.role)) {
    throw Object.assign(new Error(`Access denied for role "${user.role}".`), { statusCode: 403 });
  }
}

/**
 * Handles all /api/* REST endpoints. Returns true if handled, false otherwise.
 */
async function handleApiRequest(req, res, db, options = {}) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/')) return false;

  const method = req.method.toUpperCase();
  const query = Object.fromEntries(url.searchParams.entries());

  try {
    // Public Health Check
    if (method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, { status: 'ok', service: 'EWRM', timestamp: new Date().toISOString() });
      return true;
    }

    // Auth: Register (FR-1.1, FR-1.2)
    if (method === 'POST' && pathname === '/api/auth/register') {
      const body = await readJsonBody(req);
      const user = identity.registerUser(db, body);
      sendJson(res, 201, {
        message: 'Registration submitted. Awaiting administrator credential verification.',
        user
      });
      return true;
    }

    // Auth: Login (FR-1.5, NFR-3.3)
    if (method === 'POST' && pathname === '/api/auth/login') {
      const body = await readJsonBody(req);
      const result = identity.loginUser(db, body);
      sendJson(res, 200, result);
      return true;
    }

    // Auth: Forgot Password via Registered Email
    if (method === 'POST' && pathname === '/api/auth/forgot-password') {
      const body = await readJsonBody(req);
      const result = identity.requestPasswordReset(db, body);
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'POST' && pathname === '/api/auth/verify-reset-code') {
      const body = await readJsonBody(req);
      const result = identity.verifyPasswordResetCode(db, body);
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'POST' && pathname === '/api/auth/reset-password') {
      const body = await readJsonBody(req);
      const result = identity.resetPasswordWithCode(db, body);
      sendJson(res, 200, result);
      return true;
    }

    // All remaining endpoints require authentication (NFR-3.1)
    const currentUser = authenticateRequest(req, db);

    // Current User Profile & Password (FR-2.1, FR-2.2)
    if (method === 'GET' && pathname === '/api/profile') {
      sendJson(res, 200, {
        user: identity.getUserById(db, currentUser.user_id),
        payment_profile: paymentDetails.getPaymentProfile(db, currentUser.user_id)
      });
      return true;
    }

    if (method === 'PUT' && pathname === '/api/profile') {
      const body = await readJsonBody(req);
      const updated = identity.updateProfile(db, currentUser.user_id, body, options.uploadDir);
      sendJson(res, 200, { user: updated });
      return true;
    }

    if (method === 'PUT' && pathname === '/api/profile/password') {
      const body = await readJsonBody(req);
      const result = identity.changePassword(db, currentUser.user_id, body);
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'POST' && pathname === '/api/profile/onboarding') {
      const updated = identity.completeOnboarding(db, currentUser.user_id);
      sendJson(res, 200, { user: updated });
      return true;
    }

    // Payment Details (FR-3.1 - FR-3.3)
    if (method === 'GET' && pathname === '/api/payment-profile') {
      sendJson(res, 200, {
        payment_profile: paymentDetails.getPaymentProfile(db, currentUser.user_id)
      });
      return true;
    }

    if (method === 'PUT' && pathname === '/api/payment-profile') {
      const body = await readJsonBody(req);
      const profile = paymentDetails.upsertPaymentProfile(db, currentUser.user_id, body);
      sendJson(res, 200, { payment_profile: profile });
      return true;
    }

    // Listings (FR-4, FR-5)
    if (method === 'GET' && pathname === '/api/listings') {
      const items = listings.searchListings(db, currentUser, query);
      sendJson(res, 200, { listings: items });
      return true;
    }

    if (method === 'POST' && pathname === '/api/listings') {
      requireRoles(currentUser, ['seller']);
      const body = await readJsonBody(req);
      const created = listings.createListing(db, currentUser.user_id, body, options.uploadDir);
      sendJson(res, 201, { listing: created });
      return true;
    }

    let match = /^\/api\/listings\/(\d+)$/.exec(pathname);
    if (match && method === 'GET') {
      const item = listings.getListingById(db, match[1], currentUser);
      sendJson(res, 200, { listing: item });
      return true;
    }

    match = /^\/api\/listings\/(\d+)\/withdraw$/.exec(pathname);
    if (match && method === 'POST') {
      requireRoles(currentUser, ['seller']);
      const updated = listings.withdrawListing(db, currentUser.user_id, match[1]);
      sendJson(res, 200, { listing: updated });
      return true;
    }

    // Admin Valuation (FR-8.1, FR-8.2)
    match = /^\/api\/listings\/(\d+)\/valuation$/.exec(pathname);
    if (match && method === 'POST') {
      requireRoles(currentUser, ['admin']);
      const body = await readJsonBody(req);
      const updated = valuation.reviewListingValuation(db, currentUser.user_id, match[1], body);
      sendJson(res, 200, { listing: updated });
      return true;
    }

    // Offers (FR-4.5, FR-6.2, FR-7.2)
    match = /^\/api\/listings\/(\d+)\/offers$/.exec(pathname);
    if (match && method === 'GET') {
      const items = offers.listListingOffers(db, match[1], currentUser);
      sendJson(res, 200, { offers: items });
      return true;
    }
    if (match && method === 'POST') {
      requireRoles(currentUser, ['refurbisher', 'recycler']);
      const body = await readJsonBody(req);
      const created = offers.submitOffer(db, currentUser, match[1], body);
      sendJson(res, 201, { offer: created });
      return true;
    }

    if (method === 'GET' && pathname === '/api/offers/mine') {
      requireRoles(currentUser, ['refurbisher', 'recycler']);
      sendJson(res, 200, { offers: offers.listBuyerOffers(db, currentUser.user_id) });
      return true;
    }

    match = /^\/api\/offers\/(\d+)\/accept$/.exec(pathname);
    if (match && method === 'POST') {
      requireRoles(currentUser, ['seller']);
      const transaction = offers.acceptOffer(db, currentUser.user_id, match[1]);
      sendJson(res, 200, { transaction });
      return true;
    }

    // Transactions, Payments, Pickups & Processing (FR-6, FR-7, FR-9)
    if (method === 'GET' && pathname === '/api/transactions') {
      sendJson(res, 200, { transactions: transactions.listTransactionsForUser(db, currentUser) });
      return true;
    }

    match = /^\/api\/transactions\/([A-Za-z0-9-]+)$/.exec(pathname);
    if (match && method === 'GET') {
      sendJson(res, 200, { transaction: transactions.getTransactionAuthorized(db, match[1], currentUser) });
      return true;
    }

    match = /^\/api\/transactions\/([A-Za-z0-9-]+)\/pay$/.exec(pathname);
    if (match && method === 'POST') {
      requireRoles(currentUser, ['refurbisher', 'recycler']);
      const body = await readJsonBody(req);
      const txn = transactions.submitBuyerPayment(db, currentUser.user_id, match[1], body);
      sendJson(res, 200, { transaction: txn });
      return true;
    }

    match = /^\/api\/transactions\/([A-Za-z0-9-]+)\/payment-review$/.exec(pathname);
    if (match && method === 'POST') {
      requireRoles(currentUser, ['admin']);
      const body = await readJsonBody(req);
      const txn = transactions.reviewPayment(db, currentUser.user_id, match[1], body);
      sendJson(res, 200, { transaction: txn });
      return true;
    }

    match = /^\/api\/transactions\/([A-Za-z0-9-]+)\/pickup$/.exec(pathname);
    if (match && method === 'POST') {
      const body = await readJsonBody(req);
      const txn = transactions.updatePickup(db, currentUser, match[1], body);
      sendJson(res, 200, { transaction: txn });
      return true;
    }

    match = /^\/api\/transactions\/([A-Za-z0-9-]+)\/processing$/.exec(pathname);
    if (match && method === 'POST') {
      requireRoles(currentUser, ['refurbisher', 'recycler', 'admin']);
      const body = await readJsonBody(req);
      const txn = transactions.addProcessingUpdate(db, currentUser, match[1], body);
      sendJson(res, 200, { transaction: txn });
      return true;
    }

    // Notifications (FR-10)
    if (method === 'GET' && pathname === '/api/notifications') {
      const list = notifications.listUserNotifications(db, currentUser.user_id, {
        channel: query.channel || null,
        unreadOnly: query.unread === 'true'
      });
      const unread_count = notifications.getUnreadCount(db, currentUser.user_id);
      sendJson(res, 200, { notifications: list, unread_count });
      return true;
    }

    match = /^\/api\/notifications\/(\d+|all)\/read$/.exec(pathname);
    if (match && method === 'POST') {
      const result = notifications.markAsRead(db, currentUser.user_id, match[1]);
      sendJson(res, 200, result);
      return true;
    }

    // Admin Endpoints (FR-1.3, FR-9.4, NFR-2.3, NFR-8.2)
    if (method === 'GET' && pathname === '/api/admin/users') {
      requireRoles(currentUser, ['admin']);
      const users = identity.listUsers(db, { status: query.status || null, role: query.role || null });
      sendJson(res, 200, { users });
      return true;
    }

    match = /^\/api\/admin\/users\/(\d+)\/verify$/.exec(pathname);
    if (match && method === 'POST') {
      requireRoles(currentUser, ['admin']);
      const body = await readJsonBody(req);
      const user = identity.verifyUserCredentials(db, currentUser.user_id, match[1], body);
      sendJson(res, 200, { user });
      return true;
    }

    match = /^\/api\/admin\/users\/(\d+)\/unlock$/.exec(pathname);
    if (match && method === 'POST') {
      requireRoles(currentUser, ['admin']);
      const user = identity.unlockUserAccount(db, currentUser.user_id, match[1]);
      sendJson(res, 200, { user });
      return true;
    }

    if (method === 'GET' && pathname === '/api/admin/audit-logs') {
      requireRoles(currentUser, ['admin']);
      sendJson(res, 200, { audit_logs: audit.listAuditLogs(db, Number(query.limit || 100)) });
      return true;
    }

    if (method === 'GET' && pathname === '/api/admin/backups') {
      requireRoles(currentUser, ['admin']);
      sendJson(res, 200, { backups: backup.listBackups(options.backupDir) });
      return true;
    }

    if (method === 'POST' && pathname === '/api/admin/backups') {
      requireRoles(currentUser, ['admin']);
      const created = backup.createBackup(db, {
        dbPath: options.dbPath,
        backupDir: options.backupDir,
        uploadDir: options.uploadDir,
        actorId: currentUser.user_id
      });
      sendJson(res, 201, { backup: created });
      return true;
    }

    sendJson(res, 404, { error: `API route not found: ${method} ${pathname}` });
    return true;
  } catch (err) {
    const status = err.statusCode || 500;
    if (status >= 500) {
      console.error('API Error:', err);
    }
    sendJson(res, status, { error: err.message || 'Internal server error.' });
    return true;
  }
}

module.exports = {
  handleApiRequest
};
