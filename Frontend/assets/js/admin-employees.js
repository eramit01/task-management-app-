(async () => {
  const user = await Auth.requireRole('super_admin');
  if (!user) return;
  Auth.renderAppShell({ user, activeKey: 'employees', pageTitle: 'Employees' });

  let employeesCache = [];
  let storesCache = [];
  const modal = document.getElementById('emp-modal');
  const form = document.getElementById('emp-form');

  async function loadStoresCache() {
    try {
      const res = await ETMS.apiRequest('/admin/stores?status=active');
      storesCache = res.stores || [];
    } catch {
      storesCache = [];
    }
  }

  function renderStoreCheckboxes(containerId, selectedIds = []) {
    const sel = new Set(selectedIds.map(String));
    const el = document.getElementById(containerId);
    if (!el) return;
    if (storesCache.length === 0) {
      el.innerHTML = '<div class="text-xs text-muted">No active stores yet. Add stores in Stores &amp; Geofence.</div>';
      return;
    }
    el.innerHTML = storesCache
      .map(
        (s) => `
        <label class="assignee-option">
          <input type="checkbox" value="${ETMS.escapeHtml(s._id)}" ${sel.has(String(s._id)) ? 'checked' : ''} />
          <span><strong>${ETMS.escapeHtml(s.name)}</strong> <span class="text-muted">(${s.radiusMeters}m)</span></span>
        </label>`
      )
      .join('');
  }

  function getCheckedValues(containerId) {
    return [...document.querySelectorAll(`#${containerId} input[type="checkbox"]:checked`)].map((cb) => cb.value);
  }

  async function loadEmployees() {
    const search = document.getElementById('emp-search').value.trim();
    const status = document.getElementById('emp-status-filter').value;
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (status && status !== 'all') params.set('status', status);

    try {
      const data = await ETMS.apiRequest(`/admin/employees?${params.toString()}`);
      employeesCache = data.employees || [];
      const tbody = document.getElementById('employees-tbody');
      const cardsEl = document.getElementById('employees-cards');
      if (employeesCache.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" class="empty-state">No employees match your filter.</td></tr>`;
        cardsEl.innerHTML = `<div class="empty-state">No employees match your filter.</div>`;
        return;
      }
      tbody.innerHTML = employeesCache
        .map(
          (emp) => `
        <tr>
          <td class="font-semibold">${ETMS.escapeHtml(emp.employeeNumber)}</td>
          <td>${ETMS.escapeHtml(emp.name)}</td>
          <td>${ETMS.escapeHtml(emp.department || '—')}</td>
          <td>${ETMS.escapeHtml(emp.designation || '—')}</td>
          <td>${
            (emp.assignedStores || []).length
              ? emp.assignedStores.map((s) => `<span class="badge badge-gray" style="margin:1px;">${ETMS.escapeHtml(s.name || 'Store')}</span>`).join(' ')
              : '<span class="text-xs text-muted">None</span>'
          }</td>
          <td><span class="badge badge-blue">${emp.requiredWorkingHours ?? 8}h / day</span></td>
          <td>${ETMS.escapeHtml(emp.contactNumber || '—')}</td>
          <td>${ETMS.statusBadge(emp.status)}</td>
          <td>
            <div class="flex gap-2">
              <button type="button" class="btn btn-outline btn-sm" onclick="editEmployee('${emp._id}')">Edit</button>
              <button type="button" class="btn ${emp.status === 'active' ? 'btn-danger' : 'btn-primary'} btn-sm" onclick="toggleEmployeeStatus('${emp._id}', '${emp.status === 'active' ? 'inactive' : 'active'}')">
                ${emp.status === 'active' ? 'Deactivate' : 'Reactivate'}
              </button>
            </div>
          </td>
        </tr>`
        )
        .join('');

      cardsEl.innerHTML = employeesCache
        .map(
          (emp) => `
        <div class="admin-mobile-card">
          <div class="admin-card-top">
            <div>
              <div class="admin-card-name">${ETMS.escapeHtml(emp.name)}</div>
              <div class="admin-card-sub">${ETMS.escapeHtml(emp.employeeNumber)}${emp.designation ? ` • ${ETMS.escapeHtml(emp.designation)}` : ''}</div>
            </div>
            <div>${ETMS.statusBadge(emp.status)}</div>
          </div>
          <div class="admin-card-metrics">
            <div>
              <div class="metric-cell-label">Department</div>
              <div class="metric-cell-val">${ETMS.escapeHtml(emp.department || '—')}</div>
            </div>
            <div>
              <div class="metric-cell-label">Shift</div>
              <div class="metric-cell-val">${emp.requiredWorkingHours ?? 8}h / day</div>
            </div>
            <div>
              <div class="metric-cell-label">Contact</div>
              <div class="metric-cell-val">${ETMS.escapeHtml(emp.contactNumber || '—')}</div>
            </div>
            <div>
              <div class="metric-cell-label">Stores</div>
              <div class="metric-cell-val">${(emp.assignedStores || []).map((s) => ETMS.escapeHtml(s.name)).join(', ') || 'None'}</div>
            </div>
          </div>
          <div class="admin-card-actions">
            <button type="button" class="btn btn-outline btn-sm" onclick="editEmployee('${emp._id}')">Edit</button>
            <button type="button" class="btn ${emp.status === 'active' ? 'btn-danger' : 'btn-primary'} btn-sm" onclick="toggleEmployeeStatus('${emp._id}', '${emp.status === 'active' ? 'inactive' : 'active'}')">
              ${emp.status === 'active' ? 'Deactivate' : 'Reactivate'}
            </button>
          </div>
        </div>`
        )
        .join('');
    } catch (err) {
      ETMS.showToast(err.message, 'error');
    }
  }

  document.getElementById('btn-open-add').addEventListener('click', () => {
    form.reset();
    document.getElementById('emp-id').value = '';
    document.getElementById('emp-modal-title').textContent = 'Add New Employee';
    document.getElementById('f-emp-joining').value = ETMS.getTodayDateString();
    document.getElementById('f-emp-hours').value = 8;
    const passEl = document.getElementById('f-emp-password');
    passEl.value = '';
    passEl.required = true;
    document.getElementById('f-emp-password-label').textContent = 'Login Password *';
    document.getElementById('f-emp-password-hint').textContent = 'Employee will sign in using their Employee ID and this password.';
    renderStoreCheckboxes('f-emp-stores-picker', storesCache.length === 1 ? [storesCache[0]._id] : []);
    modal.classList.add('open');
  });

  window.editEmployee = (id) => {
    const emp = employeesCache.find((e) => e._id === id);
    if (!emp) return;
    document.getElementById('emp-id').value = emp._id;
    document.getElementById('emp-modal-title').textContent = `Edit ${emp.employeeNumber}`;
    document.getElementById('f-emp-number').value = emp.employeeNumber;
    document.getElementById('f-emp-name').value = emp.name;
    document.getElementById('f-emp-dept').value = emp.department || '';
    document.getElementById('f-emp-desig').value = emp.designation || '';
    document.getElementById('f-emp-joining').value = emp.joiningDate ? emp.joiningDate.slice(0, 10) : '';
    document.getElementById('f-emp-hours').value = emp.requiredWorkingHours ?? 8;
    document.getElementById('f-emp-contact').value = emp.contactNumber || '';
    const passEl = document.getElementById('f-emp-password');
    passEl.value = '';
    passEl.required = false;
    document.getElementById('f-emp-password-label').textContent = 'Reset Password (Optional)';
    document.getElementById('f-emp-password-hint').textContent = 'Leave blank to keep existing password. Entering a new password will sign out any active device.';
    renderStoreCheckboxes('f-emp-stores-picker', (emp.assignedStores || []).map((s) => s._id || s));
    modal.classList.add('open');
  };

  window.toggleEmployeeStatus = async (id, nextStatus) => {
    try {
      const res = await ETMS.apiRequest(`/admin/employees/${id}/status`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      ETMS.showToast(res.message, 'success');
      await loadEmployees();
    } catch (err) {
      ETMS.showToast(err.message, 'error');
    }
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('emp-id').value;
    const payload = {
      employeeNumber: document.getElementById('f-emp-number').value.trim().toUpperCase(),
      name: document.getElementById('f-emp-name').value.trim(),
      department: document.getElementById('f-emp-dept').value.trim(),
      designation: document.getElementById('f-emp-desig').value.trim(),
      joiningDate: document.getElementById('f-emp-joining').value || undefined,
      requiredWorkingHours: Number(document.getElementById('f-emp-hours').value) || 8,
      contactNumber: document.getElementById('f-emp-contact').value.trim(),
      assignedStores: getCheckedValues('f-emp-stores-picker'),
    };
    const passVal = document.getElementById('f-emp-password').value.trim();
    if (passVal) payload.password = passVal;

    try {
      const res = id
        ? await ETMS.apiRequest(`/admin/employees/${id}`, { method: 'PATCH', body: payload })
        : await ETMS.apiRequest('/admin/employees', { method: 'POST', body: payload });
      ETMS.showToast(res.message, 'success');
      modal.classList.remove('open');
      await loadEmployees();
    } catch (err) {
      ETMS.showToast(err.message, 'error');
    }
  });

  // Bulk Assign Stores modal
  document.getElementById('btn-open-bulk-stores').addEventListener('click', () => {
    const activeEmps = employeesCache.filter((e) => e.status === 'active');
    document.getElementById('bs-emps-picker').innerHTML = activeEmps
      .map(
        (e) => `
        <label class="assignee-option">
          <input type="checkbox" value="${ETMS.escapeHtml(e._id)}" />
          <span><strong>${ETMS.escapeHtml(e.name)}</strong> <span class="text-muted">(${ETMS.escapeHtml(e.employeeNumber)})</span></span>
        </label>`
      )
      .join('');
    renderStoreCheckboxes('bs-stores-picker', []);
    document.getElementById('bulk-stores-modal').classList.add('open');
  });

  document.getElementById('bs-select-all-emps').addEventListener('click', () => {
    const boxes = [...document.querySelectorAll('#bs-emps-picker input[type="checkbox"]')];
    const allChecked = boxes.every((b) => b.checked);
    boxes.forEach((b) => { b.checked = !allChecked; });
  });

  document.getElementById('bulk-stores-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const employeeIds = getCheckedValues('bs-emps-picker');
    const storeIds = getCheckedValues('bs-stores-picker');
    const mode = document.getElementById('bs-mode').value;
    if (employeeIds.length === 0) {
      ETMS.showToast('Select at least one employee.', 'error');
      return;
    }
    const btn = document.getElementById('bs-submit-btn');
    btn.disabled = true;
    try {
      const res = await ETMS.apiRequest('/admin/stores/bulk-assign', {
        method: 'POST',
        body: { employeeIds, storeIds, mode },
      });
      ETMS.showToast(res.message, 'success');
      document.getElementById('bulk-stores-modal').classList.remove('open');
      await loadEmployees();
    } catch (err) {
      ETMS.showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('emp-search').addEventListener('input', loadEmployees);
  document.getElementById('emp-status-filter').addEventListener('change', loadEmployees);

  await Promise.all([loadStoresCache(), loadEmployees()]);
})();
