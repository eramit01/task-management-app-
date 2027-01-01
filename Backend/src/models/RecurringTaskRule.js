const mongoose = require('mongoose');

const recurringFileSchema = new mongoose.Schema(
  {
    fileId: { type: String, required: true },
    originalName: { type: String, required: true, trim: true },
    storedName: { type: String, required: true },
    mimeType: { type: String, default: 'application/octet-stream' },
    size: { type: Number, default: 0 },
    uploadedById: { type: mongoose.Schema.Types.ObjectId, default: null },
    uploadedByRole: { type: String, enum: ['super_admin', 'employee', 'system'], default: 'super_admin' },
    uploadedByName: { type: String, trim: true, default: '' },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const recurringTaskRuleSchema = new mongoose.Schema(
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
    assignees: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Employee' }],
      required: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'At least one assignee is required.',
      },
    },
    frequency: {
      type: String,
      enum: ['daily', 'weekly', 'monthly'],
      required: true,
    },
    daysOfWeek: {
      type: [Number], // 0=Sun..6=Sat (for weekly)
      default: [],
    },
    dayOfMonth: {
      type: Number, // 1..31 (for monthly; clamped to last day of month)
      min: 1,
      max: 31,
      default: 1,
    },
    durationDays: {
      type: Number,
      min: 1,
      max: 90,
      default: 1,
    },
    startDate: {
      type: String, // YYYY-MM-DD (IST)
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    endDate: {
      type: String, // YYYY-MM-DD (IST) or null
      default: null,
    },
    attachments: {
      type: [recurringFileSchema],
      default: [],
    },
    active: {
      type: Boolean,
      default: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
      required: true,
    },
  },
  {
    timestamps: true,
    collection: 'task_recurring_rules',
  }
);

recurringTaskRuleSchema.index({ active: 1, frequency: 1 });

module.exports = mongoose.model('RecurringTaskRule', recurringTaskRuleSchema);
