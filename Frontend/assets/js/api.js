const HOSTINGER_BACKEND_ORIGIN = 'https://distinct-purple-alpaca-47.hostingersite.com';
const API_BASE = (() => {
  const host = (window.location.hostname || '').toLowerCase();
  if (host === 'taskm.midasconstructions.com') {
    return `${HOSTINGER_BACKEND_ORIGIN}/api/v1`;
  }
  return '/api/v1';
})();
const AUTH_TOKEN_KEY = 'etms_auth_token';

function getAuthToken() {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

function setAuthToken(token) {
  try {
    if (token) localStorage.setItem(AUTH_TOKEN_KEY, token);
    else localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

function clearAuthToken() {
  setAuthToken('');
}

const inFlightGets = new Map();

async function apiRequest(endpoint, options = {}) {
  const { method = 'GET', body, headers = {}, retries = method === 'GET' ? 2 : 0, timeoutMs = 15000 } = options;

  // Deduplicate identical concurrent GET requests (prevents double-tap / multi-widget redundant calls)
  if (method === 'GET' && body === undefined) {
    const existing = inFlightGets.get(endpoint);
    if (existing) return existing;
  }

  const runFetch = async () => {
    const token = getAuthToken();
    const config = {
      method,
      credentials: 'include',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
    };

    if (body !== undefined) {
      if (body instanceof FormData) {
        config.body = body;
      } else {
        config.headers['Content-Type'] = 'application/json';
        config.body = JSON.stringify(body);
      }
    }

    let lastError = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(`${API_BASE}${endpoint}`, { ...config, signal: controller.signal });
        let data = null;
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          data = await res.json();
        } else {
          data = await res.text();
        }

        if (!res.ok) {
          if (res.status === 401 && data?.code === 'SESSION_REPLACED' && !window.location.pathname.endsWith('/login.html')) {
            clearAuthToken();
            try { localStorage.removeItem('etms_cached_user'); } catch { /* ignore */ }
            window.location.replace('/login.html?reason=session_replaced');
          }
          if ([502, 503, 504].includes(res.status) && attempt < retries) {
            await new Promise((r) => setTimeout(r, 2000));
            continue;
          }
          const err = new Error(data?.message || `Request failed (${res.status})`);
          err.status = res.status;
          err.data = data;
          throw err;
        }

        return data;
      } catch (err) {
        lastError = err.name === 'AbortError' ? new Error('Request timed out. Please check your connection.') : err;
        if (!err.status && attempt < retries) {
          await new Promise((r) => setTimeout(r, 2000));
          continue;
        }
        throw lastError;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError;
  };

  if (method === 'GET' && body === undefined) {
    const p = runFetch().finally(() => inFlightGets.delete(endpoint));
    inFlightGets.set(endpoint, p);
    return p;
  }
  return runFetch();
}

function showToast(message, type = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3800);
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTime(isoString) {
  if (!isoString) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(isoString));
}

function formatDateReadable(dateStr) {
  if (!dateStr) return '—';
  const dt = dateStr.length === 10 ? new Date(`${dateStr}T00:00:00`) : new Date(dateStr);
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(dt);
}

function formatDuration(minutes) {
  if (!minutes || minutes <= 0) return '—';
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  if (hrs === 0) return `${mins}m`;
  return `${hrs}h ${mins}m`;
}

function getTodayDateString() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year').value;
  const m = parts.find((p) => p.type === 'month').value;
  const d = parts.find((p) => p.type === 'day').value;
  return `${y}-${m}-${d}`;
}

function statusBadge(status) {
  const s = String(status || 'pending').toLowerCase();
  const label = s.replace(/_/g, ' ');
  let cls = 'badge-gray';
  if (['completed', 'present', 'submitted', 'active', 'verified'].includes(s)) cls = 'badge-green';
  else if (['working', 'in_progress', 'draft', 'corrected'].includes(s)) cls = 'badge-gold';
  else if (['absent', 'incomplete', 'inactive', 'failed', 'overdue', 'cancelled'].includes(s)) cls = 'badge-red';
  else if (['pending'].includes(s)) cls = 'badge-blue';
  return `<span class="badge ${cls}">${escapeHtml(label)}</span>`;
}

function priorityBadge(priority, isUrgent) {
  const p = isUrgent ? 'urgent' : String(priority || 'medium').toLowerCase();
  let cls = 'badge-blue';
  if (p === 'urgent') cls = 'badge-red';
  else if (p === 'high') cls = 'badge-gold';
  else if (p === 'low') cls = 'badge-gray';
  return `<span class="badge ${cls}">${escapeHtml(p)}</span>`;
}

function formatFileSize(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDateTimeIST(isoString) {
  if (!isoString) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(isoString));
}

window.ETMS = {
  API_BASE,
  apiRequest,
  getAuthToken,
  setAuthToken,
  clearAuthToken,
  showToast,
  escapeHtml,
  formatTime,
  formatDateReadable,
  formatDuration,
  getTodayDateString,
  statusBadge,
  priorityBadge,
  formatFileSize,
  formatDateTimeIST,
};
