// Register Service Worker & PWA install prompt
let deferredInstallPrompt = null;

function isStandaloneMode() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function playLoudAlertChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [880, 1174.66, 1567.98]; // Bright high-volume attention chime
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.14);
      gain.gain.setValueAtTime(1.0, ctx.currentTime + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + i * 0.14 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.14);
      osc.stop(ctx.currentTime + i * 0.14 + 0.36);
    });
  } catch {
    // ignore audio autoplay blocks
  }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js').catch(() => { });
  });
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type === 'TASKPULSE_PUSH_ALERT') {
      playLoudAlertChime();
      if (event.data.data?.body) {
        ETMS.showToast(event.data.data.body, 'info');
      }
    }
  });
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  document.querySelectorAll('.pwa-install-btn').forEach((btn) => {
    btn.classList.remove('hidden');
  });
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  document.querySelectorAll('.pwa-install-btn').forEach((btn) => btn.classList.add('hidden'));
  ETMS.showToast('App installed successfully!', 'success');
});

async function triggerPwaInstall() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    if (choice.outcome === 'accepted') {
      document.querySelectorAll('.pwa-install-btn').forEach((btn) => btn.classList.add('hidden'));
    }
    return;
  }

  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const msg = isIos
    ? 'Tap Share at the bottom of Safari, then select "Add to Home Screen".'
    : 'In Chrome/Edge, tap the browser menu (⋮) and choose "Install app" or "Add to Home screen".';
  ETMS.showToast(msg, 'info');
}

async function getCurrentUser() {
  try {
    const res = await ETMS.apiRequest('/auth/me', { retries: 3 });
    if (res.user) {
      try {
        localStorage.setItem('etms_cached_user', JSON.stringify(res.user));
      } catch {
        // ignore storage errors
      }
    }
    return res.user;
  } catch (err) {
    // Only treat explicit 401/403 as logged out; don't log out on Render wake-up / network hiccup
    if (err && (err.status === 401 || err.status === 403)) {
      if (window.ETMS?.clearAuthToken) ETMS.clearAuthToken();
      try {
        localStorage.removeItem('etms_cached_user');
      } catch {
        // ignore
      }
      return null;
    }
    // Temporary server wake-up or offline error: keep cached user so user isn't kicked to login
    try {
      const cached = localStorage.getItem('etms_cached_user');
      if (cached) {
        ETMS.showToast('Server is waking up, please wait a moment...', 'info');
        return JSON.parse(cached);
      }
    } catch {
      // ignore
    }
    return null;
  }
}

async function requireRole(expectedRole) {
  // Fast path: return cached user immediately (0ms) so UI & page APIs start in parallel,
  // while silently verifying session in the background
  let cachedUser = null;
  try {
    const raw = localStorage.getItem('etms_cached_user');
    if (raw) cachedUser = JSON.parse(raw);
  } catch {
    cachedUser = null;
  }

  if (cachedUser && (!expectedRole || cachedUser.role === expectedRole)) {
    // Silent background verification
    getCurrentUser().then((freshUser) => {
      if (!freshUser) {
        window.location.href = '/login.html';
      } else if (expectedRole && freshUser.role !== expectedRole) {
        window.location.href =
          freshUser.role === 'super_admin' ? '/admin/dashboard.html' : '/employee/dashboard.html';
      }
    });
    return cachedUser;
  }

  const user = await getCurrentUser();
  if (!user) {
    window.location.href = '/login.html';
    return null;
  }
  if (expectedRole && user.role !== expectedRole) {
    window.location.href =
      user.role === 'super_admin' ? '/admin/dashboard.html' : '/employee/dashboard.html';
    return null;
  }
  return user;
}

async function handleLogout() {
  try {
    await ETMS.apiRequest('/auth/logout', { method: 'POST' });
  } catch {
    // ignore
  }
  if (window.ETMS?.clearAuthToken) ETMS.clearAuthToken();
  try {
    localStorage.removeItem('etms_cached_user');
  } catch {
    // ignore
  }
  window.location.href = '/login.html';
}

const ICONS = {
  home: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/><path d="M9 21v-6h6v6"/></svg>`,
  clock: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
  work: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6"/><path d="M9 16h4"/></svg>`,
  meetings: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  history: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/></svg>`,
  dashboard: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>`,
  employees: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  reports: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8"/><path d="M16 17H8"/><path d="M10 9H8"/></svg>`,
  settings: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  menu: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>`,
  close: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  logout: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`,
  download: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
  brand: `<svg viewBox="0 0 24 24" fill="none" stroke="#fbbf24" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  more: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>`,
  tasks: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>`,
  bell: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
  store: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l2-5h14l2 5"/><path d="M3 9v11a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V9"/><path d="M9 21v-6h6v6"/></svg>`,
  mapPin: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`,
};

const EMPLOYEE_NAV = [
  { key: 'dashboard', label: 'My Tasks Today', href: '/employee/dashboard.html', icon: ICONS.home },
  { key: 'tasks', label: 'Upcoming Tasks', href: '/employee/tasks.html', icon: ICONS.tasks },
  { key: 'attendance', label: 'Attendance', href: '/employee/attendance.html', icon: ICONS.clock },
  { key: 'work', label: 'Work Report', href: '/employee/daily-work.html', icon: ICONS.work },
  { key: 'meetings', label: 'Meetings', href: '/employee/meetings.html', icon: ICONS.meetings },
  { key: 'history', label: 'History', href: '/employee/history.html', icon: ICONS.history },
];

const ADMIN_NAV = [
  { key: 'dashboard', label: 'Dashboard', href: '/admin/dashboard.html', icon: ICONS.dashboard },
  { key: 'tasks', label: 'Task Planner', href: '/admin/tasks.html', icon: ICONS.tasks },
  { key: 'stores', label: 'Stores & Geofence', href: '/admin/stores.html', icon: ICONS.store },
  { key: 'tracking', label: 'Live Tracking', href: '/admin/tracking.html', icon: ICONS.mapPin },
  { key: 'employees', label: 'Employees', href: '/admin/employees.html', icon: ICONS.employees },
  { key: 'attendance', label: 'Attendance', href: '/admin/attendance.html', icon: ICONS.clock },
  { key: 'reports', label: 'Reports', href: '/admin/reports.html', icon: ICONS.reports },
  { key: 'meetings', label: 'Meetings', href: '/admin/meetings.html', icon: ICONS.meetings },
  { key: 'settings', label: 'Settings', href: '/admin/settings.html', icon: ICONS.settings },
];

function toggleMobileDrawer(forceState) {
  const sidebar = document.getElementById('app-sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (!sidebar || !backdrop) return;
  const shouldOpen = forceState !== undefined ? forceState : !sidebar.classList.contains('open');
  sidebar.classList.toggle('open', shouldOpen);
  backdrop.classList.toggle('open', shouldOpen);
  document.body.style.overflow = shouldOpen ? 'hidden' : '';
}

function renderAppShell({ user, activeKey, pageTitle }) {
  const isAdmin = user.role === 'super_admin';
  const navItems = isAdmin ? ADMIN_NAV : EMPLOYEE_NAV;
  const initials = (user.name || 'U')
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  // Ensure backdrop exists for mobile drawer
  if (!document.getElementById('sidebar-backdrop')) {
    const bd = document.createElement('div');
    bd.id = 'sidebar-backdrop';
    bd.className = 'sidebar-backdrop';
    bd.addEventListener('click', () => toggleMobileDrawer(false));
    document.body.appendChild(bd);
  }

  const sidebarEl = document.getElementById('app-sidebar');
  if (sidebarEl) {
    sidebarEl.innerHTML = `
      <div class="sidebar-brand">
        <div class="brand-left">
          <div class="brand-icon">${ICONS.brand}</div>
          <div style="min-width:0;">
            <div class="brand-title">TaskPulse</div>
            <div class="brand-subtitle">${isAdmin ? 'Super Admin Console' : 'Employee Portal'}</div>
          </div>
        </div>
        <button type="button" class="sidebar-close-btn" aria-label="Close navigation" onclick="Auth.toggleMobileDrawer(false)">
          ${ICONS.close}
        </button>
      </div>
      <div class="sidebar-section-label">${isAdmin ? 'Administration' : 'Workspace'}</div>
      <nav class="sidebar-nav">
        ${navItems
        .map(
          (item) => `
          <a href="${item.href}" class="nav-item ${item.key === activeKey ? 'active' : ''}">
            ${item.icon}
            <span>${item.label}</span>
          </a>`
        )
        .join('')}
      </nav>
      <div class="sidebar-footer">
        <div class="sidebar-user-card">
          <span class="user-avatar">${ETMS.escapeHtml(initials)}</span>
          <div class="sidebar-user-meta">
            <div class="sidebar-user-name">${ETMS.escapeHtml(user.name)}</div>
            <div class="sidebar-user-role">${isAdmin ? ETMS.escapeHtml(user.email || 'Super Admin') : ETMS.escapeHtml(user.employeeNumber || 'Employee')}</div>
          </div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm pwa-install-btn ${isStandaloneMode() ? 'hidden' : ''}" style="width:100%;margin-bottom:8px;" onclick="Auth.triggerPwaInstall()">
          ${ICONS.download} Install App
        </button>
        <button type="button" class="btn btn-outline btn-sm" style="width:100%;" onclick="Auth.handleLogout()">
          ${ICONS.logout} Sign Out
        </button>
      </div>
    `;
  }

  const topbarEl = document.getElementById('app-topbar');
  if (topbarEl) {
    const roleSubtitle = isAdmin
      ? 'SUPER ADMIN'
      : (user.designation || user.department || user.employeeNumber || 'EMPLOYEE').toUpperCase();

    topbarEl.innerHTML = `
      <div class="topbar-left topbar-desktop-content">
        <h1 class="topbar-title">${ETMS.escapeHtml(pageTitle)}</h1>
      </div>
      <div class="topbar-right topbar-desktop-content">
        <button type="button" class="notif-bell-btn" aria-label="Notifications" title="Notifications" onclick="Auth.openNotificationsModal()">
          ${ICONS.bell}
          <span class="notif-badge hidden" data-notif-badge>0</span>
        </button>
        <button type="button" class="btn btn-secondary btn-sm pwa-install-btn ${isStandaloneMode() ? 'hidden' : ''}" onclick="Auth.triggerPwaInstall()">
          ${ICONS.download} Install App
        </button>
        <div class="user-pill">
          <span class="user-avatar">${ETMS.escapeHtml(initials)}</span>
          <span class="user-name-text">${ETMS.escapeHtml(user.name)}</span>
        </div>
        <button type="button" class="btn btn-outline btn-sm topbar-logout-btn" onclick="Auth.handleLogout()">
          ${ICONS.logout} Sign Out
        </button>
      </div>

      <!-- Mobile Profile Header (matching native app reference) -->
      <div class="mobile-profile-header">
        <div class="mobile-profile-left">
          <div class="mobile-profile-avatar">${ETMS.escapeHtml(initials)}</div>
          <div style="min-width:0;">
            <div class="mobile-profile-name">${ETMS.escapeHtml(user.name)}</div>
            <div class="mobile-profile-role">${ETMS.escapeHtml(roleSubtitle)}</div>
            <div class="mobile-profile-clock" id="mobile-live-datetime"></div>
          </div>
        </div>
        <div class="mobile-profile-actions">
          <button type="button" class="mobile-circle-btn notif-mobile-btn" aria-label="Notifications" title="Notifications" onclick="Auth.openNotificationsModal()">
            ${ICONS.bell}
            <span class="notif-badge hidden" data-notif-badge>0</span>
          </button>
          <button type="button" class="mobile-circle-btn pwa-install-btn ${isStandaloneMode() ? 'hidden' : ''}" aria-label="Install App" title="Install App" onclick="Auth.triggerPwaInstall()">
            ${ICONS.download}
          </button>
          <button type="button" class="mobile-circle-btn" aria-label="Menu" onclick="Auth.toggleMobileDrawer(true)">
            ${ICONS.menu}
          </button>
          <button type="button" class="mobile-circle-btn" aria-label="Sign Out" onclick="Auth.handleLogout()">
            ${ICONS.logout}
          </button>
        </div>
      </div>
    `;

    const tickMobileClock = () => {
      const el = document.getElementById('mobile-live-datetime');
      if (!el) return;
      const now = new Date();
      const dd = String(now.getDate()).padStart(2, '0');
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const yyyy = now.getFullYear();
      const timeStr = new Intl.DateTimeFormat('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      })
        .format(now)
        .toUpperCase();
      el.textContent = `${dd}-${mm}-${yyyy} ${timeStr}`;
    };
    tickMobileClock();
    setInterval(tickMobileClock, 1000);
  }

  const mobileNavEl = document.getElementById('app-mobile-nav');
  if (mobileNavEl) {
    if (isAdmin) {
      // 4 primary admin tabs + center elevated Menu FAB (opens drawer with all admin pages)
      const dash = navItems.find((i) => i.key === 'dashboard');
      const tasksNav = navItems.find((i) => i.key === 'tasks');
      const storesNav = navItems.find((i) => i.key === 'stores');
      const trackNav = navItems.find((i) => i.key === 'tracking');
      const moreActive = ['employees', 'attendance', 'reports', 'meetings', 'settings'].includes(activeKey);
      mobileNavEl.innerHTML = `
        <a href="${dash.href}" class="mobile-nav-item ${dash.key === activeKey ? 'active' : ''}">${dash.icon}<span>Home</span></a>
        <a href="${tasksNav.href}" class="mobile-nav-item ${tasksNav.key === activeKey ? 'active' : ''}">${tasksNav.icon}<span>Tasks</span></a>
        <button type="button" class="mobile-nav-item center-fab ${moreActive ? 'active' : ''}" onclick="Auth.toggleMobileDrawer(true)">
          <span class="fab-circle">${ICONS.dashboard}</span>
          <span>Menu</span>
        </button>
        <a href="${storesNav.href}" class="mobile-nav-item ${storesNav.key === activeKey ? 'active' : ''}">${storesNav.icon}<span>Stores</span></a>
        <a href="${trackNav.href}" class="mobile-nav-item ${trackNav.key === activeKey ? 'active' : ''}">${trackNav.icon}<span>Track</span></a>
      `;
    } else {
      // Employee primary tabs: Home (My Tasks Today), Upcoming, Work FAB, Punch, History (Meetings in drawer)
      const [home, upcoming, att, work, , hist] = navItems;
      mobileNavEl.innerHTML = `
        <a href="${home.href}" class="mobile-nav-item ${home.key === activeKey ? 'active' : ''}">${home.icon}<span>Today</span></a>
        <a href="${upcoming.href}" class="mobile-nav-item ${upcoming.key === activeKey ? 'active' : ''}">${upcoming.icon}<span>Upcoming</span></a>
        <a href="${work.href}" class="mobile-nav-item center-fab ${work.key === activeKey ? 'active' : ''}">
          <span class="fab-circle">${ICONS.work}</span>
          <span>Work</span>
        </a>
        <a href="${att.href}" class="mobile-nav-item ${att.key === activeKey ? 'active' : ''}">${att.icon}<span>Punch</span></a>
        <a href="${hist.href}" class="mobile-nav-item ${hist.key === activeKey ? 'active' : ''}">${hist.icon}<span>History</span></a>
      `;
    }
  }

  ensureNotificationsModal(isAdmin);
  refreshUnreadNotificationCount();
  if (!window.__etmsNotifPollStarted) {
    window.__etmsNotifPollStarted = true;
    // Visibility-aware polling: skip background tabs to save mobile battery & server load
    setInterval(() => {
      if (!document.hidden) refreshUnreadNotificationCount();
    }, 60000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refreshUnreadNotificationCount();
    });
  }

  if (deferredInstallPrompt) {
    document.querySelectorAll('.pwa-install-btn').forEach((btn) => btn.classList.remove('hidden'));
  }
}

function updateNotificationBadges(count) {
  const num = Number(count) || 0;
  document.querySelectorAll('[data-notif-badge]').forEach((el) => {
    if (num > 0) {
      el.textContent = num > 99 ? '99+' : String(num);
      el.classList.remove('hidden');
    } else {
      el.textContent = '0';
      el.classList.add('hidden');
    }
  });
}

async function refreshUnreadNotificationCount() {
  try {
    const res = await ETMS.apiRequest('/notifications/unread-count', { retries: 0 });
    updateNotificationBadges(res.unreadCount || 0);
  } catch {
    // ignore background poll failures
  }
}

function ensureNotificationsModal(isAdmin) {
  if (document.getElementById('notif-center-modal')) return;
  const modal = document.createElement('div');
  modal.id = 'notif-center-modal';
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <div>
          <h3 class="card-title" style="margin-bottom:2px;">Notifications</h3>
          <div class="text-xs text-muted">Task assignments, deadlines &amp; daily summaries (IST)</div>
        </div>
        <div class="flex gap-2" style="align-items:center;">
          <button type="button" class="btn btn-outline btn-sm" id="notif-mark-all-btn">Mark all read</button>
          <button type="button" class="modal-close" onclick="document.getElementById('notif-center-modal').classList.remove('open')">×</button>
        </div>
      </div>
      <div id="notif-center-list" class="notif-list">
        <p class="text-muted">Loading notifications...</p>
      </div>
    </div>
  `;
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.remove('open');
  });
  document.body.appendChild(modal);

  document.getElementById('notif-mark-all-btn').addEventListener('click', async () => {
    try {
      await ETMS.apiRequest('/notifications/read-all', { method: 'PATCH' });
      updateNotificationBadges(0);
      await loadNotificationsList(isAdmin);
    } catch (err) {
      ETMS.showToast(err.message, 'error');
    }
  });
}

async function loadNotificationsList(isAdmin) {
  const listEl = document.getElementById('notif-center-list');
  if (!listEl) return;
  listEl.innerHTML = '<p class="text-muted">Loading...</p>';
  try {
    const res = await ETMS.apiRequest('/notifications?limit=40');
    updateNotificationBadges(res.unreadCount || 0);
    const items = res.notifications || [];
    if (items.length === 0) {
      listEl.innerHTML = '<div class="empty-state" style="padding:28px 12px;">No notifications yet.</div>';
      return;
    }
    listEl.innerHTML = items
      .map((n) => {
        const typeCls =
          n.type === 'task_urgent' || n.type === 'task_overdue'
            ? 'notif-danger'
            : n.type === 'deadline_today' || n.type === 'deadline_tomorrow'
            ? 'notif-warn'
            : 'notif-info';
        const targetHref = isAdmin
          ? `/admin/tasks.html${n.taskId ? `?taskId=${encodeURIComponent(n.taskId)}` : ''}`
          : `/employee/dashboard.html${n.taskId ? `?taskId=${encodeURIComponent(n.taskId)}` : ''}`;
        return `
          <div class="notif-item ${n.isRead ? '' : 'unread'} ${typeCls}" data-notif-id="${ETMS.escapeHtml(n._id)}" data-href="${targetHref}">
            <div class="flex-between gap-2">
              <strong class="notif-title">${ETMS.escapeHtml(n.title)}</strong>
              <span class="text-xs text-muted" style="white-space:nowrap;">${ETMS.formatDateTimeIST(n.createdAt)}</span>
            </div>
            <div class="text-sm" style="margin-top:4px;color:var(--text-secondary);">${ETMS.escapeHtml(n.message)}</div>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('.notif-item').forEach((el) => {
      el.addEventListener('click', async () => {
        const id = el.dataset.notifId;
        const href = el.dataset.href;
        if (el.classList.contains('unread')) {
          try {
            await ETMS.apiRequest(`/notifications/${id}/read`, { method: 'PATCH' });
            el.classList.remove('unread');
            refreshUnreadNotificationCount();
          } catch {
            // ignore
          }
        }
        if (href) {
          window.location.href = href;
        }
      });
    });
  } catch (err) {
    listEl.innerHTML = `<p class="text-danger">${ETMS.escapeHtml(err.message)}</p>`;
  }
}

function openNotificationsModal() {
  const modal = document.getElementById('notif-center-modal');
  if (!modal) return;
  modal.classList.add('open');
  const cached = (() => {
    try {
      return JSON.parse(localStorage.getItem('etms_cached_user') || 'null');
    } catch {
      return null;
    }
  })();
  loadNotificationsList(cached?.role === 'super_admin');
}

window.Auth = {
  getCurrentUser,
  requireRole,
  handleLogout,
  renderAppShell,
  toggleMobileDrawer,
  triggerPwaInstall,
  openNotificationsModal,
  refreshUnreadNotificationCount,
};
