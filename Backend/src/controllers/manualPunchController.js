const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ManualPunchRequest = require('../models/ManualPunchRequest');
const PunchAttemptLog = require('../models/PunchAttemptLog');
const Attendance = require('../models/Attendance');
const Employee = require('../models/Employee');
const Store = require('../models/Store');
const Admin = require('../models/Admin');
const { ATTENDANCE_UPLOAD_DIR } = require('../middleware/upload');
const { getOfficeSettingsDoc } = require('../services/settingsService');
const { createNotification } = require('../services/notificationService');
const { calculateDistanceMeters } = require('../utils/geoUtils');
const {
  DEFAULT_TZ,
  getDateStringInTZ,
  getTimeStringInTZ,
  isTimeAfter,
  getMonthDateRange,
} = require('../utils/dateUtils');
const { logAudit } = require('../utils/auditLogger');

// ==================== EMPLOYEE: MANUAL APPROVAL REQUEST ====================

async function employeeCreateManualPunchRequest(req, res, next) {
  try {
    const settings = await getOfficeSettingsDoc();
    const tz = settings.timezone || DEFAULT_TZ;
    const now = new Date();
    const todayStr = getDateStringInTZ(now, tz);

    const existingAtt = await Attendance.findOne({ employeeId: req.user.id, date: todayStr }).lean();
    if (existingAtt && existingAtt.punchIn?.timestamp) {
      return res.status(409).json({ success: false, message: 'You have already Punched In today.' });
    }

    const existingPending = await ManualPunchRequest.findOne({
      employeeId: req.user.id,
      date: todayStr,
      status: 'pending',
    }).lean();
    if (existingPending) {
      return res.status(409).json({
        success: false,
        message: 'You already have a pending manual approval request for today.',
        request: existingPending,
      });
    }

    const { storeId, reason, latitude, longitude, accuracy } = req.body || {};
    if (!reason || !String(reason).trim()) {
      return res.status(400).json({ success: false, message: 'Please provide a reason for manual punch-in approval.' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please upload a photo as proof for manual approval.' });
    }

    const emp = await Employee.findById(req.user.id)
      .populate('assignedStores')
      .lean();
    const activeAssignedStores = (emp?.assignedStores || []).filter((s) => s && s.status === 'active');

    let targetStore = null;
    if (storeId && mongoose.Types.ObjectId.isValid(storeId)) {
      targetStore = activeAssignedStores.find((s) => s._id.toString() === String(storeId));
    }
    if (!targetStore && activeAssignedStores.length > 0) {
      targetStore = activeAssignedStores[0];
    }
    if (!targetStore) {
      return res.status(400).json({
        success: false,
        message: 'No active assigned store found for your account. Please contact your Super Admin.',
      });
    }

    const lat = latitude !== undefined && latitude !== '' ? Number(latitude) : null;
    const lng = longitude !== undefined && longitude !== '' ? Number(longitude) : null;
    const acc = accuracy !== undefined && accuracy !== '' ? Math.round(Number(accuracy)) : null;
    const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);
    const distanceMeters = hasCoords
      ? calculateDistanceMeters(lat, lng, targetStore.latitude, targetStore.longitude)
      : null;

    const photo = {
      fileId: crypto.randomUUID(),
      originalName: req.file.originalname || req.file.filename,
      storedName: req.file.filename,
      mimeType: req.file.mimetype || 'image/jpeg',
      size: req.file.size || 0,
    };

    const requestDoc = await ManualPunchRequest.create({
      employeeId: req.user.id,
      employeeNumber: req.user.employeeNumber,
      employeeName: req.user.name,
      date: todayStr,
      storeId: targetStore._id,
      storeName: targetStore.name,
      reason: String(reason).trim(),
      photo,
      latitude: hasCoords ? lat : null,
      longitude: hasCoords ? lng : null,
      accuracy: Number.isFinite(acc) ? acc : null,
      distanceMeters,
      status: 'pending',
    });

    // Notify active admins
    const admins = await Admin.find({ status: 'active' }).select('_id').lean();
    await Promise.all(
      admins.map((a) =>
        createNotification({
          recipientRole: 'super_admin',
          recipientId: a._id,
          type: 'task_urgent',
          title: `Manual Punch-In Request: ${req.user.name}`,
          message: `${req.user.name} (${req.user.employeeNumber}) requested manual punch-in at ${targetStore.name}. Reason: ${requestDoc.reason}`,
        }).catch(() => {})
      )
    );

    return res.status(201).json({
      success: true,
      message: 'Manual approval request submitted. Your admin will review it shortly.',
      request: requestDoc,
    });
  } catch (err) {
    return next(err);
  }
}

async function employeeListMyManualRequests(req, res, next) {
  try {
    const requests = await ManualPunchRequest.find({ employeeId: req.user.id })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean();
    return res.json({ success: true, requests });
  } catch (err) {
    return next(err);
  }
}

async function downloadManualPunchPhoto(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid request ID.' });
    }
    const doc = await ManualPunchRequest.findById(id).lean();
    if (!doc || !doc.photo?.storedName) {
      return res.status(404).json({ success: false, message: 'Photo not found.' });
    }
    const isAdmin = req.user.role === 'super_admin';
    const isOwner = req.user.role === 'employee' && doc.employeeId.toString() === req.user.id.toString();
    if (!isAdmin && !isOwner) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const filePath = path.join(ATTENDANCE_UPLOAD_DIR, path.basename(doc.photo.storedName));
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: 'Photo file not found on server.' });
    }
    res.setHeader('Content-Type', doc.photo.mimeType || 'image/jpeg');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(doc.photo.originalName || 'proof.jpg')}`);
    return fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    return next(err);
  }
}

// ==================== ADMIN: REVIEW MANUAL REQUESTS ====================

async function adminListManualPunchRequests(req, res, next) {
  try {
    const { status, date, storeId } = req.query;
    const query = {};
    if (status && ['pending', 'approved', 'rejected'].includes(status)) query.status = status;
    if (date) query.date = date;
    if (storeId && mongoose.Types.ObjectId.isValid(storeId)) query.storeId = storeId;

    const requests = await ManualPunchRequest.find(query)
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    const pendingCount = await ManualPunchRequest.countDocuments({ status: 'pending' });
    return res.json({ success: true, pendingCount, requests });
  } catch (err) {
    return next(err);
  }
}

async function adminReviewManualPunchRequest(req, res, next) {
  try {
    const { id } = req.params;
    const { decision, reviewNote = '' } = req.body || {};
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid request ID.' });
    }
    if (!['approved', 'rejected'].includes(decision)) {
      return res.status(400).json({ success: false, message: 'Decision must be approved or rejected.' });
    }

    const reqDoc = await ManualPunchRequest.findById(id);
    if (!reqDoc) return res.status(404).json({ success: false, message: 'Manual punch request not found.' });
    if (reqDoc.status !== 'pending') {
      return res.status(409).json({ success: false, message: `Request has already been ${reqDoc.status}.` });
    }

    const settings = await getOfficeSettingsDoc();
    const tz = settings.timezone || DEFAULT_TZ;

    reqDoc.status = decision;
    reqDoc.reviewedBy = req.user.id;
    reqDoc.reviewedByName = req.user.name;
    reqDoc.reviewedAt = new Date();
    reqDoc.reviewNote = String(reviewNote || '').trim();

    let attendanceRecord = null;

    if (decision === 'approved') {
      let existingAtt = await Attendance.findOne({ employeeId: reqDoc.employeeId, date: reqDoc.date });
      const punchTime = reqDoc.createdAt || new Date();
      const timeHHMM = getTimeStringInTZ(punchTime, tz);
      const isLate = isTimeAfter(timeHHMM, settings.lateThresholdTime || '10:15');

      if (!existingAtt) {
        attendanceRecord = await Attendance.create({
          employeeId: reqDoc.employeeId,
          employeeNumber: reqDoc.employeeNumber,
          date: reqDoc.date,
          punchIn: {
            timestamp: punchTime,
            ipAddress: null,
            storeId: reqDoc.storeId,
            storeName: reqDoc.storeName,
            manualApprovalId: reqDoc._id,
            location:
              reqDoc.latitude != null && reqDoc.longitude != null
                ? {
                    latitude: reqDoc.latitude,
                    longitude: reqDoc.longitude,
                    accuracy: reqDoc.accuracy,
                    distanceMeters: reqDoc.distanceMeters,
                  }
                : null,
            verification: {
              ipVerified: false,
              gpsVerified: false,
              ipCheckEnabled: Boolean(settings.ipVerificationEnabled),
              gpsCheckEnabled: Boolean(settings.gpsVerificationEnabled),
              status: 'manual_approved',
            },
          },
          totalWorkingMinutes: 0,
          isLate,
          status: 'working',
        });
      } else if (!existingAtt.punchIn?.timestamp) {
        existingAtt.punchIn = {
          timestamp: punchTime,
          ipAddress: null,
          storeId: reqDoc.storeId,
          storeName: reqDoc.storeName,
          manualApprovalId: reqDoc._id,
          location:
            reqDoc.latitude != null && reqDoc.longitude != null
              ? {
                  latitude: reqDoc.latitude,
                  longitude: reqDoc.longitude,
                  accuracy: reqDoc.accuracy,
                  distanceMeters: reqDoc.distanceMeters,
                }
              : null,
          verification: {
            ipVerified: false,
            gpsVerified: false,
            ipCheckEnabled: Boolean(settings.ipVerificationEnabled),
            gpsCheckEnabled: Boolean(settings.gpsVerificationEnabled),
            status: 'manual_approved',
          },
        };
        existingAtt.isLate = isLate;
        existingAtt.status = 'working';
        await existingAtt.save();
        attendanceRecord = existingAtt;
      } else {
        attendanceRecord = existingAtt;
      }
      reqDoc.attendanceId = attendanceRecord._id;
    }

    await reqDoc.save();

    await createNotification({
      recipientRole: 'employee',
      recipientId: reqDoc.employeeId,
      type: decision === 'approved' ? 'task_updated' : 'task_cancelled',
      title: `Manual Punch-In ${decision === 'approved' ? 'Approved' : 'Rejected'}`,
      message:
        decision === 'approved'
          ? `Your manual punch-in request for ${reqDoc.storeName} (${reqDoc.date}) was approved by ${req.user.name}.`
          : `Your manual punch-in request for ${reqDoc.storeName} (${reqDoc.date}) was rejected.${reqDoc.reviewNote ? ` Note: ${reqDoc.reviewNote}` : ''}`,
    }).catch(() => {});

    await logAudit({
      req,
      actorId: req.user.id,
      actorRole: 'super_admin',
      actorName: req.user.name,
      action: decision === 'approved' ? 'MANUAL_PUNCH_APPROVED' : 'MANUAL_PUNCH_REJECTED',
      targetCollection: 'manual_punch_requests',
      targetId: reqDoc._id,
      newValue: { employeeNumber: reqDoc.employeeNumber, storeName: reqDoc.storeName, date: reqDoc.date, decision },
      reason: reqDoc.reviewNote,
    });

    return res.json({
      success: true,
      message: `Manual punch-in request ${decision}.`,
      request: reqDoc,
      attendance: attendanceRecord,
    });
  } catch (err) {
    return next(err);
  }
}

// ==================== ADMIN: ATTENDANCE BY STORE & REJECTED REPORTS ====================

async function adminStoreAttendanceReport(req, res, next) {
  try {
    const settings = await getOfficeSettingsDoc();
    const tz = settings.timezone || DEFAULT_TZ;
    const todayStr = getDateStringInTZ(new Date(), tz);
    const { date, month, storeId } = req.query;

    const query = {};
    if (date) {
      query.date = date;
    } else {
      const targetMonth = month && /^\d{4}-\d{2}$/.test(month) ? month : todayStr.slice(0, 7);
      const { startDate, endDate } = getMonthDateRange(targetMonth);
      query.date = { $gte: startDate, $lte: endDate };
    }
    if (storeId && mongoose.Types.ObjectId.isValid(storeId)) {
      query['punchIn.storeId'] = storeId;
    }

    const [stores, records] = await Promise.all([
      Store.find().sort({ name: 1 }).lean(),
      Attendance.find(query)
        .populate('employeeId', 'name employeeNumber department')
        .sort({ date: -1, createdAt: -1 })
        .limit(500)
        .lean(),
    ]);

    const storeSummaryMap = new Map();
    for (const st of stores) {
      storeSummaryMap.set(st._id.toString(), {
        storeId: st._id,
        storeName: st.name,
        status: st.status,
        radiusMeters: st.radiusMeters,
        totalPunches: 0,
        lateCount: 0,
        manualApprovedCount: 0,
        avgDistanceMeters: 0,
        _distSum: 0,
        _distCount: 0,
      });
    }

    const unassignedBucket = {
      storeId: null,
      storeName: 'Legacy / Unassigned Store',
      status: 'active',
      radiusMeters: null,
      totalPunches: 0,
      lateCount: 0,
      manualApprovedCount: 0,
      avgDistanceMeters: 0,
      _distSum: 0,
      _distCount: 0,
    };

    for (const rec of records) {
      const sid = rec.punchIn?.storeId ? rec.punchIn.storeId.toString() : null;
      const bucket = sid && storeSummaryMap.has(sid) ? storeSummaryMap.get(sid) : unassignedBucket;
      bucket.totalPunches += 1;
      if (rec.isLate) bucket.lateCount += 1;
      if (rec.punchIn?.verification?.status === 'manual_approved') bucket.manualApprovedCount += 1;
      if (typeof rec.punchIn?.location?.distanceMeters === 'number') {
        bucket._distSum += rec.punchIn.location.distanceMeters;
        bucket._distCount += 1;
      }
    }

    const byStore = [...storeSummaryMap.values()];
    if (unassignedBucket.totalPunches > 0) byStore.push(unassignedBucket);

    const summary = byStore.map((b) => ({
      storeId: b.storeId,
      storeName: b.storeName,
      status: b.status,
      radiusMeters: b.radiusMeters,
      totalPunches: b.totalPunches,
      lateCount: b.lateCount,
      manualApprovedCount: b.manualApprovedCount,
      avgDistanceMeters: b._distCount > 0 ? Math.round(b._distSum / b._distCount) : null,
    }));

    return res.json({
      success: true,
      summary,
      records,
    });
  } catch (err) {
    return next(err);
  }
}

async function adminRejectedAttemptsReport(req, res, next) {
  try {
    const { date, startDate, endDate, storeId, employeeId, reasonCode } = req.query;
    const query = {};
    if (date) {
      query.date = date;
    } else if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = startDate;
      if (endDate) query.date.$lte = endDate;
    }
    if (storeId && mongoose.Types.ObjectId.isValid(storeId)) query.nearestStoreId = storeId;
    if (employeeId && mongoose.Types.ObjectId.isValid(employeeId)) query.employeeId = employeeId;
    if (reasonCode) query.reasonCode = reasonCode;

    const attempts = await PunchAttemptLog.find(query)
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    return res.json({ success: true, attempts });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  employeeCreateManualPunchRequest,
  employeeListMyManualRequests,
  downloadManualPunchPhoto,
  adminListManualPunchRequests,
  adminReviewManualPunchRequest,
  adminStoreAttendanceReport,
  adminRejectedAttemptsReport,
};
