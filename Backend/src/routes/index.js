const express = require('express');
const mongoose = require('mongoose');
const authRoutes = require('./authRoutes');
const attendanceRoutes = require('./attendanceRoutes');
const reportRoutes = require('./reportRoutes');
const meetingRoutes = require('./meetingRoutes');
const adminRoutes = require('./adminRoutes');
const taskRoutes = require('./taskRoutes');
const notificationRoutes = require('./notificationRoutes');
const trackingRoutes = require('./trackingRoutes');
const { requireAuth } = require('../middleware/auth');
const { listEmployeeDirectory } = require('../controllers/employeeController');

const router = express.Router();

router.get('/health', (req, res) => {
  const startup = global.__ETMS_STARTUP_STATUS || {};
  res.json({
    success: true,
    status: 'ok',
    dbState: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    hasMongoUri: Boolean(process.env.MONGODB_URI),
    startupError: mongoose.connection.readyState === 1 ? null : startup.lastError || null,
    timestamp: new Date().toISOString(),
  });
});

router.use('/auth', authRoutes);
router.use('/attendance', attendanceRoutes);
router.use('/reports', reportRoutes);
router.use('/meetings', meetingRoutes);
router.use('/tasks', taskRoutes);
router.use('/notifications', notificationRoutes);
router.use('/tracking', trackingRoutes);
router.get('/employees/directory', requireAuth, listEmployeeDirectory);
router.use('/admin', adminRoutes);

module.exports = router;
