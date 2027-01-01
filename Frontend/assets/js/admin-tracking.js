(async () => {
  const user = await Auth.requireRole('super_admin');
  if (!user) return;
  Auth.renderAppShell({ user, activeKey: 'tracking', pageTitle: 'Live Location Tracking' });

  const todayIST = ETMS.getTodayDateString();
  document.getElementById('route-date-input').value = todayIST;

  let activeTab = 'live';
  let liveMap = null;
  let liveLayer = null;
  let routeMap = null;
  let routeLayer = null;

  function makeDotIcon(color) {
    return L.divIcon({
      className: 'custom-map-dot',
      html: `<div style="width:16px;height:16px;border-radius:50%;background:${color};border:3px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,0.4);"></div>`,
      iconSize: [16, 16],
      iconAnchor: [8, 8],
    });
  }

  async function loadEmployeesDropdown() {
    try {
      const res = await ETMS.apiRequest('/admin/employees');
      const emps = res.employees || [];
      document.getElementById('route-emp-select').innerHTML =
        emps.length > 0
          ? emps.map((e) => `<option value="${ETMS.escapeHtml(e._id)}">${ETMS.escapeHtml(e.name)} (${ETMS.escapeHtml(e.employeeNumber)})</option>`).join('')
          : '<option value="">No employees</option>';
    } catch {
      // ignore
    }
  }

  // ==================== TAB 1: LIVE MAP ====================

  async function loadLiveMap() {
    const listEl = document.getElementById('live-emp-list');
    listEl.innerHTML = '<p class="text-muted">Loading live locations...</p>';
    try {
      const data = await ETMS.apiRequest('/admin/tracking/live');
      const emps = data.employees || [];
      const stores = data.stores || [];
      document.getElementById('live-emp-count').textContent = emps.length;

      if (typeof window.L !== 'undefined') {
        if (!liveMap) {
          liveMap = L.map('live-tracking-map').setView([19.076, 72.8777], 12);
          L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; OpenStreetMap',
            maxZoom: 19,
          }).addTo(liveMap);
          liveLayer = L.layerGroup().addTo(liveMap);
        }
        liveLayer.clearLayers();

        const bounds = [];
        for (const st of stores) {
          L.circle([st.latitude, st.longitude], {
            radius: st.radiusMeters,
            color: '#15803d',
            fillColor: '#22c55e',
            fillOpacity: 0.14,
            weight: 1.5,
          })
            .bindPopup(`<strong>${ETMS.escapeHtml(st.name)}</strong><br/>Radius: ${st.radiusMeters} m`)
            .addTo(liveLayer);
          bounds.push([st.latitude, st.longitude]);
        }

        for (const e of emps) {
          const loc = e.lastLocation;
          if (!loc || loc.latitude == null || loc.longitude == null) continue;
          const color = e.isStale ? '#64748b' : loc.isInsideRadius ? '#16a34a' : '#dc2626';
          L.marker([loc.latitude, loc.longitude], { icon: makeDotIcon(color) })
            .bindPopup(
              `<strong>${ETMS.escapeHtml(e.name)}</strong> (${ETMS.escapeHtml(e.employeeNumber)})<br/>` +
                `${loc.isInsideRadius ? '✅ Inside' : '⚠ Outside'} ${ETMS.escapeHtml(loc.nearestStoreName || 'store')}` +
                `${loc.distanceMeters != null ? ` (${loc.distanceMeters} m)` : ''}<br/>` +
                `Updated: ${ETMS.formatDateTimeIST(loc.capturedAt)}`
            )
            .addTo(liveLayer);
          bounds.push([loc.latitude, loc.longitude]);
        }

        if (bounds.length > 0) {
          liveMap.fitBounds(bounds, { padding: [30, 30], maxZoom: 16 });
        }
        setTimeout(() => liveMap.invalidateSize(), 150);
      }

      if (emps.length === 0) {
        listEl.innerHTML = '<div class="empty-state">No employees are currently punched in.</div>';
        return;
      }

      listEl.innerHTML = emps
        .map((e) => {
          const loc = e.lastLocation;
          const statusHtml = !loc
            ? '<span class="badge badge-gray">No GPS ping yet</span>'
            : e.isStale
            ? `<span class="badge badge-gold">Offline ${e.minutesSinceUpdate}m</span>`
            : loc.isInsideRadius
            ? '<span class="badge badge-green">Inside Radius</span>'
            : '<span class="badge badge-red">Outside Radius</span>';
          return `
            <div class="task-card ${loc && !loc.isInsideRadius ? 'is-overdue' : ''}" style="cursor:default;">
              <div class="task-card-top">
                <div>
                  <div class="task-card-title">${ETMS.escapeHtml(e.name)} (${ETMS.escapeHtml(e.employeeNumber)})</div>
                  <div class="text-xs text-muted">
                    Punched in: ${ETMS.formatTime(e.punchInTime)}${e.punchInStoreName ? ` at ${ETMS.escapeHtml(e.punchInStoreName)}` : ''}
                  </div>
                </div>
                ${statusHtml}
              </div>
              <div class="task-card-meta">
                <span>📍 ${loc ? `${ETMS.escapeHtml(loc.nearestStoreName || 'Nearest store')}${loc.distanceMeters != null ? ` (${loc.distanceMeters} m)` : ''}` : 'No location recorded'}</span>
                <span>🕒 Last updated: ${loc ? ETMS.formatDateTimeIST(loc.capturedAt) : '—'}</span>
                ${!e.consentGranted ? '<span class="badge badge-gold">Consent pending</span>' : ''}
              </div>
            </div>
          `;
        })
        .join('');
    } catch (err) {
      listEl.innerHTML = `<p class="text-danger">${ETMS.escapeHtml(err.message)}</p>`;
    }
  }

  // ==================== TAB 2: ROUTE HISTORY ====================

  async function loadRouteHistory() {
    const empId = document.getElementById('route-emp-select').value;
    const date = document.getElementById('route-date-input').value || todayIST;
    if (!empId) {
      ETMS.showToast('Please select an employee.', 'error');
      return;
    }

    const tbody = document.getElementById('route-points-tbody');
    tbody.innerHTML = '<tr><td colspan="5" class="text-muted">Loading route...</td></tr>';

    try {
      const data = await ETMS.apiRequest(`/admin/tracking/route?employeeId=${encodeURIComponent(empId)}&date=${encodeURIComponent(date)}`);
      const pings = data.pings || [];
      const stores = data.assignedStores || [];
      document.getElementById('route-points-count').textContent = pings.length;

      if (typeof window.L !== 'undefined') {
        if (!routeMap) {
          routeMap = L.map('route-history-map').setView([19.076, 72.8777], 13);
          L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; OpenStreetMap',
            maxZoom: 19,
          }).addTo(routeMap);
          routeLayer = L.layerGroup().addTo(routeMap);
        }
        routeLayer.clearLayers();

        const bounds = [];
        for (const st of stores) {
          L.circle([st.latitude, st.longitude], {
            radius: st.radiusMeters,
            color: '#15803d',
            fillColor: '#22c55e',
            fillOpacity: 0.14,
            weight: 1.5,
          })
            .bindPopup(`<strong>${ETMS.escapeHtml(st.name)}</strong> (${st.radiusMeters} m)`)
            .addTo(routeLayer);
          bounds.push([st.latitude, st.longitude]);
        }

        const latLngs = pings.map((p) => [p.latitude, p.longitude]);
        if (latLngs.length >= 2) {
          L.polyline(latLngs, { color: '#0369a1', weight: 3.5, opacity: 0.85 }).addTo(routeLayer);
        }
        pings.forEach((p, idx) => {
          const color = p.isInsideRadius ? '#16a34a' : '#dc2626';
          L.marker([p.latitude, p.longitude], { icon: makeDotIcon(color) })
            .bindPopup(
              `<strong>#${idx + 1} • ${ETMS.formatDateTimeIST(p.capturedAt)}</strong><br/>` +
                `${p.isInsideRadius ? 'Inside' : 'Outside'} ${ETMS.escapeHtml(p.nearestStoreName || 'store')} (${p.distanceMeters ?? '—'} m)`
            )
            .addTo(routeLayer);
          bounds.push([p.latitude, p.longitude]);
        });

        if (bounds.length > 0) {
          routeMap.fitBounds(bounds, { padding: [30, 30], maxZoom: 16 });
        }
        setTimeout(() => routeMap.invalidateSize(), 150);
      }

      if (pings.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="text-muted">No location points recorded for this date.</td></tr>';
        return;
      }

      tbody.innerHTML = pings
        .map(
          (p) => `
          <tr>
            <td class="text-xs">${ETMS.formatDateTimeIST(p.capturedAt)}</td>
            <td>${ETMS.escapeHtml(p.nearestStoreName || '—')} ${p.distanceMeters != null ? `(${p.distanceMeters} m)` : ''}</td>
            <td>${p.isInsideRadius ? '<span class="badge badge-green">Inside</span>' : '<span class="badge badge-red">Outside</span>'}</td>
            <td>${p.accuracy != null ? `±${p.accuracy} m` : '—'}</td>
            <td>${p.isOfflineSync ? '<span class="badge badge-gold">Offline sync</span>' : '<span class="badge badge-gray">Live</span>'}</td>
          </tr>`
        )
        .join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="5" class="text-danger">${ETMS.escapeHtml(err.message)}</td></tr>`;
    }
  }

  // ==================== TAB 3: ACCESS AUDIT LOG ====================

  async function loadAccessLogs() {
    const tbody = document.getElementById('access-logs-tbody');
    tbody.innerHTML = '<tr><td colspan="5" class="text-muted">Loading...</td></tr>';
    try {
      const res = await ETMS.apiRequest('/admin/tracking/access-logs');
      const logs = res.logs || [];
      if (logs.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="text-muted">No location views recorded yet.</td></tr>';
        return;
      }
      tbody.innerHTML = logs
        .map(
          (l) => `
          <tr>
            <td class="text-xs">${ETMS.formatDateTimeIST(l.viewedAt)}</td>
            <td><strong>${ETMS.escapeHtml(l.adminName)}</strong><div class="text-xs text-muted">${ETMS.escapeHtml(l.adminEmail || '')}</div></td>
            <td><span class="badge badge-blue">${ETMS.escapeHtml(l.action)}</span></td>
            <td class="text-xs">${ETMS.escapeHtml(l.targetEmployeeName || 'All active staff')}${l.targetDate ? ` • ${ETMS.escapeHtml(l.targetDate)}` : ''}</td>
            <td class="text-xs"><code>${ETMS.escapeHtml(l.ipAddress || '—')}</code></td>
          </tr>`
        )
        .join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="5" class="text-danger">${ETMS.escapeHtml(err.message)}</td></tr>`;
    }
  }

  // ==================== TABS & EVENTS ====================

  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll('#tracking-tabs .tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    ['live', 'route', 'audit'].forEach((t) => {
      document.getElementById(`track-panel-${t}`).classList.toggle('hidden', t !== tab);
    });
    if (tab === 'live') loadLiveMap();
    else if (tab === 'route') setTimeout(() => routeMap && routeMap.invalidateSize(), 150);
    else if (tab === 'audit') loadAccessLogs();
  }

  document.querySelectorAll('#tracking-tabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('btn-load-route').addEventListener('click', loadRouteHistory);
  document.getElementById('btn-refresh-tracking').addEventListener('click', () => {
    if (activeTab === 'live') loadLiveMap();
    else if (activeTab === 'route') loadRouteHistory();
    else loadAccessLogs();
  });

  await loadEmployeesDropdown();
  await loadLiveMap();
})();
