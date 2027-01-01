const Employee = require('../models/Employee');
const Admin = require('../models/Admin');

const userCache = new Map();
const USER_CACHE_TTL_MS = 60 * 1000; // 60 seconds

function invalidateUserCache(userId) {
  if (!userId) return;
  userCache.delete(`employee:${userId}`);
  userCache.delete(`super_admin:${userId}`);
}

async function requireAuth(req, res, next) {
  try {
    if (!req.session || !req.session.user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required. Please log in.',
      });
    }

    const { id, role } = req.session.user;
    const currentSid = req.sessionID;
    const cacheKey = `${role}:${id}`;
    const cached = userCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      if (cached.activeSessionId && cached.activeSessionId !== currentSid) {
        req.session.destroy(() => {});
        res.clearCookie('etms.sid');
        return res.status(401).json({
          success: false,
          code: 'SESSION_REPLACED',
          message: 'You were signed out because your account was logged in on another device.',
        });
      }
      req.user = cached.user;
      return next();
    }

    if (role === 'super_admin') {
      const admin = await Admin.findById(id).select('name email status activeSessionId').lean();
      if (!admin || admin.status !== 'active') {
        userCache.delete(cacheKey);
        req.session.destroy(() => {});
        return res.status(401).json({ success: false, message: 'Admin session is no longer valid.' });
      }
      if (admin.activeSessionId && admin.activeSessionId !== currentSid) {
        req.session.destroy(() => {});
        res.clearCookie('etms.sid');
        return res.status(401).json({
          success: false,
          code: 'SESSION_REPLACED',
          message: 'You were signed out because your account was logged in on another device.',
        });
      }
      const userObj = {
        id: admin._id,
        name: admin.name,
        email: admin.email,
        role: 'super_admin',
      };
      userCache.set(cacheKey, {
        user: userObj,
        activeSessionId: admin.activeSessionId || currentSid,
        expiresAt: Date.now() + USER_CACHE_TTL_MS,
      });
      req.user = userObj;
      return next();
    }

    if (role === 'employee') {
      const employee = await Employee.findById(id)
        .select('employeeNumber name department designation requiredWorkingHours status activeSessionId')
        .lean();
      if (!employee || employee.status !== 'active') {
        userCache.delete(cacheKey);
        req.session.destroy(() => {});
        return res.status(401).json({ success: false, message: 'Employee account is inactive or not found.' });
      }
      if (employee.activeSessionId && employee.activeSessionId !== currentSid) {
        req.session.destroy(() => {});
        res.clearCookie('etms.sid');
        return res.status(401).json({
          success: false,
          code: 'SESSION_REPLACED',
          message: 'You were signed out because your account was logged in on another device.',
        });
      }
      const userObj = {
        id: employee._id,
        employeeNumber: employee.employeeNumber,
        name: employee.name,
        department: employee.department,
        designation: employee.designation,
        requiredWorkingHours: employee.requiredWorkingHours ?? 8,
        role: 'employee',
      };
      userCache.set(cacheKey, {
        user: userObj,
        activeSessionId: employee.activeSessionId || currentSid,
        expiresAt: Date.now() + USER_CACHE_TTL_MS,
      });
      req.user = userObj;
      return next();
    }

    return res.status(401).json({ success: false, message: 'Invalid session role.' });
  } catch (err) {
    return next(err);
  }
}

function requireEmployee(req, res, next) {
  if (!req.user || req.user.role !== 'employee') {
    return res.status(403).json({
      success: false,
      message: 'Access restricted to employees.',
    });
  }
  return next();
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'super_admin') {
    return res.status(403).json({
      success: false,
      message: 'Access restricted to Super Admin.',
    });
  }
  return next();
}

module.exports = {
  requireAuth,
  requireEmployee,
  requireAdmin,
  invalidateUserCache,
};
