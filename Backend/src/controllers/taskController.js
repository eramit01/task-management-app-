const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Task = require('../models/Task');
const Employee = require('../models/Employee');
const { UPLOAD_DIR, mapUploadedFiles } = require('../middleware/upload');
const { getOfficeSettingsDoc } = require('../services/settingsService');
const {
  DEFAULT_TZ,
  getDateStringInTZ,
  isValidDateString,
  addDaysToDateString,
  getMonthDateRange,
  diffDays,
} = require('../utils/dateUtils');
const { logAudit } = require('../utils/auditLogger');
const { parseVoiceTaskCommand } = require('../services/voiceTaskParserService');

// Optional notification hook (wired in Step 3)
let notificationHooks = null;
function setNotificationHooks(hooks) {
  notificationHooks = hooks;
}

async function getTodayIST() {
  try {
    const settings = await getOfficeSettingsDoc();
    return getDateStringInTZ(new Date(), settings.timezone || DEFAULT_TZ);
  } catch {
    return getDateStringInTZ(new Date(), DEFAULT_TZ);
  }
}

function enrichTask(taskDoc, todayIST) {
  const task = taskDoc && typeof taskDoc.toObject === 'function' ? taskDoc.toObject() : { ...taskDoc };
  const isOpen = task.status === 'pending' || task.status === 'in_progress';
  const isOverdue = Boolean(isOpen && task.dueDate < todayIST);
  const isFuture = Boolean(task.startDate > todayIST);
  const isActiveToday = Boolean(isOpen && task.startDate <= todayIST);
  const isMultiDay = Boolean(task.dueDate > task.startDate);
  const overdueDays = isOverdue ? diffDays(task.dueDate, todayIST) : 0;

  return {
    ...task,
    isOverdue,
    isFuture,
    isActiveToday,
    isMultiDay,
    overdueDays,
    effectiveStatus: isOverdue ? 'overdue' : task.status,
  };
}

function parseAssigneesInput(body) {
  let raw = body?.assignees ?? body?.assignedTo;
  if (!raw) return [];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        raw = JSON.parse(trimmed);
      } catch {
        raw = trimmed.split(',');
      }
    } else {
      raw = trimmed.split(',');
    }
  }
  if (!Array.isArray(raw)) raw = [raw];
  return [...new Set(raw.map((id) => String(id || '').trim()).filter(Boolean))];
}

function parseBool(val) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') return ['true', '1', 'yes', 'on'].includes(val.toLowerCase());
  return Boolean(val);
}

// ==================== ADMIN CONTROLLERS ====================

async function adminCreateTask(req, res, next) {
  try {
    const todayIST = await getTodayIST();
    const { title, description = '', priority = 'medium', startDate, dueDate } = req.body || {};
    const isUrgent = parseBool(req.body?.isUrgent) || priority === 'urgent';
    const normalizedPriority = isUrgent ? 'urgent' : ['low', 'medium', 'high', 'urgent'].includes(priority) ? priority : 'medium';

    if (!title || !String(title).trim()) {
      return res.status(400).json({ success: false, message: 'Task title is required.' });
    }

    const finalStartDate = startDate || todayIST;
    const finalDueDate = dueDate || finalStartDate;

    if (!isValidDateString(finalStartDate) || !isValidDateString(finalDueDate)) {
      return res.status(400).json({ success: false, message: 'Valid startDate and dueDate (YYYY-MM-DD) are required.' });
    }
    if (finalDueDate < finalStartDate) {
      return res.status(400).json({ success: false, message: 'Due date cannot be before start date.' });
    }

    const assigneeIds = parseAssigneesInput(req.body);
    if (assigneeIds.length === 0) {
      return res.status(400).json({ success: false, message: 'Select at least one employee to assign this task.' });
    }

    const invalidIds = assigneeIds.filter((id) => !mongoose.Types.ObjectId.isValid(id));
    if (invalidIds.length > 0) {
      return res.status(400).json({ success: false, message: 'One or more employee IDs are invalid.' });
    }

    const employees = await Employee.find({ _id: { $in: assigneeIds }, status: 'active' }).lean();
    if (employees.length === 0) {
      return res.status(404).json({ success: false, message: 'No active employees found for the selected assignees.' });
    }

    const uploadedAttachments = mapUploadedFiles(req.files, req.user);
    const groupId = employees.length > 1 ? crypto.randomUUID() : null;
    const planMonth = finalStartDate.slice(0, 7);

    const createdTasks = [];
    for (const emp of employees) {
      const task = await Task.create({
        title: String(title).trim(),
        description: String(description || '').trim(),
        priority: normalizedPriority,
        isUrgent,
        assignedTo: emp._id,
        assignedBy: req.user.id,
        groupId,
        startDate: finalStartDate,
        dueDate: finalDueDate,
        planMonth,
        status: 'pending',
        progress: 0,
        attachments: uploadedAttachments.map((a) => ({ ...a })),
      });
      createdTasks.push(task);
    }

    await logAudit({
      req,
      actorId: req.user.id,
      actorRole: 'super_admin',
      actorName: req.user.name,
      action: isUrgent ? 'URGENT_TASK_CREATED' : 'TASK_CREATED',
      targetCollection: 'planned_tasks',
      targetId: createdTasks[0]?._id,
      newValue: {
        title: String(title).trim(),
        assigneeCount: createdTasks.length,
        startDate: finalStartDate,
        dueDate: finalDueDate,
        priority: normalizedPriority,
      },
    });

    if (notificationHooks?.notifyTaskAssigned) {
      await Promise.all(
        createdTasks.map((t) =>
          notificationHooks.notifyTaskAssigned({ task: t, adminName: req.user.name, isUrgent }).catch(() => {})
        )
      );
    }

    const populated = await Task.find({ _id: { $in: createdTasks.map((t) => t._id) } })
      .populate('assignedTo', 'name employeeNumber department designation')
      .populate('assignedBy', 'name email')
      .lean();

    return res.status(201).json({
      success: true,
      message:
        populated.length === 1
          ? 'Task created and assigned successfully.'
          : `Task assigned to ${populated.length} employees successfully.`,
      tasks: populated.map((t) => enrichTask(t, todayIST)),
      task: enrichTask(populated[0], todayIST),
    });
  } catch (err) {
    return next(err);
  }
}

async function adminListTasks(req, res, next) {
  try {
    const todayIST = await getTodayIST();
    const { month, startDate, endDate, employeeId, status, priority, isUrgent, search } = req.query;

    const query = {};
    if (employeeId && mongoose.Types.ObjectId.isValid(employeeId)) {
      query.assignedTo = employeeId;
    }
    if (priority && ['low', 'medium', 'high', 'urgent'].includes(priority)) {
      query.priority = priority;
    }
    if (isUrgent === 'true') {
      query.isUrgent = true;
    }
    if (month && /^\d{4}-\d{2}$/.test(month)) {
      const { startDate: mStart, endDate: mEnd } = getMonthDateRange(month);
      // Include any task overlapping the month
      query.$or = [
        { startDate: { $lte: mEnd }, dueDate: { $gte: mStart } },
        { planMonth: month },
      ];
    } else if (startDate || endDate) {
      if (startDate && endDate) {
        query.startDate = { $lte: endDate };
        query.dueDate = { $gte: startDate };
      } else if (startDate) {
        query.dueDate = { $gte: startDate };
      } else if (endDate) {
        query.startDate = { $lte: endDate };
      }
    }

    if (status === 'overdue') {
      query.status = { $in: ['pending', 'in_progress'] };
      query.dueDate = { ...(query.dueDate || {}), $lt: todayIST };
    } else if (status && ['pending', 'in_progress', 'completed', 'cancelled'].includes(status)) {
      query.status = status;
    }

    if (search && String(search).trim()) {
      const rx = new RegExp(String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$and = [...(query.$and || []), { $or: [{ title: rx }, { description: rx }] }];
    }

    const tasks = await Task.find(query)
      .populate('assignedTo', 'name employeeNumber department designation')
      .populate('assignedBy', 'name email')
      .sort({ isUrgent: -1, dueDate: 1, createdAt: -1 })
      .limit(500)
      .lean();

    return res.json({
      success: true,
      todayIST,
      tasks: tasks.map((t) => enrichTask(t, todayIST)),
    });
  } catch (err) {
    return next(err);
  }
}

async function adminGetTask(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid task ID.' });
    }
    const todayIST = await getTodayIST();
    const task = await Task.findById(id)
      .populate('assignedTo', 'name employeeNumber department designation')
      .populate('assignedBy', 'name email')
      .lean();

    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    return res.json({ success: true, todayIST, task: enrichTask(task, todayIST) });
  } catch (err) {
    return next(err);
  }
}

async function adminUpdateTask(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid task ID.' });
    }

    const task = await Task.findById(id);
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    const oldSnapshot = {
      title: task.title,
      priority: task.priority,
      startDate: task.startDate,
      dueDate: task.dueDate,
      status: task.status,
      assignedTo: task.assignedTo,
    };

    const { title, description, priority, startDate, dueDate, status, progress, removeAttachmentIds } = req.body || {};

    if (title !== undefined) {
      if (!String(title).trim()) {
        return res.status(400).json({ success: false, message: 'Title cannot be empty.' });
      }
      task.title = String(title).trim();
    }
    if (description !== undefined) task.description = String(description).trim();

    if (req.body?.isUrgent !== undefined) {
      task.isUrgent = parseBool(req.body.isUrgent);
    }
    if (priority !== undefined && ['low', 'medium', 'high', 'urgent'].includes(priority)) {
      task.priority = priority;
      if (priority === 'urgent') task.isUrgent = true;
    } else if (task.isUrgent && task.priority !== 'urgent') {
      task.priority = 'urgent';
    }

    const nextStart = startDate !== undefined ? startDate : task.startDate;
    const nextDue = dueDate !== undefined ? dueDate : task.dueDate;
    if (!isValidDateString(nextStart) || !isValidDateString(nextDue)) {
      return res.status(400).json({ success: false, message: 'Invalid startDate or dueDate format (YYYY-MM-DD).' });
    }
    if (nextDue < nextStart) {
      return res.status(400).json({ success: false, message: 'Due date cannot be before start date.' });
    }
    task.startDate = nextStart;
    task.dueDate = nextDue;
    task.planMonth = nextStart.slice(0, 7);

    const todayIST = await getTodayIST();
    if (status !== undefined && ['pending', 'in_progress', 'completed', 'cancelled'].includes(status)) {
      task.status = status;
      if (status === 'completed') {
        task.progress = 100;
        task.completedAt = task.completedAt || new Date();
        task.completedDateIST = task.completedDateIST || todayIST;
      } else if (status === 'pending' || status === 'in_progress') {
        task.completedAt = null;
        task.completedDateIST = null;
      }
    }

    if (progress !== undefined && progress !== '') {
      const num = Math.min(100, Math.max(0, Math.round(Number(progress))));
      if (Number.isFinite(num)) {
        task.progress = num;
      }
    }

    if (removeAttachmentIds) {
      const toRemove = Array.isArray(removeAttachmentIds)
        ? removeAttachmentIds
        : String(removeAttachmentIds).split(',').map((s) => s.trim());
      task.attachments = (task.attachments || []).filter((a) => !toRemove.includes(a.fileId));
    }

    const newFiles = mapUploadedFiles(req.files, req.user);
    if (newFiles.length > 0) {
      task.attachments.push(...newFiles);
    }

    await task.save();

    await logAudit({
      req,
      actorId: req.user.id,
      actorRole: 'super_admin',
      actorName: req.user.name,
      action: 'TASK_UPDATED',
      targetCollection: 'planned_tasks',
      targetId: task._id,
      oldValue: oldSnapshot,
      newValue: {
        title: task.title,
        priority: task.priority,
        startDate: task.startDate,
        dueDate: task.dueDate,
        status: task.status,
      },
    });

    if (notificationHooks?.notifyTaskUpdated) {
      await notificationHooks.notifyTaskUpdated({ task, adminName: req.user.name }).catch(() => {});
    }

    const populated = await Task.findById(task._id)
      .populate('assignedTo', 'name employeeNumber department designation')
      .populate('assignedBy', 'name email')
      .lean();

    return res.json({
      success: true,
      message: 'Task updated successfully.',
      task: enrichTask(populated, todayIST),
    });
  } catch (err) {
    return next(err);
  }
}

async function adminReassignTask(req, res, next) {
  try {
    const { id } = req.params;
    const { assignedTo, reason = '' } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(assignedTo)) {
      return res.status(400).json({ success: false, message: 'Valid task ID and target employee ID are required.' });
    }

    const [task, targetEmp] = await Promise.all([
      Task.findById(id),
      Employee.findOne({ _id: assignedTo, status: 'active' }).lean(),
    ]);

    if (!task) return res.status(404).json({ success: false, message: 'Task not found.' });
    if (!targetEmp) return res.status(404).json({ success: false, message: 'Target active employee not found.' });

    const previousAssigneeId = task.assignedTo;
    if (previousAssigneeId.toString() === targetEmp._id.toString()) {
      return res.status(400).json({ success: false, message: 'Task is already assigned to this employee.' });
    }

    task.assignedTo = targetEmp._id;
    if (reason && String(reason).trim()) {
      task.comments.push({
        authorId: req.user.id,
        authorRole: 'super_admin',
        authorName: req.user.name,
        text: `Reassigned to ${targetEmp.name} (${targetEmp.employeeNumber}): ${String(reason).trim()}`,
      });
    }
    await task.save();

    await logAudit({
      req,
      actorId: req.user.id,
      actorRole: 'super_admin',
      actorName: req.user.name,
      action: 'TASK_REASSIGNED',
      targetCollection: 'planned_tasks',
      targetId: task._id,
      oldValue: { assignedTo: previousAssigneeId },
      newValue: { assignedTo: targetEmp._id },
      reason: String(reason || '').trim(),
    });

    if (notificationHooks?.notifyTaskReassigned) {
      await notificationHooks
        .notifyTaskReassigned({ task, previousAssigneeId, adminName: req.user.name })
        .catch(() => {});
    }

    const todayIST = await getTodayIST();
    const populated = await Task.findById(task._id)
      .populate('assignedTo', 'name employeeNumber department designation')
      .populate('assignedBy', 'name email')
      .lean();

    return res.json({
      success: true,
      message: `Task reassigned to ${targetEmp.name}.`,
      task: enrichTask(populated, todayIST),
    });
  } catch (err) {
    return next(err);
  }
}

async function adminCancelTask(req, res, next) {
  try {
    const { id } = req.params;
    const { reason = '' } = req.body || {};
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid task ID.' });
    }

    const task = await Task.findById(id);
    if (!task) return res.status(404).json({ success: false, message: 'Task not found.' });

    task.status = 'cancelled';
    task.cancelledAt = new Date();
    task.cancelReason = String(reason || '').trim();
    await task.save();

    await logAudit({
      req,
      actorId: req.user.id,
      actorRole: 'super_admin',
      actorName: req.user.name,
      action: 'TASK_CANCELLED',
      targetCollection: 'planned_tasks',
      targetId: task._id,
      reason: task.cancelReason,
    });

    if (notificationHooks?.notifyTaskCancelled) {
      await notificationHooks.notifyTaskCancelled({ task, adminName: req.user.name }).catch(() => {});
    }

    const todayIST = await getTodayIST();
    return res.json({
      success: true,
      message: 'Task cancelled.',
      task: enrichTask(task, todayIST),
    });
  } catch (err) {
    return next(err);
  }
}

async function adminAddComment(req, res, next) {
  try {
    const { id } = req.params;
    const text = String(req.body?.text || '').trim();
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid task ID.' });
    }
    if (!text) {
      return res.status(400).json({ success: false, message: 'Comment text is required.' });
    }

    const task = await Task.findById(id);
    if (!task) return res.status(404).json({ success: false, message: 'Task not found.' });

    task.comments.push({
      authorId: req.user.id,
      authorRole: 'super_admin',
      authorName: req.user.name,
      text,
    });
    await task.save();

    const todayIST = await getTodayIST();
    const populated = await Task.findById(task._id)
      .populate('assignedTo', 'name employeeNumber department designation')
      .populate('assignedBy', 'name email')
      .lean();

    return res.json({
      success: true,
      message: 'Comment added.',
      task: enrichTask(populated, todayIST),
    });
  } catch (err) {
    return next(err);
  }
}

async function adminGetTaskDashboard(req, res, next) {
  try {
    const todayIST = await getTodayIST();
    const month = req.query.month && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : todayIST.slice(0, 7);
    const { employeeId, priority, status } = req.query;
    const { startDate: mStart, endDate: mEnd } = getMonthDateRange(month);

    const baseQuery = {
      status: { $ne: 'cancelled' },
      $or: [
        { startDate: { $lte: mEnd }, dueDate: { $gte: mStart } },
        { planMonth: month },
      ],
    };
    if (employeeId && mongoose.Types.ObjectId.isValid(employeeId)) {
      baseQuery.assignedTo = employeeId;
    }
    if (priority && ['low', 'medium', 'high', 'urgent'].includes(priority)) {
      baseQuery.priority = priority;
    }

    const [employees, monthTasks, allOpenOverdueCount] = await Promise.all([
      Employee.find({ status: 'active' }).select('employeeNumber name department designation').sort({ employeeNumber: 1 }).lean(),
      Task.find(baseQuery)
        .populate('assignedTo', 'name employeeNumber department designation')
        .sort({ isUrgent: -1, dueDate: 1 })
        .lean(),
      Task.countDocuments({ status: { $in: ['pending', 'in_progress'] }, dueDate: { $lt: todayIST } }),
    ]);

    let enriched = monthTasks.map((t) => enrichTask(t, todayIST));
    if (status === 'overdue') {
      enriched = enriched.filter((t) => t.isOverdue);
    } else if (status && ['pending', 'in_progress', 'completed'].includes(status)) {
      enriched = enriched.filter((t) => t.status === status);
    }

    const summary = {
      total: enriched.length,
      pending: 0,
      inProgress: 0,
      completed: 0,
      overdue: 0,
      urgentOpen: 0,
      completionRate: 0,
      allTimeOverdue: allOpenOverdueCount,
    };

    const empMap = new Map();
    for (const emp of employees) {
      if (employeeId && emp._id.toString() !== employeeId) continue;
      empMap.set(emp._id.toString(), {
        employeeId: emp._id,
        employeeNumber: emp.employeeNumber,
        name: emp.name,
        department: emp.department || '',
        total: 0,
        pending: 0,
        inProgress: 0,
        completed: 0,
        overdue: 0,
        avgProgress: 0,
        _progressSum: 0,
      });
    }

    for (const t of enriched) {
      if (t.status === 'completed') summary.completed += 1;
      else if (t.status === 'in_progress') summary.inProgress += 1;
      else if (t.status === 'pending') summary.pending += 1;
      if (t.isOverdue) summary.overdue += 1;
      if (t.isUrgent && t.status !== 'completed') summary.urgentOpen += 1;

      const empIdStr = String(t.assignedTo?._id || t.assignedTo);
      if (!empMap.has(empIdStr) && t.assignedTo) {
        empMap.set(empIdStr, {
          employeeId: t.assignedTo._id,
          employeeNumber: t.assignedTo.employeeNumber || '',
          name: t.assignedTo.name || 'Employee',
          department: t.assignedTo.department || '',
          total: 0,
          pending: 0,
          inProgress: 0,
          completed: 0,
          overdue: 0,
          avgProgress: 0,
          _progressSum: 0,
        });
      }
      const row = empMap.get(empIdStr);
      if (row) {
        row.total += 1;
        if (t.status === 'completed') row.completed += 1;
        else if (t.status === 'in_progress') row.inProgress += 1;
        else if (t.status === 'pending') row.pending += 1;
        if (t.isOverdue) row.overdue += 1;
        row._progressSum += Number(t.progress || 0);
      }
    }

    summary.completionRate = summary.total > 0 ? Math.round((summary.completed / summary.total) * 100) : 0;

    const byEmployee = [...empMap.values()].map((row) => ({
      employeeId: row.employeeId,
      employeeNumber: row.employeeNumber,
      name: row.name,
      department: row.department,
      total: row.total,
      pending: row.pending,
      inProgress: row.inProgress,
      completed: row.completed,
      overdue: row.overdue,
      completionRate: row.total > 0 ? Math.round((row.completed / row.total) * 100) : 0,
      avgProgress: row.total > 0 ? Math.round(row._progressSum / row.total) : 0,
    }));

    return res.json({
      success: true,
      todayIST,
      month,
      summary,
      byEmployee,
      tasks: enriched,
    });
  } catch (err) {
    return next(err);
  }
}

// ==================== EMPLOYEE CONTROLLERS ====================

async function employeeGetTodayTasks(req, res, next) {
  try {
    const todayIST = await getTodayIST();
    const empId = req.user.id;

    // Fetch all open tasks starting on or before today, plus tasks completed today
    const [openTasks, completedTodayTasks] = await Promise.all([
      Task.find({
        assignedTo: empId,
        status: { $in: ['pending', 'in_progress'] },
        startDate: { $lte: todayIST },
      })
        .populate('assignedBy', 'name')
        .sort({ isUrgent: -1, dueDate: 1, createdAt: -1 })
        .lean(),
      Task.find({
        assignedTo: empId,
        status: 'completed',
        completedDateIST: todayIST,
      })
        .populate('assignedBy', 'name')
        .sort({ completedAt: -1 })
        .lean(),
    ]);

    const enrichedOpen = openTasks.map((t) => enrichTask(t, todayIST));
    const overdue = enrichedOpen.filter((t) => t.isOverdue);
    const urgent = enrichedOpen.filter((t) => !t.isOverdue && (t.isUrgent || t.priority === 'urgent'));
    const today = enrichedOpen.filter((t) => !t.isOverdue && !(t.isUrgent || t.priority === 'urgent'));
    const completedToday = completedTodayTasks.map((t) => enrichTask(t, todayIST));

    return res.json({
      success: true,
      todayIST,
      overdue,
      urgent,
      today,
      completedToday,
      counts: {
        overdue: overdue.length,
        urgent: urgent.length,
        today: today.length,
        totalActive: enrichedOpen.length,
        completedToday: completedToday.length,
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function employeeGetUpcomingTasks(req, res, next) {
  try {
    const todayIST = await getTodayIST();
    const range = req.query.range === 'month' ? 'month' : 'week';
    const month = req.query.month && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : todayIST.slice(0, 7);
    const empId = req.user.id;

    let windowStart;
    let windowEnd;
    if (range === 'week') {
      windowStart = addDaysToDateString(todayIST, 1);
      windowEnd = addDaysToDateString(todayIST, 7);
    } else {
      const { startDate: mStart, endDate: mEnd } = getMonthDateRange(month);
      windowStart = mStart;
      windowEnd = mEnd;
    }

    const tasks = await Task.find({
      assignedTo: empId,
      status: { $ne: 'cancelled' },
      startDate: { $lte: windowEnd },
      dueDate: { $gte: windowStart },
    })
      .populate('assignedBy', 'name')
      .sort({ startDate: 1, dueDate: 1, isUrgent: -1 })
      .lean();

    return res.json({
      success: true,
      todayIST,
      range,
      month,
      windowStart,
      windowEnd,
      tasks: tasks.map((t) => enrichTask(t, todayIST)),
    });
  } catch (err) {
    return next(err);
  }
}

async function employeeGetTask(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid task ID.' });
    }
    const todayIST = await getTodayIST();
    const task = await Task.findOne({
      _id: id,
      assignedTo: req.user.id,
      status: { $ne: 'cancelled' },
    })
      .populate('assignedBy', 'name')
      .lean();

    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }
    return res.json({ success: true, todayIST, task: enrichTask(task, todayIST) });
  } catch (err) {
    return next(err);
  }
}

async function employeeUpdateTask(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid task ID.' });
    }

    const task = await Task.findOne({
      _id: id,
      assignedTo: req.user.id,
      status: { $ne: 'cancelled' },
    });
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    const todayIST = await getTodayIST();
    const { status, progress, delayReason } = req.body || {};

    if (delayReason !== undefined) {
      task.delayReason = String(delayReason || '').trim();
      task.delayReasonUpdatedAt = new Date();
    }

    if (progress !== undefined && progress !== '') {
      const pct = Math.min(100, Math.max(0, Math.round(Number(progress))));
      if (Number.isFinite(pct)) {
        task.progress = pct;
        if (pct === 100 && status === undefined) {
          task.status = 'completed';
          task.completedAt = new Date();
          task.completedDateIST = todayIST;
        } else if (pct > 0 && pct < 100 && task.status === 'pending' && status === undefined) {
          task.status = 'in_progress';
        }
      }
    }

    if (status !== undefined) {
      if (!['pending', 'in_progress', 'completed'].includes(status)) {
        return res.status(400).json({ success: false, message: 'Invalid status. Allowed: pending, in_progress, completed.' });
      }
      task.status = status;
      if (status === 'completed') {
        task.progress = 100;
        task.completedAt = new Date();
        task.completedDateIST = todayIST;
      } else {
        task.completedAt = null;
        task.completedDateIST = null;
        if (status === 'pending' && progress === undefined) {
          task.progress = 0;
        } else if (status === 'in_progress' && task.progress === 100 && progress === undefined) {
          task.progress = 50;
        }
      }
    }

    await task.save();

    const populated = await Task.findById(task._id).populate('assignedBy', 'name').lean();
    return res.json({
      success: true,
      message: 'Task updated successfully.',
      task: enrichTask(populated, todayIST),
    });
  } catch (err) {
    return next(err);
  }
}

async function employeeAddComment(req, res, next) {
  try {
    const { id } = req.params;
    const text = String(req.body?.text || '').trim();
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid task ID.' });
    }
    if (!text) {
      return res.status(400).json({ success: false, message: 'Comment text is required.' });
    }

    const task = await Task.findOne({
      _id: id,
      assignedTo: req.user.id,
      status: { $ne: 'cancelled' },
    });
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    task.comments.push({
      authorId: req.user.id,
      authorRole: 'employee',
      authorName: req.user.name,
      text,
    });
    await task.save();

    const todayIST = await getTodayIST();
    const populated = await Task.findById(task._id).populate('assignedBy', 'name').lean();
    return res.json({
      success: true,
      message: 'Comment added.',
      task: enrichTask(populated, todayIST),
    });
  } catch (err) {
    return next(err);
  }
}

async function employeeUploadProof(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid task ID.' });
    }
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ success: false, message: 'Please attach at least one proof file.' });
    }

    const task = await Task.findOne({
      _id: id,
      assignedTo: req.user.id,
      status: { $ne: 'cancelled' },
    });
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    const note = String(req.body?.note || '').trim();
    const uploaded = mapUploadedFiles(req.files, req.user, note);
    task.proofOfWork.push(...uploaded);
    await task.save();

    const todayIST = await getTodayIST();
    const populated = await Task.findById(task._id).populate('assignedBy', 'name').lean();
    return res.json({
      success: true,
      message: 'Proof of work uploaded.',
      task: enrichTask(populated, todayIST),
    });
  } catch (err) {
    return next(err);
  }
}

// ==================== SHARED FILE DOWNLOAD (RBAC) ====================

async function downloadTaskFile(req, res, next) {
  try {
    const { id, fileId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id) || !fileId) {
      return res.status(400).json({ success: false, message: 'Invalid file request.' });
    }

    const task = await Task.findById(id).lean();
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    const isAdmin = req.user.role === 'super_admin';
    const isOwner = req.user.role === 'employee' && task.assignedTo.toString() === req.user.id.toString();
    if (!isAdmin && !isOwner) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const fileEntry =
      (task.attachments || []).find((f) => f.fileId === fileId) ||
      (task.proofOfWork || []).find((f) => f.fileId === fileId);

    if (!fileEntry) {
      return res.status(404).json({ success: false, message: 'File not found.' });
    }

    const filePath = path.join(UPLOAD_DIR, path.basename(fileEntry.storedName));
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: 'Stored file not found on server.' });
    }

    res.setHeader('Content-Type', fileEntry.mimeType || 'application/octet-stream');
    const inline = req.query.inline === '1' && /^(image\/|application\/pdf)/.test(fileEntry.mimeType || '');
    const safeName = encodeURIComponent(fileEntry.originalName || 'download');
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${safeName}`);
    return fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    return next(err);
  }
}

async function adminParseVoiceTask(req, res, next) {
  try {
    const transcript = String(req.body?.transcript || '').trim();
    if (!transcript) {
      return res.status(400).json({ success: false, message: 'Please speak or enter a task command first.' });
    }
    const todayIST = await getTodayIST();
    const employees = await Employee.find({ status: 'active' })
      .select('_id employeeNumber name department designation')
      .sort({ name: 1 })
      .lean();

    const parsed = await parseVoiceTaskCommand({ transcript, employees, todayIST });
    return res.json({
      success: true,
      todayIST,
      parsed,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  setNotificationHooks,
  getTodayIST,
  enrichTask,
  parseAssigneesInput,
  parseBool,
  adminCreateTask,
  adminParseVoiceTask,
  adminListTasks,
  adminGetTask,
  adminUpdateTask,
  adminReassignTask,
  adminCancelTask,
  adminAddComment,
  adminGetTaskDashboard,
  employeeGetTodayTasks,
  employeeGetUpcomingTasks,
  employeeGetTask,
  employeeUpdateTask,
  employeeAddComment,
  employeeUploadProof,
  downloadTaskFile,
};
