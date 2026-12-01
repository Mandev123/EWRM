import { apiRequest, escapeHtml, getToken, setToken } from './api.js';
import { renderAuthView } from './auth.js';
import {
  openHelpModal,
  openNotificationsModal,
  openOnboardingModal,
  openPaymentProfileModal,
  openProfileModal,
  showToast
} from './components.js';
import { renderSellerDashboard } from './dashboard-seller.js';
import { renderBuyerDashboard } from './dashboard-buyer.js';
import { renderAdminDashboard } from './dashboard-admin.js';

const appEl = document.getElementById('app');

async function renderAuthenticatedShell(user) {
  let currentUser = user;
  let unreadCount = 0;

  const refreshUnread = async () => {
    try {
      const nRes = await apiRequest('/api/notifications?unread=true');
      unreadCount = nRes.unread_count || 0;
      const badge = document.getElementById('notif-badge');
      if (badge) {
        badge.textContent = unreadCount;
        badge.style.display = unreadCount > 0 ? 'inline-block' : 'none';
      }
    } catch {
      // ignore
    }
  };

  appEl.innerHTML = `
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark">EW</div>
        <div>
          <div>EWRM Platform</div>
          <div style="font-size:0.74rem; opacity:0.8; font-weight:400;">
            ${escapeHtml(currentUser.name)} · ${escapeHtml(currentUser.role.toUpperCase())}
          </div>
        </div>
      </div>
      <div class="topbar-actions">
        <button type="button" class="nav-pill" id="btn-notifications">
          Notifications <span class="badge-count" id="notif-badge" style="display:none;">0</span>
        </button>
        <button type="button" class="nav-pill" id="btn-payment-details">Payment Details</button>
        <button type="button" class="nav-pill" id="btn-profile">Profile &amp; Password</button>
        <button type="button" class="nav-pill" id="btn-help">Help &amp; PDF Guides</button>
        <button type="button" class="nav-pill" id="btn-logout">Logout</button>
      </div>
    </header>
    <main class="container" id="dashboard-root">
      <div class="card">Loading dashboard...</div>
    </main>
  `;

  document.getElementById('btn-notifications').onclick = () => openNotificationsModal(refreshUnread);
  document.getElementById('btn-payment-details').onclick = () => openPaymentProfileModal();
  document.getElementById('btn-profile').onclick = () =>
    openProfileModal(currentUser, (updated) => {
      currentUser = updated;
      renderAuthenticatedShell(currentUser);
    });
  document.getElementById('btn-help').onclick = () => openHelpModal(currentUser.role);
  document.getElementById('btn-logout').onclick = () => {
    setToken(null);
    showToast('Logged out.');
    boot();
  };

  await refreshUnread();

  const dashRoot = document.getElementById('dashboard-root');
  if (currentUser.role === 'seller') {
    await renderSellerDashboard(dashRoot, currentUser);
  } else if (currentUser.role === 'refurbisher' || currentUser.role === 'recycler') {
    await renderBuyerDashboard(dashRoot, currentUser);
  } else if (currentUser.role === 'admin') {
    await renderAdminDashboard(dashRoot, currentUser);
  }

  if (!currentUser.onboarding_completed) {
    openOnboardingModal(currentUser, (updated) => {
      currentUser = updated;
    });
  }
}

async function boot() {
  const token = getToken();
  if (!token) {
    renderAuthView(appEl, (user) => renderAuthenticatedShell(user));
    return;
  }
  try {
    const res = await apiRequest('/api/profile');
    await renderAuthenticatedShell(res.user);
  } catch {
    setToken(null);
    renderAuthView(appEl, (user) => renderAuthenticatedShell(user));
  }
}

boot();
