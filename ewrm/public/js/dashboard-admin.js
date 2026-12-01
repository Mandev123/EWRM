import { apiRequest, escapeHtml, formatCurrency, statusBadge } from './api.js';
import { openModal, openTransactionDetailModal, showToast } from './components.js';

export async function renderAdminDashboard(container) {
  let activeTab = 'verification';
  let users = [];
  let listings = [];
  let transactions = [];
  let backups = [];
  let auditLogs = [];

  const loadData = async () => {
    const [uRes, lRes, tRes, bRes, aRes] = await Promise.all([
      apiRequest('/api/admin/users'),
      apiRequest('/api/listings'),
      apiRequest('/api/transactions'),
      apiRequest('/api/admin/backups'),
      apiRequest('/api/admin/audit-logs?limit=60')
    ]);
    users = uRes.users || [];
    listings = lRes.listings || [];
    transactions = tRes.transactions || [];
    backups = bRes.backups || [];
    auditLogs = aRes.audit_logs || [];
  };

  const openValuationModal = (listing) => {
    const photo = (listing.media || []).find((m) => m.media_type === 'photo');
    const bill = (listing.media || []).find((m) => m.media_type === 'purchase_bill');
    openModal(`Valuate Listing #${listing.listing_id} (FR-8.1 – FR-8.2)`, `
      ${photo ? `<img src="${escapeHtml(photo.storage_reference)}" alt="item" style="width:100%; max-height:200px; object-fit:cover; border-radius:10px; margin-bottom:0.75rem;" />` : ''}
      <div class="form-grid" style="margin-bottom:0.75rem;">
        <div><strong>Item:</strong> ${escapeHtml(listing.brand_name)} ${escapeHtml(listing.item_type)}</div>
        <div><strong>Condition:</strong> ${escapeHtml(listing.condition.replace(/_/g, ' '))}</div>
        <div><strong>Quantity:</strong> ${listing.quantity}</div>
        <div><strong>Seller Proposed Base Price:</strong> ${formatCurrency(listing.seller_base_price)}</div>
      </div>
      <p>${escapeHtml(listing.description)}</p>
      ${bill ? `<p><a href="${escapeHtml(bill.storage_reference)}" target="_blank">View Uploaded Purchase Bill</a></p>` : ''}
      <form id="valuation-form">
        <div class="form-grid">
          <div class="field">
            <label>Decision</label>
            <select name="decision" id="val-decision">
              <option value="approved">Approve &amp; Publish Base Price</option>
              <option value="rejected">Reject Valuation</option>
            </select>
          </div>
          <div class="field" id="val-price-wrap">
            <label>Approved Base Price (₹)</label>
            <input type="number" name="approved_base_price" min="1" step="0.01" value="${listing.approved_base_price || listing.seller_base_price}" required />
          </div>
        </div>
        <div class="field">
          <label>Administrator Valuation Remarks</label>
          <textarea name="remarks" rows="2" placeholder="Document inspection notes and pricing rationale..."></textarea>
        </div>
        <button type="submit" class="btn btn-primary">Submit Valuation Decision</button>
      </form>
    `, (close) => {
      const decSel = document.getElementById('val-decision');
      decSel.onchange = () => {
        document.getElementById('val-price-wrap').style.display = decSel.value === 'approved' ? 'flex' : 'none';
      };
      document.getElementById('valuation-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiRequest(`/api/listings/${listing.listing_id}/valuation`, {
            method: 'POST',
            body: {
              decision: fd.get('decision'),
              approved_base_price: fd.get('decision') === 'approved' ? Number(fd.get('approved_base_price')) : null,
              remarks: fd.get('remarks')
            }
          });
          showToast('Valuation saved and seller/buyers notified.', 'success');
          close();
          await loadData();
          draw();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });
  };

  const draw = () => {
    const pendingUsers = users.filter((u) => u.verification_status === 'pending');
    const pendingListings = listings.filter((l) => l.status === 'pending_valuation');
    const pendingPayments = transactions.filter((t) => t.payment && t.payment.review_status === 'pending_review');

    container.innerHTML = `
      <div class="row-between" style="margin-bottom:1rem;">
        <div>
          <h2 style="margin:0;">System Administrator Dashboard</h2>
          <p class="muted" style="margin:0.15rem 0 0;">Verify user credentials, approve e-waste valuations, review payments, and audit system backups.</p>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-card"><div class="stat-label">Pending Verifications</div><div class="stat-value">${pendingUsers.length}</div></div>
        <div class="stat-card"><div class="stat-label">Pending Valuations</div><div class="stat-value">${pendingListings.length}</div></div>
        <div class="stat-card"><div class="stat-label">Payments To Review</div><div class="stat-value">${pendingPayments.length}</div></div>
        <div class="stat-card"><div class="stat-label">Total Transactions</div><div class="stat-value">${transactions.length}</div></div>
      </div>

      <div class="tabs">
        <button type="button" class="tab-btn ${activeTab === 'verification' ? 'active' : ''}" data-tab="verification">User Verification (${pendingUsers.length} pending)</button>
        <button type="button" class="tab-btn ${activeTab === 'valuations' ? 'active' : ''}" data-tab="valuations">E-Waste Valuation (${pendingListings.length} pending)</button>
        <button type="button" class="tab-btn ${activeTab === 'payments' ? 'active' : ''}" data-tab="payments">Transactions &amp; Payments (${pendingPayments.length} pending)</button>
        <button type="button" class="tab-btn ${activeTab === 'backups' ? 'active' : ''}" data-tab="backups">Backups &amp; Audit</button>
      </div>

      <div id="admin-tab-content"></div>
    `;

    container.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.onclick = () => {
        activeTab = btn.dataset.tab;
        draw();
      };
    });

    const tabEl = document.getElementById('admin-tab-content');
    if (activeTab === 'verification') {
      tabEl.innerHTML = `
        <div class="card table-wrap">
          <table>
            <thead>
              <tr><th>User</th><th>Role &amp; Credentials</th><th>Contact</th><th>Status</th><th>Failed Logins</th><th>Actions</th></tr>
            </thead>
            <tbody>
              ${users
                .map(
                  (u) => `
                  <tr>
                    <td><strong>${escapeHtml(u.name)}</strong><div class="muted">@${escapeHtml(u.username)} · ${escapeHtml(u.account_type)}</div></td>
                    <td>${escapeHtml(u.role)}<div class="muted">${escapeHtml(u.certification_id || u.company_name || '-')}</div></td>
                    <td>${escapeHtml(u.email)}<div class="muted">${escapeHtml(u.phone)}</div></td>
                    <td>${statusBadge(u.verification_status)}</td>
                    <td>${u.failed_login_attempts || 0}${u.locked_until ? ' <span class="badge badge-danger">Locked</span>' : ''}</td>
                    <td>
                      <div style="display:flex; gap:0.35rem; flex-wrap:wrap;">
                        ${
                          u.role !== 'admin' && u.verification_status !== 'verified'
                            ? `<button type="button" class="btn btn-primary btn-sm verify-user-btn" data-id="${u.user_id}" data-decision="verified">Approve</button>`
                            : ''
                        }
                        ${
                          u.role !== 'admin' && u.verification_status === 'pending'
                            ? `<button type="button" class="btn btn-danger btn-sm verify-user-btn" data-id="${u.user_id}" data-decision="rejected">Reject</button>`
                            : ''
                        }
                        ${
                          u.locked_until || u.failed_login_attempts >= 5
                            ? `<button type="button" class="btn btn-secondary btn-sm unlock-user-btn" data-id="${u.user_id}">Unlock</button>`
                            : ''
                        }
                      </div>
                    </td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;

      tabEl.querySelectorAll('.verify-user-btn').forEach((btn) => {
        btn.onclick = async () => {
          try {
            await apiRequest(`/api/admin/users/${btn.dataset.id}/verify`, {
              method: 'POST',
              body: { decision: btn.dataset.decision, remarks: `Reviewed by admin` }
            });
            showToast(`User ${btn.dataset.decision}. SMS/Email notification dispatched.`, 'success');
            await loadData();
            draw();
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
      });

      tabEl.querySelectorAll('.unlock-user-btn').forEach((btn) => {
        btn.onclick = async () => {
          await apiRequest(`/api/admin/users/${btn.dataset.id}/unlock`, { method: 'POST' });
          showToast('User account unlocked.', 'success');
          await loadData();
          draw();
        };
      });
    } else if (activeTab === 'valuations') {
      tabEl.innerHTML = `
        <div class="card table-wrap">
          <table>
            <thead>
              <tr><th>ID</th><th>Item</th><th>Seller</th><th>Condition / Qty</th><th>Seller Price</th><th>Approved Base</th><th>Status</th><th>Action</th></tr>
            </thead>
            <tbody>
              ${listings
                .map(
                  (l) => `
                  <tr>
                    <td>#${l.listing_id}</td>
                    <td><strong>${escapeHtml(l.brand_name)} ${escapeHtml(l.item_type)}</strong><div class="muted">${escapeHtml(l.pickup_location)}</div></td>
                    <td>${escapeHtml(l.seller_name)}</td>
                    <td>${escapeHtml(l.condition.replace(/_/g, ' '))} · Qty ${l.quantity}</td>
                    <td>${formatCurrency(l.seller_base_price)}</td>
                    <td><strong>${l.approved_base_price ? formatCurrency(l.approved_base_price) : '-'}</strong></td>
                    <td>${statusBadge(l.status)}</td>
                    <td>
                      ${
                        ['pending_valuation', 'approved', 'valuation_rejected'].includes(l.status)
                          ? `<button type="button" class="btn btn-primary btn-sm valuate-btn" data-id="${l.listing_id}">Valuate</button>`
                          : '-'
                      }
                    </td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;
      tabEl.querySelectorAll('.valuate-btn').forEach((btn) => {
        btn.onclick = () => {
          const listing = listings.find((x) => x.listing_id === Number(btn.dataset.id));
          if (listing) openValuationModal(listing);
        };
      });
    } else if (activeTab === 'payments') {
      tabEl.innerHTML = `
        <div class="card table-wrap">
          <table>
            <thead>
              <tr><th>Transaction ID</th><th>Item</th><th>Parties</th><th>Amount</th><th>Status</th><th>Payment Review</th><th>Actions</th></tr>
            </thead>
            <tbody>
              ${transactions
                .map(
                  (t) => `
                  <tr>
                    <td><code>${escapeHtml(t.transaction_id)}</code></td>
                    <td>${escapeHtml(t.brand_name)} ${escapeHtml(t.item_type)}</td>
                    <td>Seller: ${escapeHtml(t.seller_name)}<div class="muted">Buyer: ${escapeHtml(t.buyer_name)}</div></td>
                    <td><strong>${formatCurrency(t.amount)}</strong></td>
                    <td>${statusBadge(t.status)}</td>
                    <td>${t.payment ? `${statusBadge(t.payment.review_status)}<div class="muted">${escapeHtml(t.payment.payment_reference)}</div>` : '<span class="muted">Unpaid</span>'}</td>
                    <td>
                      <div style="display:flex; gap:0.35rem; flex-wrap:wrap;">
                        <button type="button" class="btn btn-secondary btn-sm admin-txn-btn" data-id="${escapeHtml(t.transaction_id)}">Inspect</button>
                        ${
                          t.payment && t.payment.review_status === 'pending_review'
                            ? `<button type="button" class="btn btn-primary btn-sm pay-rev-btn" data-id="${escapeHtml(t.transaction_id)}" data-dec="approved">Verify Payment</button>
                               <button type="button" class="btn btn-danger btn-sm pay-rev-btn" data-id="${escapeHtml(t.transaction_id)}" data-dec="rejected">Reject</button>`
                            : ''
                        }
                      </div>
                    </td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;
      tabEl.querySelectorAll('.admin-txn-btn').forEach((btn) => {
        btn.onclick = () => {
          const txn = transactions.find((x) => x.transaction_id === btn.dataset.id);
          if (txn) openTransactionDetailModal(txn);
        };
      });
      tabEl.querySelectorAll('.pay-rev-btn').forEach((btn) => {
        btn.onclick = async () => {
          try {
            await apiRequest(`/api/transactions/${btn.dataset.id}/payment-review`, {
              method: 'POST',
              body: { decision: btn.dataset.dec, remarks: `Payment ${btn.dataset.dec} by Administrator` }
            });
            showToast(`Payment ${btn.dataset.dec}.`, 'success');
            await loadData();
            draw();
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
      });
    } else {
      tabEl.innerHTML = `
        <div class="card" style="margin-bottom:1rem;">
          <div class="row-between">
            <div>
              <h3 style="margin:0;">System Backups (NFR-2.3: Daily RPO 24h / RTO 4h)</h3>
              <p class="muted" style="margin:0.2rem 0 0;">Automatic daily snapshots plus on-demand consistent SQLite + uploads backup.</p>
            </div>
            <button type="button" class="btn btn-primary" id="create-backup-btn">Create Backup Snapshot Now</button>
          </div>
          <div class="table-wrap" style="margin-top:0.85rem;">
            <table>
              <thead><tr><th>Snapshot</th><th>Created At</th><th>DB Included</th><th>Uploads Copied</th></tr></thead>
              <tbody>
                ${
                  backups.length === 0
                    ? '<tr><td colspan="4" class="muted">No backup snapshots created yet.</td></tr>'
                    : backups
                        .map(
                          (b) => `<tr><td><code>${escapeHtml(b.snapshot_name)}</code></td><td>${escapeHtml(b.created_at)}</td><td>${b.db_backed_up ? 'Yes' : 'No'}</td><td>${b.uploads_copied}</td></tr>`
                        )
                        .join('')
                }
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <h3 style="margin-top:0;">Compliance &amp; Accountability Audit Log (NFR-8.2)</h3>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Entity</th><th>Details</th></tr></thead>
              <tbody>
                ${auditLogs
                  .map(
                    (a) => `<tr>
                      <td>${escapeHtml(a.created_at)}</td>
                      <td>${escapeHtml(a.actor_username || 'system')} <span class="muted">(${escapeHtml(a.actor_role || '-')})</span></td>
                      <td><strong>${escapeHtml(a.action)}</strong></td>
                      <td>${escapeHtml(a.entity_type)} ${escapeHtml(a.entity_id || '')}</td>
                      <td><code>${escapeHtml(a.details ? JSON.stringify(a.details) : '-')}</code></td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;

      document.getElementById('create-backup-btn').onclick = async () => {
        try {
          const res = await apiRequest('/api/admin/backups', { method: 'POST' });
          showToast(`Backup created: ${res.backup.snapshot_name}`, 'success');
          await loadData();
          draw();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }
  };

  await loadData();
  draw();
}
