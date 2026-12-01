const fs = require('node:fs');
const path = require('node:path');
const config = require('../config');
const { createDatabase, runInTransaction } = require('./database');
const { hashPassword } = require('../utils/security');
const { dispatchNotification } = require('../modules/notifications');

function writeSampleSvg(uploadDir, filename, title, subtitle, bg = '#0f3d2e', accent = '#34d399') {
  fs.mkdirSync(uploadDir, { recursive: true });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">
  <rect width="640" height="400" rx="16" fill="${bg}"/>
  <rect x="24" y="24" width="592" height="352" rx="12" fill="none" stroke="${accent}" stroke-width="2" stroke-opacity="0.45"/>
  <circle cx="320" cy="155" r="52" fill="${accent}" fill-opacity="0.18" stroke="${accent}" stroke-width="3"/>
  <text x="320" y="163" text-anchor="middle" font-family="system-ui, sans-serif" font-size="22" font-weight="700" fill="#ffffff">E-WASTE</text>
  <text x="320" y="255" text-anchor="middle" font-family="system-ui, sans-serif" font-size="24" font-weight="700" fill="#ffffff">${title}</text>
  <text x="320" y="290" text-anchor="middle" font-family="system-ui, sans-serif" font-size="16" fill="#d1fae5">${subtitle}</text>
</svg>`;
  fs.writeFileSync(path.join(uploadDir, filename), svg, 'utf8');
  return `/uploads/${filename}`;
}

function seedDatabase(db, { uploadDir = config.UPLOAD_DIR } = {}) {
  const existingCount = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  if (existingCount && Number(existingCount.count) > 0) {
    return { seeded: false };
  }

  const adminPass = hashPassword('Admin@123');
  const sellerPass = hashPassword('Seller@123');
  const buyerPass = hashPassword('Buyer@123');

  const laptopImg = writeSampleSvg(uploadDir, 'seed-laptop.svg', 'ThinkPad T490 Batch', 'Corporate Laptop Lot (Qty 8)');
  const serverImg = writeSampleSvg(uploadDir, 'seed-server.svg', 'Dell PowerEdge R730', 'Decommissioned Rack Server', '#1e293b', '#38bdf8');
  const phoneImg = writeSampleSvg(uploadDir, 'seed-smartphones.svg', 'Mixed Smartphone Scrap', 'Circuit & Battery Recovery Lot', '#312e81', '#a78bfa');
  const billImg = writeSampleSvg(uploadDir, 'seed-bill.svg', 'Purchase Invoice #INV-2023', 'Verified Original Tax Invoice', '#18181b', '#fbbf24');

  return runInTransaction(db, () => {
    const insertUser = db.prepare(
      `INSERT INTO users (
        username, name, email, phone, password_hash, role, account_type,
        company_name, certification_id, service_area, verification_status, onboarding_completed
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const adminId = Number(
      insertUser.run(
        'admin',
        'Dr. Kavita Rao',
        'admin@ewrm.local',
        '+91-9800000001',
        adminPass,
        'admin',
        'individual',
        null,
        'ADMIN-SYS-01',
        'Pan-India',
        'verified',
        1
      ).lastInsertRowid
    );

    const seller1Id = Number(
      insertUser.run(
        'ananya_seller',
        'Ananya Verma',
        'ananya@example.com',
        '+91-9811122233',
        sellerPass,
        'seller',
        'individual',
        null,
        null,
        'Guwahati, Assam',
        'verified',
        0
      ).lastInsertRowid
    );

    const seller2Id = Number(
      insertUser.run(
        'rajesh_corp',
        'Rajesh Nair',
        'procurement@horizonit.example.com',
        '+91-9822233344',
        sellerPass,
        'seller',
        'company',
        'Horizon IT Services Pvt Ltd',
        null,
        'Bengaluru, Karnataka',
        'verified',
        1
      ).lastInsertRowid
    );

    const refurbId = Number(
      insertUser.run(
        'greenrevive_refurb',
        'GreenRevive Refurbishers',
        'ops@greenrevive.example.com',
        '+91-9833344455',
        buyerPass,
        'refurbisher',
        'company',
        'GreenRevive Tech LLP',
        'CPCB-REF-2025-884',
        'Assam & North East',
        'verified',
        0
      ).lastInsertRowid
    );

    const recyclerId = Number(
      insertUser.run(
        'ecoloop_recycler',
        'EcoLoop Certified Recyclers',
        'intake@ecoloop.example.com',
        '+91-9844455566',
        buyerPass,
        'recycler',
        'company',
        'EcoLoop Circular Pvt Ltd',
        'CPCB-REC-2025-419',
        'Bengaluru & South India',
        'verified',
        1
      ).lastInsertRowid
    );

    const pendingSellerId = Number(
      insertUser.run(
        'meera_pending',
        'Meera Das',
        'meera.das@example.com',
        '+91-9855566677',
        sellerPass,
        'seller',
        'individual',
        null,
        null,
        'Tezpur, Assam',
        'pending',
        0
      ).lastInsertRowid
    );

    // Payment Profiles
    const insertPay = db.prepare(
      `INSERT INTO payment_profiles (
        user_id, preferred_method, is_company, company_name, account_holder_name,
        bank_name, account_number, ifsc_code, bank_branch, upi_id, upi_phone
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    insertPay.run(
      seller1Id,
      'both',
      0,
      null,
      'Ananya Verma',
      'State Bank of India',
      '309812345678',
      'SBIN0001423',
      'Guwahati Main',
      'ananya@okaxis',
      '+91-9811122233'
    );
    insertPay.run(
      seller2Id,
      'bank_transfer',
      1,
      'Horizon IT Services Pvt Ltd',
      'Horizon IT Services Pvt Ltd',
      'HDFC Bank',
      '50200044556677',
      'HDFC0000123',
      'Indiranagar Bengaluru',
      null,
      null
    );
    insertPay.run(
      refurbId,
      'upi',
      1,
      'GreenRevive Tech LLP',
      null,
      null,
      null,
      null,
      null,
      'greenrevive@icici',
      '+91-9833344455'
    );

    // Listings
    const insertListing = db.prepare(
      `INSERT INTO listings (
        seller_id, item_type, brand_name, purchase_date, condition, description,
        quantity, seller_base_price, approved_base_price, pickup_location, preferred_pickup_time, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const l1 = Number(
      insertListing.run(
        seller1Id,
        'Laptop',
        'Lenovo ThinkPad T490',
        '2021-05-14',
        'partially_working',
        '8 office laptops; 5 boot normally with worn batteries, 3 have display backlight faults. SSDs wiped.',
        8,
        42000,
        45000,
        'Zoo Road, Guwahati, Assam',
        '2026-12-02 11:00',
        'approved'
      ).lastInsertRowid
    );

    const l2 = Number(
      insertListing.run(
        seller2Id,
        'Server',
        'Dell PowerEdge R730',
        '2020-02-10',
        'working',
        'Dual Xeon rack server, 128GB ECC RAM, rails included, decommissioned during cloud migration.',
        2,
        55000,
        58000,
        'Electronic City Phase 1, Bengaluru',
        '2026-12-03 14:30',
        'approved'
      ).lastInsertRowid
    );

    const l3 = Number(
      insertListing.run(
        seller1Id,
        'Smartphone',
        'Assorted Android Devices',
        '2019-11-20',
        'non_functioning',
        '14 non-functioning smartphones for precious metal and component recycling.',
        14,
        7500,
        null,
        'Panbazar, Guwahati, Assam',
        '2026-12-04 10:00',
        'pending_valuation'
      ).lastInsertRowid
    );

    const l4 = Number(
      insertListing.run(
        seller2Id,
        'Workstation',
        'HP Z440 Tower',
        '2020-08-05',
        'partially_working',
        '4 CAD workstations without GPUs, tested power supplies and motherboards.',
        4,
        24000,
        26000,
        'Whitefield, Bengaluru',
        '2026-12-01 16:00',
        'offer_accepted'
      ).lastInsertRowid
    );

    // Media attachments
    const insertMedia = db.prepare(
      `INSERT INTO listing_media (listing_id, media_type, file_name, mime_type, storage_reference)
       VALUES (?, ?, ?, ?, ?)`
    );
    insertMedia.run(l1, 'photo', 'thinkpad-lot.svg', 'image/svg+xml', laptopImg);
    insertMedia.run(l1, 'purchase_bill', 'invoice-thinkpad.svg', 'image/svg+xml', billImg);
    insertMedia.run(l2, 'photo', 'dell-poweredge.svg', 'image/svg+xml', serverImg);
    insertMedia.run(l3, 'photo', 'smartphone-scrap.svg', 'image/svg+xml', phoneImg);
    insertMedia.run(l4, 'photo', 'hp-z440.svg', 'image/svg+xml', serverImg);

    // Valuations
    const insertVal = db.prepare(
      `INSERT INTO valuations (listing_id, admin_id, approved_base_price, review_status, remarks)
       VALUES (?, ?, ?, 'approved', ?)`
    );
    insertVal.run(l1, adminId, 45000, 'Inspected photos and invoice; RAM/CPU salvage value supports ₹45,000 base.');
    insertVal.run(l2, adminId, 58000, 'Verified enterprise server condition; strong refurbishment demand.');
    insertVal.run(l4, adminId, 26000, 'Approved base valuation after chassis and PSU verification.');

    // Offers on l1 (competing offers so Seller can compare & choose)
    const insertOffer = db.prepare(
      `INSERT INTO offers (listing_id, buyer_id, offer_amount, remarks, expected_pickup_datetime, status)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    insertOffer.run(
      l1,
      refurbId,
      48500,
      'We can refurbish 5+ units and responsibly recycle remaining boards. Van pickup included.',
      '2026-12-02 11:30',
      'pending'
    );
    insertOffer.run(
      l1,
      recyclerId,
      46000,
      'Bulk material recovery offer with CPCB recycling certificate.',
      '2026-12-03 10:00',
      'pending'
    );

    // Accepted offer & active transaction on l4
    const acceptedOfferId = Number(
      insertOffer.run(
        l4,
        refurbId,
        28500,
        'Accepted refurbishment offer with onsite data sanitization confirmation.',
        '2026-12-01 16:00',
        'accepted'
      ).lastInsertRowid
    );

    const txnId = 'TXN-20261127-DEMO01';
    db.prepare(
      `INSERT INTO transactions (transaction_id, listing_id, accepted_offer_id, seller_id, buyer_id, amount, status)
       VALUES (?, ?, ?, ?, ?, ?, 'payment_submitted')`
    ).run(txnId, l4, acceptedOfferId, seller2Id, refurbId, 28500);

    db.prepare(
      `INSERT INTO payments (transaction_id, payment_method, payment_reference, amount, payment_status, review_status, paid_at)
       VALUES (?, 'upi', 'UPI-REF-992817', 28500, 'completed', 'pending_review', datetime('now'))`
    ).run(txnId);

    db.prepare(
      `INSERT INTO pickups (transaction_id, location, scheduled_datetime, buyer_confirmed, seller_confirmed, pickup_status, notes)
       VALUES (?, 'Whitefield, Bengaluru', '2026-12-01 16:00', 1, 1, 'confirmed', 'Loading dock Gate 2')`
    ).run(txnId);

    // Notifications
    dispatchNotification(db, {
      userId: adminId,
      eventType: 'registration_pending',
      title: 'Pending User Verification',
      message: `Meera Das (seller) registered and awaits credential verification.`,
      channels: ['in_app'],
      relatedEntityType: 'user',
      relatedEntityId: pendingSellerId
    });
    dispatchNotification(db, {
      userId: adminId,
      eventType: 'payment_pending_review',
      title: 'Payment Pending Review',
      message: `Transaction ${txnId} (₹28,500) payment submitted by GreenRevive Refurbishers awaits review.`,
      channels: ['in_app'],
      relatedEntityType: 'transaction',
      relatedEntityId: txnId
    });
    dispatchNotification(db, {
      userId: seller1Id,
      eventType: 'new_offer_received',
      title: '2 Offers Ready to Compare',
      message: 'Your Lenovo ThinkPad T490 listing has received 2 buyer offers up to ₹48,500.',
      channels: ['in_app', 'email'],
      relatedEntityType: 'listing',
      relatedEntityId: l1
    });

    return { seeded: true };
  });
}

if (require.main === module) {
  const db = createDatabase();
  const res = seedDatabase(db);
  console.log('Seed result:', res);
  db.close();
}

module.exports = {
  seedDatabase
};
