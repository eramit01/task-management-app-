(() => {
  let activeTaskId = null;
  let onTaskUpdatedCallback = null;

  function renderTaskCard(task) {
    const cardCls = task.status === 'completed'
      ? 'is-completed'
      : task.isOverdue
      ? 'is-overdue'
      : task.isUrgent || task.priority === 'urgent'
      ? 'is-urgent'
      : '';
    const fillCls = task.isOverdue ? 'overdue' : task.isUrgent ? 'urgent' : '';
    const dateRange =
      task.startDate === task.dueDate
        ? `Due ${ETMS.formatDateReadable(task.dueDate)}`
        : `${ETMS.formatDateReadable(task.startDate)} → ${ETMS.formatDateReadable(task.dueDate)}`;
    const overdueTag = task.isOverdue
      ? `<span class="badge badge-red">${task.overdueDays}d overdue</span>`
      : '';
    const multiDayTag = task.isMultiDay
      ? `<span class="badge badge-gray">Multi-day</span>`
      : '';

    return `
      <div class="task-card ${cardCls}" data-open-task="${ETMS.escapeHtml(task._id)}">
        <div class="task-card-top">
          <div class="task-card-title">${ETMS.escapeHtml(task.title)}</div>
          <div class="flex gap-1" style="flex-wrap:wrap;justify-content:flex-end;">
            ${ETMS.priorityBadge(task.priority, task.isUrgent)}
            ${ETMS.statusBadge(task.effectiveStatus || task.status)}
          </div>
        </div>
        <div class="task-card-meta">
          <span>📅 ${ETMS.escapeHtml(dateRange)}</span>
          ${overdueTag}
          ${multiDayTag}
          ${(task.attachments || []).length ? `<span>📎 ${task.attachments.length} file(s)</span>` : ''}
          ${(task.proofOfWork || []).length ? `<span>✅ ${task.proofOfWork.length} proof(s)</span>` : ''}
          ${(task.comments || []).length ? `<span>💬 ${task.comments.length}</span>` : ''}
        </div>
        <div class="task-progress-row">
          <div class="task-progress-track">
            <div class="task-progress-fill ${fillCls}" style="width:${Number(task.progress) || 0}%;"></div>
          </div>
          <span class="text-xs" style="font-weight:700;min-width:34px;text-align:right;">${Number(task.progress) || 0}%</span>
        </div>
        ${
          task.isOverdue && !task.delayReason
            ? `<div class="task-delay-alert">Overdue — tap to update progress or provide a delay reason.</div>`
            : task.delayReason
            ? `<div class="task-delay-alert" style="background:var(--secondary-bg);border-color:var(--secondary-border);color:var(--secondary);">Delay reason: ${ETMS.escapeHtml(task.delayReason)}</div>`
            : ''
        }
      </div>
    `;
  }

  function ensureDetailModal() {
    if (document.getElementById('emp-task-modal')) return;
    const el = document.createElement('div');
    el.id = 'emp-task-modal';
    el.className = 'modal-backdrop';
    el.innerHTML = `
      <div class="modal modal-lg">
        <div class="modal-header">
          <div>
            <h3 class="card-title" id="emp-task-modal-title" style="margin-bottom:2px;">Task Details</h3>
            <div class="text-xs text-muted" id="emp-task-modal-dates"></div>
          </div>
          <button type="button" class="modal-close" onclick="document.getElementById('emp-task-modal').classList.remove('open')">×</button>
        </div>
        <div id="emp-task-modal-body">Loading...</div>
      </div>
    `;
    el.addEventListener('click', (e) => {
      if (e.target === el) el.classList.remove('open');
    });
    document.body.appendChild(el);
  }

  async function openTaskDetail(taskId) {
    ensureDetailModal();
    activeTaskId = taskId;
    const modal = document.getElementById('emp-task-modal');
    const bodyEl = document.getElementById('emp-task-modal-body');
    const titleEl = document.getElementById('emp-task-modal-title');
    const datesEl = document.getElementById('emp-task-modal-dates');

    modal.classList.add('open');
    bodyEl.innerHTML = '<p class="text-muted">Loading task details...</p>';

    try {
      const res = await ETMS.apiRequest(`/tasks/${taskId}`);
      const t = res.task;
      titleEl.textContent = t.title;
      datesEl.textContent = `Start: ${ETMS.formatDateReadable(t.startDate)} • Due: ${ETMS.formatDateReadable(t.dueDate)}${t.assignedBy?.name ? ` • By ${t.assignedBy.name}` : ''}`;
      renderTaskDetailBody(t);
    } catch (err) {
      bodyEl.innerHTML = `<p class="text-danger">${ETMS.escapeHtml(err.message)}</p>`;
    }
  }

  function renderTaskDetailBody(t) {
    const bodyEl = document.getElementById('emp-task-modal-body');
    const attachmentsHtml =
      (t.attachments || []).length > 0
        ? `<div class="file-chip-list">${t.attachments
            .map(
              (f) =>
                `<a class="file-chip" href="${ETMS.API_BASE}/tasks/${encodeURIComponent(t._id)}/files/${encodeURIComponent(f.fileId)}" target="_blank" rel="noopener">📎 ${ETMS.escapeHtml(f.originalName)} (${ETMS.formatFileSize(f.size)})</a>`
            )
            .join('')}</div>`
        : '<div class="text-xs text-muted">No attachments from admin.</div>';

    const proofsHtml =
      (t.proofOfWork || []).length > 0
        ? `<div class="file-chip-list">${t.proofOfWork
            .map(
              (f) =>
                `<a class="file-chip" href="${ETMS.API_BASE}/tasks/${encodeURIComponent(t._id)}/files/${encodeURIComponent(f.fileId)}" target="_blank" rel="noopener">✅ ${ETMS.escapeHtml(f.originalName)}${f.note ? ` — ${ETMS.escapeHtml(f.note)}` : ''}</a>`
            )
            .join('')}</div>`
        : '<div class="text-xs text-muted">No proof of work uploaded yet.</div>';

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
      <div class="flex gap-2 flex-wrap mb-3">
        ${ETMS.priorityBadge(t.priority, t.isUrgent)}
        ${ETMS.statusBadge(t.effectiveStatus || t.status)}
        ${t.isOverdue ? `<span class="badge badge-red">${t.overdueDays} day(s) overdue</span>` : ''}
        ${t.isMultiDay ? `<span class="badge badge-gray">Multi-day task</span>` : ''}
      </div>

      ${t.description ? `<p class="text-sm mb-3" style="white-space:pre-wrap;color:var(--text-secondary);">${ETMS.escapeHtml(t.description)}</p>` : ''}

      <div class="mb-3">
        <div class="form-label">Admin Attachments</div>
        ${attachmentsHtml}
      </div>

      <form id="emp-task-update-form" class="card" style="padding:14px;background:var(--surface-subtle);margin-bottom:14px;">
        <div class="grid grid-2 mb-2">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label" for="emp-task-status">Status</label>
            <select id="emp-task-status" class="form-control">
              <option value="pending" ${t.status === 'pending' ? 'selected' : ''}>Pending</option>
              <option value="in_progress" ${t.status === 'in_progress' ? 'selected' : ''}>In Progress</option>
              <option value="completed" ${t.status === 'completed' ? 'selected' : ''}>Completed</option>
            </select>
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label" for="emp-task-progress">Progress: <strong id="emp-task-progress-val">${Number(t.progress) || 0}%</strong></label>
            <input type="range" id="emp-task-progress" min="0" max="100" step="5" value="${Number(t.progress) || 0}" style="width:100%;accent-color:var(--primary);margin-top:8px;" />
          </div>
        </div>

        <div class="form-group" style="margin-top:10px;margin-bottom:10px;">
          <label class="form-label" for="emp-task-delay">
            Delay Reason ${t.isOverdue ? '<span style="color:var(--danger);">(Recommended — Task is Overdue)</span>' : '(Optional if delayed)'}
          </label>
          <textarea id="emp-task-delay" class="form-control" rows="2" placeholder="Explain if this task is delayed...">${ETMS.escapeHtml(t.delayReason || '')}</textarea>
        </div>

        <div class="flex gap-2" style="justify-content:flex-end;">
          <button type="submit" class="btn btn-primary btn-sm" id="emp-task-save-btn">Save Progress</button>
        </div>
      </form>

      <div class="card" style="padding:14px;margin-bottom:14px;">
        <div class="form-label">Proof of Work</div>
        ${proofsHtml}
        <form id="emp-proof-form" style="margin-top:10px;">
          <div class="grid grid-2">
            <input type="file" id="emp-proof-files" class="form-control" multiple accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.ppt,.pptx,.zip" />
            <input type="text" id="emp-proof-note" class="form-control" placeholder="Short note (optional)" />
          </div>
          <div style="margin-top:8px;text-align:right;">
            <button type="submit" class="btn btn-secondary btn-sm" id="emp-proof-btn">Upload Proof</button>
          </div>
        </form>
      </div>

      <div class="card" style="padding:14px;">
        <div class="form-label">Comments</div>
        ${commentsHtml}
        <form id="emp-comment-form" class="flex gap-2">
          <input type="text" id="emp-comment-input" class="form-control" placeholder="Write a comment or update..." required />
          <button type="submit" class="btn btn-outline btn-sm">Send</button>
        </form>
      </div>
    `;

    const rangeEl = document.getElementById('emp-task-progress');
    const valEl = document.getElementById('emp-task-progress-val');
    const statusEl = document.getElementById('emp-task-status');

    rangeEl.addEventListener('input', () => {
      const v = Number(rangeEl.value);
      valEl.textContent = `${v}%`;
      if (v === 100) statusEl.value = 'completed';
      else if (v > 0 && statusEl.value === 'pending') statusEl.value = 'in_progress';
    });

    statusEl.addEventListener('change', () => {
      if (statusEl.value === 'completed') {
        rangeEl.value = '100';
        valEl.textContent = '100%';
      } else if (statusEl.value === 'pending') {
        rangeEl.value = '0';
        valEl.textContent = '0%';
      }
    });

    document.getElementById('emp-task-update-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('emp-task-save-btn');
      btn.disabled = true;
      btn.textContent = 'Saving...';
      try {
        const res = await ETMS.apiRequest(`/tasks/${t._id}`, {
          method: 'PATCH',
          body: {
            status: statusEl.value,
            progress: Number(rangeEl.value),
            delayReason: document.getElementById('emp-task-delay').value.trim(),
          },
        });
        ETMS.showToast('Task updated!', 'success');
        renderTaskDetailBody(res.task);
        if (onTaskUpdatedCallback) onTaskUpdatedCallback();
      } catch (err) {
        ETMS.showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Save Progress';
      }
    });

    document.getElementById('emp-proof-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fileInput = document.getElementById('emp-proof-files');
      if (!fileInput.files || fileInput.files.length === 0) {
        ETMS.showToast('Please select a file to upload.', 'error');
        return;
      }
      const btn = document.getElementById('emp-proof-btn');
      btn.disabled = true;
      btn.textContent = 'Uploading...';
      try {
        const fd = new FormData();
        for (const f of fileInput.files) fd.append('files', f);
        fd.append('note', document.getElementById('emp-proof-note').value.trim());
        const res = await ETMS.apiRequest(`/tasks/${t._id}/proof`, { method: 'POST', body: fd });
        ETMS.showToast('Proof of work uploaded!', 'success');
        renderTaskDetailBody(res.task);
        if (onTaskUpdatedCallback) onTaskUpdatedCallback();
      } catch (err) {
        ETMS.showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Upload Proof';
      }
    });

    document.getElementById('emp-comment-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('emp-comment-input');
      const text = input.value.trim();
      if (!text) return;
      try {
        const res = await ETMS.apiRequest(`/tasks/${t._id}/comments`, {
          method: 'POST',
          body: { text },
        });
        ETMS.showToast('Comment added.', 'success');
        renderTaskDetailBody(res.task);
        if (onTaskUpdatedCallback) onTaskUpdatedCallback();
      } catch (err) {
        ETMS.showToast(err.message, 'error');
      }
    });
  }

  function bindTaskClicks(container) {
    container.querySelectorAll('[data-open-task]').forEach((card) => {
      card.addEventListener('click', () => openTaskDetail(card.dataset.openTask));
    });
  }

  async function renderTodayTasksInto(containerId, { onRefresh } = {}) {
    const container = document.getElementById(containerId);
    if (!container) return;
    if (onRefresh) onTaskUpdatedCallback = onRefresh;

    try {
      const data = await ETMS.apiRequest('/tasks/today');
      const { overdue = [], urgent = [], today = [], completedToday = [], counts = {} } = data;

      const summaryPills = `
        <div class="flex gap-2 flex-wrap mb-3">
          <span class="badge badge-red">Overdue: ${counts.overdue || 0}</span>
          <span class="badge badge-gold">Urgent: ${counts.urgent || 0}</span>
          <span class="badge badge-blue">Today: ${counts.today || 0}</span>
          <span class="badge badge-green">Done Today: ${counts.completedToday || 0}</span>
        </div>
      `;

      if (overdue.length === 0 && urgent.length === 0 && today.length === 0 && completedToday.length === 0) {
        container.innerHTML = `
          ${summaryPills}
          <div class="empty-state">No tasks scheduled for today! Check <strong>Upcoming</strong> for future tasks.</div>
        `;
        return;
      }

      let html = summaryPills;

      if (overdue.length > 0) {
        html += `
          <div class="task-section-header">
            <span class="task-section-title overdue">⚠ Overdue Tasks (${overdue.length})</span>
          </div>
          <div class="task-card-list">${overdue.map(renderTaskCard).join('')}</div>
        `;
      }

      if (urgent.length > 0) {
        html += `
          <div class="task-section-header">
            <span class="task-section-title urgent">🔥 Urgent &amp; New Tasks (${urgent.length})</span>
          </div>
          <div class="task-card-list">${urgent.map(renderTaskCard).join('')}</div>
        `;
      }

      if (today.length > 0) {
        html += `
          <div class="task-section-header">
            <span class="task-section-title today">📋 Today's Tasks (${today.length})</span>
          </div>
          <div class="task-card-list">${today.map(renderTaskCard).join('')}</div>
        `;
      }

      if (completedToday.length > 0) {
        html += `
          <div class="task-section-header">
            <span class="task-section-title completed">✓ Completed Today (${completedToday.length})</span>
          </div>
          <div class="task-card-list">${completedToday.map(renderTaskCard).join('')}</div>
        `;
      }

      container.innerHTML = html;
      bindTaskClicks(container);
    } catch (err) {
      container.innerHTML = `<p class="text-danger">${ETMS.escapeHtml(err.message)}</p>`;
    }
  }

  async function renderUpcomingTasksInto(containerId, { range = 'week', month = '' } = {}) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = '<p class="text-muted">Loading upcoming tasks...</p>';
    try {
      const qs = new URLSearchParams({ range });
      if (range === 'month' && month) qs.set('month', month);
      const data = await ETMS.apiRequest(`/tasks/upcoming?${qs.toString()}`);
      const tasks = data.tasks || [];

      if (tasks.length === 0) {
        container.innerHTML = `<div class="empty-state">No tasks scheduled for this ${range === 'week' ? 'week' : 'month'}.</div>`;
        return;
      }

      // Group by startDate for clean chronological reading
      const groups = new Map();
      for (const t of tasks) {
        if (!groups.has(t.startDate)) groups.set(t.startDate, []);
        groups.get(t.startDate).push(t);
      }

      let html = '';
      for (const [dateStr, items] of groups.entries()) {
        html += `
          <div class="task-section-header">
            <span class="task-section-title today">📅 ${ETMS.formatDateReadable(dateStr)}</span>
            <span class="text-xs text-muted">${items.length} task(s)</span>
          </div>
          <div class="task-card-list">${items.map(renderTaskCard).join('')}</div>
        `;
      }

      container.innerHTML = html;
      bindTaskClicks(container);
    } catch (err) {
      container.innerHTML = `<p class="text-danger">${ETMS.escapeHtml(err.message)}</p>`;
    }
  }

  function checkDeepLinkTask() {
    const params = new URLSearchParams(window.location.search);
    const taskId = params.get('taskId');
    if (taskId) {
      openTaskDetail(taskId);
    }
  }

  window.EmployeeTasks = {
    renderTodayTasksInto,
    renderUpcomingTasksInto,
    openTaskDetail,
    checkDeepLinkTask,
    setOnUpdated(fn) {
      onTaskUpdatedCallback = fn;
    },
  };
})();
