const crypto = require('crypto');
const mongoose = require('mongoose');
const Task = require('../models/Task');
const Employee = require('../models/Employee');
const RecurringTaskRule = require('../models/RecurringTaskRule');
const { mapUploadedFiles } = require('../middleware/upload');
const {
  getMonthDateRange,
  getPrevMonth,
  getNextMonth,
  isValidDateString,
  clampDateToMonth,
  diffDays,
  addDaysToDateString,
} = require('../utils/dateUtils');
const {
  getTodayIST,
  enrichTask,
  parseAssigneesInput,
  parseBool,
} = require('./taskController');
const {
  materializeRecurringTasks,
  getNextOccurrenceDate,
} = require('../services/recurringTaskService');
const { logAudit } = require('../utils/auditLogger');

// Short TTL cache to avoid re-running recurring materialization on every planner page click
const plannerMaterializeCache = new Map();
const PLANNER_MAT_TTL_MS = 60 * 1000;

function invalidatePlannerMaterializeCache() {
  plannerMaterializeCache.clear();
}

// ==================== MONTHLY PLANNER ====================

async function adminGetMonthlyPlanner(req, res, next) {
  try {
    const todayIST = await getTodayIST();
    const month = req.query.month && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : todayIST.slice(0, 7);
    const { employeeId } = req.query;
    const { startDate, endDate, daysInMonth } = getMonthDateRange(month);

    // Ensure active recurring rules are materialized for this month (cached per minute)
    const cacheKey = `${month}:${todayIST}`;
    const lastMat = plannerMaterializeCache.get(cacheKey);
    if (!lastMat || Date.now() - lastMat > PLANNER_MAT_TTL_MS) {
      await materializeRecurringTasks({
        rangeStart: startDate,
        rangeEnd: endDate,
        todayIST,
        notifyTodayOnly: true,
      });
      plannerMaterializeCache.set(cacheKey, Date.now());
    }

    const query = {
      status: { $ne: 'cancelled' },
      startDate: { $lte: endDate },
      dueDate: { $gte: startDate },
    };
    if (employeeId && mongoose.Types.ObjectId.isValid(employeeId)) {
      query.assignedTo = employeeId;
    }

    const tasks = await Task.find(query)
      .populate('assignedTo', 'name employeeNumber department')
      .populate('assignedBy', 'name')
      .sort({ isUrgent: -1, startDate: 1, dueDate: 1 })
      .lean();

    const enriched = tasks.map((t) => enrichTask(t, todayIST));

    // Group tasks by each day in the month they are scheduled/due
    const byDay = {};
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${month}-${String(d).padStart(2, '0')}`;
      byDay[dateStr] = [];
    }

    for (const t of enriched) {
      // Place on startDate and dueDate (and intermediate days for multi-day span visibility)
      const spanStart = t.startDate < startDate ? startDate : t.startDate;
      const spanEnd = t.dueDate > endDate ? endDate : t.dueDate;
      let cursor = spanStart;
      while (cursor <= spanEnd) {
        if (byDay[cursor]) {
          byDay[cursor].push({
            _id: t._id,
            title: t.title,
            priority: t.priority,
            isUrgent: t.isUrgent,
            status: t.status,
            effectiveStatus: t.effectiveStatus,
            isOverdue: t.isOverdue,
            progress: t.progress,
            startDate: t.startDate,
            dueDate: t.dueDate,
            isStart: cursor === t.startDate,
            isDue: cursor === t.dueDate,
            assignedTo: t.assignedTo,
            recurringRuleId: t.recurringRuleId,
          });
        }
        cursor = addDaysToDateString(cursor, 1);
      }
    }

    return res.json({
      success: true,
      todayIST,
      month,
      prevMonth: getPrevMonth(month),
      nextMonth: getNextMonth(month),
      startDate,
      endDate,
      daysInMonth,
      tasks: enriched,
      byDay,
    });
  } catch (err) {
    return next(err);
  }
}

async function adminCopyLastMonthPlan(req, res, next) {
  try {
    const todayIST = await getTodayIST();
    const targetMonth =
      req.body?.targetMonth && /^\d{4}-\d{2}$/.test(req.body.targetMonth)
        ? req.body.targetMonth
        : todayIST.slice(0, 7);
    const includeRecurring = parseBool(req.body?.includeRecurring);

    const sourceMonth = getPrevMonth(targetMonth);
    const [targetYear, targetMonthNum] = targetMonth.split('-').map(Number);

    const sourceQuery = {
      planMonth: sourceMonth,
      status: { $ne: 'cancelled' },
    };
    if (!includeRecurring) {
      sourceQuery.recurringRuleId = null;
    }

    const [sourceTasks, activeEmployees, existingTargetTasks] = await Promise.all([
      Task.find(sourceQuery).lean(),
      Employee.find({ status: 'active' }).select('_id').lean(),
      Task.find({ planMonth: targetMonth, status: { $ne: 'cancelled' } })
        .select('title assignedTo startDate dueDate')
        .lean(),
    ]);

    if (sourceTasks.length === 0) {
      return res.json({
        success: true,
        message: `No planned tasks found in ${sourceMonth} to copy.`,
        sourceMonth,
        targetMonth,
        copiedCount: 0,
        skippedCount: 0,
      });
    }

    const activeEmpSet = new Set(activeEmployees.map((e) => e._id.toString()));
    const existingKeys = new Set(
      existingTargetTasks.map((t) => `${t.title}::${t.assignedTo.toString()}::${t.startDate}::${t.dueDate}`)
    );

    const groupIdMap = new Map();
    let copiedCount = 0;
    let skippedCount = 0;

    for (const src of sourceTasks) {
      if (!activeEmpSet.has(src.assignedTo.toString())) {
        skippedCount += 1;
        continue;
      }

      const startDay = Number(src.startDate.slice(8, 10)) || 1;
      const newStartDate = clampDateToMonth(targetYear, targetMonthNum, startDay);
      const duration = Math.max(0, diffDays(src.startDate, src.dueDate));
      const newDueDate = addDaysToDateString(newStartDate, duration);

      const dedupeKey = `${src.title}::${src.assignedTo.toString()}::${newStartDate}::${newDueDate}`;
      if (existingKeys.has(dedupeKey)) {
        skippedCount += 1;
        continue;
      }

      let newGroupId = null;
      if (src.groupId) {
        if (!groupIdMap.has(src.groupId)) groupIdMap.set(src.groupId, crypto.randomUUID());
        newGroupId = groupIdMap.get(src.groupId);
      }

      await Task.create({
        title: src.title,
        description: src.description || '',
        priority: src.priority || 'medium',
        isUrgent: Boolean(src.isUrgent),
        assignedTo: src.assignedTo,
        assignedBy: req.user.id,
        groupId: newGroupId,
        startDate: newStartDate,
        dueDate: newDueDate,
        planMonth: newStartDate.slice(0, 7),
        status: 'pending',
        progress: 0,
        attachments: (src.attachments || []).map((a) => ({ ...a })),
      });

      existingKeys.add(dedupeKey);
      copiedCount += 1;
    }

    await logAudit({
      req,
      actorId: req.user.id,
      actorRole: 'super_admin',
      actorName: req.user.name,
      action: 'MONTHLY_PLAN_COPIED',
      targetCollection: 'planned_tasks',
      newValue: { sourceMonth, targetMonth, copiedCount, skippedCount },
    });

    return res.json({
      success: true,
      message:
        copiedCount > 0
          ? `Copied ${copiedCount} task(s) from ${sourceMonth} to ${targetMonth}${skippedCount ? ` (${skippedCount} skipped as already present)` : ''}.`
          : `All tasks from ${sourceMonth} already exist in ${targetMonth}.`,
      sourceMonth,
      targetMonth,
      copiedCount,
      skippedCount,
    });
  } catch (err) {
    return next(err);
  }
}

// ==================== RECURRING TASK RULES ====================

async function adminListRecurringRules(req, res, next) {
  try {
    const todayIST = await getTodayIST();
    const rules = await RecurringTaskRule.find()
      .populate('assignees', 'name employeeNumber department')
      .populate('createdBy', 'name')
      .sort({ active: -1, createdAt: -1 })
      .lean();

    const enriched = rules.map((r) => ({
      ...r,
      nextOccurrenceDate: getNextOccurrenceDate(r, todayIST),
    }));

    return res.json({ success: true, todayIST, rules: enriched });
  } catch (err) {
    return next(err);
  }
}

async function adminCreateRecurringRule(req, res, next) {
  try {
    const todayIST = await getTodayIST();
    const {
      title,
      description = '',
      priority = 'medium',
      frequency,
      daysOfWeek,
      dayOfMonth,
      durationDays = 1,
      startDate,
      endDate,
    } = req.body || {};

    if (!title || !String(title).trim()) {
      return res.status(400).json({ success: false, message: 'Recurring task title is required.' });
    }
    if (!['daily', 'weekly', 'monthly'].includes(frequency)) {
      return res.status(400).json({ success: false, message: 'Frequency must be daily, weekly, or monthly.' });
    }

    const finalStartDate = startDate || todayIST;
    if (!isValidDateString(finalStartDate)) {
      return res.status(400).json({ success: false, message: 'Valid startDate (YYYY-MM-DD) is required.' });
    }
    if (endDate && (!isValidDateString(endDate) || endDate < finalStartDate)) {
      return res.status(400).json({ success: false, message: 'endDate must be a valid date on or after startDate.' });
    }

    const assigneeIds = parseAssigneesInput(req.body);
    if (assigneeIds.length === 0) {
      return res.status(400).json({ success: false, message: 'Select at least one employee.' });
    }
    const validIds = assigneeIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
    const activeEmps = await Employee.find({ _id: { $in: validIds }, status: 'active' }).select('_id').lean();
    if (activeEmps.length === 0) {
      return res.status(404).json({ success: false, message: 'No active employees found.' });
    }

    let parsedDays = [];
    if (frequency === 'weekly') {
      let rawDays = daysOfWeek;
      if (typeof rawDays === 'string') {
        try {
          rawDays = JSON.parse(rawDays);
        } catch {
          rawDays = rawDays.split(',');
        }
      }
      parsedDays = Array.isArray(rawDays)
        ? [...new Set(rawDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))]
        : [];
      if (parsedDays.length === 0) {
        return res.status(400).json({ success: false, message: 'Select at least one day of the week for weekly recurring tasks.' });
      }
    }

    const parsedDayOfMonth =
      frequency === 'monthly'
        ? Math.min(31, Math.max(1, Number(dayOfMonth) || Number(finalStartDate.slice(8, 10)) || 1))
        : 1;

    const isUrgent = parseBool(req.body?.isUrgent) || priority === 'urgent';
    const normalizedPriority = isUrgent ? 'urgent' : ['low', 'medium', 'high', 'urgent'].includes(priority) ? priority : 'medium';
    const attachments = mapUploadedFiles(req.files, req.user);

    const rule = await RecurringTaskRule.create({
      title: String(title).trim(),
      description: String(description || '').trim(),
      priority: normalizedPriority,
      isUrgent,
      assignees: activeEmps.map((e) => e._id),
      frequency,
      daysOfWeek: parsedDays,
      dayOfMonth: parsedDayOfMonth,
      durationDays: Math.min(90, Math.max(1, Number(durationDays) || 1)),
      startDate: finalStartDate,
      endDate: endDate || null,
      attachments,
      active: true,
      createdBy: req.user.id,
    });

    // Immediately materialize occurrences through end of current month
    const { endDate: monthEnd } = getMonthDateRange(todayIST.slice(0, 7));
    const genEnd = monthEnd >= finalStartDate ? monthEnd : addDaysToDateString(finalStartDate, 31);
    const { created } = await materializeRecurringTasks({
      rangeStart: todayIST < finalStartDate ? finalStartDate : todayIST,
      rangeEnd: genEnd,
      ruleId: rule._id,
      todayIST,
      notifyTodayOnly: true,
    });
    invalidatePlannerMaterializeCache();

    await logAudit({
      req,
      actorId: req.user.id,
      actorRole: 'super_admin',
      actorName: req.user.name,
      action: 'RECURRING_TASK_CREATED',
      targetCollection: 'task_recurring_rules',
      targetId: rule._id,
      newValue: { title: rule.title, frequency: rule.frequency, assignees: activeEmps.length, generated: created },
    });

    const populated = await RecurringTaskRule.findById(rule._id)
      .populate('assignees', 'name employeeNumber department')
      .lean();

    return res.status(201).json({
      success: true,
      message: `Recurring rule created (${created} task occurrence${created === 1 ? '' : 's'} scheduled).`,
      rule: { ...populated, nextOccurrenceDate: getNextOccurrenceDate(populated, todayIST) },
      generatedCount: created,
    });
  } catch (err) {
    return next(err);
  }
}

async function adminUpdateRecurringRule(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid recurring rule ID.' });
    }

    const rule = await RecurringTaskRule.findById(id);
    if (!rule) return res.status(404).json({ success: false, message: 'Recurring rule not found.' });

    const { title, description, priority, frequency, daysOfWeek, dayOfMonth, durationDays, startDate, endDate, active } = req.body || {};

    if (title !== undefined && String(title).trim()) rule.title = String(title).trim();
    if (description !== undefined) rule.description = String(description).trim();
    if (req.body?.isUrgent !== undefined) rule.isUrgent = parseBool(req.body.isUrgent);
    if (priority !== undefined && ['low', 'medium', 'high', 'urgent'].includes(priority)) {
      rule.priority = priority;
      if (priority === 'urgent') rule.isUrgent = true;
    }
    if (frequency !== undefined && ['daily', 'weekly', 'monthly'].includes(frequency)) {
      rule.frequency = frequency;
    }
    if (daysOfWeek !== undefined) {
      let raw = daysOfWeek;
      if (typeof raw === 'string') {
        try { raw = JSON.parse(raw); } catch { raw = raw.split(','); }
      }
      if (Array.isArray(raw)) {
        rule.daysOfWeek = [...new Set(raw.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))];
      }
    }
    if (dayOfMonth !== undefined) {
      rule.dayOfMonth = Math.min(31, Math.max(1, Number(dayOfMonth) || 1));
    }
    if (durationDays !== undefined) {
      rule.durationDays = Math.min(90, Math.max(1, Number(durationDays) || 1));
    }
    if (startDate !== undefined && isValidDateString(startDate)) {
      rule.startDate = startDate;
    }
    if (endDate !== undefined) {
      rule.endDate = endDate && isValidDateString(endDate) ? endDate : null;
    }
    if (active !== undefined) {
      rule.active = parseBool(active);
    }

    const assignees = parseAssigneesInput(req.body);
    if (assignees.length > 0) {
      const validIds = assignees.filter((aid) => mongoose.Types.ObjectId.isValid(aid));
      const activeEmps = await Employee.find({ _id: { $in: validIds }, status: 'active' }).select('_id').lean();
      if (activeEmps.length > 0) rule.assignees = activeEmps.map((e) => e._id);
    }

    await rule.save();
    invalidatePlannerMaterializeCache();

    const todayIST = await getTodayIST();
    if (rule.active) {
      const { endDate: monthEnd } = getMonthDateRange(todayIST.slice(0, 7));
      await materializeRecurringTasks({
        rangeStart: todayIST,
        rangeEnd: monthEnd,
        ruleId: rule._id,
        todayIST,
        notifyTodayOnly: true,
      });
    }

    const populated = await RecurringTaskRule.findById(rule._id)
      .populate('assignees', 'name employeeNumber department')
      .lean();

    return res.json({
      success: true,
      message: 'Recurring rule updated.',
      rule: { ...populated, nextOccurrenceDate: getNextOccurrenceDate(populated, todayIST) },
    });
  } catch (err) {
    return next(err);
  }
}

async function adminDeleteRecurringRule(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid recurring rule ID.' });
    }
    const rule = await RecurringTaskRule.findByIdAndDelete(id);
    if (!rule) return res.status(404).json({ success: false, message: 'Recurring rule not found.' });

    await logAudit({
      req,
      actorId: req.user.id,
      actorRole: 'super_admin',
      actorName: req.user.name,
      action: 'RECURRING_TASK_DELETED',
      targetCollection: 'task_recurring_rules',
      targetId: rule._id,
      oldValue: { title: rule.title, frequency: rule.frequency },
    });

    return res.json({
      success: true,
      message: 'Recurring rule deleted. Existing generated tasks were preserved.',
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  adminGetMonthlyPlanner,
  adminCopyLastMonthPlan,
  adminListRecurringRules,
  adminCreateRecurringRule,
  adminUpdateRecurringRule,
  adminDeleteRecurringRule,
};
