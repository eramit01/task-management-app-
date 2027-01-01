(async () => {
  const user = await Auth.requireRole('super_admin');
  if (!user) return;
  Auth.renderAppShell({ user, activeKey: 'tasks', pageTitle: 'Task Planner & Tracking' });

  const todayIST = ETMS.getTodayDateString();
  const currentMonth = todayIST.slice(0, 7);

  let employees = [];
  let activeTab = 'dashboard';
  let lastPlannerData = null;

  // Set default month inputs
  document.getElementById('dash-filter-month').value = currentMonth;
  document.getElementById('list-filter-month').value = currentMonth;
  document.getElementById('planner-month-input').value = currentMonth;

  // ==================== LOAD EMPLOYEES & DAILY SUMMARY ====================

  async function loadEmployees() {
    const res = await ETMS.apiRequest('/admin/employees?status=active');
    employees = res.employees || [];

    const optionHtml =
      '<option value="">All Employees</option>' +
      employees
        .map((e) => `<option value="${ETMS.escapeHtml(e._id)}">${ETMS.escapeHtml(e.name)} (${ETMS.escapeHtml(e.employeeNumber)})</option>`)
        .join('');

    ['dash-filter-emp', 'list-filter-emp', 'planner-emp-filter'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = optionHtml;
    });

    document.getElementById('ra-emp').innerHTML = employees
      .map((e) => `<option value="${ETMS.escapeHtml(e._id)}">${ETMS.escapeHtml(e.name)} (${ETMS.escapeHtml(e.employeeNumber)})</option>`)
      .join('');

    renderAssigneeCheckboxes('tf-assignees-picker', []);
    renderAssigneeCheckboxes('rf-assignees-picker', []);
  }

  function renderAssigneeCheckboxes(containerId, selectedIds = []) {
    const sel = new Set(selectedIds.map(String));
    const el = document.getElementById(containerId);
    if (!el) return;
    if (employees.length === 0) {
      el.innerHTML = '<div class="text-xs text-muted">No active employees found.</div>';
      return;
    }
    el.innerHTML = employees
      .map(
        (e) => `
        <label class="assignee-option">
          <input type="checkbox" value="${ETMS.escapeHtml(e._id)}" ${sel.has(String(e._id)) ? 'checked' : ''} />
          <span><strong>${ETMS.escapeHtml(e.name)}</strong> <span class="text-muted">(${ETMS.escapeHtml(e.employeeNumber)})</span></span>
        </label>`
      )
      .join('');
  }

  function getCheckedAssignees(containerId) {
    return [...document.querySelectorAll(`#${containerId} input[type="checkbox"]:checked`)].map((cb) => cb.value);
  }

  async function loadDailySummaryBanner() {
    try {
      const res = await ETMS.apiRequest('/admin/tasks/daily-summary');
      const s = res.summary || {};
      document.getElementById('summary-banner-text').textContent =
        s.totalOpen === 0
          ? `All clear on ${s.dateIST || todayIST} — no pending or overdue tasks.`
          : `${s.totalOpen} active task(s) across team as of ${s.dateIST || todayIST}.`;
      document.getElementById('summary-banner-badges').innerHTML = `
        <span class="badge badge-blue">Pending: ${s.pendingCount || 0}</span>
        <span class="badge badge-gold">In Progress: ${s.inProgressCount || 0}</span>
        <span class="badge badge-red">Overdue: ${s.overdueCount || 0}</span>
        <span class="badge badge-green">Due Today: ${s.dueTodayCount || 0}</span>
      `;
    } catch {
      document.getElementById('summary-banner-text').textContent = 'Could not load daily summary.';
    }
  }

  // ==================== TAB 1: DASHBOARD ====================

  async function loadDashboardTab() {
    const qs = new URLSearchParams();
    const month = document.getElementById('dash-filter-month').value || currentMonth;
    const emp = document.getElementById('dash-filter-emp').value;
    const status = document.getElementById('dash-filter-status').value;
    const priority = document.getElementById('dash-filter-priority').value;
    qs.set('month', month);
    if (emp) qs.set('employeeId', emp);
    if (status) qs.set('status', status);
    if (priority) qs.set('priority', priority);

    try {
      const data = await ETMS.apiRequest(`/admin/tasks/dashboard?${qs.toString()}`);
      const s = data.summary || {};
      document.getElementById('tkpi-total').textContent = s.total || 0;
      document.getElementById('tkpi-pending').textContent = s.pending || 0;
      document.getElementById('tkpi-progress').textContent = s.inProgress || 0;
      document.getElementById('tkpi-completed').textContent = s.completed || 0;
      document.getElementById('tkpi-overdue').textContent = s.overdue || 0;
      document.getElementById('tkpi-rate').textContent = `${s.completionRate || 0}%`;

      const rows = data.byEmployee || [];
      const tbody = document.getElementById('dash-emp-table-body');
      const mobileCards = document.getElementById('dash-emp-mobile-cards');

      if (rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="text-muted">No employee data for selected filters.</td></tr>';
        mobileCards.innerHTML = '<div class="empty-state">No employee data for selected filters.</div>';
        return;
      }

      tbody.innerHTML = rows
        .map(
          (r) => `
          <tr>
            <td><strong>${ETMS.escapeHtml(r.name)}</strong><div class="text-xs text-muted">${ETMS.escapeHtml(r.employeeNumber)} ${r.department ? `• ${ETMS.escapeHtml(r.department)}` : ''}</div></td>
            <td><strong>${r.total}</strong></td>
            <td><span class="badge badge-blue">${r.pending}</span></td>
            <td><span class="badge badge-gold">${r.inProgress}</span></td>
            <td><span class="badge badge-green">${r.completed}</span></td>
            <td><span class="badge ${r.overdue > 0 ? 'badge-red' : 'badge-gray'}">${r.overdue}</span></td>
            <td>${r.avgProgress}%</td>
            <td>
              <div class="task-progress-row" style="margin-top:0;min-width:110px;">
                <div class="task-progress-track"><div class="task-progress-fill" style="width:${r.completionRate}%;"></div></div>
                <span class="text-xs" style="font-weight:700;">${r.completionRate}%</span>
              </div>
            </td>
          </tr>`
        )
        .join('');

      mobileCards.innerHTML = rows
        .map(
          (r) => `
          <div class="mobile-card" style="padding:12px;">
            <div class="flex-between mb-2">
              <div>
                <strong>${ETMS.escapeHtml(r.name)}</strong>
                <div class="text-xs text-muted">${ETMS.escapeHtml(r.employeeNumber)}</div>
              </div>
              <span class="badge badge-green">${r.completionRate}% done</span>
            </div>
            <div class="flex gap-1 flex-wrap mb-2">
              <span class="badge badge-gray">Total: ${r.total}</span>
              <span class="badge badge-blue">Pending: ${r.pending}</span>
              <span class="badge badge-gold">In Prog: ${r.inProgress}</span>
              <span class="badge badge-green">Done: ${r.completed}</span>
              <span class="badge ${r.overdue > 0 ? 'badge-red' : 'badge-gray'}">Overdue: ${r.overdue}</span>
            </div>
            <div class="task-progress-track"><div class="task-progress-fill" style="width:${r.completionRate}%;"></div></div>
          </div>`
        )
        .join('');
    } catch (err) {
      ETMS.showToast(err.message, 'error');
    }
  }

  // ==================== TAB 2: ALL TASKS ====================

  function renderAdminTaskCard(t) {
    const cardCls =
      t.status === 'completed' || t.status === 'cancelled'
        ? 'is-completed'
        : t.isOverdue
        ? 'is-overdue'
        : t.isUrgent || t.priority === 'urgent'
        ? 'is-urgent'
        : '';
    const fillCls = t.isOverdue ? 'overdue' : t.isUrgent ? 'urgent' : '';
    const empName = t.assignedTo ? `${t.assignedTo.name} (${t.assignedTo.employeeNumber})` : 'Unassigned';

    return `
      <div class="task-card ${cardCls}" data-inspect-task="${ETMS.escapeHtml(t._id)}">
        <div class="task-card-top">
          <div>
            <div class="task-card-title">${ETMS.escapeHtml(t.title)}</div>
            <div class="text-xs text-muted" style="margin-top:2px;">👤 ${ETMS.escapeHtml(empName)}</div>
          </div>
          <div class="flex gap-1 flex-wrap" style="justify-content:flex-end;">
            ${ETMS.priorityBadge(t.priority, t.isUrgent)}
            ${ETMS.statusBadge(t.effectiveStatus || t.status)}
          </div>
        </div>
        <div class="task-card-meta">
          <span>📅 ${ETMS.formatDateReadable(t.startDate)} → ${ETMS.formatDateReadable(t.dueDate)}</span>
          ${t.isOverdue ? `<span class="badge badge-red">${t.overdueDays}d overdue</span>` : ''}
          ${t.recurringRuleId ? `<span class="badge badge-gray">🔁 Recurring</span>` : ''}
          ${(t.proofOfWork || []).length ? `<span>✅ ${t.proofOfWork.length} proof(s)</span>` : ''}
          ${(t.comments || []).length ? `<span>💬 ${t.comments.length}</span>` : ''}
        </div>
        <div class="task-progress-row">
          <div class="task-progress-track"><div class="task-progress-fill ${fillCls}" style="width:${Number(t.progress) || 0}%;"></div></div>
          <span class="text-xs" style="font-weight:700;min-width:34px;text-align:right;">${Number(t.progress) || 0}%</span>
        </div>
        ${t.delayReason ? `<div class="task-delay-alert">Delay reason: ${ETMS.escapeHtml(t.delayReason)}</div>` : ''}
      </div>
    `;
  }

  async function loadAllTasksTab() {
    const qs = new URLSearchParams();
    const month = document.getElementById('list-filter-month').value;
    const emp = document.getElementById('list-filter-emp').value;
    const status = document.getElementById('list-filter-status').value;
    const search = document.getElementById('list-filter-search').value.trim();
    if (month) qs.set('month', month);
    if (emp) qs.set('employeeId', emp);
    if (status) qs.set('status', status);
    if (search) qs.set('search', search);

    const listEl = document.getElementById('admin-tasks-list');
    listEl.innerHTML = '<p class="text-muted">Loading...</p>';

    try {
      const res = await ETMS.apiRequest(`/admin/tasks?${qs.toString()}`);
      const tasks = res.tasks || [];
      document.getElementById('all-tasks-count').textContent = tasks.length;
      if (tasks.length === 0) {
        listEl.innerHTML = '<div class="empty-state">No tasks match your filters.</div>';
        return;
      }
      listEl.innerHTML = tasks.map(renderAdminTaskCard).join('');
      listEl.querySelectorAll('[data-inspect-task]').forEach((el) => {
        el.addEventListener('click', () => openAdminTaskDetail(el.dataset.inspectTask));
      });
    } catch (err) {
      listEl.innerHTML = `<p class="text-danger">${ETMS.escapeHtml(err.message)}</p>`;
    }
  }

  // ==================== TAB 3: MONTHLY PLANNER ====================

  async function loadPlannerTab() {
    const month = document.getElementById('planner-month-input').value || currentMonth;
    const emp = document.getElementById('planner-emp-filter').value;
    const qs = new URLSearchParams({ month });
    if (emp) qs.set('employeeId', emp);

    const grid = document.getElementById('planner-calendar-grid');
    grid.innerHTML = '<p class="text-muted" style="grid-column:1/-1;">Loading monthly planner...</p>';

    try {
      const data = await ETMS.apiRequest(`/admin/tasks/planner?${qs.toString()}`);
      lastPlannerData = data;

      const dows = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const [y, m] = month.split('-').map(Number);
      const firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();

      let html = dows.map((d) => `<div class="planner-dow">${d}</div>`).join('');
      for (let i = 0; i < firstDow; i++) {
        html += `<div class="planner-cell is-empty"></div>`;
      }

      for (let d = 1; d <= data.daysInMonth; d++) {
        const dateStr = `${month}-${String(d).padStart(2, '0')}`;
        const dayItems = data.byDay?.[dateStr] || [];
        const isToday = dateStr === data.todayIST;
        const shown = dayItems.slice(0, 3);
        const extra = dayItems.length - shown.length;

        html += `
          <div class="planner-cell ${isToday ? 'is-today' : ''}" data-planner-day="${dateStr}">
            <div class="planner-day-num">
              <span>${d}</span>
              ${dayItems.length ? `<span class="text-xs text-muted">${dayItems.length}</span>` : ''}
            </div>
            ${shown
              .map((item) => {
                const cls =
                  item.status === 'completed'
                    ? 'completed'
                    : item.isOverdue
                    ? 'overdue'
                    : item.isUrgent
                    ? 'urgent'
                    : '';
                return `<div class="planner-pill ${cls}" title="${ETMS.escapeHtml(item.title)}">${ETMS.escapeHtml(item.title)}</div>`;
              })
              .join('')}
            ${extra > 0 ? `<div class="text-xs text-muted" style="font-weight:600;">+${extra} more</div>` : ''}
          </div>
        `;
      }

      grid.innerHTML = html;
      grid.querySelectorAll('[data-planner-day]').forEach((cell) => {
        cell.addEventListener('click', () => openPlannerDayModal(cell.dataset.plannerDay));
      });
    } catch (err) {
      grid.innerHTML = `<p class="text-danger" style="grid-column:1/-1;">${ETMS.escapeHtml(err.message)}</p>`;
    }
  }

  function openPlannerDayModal(dateStr) {
    const items = lastPlannerData?.byDay?.[dateStr] || [];
    document.getElementById('pdm-title').textContent = `Plan for ${ETMS.formatDateReadable(dateStr)}`;
    const bodyEl = document.getElementById('pdm-body');
    const addBtn = document.getElementById('pdm-add-btn');
    addBtn.onclick = () => {
      document.getElementById('planner-day-modal').classList.remove('open');
      openTaskFormModal({ startDate: dateStr, dueDate: dateStr });
    };

    if (items.length === 0) {
      bodyEl.innerHTML = `<div class="empty-state">No tasks planned on ${ETMS.formatDateReadable(dateStr)}. Click "+ Add Task" to schedule one.</div>`;
    } else {
      bodyEl.innerHTML = `<div class="task-card-list">${items
        .map(
          (t) => `
          <div class="task-card ${t.isOverdue ? 'is-overdue' : t.isUrgent ? 'is-urgent' : ''}" data-day-task="${ETMS.escapeHtml(t._id)}">
            <div class="task-card-top">
              <div>
                <div class="task-card-title">${ETMS.escapeHtml(t.title)}</div>
                <div class="text-xs text-muted">👤 ${ETMS.escapeHtml(t.assignedTo?.name || 'Employee')} • ${t.startDate} → ${t.dueDate}</div>
              </div>
              <div class="flex gap-1">${ETMS.priorityBadge(t.priority, t.isUrgent)} ${ETMS.statusBadge(t.effectiveStatus || t.status)}</div>
            </div>
          </div>`
        )
        .join('')}</div>`;
      bodyEl.querySelectorAll('[data-day-task]').forEach((el) => {
        el.addEventListener('click', () => {
          document.getElementById('planner-day-modal').classList.remove('open');
          openAdminTaskDetail(el.dataset.dayTask);
        });
      });
    }
    document.getElementById('planner-day-modal').classList.add('open');
  }

  // ==================== TAB 4: RECURRING TASKS ====================

  async function loadRecurringTab() {
    const listEl = document.getElementById('recurring-rules-list');
    listEl.innerHTML = '<p class="text-muted">Loading recurring rules...</p>';
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    try {
      const res = await ETMS.apiRequest('/admin/tasks/recurring');
      const rules = res.rules || [];
      if (rules.length === 0) {
        listEl.innerHTML = '<div class="empty-state">No recurring task rules yet. Click "+ New Recurring Rule" to automate daily, weekly, or monthly tasks.</div>';
        return;
      }

      listEl.innerHTML = rules
        .map((r) => {
          const schedDesc =
            r.frequency === 'daily'
              ? 'Every day'
              : r.frequency === 'weekly'
              ? `Weekly on ${(r.daysOfWeek || []).map((d) => dayNames[d]).join(', ')}`
              : `Monthly on day ${r.dayOfMonth} (clamped to month-end)`;
          const assigneeNames = (r.assignees || []).map((a) => a.name).join(', ');
          return `
            <div class="task-card ${r.active ? '' : 'is-completed'}" style="cursor:default;">
              <div class="task-card-top">
                <div>
                  <div class="task-card-title">🔁 ${ETMS.escapeHtml(r.title)}</div>
                  <div class="text-xs text-muted" style="margin-top:2px;">${ETMS.escapeHtml(schedDesc)} • Duration: ${r.durationDays || 1}d • Assignees: ${ETMS.escapeHtml(assigneeNames || '—')}</div>
                </div>
                <div class="flex gap-1">
                  ${ETMS.priorityBadge(r.priority, r.isUrgent)}
                  ${ETMS.statusBadge(r.active ? 'active' : 'inactive')}
                </div>
              </div>
              <div class="flex-between flex-wrap gap-2" style="margin-top:10px;">
                <span class="text-xs text-muted">Next IST run: <strong>${r.nextOccurrenceDate ? ETMS.formatDateReadable(r.nextOccurrenceDate) : 'Paused / Ended'}</strong></span>
                <div class="flex gap-2">
                  <button type="button" class="btn btn-outline btn-sm" data-toggle-rule="${ETMS.escapeHtml(r._id)}" data-active="${r.active ? '1' : '0'}">${r.active ? 'Pause' : 'Resume'}</button>
                  <button type="button" class="btn btn-outline btn-sm" style="color:var(--danger);border-color:var(--danger-border);" data-del-rule="${ETMS.escapeHtml(r._id)}">Delete</button>
                </div>
              </div>
            </div>
          `;
        })
        .join('');

      listEl.querySelectorAll('[data-toggle-rule]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.toggleRule;
          const nextActive = btn.dataset.active !== '1';
          try {
            await ETMS.apiRequest(`/admin/tasks/recurring/${id}`, {
              method: 'PATCH',
              body: { active: nextActive },
            });
            ETMS.showToast(nextActive ? 'Recurring rule resumed.' : 'Recurring rule paused.', 'success');
            loadRecurringTab();
          } catch (err) {
            ETMS.showToast(err.message, 'error');
          }
        });
      });

      listEl.querySelectorAll('[data-del-rule]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!confirm('Delete this recurring rule? Already generated tasks will be kept.')) return;
          try {
            await ETMS.apiRequest(`/admin/tasks/recurring/${btn.dataset.delRule}`, { method: 'DELETE' });
            ETMS.showToast('Recurring rule deleted.', 'success');
            loadRecurringTab();
          } catch (err) {
            ETMS.showToast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      listEl.innerHTML = `<p class="text-danger">${ETMS.escapeHtml(err.message)}</p>`;
    }
  }

  // ==================== TASK INSPECTOR + EDIT / REASSIGN / CANCEL ====================

  async function openAdminTaskDetail(taskId) {
    const modal = document.getElementById('admin-task-detail-modal');
    const bodyEl = document.getElementById('atd-body');
    modal.classList.add('open');
    bodyEl.innerHTML = '<p class="text-muted">Loading task...</p>';

    try {
      const res = await ETMS.apiRequest(`/admin/tasks/${taskId}`);
      const t = res.task;
      document.getElementById('atd-title').textContent = t.title;
      document.getElementById('atd-sub').textContent = `Assigned to ${t.assignedTo?.name || 'Employee'} (${t.assignedTo?.employeeNumber || ''}) • ${t.startDate} → ${t.dueDate}`;

      const attachmentsHtml =
        (t.attachments || []).length > 0
          ? `<div class="file-chip-list">${t.attachments
              .map(
                (f) =>
                  `<a class="file-chip" href="${ETMS.API_BASE}/tasks/${encodeURIComponent(t._id)}/files/${encodeURIComponent(f.fileId)}" target="_blank" rel="noopener">📎 ${ETMS.escapeHtml(f.originalName)}</a>`
              )
              .join('')}</div>`
          : '<div class="text-xs text-muted">None</div>';

      const proofsHtml =
        (t.proofOfWork || []).length > 0
          ? `<div class="file-chip-list">${t.proofOfWork
              .map(
                (f) =>
                  `<a class="file-chip" href="${ETMS.API_BASE}/tasks/${encodeURIComponent(t._id)}/files/${encodeURIComponent(f.fileId)}" target="_blank" rel="noopener">✅ ${ETMS.escapeHtml(f.originalName)}${f.note ? ` — ${ETMS.escapeHtml(f.note)}` : ''}</a>`
              )
              .join('')}</div>`
          : '<div class="text-xs text-muted">No proof uploaded yet.</div>';

      const commentsHtml =
        (t.comments || []).length > 0
          ? `<div class="comment-thread">${t.comments
              .map(
                (c) => `
                <div class="comment-bubble ${c.authorRole === 'super_admin' ? 'is-admin' : ''}">
                  <div class="flex-between text-xs" style="margin-bottom:3px;">
                    <strong>${ETMS.escapeHtml(c.authorName)} ${c.authorRole === 'super_admin' ? '(Admin)' : ''}</strong>
                    <span class="text-muted">${ETMS.formatDateTimeIST(c.createdAt)}</span>
                  </div>
                  <div class="text-sm">${ETMS.escapeHtml(c.text)}</div>
                </div>`
              )
              .join('')}</div>`
          : '<div class="text-xs text-muted mb-2">No comments yet.</div>';

      bodyEl.innerHTML = `
        <div class="flex-between flex-wrap gap-2 mb-3">
          <div class="flex gap-2 flex-wrap">
            ${ETMS.priorityBadge(t.priority, t.isUrgent)}
            ${ETMS.statusBadge(t.effectiveStatus || t.status)}
            <span class="badge badge-gray">Progress: ${Number(t.progress) || 0}%</span>
          </div>
          <div class="flex gap-2 flex-wrap">
            <button type="button" class="btn btn-outline btn-sm" id="atd-edit-btn">Edit</button>
            <button type="button" class="btn btn-outline btn-sm" id="atd-reassign-btn">Reassign</button>
            ${t.status !== 'cancelled' ? `<button type="button" class="btn btn-outline btn-sm" style="color:var(--danger);border-color:var(--danger-border);" id="atd-cancel-btn">Cancel Task</button>` : ''}
          </div>
        </div>

        ${t.description ? `<p class="text-sm mb-3" style="white-space:pre-wrap;color:var(--text-secondary);">${ETMS.escapeHtml(t.description)}</p>` : ''}
        ${t.delayReason ? `<div class="task-delay-alert mb-3"><strong>Employee Delay Reason:</strong> ${ETMS.escapeHtml(t.delayReason)}</div>` : ''}
        ${t.cancelReason ? `<div class="task-delay-alert mb-3"><strong>Cancel Reason:</strong> ${ETMS.escapeHtml(t.cancelReason)}</div>` : ''}

        <div class="grid grid-2 mb-3">
          <div><div class="form-label">Admin Attachments</div>${attachmentsHtml}</div>
          <div><div class="form-label">Employee Proof of Work</div>${proofsHtml}</div>
        </div>

        <div class="card" style="padding:12px;">
          <div class="form-label">Comments</div>
          ${commentsHtml}
          <form id="atd-comment-form" class="flex gap-2">
            <input type="text" id="atd-comment-input" class="form-control" placeholder="Add admin note or feedback..." required />
            <button type="submit" class="btn btn-primary btn-sm">Send</button>
          </form>
        </div>
      `;

      document.getElementById('atd-edit-btn').addEventListener('click', () => {
        modal.classList.remove('open');
        openTaskFormModal({ editTask: t });
      });

      document.getElementById('atd-reassign-btn').addEventListener('click', () => {
        modal.classList.remove('open');
        document.getElementById('ra-task-id').value = t._id;
        document.getElementById('ra-emp').value = t.assignedTo?._id || '';
        document.getElementById('ra-reason').value = '';
        document.getElementById('reassign-modal').classList.add('open');
      });

      const cancelBtn = document.getElementById('atd-cancel-btn');
      if (cancelBtn) {
        cancelBtn.addEventListener('click', async () => {
          const reason = prompt('Reason for cancelling this task (optional):');
          if (reason === null) return;
          try {
            await ETMS.apiRequest(`/admin/tasks/${t._id}/cancel`, {
              method: 'PATCH',
              body: { reason },
            });
            ETMS.showToast('Task cancelled.', 'success');
            modal.classList.remove('open');
            refreshCurrentView();
          } catch (err) {
            ETMS.showToast(err.message, 'error');
          }
        });
      }

      document.getElementById('atd-comment-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = document.getElementById('atd-comment-input').value.trim();
        if (!text) return;
        try {
          await ETMS.apiRequest(`/admin/tasks/${t._id}/comments`, { method: 'POST', body: { text } });
          ETMS.showToast('Comment added.', 'success');
          openAdminTaskDetail(t._id);
        } catch (err) {
          ETMS.showToast(err.message, 'error');
        }
      });
    } catch (err) {
      bodyEl.innerHTML = `<p class="text-danger">${ETMS.escapeHtml(err.message)}</p>`;
    }
  }

  // ==================== CREATE / EDIT TASK MODAL ====================

  function openTaskFormModal({ urgent = false, startDate = todayIST, dueDate = todayIST, editTask = null } = {}) {
    const form = document.getElementById('task-form');
    form.reset();
    document.getElementById('tf-id').value = editTask ? editTask._id : '';
    document.getElementById('task-form-modal-title').textContent = editTask
      ? 'Edit Task'
      : urgent
      ? '🔥 Add Urgent Task'
      : 'Create & Assign Task';
    document.getElementById('tf-assignees-group').style.display = editTask ? 'none' : 'block';

    if (editTask) {
      document.getElementById('tf-title').value = editTask.title || '';
      document.getElementById('tf-desc').value = editTask.description || '';
      document.getElementById('tf-priority').value = editTask.priority || 'medium';
      document.getElementById('tf-urgent').checked = Boolean(editTask.isUrgent);
      document.getElementById('tf-start').value = editTask.startDate || todayIST;
      document.getElementById('tf-due').value = editTask.dueDate || todayIST;
    } else {
      document.getElementById('tf-priority').value = urgent ? 'urgent' : 'medium';
      document.getElementById('tf-urgent').checked = Boolean(urgent);
      document.getElementById('tf-start').value = startDate;
      document.getElementById('tf-due').value = dueDate;
      renderAssigneeCheckboxes('tf-assignees-picker', []);
    }

    document.getElementById('task-form-modal').classList.add('open');
  }

  document.getElementById('tf-select-all-emps').addEventListener('click', () => {
    const boxes = [...document.querySelectorAll('#tf-assignees-picker input[type="checkbox"]')];
    const allChecked = boxes.every((b) => b.checked);
    boxes.forEach((b) => { b.checked = !allChecked; });
  });

  document.getElementById('task-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('tf-id').value;
    const btn = document.getElementById('tf-submit-btn');
    const fd = new FormData();
    fd.append('title', document.getElementById('tf-title').value.trim());
    fd.append('description', document.getElementById('tf-desc').value.trim());
    fd.append('priority', document.getElementById('tf-priority').value);
    fd.append('isUrgent', String(document.getElementById('tf-urgent').checked));
    fd.append('startDate', document.getElementById('tf-start').value);
    fd.append('dueDate', document.getElementById('tf-due').value);

    if (!editId) {
      const assignees = getCheckedAssignees('tf-assignees-picker');
      if (assignees.length === 0) {
        ETMS.showToast('Please select at least one employee.', 'error');
        return;
      }
      fd.append('assignees', JSON.stringify(assignees));
    }

    const fileInput = document.getElementById('tf-files');
    if (fileInput.files) {
      for (const f of fileInput.files) fd.append('files', f);
    }

    btn.disabled = true;
    btn.textContent = 'Saving...';
    try {
      const res = editId
        ? await ETMS.apiRequest(`/admin/tasks/${editId}`, { method: 'PATCH', body: fd })
        : await ETMS.apiRequest('/admin/tasks', { method: 'POST', body: fd });
      ETMS.showToast(res.message || 'Task saved!', 'success');
      document.getElementById('task-form-modal').classList.remove('open');
      refreshCurrentView();
    } catch (err) {
      ETMS.showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save Task';
    }
  });

  document.getElementById('reassign-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('ra-task-id').value;
    try {
      const res = await ETMS.apiRequest(`/admin/tasks/${id}/reassign`, {
        method: 'PATCH',
        body: {
          assignedTo: document.getElementById('ra-emp').value,
          reason: document.getElementById('ra-reason').value.trim(),
        },
      });
      ETMS.showToast(res.message || 'Task reassigned.', 'success');
      document.getElementById('reassign-modal').classList.remove('open');
      refreshCurrentView();
    } catch (err) {
      ETMS.showToast(err.message, 'error');
    }
  });

  // ==================== RECURRING RULE MODAL ====================

  function syncRecurringFreqUI() {
    const freq = document.getElementById('rf-freq').value;
    document.getElementById('rf-weekly-group').classList.toggle('hidden', freq !== 'weekly');
    document.getElementById('rf-monthly-group').classList.toggle('hidden', freq !== 'monthly');
  }

  document.getElementById('rf-freq').addEventListener('change', syncRecurringFreqUI);

  document.getElementById('btn-add-recurring').addEventListener('click', () => {
    document.getElementById('recurring-form').reset();
    document.getElementById('rf-id').value = '';
    document.getElementById('rf-start').value = todayIST;
    document.getElementById('rf-dom').value = Number(todayIST.slice(8, 10)) || 1;
    renderAssigneeCheckboxes('rf-assignees-picker', []);
    syncRecurringFreqUI();
    document.getElementById('recurring-modal').classList.add('open');
  });

  document.getElementById('recurring-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const assignees = getCheckedAssignees('rf-assignees-picker');
    if (assignees.length === 0) {
      ETMS.showToast('Select at least one employee.', 'error');
      return;
    }
    const freq = document.getElementById('rf-freq').value;
    const daysOfWeek = [...document.querySelectorAll('#rf-weekdays input:checked')].map((i) => Number(i.value));
    if (freq === 'weekly' && daysOfWeek.length === 0) {
      ETMS.showToast('Select at least one day of the week.', 'error');
      return;
    }

    const btn = document.getElementById('rf-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Saving...';
    try {
      const res = await ETMS.apiRequest('/admin/tasks/recurring', {
        method: 'POST',
        body: {
          title: document.getElementById('rf-title').value.trim(),
          description: document.getElementById('rf-desc').value.trim(),
          frequency: freq,
          priority: document.getElementById('rf-priority').value,
          durationDays: Number(document.getElementById('rf-duration').value) || 1,
          daysOfWeek,
          dayOfMonth: Number(document.getElementById('rf-dom').value) || 1,
          startDate: document.getElementById('rf-start').value,
          endDate: document.getElementById('rf-end').value || null,
          assignees,
        },
      });
      ETMS.showToast(res.message || 'Recurring rule created!', 'success');
      document.getElementById('recurring-modal').classList.remove('open');
      refreshCurrentView();
    } catch (err) {
      ETMS.showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save Rule';
    }
  });

  // ==================== NAVIGATION & EVENTS ====================

  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll('#admin-task-tabs .tab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
    ['dashboard', 'tasks', 'planner', 'recurring'].forEach((t) => {
      document.getElementById(`tab-panel-${t}`).classList.toggle('hidden', t !== tab);
    });
    refreshCurrentView();
  }

  function refreshCurrentView() {
    loadDailySummaryBanner();
    if (activeTab === 'dashboard') loadDashboardTab();
    else if (activeTab === 'tasks') loadAllTasksTab();
    else if (activeTab === 'planner') loadPlannerTab();
    else if (activeTab === 'recurring') loadRecurringTab();
  }

  document.querySelectorAll('#admin-task-tabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('btn-add-new-task').addEventListener('click', () => openTaskFormModal({ urgent: false }));
  document.getElementById('btn-add-urgent-task').addEventListener('click', () => openTaskFormModal({ urgent: true }));

  // ==================== VOICE-TO-TASK (SPEAK TO ASSIGN) ====================
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const VOICE_DRAFT_KEY = 'etms_voice_task_draft_v1';
  const VOICE_AUTO_KEY = 'etms_voice_auto_assign_v1';
  let recognition = null;
  let isListening = false;
  let baseTranscriptBeforeMic = '';
  let sessionFinalTranscript = '';
  let autoAssignTimer = null;

  const voiceModal = document.getElementById('voice-task-modal');
  const micBtn = document.getElementById('vt-mic-btn');
  const statusLbl = document.getElementById('vt-status-label');
  const transcriptEl = document.getElementById('vt-transcript');
  const confirmForm = document.getElementById('vt-confirm-form');
  const autoToggle = document.getElementById('vt-auto-assign-toggle');
  const missingBanner = document.getElementById('vt-missing-banner');
  const autoBanner = document.getElementById('vt-auto-banner');
  const autoBannerText = document.getElementById('vt-auto-banner-text');

  // Restore saved Auto-Assign preference
  try {
    autoToggle.checked = localStorage.getItem(VOICE_AUTO_KEY) === '1';
  } catch { /* ignore */ }
  autoToggle.addEventListener('change', () => {
    try { localStorage.setItem(VOICE_AUTO_KEY, autoToggle.checked ? '1' : '0'); } catch { /* ignore */ }
    if (!autoToggle.checked) cancelAutoAssignCountdown();
  });

  function saveVoiceDraft() {
    try {
      localStorage.setItem(VOICE_DRAFT_KEY, transcriptEl.value.trim());
    } catch { /* ignore */ }
  }

  function clearVoiceDraft() {
    try { localStorage.removeItem(VOICE_DRAFT_KEY); } catch { /* ignore */ }
  }

  function cancelAutoAssignCountdown() {
    if (autoAssignTimer) {
      clearInterval(autoAssignTimer);
      autoAssignTimer = null;
    }
    autoBanner.classList.add('hidden');
  }

  function addDaysLocal(dateStr, days) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return dt.toISOString().slice(0, 10);
  }

  function stopVoiceRecognition() {
    isListening = false;
    micBtn.classList.remove('listening');
    statusLbl.textContent = 'Tap mic to speak — tapping again adds to your text (won\'t erase!)';
    if (recognition) {
      try { recognition.stop(); } catch { /* ignore */ }
    }
  }

  async function submitVoiceTaskNow() {
    cancelAutoAssignCountdown();
    const assignees = getCheckedAssignees('vt-assignees-picker');
    const title = document.getElementById('vt-title').value.trim();
    if (!title) {
      ETMS.showToast('Task title is required.', 'error');
      return;
    }
    if (assignees.length === 0) {
      ETMS.showToast('Please select at least one employee.', 'error');
      return;
    }
    const btn = document.getElementById('vt-assign-btn');
    btn.disabled = true;
    btn.textContent = 'Assigning...';
    try {
      const res = await ETMS.apiRequest('/admin/tasks', {
        method: 'POST',
        body: {
          title,
          description: `Voice command: "${transcriptEl.value.trim()}"`,
          priority: document.getElementById('vt-priority').value,
          isUrgent: document.getElementById('vt-urgent').checked,
          startDate: document.getElementById('vt-start').value,
          dueDate: document.getElementById('vt-due').value,
          assignees,
        },
      });
      clearVoiceDraft();
      transcriptEl.value = '';
      confirmForm.classList.add('hidden');
      missingBanner.classList.add('hidden');
      ETMS.showToast(res.message || 'Task assigned!', 'success');
      voiceModal.classList.remove('open');
      refreshCurrentView();
    } catch (err) {
      ETMS.showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '✓ Assign Task Now';
    }
  }

  function startAutoAssignCountdown(parsed) {
    cancelAutoAssignCountdown();
    let seconds = 3;
    const names = (parsed.matchedEmployees || []).map((e) => e.name).join(', ');
    const updateMsg = () => {
      autoBannerText.textContent = `⚡ Auto-assigning "${parsed.title}" to ${names} (Due ${ETMS.formatDateReadable(parsed.dueDate)}) in ${seconds}s...`;
    };
    updateMsg();
    autoBanner.classList.remove('hidden');

    autoAssignTimer = setInterval(() => {
      seconds -= 1;
      if (seconds <= 0) {
        submitVoiceTaskNow();
      } else {
        updateMsg();
      }
    }, 1000);
  }

  async function parseSpokenTranscript() {
    cancelAutoAssignCountdown();
    const text = transcriptEl.value.trim();
    saveVoiceDraft();
    if (!text) {
      ETMS.showToast('Speak or enter a task command first.', 'error');
      return;
    }
    const parseBtn = document.getElementById('vt-parse-btn');
    parseBtn.disabled = true;
    parseBtn.textContent = 'Parsing...';
    try {
      const res = await ETMS.apiRequest('/admin/tasks/parse-voice', {
        method: 'POST',
        body: { transcript: text },
      });
      const p = res.parsed;
      document.getElementById('vt-title').value = p.title || text;
      document.getElementById('vt-priority').value = p.priority || 'medium';
      document.getElementById('vt-urgent').checked = Boolean(p.isUrgent);
      document.getElementById('vt-start').value = p.startDate || todayIST;
      document.getElementById('vt-due').value = p.dueDate || todayIST;
      document.getElementById('vt-parser-badge').textContent =
        p.parserUsed === 'claude' ? 'Claude AI' : 'Smart Parser';

      // Preserve any manually checked employees if parser found none
      const prevChecked = getCheckedAssignees('vt-assignees-picker');
      const finalAssigneeIds = p.assigneeIds && p.assigneeIds.length > 0 ? p.assigneeIds : prevChecked;
      renderAssigneeCheckboxes('vt-assignees-picker', finalAssigneeIds);
      confirmForm.classList.remove('hidden');

      if (finalAssigneeIds.length === 0) {
        missingBanner.innerHTML = '⚠ <strong>Employee missing:</strong> Tap the mic again and say the employee name (e.g. <em>"Rahul ko"</em>), or tick a name below.';
        missingBanner.classList.remove('hidden');
      } else {
        missingBanner.classList.add('hidden');
        if (autoToggle.checked && p.title) {
          startAutoAssignCountdown({ ...p, matchedEmployees: p.matchedEmployees?.length ? p.matchedEmployees : employees.filter((e) => finalAssigneeIds.includes(String(e._id))) });
        } else {
          ETMS.showToast(`Matched ${finalAssigneeIds.length} employee(s). Review & tap Assign!`, 'success');
        }
      }
    } catch (err) {
      ETMS.showToast(err.message, 'error');
    } finally {
      parseBtn.disabled = false;
      parseBtn.textContent = '✨ Parse Command';
    }
  }

  document.getElementById('btn-voice-task').addEventListener('click', () => {
    stopVoiceRecognition();
    cancelAutoAssignCountdown();
    missingBanner.classList.add('hidden');
    let savedDraft = '';
    try { savedDraft = localStorage.getItem(VOICE_DRAFT_KEY) || ''; } catch { /* ignore */ }
    transcriptEl.value = savedDraft;
    renderAssigneeCheckboxes('vt-assignees-picker', []);
    voiceModal.classList.add('open');
    if (savedDraft) {
      parseSpokenTranscript();
    } else {
      confirmForm.classList.add('hidden');
    }
  });

  document.getElementById('vt-clear-btn').addEventListener('click', () => {
    stopVoiceRecognition();
    cancelAutoAssignCountdown();
    transcriptEl.value = '';
    clearVoiceDraft();
    confirmForm.classList.add('hidden');
    missingBanner.classList.add('hidden');
    renderAssigneeCheckboxes('vt-assignees-picker', []);
  });

  document.getElementById('vt-cancel-auto-btn').addEventListener('click', () => {
    cancelAutoAssignCountdown();
    ETMS.showToast('Auto-assign cancelled — you can edit and assign manually.', 'info');
  });

  transcriptEl.addEventListener('input', () => {
    cancelAutoAssignCountdown();
    saveVoiceDraft();
  });

  // Quick Due Date & Priority chips
  document.querySelectorAll('[data-vt-due]').forEach((btn) => {
    btn.addEventListener('click', () => {
      cancelAutoAssignCountdown();
      const offset = Number(btn.dataset.vtDue) || 0;
      document.getElementById('vt-due').value = addDaysLocal(todayIST, offset);
    });
  });

  document.querySelectorAll('[data-vt-prio]').forEach((btn) => {
    btn.addEventListener('click', () => {
      cancelAutoAssignCountdown();
      const prio = btn.dataset.vtPrio;
      document.getElementById('vt-priority').value = prio;
      document.getElementById('vt-urgent').checked = prio === 'urgent';
    });
  });

  ['vt-close-btn', 'vt-cancel-btn'].forEach((id) => {
    document.getElementById(id).addEventListener('click', () => {
      stopVoiceRecognition();
      cancelAutoAssignCountdown();
      voiceModal.classList.remove('open');
    });
  });

  micBtn.addEventListener('click', () => {
    cancelAutoAssignCountdown();
    if (!SpeechRec) {
      ETMS.showToast('Voice recognition is not supported in this browser. Type your command below and tap Parse!', 'info');
      return;
    }

    if (isListening) {
      stopVoiceRecognition();
      if (transcriptEl.value.trim()) parseSpokenTranscript();
      return;
    }

    // APPEND MODE: keep whatever was already spoken/typed and add new words after it!
    baseTranscriptBeforeMic = transcriptEl.value.trim();
    sessionFinalTranscript = '';

    recognition = new SpeechRec();
    recognition.lang = document.getElementById('vt-lang').value || 'en-IN';
    recognition.interimResults = true;
    recognition.continuous = false;

    recognition.onstart = () => {
      isListening = true;
      micBtn.classList.add('listening');
      statusLbl.textContent = baseTranscriptBeforeMic
        ? 'Listening... adding to your existing command'
        : 'Listening... speak now';
    };

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const piece = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          sessionFinalTranscript += `${piece} `;
        } else {
          interim += piece;
        }
      }
      const newlySpoken = `${sessionFinalTranscript}${interim}`.trim();
      transcriptEl.value = baseTranscriptBeforeMic
        ? `${baseTranscriptBeforeMic} ${newlySpoken}`.trim()
        : newlySpoken;
      saveVoiceDraft();
    };

    recognition.onerror = (ev) => {
      stopVoiceRecognition();
      if (ev.error === 'not-allowed') {
        ETMS.showToast('Microphone permission denied. Please allow mic access in browser settings.', 'error');
      } else if (ev.error !== 'no-speech') {
        ETMS.showToast(`Mic error: ${ev.error}`, 'error');
      }
    };

    recognition.onend = () => {
      const wasListening = isListening;
      stopVoiceRecognition();
      if (wasListening && transcriptEl.value.trim()) {
        parseSpokenTranscript();
      }
    };

    try {
      recognition.start();
    } catch {
      stopVoiceRecognition();
    }
  });

  document.getElementById('vt-parse-btn').addEventListener('click', parseSpokenTranscript);

  confirmForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    await submitVoiceTaskNow();
  });

  ['dash-filter-month', 'dash-filter-emp', 'dash-filter-status', 'dash-filter-priority'].forEach((id) => {
    document.getElementById(id).addEventListener('change', loadDashboardTab);
  });

  ['list-filter-month', 'list-filter-emp', 'list-filter-status'].forEach((id) => {
    document.getElementById(id).addEventListener('change', loadAllTasksTab);
  });
  let searchTimer = null;
  document.getElementById('list-filter-search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadAllTasksTab, 250);
  });

  document.getElementById('planner-month-input').addEventListener('change', loadPlannerTab);
  document.getElementById('planner-emp-filter').addEventListener('change', loadPlannerTab);
  document.getElementById('planner-prev-btn').addEventListener('click', () => {
    if (lastPlannerData?.prevMonth) {
      document.getElementById('planner-month-input').value = lastPlannerData.prevMonth;
      loadPlannerTab();
    }
  });
  document.getElementById('planner-next-btn').addEventListener('click', () => {
    if (lastPlannerData?.nextMonth) {
      document.getElementById('planner-month-input').value = lastPlannerData.nextMonth;
      loadPlannerTab();
    }
  });

  document.getElementById('planner-copy-last-btn').addEventListener('click', async () => {
    const targetMonth = document.getElementById('planner-month-input').value || currentMonth;
    if (!confirm(`Copy last month's planned tasks into ${targetMonth}? Existing tasks will not be duplicated.`)) return;
    try {
      const res = await ETMS.apiRequest('/admin/tasks/planner/copy-last-month', {
        method: 'POST',
        body: { targetMonth },
      });
      ETMS.showToast(res.message || 'Copied last month plan!', 'success');
      loadPlannerTab();
      loadDailySummaryBanner();
    } catch (err) {
      ETMS.showToast(err.message, 'error');
    }
  });

  await loadEmployees();
  refreshCurrentView();

  // Deep link from notification click (?taskId=...)
  const params = new URLSearchParams(window.location.search);
  if (params.get('taskId')) {
    openAdminTaskDetail(params.get('taskId'));
  }
})();
