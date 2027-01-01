(() => {
  const QUEUE_KEY = 'etms_offline_location_pings_v1';
  let trackingTimer = null;
  let isTrackingRunning = false;
  let currentIntervalMin = 5;
  let lastPingAt = null;
  let lastStatusText = '';

  function readQueue() {
    try {
      const raw = localStorage.getItem(QUEUE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function writeQueue(arr) {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(arr.slice(-200)));
    } catch {
      // ignore quota errors
    }
  }

  // ==================== VISIBLE "TRACKING ON" BANNER ====================

  function renderTrackingBanner(visible) {
    let banner = document.getElementById('tracking-active-banner');
    const host = document.querySelector('.page-content');
    if (!host) return;

    if (!visible) {
      if (banner) banner.remove();
      return;
    }

    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'tracking-active-banner';
      banner.className = 'summary-banner';
      banner.style.padding = '9px 12px';
      banner.style.marginBottom = '12px';
      host.prepend(banner);
    }

    const qCount = readQueue().length;
    const lastStr = lastPingAt ? ETMS.formatTime(lastPingAt) : 'Starting...';
    banner.innerHTML = `
      <div class="flex gap-2" style="align-items:center;">
        <span style="width:10px;height:10px;border-radius:50%;background:#16a34a;display:inline-block;box-shadow:0 0 0 3px rgba(22,163,74,0.22);"></span>
        <div>
          <strong style="font-size:13px;color:var(--primary-dark);">Location Tracking On</strong>
          <div class="text-xs text-muted">Active only until Punch Out • Every ${currentIntervalMin}m • Last update: ${ETMS.escapeHtml(lastStr)}${lastStatusText ? ` (${ETMS.escapeHtml(lastStatusText)})` : ''}</div>
        </div>
      </div>
      ${qCount > 0 ? `<span class="badge badge-gold">${qCount} offline point(s) queued</span>` : `<span class="badge badge-green">Synced</span>`}
    `;
  }

  async function flushOfflineQueue() {
    const queue = readQueue();
    if (queue.length === 0 || !navigator.onLine) return;
    try {
      const res = await ETMS.apiRequest('/tracking/pings', {
        method: 'POST',
        body: { pings: queue },
        retries: 0,
      });
      writeQueue([]);
      if (res.latest) {
        lastPingAt = res.latest.capturedAt;
        lastStatusText = res.latest.isInsideRadius
          ? `Inside ${res.latest.nearestStoreName || 'store'}`
          : `${res.latest.distanceMeters ?? '?'}m from ${res.latest.nearestStoreName || 'store'}`;
      }
      if (isTrackingRunning) renderTrackingBanner(true);
    } catch {
      // Keep queue for next retry when online
    }
  }

  async function captureSinglePing() {
    if (!isTrackingRunning) return;
    if (!navigator.geolocation) return;

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const ping = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0),
          capturedAt: new Date().toISOString(),
          source: 'web_pwa',
          isOfflineSync: !navigator.onLine,
        };

        if (!navigator.onLine) {
          const q = readQueue();
          q.push({ ...ping, isOfflineSync: true });
          writeQueue(q);
          lastPingAt = ping.capturedAt;
          lastStatusText = 'Saved offline';
          renderTrackingBanner(true);
          return;
        }

        // Flush any queued offline points together with current ping
        const queued = readQueue();
        const payload = queued.length > 0 ? { pings: [...queued, ping] } : ping;
        try {
          const res = await ETMS.apiRequest('/tracking/pings', {
            method: 'POST',
            body: payload,
            retries: 0,
          });
          if (queued.length > 0) writeQueue([]);
          lastPingAt = ping.capturedAt;
          if (res.latest) {
            lastStatusText = res.latest.isInsideRadius
              ? `Inside ${res.latest.nearestStoreName || 'store'}`
              : `${res.latest.distanceMeters ?? '?'}m outside ${res.latest.nearestStoreName || 'store'}`;
          }
          renderTrackingBanner(true);
        } catch {
          const q = readQueue();
          q.push({ ...ping, isOfflineSync: true });
          writeQueue(q);
          renderTrackingBanner(true);
        }
      },
      (err) => {
        if (err && err.code === 1) {
          // Permission turned off while clocked in -> notify server
          lastStatusText = 'Location permission off';
          renderTrackingBanner(true);
          ETMS.apiRequest('/tracking/status', {
            method: 'POST',
            body: { reason: 'Location permission turned off in browser' },
            retries: 0,
          }).catch(() => {});
        }
      },
      // Low-battery single-shot read (allows cached fix up to 30s, avoids continuous GPS drain)
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 30000 }
    );
  }

  function startTrackingLoop(intervalMinutes = 5) {
    currentIntervalMin = Math.max(1, Number(intervalMinutes) || 5);
    if (isTrackingRunning) {
      renderTrackingBanner(true);
      return;
    }
    isTrackingRunning = true;
    renderTrackingBanner(true);
    captureSinglePing();
    trackingTimer = setInterval(captureSinglePing, currentIntervalMin * 60 * 1000);
  }

  function stopTrackingLoop() {
    isTrackingRunning = false;
    if (trackingTimer) {
      clearInterval(trackingTimer);
      trackingTimer = null;
    }
    renderTrackingBanner(false);
    flushOfflineQueue();
  }

  window.addEventListener('online', () => {
    flushOfflineQueue();
  });

  // ==================== CONSENT MODAL ====================

  function openConsentModal({ intervalMinutes = 5, retentionDays = 30, onConsented }) {
    let modal = document.getElementById('tracking-consent-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'tracking-consent-modal';
      modal.className = 'modal-backdrop';
      document.body.appendChild(modal);
    }

    modal.innerHTML = `
      <div class="modal">
        <div class="modal-header">
          <h3 class="card-title">Location Tracking Consent</h3>
          <button type="button" class="modal-close" onclick="document.getElementById('tracking-consent-modal').classList.remove('open')">×</button>
        </div>
        <p class="text-sm" style="color:var(--text-secondary);">To verify store presence during your shift, TaskPulse records your location with these privacy guarantees:</p>
        <ul class="text-sm" style="padding-left:18px;margin-bottom:14px;color:var(--text-secondary);">
          <li>Tracks <strong>only between Punch In and Punch Out</strong>.</li>
          <li>Stops automatically the moment you Punch Out.</li>
          <li>Records one battery-friendly check every <strong>${intervalMinutes} minutes</strong> while the app is open.</li>
          <li>A visible <strong>"Location Tracking On"</strong> indicator is always shown while active.</li>
          <li>Only authorised Super Admins can view location, every view is logged, and history is auto-deleted after <strong>${retentionDays} days</strong>.</li>
        </ul>
        <div class="flex gap-2" style="justify-content:flex-end;">
          <button type="button" class="btn btn-outline" id="consent-decline-btn">Not Now</button>
          <button type="button" class="btn btn-primary" id="consent-accept-btn">I Agree &amp; Enable</button>
        </div>
      </div>
    `;
    modal.classList.add('open');

    document.getElementById('consent-decline-btn').onclick = () => {
      modal.classList.remove('open');
    };

    document.getElementById('consent-accept-btn').onclick = async () => {
      const btn = document.getElementById('consent-accept-btn');
      btn.disabled = true;
      try {
        await ETMS.apiRequest('/tracking/consent', { method: 'POST', body: { granted: true, version: '1.0' } });
        modal.classList.remove('open');
        ETMS.showToast('Location tracking enabled for your shift.', 'success');
        if (onConsented) onConsented();
      } catch (err) {
        ETMS.showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };
  }

  function syncTrackingState({ attendance, locationConsent, trackingConfig }) {
    const isWorking = attendance && attendance.status === 'working' && attendance.punchIn?.timestamp && !attendance.punchOut?.timestamp;
    const enabled = trackingConfig?.enabled !== false;
    const intervalMinutes = Number(trackingConfig?.intervalMinutes) || 5;
    const retentionDays = Number(trackingConfig?.retentionDays) || 30;

    if (!isWorking || !enabled) {
      stopTrackingLoop();
      return;
    }

    if (locationConsent?.granted) {
      startTrackingLoop(intervalMinutes);
    } else if (!sessionStorage.getItem('etms_consent_prompted_today')) {
      sessionStorage.setItem('etms_consent_prompted_today', '1');
      openConsentModal({
        intervalMinutes,
        retentionDays,
        onConsented: () => startTrackingLoop(intervalMinutes),
      });
    }
  }

  // ==================== PERMISSION GUIDE & MANUAL APPROVAL MODALS ====================

  function openPermissionHelpModal({ assignedStores = [], onRetry, onManualSubmitted }) {
    let modal = document.getElementById('gps-permission-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'gps-permission-modal';
      modal.className = 'modal-backdrop';
      document.body.appendChild(modal);
    }

    modal.innerHTML = `
      <div class="modal">
        <div class="modal-header">
          <h3 class="card-title">Turn On Location Permission</h3>
          <button type="button" class="modal-close" onclick="document.getElementById('gps-permission-modal').classList.remove('open')">×</button>
        </div>
        <p class="text-sm text-muted">Location access is currently blocked or turned off. Follow these steps to enable it:</p>
        <div class="card" style="padding:12px;background:var(--surface-subtle);margin-bottom:10px;">
          <strong class="text-sm">Android (Chrome)</strong>
          <div class="text-xs text-muted">1. Turn on phone GPS / Location in Quick Settings.<br/>2. Tap the lock/tune icon next to the website address → Permissions → Location → <strong>Allow</strong>.<br/>3. Refresh or tap Retry.</div>
        </div>
        <div class="card" style="padding:12px;background:var(--surface-subtle);margin-bottom:12px;">
          <strong class="text-sm">iPhone (Safari)</strong>
          <div class="text-xs text-muted">1. Open iPhone <strong>Settings → Privacy &amp; Security → Location Services</strong> (turn ON).<br/>2. Scroll to <strong>Safari Websites</strong> → choose <strong>While Using the App</strong>.<br/>3. Return here and tap Retry.</div>
        </div>
        <div class="flex gap-2 flex-wrap" style="justify-content:flex-end;">
          <button type="button" class="btn btn-outline btn-sm" id="perm-manual-btn">Request Manual Approval</button>
          <button type="button" class="btn btn-primary btn-sm" id="perm-retry-btn">Retry GPS</button>
        </div>
      </div>
    `;
    modal.classList.add('open');

    document.getElementById('perm-retry-btn').onclick = () => {
      modal.classList.remove('open');
      if (onRetry) onRetry();
    };
    document.getElementById('perm-manual-btn').onclick = () => {
      modal.classList.remove('open');
      openManualRequestModal({ assignedStores, lastCoords: {}, onSubmitted: onManualSubmitted });
    };
  }

  function openManualRequestModal({ assignedStores = [], lastCoords = {}, defaultReason = '', onSubmitted }) {
    let modal = document.getElementById('manual-punch-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'manual-punch-modal';
      modal.className = 'modal-backdrop';
      document.body.appendChild(modal);
    }

    const storeOptions =
      assignedStores.length > 0
        ? assignedStores.map((s) => `<option value="${ETMS.escapeHtml(s._id)}">${ETMS.escapeHtml(s.name)}</option>`).join('')
        : '<option value="">Default Assigned Store</option>';

    modal.innerHTML = `
      <div class="modal">
        <div class="modal-header">
          <h3 class="card-title">Request Manual Punch-In Approval</h3>
          <button type="button" class="modal-close" onclick="document.getElementById('manual-punch-modal').classList.remove('open')">×</button>
        </div>
        <p class="text-xs text-muted mb-3">If GPS is unavailable or inaccurate indoors, submit a reason and storefront/workplace photo for Admin approval.</p>
        <form id="manual-punch-form">
          <div class="form-group">
            <label class="form-label" for="mp-store">Store *</label>
            <select id="mp-store" class="form-control" required>${storeOptions}</select>
          </div>
          <div class="form-group">
            <label class="form-label" for="mp-reason">Reason *</label>
            <textarea id="mp-reason" class="form-control" rows="2" required placeholder="e.g., Indoor mall GPS signal weak / location drifting">${ETMS.escapeHtml(defaultReason)}</textarea>
          </div>
          <div class="form-group">
            <label class="form-label" for="mp-photo">Photo Proof (Selfie / Storefront) *</label>
            <input type="file" id="mp-photo" class="form-control" accept="image/*" capture="environment" required />
          </div>
          <div class="flex gap-2" style="justify-content:flex-end;">
            <button type="button" class="btn btn-outline" onclick="document.getElementById('manual-punch-modal').classList.remove('open')">Cancel</button>
            <button type="submit" class="btn btn-primary" id="mp-submit-btn">Submit Request</button>
          </div>
        </form>
      </div>
    `;
    modal.classList.add('open');

    document.getElementById('manual-punch-form').onsubmit = async (e) => {
      e.preventDefault();
      const photoInput = document.getElementById('mp-photo');
      if (!photoInput.files || !photoInput.files[0]) {
        ETMS.showToast('Please attach a photo.', 'error');
        return;
      }
      const btn = document.getElementById('mp-submit-btn');
      btn.disabled = true;
      btn.textContent = 'Submitting...';
      try {
        const fd = new FormData();
        fd.append('storeId', document.getElementById('mp-store').value);
        fd.append('reason', document.getElementById('mp-reason').value.trim());
        fd.append('photo', photoInput.files[0]);
        if (lastCoords?.latitude != null) fd.append('latitude', String(lastCoords.latitude));
        if (lastCoords?.longitude != null) fd.append('longitude', String(lastCoords.longitude));
        if (lastCoords?.accuracy != null) fd.append('accuracy', String(lastCoords.accuracy));

        const res = await ETMS.apiRequest('/attendance/manual-request', { method: 'POST', body: fd });
        ETMS.showToast(res.message || 'Manual approval requested!', 'success');
        modal.classList.remove('open');
        if (onSubmitted) onSubmitted(res.request);
      } catch (err) {
        ETMS.showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Submit Request';
      }
    };
  }

  function handlePunchInFailure(err, { assignedStores = [], lastCoords = {}, onRetry, onManualSubmitted }) {
    if (err && err.isPermissionDenied) {
      openPermissionHelpModal({ assignedStores, onRetry, onManualSubmitted });
      return;
    }
    const code = err?.data?.code;
    if (code === 'POOR_GPS_ACCURACY' || code === 'OUTSIDE_RADIUS' || err?.data?.allowManualRequest) {
      let modal = document.getElementById('punch-feedback-modal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'punch-feedback-modal';
        modal.className = 'modal-backdrop';
        document.body.appendChild(modal);
      }
      const isPoor = code === 'POOR_GPS_ACCURACY';
      modal.innerHTML = `
        <div class="modal">
          <div class="modal-header">
            <h3 class="card-title">${isPoor ? 'Weak GPS Signal — Please Retry' : 'Outside Store Punch-In Radius'}</h3>
            <button type="button" class="modal-close" onclick="document.getElementById('punch-feedback-modal').classList.remove('open')">×</button>
          </div>
          <div class="task-delay-alert mb-3" style="${isPoor ? 'background:var(--secondary-bg);border-color:var(--secondary-border);color:var(--secondary);' : ''}">
            ${ETMS.escapeHtml(err.message)}
          </div>
          <p class="text-xs text-muted mb-3">
            ${isPoor ? 'Step near a window or outdoors for a few seconds and tap Retry GPS. If GPS still fails, you can request manual admin approval with a photo.' : 'Move closer to your assigned store and tap Retry GPS, or request manual admin approval with a reason and photo.'}
          </p>
          <div class="flex gap-2 flex-wrap" style="justify-content:flex-end;">
            <button type="button" class="btn btn-outline btn-sm" id="pfm-manual-btn">Request Manual Approval</button>
            <button type="button" class="btn btn-primary btn-sm" id="pfm-retry-btn">Retry GPS</button>
          </div>
        </div>
      `;
      modal.classList.add('open');
      document.getElementById('pfm-retry-btn').onclick = () => {
        modal.classList.remove('open');
        if (onRetry) onRetry();
      };
      document.getElementById('pfm-manual-btn').onclick = () => {
        modal.classList.remove('open');
        openManualRequestModal({ assignedStores, lastCoords, onSubmitted: onManualSubmitted });
      };
      return;
    }
    ETMS.showToast(err?.message || 'Punch In failed.', 'error');
  }

  function getBrowserPositionStrict(required) {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        if (required) {
          const e = new Error('Geolocation is not supported by your browser.');
          e.isPermissionDenied = true;
          return reject(e);
        }
        return resolve({});
      }
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          resolve({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
          }),
        (geoErr) => {
          if (required) {
            const e = new Error(
              geoErr && geoErr.code === 1
                ? 'Location permission is turned off.'
                : 'Unable to determine your GPS location. Please retry.'
            );
            e.isPermissionDenied = Boolean(geoErr && geoErr.code === 1);
            return reject(e);
          }
          resolve({});
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    });
  }

  window.EmployeeLocation = {
    getBrowserPositionStrict,
    handlePunchInFailure,
    openManualRequestModal,
    openPermissionHelpModal,
    syncTrackingState,
    stopTrackingLoop,
  };
})();
