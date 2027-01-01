const mongoose = require('mongoose');

const locationPingSchema = new mongoose.Schema(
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
    attendanceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Attendance',
      required: true,
    },
    date: {
      type: String, // YYYY-MM-DD (IST)
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    latitude: {
      type: Number,
      required: true,
      min: -90,
      max: 90,
    },
    longitude: {
      type: Number,
      required: true,
      min: -180,
      max: 180,
    },
    accuracy: {
      type: Number,
      default: null,
    },
    capturedAt: {
      type: Date,
      required: true,
    },
    syncedAt: {
      type: Date,
      default: Date.now,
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
    distanceMeters: {
      type: Number,
      default: null,
    },
    isInsideRadius: {
      type: Boolean,
      default: false,
    },
    source: {
      type: String,
      enum: ['web_pwa', 'native_app'],
      default: 'web_pwa',
    },
    isOfflineSync: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: false,
    collection: 'location_pings',
  }
);

locationPingSchema.index({ employeeId: 1, date: 1, capturedAt: 1 });
locationPingSchema.index({ date: 1, employeeId: 1 });
locationPingSchema.index({ capturedAt: 1 });

module.exports = mongoose.model('LocationPing', locationPingSchema);
