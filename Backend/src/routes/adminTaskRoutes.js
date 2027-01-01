const express = require('express');
const { handleTaskFilesUpload } = require('../middleware/upload');
const {
  adminCreateTask,
  adminParseVoiceTask,
  adminListTasks,
  adminGetTask,
  adminUpdateTask,
  adminReassignTask,
  adminCancelTask,
  adminAddComment,
  adminGetTaskDashboard,
} = require('../controllers/taskController');
const {
  adminGetMonthlyPlanner,
  adminCopyLastMonthPlan,
  adminListRecurringRules,
  adminCreateRecurringRule,
  adminUpdateRecurringRule,
  adminDeleteRecurringRule,
} = require('../controllers/taskPlannerController');
const { getAdminDailySummary } = require('../controllers/notificationController');

const router = express.Router();

// Dashboard & analytics
router.get('/dashboard', adminGetTaskDashboard);
router.get('/daily-summary', getAdminDailySummary);

// Monthly Planner & Copy Last Month
router.get('/planner', adminGetMonthlyPlanner);
router.post('/planner/copy-last-month', adminCopyLastMonthPlan);

// Recurring Task Rules
router.get('/recurring', adminListRecurringRules);
router.post('/recurring', handleTaskFilesUpload('files', 5), adminCreateRecurringRule);
router.patch('/recurring/:id', adminUpdateRecurringRule);
router.delete('/recurring/:id', adminDeleteRecurringRule);

// Voice-to-Task smart parser
router.post('/parse-voice', adminParseVoiceTask);

// Core CRUD + Assign / Reassign / Cancel / Comments
router.post('/', handleTaskFilesUpload('files', 5), adminCreateTask);
router.get('/', adminListTasks);
router.get('/:id', adminGetTask);
router.patch('/:id', handleTaskFilesUpload('files', 5), adminUpdateTask);
router.patch('/:id/reassign', adminReassignTask);
router.patch('/:id/cancel', adminCancelTask);
router.post('/:id/comments', adminAddComment);

module.exports = router;
