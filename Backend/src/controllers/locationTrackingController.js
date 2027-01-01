const mongoose = require('mongoose');
const LocationPing = require('../models/LocationPing');
const LocationAccessLog = require('../models/LocationAccessLog');
const Attendance = require('../models/Attendance');
const Employee = require('../models/Employee');
const Store = require('../models/Store');
const Admin = require('../models/Admin');
const { getOfficeSettingsDoc } = require('../services/settingsService');
const { createNotification } = require('../services/notificationService');
const { calculateDistanceMeters, getClientIp } = require('../utils/geoUtils');
const { DEFAULT_TZ, getDateStringInTZ } = require('../utils/dateUtils');
const { invalidateUserCache } = require('../middleware/auth');

function evaluateStoresForCoord(lat, lng, stores) {
  if (!stores || stores.length === 0) {
    return { nearestStoreId: null, nearestStoreName: '', distanceMeters: null, isInsideRadius: false };
  }
  const evaluated = stores.map((s) => ({
    store: s,
    distanceMeters: calculateDistanceMeters(lat, lng, s.latitude, s.longitude),
  }));
  evaluated.sort((a, b) => a.distanceMeters - b.distanceMeters);
  const inside = evaluated.find((e) => e.distanceMeters <= e.store.radiusMeters);
  const best = inside || evaluated[0];
  return {
    nearestStoreId: best.store._id,
    nearestStoreName: best.store.name,
    distanceMeters: best.distanceMeters,
    isInsideRadius: Boolean(inside),
  };
}

// ==================== EMPLOYEE TRACKING ENDPOINTS ====================

async function employeeSaveConsent(req, res, next) {
  try {
    const granted = Boolean(req.body?.granted);
    const version = String(req.body?.version || '1.0').slice(0, 20);
    const emp = await Employee.findByIdAndUpdate(
      req.user.id,
      {
        $set: {
          locationConsent: {
            granted,
            grantedAt: granted ? new Date() : null,
            version,
          },
        },
      },
      { new: true }
    )
      .select('locationConsent')
      .lean();

    invalidateUserCache(req.user.id);
    return res.json({
      success: true,
      message: granted ? 'Location tracking consent recorded.' : 'Location tracking consent withdrawn.',
      locationConsent: emp?.locationConsent || { granted: false },
    });
  } catch (err) {
    return next(err);
  }
}

async function employeeSubmitPings(req, res, next) {
  try {
    const settings = await getOfficeSettingsDoc();
    const tz = settings.timezone || DEFAULT_TZ;
    const trackingCfg = settings.locationTracking || { enabled: true };
    if (trackingCfg.enabled === false) {
      return res.json({ success: true, savedCount: 0, message: 'Location tracking is disabled by admin.' });
    }

    const emp = await Employee.findById(req.user.id)
      .populate('assignedStores')
      .select('assignedStores locationConsent employeeNumber')
      .lean();

    if (!emp?.locationConsent?.granted) {
      return res.status(403).json({
        success: false,
        code: 'CONSENT_REQUIRED',
        message: 'Employee location consent is required before recording location points.',
      });
    }

    const rawList = Array.isArray(req.body?.pings)
      ? req.body.pings
      : req.body?.latitude !== undefined
      ? [req.body]
      : [];

    if (rawList.length === 0) {
      return res.status(400).json({ success: false, message: 'No location pings provided.' });
    }

    // Limit batch size to prevent abuse
    const batch = rawList.slice(0, 100);
    const activeStores = (emp.assignedStores || []).filter((s) => s && s.status === 'active');

    // Load recent attendance sessions (last 2 days) to validate each ping falls strictly between punchIn & punchOut
    const todayStr = getDateStringInTZ(new Date(), tz);
    const recentAttendances = await Attendance.find({
      employeeId: req.user.id,
      date: { $lte: todayStr },
    })
      .sort({ date: -1 })
      .limit(3)
      .lean();

    const attByDate = new Map(recentAttendances.map((a) => [a.date, a]));

    const docsToInsert = [];
    let rejectedOutsideShift = 0;

    for (const item of batch) {
      const lat = Number(item.latitude);
      const lng = Number(item.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        continue;
      }
      const capturedAt = item.capturedAt ? new Date(item.capturedAt) : new Date();
      if (Number.isNaN(capturedAt.getTime())) continue;

      const pingDateIST = getDateStringInTZ(capturedAt, tz);
      const att = attByDate.get(pingDateIST);

      // Strict rule: ONLY accept pings between punchIn and punchOut!
      if (!att || !att.punchIn?.timestamp) {
        rejectedOutsideShift += 1;
        continue;
      }
      const punchInMs = new Date(att.punchIn.timestamp).getTime() - 60 * 1000; // 1m clock skew allowance
      const punchOutMs = att.punchOut?.timestamp ? new Date(att.punchOut.timestamp).getTime() + 60 * 1000 : null;
      const capMs = capturedAt.getTime();
      if (capMs < punchInMs || (punchOutMs !== null && capMs > punchOutMs)) {
        rejectedOutsideShift += 1;
        continue;
      }

      const storeEval = evaluateStoresForCoord(lat, lng, activeStores);
      const acc = item.accuracy !== undefined && item.accuracy !== null ? Math.round(Number(item.accuracy)) : null;

      docsToInsert.push({
        employeeId: req.user.id,
        employeeNumber: emp.employeeNumber,
        attendanceId: att._id,
        date: pingDateIST,
        latitude: lat,
        longitude: lng,
        accuracy: Number.isFinite(acc) ? acc : null,
        capturedAt,
        syncedAt: new Date(),
        nearestStoreId: storeEval.nearestStoreId,
        nearestStoreName: storeEval.nearestStoreName,
        distanceMeters: storeEval.distanceMeters,
        isInsideRadius: storeEval.isInsideRadius,
        source: item.source === 'native_app' ? 'native_app' : 'web_pwa',
        isOfflineSync: Boolean(item.isOfflineSync),
      });
    }

    if (docsToInsert.length > 0) {
      await LocationPing.insertMany(docsToInsert, { ordered: false });
    }

    return res.json({
      success: true,
      savedCount: docsToInsert.length,
      rejectedOutsideShift,
      latest: docsToInsert.length > 0 ? docsToInsert[docsToInsert.length - 1] : null,
    });
  } catch (err) {
    return next(err);
  }
}

async function employeeReportLocationOff(req, res, next) {
  try {
    const settings = await getOfficeSettingsDoc();
    const tz = settings.timezone || DEFAULT_TZ;
    const todayStr = getDateStringInTZ(new Date(), tz);

    const activeAtt = await Attendance.findOne({
      employeeId: req.user.id,
      date: todayStr,
      status: 'working',
    }).lean();

    if (!activeAtt) {
      return res.json({ success: true, alerted: false });
    }

    const reason = String(req.body?.reason || 'Location permission turned off or GPS disabled').trim();
    const hourBucket = new Date().toISOString().slice(0, 13); // At most 1 alert per hour per employee
    const admins = await Admin.find({ status: 'active' }).select('_id').lean();

    await Promise.all(
      admins.map((a) =>
        createNotification({
          recipientRole: 'super_admin',
          recipientId: a._id,
          type: 'task_urgent',
          title: `Location Turned Off: ${req.user.name}`,
          message: `${req.user.name} (${req.user.employeeNumber}) has location turned off while clocked in. (${reason})`,
          dedupeKey: `loc_off_client:${req.user.id}:${a._id}:${hourBucket}`,
        }).catch(() => {})
      )
    );

    return res.json({ success: true, alerted: true });
  } catch (err) {
    return next(err);
  }
}

// ==================== ADMIN TRACKING ENDPOINTS (AUDIT LOGGED) ====================

async function adminGetLiveLocations(req, res, next) {
  try {
    const settings = await getOfficeSettingsDoc();
    const tz = settings.timezone || DEFAULT_TZ;
    const todayStr = getDateStringInTZ(new Date(), tz);
    const trackingCfg = settings.locationTracking || {};
    const staleThresholdMin = Number(trackingCfg.locationOffAlertMinutes) || 15;

    // Log who viewed live locations
    await LocationAccessLog.create({
      adminId: req.user.id,
      adminName: req.user.name,
      adminEmail: req.user.email || '',
      action: 'VIEW_LIVE_MAP',
      targetDate: todayStr,
      ipAddress: getClientIp(req),
      viewedAt: new Date(),
    });

    const [workingAttendance, stores] = await Promise.all([
      Attendance.find({ date: todayStr, status: 'working' })
        .populate('employeeId', 'name employeeNumber department designation assignedStores locationConsent')
        .lean(),
      Store.find({ status: 'active' }).lean(),
    ]);

    const empIds = workingAttendance.map((a) => a.employeeId?._id).filter(Boolean);

    // Latest ping per clocked-in employee today
    const latestPings = empIds.length
      ? await LocationPing.aggregate([
          { $match: { employeeId: { $in: empIds }, date: todayStr } },
          { $sort: { capturedAt: -1 } },
          { $group: { _id: '$employeeId', ping: { $first: '$$ROOT' } } },
        ])
      : [];

    const pingMap = new Map(latestPings.map((p) => [p._id.toString(), p.ping]));
    const nowMs = Date.now();

    const employees = workingAttendance
      .filter((a) => a.employeeId)
      .map((att) => {
        const emp = att.employeeId;
        const lastPing = pingMap.get(emp._id.toString()) || null;
        const lastTime = lastPing?.capturedAt || att.punchIn?.timestamp || null;
        const minutesSinceUpdate = lastTime ? Math.max(0, Math.round((nowMs - new Date(lastTime).getTime()) / 60000)) : null;

        return {
          employeeId: emp._id,
          employeeNumber: emp.employeeNumber,
          name: emp.name,
          department: emp.department || '',
          punchInTime: att.punchIn?.timestamp || null,
          punchInStoreName: att.punchIn?.storeName || '',
          consentGranted: Boolean(emp.locationConsent?.granted),
          lastLocation: lastPing
            ? {
                latitude: lastPing.latitude,
                longitude: lastPing.longitude,
                accuracy: lastPing.accuracy,
                capturedAt: lastPing.capturedAt,
                nearestStoreName: lastPing.nearestStoreName,
                distanceMeters: lastPing.distanceMeters,
                isInsideRadius: lastPing.isInsideRadius,
                source: lastPing.source,
              }
            : att.punchIn?.location?.latitude != null
            ? {
                latitude: att.punchIn.location.latitude,
                longitude: att.punchIn.location.longitude,
                accuracy: att.punchIn.location.accuracy,
                capturedAt: att.punchIn.timestamp,
                nearestStoreName: att.punchIn.storeName || '',
                distanceMeters: att.punchIn.location.distanceMeters,
                isInsideRadius: true,
                source: 'punch_in',
              }
            : null,
          minutesSinceUpdate,
          isStale: minutesSinceUpdate !== null && minutesSinceUpdate >= staleThresholdMin,
        };
      });

    return res.json({
      success: true,
      date: todayStr,
      trackingConfig: trackingCfg,
      stores,
      employees,
    });
  } catch (err) {
    return next(err);
  }
}

async function adminGetRouteHistory(req, res, next) {
  try {
    const { employeeId, date } = req.query;
    const settings = await getOfficeSettingsDoc();
    const tz = settings.timezone || DEFAULT_TZ;
    const targetDate = date || getDateStringInTZ(new Date(), tz);

    if (!employeeId || !mongoose.Types.ObjectId.isValid(employeeId)) {
      return res.status(400).json({ success: false, message: 'Valid employeeId is required.' });
    }

    const emp = await Employee.findById(employeeId).populate('assignedStores').lean();
    if (!emp) {
      return res.status(404).json({ success: false, message: 'Employee not found.' });
    }

    // Log who viewed route history
    await LocationAccessLog.create({
      adminId: req.user.id,
      adminName: req.user.name,
      adminEmail: req.user.email || '',
      action: 'VIEW_ROUTE_HISTORY',
      targetEmployeeId: emp._id,
      targetEmployeeName: `${emp.name} (${emp.employeeNumber})`,
      targetDate,
      ipAddress: getClientIp(req),
      viewedAt: new Date(),
    });

    const [pings, attendance] = await Promise.all([
      LocationPing.find({ employeeId: emp._id, date: targetDate })
        .sort({ capturedAt: 1 })
        .limit(1000)
        .lean(),
      Attendance.findOne({ employeeId: emp._id, date: targetDate }).lean(),
    ]);

    return res.json({
      success: true,
      date: targetDate,
      employee: {
        id: emp._id,
        name: emp.name,
        employeeNumber: emp.employeeNumber,
        department: emp.department,
      },
      assignedStores: (emp.assignedStores || []).filter((s) => s && s.status === 'active'),
      attendance: attendance || null,
      pings,
    });
  } catch (err) {
    return next(err);
  }
}

async function adminGetLocationAccessLogs(req, res, next) {
  try {
    const logs = await LocationAccessLog.find().sort({ viewedAt: -1 }).limit(100).lean();
    return res.json({ success: true, logs });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  employeeSaveConsent,
  employeeSubmitPings,
  employeeReportLocationOff,
  adminGetLiveLocations,
  adminGetRouteHistory,
  adminGetLocationAccessLogs,
};
