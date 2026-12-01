import { apiRequest, escapeHtml, fileToUploadPayload, formatCurrency, statusBadge } from './api.js';
import { openModal, openTransactionDetailModal, showToast } from './components.js';

export async function renderSellerDashboard(container, user) {
  let activeTab = 'listings';
  let listings = [];
  let transactions = [];

  const loadData = async () => {
    const [lRes, tRes] = await Promise.all([
      apiRequest('/api/listings?mine=true'),
      apiRequest('/api/transactions')
    ]);
    listings = lRes.listings || [];
    transactions = tRes.transactions || [];
  };

  const openOffersCompareModal = async (listing) => {
    try {
      const res = await apiRequest(`/api/listings/${listing.listing_id}/offers`);
      const offers = res.offers || [];
      openModal(`Compare Offers — ${listing.brand_name} ${listing.item_type}`, `
        <p class="muted">Approved Base Valuation: <strong>${formatCurrency(listing.approved_base_price)}</strong></p>
        ${
          offers.length === 0
            ? '<p class="muted">No offers received yet. Your listing remains active in the marketplace.</p>'
            : `<div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Buyer</th>
                      <th>Role / Cert</th>
                      <th>Offer Amount</th>
                      <th>Expected Pickup</th>
                      <th>Remarks</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${offers
                      .map(
                        (o) => `
                        <tr>
                          <td><strong>${escapeHtml(o.buyer_name)}</strong><div class="muted">${escapeHtml(o.buyer_company || '')}</div></td>
                          <td>${escapeHtml(o.buyer_role)}<div class="muted">${escapeHtml(o.buyer_certification || '')}</div></td>
                          <td><strong>${formatCurrency(o.offer_amount)}</strong></td>
                          <td>${escapeHtml(o.expected_pickup_datetime)}</td>
                          <td>${escapeHtml(o.remarks || '-')}</td>
                          <td>${statusBadge(o.status)}</td>
                          <td>
                            ${
                              o.status === 'pending' && listing.status === 'approved'
                                ? `<button type="button" class="btn btn-primary btn-sm accept-offer-btn" data-id="${o.offer_id}">Accept Offer</button>`
                                : '-'
                            }
                          </td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      `, (close, body) => {
        body.querySelectorAll('.accept-offer-btn').forEach((btn) => {
          btn.onclick = async () => {
            try {
              const r = await apiRequest(`/api/offers/${btn.dataset.id}/accept`, { method: 'POST' });
              showToast(`Offer accepted! Transaction ${r.transaction.transaction_id} created.`, 'success');
              close();
              await loadData();
              activeTab = 'transactions';
              draw();
            } catch (err) {
              showToast(err.message, 'error');
            }
          };
        });
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const openAddListingModal = () => {
    openModal('Add E-waste Listing (FR-4.1 – FR-4.4)', `
      <form id="add-listing-form">
        <div class="form-grid">
          <div class="field">
            <label>Item Type</label>
            <input name="item_type" placeholder="e.g. Laptop, Monitor, Server, Printer" required />
          </div>
          <div class="field">
            <label>Brand Name</label>
            <input name="brand_name" placeholder="e.g. Dell, Lenovo, HP" required />
          </div>
          <div class="field">
            <label>Purchase Date</label>
            <input type="date" name="purchase_date" required />
          </div>
          <div class="field">
            <label>Condition</label>
            <select name="condition" required>
              <option value="working">Working</option>
              <option value="partially_working">Partially Working</option>
              <option value="non_functioning">Non-Functioning</option>
              <option value="scrap">Scrap / Parts Only</option>
            </select>
          </div>
          <div class="field">
            <label>Quantity</label>
            <input type="number" name="quantity" min="1" value="1" required />
          </div>
          <div class="field">
            <label>Expected Base Price (₹)</label>
            <input type="number" name="seller_base_price" min="0" step="0.01" required />
          </div>
        </div>
        <div class="field">
          <label>Description &amp; Specifications</label>
          <textarea name="description" rows="3" placeholder="Include model, specs, defects, missing parts..." required></textarea>
        </div>
        <div class="form-grid">
          <div class="field">
            <label>Pickup Location</label>
            <input name="pickup_location" placeholder="Full street address / city" required />
          </div>
          <div class="field">
            <label>Preferred Pickup Time</label>
            <input name="preferred_pickup_time" placeholder="e.g. 2026-12-05 11:00 AM" required />
          </div>
        </div>
        <div class="form-grid">
          <div class="field">
            <label>Upload Item Picture (FR-4.3)</label>
            <input type="file" name="photo" accept="image/*" />
          </div>
          <div class="field">
            <label>Upload Purchase Bill (FR-4.3)</label>
            <input type="file" name="bill" accept="image/*,.pdf" />
          </div>
        </div>
        <button type="submit" class="btn btn-primary">Submit Listing for Valuation</button>
      </form>
    `, (close) => {
      document.getElementById('add-listing-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          const photoFile = fd.get('photo');
          const billFile = fd.get('bill');
          const [photo_file, bill_file] = await Promise.all([
            photoFile && photoFile.size > 0 ? fileToUploadPayload(photoFile) : null,
            billFile && billFile.size > 0 ? fileToUploadPayload(billFile) : null
          ]);
          await apiRequest('/api/listings', {
            method: 'POST',
            body: {
              item_type: fd.get('item_type'),
              brand_name: fd.get('brand_name'),
              purchase_date: fd.get('purchase_date'),
              condition: fd.get('condition'),
              quantity: Number(fd.get('quantity')),
              seller_base_price: Number(fd.get('seller_base_price')),
              description: fd.get('description'),
              pickup_location: fd.get('pickup_location'),
              preferred_pickup_time: fd.get('preferred_pickup_time'),
              photo_file,
              bill_file
            }
          });
          showToast('Listing submitted for Administrator valuation.', 'success');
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
    const activeListings = listings.filter((l) => l.status === 'approved').length;
    const pendingVal = listings.filter((l) => l.status === 'pending_valuation').length;
    const totalOffers = listings.reduce((acc, l) => acc + (l.pending_offer_count || 0), 0);

    container.innerHTML = `
      <div class="row-between" style="margin-bottom:1rem;">
        <div>
          <h2 style="margin:0;">Seller Dashboard</h2>
          <p class="muted" style="margin:0.15rem 0 0;">Manage your e-waste listings, compare buyer offers, and track pickups &amp; transactions.</p>
        </div>
        <button type="button" class="btn btn-primary" id="new-listing-btn">+ Add E-waste Listing</button>
      </div>

      <div class="stats-grid">
        <div class="stat-card"><div class="stat-label">Total Listings</div><div class="stat-value">${listings.length}</div></div>
        <div class="stat-card"><div class="stat-label">Live in Marketplace</div><div class="stat-value">${activeListings}</div></div>
        <div class="stat-card"><div class="stat-label">Pending Valuation</div><div class="stat-value">${pendingVal}</div></div>
        <div class="stat-card"><div class="stat-label">Open Buyer Offers</div><div class="stat-value">${totalOffers}</div></div>
      </div>

      <div class="tabs">
        <button type="button" class="tab-btn ${activeTab === 'listings' ? 'active' : ''}" data-tab="listings">My Listings (${listings.length})</button>
        <button type="button" class="tab-btn ${activeTab === 'transactions' ? 'active' : ''}" data-tab="transactions">Transactions &amp; Pickups (${transactions.length})</button>
      </div>

      <div id="seller-tab-content"></div>
    `;

    document.getElementById('new-listing-btn').onclick = openAddListingModal;
    container.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.onclick = () => {
        activeTab = btn.dataset.tab;
        draw();
      };
    });

    const tabEl = document.getElementById('seller-tab-content');
    if (activeTab === 'listings') {
      if (listings.length === 0) {
        tabEl.innerHTML = '<div class="card"><p class="muted">You have not added any e-waste listings yet.</p></div>';
      } else {
        tabEl.innerHTML = `
          <div class="listing-grid">
            ${listings
              .map((l) => {
                const photo = (l.media || []).find((m) => m.media_type === 'photo');
                const bill = (l.media || []).find((m) => m.media_type === 'purchase_bill');
                return `
                  <article class="listing-card">
                    ${photo ? `<img class="listing-thumb" src="${escapeHtml(photo.storage_reference)}" alt="${escapeHtml(l.brand_name)}" />` : `<div class="listing-thumb" style="display:grid;place-items:center;color:var(--text-muted);">No Photo</div>`}
                    <div class="listing-body">
                      <div class="row-between">
                        <strong>${escapeHtml(l.brand_name)} ${escapeHtml(l.item_type)}</strong>
                        ${statusBadge(l.status)}
                      </div>
                      <div class="muted">Qty: ${l.quantity} · Condition: ${escapeHtml(l.condition.replace(/_/g, ' '))}</div>
                      <p style="margin:0; font-size:0.88rem;">${escapeHtml(l.description)}</p>
                      <div style="font-size:0.86rem;">
                        Seller Price: <strong>${formatCurrency(l.seller_base_price)}</strong><br/>
                        Approved Base Price: <strong>${l.approved_base_price ? formatCurrency(l.approved_base_price) : 'Pending Admin Review'}</strong>
                      </div>
                      <div class="muted">Pickup: ${escapeHtml(l.pickup_location)} (${escapeHtml(l.preferred_pickup_time)})</div>
                      ${bill ? `<a href="${escapeHtml(bill.storage_reference)}" target="_blank" style="font-size:0.82rem;">View Purchase Bill</a>` : ''}
                      <div class="row-between" style="margin-top:auto; padding-top:0.5rem;">
                        <button type="button" class="btn btn-primary btn-sm view-offers-btn" data-id="${l.listing_id}">
                          Offers (${l.pending_offer_count || 0})
                        </button>
                        ${
                          ['pending_valuation', 'approved', 'valuation_rejected'].includes(l.status)
                            ? `<button type="button" class="btn btn-secondary btn-sm withdraw-btn" data-id="${l.listing_id}">Withdraw</button>`
                            : ''
                        }
                      </div>
                    </div>
                  </article>
                `;
              })
              .join('')}
          </div>
        `;
        tabEl.querySelectorAll('.view-offers-btn').forEach((btn) => {
          btn.onclick = () => {
            const listing = listings.find((x) => x.listing_id === Number(btn.dataset.id));
            if (listing) openOffersCompareModal(listing);
          };
        });
        tabEl.querySelectorAll('.withdraw-btn').forEach((btn) => {
          btn.onclick = async () => {
            try {
              await apiRequest(`/api/listings/${btn.dataset.id}/withdraw`, { method: 'POST' });
              showToast('Listing withdrawn.', 'success');
              await loadData();
              draw();
            } catch (err) {
              showToast(err.message, 'error');
            }
          };
        });
      }
    } else {
      tabEl.innerHTML =
        transactions.length === 0
          ? '<div class="card"><p class="muted">No transactions yet. Accept an offer on an approved listing to begin.</p></div>'
          : `<div class="card table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Transaction ID</th>
                    <th>Item</th>
                    <th>Buyer</th>
                    <th>Amount</th>
                    <th>Txn Status</th>
                    <th>Payment</th>
                    <th>Pickup</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${transactions
                    .map(
                      (t) => `
                      <tr>
                        <td><code>${escapeHtml(t.transaction_id)}</code></td>
                        <td>${escapeHtml(t.brand_name)} ${escapeHtml(t.item_type)}</td>
                        <td>${escapeHtml(t.buyer_name)} <span class="muted">(${escapeHtml(t.buyer_role)})</span></td>
                        <td><strong>${formatCurrency(t.amount)}</strong></td>
                        <td>${statusBadge(t.status)}</td>
                        <td>${t.payment ? statusBadge(t.payment.review_status) : statusBadge('pending')}</td>
                        <td>${t.pickup ? `${statusBadge(t.pickup.pickup_status)}<div class="muted">${escapeHtml(t.pickup.scheduled_datetime)}</div>` : '-'}</td>
                        <td>
                          <div style="display:flex; gap:0.35rem; flex-wrap:wrap;">
                            <button type="button" class="btn btn-secondary btn-sm txn-detail-btn" data-id="${escapeHtml(t.transaction_id)}">Track</button>
                            ${
                              t.pickup && !t.pickup.seller_confirmed && t.pickup.pickup_status !== 'collected'
                                ? `<button type="button" class="btn btn-primary btn-sm confirm-pickup-btn" data-id="${escapeHtml(t.transaction_id)}">Confirm Pickup</button>`
                                : ''
                            }
                          </div>
                        </td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`;

      tabEl.querySelectorAll('.txn-detail-btn').forEach((btn) => {
        btn.onclick = () => {
          const txn = transactions.find((x) => x.transaction_id === btn.dataset.id);
          if (txn) openTransactionDetailModal(txn);
        };
      });
      tabEl.querySelectorAll('.confirm-pickup-btn').forEach((btn) => {
        btn.onclick = async () => {
          try {
            await apiRequest(`/api/transactions/${btn.dataset.id}/pickup`, {
              method: 'POST',
              body: { action: 'confirm' }
            });
            showToast('Pickup confirmed by seller.', 'success');
            await loadData();
            draw();
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
      });
    }
  };

  await loadData();
  draw();
}
