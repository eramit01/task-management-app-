const Task = require('../models/Task');
const Admin = require('../models/Admin');
const Attendance = require('../models/Attendance');
const LocationPing = require('../models/LocationPing');
const { getOfficeSettingsDoc } = require('./settingsService');
const { materializeRecurringTasks } = require('./recurringTaskService');
const { createNotification } = require('./notificationService');
const {
  DEFAULT_TZ,
  getDateStringInTZ,
  getTimeStringInTZ,
  addDaysToDateString,
  diffDays,
} = require('../utils/dateUtils');

let schedulerInterval = null;

async function buildAdminDailySummaryData(todayIST) {
  const openTasks = await Task.find({
    status: { $in: ['pending', 'in_progress'] },
    startDate: { $lte: todayIST },
  })
    .populate('assignedTo', 'name employeeNumber department')
    .lean();

  let pendingCount = 0;
  let inProgressCount = 0;
  let overdueCount = 0;
  let dueTodayCount = 0;

  const perEmployeeMap = new Map();

  for (const t of openTasks) {
    const isOverdue = t.dueDate < todayIST;
    const isDueToday = t.dueDate === todayIST;

    if (t.status === 'pending') pendingCount += 1;
    if (t.status === 'in_progress') inProgressCount += 1;
    if (isOverdue) overdueCount += 1;
    if (isDueToday) dueTodayCount += 1;

    const empId = String(t.assignedTo?._id || t.assignedTo);
    if (!perEmployeeMap.has(empId)) {
      perEmployeeMap.set(empId, {
        employeeId: empId,
        name: t.assignedTo?.name || 'Employee',
        employeeNumber: t.assignedTo?.employeeNumber || '',
        pending: 0,
        inProgress: 0,
        overdue: 0,
        dueToday: 0,
      });
    }
    const row = perEmployeeMap.get(empId);
    if (t.status === 'pending') row.pending += 1;
    if (t.status === 'in_progress') row.inProgress += 1;
    if (isOverdue) row.overdue += 1;
    if (isDueToday) row.dueToday += 1;
  }

  return {
    dateIST: todayIST,
    totalOpen: openTasks.length,
    pendingCount,
    inProgressCount,
    overdueCount,
    dueTodayCount,
    byEmployee: [...perEmployeeMap.values()].sort((a, b) => b.overdue - a.overdue || b.pending - a.pending),
  };
}

/**
 * Runs one idempotent IST scheduler cycle:
 * 1. Materializes recurring tasks for today through +7 days
 * 2. Sends 1-day-before, due-date, and overdue reminders to employees
 * 3. Sends daily pending & overdue summary to all active admins (once per IST day)
 */
async function runTaskSchedulerCycle({ forceDateIST = null, forceAdminSummary = false } = {}) {
  const settings = await getOfficeSettingsDoc().catch(() => null);
  const tz = settings?.timezone || DEFAULT_TZ;
  const now = new Date();
  const todayIST = forceDateIST || getDateStringInTZ(now, tz);
  const tomorrowIST = addDaysToDateString(todayIST, 1);
  const currentTimeIST = getTimeStringInTZ(now, tz);

  // 1. Materialize active recurring rules for the next 7 days
  const matResult = await materializeRecurringTasks({
    rangeStart: todayIST,
    rangeEnd: addDaysToDateString(todayIST, 7),
    todayIST,
    notifyTodayOnly: true,
  });

  // 2. Employee deadline reminders (1 day before, due today, overdue)
  const openTasks = await Task.find({
    status: { $in: ['pending', 'in_progress'] },
    dueDate: { $lte: tomorrowIST },
  }).lean();

  let remindersSent = 0;

  for (const task of openTasks) {
    if (task.dueDate === tomorrowIST) {
      const created = await createNotification({
        recipientRole: 'employee',
        recipientId: task.assignedTo,
        type: 'deadline_tomorrow',
        title: `Due Tomorrow: ${task.title}`,
        message: `Reminder: "${task.title}" is due tomorrow (${task.dueDate}). Current progress: ${task.progress || 0}%.`,
        taskId: task._id,
        dedupeKey: `deadline_tomorrow:${task._id}:${todayIST}`,
      });
      if (created) remindersSent += 1;
    } else if (task.dueDate === todayIST) {
      const created = await createNotification({
        recipientRole: 'employee',
        recipientId: task.assignedTo,
        type: 'deadline_today',
        title: `Due Today: ${task.title}`,
        message: `"${task.title}" is due today (${todayIST}). Please update progress or mark completed.`,
        taskId: task._id,
        dedupeKey: `deadline_today:${task._id}:${todayIST}`,
      });
      if (created) remindersSent += 1;
    } else if (task.dueDate < todayIST) {
      const daysLate = diffDays(task.dueDate, todayIST);
      const created = await createNotification({
        recipientRole: 'employee',
        recipientId: task.assignedTo,
        type: 'task_overdue',
        title: `Overdue (${daysLate}d): ${task.title}`,
        message: `"${task.title}" was due on ${task.dueDate} (${daysLate} day${daysLate === 1 ? '' : 's'} overdue). Please complete it or submit a delay reason.`,
        taskId: task._id,
        dedupeKey: `task_overdue:${task._id}:${todayIST}`,
      });
      if (created) remindersSent += 1;
    }
  }

  // 3. Admin daily summary (after 08:30 IST or when forced)
  let adminSummariesSent = 0;
  const shouldSendAdminSummary = forceAdminSummary || currentTimeIST >= '08:30';
  if (shouldSendAdminSummary) {
    const summary = await buildAdminDailySummaryData(todayIST);
    const activeAdmins = await Admin.find({ status: 'active' }).select('_id').lean();
    const message =
      summary.totalOpen === 0
        ? `Daily Task Summary (${todayIST}): All tasks are up to date — 0 pending, 0 overdue.`
        : `Daily Task Summary (${todayIST}): ${summary.pendingCount} pending, ${summary.inProgressCount} in progress, ${summary.overdueCount} overdue (${summary.dueTodayCount} due today).`;

    for (const admin of activeAdmins) {
      const created = await createNotification({
        recipientRole: 'super_admin',
        recipientId: admin._id,
        type: 'admin_daily_summary',
        title: `Daily Task Summary • ${todayIST}`,
        message,
        meta: summary,
        dedupeKey: `admin_daily_summary:${admin._id}:${todayIST}`,
      });
      if (created) adminSummariesSent += 1;
    }
  }

  // 4. Location tracking alerts & configurable retention cleanup
  const trackingStats = await runLocationTrackingChecks({ now, todayIST, settings }).catch((err) => {
    console.error('[TaskScheduler] Location tracking checks error:', err.message);
    return { outsideAlerts: 0, staleAlerts: 0, purgedPings: 0 };
  });

  return {
    todayIST,
    recurringCreated: matResult.created,
    remindersSent,
    adminSummariesSent,
    ...trackingStats,
  };
}

async function runLocationTrackingChecks({ now = new Date(), todayIST = null, settings = null } = {}) {
  const cfgSettings = settings || (await getOfficeSettingsDoc().catch(() => null));
  const tz = cfgSettings?.timezone || DEFAULT_TZ;
  const dateStr = todayIST || getDateStringInTZ(now, tz);
  const trackingCfg = cfgSettings?.locationTracking || {};
  const retentionDays = Math.max(1, Number(trackingCfg.retentionDays) || 30);
  const outsideLimitMin = Math.max(1, Number(trackingCfg.outsideRadiusAlertMinutes) || 15);
  const locOffLimitMin = Math.max(1, Number(trackingCfg.locationOffAlertMinutes) || 15);

  // 1. Auto-delete location pings older than configured retentionDays
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
  const purgeRes = await LocationPing.deleteMany({ capturedAt: { $lt: cutoff } });
  const purgedPings = purgeRes.deletedCount || 0;

  let outsideAlerts = 0;
  let staleAlerts = 0;

  if (trackingCfg.enabled === false) {
    return { outsideAlerts, staleAlerts, purgedPings };
  }

  const workingAtts = await Attendance.find({ date: dateStr, status: 'working' })
    .populate('employeeId', 'name employeeNumber locationConsent')
    .lean();

  if (workingAtts.length === 0) {
    return { outsideAlerts, staleAlerts, purgedPings };
  }

  const activeAdmins = await Admin.find({ status: 'active' }).select('_id').lean();
  const hourBucket = now.toISOString().slice(0, 13);

  // Batch-fetch recent pings for all clocked-in employees in ONE query (avoids N+1 queries)
  const consentedEmpIds = workingAtts
    .map((a) => a.employeeId)
    .filter((e) => e && e.locationConsent?.granted)
    .map((e) => e._id);

  if (consentedEmpIds.length === 0) {
    return { outsideAlerts, staleAlerts, purgedPings };
  }

  const allRecentPings = await LocationPing.find({
    employeeId: { $in: consentedEmpIds },
    date: dateStr,
  })
    .sort({ capturedAt: -1 })
    .select('employeeId capturedAt isInsideRadius nearestStoreName distanceMeters')
    .limit(consentedEmpIds.length * 25)
    .lean();

  const pingsByEmp = new Map();
  for (const p of allRecentPings) {
    const k = p.employeeId.toString();
    if (!pingsByEmp.has(k)) pingsByEmp.set(k, []);
    if (pingsByEmp.get(k).length < 20) pingsByEmp.get(k).push(p);
  }

  for (const att of workingAtts) {
    const emp = att.employeeId;
    if (!emp || !emp.locationConsent?.granted) continue;

    const pings = pingsByEmp.get(emp._id.toString()) || [];

    const latestPing = pings[0] || null;
    const punchInMs = att.punchIn?.timestamp ? new Date(att.punchIn.timestamp).getTime() : now.getTime();
    const lastSeenMs = latestPing ? new Date(latestPing.capturedAt).getTime() : punchInMs;
    const minutesSinceLastSeen = Math.round((now.getTime() - lastSeenMs) / 60000);

    // Alert if location pings stopped beyond locOffLimitMin
    if (minutesSinceLastSeen >= locOffLimitMin) {
      for (const admin of activeAdmins) {
        const created = await createNotification({
          recipientRole: 'super_admin',
          recipientId: admin._id,
          type: 'task_urgent',
          title: `Location Offline: ${emp.name}`,
          message: `No location update from ${emp.name} (${emp.employeeNumber}) for ${minutesSinceLastSeen} min while clocked in.`,
          dedupeKey: `loc_stale:${emp._id}:${admin._id}:${hourBucket}`,
        });
        if (created) staleAlerts += 1;
      }
      continue;
    }

    // Alert if continuously outside radius beyond outsideLimitMin
    if (latestPing && !latestPing.isInsideRadius) {
      let oldestContinuousOutsideMs = new Date(latestPing.capturedAt).getTime();
      for (const p of pings) {
        if (p.isInsideRadius) break;
        oldestContinuousOutsideMs = new Date(p.capturedAt).getTime();
      }
      const outsideDurationMin = Math.round((now.getTime() - oldestContinuousOutsideMs) / 60000);
      if (outsideDurationMin >= outsideLimitMin) {
        for (const admin of activeAdmins) {
          const created = await createNotification({
            recipientRole: 'super_admin',
            recipientId: admin._id,
            type: 'task_urgent',
            title: `Outside Store Radius: ${emp.name}`,
            message: `${emp.name} (${emp.employeeNumber}) has been outside ${latestPing.nearestStoreName || 'assigned store'} (${latestPing.distanceMeters} m away) for ${outsideDurationMin} min.`,
            dedupeKey: `loc_outside:${emp._id}:${admin._id}:${hourBucket}`,
          });
          if (created) outsideAlerts += 1;
        }
      }
    }
  }

  return { outsideAlerts, staleAlerts, purgedPings };
}

function startTaskScheduler() {
  if (schedulerInterval) return;

  // Initial run shortly after startup
  const bootTimer = setTimeout(() => {
    runTaskSchedulerCycle().catch((err) => {
      console.error('[TaskScheduler] Initial cycle error:', err.message);
    });
  }, 5000);
  if (bootTimer.unref) bootTimer.unref();

  // Repeat every 15 minutes
  schedulerInterval = setInterval(() => {
    runTaskSchedulerCycle().catch((err) => {
      console.error('[TaskScheduler] Periodic cycle error:', err.message);
    });
  }, 15 * 60 * 1000);
  if (schedulerInterval.unref) schedulerInterval.unref();
}

function stopTaskScheduler() {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
}

module.exports = {
  buildAdminDailySummaryData,
  runTaskSchedulerCycle,
  runLocationTrackingChecks,
  startTaskScheduler,
  stopTaskScheduler,
};
