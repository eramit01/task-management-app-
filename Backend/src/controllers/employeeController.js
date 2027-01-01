const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const Employee = require('../models/Employee');
const Store = require('../models/Store');
const Attendance = require('../models/Attendance');
const DailyReport = require('../models/DailyReport');
const { logAudit } = require('../utils/auditLogger');
const { invalidateUserCache } = require('../middleware/auth');

async function resolveAssignedStores(rawStoreIds) {
  if (!Array.isArray(rawStoreIds)) return [];
  const validIds = rawStoreIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
  if (validIds.length === 0) return [];
  const stores = await Store.find({ _id: { $in: validIds } }).select('_id').lean();
  return stores.map((s) => s._id);
}

async function createEmployee(req, res, next) {
  try {
    const { employeeNumber, name, password, department, designation, joiningDate, contactNumber, requiredWorkingHours, assignedStores } = req.body || {};

    if (!employeeNumber || !name) {
      return res.status(400).json({
        success: false,
        message: 'Employee Number and Name are required.',
      });
    }

    const normalizedNum = String(employeeNumber).trim().toUpperCase();
    const existing = await Employee.findOne({ employeeNumber: normalizedNum });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: `Employee Number ${normalizedNum} already exists.`,
      });
    }

    const parsedHours = Number(requiredWorkingHours);
    const validHours = !Number.isNaN(parsedHours) && parsedHours >= 0.5 && parsedHours <= 24 ? parsedHours : 8;

    let storeIds = await resolveAssignedStores(assignedStores);
    if (storeIds.length === 0 && assignedStores === undefined) {
      const defaultStore = await Store.findOne({ isDefaultMigrated: true, status: 'active' }).select('_id').lean();
      if (defaultStore) storeIds = [defaultStore._id];
    }

    const rawPassword = password !== undefined && String(password).trim() ? String(password).trim() : normalizedNum;
    if (rawPassword.length < 4) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 4 characters long.',
      });
    }
    const passwordHash = await bcrypt.hash(rawPassword, 10);

    const employee = await Employee.create({
      employeeNumber: normalizedNum,
      name: String(name).trim(),
      passwordHash,
      department: department ? String(department).trim() : '',
      designation: designation ? String(designation).trim() : '',
      joiningDate: joiningDate ? new Date(joiningDate) : new Date(),
      contactNumber: contactNumber ? String(contactNumber).trim() : '',
      requiredWorkingHours: validHours,
      assignedStores: storeIds,
      role: 'employee',
      status: 'active',
    });

    const safeEmployee = employee.toObject();
    delete safeEmployee.passwordHash;

    await logAudit({
      req,
      actorId: req.user.id,
      actorRole: 'super_admin',
      actorName: req.user.name,
      action: 'EMPLOYEE_CREATED',
      targetCollection: 'employees',
      targetId: employee._id,
      newValue: { employeeNumber: employee.employeeNumber, name: employee.name },
    });

    return res.status(201).json({
      success: true,
      message: 'Employee created successfully.',
      employee: safeEmployee,
    });
  } catch (err) {
    return next(err);
  }
}

async function listEmployees(req, res, next) {
  try {
    const { status, department, search } = req.query;
    const query = {};
    if (status && status !== 'all') query.status = status;
    if (department) query.department = department;
    if (search && String(search).trim()) {
      const regex = new RegExp(String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [
        { employeeNumber: regex },
        { name: regex },
        { department: regex },
        { designation: regex },
      ];
    }

    const employees = await Employee.find(query)
      .populate('assignedStores', 'name radiusMeters status')
      .sort({ employeeNumber: 1 })
      .lean();
    return res.json({ success: true, employees });
  } catch (err) {
    return next(err);
  }
}

// Lightweight active employee list for meeting participant dropdowns (accessible to employees too)
async function listEmployeeDirectory(req, res, next) {
  try {
    const employees = await Employee.find({ status: 'active' })
      .select('_id employeeNumber name department')
      .sort({ employeeNumber: 1 })
      .lean();
    return res.json({ success: true, employees });
  } catch (err) {
    return next(err);
  }
}

async function getEmployee(req, res, next) {
  try {
    const employee = await Employee.findById(req.params.id).lean();
    if (!employee) {
      return res.status(404).json({ success: false, message: 'Employee not found.' });
    }

    const [recentAttendance, recentReports] = await Promise.all([
      Attendance.find({ employeeId: employee._id }).sort({ date: -1 }).limit(15).lean(),
      DailyReport.find({ employeeId: employee._id }).sort({ workDate: -1 }).limit(10).lean(),
    ]);

    return res.json({
      success: true,
      employee,
      recentAttendance,
      recentReports,
    });
  } catch (err) {
    return next(err);
  }
}

async function updateEmployee(req, res, next) {
  try {
    const employee = await Employee.findById(req.params.id);
    if (!employee) {
      return res.status(404).json({ success: false, message: 'Employee not found.' });
    }

    const oldValue = {
      employeeNumber: employee.employeeNumber,
      name: employee.name,
      department: employee.department,
      designation: employee.designation,
      contactNumber: employee.contactNumber,
    };

    const { employeeNumber, name, password, department, designation, joiningDate, contactNumber, requiredWorkingHours, assignedStores } = req.body || {};

    if (employeeNumber !== undefined) {
      const normalizedNum = String(employeeNumber).trim().toUpperCase();
      if (normalizedNum !== employee.employeeNumber) {
        const duplicate = await Employee.findOne({ employeeNumber: normalizedNum });
        if (duplicate) {
          return res.status(409).json({
            success: false,
            message: `Employee Number ${normalizedNum} is already in use.`,
          });
        }
        employee.employeeNumber = normalizedNum;
      }
    }
    if (name !== undefined) employee.name = String(name).trim();
    if (department !== undefined) employee.department = String(department).trim();
    if (designation !== undefined) employee.designation = String(designation).trim();
    if (joiningDate !== undefined && joiningDate) employee.joiningDate = new Date(joiningDate);
    if (contactNumber !== undefined) employee.contactNumber = String(contactNumber).trim();
    if (requiredWorkingHours !== undefined) {
      const parsedHours = Number(requiredWorkingHours);
      if (Number.isNaN(parsedHours) || parsedHours < 0.5 || parsedHours > 24) {
        return res.status(400).json({
          success: false,
          message: 'Required working hours must be between 0.5 and 24.',
        });
      }
      employee.requiredWorkingHours = parsedHours;
    }
    if (assignedStores !== undefined) {
      employee.assignedStores = await resolveAssignedStores(assignedStores);
    }
    if (password !== undefined && String(password).trim() !== '') {
      const nextPass = String(password).trim();
      if (nextPass.length < 4) {
        return res.status(400).json({
          success: false,
          message: 'Password must be at least 4 characters long.',
        });
      }
      employee.passwordHash = await bcrypt.hash(nextPass, 10);
      employee.activeSessionId = null; // Force re-login with new password
    }

    await employee.save();
    invalidateUserCache(employee._id);

    await logAudit({
      req,
      actorId: req.user.id,
      actorRole: 'super_admin',
      actorName: req.user.name,
      action: 'EMPLOYEE_UPDATED',
      targetCollection: 'employees',
      targetId: employee._id,
      oldValue,
      newValue: {
        employeeNumber: employee.employeeNumber,
        name: employee.name,
        department: employee.department,
        designation: employee.designation,
        contactNumber: employee.contactNumber,
      },
    });

    return res.json({
      success: true,
      message: 'Employee updated successfully.',
      employee,
    });
  } catch (err) {
    return next(err);
  }
}

async function updateEmployeeStatus(req, res, next) {
  try {
    const employee = await Employee.findById(req.params.id);
    if (!employee) {
      return res.status(404).json({ success: false, message: 'Employee not found.' });
    }

    const { status } = req.body || {};
    if (!['active', 'inactive'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Status must be active or inactive.' });
    }

    const oldStatus = employee.status;
    employee.status = status;
    await employee.save();
    invalidateUserCache(employee._id);

    await logAudit({
      req,
      actorId: req.user.id,
      actorRole: 'super_admin',
      actorName: req.user.name,
      action: status === 'active' ? 'EMPLOYEE_REACTIVATED' : 'EMPLOYEE_DEACTIVATED',
      targetCollection: 'employees',
      targetId: employee._id,
      oldValue: { status: oldStatus },
      newValue: { status },
    });

    return res.json({
      success: true,
      message: `Employee ${status === 'active' ? 'reactivated' : 'deactivated'}.`,
      employee,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  createEmployee,
  listEmployees,
  listEmployeeDirectory,
  getEmployee,
  updateEmployee,
  updateEmployeeStatus,
};
