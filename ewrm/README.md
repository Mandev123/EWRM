# Electronic Waste Reverse Marketplace (EWRM) — v1.0

Built according to the **EWRM Software Requirements Specification (Version 1.0)** and **Software Engineering & Architecture Report**.

## Architecture Overview

- **Presentation Layer (`public/`)**: Responsive browser SPA with role-specific dashboards for **Seller**, **Refurbisher**, **Recycler**, and **System Administrator**, embedded online help, first-login onboarding walkthrough, and downloadable PDF guides (`public/docs/seller-guide.pdf`, `public/docs/buyer-guide.pdf`).
- **Application / API Layer (`src/`)**: Zero-dependency Node.js REST API server (`http` / optional `https`) organized by the report's modular decomposition:
  - `src/modules/identity.js` — Registration, Admin credential verification, PBKDF/scrypt password hashing, 5-attempt failed login lockout (`NFR-3.3`), profile & password updates.
  - `src/modules/paymentDetails.js` — Bank account, IFSC, company bank, and UPI preferences (`FR-3.1–FR-3.3`).
  - `src/modules/listings.js` — E-waste listing creation, photo/purchase bill uploads, search/filter/sort (`FR-4`, `FR-5`).
  - `src/modules/valuation.js` — Administrator condition review & base price approval (`FR-8.1–FR-8.2`).
  - `src/modules/offers.js` — Buyer offer submission, Seller comparison & acceptance, automatic Transaction + Pickup creation (`FR-4.5`, `FR-6`, `FR-7`).
  - `src/modules/transactions.js` — Payment submission, Admin payment review (`FR-9.4`), Pickup confirmation, Refurbishment/Recycling milestone tracking (`FR-6.4–FR-6.6`, `FR-7.4–FR-7.6`).
  - `src/modules/notifications.js` — Multi-channel In-App, Email, and SMS notification persistence (`FR-10.1–FR-10.6`).
  - `src/modules/backup.js` & `src/modules/audit.js` — Daily snapshot backups (`NFR-2.3`, RPO 24h / RTO 4h) and immutable audit logging (`NFR-8.2`).
- **Data Layer (`src/db/`)**: Built-in `node:sqlite` relational schema modeling `users`, `payment_profiles`, `listings`, `listing_media`, `valuations`, `offers`, `transactions`, `payments`, `pickups`, `processing_updates`, `notifications`, and `audit_logs`.

## Running the Project

```bash
# 1. Start the server (auto-initializes SQLite DB in storage/, seeds sample data, generates PDF guides)
npm start

# Optional: Enable real Email (SMTP) & SMS (Twilio) delivery
# SMTP_HOST=smtp.gmail.com SMTP_PORT=587 SMTP_USER=you@gmail.com SMTP_PASS=your-app-password SMTP_FROM=you@gmail.com npm start
# TWILIO_ACCOUNT_SID=... TWILIO_AUTH_TOKEN=... TWILIO_FROM=+1... npm start

# Optional: Run with HTTPS (place server.key & server.crt in storage/certs/)
npm run start:https

# 2. Run the automated SRS traceability test suite
npm test

# 3. Create or restore backups via CLI
npm run backup
npm run restore -- <snapshot_name>
```

## Demo Accounts (Seeded Automatically)

| Role | Username | Password | Notes |
| --- | --- | --- | --- |
| System Administrator | `admin` | `Admin@123` | Verifies users, valuations, payments & backups |
| Verified Seller | `ananya_seller` | `Seller@123` | Has live listings & 2 competing offers |
| Verified Company Seller | `rajesh_corp` | `Seller@123` | Has an active transaction |
| Verified Refurbisher | `greenrevive_refurb` | `Buyer@123` | Can bid, pay, confirm pickup & refurbish |
| Verified Recycler | `ecoloop_recycler` | `Buyer@123` | Can bid, pay, confirm pickup & recycle |
| Pending Seller | `meera_pending` | `Seller@123` | In Admin verification queue |
