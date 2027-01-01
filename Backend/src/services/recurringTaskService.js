const crypto = require('crypto');
const RecurringTaskRule = require('../models/RecurringTaskRule');
const Task = require('../models/Task');
const Employee = require('../models/Employee');
const {
  addDaysToDateString,
  getDayOfWeek,
  clampDateToMonth,
  getNextMonth,
} = require('../utils/dateUtils');

let notifyRecurringCreatedHook = null;
function setRecurringNotificationHook(fn) {
  notifyRecurringCreatedHook = fn;
}

/**
 * Pure IST calendar generator: returns all YYYY-MM-DD occurrence dates for a rule
 * within [rangeStart, rangeEnd], respecting rule.startDate and rule.endDate.
 * For monthly rules on dates that don't exist in a month (e.g. 31st in Feb/Apr),
 * automatically uses the last day of that month.
 */
function getOccurrenceDatesInRange(rule, rangeStart, rangeEnd) {
  const effectiveStart = rule.startDate > rangeStart ? rule.startDate : rangeStart;
  const effectiveEnd = rule.endDate && rule.endDate < rangeEnd ? rule.endDate : rangeEnd;

  if (!effectiveStart || !effectiveEnd || effectiveStart > effectiveEnd) {
    return [];
  }

  const dates = [];

  if (rule.frequency === 'daily') {
    let cursor = effectiveStart;
    while (cursor <= effectiveEnd) {
      dates.push(cursor);
      cursor = addDaysToDateString(cursor, 1);
    }
    return dates;
  }

  if (rule.frequency === 'weekly') {
    const allowedDays = new Set(
      Array.isArray(rule.daysOfWeek) && rule.daysOfWeek.length > 0
        ? rule.daysOfWeek.map(Number)
        : [getDayOfWeek(rule.startDate)]
    );
    let cursor = effectiveStart;
    while (cursor <= effectiveEnd) {
      if (allowedDays.has(getDayOfWeek(cursor))) {
        dates.push(cursor);
      }
      cursor = addDaysToDateString(cursor, 1);
    }
    return dates;
  }

  if (rule.frequency === 'monthly') {
    const targetDay = Number(rule.dayOfMonth) || Number(rule.startDate.slice(8, 10)) || 1;
    let cursorMonth = effectiveStart.slice(0, 7);
    const endMonth = effectiveEnd.slice(0, 7);

    while (cursorMonth <= endMonth) {
      const [y, m] = cursorMonth.split('-').map(Number);
      const occ = clampDateToMonth(y, m, targetDay);
      if (occ >= effectiveStart && occ <= effectiveEnd) {
        dates.push(occ);
      }
      cursorMonth = getNextMonth(cursorMonth);
    }
    return dates;
  }

  return dates;
}

function getNextOccurrenceDate(rule, fromDateIST) {
  if (!rule.active) return null;
  const searchStart = fromDateIST > rule.startDate ? fromDateIST : rule.startDate;
  const searchEnd = addDaysToDateString(searchStart, 65); // Covers up to 2+ months ahead
  const dates = getOccurrenceDatesInRange(rule, searchStart, searchEnd);
  return dates.length > 0 ? dates[0] : null;
}

/**
 * Idempotently creates Task documents for active recurring rules in [rangeStart, rangeEnd].
 */
async function materializeRecurringTasks({ rangeStart, rangeEnd, ruleId = null, todayIST = null, notifyTodayOnly = false }) {
  const query = { active: true };
  if (ruleId) query._id = ruleId;

  const rules = await RecurringTaskRule.find(query).lean();
  if (rules.length === 0) return { created: 0, tasks: [] };

  const activeEmployees = await Employee.find({ status: 'active' }).select('_id').lean();
  const activeEmpIds = new Set(activeEmployees.map((e) => e._id.toString()));

  const createdTasks = [];

  for (const rule of rules) {
    const validAssignees = (rule.assignees || []).filter((id) => activeEmpIds.has(id.toString()));
    if (validAssignees.length === 0) continue;

    const occurrenceDates = getOccurrenceDatesInRange(rule, rangeStart, rangeEnd);
    const durationOffset = Math.max(0, (Number(rule.durationDays) || 1) - 1);

    for (const occDate of occurrenceDates) {
      const dueDate = addDaysToDateString(occDate, durationOffset);
      const planMonth = occDate.slice(0, 7);
      const groupId = validAssignees.length > 1 ? crypto.randomUUID() : null;

      for (const empId of validAssignees) {
        try {
          const task = await Task.create({
            title: rule.title,
            description: rule.description || '',
            priority: rule.priority || 'medium',
            isUrgent: Boolean(rule.isUrgent || rule.priority === 'urgent'),
            assignedTo: empId,
            assignedBy: rule.createdBy,
            groupId,
            startDate: occDate,
            dueDate,
            planMonth,
            status: 'pending',
            progress: 0,
            attachments: (rule.attachments || []).map((a) => ({ ...a })),
            recurringRuleId: rule._id,
            occurrenceDate: occDate,
          });
          createdTasks.push(task);

          if (
            notifyRecurringCreatedHook &&
            (!notifyTodayOnly || !todayIST || occDate === todayIST)
          ) {
            await notifyRecurringCreatedHook({ task, rule }).catch(() => {});
          }
        } catch (err) {
          // Ignore duplicate key errors (task already materialized for this occurrence)
          if (err && err.code === 11000) continue;
          throw err;
        }
      }
    }
  }

  return { created: createdTasks.length, tasks: createdTasks };
}

module.exports = {
  setRecurringNotificationHook,
  getOccurrenceDatesInRange,
  getNextOccurrenceDate,
  materializeRecurringTasks,
};
