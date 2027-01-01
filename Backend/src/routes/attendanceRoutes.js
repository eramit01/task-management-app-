const express = require('express');
const {
  punchIn,
  punchOut,
  getTodayAttendance,
  getMyAttendance,
  getEmployeeDashboardBundle,
} = require('../controllers/attendanceController');
const {
  employeeCreateManualPunchRequest,
  employeeListMyManualRequests,
  downloadManualPunchPhoto,
} = require('../controllers/manualPunchController');
const { requireAuth, requireEmployee } = require('../middleware/auth');
const { handleAttendancePhotoUpload } = require('../middleware/upload');

const router = express.Router();

router.use(requireAuth);

// Shared RBAC-protected manual approval photo download (Admin or owning Employee)
router.get('/manual-requests/:id/photo', downloadManualPunchPhoto);

router.use(requireEmployee);

router.post('/punch-in', punchIn);
router.post('/punch-out', punchOut);
router.get('/today', getTodayAttendance);
router.get('/my', getMyAttendance);
router.get('/dashboard-bundle', getEmployeeDashboardBundle);
router.post('/manual-request', handleAttendancePhotoUpload('photo'), employeeCreateManualPunchRequest);
router.get('/manual-requests', employeeListMyManualRequests);

module.exports = router;
