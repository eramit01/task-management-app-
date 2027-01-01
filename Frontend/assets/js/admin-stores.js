(async () => {
  const user = await Auth.requireRole('super_admin');
  if (!user) return;
  Auth.renderAppShell({ user, activeKey: 'stores', pageTitle: 'Stores & Geofencing' });

  const todayIST = ETMS.getTodayDateString();
  document.getElementById('sr-month').value = todayIST.slice(0, 7);

  let storesList = [];
  let activeTab = 'stores';
  let map = null;
  let marker = null;
  let circle = null;

  // ==================== LEAFLET MAP PICKER ====================

  function initOrUpdateMap(lat, lng, radius) {
    const mapEl = document.getElementById('store-map-picker');
    if (typeof window.L === 'undefined') {
      mapEl.innerHTML = '<div class="empty-state">Map library could not load (check internet). You can still enter Latitude &amp; Longitude manually below.</div>';
      return;
    }
    const safeLat = Number.isFinite(Number(lat)) ? Number(lat) : 19.076;
    const safeLng = Number.isFinite(Number(lng)) ? Number(lng) : 72.8777;
    const safeRadius = Math.max(10, Number(radius) || 100);

    if (!map) {
      map = L.map('store-map-picker').setView([safeLat, safeLng], 16);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap',
        maxZoom: 19,
      }).addTo(map);

      marker = L.marker([safeLat, safeLng], { draggable: true }).addTo(map);
      circle = L.circle([safeLat, safeLng], {
        radius: safeRadius,
        color: '#15803d',
        fillColor: '#22c55e',
        fillOpacity: 0.2,
        weight: 2,
      }).addTo(map);

      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        syncCoordsFromMap(pos.lat, pos.lng);
      });

      map.on('click', (e) => {
        syncCoordsFromMap(e.latlng.lat, e.latlng.lng);
      });
    } else {
      map.setView([safeLat, safeLng], 16);
      marker.setLatLng([safeLat, safeLng]);
      circle.setLatLng([safeLat, safeLng]).setRadius(safeRadius);
    }

    setTimeout(() => map && map.invalidateSize(), 200);
  }

  function syncCoordsFromMap(lat, lng) {
    document.getElementById('sf-lat').value = Number(lat).toFixed(6);
    document.getElementById('sf-lng').value = Number(lng).toFixed(6);
    if (marker && circle) {
      marker.setLatLng([lat, lng]);
      circle.setLatLng([lat, lng]);
    }
  }

  document.getElementById('sf-radius').addEventListener('input', () => {
    const r = Math.max(10, Number(document.getElementById('sf-radius').value) || 100);
    if (circle) circle.setRadius(r);
  });

  ['sf-lat', 'sf-lng'].forEach((id) => {
    document.getElementById(id).addEventListener('change', () => {
      const lat = Number(document.getElementById('sf-lat').value);
      const lng = Number(document.getElementById('sf-lng').value);
      if (Number.isFinite(lat) && Number.isFinite(lng) && map && marker && circle) {
        marker.setLatLng([lat, lng]);
        circle.setLatLng([lat, lng]);
        map.setView([lat, lng], 16);
      }
    });
  });

  document.getElementById('sf-search-btn').addEventListener('click', async () => {
    const q = document.getElementById('sf-address').value.trim();
    if (!q) {
      ETMS.showToast('Enter an address or landmark to search.', 'error');
      return;
    }
    const btn = document.getElementById('sf-search-btn');
    btn.disabled = true;
    btn.textContent = '...';
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`);
      const results = await res.json();
      if (!results || results.length === 0) {
        ETMS.showToast('Address not found. Try a broader locality or drag the map pin.', 'error');
      } else {
        const hit = results[0];
        const lat = Number(hit.lat);
        const lng = Number(hit.lon);
        document.getElementById('sf-address').value = hit.display_name || q;
        syncCoordsFromMap(lat, lng);
        if (map) map.setView([lat, lng], 17);
        ETMS.showToast('Location found! Fine-tune by dragging the pin.', 'success');
      }
    } catch {
      ETMS.showToast('Address search failed. Check internet or drag the pin.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Search';
    }
  });

  document.getElementById('sf-my-loc-btn').addEventListener('click', () => {
    if (!navigator.geolocation) {
      ETMS.showToast('Geolocation not supported by this browser.', 'error');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        syncCoordsFromMap(pos.coords.latitude, pos.coords.longitude);
        if (map) map.setView([pos.coords.latitude, pos.coords.longitude], 17);
        ETMS.showToast(`Location set (accuracy ±${Math.round(pos.coords.accuracy)} m).`, 'success');
      },
      () => ETMS.showToast('Could not get your current location. Check location permission.', 'error'),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  });

  // ==================== TAB 1: STORES ====================

  async function loadStores() {
    try {
      const res = await ETMS.apiRequest('/admin/stores');
      storesList = res.stores || [];

      const storeOptHtml =
        '<option value="">All Stores</option>' +
        storesList.map((s) => `<option value="${ETMS.escapeHtml(s._id)}">${ETMS.escapeHtml(s.name)}</option>`).join('');
      document.getElementById('sr-store').innerHTML = storeOptHtml;
      document.getElementById('rej-store').innerHTML = storeOptHtml;

      const tbody = document.getElementById('stores-tbody');
      const mobile = document.getElementById('stores-mobile-cards');

      if (storesList.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" class="text-muted">No stores configured yet.</td></tr>';
        mobile.innerHTML = '<div class="empty-state">No stores yet. Tap "+ Add Store" to create one.</div>';
        return;
      }

      tbody.innerHTML = storesList
        .map(
          (s) => `
          <tr>
            <td><strong>${ETMS.escapeHtml(s.name)}</strong></td>
            <td class="text-sm text-muted">${ETMS.escapeHtml(s.address || '—')}</td>
            <td class="text-xs"><code>${s.latitude.toFixed(5)}, ${s.longitude.toFixed(5)}</code></td>
            <td><strong>${s.radiusMeters} m</strong></td>
            <td><span class="badge badge-blue">${s.assignedEmployeeCount || 0}</span></td>
            <td>${ETMS.statusBadge(s.status)}</td>
            <td>
              <div class="flex gap-1">
                <button type="button" class="btn btn-outline btn-sm" data-edit-store="${ETMS.escapeHtml(s._id)}">Edit</button>
                <button type="button" class="btn btn-outline btn-sm" data-toggle-store="${ETMS.escapeHtml(s._id)}" data-status="${s.status}">${s.status === 'active' ? 'Deactivate' : 'Activate'}</button>
              </div>
            </td>
          </tr>`
        )
        .join('');

      mobile.innerHTML = storesList
        .map(
          (s) => `
          <div class="mobile-card" style="padding:12px;">
            <div class="flex-between mb-1">
              <strong>${ETMS.escapeHtml(s.name)}</strong>
              ${ETMS.statusBadge(s.status)}
            </div>
            <div class="text-xs text-muted mb-2">${ETMS.escapeHtml(s.address || 'No address')} • Radius: <strong>${s.radiusMeters} m</strong> • ${s.assignedEmployeeCount || 0} staff</div>
            <div class="flex gap-2">
              <button type="button" class="btn btn-outline btn-sm" data-edit-store="${ETMS.escapeHtml(s._id)}">Edit</button>
              <button type="button" class="btn btn-outline btn-sm" data-toggle-store="${ETMS.escapeHtml(s._id)}" data-status="${s.status}">${s.status === 'active' ? 'Deactivate' : 'Activate'}</button>
            </div>
          </div>`
        )
        .join('');

      document.querySelectorAll('[data-edit-store]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const st = storesList.find((x) => x._id === btn.dataset.editStore);
          if (st) openStoreModal(st);
        });
      });

      document.querySelectorAll('[data-toggle-store]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const nextStatus = btn.dataset.status === 'active' ? 'inactive' : 'active';
          try {
            await ETMS.apiRequest(`/admin/stores/${btn.dataset.toggleStore}/status`, {
              method: 'PATCH',
              body: { status: nextStatus },
            });
            ETMS.showToast(`Store ${nextStatus === 'active' ? 'activated' : 'deactivated'}.`, 'success');
            loadStores();
          } catch (err) {
            ETMS.showToast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      ETMS.showToast(err.message, 'error');
    }
  }

  function openStoreModal(store = null) {
    document.getElementById('store-form').reset();
    document.getElementById('sf-id').value = store ? store._id : '';
    document.getElementById('store-modal-title').textContent = store ? `Edit Store: ${store.name}` : 'Add New Store';
    const lat = store ? store.latitude : 19.076;
    const lng = store ? store.longitude : 72.8777;
    const radius = store ? store.radiusMeters : 100;

    document.getElementById('sf-name').value = store ? store.name : '';
    document.getElementById('sf-address').value = store ? store.address || '' : '';
    document.getElementById('sf-radius').value = radius;
    document.getElementById('sf-lat').value = lat;
    document.getElementById('sf-lng').value = lng;

    document.getElementById('store-modal').classList.add('open');
    initOrUpdateMap(lat, lng, radius);
  }

  document.getElementById('btn-add-store').addEventListener('click', () => openStoreModal(null));

  document.getElementById('store-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('sf-id').value;
    const payload = {
      name: document.getElementById('sf-name').value.trim(),
      address: document.getElementById('sf-address').value.trim(),
      latitude: Number(document.getElementById('sf-lat').value),
      longitude: Number(document.getElementById('sf-lng').value),
      radiusMeters: Number(document.getElementById('sf-radius').value),
    };
    const btn = document.getElementById('sf-save-btn');
    btn.disabled = true;
    try {
      const res = id
        ? await ETMS.apiRequest(`/admin/stores/${id}`, { method: 'PATCH', body: payload })
        : await ETMS.apiRequest('/admin/stores', { method: 'POST', body: payload });
      ETMS.showToast(res.message || 'Store saved!', 'success');
      document.getElementById('store-modal').classList.remove('open');
      loadStores();
    } catch (err) {
      ETMS.showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // ==================== TAB 2: MANUAL APPROVALS ====================

  async function loadManualApprovals() {
    const status = document.getElementById('ap-status-filter').value;
    const qs = new URLSearchParams();
    if (status) qs.set('status', status);
    const listEl = document.getElementById('approvals-list');
    listEl.innerHTML = '<p class="text-muted">Loading...</p>';

    try {
      const res = await ETMS.apiRequest(`/admin/attendance/manual-requests?${qs.toString()}`);
      const badge = document.getElementById('approvals-pending-badge');
      if (res.pendingCount > 0) {
        badge.textContent = res.pendingCount;
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }

      const items = res.requests || [];
      if (items.length === 0) {
        listEl.innerHTML = '<div class="empty-state">No manual punch-in requests found.</div>';
        return;
      }

      listEl.innerHTML = items
        .map(
          (r) => `
          <div class="task-card ${r.status === 'pending' ? 'is-urgent' : ''}" style="cursor:default;">
            <div class="task-card-top">
              <div>
                <div class="task-card-title">${ETMS.escapeHtml(r.employeeName)} (${ETMS.escapeHtml(r.employeeNumber)})</div>
                <div class="text-xs text-muted">🏪 ${ETMS.escapeHtml(r.storeName)} • 📅 ${ETMS.formatDateReadable(r.date)} • ${ETMS.formatDateTimeIST(r.createdAt)}</div>
              </div>
              ${ETMS.statusBadge(r.status)}
            </div>
            <p class="text-sm" style="margin:8px 0 6px;"><strong>Reason:</strong> ${ETMS.escapeHtml(r.reason)}</p>
            <div class="text-xs text-muted mb-2">
              ${r.distanceMeters != null ? `Distance: ${r.distanceMeters} m • ` : ''}
              ${r.accuracy != null ? `GPS Accuracy: ±${r.accuracy} m` : 'GPS unavailable'}
            </div>
            <div class="flex-between flex-wrap gap-2">
              <a href="${ETMS.API_BASE}/attendance/manual-requests/${encodeURIComponent(r._id)}/photo" target="_blank" rel="noopener" class="file-chip">📷 View Photo Proof</a>
              ${
                r.status === 'pending'
                  ? `<div class="flex gap-2">
                      <button type="button" class="btn btn-primary btn-sm" data-review-req="${ETMS.escapeHtml(r._id)}" data-decision="approved">Approve</button>
                      <button type="button" class="btn btn-outline btn-sm" style="color:var(--danger);border-color:var(--danger-border);" data-review-req="${ETMS.escapeHtml(r._id)}" data-decision="rejected">Reject</button>
                    </div>`
                  : `<span class="text-xs text-muted">Reviewed by ${ETMS.escapeHtml(r.reviewedByName || 'Admin')}${r.reviewNote ? `: ${ETMS.escapeHtml(r.reviewNote)}` : ''}</span>`
              }
            </div>
          </div>`
        )
        .join('');

      listEl.querySelectorAll('[data-review-req]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const decision = btn.dataset.decision;
          const note = prompt(`Optional note for ${decision}:`) || '';
          try {
            const r = await ETMS.apiRequest(`/admin/attendance/manual-requests/${btn.dataset.reviewReq}`, {
              method: 'PATCH',
              body: { decision, reviewNote: note },
            });
            ETMS.showToast(r.message, 'success');
            loadManualApprovals();
          } catch (err) {
            ETMS.showToast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      listEl.innerHTML = `<p class="text-danger">${ETMS.escapeHtml(err.message)}</p>`;
    }
  }

  // ==================== TAB 3: ATTENDANCE BY STORE ====================

  async function loadStoreReport() {
    const qs = new URLSearchParams();
    const date = document.getElementById('sr-date').value;
    const month = document.getElementById('sr-month').value;
    const storeId = document.getElementById('sr-store').value;
    if (date) qs.set('date', date);
    else if (month) qs.set('month', month);
    if (storeId) qs.set('storeId', storeId);

    const tbody = document.getElementById('sr-summary-tbody');
    tbody.innerHTML = '<tr><td colspan="6" class="text-muted">Loading...</td></tr>';
    try {
      const res = await ETMS.apiRequest(`/admin/reports/by-store?${qs.toString()}`);
      const rows = res.summary || [];
      if (rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="text-muted">No attendance records found.</td></tr>';
        return;
      }
      tbody.innerHTML = rows
        .map(
          (r) => `
          <tr>
            <td><strong>${ETMS.escapeHtml(r.storeName)}</strong></td>
            <td>${r.radiusMeters ? `${r.radiusMeters} m` : '—'}</td>
            <td><strong>${r.totalPunches}</strong></td>
            <td><span class="badge ${r.lateCount > 0 ? 'badge-gold' : 'badge-gray'}">${r.lateCount}</span></td>
            <td><span class="badge ${r.manualApprovedCount > 0 ? 'badge-blue' : 'badge-gray'}">${r.manualApprovedCount}</span></td>
            <td>${r.avgDistanceMeters != null ? `${r.avgDistanceMeters} m` : '—'}</td>
          </tr>`
        )
        .join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="6" class="text-danger">${ETMS.escapeHtml(err.message)}</td></tr>`;
    }
  }

  // ==================== TAB 4: REJECTED ATTEMPTS ====================

  async function loadRejectedAttempts() {
    const qs = new URLSearchParams();
    const date = document.getElementById('rej-date').value;
    const storeId = document.getElementById('rej-store').value;
    const reasonCode = document.getElementById('rej-reason').value;
    if (date) qs.set('date', date);
    if (storeId) qs.set('storeId', storeId);
    if (reasonCode) qs.set('reasonCode', reasonCode);

    const tbody = document.getElementById('rej-tbody');
    const mobile = document.getElementById('rej-mobile-cards');
    tbody.innerHTML = '<tr><td colspan="7" class="text-muted">Loading...</td></tr>';

    try {
      const res = await ETMS.apiRequest(`/admin/reports/rejected-attempts?${qs.toString()}`);
      const items = res.attempts || [];
      if (items.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" class="text-muted">No rejected punch attempts found.</td></tr>';
        mobile.innerHTML = '<div class="empty-state">No rejected punch attempts found.</div>';
        return;
      }

      tbody.innerHTML = items
        .map(
          (a) => `
          <tr>
            <td class="text-xs">${ETMS.formatDateTimeIST(a.createdAt)}</td>
            <td><strong>${ETMS.escapeHtml(a.employeeName || a.employeeNumber)}</strong><div class="text-xs text-muted">${ETMS.escapeHtml(a.employeeNumber)}</div></td>
            <td>${ETMS.escapeHtml(a.nearestStoreName || '—')}</td>
            <td><span class="badge ${a.reasonCode === 'POOR_GPS_ACCURACY' ? 'badge-gold' : 'badge-red'}">${ETMS.escapeHtml(a.reasonCode)}</span></td>
            <td>${a.distanceMeters != null ? `${a.distanceMeters} m / ${a.allowedRadiusMeters || '—'} m` : '—'}</td>
            <td>${a.accuracy != null ? `±${a.accuracy} m` : '—'}</td>
            <td class="text-xs">${ETMS.escapeHtml(a.message)}</td>
          </tr>`
        )
        .join('');

      mobile.innerHTML = items
        .map(
          (a) => `
          <div class="mobile-card" style="padding:12px;">
            <div class="flex-between mb-1">
              <strong>${ETMS.escapeHtml(a.employeeName || a.employeeNumber)}</strong>
              <span class="badge ${a.reasonCode === 'POOR_GPS_ACCURACY' ? 'badge-gold' : 'badge-red'}">${ETMS.escapeHtml(a.reasonCode)}</span>
            </div>
            <div class="text-xs text-muted mb-1">${ETMS.formatDateTimeIST(a.createdAt)} • ${ETMS.escapeHtml(a.nearestStoreName || 'No store')}</div>
            <div class="text-sm">${ETMS.escapeHtml(a.message)}</div>
          </div>`
        )
        .join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-danger">${ETMS.escapeHtml(err.message)}</td></tr>`;
    }
  }

  // ==================== TABS & EVENTS ====================

  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll('#stores-tabs .tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    ['stores', 'approvals', 'by-store', 'rejected'].forEach((t) => {
      document.getElementById(`stores-panel-${t}`).classList.toggle('hidden', t !== tab);
    });
    if (tab === 'stores') loadStores();
    else if (tab === 'approvals') loadManualApprovals();
    else if (tab === 'by-store') loadStoreReport();
    else if (tab === 'rejected') loadRejectedAttempts();
  }

  document.querySelectorAll('#stores-tabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('ap-status-filter').addEventListener('change', loadManualApprovals);
  ['sr-month', 'sr-date', 'sr-store'].forEach((id) => document.getElementById(id).addEventListener('change', loadStoreReport));
  ['rej-date', 'rej-store', 'rej-reason'].forEach((id) => document.getElementById(id).addEventListener('change', loadRejectedAttempts));

  await loadStores();
  loadManualApprovals();
})();
