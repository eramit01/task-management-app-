const mongoose = require('mongoose');
const Notification = require('../models/Notification');
const { getTodayIST } = require('./taskController');
const { buildAdminDailySummaryData } = require('../services/taskSchedulerService');

async function listMyNotifications(req, res, next) {
  try {
    const recipientRole = req.user.role === 'super_admin' ? 'super_admin' : 'employee';
    const recipientId = req.user.id;
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));

    const [notifications, unreadCount] = await Promise.all([
      Notification.find({ recipientRole, recipientId })
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean(),
      Notification.countDocuments({ recipientRole, recipientId, isRead: false }),
    ]);

    return res.json({
      success: true,
      unreadCount,
      notifications,
    });
  } catch (err) {
    return next(err);
  }
}

async function getUnreadCount(req, res, next) {
  try {
    const recipientRole = req.user.role === 'super_admin' ? 'super_admin' : 'employee';
    const recipientId = req.user.id;
    const unreadCount = await Notification.countDocuments({
      recipientRole,
      recipientId,
      isRead: false,
    });
    return res.json({ success: true, unreadCount });
  } catch (err) {
    return next(err);
  }
}

async function markNotificationRead(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid notification ID.' });
    }
    const recipientRole = req.user.role === 'super_admin' ? 'super_admin' : 'employee';
    const updated = await Notification.findOneAndUpdate(
      { _id: id, recipientRole, recipientId: req.user.id },
      { $set: { isRead: true, readAt: new Date() } },
      { new: true }
    ).lean();

    if (!updated) {
      return res.status(404).json({ success: false, message: 'Notification not found.' });
    }
    return res.json({ success: true, notification: updated });
  } catch (err) {
    return next(err);
  }
}

async function markAllNotificationsRead(req, res, next) {
  try {
    const recipientRole = req.user.role === 'super_admin' ? 'super_admin' : 'employee';
    await Notification.updateMany(
      { recipientRole, recipientId: req.user.id, isRead: false },
      { $set: { isRead: true, readAt: new Date() } }
    );
    return res.json({ success: true, message: 'All notifications marked as read.' });
  } catch (err) {
    return next(err);
  }
}

async function getAdminDailySummary(req, res, next) {
  try {
    const todayIST = await getTodayIST();
    const summary = await buildAdminDailySummaryData(todayIST);
    return res.json({ success: true, summary });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listMyNotifications,
  getUnreadCount,
  markNotificationRead,
  markAllNotificationsRead,
  getAdminDailySummary,
};
