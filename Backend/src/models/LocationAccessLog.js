const mongoose = require('mongoose');

const locationAccessLogSchema = new mongoose.Schema(
  {
    adminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
      required: true,
    },
    adminName: {
      type: String,
      required: true,
      trim: true,
    },
    adminEmail: {
      type: String,
      trim: true,
      default: '',
    },
    action: {
      type: String,
      enum: ['VIEW_LIVE_MAP', 'VIEW_ROUTE_HISTORY'],
      required: true,
    },
    targetEmployeeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Employee',
      default: null,
    },
    targetEmployeeName: {
      type: String,
      trim: true,
      default: '',
    },
    targetDate: {
      type: String,
      default: '',
    },
    ipAddress: {
      type: String,
      default: '',
    },
    viewedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: false,
    collection: 'location_access_logs',
  }
);

locationAccessLogSchema.index({ viewedAt: -1 });
locationAccessLogSchema.index({ adminId: 1, viewedAt: -1 });

module.exports = mongoose.model('LocationAccessLog', locationAccessLogSchema);
