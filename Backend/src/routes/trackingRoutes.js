const express = require('express');
const { requireAuth, requireEmployee } = require('../middleware/auth');
const {
  employeeSaveConsent,
  employeeSubmitPings,
  employeeReportLocationOff,
} = require('../controllers/locationTrackingController');

const router = express.Router();

router.use(requireAuth, requireEmployee);

router.post('/consent', employeeSaveConsent);
router.post('/pings', employeeSubmitPings);
router.post('/status', employeeReportLocationOff);

module.exports = router;
