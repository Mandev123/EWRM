import { apiRequest, escapeHtml, formatCurrency, statusBadge } from './api.js';
import { openModal, openTransactionDetailModal, showToast } from './components.js';

export async function renderBuyerDashboard(container, user) {
  let activeTab = 'marketplace';
  let filters = { q: '', item_type: '', pickup_location: '', condition: '', sort: 'newest' };
  let listings = [];
  let myOffers = [];
  let transactions = [];

  const isRecycler = user.role === 'recycler';
  const processingStages = isRecycler
    ? ['pending', 'sorting', 'dismantling', 'recycled', 'completed']
    : ['pending', 'in_inspection', 'refurbishing', 'refurbished', 'completed'];

  const loadData = async () => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v) params.set(k, v);
    });
    const [lRes, oRes, tRes] = await Promise.all([
      apiRequest(`/api/listings?${params.toString()}`),
      apiRequest('/api/offers/mine'),
      apiRequest('/api/transactions')
    ]);
    listings = lRes.listings || [];
    myOffers = oRes.offers || [];
    transactions = tRes.transactions || [];
  };

  const openSubmitOfferModal = (listing) => {
    const photo = (listing.media || []).find((m) => m.media_type === 'photo');
    const bill = (listing.media || []).find((m) => m.media_type === 'purchase_bill');
    openModal(`Inspect & Submit Offer — ${listing.brand_name} ${listing.item_type}`, `
      ${photo ? `<img src="${escapeHtml(photo.storage_reference)}" alt="item" style="width:100%; max-height:220px; object-fit:cover; border-radius:10px; margin-bottom:0.85rem;" />` : ''}
      <div class="form-grid" style="margin-bottom:0.85rem;">
        <div><strong>Approved Base Price:</strong> ${formatCurrency(listing.approved_base_price)}</div>
        <div><strong>Quantity:</strong> ${listing.quantity}</div>
        <div><strong>Condition:</strong> ${escapeHtml(listing.condition.replace(/_/g, ' '))}</div>
        <div><strong>Purchase Date:</strong> ${escapeHtml(listing.purchase_date)}</div>
        <div><strong>Pickup Location:</strong> ${escapeHtml(listing.pickup_location)}</div>
        <div><strong>Preferred Time:</strong> ${escapeHtml(listing.preferred_pickup_time)}</div>
      </div>
      <p>${escapeHtml(listing.description)}</p>
      ${bill ? `<p><a href="${escapeHtml(bill.storage_reference)}" target="_blank">Inspect Seller Purchase Bill</a></p>` : ''}
      <hr style="margin:1rem 0; border:none; border-top:1px solid var(--border);" />
      <form id="offer-form">
        <div class="form-grid">
          <div class="field">
            <label>Your Offer Amount (₹)</label>
            <input type="number" name="offer_amount" min="1" step="0.01" value="${listing.approved_base_price || listing.seller_base_price}" required />
          </div>
          <div class="field">
            <label>Expected Pickup Date/Time</label>
            <input name="expected_pickup_datetime" value="${escapeHtml(listing.preferred_pickup_time)}" required />
          </div>
        </div>
        <div class="field">
          <label>Remarks / Pickup &amp; Processing Notes</label>
          <textarea name="remarks" rows="2" placeholder="Describe logistics, data wiping, or certification details..."></textarea>
        </div>
        <button type="submit" class="btn btn-primary">Submit Offer to Seller</button>
      </form>
    `, (close) => {
      document.getElementById('offer-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiRequest(`/api/listings/${listing.listing_id}/offers`, {
            method: 'POST',
            body: {
              offer_amount: Number(fd.get('offer_amount')),
              expected_pickup_datetime: fd.get('expected_pickup_datetime'),
              remarks: fd.get('remarks')
            }
          });
          showToast('Offer submitted and seller notified!', 'success');
          close();
          await loadData();
          draw();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });
  };

  const openPayModal = (txn) => {
    openModal(`Complete Payment — ${txn.transaction_id}`, `
      <p>Amount Payable: <strong>${formatCurrency(txn.amount)}</strong> to Seller <strong>${escapeHtml(txn.seller_name)}</strong></p>
      <form id="pay-form">
        <div class="field">
          <label>Payment Method</label>
          <select name="payment_method">
            <option value="upi">UPI</option>
            <option value="bank_transfer">Bank Transfer (NEFT/IMPS)</option>
          </select>
        </div>
        <div class="field">
          <label>Payment Reference / UTR (optional — auto-generated if left blank)</label>
          <input name="payment_reference" placeholder="e.g. UTR-48912004" />
        </div>
        <button type="submit" class="btn btn-primary">Submit Payment Confirmation</button>
      </form>
    `, (close) => {
      document.getElementById('pay-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiRequest(`/api/transactions/${txn.transaction_id}/pay`, {
            method: 'POST',
            body: {
              payment_method: fd.get('payment_method'),
              payment_reference: fd.get('payment_reference')
            }
          });
          showToast('Payment submitted for administrator review.', 'success');
          close();
          await loadData();
          draw();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });
  };

  const openPickupProcessingModal = (txn) => {
    const pickup = txn.pickup || {};
    openModal(`Pickup & ${isRecycler ? 'Recycling' : 'Refurbishment'} — ${txn.transaction_id}`, `
      <form id="pickup-form" style="margin-bottom:1.1rem;">
        <h4 style="margin:0 0 0.5rem;">1. Confirm / Update Pickup (FR-6.4 / FR-7.4)</h4>
        <div class="form-grid">
          <div class="field">
            <label>Pickup Location</label>
            <input name="location" value="${escapeHtml(pickup.location || txn.pickup_location)}" required />
          </div>
          <div class="field">
            <label>Scheduled Date/Time</label>
            <input name="scheduled_datetime" value="${escapeHtml(pickup.scheduled_datetime || '')}" required />
          </div>
        </div>
        <div class="field">
          <label>Pickup Action</label>
          <select name="action">
            <option value="confirm">Confirm Pickup Schedule</option>
            <option value="collect">Mark Item Collected</option>
            <option value="mark_unavailable">Report Collection Partner Unavailable</option>
          </select>
        </div>
        <div class="field">
          <label>Pickup Notes</label>
          <input name="notes" value="${escapeHtml(pickup.notes || '')}" />
        </div>
        <button type="submit" class="btn btn-secondary">Update Pickup Status</button>
      </form>

      <hr style="margin:1rem 0; border:none; border-top:1px solid var(--border);" />

      <form id="proc-form">
        <h4 style="margin:0 0 0.5rem;">2. Update ${isRecycler ? 'Recycling' : 'Refurbishment'} Status (FR-6.5 / FR-7.5)</h4>
        <div class="form-grid">
          <div class="field">
            <label>Processing Milestone</label>
            <select name="processing_status">
              ${processingStages.map((s) => `<option value="${s}">${escapeHtml(s.replace(/_/g, ' '))}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>Progress Notes</label>
            <input name="notes" placeholder="e.g. Data wiped, components sorted..." />
          </div>
        </div>
        <button type="submit" class="btn btn-primary">Record Processing Update</button>
      </form>
    `, (close) => {
      document.getElementById('pickup-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiRequest(`/api/transactions/${txn.transaction_id}/pickup`, {
            method: 'POST',
            body: {
              location: fd.get('location'),
              scheduled_datetime: fd.get('scheduled_datetime'),
              action: fd.get('action'),
              notes: fd.get('notes')
            }
          });
          showToast('Pickup status updated.', 'success');
          close();
          await loadData();
          draw();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };

      document.getElementById('proc-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiRequest(`/api/transactions/${txn.transaction_id}/processing`, {
            method: 'POST',
            body: {
              processing_status: fd.get('processing_status'),
              notes: fd.get('notes')
            }
          });
          showToast('Processing status updated.', 'success');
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
    container.innerHTML = `
      <div class="row-between" style="margin-bottom:1rem;">
        <div>
          <h2 style="margin:0;">${isRecycler ? 'Certified Recycler' : 'Certified Refurbisher'} Dashboard</h2>
          <p class="muted" style="margin:0.15rem 0 0;">Discover valuated e-waste, submit competitive offers, and manage payments, pickups &amp; processing.</p>
        </div>
        <span class="badge badge-info">Cert ID: ${escapeHtml(user.certification_id || 'Verified')}</span>
      </div>

      <div class="stats-grid">
        <div class="stat-card"><div class="stat-label">Available Listings</div><div class="stat-value">${listings.length}</div></div>
        <div class="stat-card"><div class="stat-label">Offers Submitted</div><div class="stat-value">${myOffers.length}</div></div>
        <div class="stat-card"><div class="stat-label">Accepted Offers</div><div class="stat-value">${myOffers.filter((o) => o.status === 'accepted').length}</div></div>
        <div class="stat-card"><div class="stat-label">Active Transactions</div><div class="stat-value">${transactions.length}</div></div>
      </div>

      <div class="tabs">
        <button type="button" class="tab-btn ${activeTab === 'marketplace' ? 'active' : ''}" data-tab="marketplace">Reverse Marketplace (${listings.length})</button>
        <button type="button" class="tab-btn ${activeTab === 'offers' ? 'active' : ''}" data-tab="offers">My Offers (${myOffers.length})</button>
        <button type="button" class="tab-btn ${activeTab === 'transactions' ? 'active' : ''}" data-tab="transactions">Transactions &amp; Processing (${transactions.length})</button>
      </div>

      <div id="buyer-tab-content"></div>
    `;

    container.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.onclick = () => {
        activeTab = btn.dataset.tab;
        draw();
      };
    });

    const tabEl = document.getElementById('buyer-tab-content');
    if (activeTab === 'marketplace') {
      tabEl.innerHTML = `
        <form class="card filter-bar" id="market-filter-form">
          <div class="field" style="margin:0;">
            <label>Keyword Search (FR-5.1)</label>
            <input name="q" value="${escapeHtml(filters.q)}" placeholder="Brand, item, description..." />
          </div>
          <div class="field" style="margin:0;">
            <label>E-Waste Type (FR-5.2)</label>
            <input name="item_type" value="${escapeHtml(filters.item_type)}" placeholder="e.g. Laptop, Server" />
          </div>
          <div class="field" style="margin:0;">
            <label>Location (FR-5.3)</label>
            <input name="pickup_location" value="${escapeHtml(filters.pickup_location)}" placeholder="City / area" />
          </div>
          <div class="field" style="margin:0;">
            <label>Sort By (FR-5.4)</label>
            <select name="sort">
              <option value="newest" ${filters.sort === 'newest' ? 'selected' : ''}>Newest First</option>
              <option value="price_asc" ${filters.sort === 'price_asc' ? 'selected' : ''}>Base Price: Low → High</option>
              <option value="price_desc" ${filters.sort === 'price_desc' ? 'selected' : ''}>Base Price: High → Low</option>
              <option value="quantity_desc" ${filters.sort === 'quantity_desc' ? 'selected' : ''}>Quantity: High → Low</option>
            </select>
          </div>
          <button type="submit" class="btn btn-primary">Search</button>
        </form>

        ${
          listings.length === 0
            ? '<div class="card"><p class="muted">No approved listings match your search criteria.</p></div>'
            : `<div class="listing-grid">
                ${listings
                  .map((l) => {
                    const photo = (l.media || []).find((m) => m.media_type === 'photo');
                    return `
                      <article class="listing-card">
                        ${photo ? `<img class="listing-thumb" src="${escapeHtml(photo.storage_reference)}" alt="${escapeHtml(l.brand_name)}" />` : `<div class="listing-thumb" style="display:grid;place-items:center;color:var(--text-muted);">No Photo</div>`}
                        <div class="listing-body">
                          <div class="row-between">
                            <strong>${escapeHtml(l.brand_name)} ${escapeHtml(l.item_type)}</strong>
                            ${statusBadge(l.condition)}
                          </div>
                          <div style="font-size:1rem; font-weight:700; color:var(--primary);">
                            Base Valuation: ${formatCurrency(l.approved_base_price)}
                          </div>
                          <div class="muted">Qty: ${l.quantity} · Seller: ${escapeHtml(l.seller_company || l.seller_name)}</div>
                          <p style="margin:0; font-size:0.88rem;">${escapeHtml(l.description)}</p>
                          <div class="muted">Pickup: ${escapeHtml(l.pickup_location)}</div>
                          <button type="button" class="btn btn-primary btn-sm make-offer-btn" data-id="${l.listing_id}" style="margin-top:auto;">
                            Inspect &amp; Submit Offer
                          </button>
                        </div>
                      </article>
                    `;
                  })
                  .join('')}
              </div>`
        }
      `;

      document.getElementById('market-filter-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        filters = {
          q: fd.get('q'),
          item_type: fd.get('item_type'),
          pickup_location: fd.get('pickup_location'),
          condition: '',
          sort: fd.get('sort')
        };
        await loadData();
        draw();
      };

      tabEl.querySelectorAll('.make-offer-btn').forEach((btn) => {
        btn.onclick = () => {
          const item = listings.find((x) => x.listing_id === Number(btn.dataset.id));
          if (item) openSubmitOfferModal(item);
        };
      });
    } else if (activeTab === 'offers') {
      tabEl.innerHTML =
        myOffers.length === 0
          ? '<div class="card"><p class="muted">You have not submitted any offers yet.</p></div>'
          : `<div class="card table-wrap">
              <table>
                <thead>
                  <tr><th>Offer ID</th><th>Listing</th><th>Base Price</th><th>Your Offer</th><th>Expected Pickup</th><th>Status</th></tr>
                </thead>
                <tbody>
                  ${myOffers
                    .map(
                      (o) => `
                      <tr>
                        <td>#${o.offer_id}</td>
                        <td><strong>${escapeHtml(o.brand_name)} ${escapeHtml(o.item_type)}</strong><div class="muted">${escapeHtml(o.pickup_location)}</div></td>
                        <td>${formatCurrency(o.approved_base_price)}</td>
                        <td><strong>${formatCurrency(o.offer_amount)}</strong></td>
                        <td>${escapeHtml(o.expected_pickup_datetime)}</td>
                        <td>${statusBadge(o.status)}</td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`;
    } else {
      tabEl.innerHTML =
        transactions.length === 0
          ? '<div class="card"><p class="muted">No active transactions yet.</p></div>'
          : `<div class="card table-wrap">
              <table>
                <thead>
                  <tr><th>Transaction ID</th><th>Item</th><th>Amount</th><th>Status</th><th>Payment</th><th>Pickup</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  ${transactions
                    .map(
                      (t) => `
                      <tr>
                        <td><code>${escapeHtml(t.transaction_id)}</code></td>
                        <td>${escapeHtml(t.brand_name)} ${escapeHtml(t.item_type)}</td>
                        <td><strong>${formatCurrency(t.amount)}</strong></td>
                        <td>${statusBadge(t.status)}</td>
                        <td>${t.payment ? `${statusBadge(t.payment.review_status)} <div class="muted">${escapeHtml(t.payment.payment_reference)}</div>` : statusBadge('unpaid')}</td>
                        <td>${t.pickup ? statusBadge(t.pickup.pickup_status) : '-'}</td>
                        <td>
                          <div style="display:flex; gap:0.35rem; flex-wrap:wrap;">
                            <button type="button" class="btn btn-secondary btn-sm txn-view-btn" data-id="${escapeHtml(t.transaction_id)}">Details</button>
                            ${
                              ['initiated', 'payment_rejected'].includes(t.status)
                                ? `<button type="button" class="btn btn-primary btn-sm pay-btn" data-id="${escapeHtml(t.transaction_id)}">Complete Payment</button>`
                                : ''
                            }
                            <button type="button" class="btn btn-secondary btn-sm ops-btn" data-id="${escapeHtml(t.transaction_id)}">Pickup / Process</button>
                          </div>
                        </td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`;

      tabEl.querySelectorAll('.txn-view-btn').forEach((btn) => {
        btn.onclick = () => {
          const txn = transactions.find((x) => x.transaction_id === btn.dataset.id);
          if (txn) openTransactionDetailModal(txn);
        };
      });
      tabEl.querySelectorAll('.pay-btn').forEach((btn) => {
        btn.onclick = () => {
          const txn = transactions.find((x) => x.transaction_id === btn.dataset.id);
          if (txn) openPayModal(txn);
        };
      });
      tabEl.querySelectorAll('.ops-btn').forEach((btn) => {
        btn.onclick = () => {
          const txn = transactions.find((x) => x.transaction_id === btn.dataset.id);
          if (txn) openPickupProcessingModal(txn);
        };
      });
    }
  };

  await loadData();
  draw();
}
