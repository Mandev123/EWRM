const TOKEN_KEY = 'ewrm_auth_token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function apiRequest(path, { method = 'GET', body = null } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export function fileToUploadPayload(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      resolve(null);
      return;
    }
    const reader = new FileReader();
    reader.onload = () =>
      resolve({
        fileName: file.name,
        mimeType: file.type,
        dataUrl: reader.result
      });
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatCurrency(val) {
  const num = Number(val || 0);
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function statusBadge(status) {
  const s = String(status || '').toLowerCase();
  let cls = 'badge-neutral';
  if (['verified', 'approved', 'accepted', 'completed', 'collected', 'confirmed', 'payment_verified', 'refurbished', 'recycled'].includes(s)) {
    cls = 'badge-success';
  } else if (['pending', 'pending_valuation', 'pending_review', 'initiated', 'payment_submitted', 'scheduled', 'in_pickup', 'processing', 'sorting', 'dismantling', 'in_inspection', 'refurbishing'].includes(s)) {
    cls = 'badge-warning';
  } else if (['rejected', 'valuation_rejected', 'declined', 'payment_rejected', 'unavailable', 'cancelled', 'withdrawn'].includes(s)) {
    cls = 'badge-danger';
  }
  return `<span class="badge ${cls}">${escapeHtml(s.replace(/_/g, ' '))}</span>`;
}
