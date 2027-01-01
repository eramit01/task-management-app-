const express = require('express');
const { requireAuth, requireEmployee } = require('../middleware/auth');
const { handleTaskFilesUpload } = require('../middleware/upload');
const {
  employeeGetTodayTasks,
  employeeGetUpcomingTasks,
  employeeGetTask,
  employeeUpdateTask,
  employeeAddComment,
  employeeUploadProof,
  downloadTaskFile,
} = require('../controllers/taskController');

const router = express.Router();

router.use(requireAuth);

// Shared RBAC-protected file download (Admin or owning Employee)
router.get('/:id/files/:fileId', downloadTaskFile);

// Employee-only task endpoints
router.get('/today', requireEmployee, employeeGetTodayTasks);
router.get('/upcoming', requireEmployee, employeeGetUpcomingTasks);
router.get('/:id', requireEmployee, employeeGetTask);
router.patch('/:id', requireEmployee, employeeUpdateTask);
router.post('/:id/comments', requireEmployee, employeeAddComment);
router.post('/:id/proof', requireEmployee, handleTaskFilesUpload('files', 5), employeeUploadProof);

module.exports = router;
