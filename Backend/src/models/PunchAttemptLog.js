const mongoose = require('mongoose');

const punchAttemptLogSchema = new mongoose.Schema(
  {
    employeeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Employee',
      required: true,
    },
    employeeNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    employeeName: {
      type: String,
      trim: true,
      default: '',
    },
    date: {
      type: String, // YYYY-MM-DD (IST)
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    attemptType: {
      type: String,
      enum: ['punch_in', 'punch_out'],
      default: 'punch_in',
    },
    reasonCode: {
      type: String,
      enum: [
        'OUTSIDE_RADIUS',
        'POOR_GPS_ACCURACY',
        'NO_ASSIGNED_STORES',
        'GPS_UNAVAILABLE',
        'IP_BLOCKED',
      ],
      required: true,
    },
    nearestStoreId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Store',
      default: null,
    },
    nearestStoreName: {
      type: String,
      trim: true,
      default: '',
    },
    distanceMeters: { type: Number, default: null },
    allowedRadiusMeters: { type: Number, default: null },
    accuracy: { type: Number, default: null },
    maxAllowedAccuracy: { type: Number, default: null },
    latitude: { type: Number, default: null },
    longitude: { type: Number, default: null },
    ipAddress: { type: String, default: '' },
    message: { type: String, trim: true, default: '' },
  },
  {
    timestamps: true,
    collection: 'punch_attempt_logs',
  }
);

punchAttemptLogSchema.index({ date: -1, createdAt: -1 });
punchAttemptLogSchema.index({ employeeId: 1, date: -1 });
punchAttemptLogSchema.index({ nearestStoreId: 1, date: -1 });
punchAttemptLogSchema.index({ reasonCode: 1, date: -1 });

module.exports = mongoose.model('PunchAttemptLog', punchAttemptLogSchema);
