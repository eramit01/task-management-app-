const mongoose = require('mongoose');

const fileEntrySchema = new mongoose.Schema(
  {
    fileId: { type: String, required: true },
    originalName: { type: String, required: true, trim: true },
    storedName: { type: String, required: true },
    mimeType: { type: String, default: 'application/octet-stream' },
    size: { type: Number, default: 0 },
    note: { type: String, trim: true, default: '' },
    uploadedById: { type: mongoose.Schema.Types.ObjectId, default: null },
    uploadedByRole: { type: String, enum: ['super_admin', 'employee', 'system'], default: 'super_admin' },
    uploadedByName: { type: String, trim: true, default: '' },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const commentSchema = new mongoose.Schema(
  {
    authorId: { type: mongoose.Schema.Types.ObjectId, required: true },
    authorRole: { type: String, enum: ['super_admin', 'employee'], required: true },
    authorName: { type: String, required: true, trim: true },
    text: { type: String, required: true, trim: true, maxlength: 2000 },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const taskSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    description: {
      type: String,
      trim: true,
      default: '',
      maxlength: 5000,
    },
    priority: {
      type: String,
      enum: ['low', 'medium', 'high', 'urgent'],
      default: 'medium',
    },
    isUrgent: {
      type: Boolean,
      default: false,
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Employee',
      required: true,
    },
    assignedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
      required: true,
    },
    groupId: {
      type: String,
      default: null,
    },
    startDate: {
      type: String, // YYYY-MM-DD (IST)
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    dueDate: {
      type: String, // YYYY-MM-DD (IST)
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    planMonth: {
      type: String, // YYYY-MM derived from startDate
      required: true,
      match: /^\d{4}-\d{2}$/,
    },
    status: {
      type: String,
      enum: ['pending', 'in_progress', 'completed', 'cancelled'],
      default: 'pending',
    },
    progress: {
      type: Number,
      min: 0,
      max: 100,
      default: 0,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    completedDateIST: {
      type: String, // YYYY-MM-DD (IST)
      default: null,
    },
    delayReason: {
      type: String,
      trim: true,
      default: '',
      maxlength: 1000,
    },
    delayReasonUpdatedAt: {
      type: Date,
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    cancelReason: {
      type: String,
      trim: true,
      default: '',
      maxlength: 500,
    },
    attachments: {
      type: [fileEntrySchema],
      default: [],
    },
    proofOfWork: {
      type: [fileEntrySchema],
      default: [],
    },
    comments: {
      type: [commentSchema],
      default: [],
    },
    recurringRuleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'RecurringTaskRule',
      default: null,
    },
    occurrenceDate: {
      type: String, // YYYY-MM-DD (IST)
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'planned_tasks',
  }
);

taskSchema.index({ assignedTo: 1, status: 1, startDate: 1, dueDate: 1 });
taskSchema.index({ planMonth: 1, status: 1 });
taskSchema.index({ dueDate: 1, status: 1 });
taskSchema.index({ groupId: 1 });
taskSchema.index(
  { recurringRuleId: 1, assignedTo: 1, occurrenceDate: 1 },
  {
    unique: true,
    partialFilterExpression: {
      recurringRuleId: { $type: 'objectId' },
      occurrenceDate: { $type: 'string' },
    },
  }
);

module.exports = mongoose.model('Task', taskSchema);
