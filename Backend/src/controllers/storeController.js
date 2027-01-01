const mongoose = require('mongoose');
const Store = require('../models/Store');
const Employee = require('../models/Employee');
const { logAudit } = require('../utils/auditLogger');
const { invalidateUserCache } = require('../middleware/auth');

function parseCoordinate(val, min, max) {
  const num = Number(val);
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return num;
}

async function adminListStores(req, res, next) {
  try {
    const { status } = req.query;
    const query = {};
    if (status && ['active', 'inactive'].includes(status)) {
      query.status = status;
    }

    const [stores, counts] = await Promise.all([
      Store.find(query).sort({ status: 1, name: 1 }).lean(),
      Employee.aggregate([
        { $match: { status: 'active' } },
        { $unwind: '$assignedStores' },
        { $group: { _id: '$assignedStores', count: { $sum: 1 } } },
      ]),
    ]);

    const countMap = new Map(counts.map((c) => [c._id.toString(), c.count]));
    const enriched = stores.map((s) => ({
      ...s,
      assignedEmployeeCount: countMap.get(s._id.toString()) || 0,
    }));

    return res.json({ success: true, stores: enriched });
  } catch (err) {
    return next(err);
  }
}

async function adminCreateStore(req, res, next) {
  try {
    const { name, address = '', latitude, longitude, radiusMeters = 100 } = req.body || {};

    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, message: 'Store name is required.' });
    }

    const lat = parseCoordinate(latitude, -90, 90);
    const lng = parseCoordinate(longitude, -180, 180);
    if (lat === null || lng === null) {
      return res.status(400).json({ success: false, message: 'Valid latitude and longitude are required.' });
    }

    const radius = Math.round(Number(radiusMeters));
    if (!Number.isFinite(radius) || radius < 10 || radius > 50000) {
      return res.status(400).json({ success: false, message: 'Radius must be between 10 and 50,000 metres.' });
    }

    const store = await Store.create({
      name: String(name).trim(),
      address: String(address || '').trim(),
      latitude: lat,
      longitude: lng,
      radiusMeters: radius,
      status: 'active',
      createdBy: req.user.id,
    });

    await logAudit({
      req,
      actorId: req.user.id,
      actorRole: 'super_admin',
      actorName: req.user.name,
      action: 'STORE_CREATED',
      targetCollection: 'stores',
      targetId: store._id,
      newValue: { name: store.name, latitude: store.latitude, longitude: store.longitude, radiusMeters: store.radiusMeters },
    });

    return res.status(201).json({
      success: true,
      message: `Store "${store.name}" created.`,
      store,
    });
  } catch (err) {
    return next(err);
  }
}

async function adminUpdateStore(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid store ID.' });
    }

    const store = await Store.findById(id);
    if (!store) {
      return res.status(404).json({ success: false, message: 'Store not found.' });
    }

    const oldValue = {
      name: store.name,
      address: store.address,
      latitude: store.latitude,
      longitude: store.longitude,
      radiusMeters: store.radiusMeters,
      status: store.status,
    };

    const { name, address, latitude, longitude, radiusMeters, status } = req.body || {};

    if (name !== undefined) {
      if (!String(name).trim()) {
        return res.status(400).json({ success: false, message: 'Store name cannot be empty.' });
      }
      store.name = String(name).trim();
    }
    if (address !== undefined) store.address = String(address || '').trim();
    if (latitude !== undefined) {
      const lat = parseCoordinate(latitude, -90, 90);
      if (lat === null) return res.status(400).json({ success: false, message: 'Invalid latitude.' });
      store.latitude = lat;
    }
    if (longitude !== undefined) {
      const lng = parseCoordinate(longitude, -180, 180);
      if (lng === null) return res.status(400).json({ success: false, message: 'Invalid longitude.' });
      store.longitude = lng;
    }
    if (radiusMeters !== undefined) {
      const radius = Math.round(Number(radiusMeters));
      if (!Number.isFinite(radius) || radius < 10 || radius > 50000) {
        return res.status(400).json({ success: false, message: 'Radius must be between 10 and 50,000 metres.' });
      }
      store.radiusMeters = radius;
    }
    if (status !== undefined && ['active', 'inactive'].includes(status)) {
      store.status = status;
    }

    await store.save();

    await logAudit({
      req,
      actorId: req.user.id,
      actorRole: 'super_admin',
      actorName: req.user.name,
      action: 'STORE_UPDATED',
      targetCollection: 'stores',
      targetId: store._id,
      oldValue,
      newValue: {
        name: store.name,
        address: store.address,
        latitude: store.latitude,
        longitude: store.longitude,
        radiusMeters: store.radiusMeters,
        status: store.status,
      },
    });

    return res.json({
      success: true,
      message: `Store "${store.name}" updated.`,
      store,
    });
  } catch (err) {
    return next(err);
  }
}

async function adminUpdateStoreStatus(req, res, next) {
  try {
    const { id } = req.params;
    const { status } = req.body || {};
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid store ID.' });
    }
    if (!['active', 'inactive'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Status must be active or inactive.' });
    }

    const store = await Store.findById(id);
    if (!store) return res.status(404).json({ success: false, message: 'Store not found.' });

    const oldStatus = store.status;
    store.status = status;
    await store.save();

    await logAudit({
      req,
      actorId: req.user.id,
      actorRole: 'super_admin',
      actorName: req.user.name,
      action: status === 'active' ? 'STORE_REACTIVATED' : 'STORE_DEACTIVATED',
      targetCollection: 'stores',
      targetId: store._id,
      oldValue: { status: oldStatus },
      newValue: { status },
    });

    return res.json({
      success: true,
      message: `Store "${store.name}" ${status === 'active' ? 'activated' : 'deactivated'}.`,
      store,
    });
  } catch (err) {
    return next(err);
  }
}

async function adminBulkAssignStores(req, res, next) {
  try {
    const { employeeIds = [], storeIds = [], mode = 'replace' } = req.body || {};

    if (!Array.isArray(employeeIds) || employeeIds.length === 0) {
      return res.status(400).json({ success: false, message: 'Select at least one employee.' });
    }
    if (!Array.isArray(storeIds)) {
      return res.status(400).json({ success: false, message: 'storeIds must be an array.' });
    }

    const validEmpIds = employeeIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
    const validStoreIds = storeIds.filter((id) => mongoose.Types.ObjectId.isValid(id));

    if (validEmpIds.length === 0) {
      return res.status(400).json({ success: false, message: 'No valid employee IDs provided.' });
    }

    // Verify stores exist when assigning
    const existingStores = validStoreIds.length
      ? await Store.find({ _id: { $in: validStoreIds } }).select('_id name').lean()
      : [];
    const verifiedStoreObjectIds = existingStores.map((s) => s._id);

    let updateOp;
    if (mode === 'add') {
      updateOp = { $addToSet: { assignedStores: { $each: verifiedStoreObjectIds } } };
    } else if (mode === 'remove') {
      updateOp = { $pull: { assignedStores: { $in: verifiedStoreObjectIds } } };
    } else {
      updateOp = { $set: { assignedStores: verifiedStoreObjectIds } };
    }

    const result = await Employee.updateMany({ _id: { $in: validEmpIds } }, updateOp);
    validEmpIds.forEach((id) => invalidateUserCache(id));

    await logAudit({
      req,
      actorId: req.user.id,
      actorRole: 'super_admin',
      actorName: req.user.name,
      action: 'STORES_BULK_ASSIGNED',
      targetCollection: 'employees',
      newValue: {
        mode,
        employeeCount: result.modifiedCount,
        storeNames: existingStores.map((s) => s.name),
      },
    });

    return res.json({
      success: true,
      message: `Updated store assignments for ${validEmpIds.length} employee(s).`,
      matchedCount: result.matchedCount,
      modifiedCount: result.modifiedCount,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  adminListStores,
  adminCreateStore,
  adminUpdateStore,
  adminUpdateStoreStatus,
  adminBulkAssignStores,
};
