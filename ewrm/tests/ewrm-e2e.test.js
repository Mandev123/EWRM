const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAppServer } = require('../src/server');
const { createBackup, restoreBackup } = require('../src/modules/backup');
const config = require('../src/config');

function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ewrm-test-'));
}

/**
 * Invokes the server's HTTP requestHandler in-process without opening TCP sockets,
 * exercising full HTTP routing, header checks, JSON body parsing, and static file serving.
 */
function api(app, pathStr, { method = 'GET', token = null, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.url = pathStr;
    req.method = method;
    req.headers = { host: '127.0.0.1:3000', 'content-type': 'application/json' };
    if (token) req.headers.authorization = `Bearer ${token}`;
    req.destroy = () => {};

    const resHeaders = {};
    const chunks = [];
    const res = {
      statusCode: 200,
      setHeader(k, v) {
        resHeaders[k.toLowerCase()] = v;
      },
      writeHead(code, hdrs = {}) {
        this.statusCode = code;
        for (const [k, v] of Object.entries(hdrs)) {
          resHeaders[k.toLowerCase()] = v;
        }
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsed = {};
        if ((resHeaders['content-type'] || '').includes('application/json')) {
          try {
            parsed = JSON.parse(raw);
          } catch {
            parsed = {};
          }
        }
        resolve({ status: this.statusCode, headers: resHeaders, data: parsed, text: raw });
      }
    };

    Promise.resolve(app.requestHandler(req, res)).catch(reject);

    queueMicrotask(() => {
      if (body !== null && body !== undefined) {
        req.emit('data', Buffer.from(JSON.stringify(body), 'utf8'));
      }
      req.emit('end');
    });
  });
}

describe('EWRM End-to-End SRS v1.0 Verification', () => {
  let tmpDir;
  let app;

  before(() => {
    tmpDir = createTempDir();
    app = createAppServer({
      dbPath: path.join(tmpDir, 'test.db'),
      uploadDir: path.join(tmpDir, 'uploads'),
      backupDir: path.join(tmpDir, 'backups'),
      enableScheduledBackup: false
    });
  });

  after(async () => {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('Health check, SPA HTML, and downloadable PDF guides exist (Section 2.5)', async () => {
    const health = await api(app, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');

    const home = await api(app, '/');
    assert.equal(home.status, 200);
    assert.ok(home.text.includes('Electronic Waste Reverse Marketplace'));

    const authJs = await api(app, '/js/auth.js');
    assert.equal(authJs.status, 200);
    assert.ok(authJs.text.includes('home-navbar'));
    assert.ok(authJs.text.includes('nav-login-btn'));

    for (const imgPath of [
      '/images/ewaste-sorting.jpg',
      '/images/ewaste-refurbish.jpg',
      '/images/ewaste-recycling.jpg'
    ]) {
      const imgRes = await api(app, imgPath);
      assert.equal(imgRes.status, 200);
      assert.equal(imgRes.headers['content-type'], 'image/jpeg');
    }

    assert.ok(!/gemini|antigravity/i.test(config.DATA_DIR));
    assert.ok(!/gemini|antigravity/i.test(config.UPLOAD_DIR));
    assert.ok(!/gemini|antigravity/i.test(config.BACKUP_DIR));

    for (const doc of ['/docs/seller-guide.pdf', '/docs/buyer-guide.pdf']) {
      const res = await api(app, doc);
      assert.equal(res.status, 200);
      assert.equal(res.headers['content-type'], 'application/pdf');
      assert.ok(res.text.startsWith('%PDF-1.4'));
      assert.ok(res.text.trimEnd().endsWith('%%EOF'));
    }
  });

  test('Registration, Admin Verification, Lockout after 5 failures, and RBAC (FR-1, NFR-3)', async () => {
    // Weak password rejected
    const weakReg = await api(app, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'weak_user',
        name: 'Weak User',
        email: 'weak@example.com',
        phone: '+919999999999',
        role: 'seller',
        password: 'weak'
      }
    });
    assert.equal(weakReg.status, 400);

    // Valid seller & buyer registrations
    const regSeller = await api(app, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'seller_e2e',
        name: 'E2E Seller',
        email: 'seller_e2e@example.com',
        phone: '+919876543210',
        role: 'seller',
        password: 'Password@123'
      }
    });
    assert.equal(regSeller.status, 201);
    assert.equal(regSeller.data.user.verification_status, 'pending');

    // Pending user cannot log in (FR-1.3)
    const pendingLogin = await api(app, '/api/auth/login', {
      method: 'POST',
      body: { username: 'seller_e2e', password: 'Password@123' }
    });
    assert.equal(pendingLogin.status, 403);

    // Register a buyer who will be rejected
    const regRejected = await api(app, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'bad_buyer',
        name: 'Unverified Buyer',
        email: 'bad_buyer@example.com',
        phone: '+919876543211',
        role: 'recycler',
        certification_id: 'INVALID-00',
        password: 'Password@123'
      }
    });
    assert.equal(regRejected.status, 201);

    // Admin logs in
    const adminLogin = await api(app, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'Admin@123' }
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token;

    // Admin approves seller_e2e and rejects bad_buyer
    const verifyRes = await api(app, `/api/admin/users/${regSeller.data.user.user_id}/verify`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'verified', remarks: 'ID checked' }
    });
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.data.user.verification_status, 'verified');

    const rejectRes = await api(app, `/api/admin/users/${regRejected.data.user.user_id}/verify`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'rejected', remarks: 'Invalid license' }
    });
    assert.equal(rejectRes.status, 200);

    // Rejected user login fails (Alternate Flow)
    const rejectedLogin = await api(app, '/api/auth/login', {
      method: 'POST',
      body: { username: 'bad_buyer', password: 'Password@123' }
    });
    assert.equal(rejectedLogin.status, 403);

    // NFR-3.3: 5 consecutive failed attempts lock the account
    for (let i = 0; i < 4; i++) {
      const fail = await api(app, '/api/auth/login', {
        method: 'POST',
        body: { username: 'seller_e2e', password: 'WrongPassword!1' }
      });
      assert.equal(fail.status, 401);
    }
    const fifthFail = await api(app, '/api/auth/login', {
      method: 'POST',
      body: { username: 'seller_e2e', password: 'WrongPassword!1' }
    });
    assert.equal(fifthFail.status, 423);

    // Even valid password fails while locked
    const lockedAttempt = await api(app, '/api/auth/login', {
      method: 'POST',
      body: { username: 'seller_e2e', password: 'Password@123' }
    });
    assert.equal(lockedAttempt.status, 423);

    // Admin unlocks account, then seller logs in cleanly
    const unlock = await api(app, `/api/admin/users/${regSeller.data.user.user_id}/unlock`, {
      method: 'POST',
      token: adminToken
    });
    assert.equal(unlock.status, 200);

    const sellerLogin = await api(app, '/api/auth/login', {
      method: 'POST',
      body: { username: 'seller_e2e', password: 'Password@123' }
    });
    assert.equal(sellerLogin.status, 200);

    // Verify FR-1.4 SMS & Email confirmation notifications were dispatched
    const notifs = await api(app, '/api/notifications', { token: sellerLogin.data.token });
    assert.equal(notifs.status, 200);
    const channels = new Set(notifs.data.notifications.map((n) => n.channel));
    assert.ok(channels.has('email'));
    assert.ok(channels.has('sms'));
    assert.ok(channels.has('in_app'));

    // NFR-3.2 RBAC: Seller cannot access Admin routes
    const forbidden = await api(app, '/api/admin/users', { token: sellerLogin.data.token });
    assert.equal(forbidden.status, 403);
  });

  test('UC-01 Complete Flow: Profile/Payment -> Listing -> Valuation -> Search -> Offers -> Transaction -> Payment Review -> Pickup -> Processing (FR-2 to FR-10)', async () => {
    const sellerLogin = await api(app, '/api/auth/login', {
      method: 'POST',
      body: { username: 'seller_e2e', password: 'Password@123' }
    });
    const sellerToken = sellerLogin.data.token;

    const refurbLogin = await api(app, '/api/auth/login', {
      method: 'POST',
      body: { username: 'greenrevive_refurb', password: 'Buyer@123' }
    });
    const refurbToken = refurbLogin.data.token;

    const recyclerLogin = await api(app, '/api/auth/login', {
      method: 'POST',
      body: { username: 'ecoloop_recycler', password: 'Buyer@123' }
    });
    const recyclerToken = recyclerLogin.data.token;

    const adminLogin = await api(app, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'Admin@123' }
    });
    const adminToken = adminLogin.data.token;

    // FR-2.1 Profile update & FR-3.1-3.3 Payment Details
    const profRes = await api(app, '/api/profile', {
      method: 'PUT',
      token: sellerToken,
      body: { phone: '+919876500001', email: 'seller_e2e@example.com', service_area: 'Guwahati' }
    });
    assert.equal(profRes.status, 200);

    const payProfileRes = await api(app, '/api/payment-profile', {
      method: 'PUT',
      token: sellerToken,
      body: {
        preferred_method: 'both',
        is_company: false,
        account_holder_name: 'E2E Seller',
        bank_name: 'SBI',
        account_number: '123456789012',
        ifsc_code: 'SBIN0001234',
        bank_branch: 'Guwahati',
        upi_id: 'e2eseller@okaxis',
        upi_phone: '+919876500001'
      }
    });
    assert.equal(payProfileRes.status, 200);
    assert.equal(payProfileRes.data.payment_profile.account_number_masked, '********9012');

    // FR-4.1-4.4 Create Listing with uploaded SVG photo and purchase bill
    const svgBase64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>').toString('base64');
    const createListing = await api(app, '/api/listings', {
      method: 'POST',
      token: sellerToken,
      body: {
        item_type: 'Workstation',
        brand_name: 'Apple Mac Studio',
        purchase_date: '2023-03-10',
        condition: 'partially_working',
        description: 'M1 Max studio unit with power supply fault.',
        quantity: 2,
        seller_base_price: 38000,
        pickup_location: 'GS Road, Guwahati',
        preferred_pickup_time: '2026-12-10 15:00',
        photo_file: { fileName: 'studio.svg', dataUrl: `data:image/svg+xml;base64,${svgBase64}` },
        bill_file: { fileName: 'bill.svg', dataUrl: `data:image/svg+xml;base64,${svgBase64}` }
      }
    });
    assert.equal(createListing.status, 201);
    const listingId = createListing.data.listing.listing_id;
    assert.equal(createListing.data.listing.status, 'pending_valuation');
    assert.equal(createListing.data.listing.media.length, 2);

    // Verify uploaded media is servable over static /uploads/ route
    const mediaFetch = await api(app, createListing.data.listing.media[0].storage_reference);
    assert.equal(mediaFetch.status, 200);

    // Before valuation, buyer search does NOT show pending listing
    const preSearch = await api(app, '/api/listings?q=Mac%20Studio', { token: refurbToken });
    assert.equal(preSearch.data.listings.length, 0);

    // FR-8.1-8.2 Admin approves valuation
    const valRes = await api(app, `/api/listings/${listingId}/valuation`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'approved', approved_base_price: 40000, remarks: 'Checked invoice and chassis' }
    });
    assert.equal(valRes.status, 200);
    assert.equal(valRes.data.listing.status, 'approved');
    assert.equal(valRes.data.listing.approved_base_price, 40000);

    // FR-5.1-5.4 Buyer searches and filters approved listing
    const postSearch = await api(
      app,
      '/api/listings?q=Studio&item_type=Workstation&pickup_location=Guwahati&sort=price_desc',
      { token: refurbToken }
    );
    assert.equal(postSearch.status, 200);
    assert.equal(postSearch.data.listings.length, 1);
    assert.equal(postSearch.data.listings[0].approved_base_price, 40000);

    // FR-6.2 & FR-7.2 Multiple buyers submit competing offers
    const offer1 = await api(app, `/api/listings/${listingId}/offers`, {
      method: 'POST',
      token: refurbToken,
      body: { offer_amount: 44000, expected_pickup_datetime: '2026-12-10 15:00', remarks: 'Refurbish offer' }
    });
    assert.equal(offer1.status, 201);

    const offer2 = await api(app, `/api/listings/${listingId}/offers`, {
      method: 'POST',
      token: recyclerToken,
      body: { offer_amount: 41000, expected_pickup_datetime: '2026-12-11 11:00', remarks: 'Recycling offer' }
    });
    assert.equal(offer2.status, 201);

    // Seller compares offers and accepts higher offer (FR-4.5)
    const offersList = await api(app, `/api/listings/${listingId}/offers`, { token: sellerToken });
    assert.equal(offersList.data.offers.length, 2);

    const acceptRes = await api(app, `/api/offers/${offer1.data.offer.offer_id}/accept`, {
      method: 'POST',
      token: sellerToken
    });
    assert.equal(acceptRes.status, 200);
    const txnId = acceptRes.data.transaction.transaction_id;
    assert.ok(txnId.startsWith('TXN-'));

    // FR-9.1-9.4 Buyer submits payment and Admin approves payment
    const payRes = await api(app, `/api/transactions/${txnId}/pay`, {
      method: 'POST',
      token: refurbToken,
      body: { payment_method: 'upi', payment_reference: 'UTR-E2E-77123' }
    });
    assert.equal(payRes.status, 200);
    assert.equal(payRes.data.transaction.status, 'payment_submitted');

    const reviewRes = await api(app, `/api/transactions/${txnId}/payment-review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'approved', remarks: 'UTR matched' }
    });
    assert.equal(reviewRes.status, 200);
    assert.equal(reviewRes.data.transaction.status, 'payment_verified');

    // FR-7.4 Pickup confirmation by buyer and seller, then collected
    await api(app, `/api/transactions/${txnId}/pickup`, {
      method: 'POST',
      token: refurbToken,
      body: { action: 'confirm', location: 'GS Road, Guwahati', scheduled_datetime: '2026-12-10 15:00' }
    });
    const sellerConfirm = await api(app, `/api/transactions/${txnId}/pickup`, {
      method: 'POST',
      token: sellerToken,
      body: { action: 'confirm' }
    });
    assert.equal(sellerConfirm.data.transaction.pickup.pickup_status, 'confirmed');

    const collected = await api(app, `/api/transactions/${txnId}/pickup`, {
      method: 'POST',
      token: refurbToken,
      body: { action: 'collect', notes: 'Signed handover receipt' }
    });
    assert.equal(collected.data.transaction.pickup.pickup_status, 'collected');

    // FR-7.5 Refurbishment status updates through completion
    await api(app, `/api/transactions/${txnId}/processing`, {
      method: 'POST',
      token: refurbToken,
      body: { processing_status: 'refurbishing', notes: 'Replacing power unit' }
    });
    const completed = await api(app, `/api/transactions/${txnId}/processing`, {
      method: 'POST',
      token: refurbToken,
      body: { processing_status: 'completed', notes: 'Units refurbished and certified' }
    });
    assert.equal(completed.status, 200);
    assert.equal(completed.data.transaction.status, 'completed');
    assert.equal(completed.data.transaction.processing_updates.length, 2);
  });

  test('Login alert notification and Forgot Password registered-email verification flow', async () => {
    // Login triggers login_alert notification
    const loginRes = await api(app, '/api/auth/login', {
      method: 'POST',
      body: { username: 'ananya_seller', password: 'Seller@123' }
    });
    assert.equal(loginRes.status, 200);
    const notifs = await api(app, '/api/notifications', { token: loginRes.data.token });
    assert.ok(notifs.data.notifications.some((n) => n.event_type === 'login_alert' && n.channel === 'email'));

    // Unknown email rejected
    const missing = await api(app, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'nonexistent@example.com' }
    });
    assert.equal(missing.status, 404);

    // Registered email receives 6-digit verification code
    const reqReset = await api(app, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'ananya@example.com' }
    });
    assert.equal(reqReset.status, 200);
    const code = reqReset.data.dev_verification_code;
    assert.match(code, /^\d{6}$/);

    // Wrong code fails
    const badCode = await api(app, '/api/auth/verify-reset-code', {
      method: 'POST',
      body: { email: 'ananya@example.com', code: '000000' }
    });
    assert.equal(badCode.status, 400);

    // Valid code verifies
    const goodCode = await api(app, '/api/auth/verify-reset-code', {
      method: 'POST',
      body: { email: 'ananya@example.com', code }
    });
    assert.equal(goodCode.status, 200);
    assert.equal(goodCode.data.verified, true);

    // Reset password using verified code
    const resetRes = await api(app, '/api/auth/reset-password', {
      method: 'POST',
      body: { email: 'ananya@example.com', code, new_password: 'NewSeller@456' }
    });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.data.reset, true);

    // Reusing consumed code fails
    const reuseRes = await api(app, '/api/auth/reset-password', {
      method: 'POST',
      body: { email: 'ananya@example.com', code, new_password: 'Another@789' }
    });
    assert.equal(reuseRes.status, 400);

    // Old password fails; new password succeeds
    const oldLogin = await api(app, '/api/auth/login', {
      method: 'POST',
      body: { username: 'ananya_seller', password: 'Seller@123' }
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await api(app, '/api/auth/login', {
      method: 'POST',
      body: { username: 'ananya_seller', password: 'NewSeller@456' }
    });
    assert.equal(newLogin.status, 200);
  });

  test('Backup creation and restore preserve database integrity (NFR-2.3, NFR-7.2)', () => {
    const snap = createBackup(app.db, {
      dbPath: path.join(tmpDir, 'test.db'),
      backupDir: path.join(tmpDir, 'backups'),
      uploadDir: path.join(tmpDir, 'uploads')
    });
    assert.ok(snap.db_backed_up);

    const restoreTargetDb = path.join(tmpDir, 'restored.db');
    const restored = restoreBackup(snap.snapshot_name, {
      dbPath: restoreTargetDb,
      backupDir: path.join(tmpDir, 'backups'),
      uploadDir: path.join(tmpDir, 'restored-uploads')
    });
    assert.equal(restored.restored, snap.snapshot_name);
    assert.ok(fs.existsSync(restoreTargetDb));
  });
});
