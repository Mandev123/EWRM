import { apiRequest, escapeHtml, fileToUploadPayload, formatCurrency, statusBadge } from './api.js';

export function showToast(message, type = 'info') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

export function openModal(title, bodyHtml, onMount) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-card" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>${escapeHtml(title)}</h3>
          <button type="button" class="btn btn-secondary btn-sm" id="modal-close-btn">Close</button>
        </div>
        <div id="modal-body">${bodyHtml}</div>
      </div>
    </div>
  `;
  const close = () => {
    root.innerHTML = '';
  };
  document.getElementById('modal-close-btn').onclick = close;
  document.getElementById('modal-backdrop').onclick = (e) => {
    if (e.target.id === 'modal-backdrop') close();
  };
  if (onMount) onMount(close, document.getElementById('modal-body'));
}

export function openHelpModal(role) {
  const roleSteps = {
    seller: [
      'Ensure your Bank or UPI Payment Details are saved under <strong>Payment Details</strong>.',
      'Click <strong>Add E-waste Listing</strong>, enter item specs, upload a photo & purchase bill, and specify pickup location/time.',
      'Wait for an Administrator to review your item and publish the approved base valuation.',
      'Compare offers submitted by verified Refurbishers/Recyclers and click <strong>Accept Offer</strong>.',
      'Confirm pickup and track payment verification and recycling/refurbishment milestones under <strong>Transactions</strong>.'
    ],
    refurbisher: [
      'Use Search, Type/Location filters, and Sorting to find approved e-waste listings.',
      'Inspect item photos, purchase bills, condition, and approved base price.',
      'Submit your offer amount, remarks, and expected pickup date/time.',
      'Once your offer is accepted, submit payment in <strong>Transactions</strong> and confirm pickup with the seller.',
      'Mark the lot collected and update refurbishment milestones (inspection → refurbishing → refurbished → completed).'
    ],
    recycler: [
      'Search and filter approved e-waste listings suitable for material recovery.',
      'Submit competitive offers with expected pickup schedules.',
      'After acceptance, complete payment for Admin review and confirm pickup logistics.',
      'Update recycling stages (sorting → dismantling → recycled → completed) for full compliance traceability.'
    ],
    admin: [
      'Review pending Seller, Refurbisher, and Recycler registrations under <strong>User Verification</strong>.',
      'Inspect new e-waste listings, photos, and purchase bills to approve or reject base valuations.',
      'Verify buyer payment references under <strong>Payment Reviews</strong>.',
      'Inspect audit trails and trigger or verify system backups under <strong>Backups & Audit</strong>.'
    ]
  };

  const steps = roleSteps[role] || roleSteps.seller;
  openModal('EWRM Role-Specific Help & PDF Guides', `
    <p class="muted">Online guidance for your <strong>${escapeHtml(role)}</strong> dashboard (SRS Section 2.5):</p>
    <ol>${steps.map((s) => `<li style="margin-bottom:0.45rem;">${s}</li>`).join('')}</ol>
    <div style="margin-top:1rem; padding-top:1rem; border-top:1px solid var(--border); display:flex; flex-wrap:wrap; gap:0.6rem;">
      <a class="btn btn-secondary" href="/docs/seller-guide.pdf" target="_blank" download="EWRM-Seller-Guide.pdf">Download Seller PDF Guide</a>
      <a class="btn btn-secondary" href="/docs/buyer-guide.pdf" target="_blank" download="EWRM-Buyer-Guide.pdf">Download Buyer PDF Guide</a>
    </div>
  `);
}

export function openOnboardingModal(user, onCompleted) {
  openModal(`Welcome to EWRM, ${user.name}`, `
    <p>This quick onboarding walkthrough introduces your <strong>${escapeHtml(user.role)}</strong> workspace:</p>
    <div class="timeline" style="margin: 1rem 0;">
      <li><strong>1. Verified Identity & Security:</strong> Role-based access protects all listings, offers, and transactions.</li>
      <li><strong>2. Payment Preferences:</strong> Configure Bank Transfer and/or UPI details from the top bar.</li>
      <li><strong>3. End-to-End Traceability:</strong> Track valuations, offers, payments, pickup confirmations, and processing milestones in real time.</li>
    </div>
    <div class="row-between">
      <a href="${user.role === 'seller' ? '/docs/seller-guide.pdf' : '/docs/buyer-guide.pdf'}" target="_blank" class="btn btn-secondary">Open PDF Guide</a>
      <button type="button" class="btn btn-primary" id="complete-onboarding-btn">Got it — Start Using EWRM</button>
    </div>
  `, (close) => {
    document.getElementById('complete-onboarding-btn').onclick = async () => {
      try {
        const res = await apiRequest('/api/profile/onboarding', { method: 'POST' });
        close();
        if (onCompleted) onCompleted(res.user);
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });
}

export async function openNotificationsModal(onUpdated) {
  try {
    const data = await apiRequest('/api/notifications');
    const items = data.notifications || [];
    openModal('Notifications (In-App, Email & SMS Log)', `
      <div class="row-between" style="margin-bottom:0.75rem;">
        <span class="muted">Showing recent notifications across delivery channels</span>
        <button type="button" class="btn btn-secondary btn-sm" id="mark-all-read-btn">Mark All Read</button>
      </div>
      ${
        items.length === 0
          ? '<p class="muted">No notifications yet.</p>'
          : `<div style="display:grid; gap:0.55rem;">
              ${items
                .map(
                  (n) => `
                  <div class="card" style="padding:0.75rem; ${n.is_read ? 'opacity:0.78;' : 'border-left:4px solid var(--primary);'}">
                    <div class="row-between">
                      <strong>${escapeHtml(n.title)}</strong>
                      <div>
                        <span class="badge badge-info">${escapeHtml(n.channel)}</span>
                        ${!n.is_read ? `<button type="button" class="btn btn-secondary btn-sm mark-one-btn" data-id="${n.notification_id}">Read</button>` : ''}
                      </div>
                    </div>
                    <p style="margin:0.35rem 0 0.25rem;">${escapeHtml(n.message)}</p>
                    <div class="muted" style="font-size:0.76rem;">${escapeHtml(n.created_at)} · Status: ${escapeHtml(n.delivery_status)}</div>
                  </div>
                `
                )
                .join('')}
            </div>`
      }
    `, (close, body) => {
      document.getElementById('mark-all-read-btn').onclick = async () => {
        await apiRequest('/api/notifications/all/read', { method: 'POST' });
        showToast('All notifications marked read.', 'success');
        close();
        if (onUpdated) onUpdated();
      };
      body.querySelectorAll('.mark-one-btn').forEach((btn) => {
        btn.onclick = async () => {
          await apiRequest(`/api/notifications/${btn.dataset.id}/read`, { method: 'POST' });
          close();
          if (onUpdated) onUpdated();
        };
      });
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

export async function openProfileModal(user, onProfileSaved) {
  openModal('Profile & Password Management', `
    <form id="profile-form">
      <div class="form-grid">
        <div class="field">
          <label>Full Name</label>
          <input name="name" value="${escapeHtml(user.name)}" required />
        </div>
        <div class="field">
          <label>Phone Number (FR-2.1)</label>
          <input name="phone" value="${escapeHtml(user.phone)}" required />
        </div>
        <div class="field">
          <label>Email Address (FR-2.1)</label>
          <input type="email" name="email" value="${escapeHtml(user.email)}" required />
        </div>
        <div class="field">
          <label>Service Area / City</label>
          <input name="service_area" value="${escapeHtml(user.service_area || '')}" />
        </div>
      </div>
      <div class="field">
        <label>Upload New Profile Picture (FR-2.1)</label>
        <input type="file" name="picture" accept="image/*" />
      </div>
      <button type="submit" class="btn btn-primary">Save Profile Changes</button>
    </form>

    <hr style="margin:1.25rem 0; border:none; border-top:1px solid var(--border);" />

    <form id="password-form">
      <h4 style="margin:0 0 0.6rem;">Change Password (FR-2.2)</h4>
      <div class="form-grid">
        <div class="field">
          <label>Current Password</label>
          <input type="password" name="current_password" required />
        </div>
        <div class="field">
          <label>New Password (8+ chars, upper, lower, number, symbol)</label>
          <input type="password" name="new_password" required />
        </div>
      </div>
      <button type="submit" class="btn btn-secondary">Update Password</button>
    </form>
  `, (close) => {
    document.getElementById('profile-form').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const picFile = fd.get('picture');
      let profile_picture_file = null;
      if (picFile && picFile.size > 0) {
        profile_picture_file = await fileToUploadPayload(picFile);
      }
      try {
        const res = await apiRequest('/api/profile', {
          method: 'PUT',
          body: {
            name: fd.get('name'),
            phone: fd.get('phone'),
            email: fd.get('email'),
            service_area: fd.get('service_area'),
            profile_picture_file
          }
        });
        showToast('Profile updated successfully.', 'success');
        close();
        if (onProfileSaved) onProfileSaved(res.user);
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    document.getElementById('password-form').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await apiRequest('/api/profile/password', {
          method: 'PUT',
          body: {
            current_password: fd.get('current_password'),
            new_password: fd.get('new_password')
          }
        });
        showToast('Password updated successfully.', 'success');
        e.target.reset();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });
}

export async function openPaymentProfileModal() {
  try {
    const data = await apiRequest('/api/payment-profile');
    const p = data.payment_profile || { preferred_method: 'both', is_company: false };

    openModal('Payment Details (FR-3.1 – FR-3.3)', `
      <form id="payment-profile-form">
        <div class="form-grid">
          <div class="field">
            <label>Preferred Payment Method</label>
            <select name="preferred_method">
              <option value="bank_transfer" ${p.preferred_method === 'bank_transfer' ? 'selected' : ''}>Bank Transfer</option>
              <option value="upi" ${p.preferred_method === 'upi' ? 'selected' : ''}>UPI</option>
              <option value="both" ${p.preferred_method === 'both' ? 'selected' : ''}>Both (Bank Transfer & UPI)</option>
            </select>
          </div>
          <div class="field">
            <label>Account Ownership</label>
            <select name="is_company">
              <option value="false" ${!p.is_company ? 'selected' : ''}>Individual</option>
              <option value="true" ${p.is_company ? 'selected' : ''}>Company Account</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label>Company Name (required if Company Account)</label>
          <input name="company_name" value="${escapeHtml(p.company_name || '')}" />
        </div>
        <div class="form-grid">
          <div class="field">
            <label>Account Holder Name</label>
            <input name="account_holder_name" value="${escapeHtml(p.account_holder_name || '')}" />
          </div>
          <div class="field">
            <label>Bank Name</label>
            <input name="bank_name" value="${escapeHtml(p.bank_name || '')}" />
          </div>
          <div class="field">
            <label>Bank Account Number ${p.account_number_masked ? `(Saved: ${escapeHtml(p.account_number_masked)})` : ''}</label>
            <input name="account_number" value="${escapeHtml(p.account_number || '')}" />
          </div>
          <div class="field">
            <label>Bank IFSC Code (e.g. SBIN0001234)</label>
            <input name="ifsc_code" value="${escapeHtml(p.ifsc_code || '')}" />
          </div>
          <div class="field">
            <label>Bank Branch</label>
            <input name="bank_branch" value="${escapeHtml(p.bank_branch || '')}" />
          </div>
          <div class="field">
            <label>UPI ID (e.g. name@bank)</label>
            <input name="upi_id" value="${escapeHtml(p.upi_id || '')}" />
          </div>
          <div class="field">
            <label>Phone Linked to UPI</label>
            <input name="upi_phone" value="${escapeHtml(p.upi_phone || '')}" />
          </div>
        </div>
        <button type="submit" class="btn btn-primary">Save Payment Details</button>
      </form>
    `, (close) => {
      document.getElementById('payment-profile-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiRequest('/api/payment-profile', {
            method: 'PUT',
            body: {
              preferred_method: fd.get('preferred_method'),
              is_company: fd.get('is_company') === 'true',
              company_name: fd.get('company_name'),
              account_holder_name: fd.get('account_holder_name'),
              bank_name: fd.get('bank_name'),
              account_number: fd.get('account_number'),
              ifsc_code: fd.get('ifsc_code'),
              bank_branch: fd.get('bank_branch'),
              upi_id: fd.get('upi_id'),
              upi_phone: fd.get('upi_phone')
            }
          });
          showToast('Payment details saved.', 'success');
          close();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

export function openTransactionDetailModal(txn) {
  const payment = txn.payment;
  const pickup = txn.pickup;
  const updates = txn.processing_updates || [];

  openModal(`Transaction ${txn.transaction_id}`, `
    <div class="form-grid" style="margin-bottom:0.85rem;">
      <div><strong>Item:</strong> ${escapeHtml(txn.brand_name)} ${escapeHtml(txn.item_type)} (Qty ${txn.quantity})</div>
      <div><strong>Amount:</strong> ${formatCurrency(txn.amount)}</div>
      <div><strong>Status:</strong> ${statusBadge(txn.status)}</div>
      <div><strong>Date:</strong> ${escapeHtml(txn.transaction_date)}</div>
      <div><strong>Seller:</strong> ${escapeHtml(txn.seller_name)} (${escapeHtml(txn.seller_phone)})</div>
      <div><strong>Buyer:</strong> ${escapeHtml(txn.buyer_name)} (${escapeHtml(txn.buyer_role)})</div>
    </div>

    <div class="card" style="margin-bottom:0.75rem; background:var(--surface-alt);">
      <h4 style="margin:0 0 0.4rem;">Payment Status</h4>
      ${
        payment
          ? `Method: <strong>${escapeHtml(payment.payment_method)}</strong> · Ref: <code>${escapeHtml(payment.payment_reference)}</code> · Payment: ${statusBadge(payment.payment_status)} · Admin Review: ${statusBadge(payment.review_status)}`
          : '<span class="muted">Awaiting buyer payment submission.</span>'
      }
    </div>

    <div class="card" style="margin-bottom:0.75rem; background:var(--surface-alt);">
      <h4 style="margin:0 0 0.4rem;">Pickup Coordination</h4>
      ${
        pickup
          ? `Location: <strong>${escapeHtml(pickup.location)}</strong> · Scheduled: <strong>${escapeHtml(pickup.scheduled_datetime)}</strong> · Status: ${statusBadge(pickup.pickup_status)}<br/><span class="muted">Buyer confirmed: ${pickup.buyer_confirmed ? 'Yes' : 'No'} | Seller confirmed: ${pickup.seller_confirmed ? 'Yes' : 'No'}</span>`
          : '<span class="muted">No pickup record.</span>'
      }
    </div>

    <div>
      <h4 style="margin:0 0 0.4rem;">Refurbishment / Recycling History</h4>
      ${
        updates.length === 0
          ? '<p class="muted">No processing milestones logged yet.</p>'
          : `<ul class="timeline">${updates
              .map(
                (u) =>
                  `<li><strong>${escapeHtml(u.processor_type)}: ${escapeHtml(u.processing_status)}</strong> — ${escapeHtml(u.notes || 'Updated')} <div class="muted">${escapeHtml(u.updated_at)} by ${escapeHtml(u.updated_by_name || '')}</div></li>`
              )
              .join('')}</ul>`
      }
    </div>
  `);
}
