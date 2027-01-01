const Notification = require('../models/Notification');

async function createNotification({
  recipientRole,
  recipientId,
  type,
  title,
  message,
  taskId = null,
  meta = null,
  dedupeKey = undefined,
}) {
  if (!recipientRole || !recipientId || !type || !title || !message) return null;
  try {
    const doc = {
      recipientRole,
      recipientId,
      type,
      title: String(title).trim(),
      message: String(message).trim(),
      taskId: taskId || null,
      meta,
    };
    if (dedupeKey) doc.dedupeKey = dedupeKey;
    return await Notification.create(doc);
  } catch (err) {
    // Ignore duplicate key error for idempotent scheduled notifications
    if (err && err.code === 11000) return null;
    throw err;
  }
}

async function notifyTaskAssigned({ task, adminName = 'Admin', isUrgent = false }) {
  const urgent = Boolean(isUrgent || task.isUrgent || task.priority === 'urgent');
  return createNotification({
    recipientRole: 'employee',
    recipientId: task.assignedTo,
    type: urgent ? 'task_urgent' : 'task_assigned',
    title: urgent ? `Urgent Task: ${task.title}` : `New Task Assigned: ${task.title}`,
    message: urgent
      ? `${adminName} assigned an URGENT task "${task.title}" (Due: ${task.dueDate}).`
      : `${adminName} assigned "${task.title}" (Start: ${task.startDate}, Due: ${task.dueDate}).`,
    taskId: task._id,
  });
}

async function notifyTaskReassigned({ task, previousAssigneeId, adminName = 'Admin' }) {
  const tasks = [
    createNotification({
      recipientRole: 'employee',
      recipientId: task.assignedTo,
      type: task.isUrgent ? 'task_urgent' : 'task_assigned',
      title: `Task Assigned to You: ${task.title}`,
      message: `${adminName} reassigned "${task.title}" to you (Due: ${task.dueDate}).`,
      taskId: task._id,
    }),
  ];
  if (previousAssigneeId && previousAssigneeId.toString() !== task.assignedTo.toString()) {
    tasks.push(
      createNotification({
        recipientRole: 'employee',
        recipientId: previousAssigneeId,
        type: 'task_reassigned',
        title: `Task Reassigned: ${task.title}`,
        message: `${adminName} reassigned "${task.title}" to another team member.`,
        taskId: task._id,
      })
    );
  }
  await Promise.all(tasks);
}

async function notifyTaskUpdated({ task, adminName = 'Admin' }) {
  if (task.status === 'cancelled') return null;
  return createNotification({
    recipientRole: 'employee',
    recipientId: task.assignedTo,
    type: 'task_updated',
    title: `Task Updated: ${task.title}`,
    message: `${adminName} updated "${task.title}" (Start: ${task.startDate}, Due: ${task.dueDate}).`,
    taskId: task._id,
  });
}

async function notifyTaskCancelled({ task, adminName = 'Admin' }) {
  return createNotification({
    recipientRole: 'employee',
    recipientId: task.assignedTo,
    type: 'task_cancelled',
    title: `Task Cancelled: ${task.title}`,
    message: task.cancelReason
      ? `${adminName} cancelled "${task.title}". Reason: ${task.cancelReason}`
      : `${adminName} cancelled "${task.title}".`,
    taskId: task._id,
  });
}

async function notifyRecurringTaskCreated({ task }) {
  return createNotification({
    recipientRole: 'employee',
    recipientId: task.assignedTo,
    type: task.isUrgent ? 'task_urgent' : 'task_assigned',
    title: `Scheduled Task: ${task.title}`,
    message: `Recurring task "${task.title}" is scheduled for ${task.startDate} (Due: ${task.dueDate}).`,
    taskId: task._id,
    dedupeKey: `recurring_assigned:${task._id}`,
  });
}

module.exports = {
  createNotification,
  notifyTaskAssigned,
  notifyTaskReassigned,
  notifyTaskUpdated,
  notifyTaskCancelled,
  notifyRecurringTaskCreated,
};
