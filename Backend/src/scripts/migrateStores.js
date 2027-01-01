const Store = require('../models/Store');
const Employee = require('../models/Employee');
const { getOfficeSettingsDoc } = require('../services/settingsService');

/**
 * Idempotent zero-loss migration:
 * - If no stores exist yet, creates the first store from existing OfficeSettings.location.
 * - Assigns any existing employees with empty assignedStores to that first store.
 * - Never modifies or deletes any existing attendance records.
 */
async function migrateDefaultStoreIfNeeded() {
  const existingStoreCount = await Store.countDocuments();
  let defaultStore = null;

  if (existingStoreCount === 0) {
    const settings = await getOfficeSettingsDoc({ fresh: true });
    const lat = Number(settings?.location?.latitude);
    const lng = Number(settings?.location?.longitude);
    const radius = Number(settings?.location?.allowedRadiusMeters) || 100;

    defaultStore = await Store.create({
      name: (settings?.officeName || 'Main Store').trim(),
      address: 'Migrated from default office location',
      latitude: Number.isFinite(lat) ? lat : 19.076,
      longitude: Number.isFinite(lng) ? lng : 72.8777,
      radiusMeters: Math.max(10, radius),
      status: 'active',
      isDefaultMigrated: true,
    });

    console.log(`[Migration] Migrated office location to first store: "${defaultStore.name}" (${defaultStore.radiusMeters}m)`);

    // Assign all existing employees who do not yet have any assigned stores
    const assignResult = await Employee.updateMany(
      { $or: [{ assignedStores: { $exists: false } }, { assignedStores: { $size: 0 } }] },
      { $set: { assignedStores: [defaultStore._id] } }
    );
    if (assignResult.modifiedCount > 0) {
      console.log(`[Migration] Assigned ${assignResult.modifiedCount} existing employee(s) to "${defaultStore.name}"`);
    }
  } else {
    defaultStore = await Store.findOne({ isDefaultMigrated: true }).lean();
  }

  return { migrated: existingStoreCount === 0, defaultStore };
}

module.exports = { migrateDefaultStoreIfNeeded };
