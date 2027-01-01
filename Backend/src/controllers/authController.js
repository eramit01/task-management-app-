const bcrypt = require('bcryptjs');
const Employee = require('../models/Employee');
const Admin = require('../models/Admin');
const { logAudit } = require('../utils/auditLogger');
const { invalidateUserCache } = require('../middleware/auth');
const { signAuthToken, verifyAuthToken } = require('../utils/tokenUtils');

function destroySessionInStore(sessionStore, sid) {
  return new Promise((resolve) => {
    if (!sessionStore || !sid) return resolve();
    sessionStore.destroy(sid, () => resolve());
  });
}

async function employeeLogin(req, res, next) {
  try {
    const rawNumber = req.body?.employeeNumber;
    const rawPassword = req.body?.password;
    if (!rawNumber || typeof rawNumber !== 'string' || !rawNumber.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Employee ID is required.',
      });
    }
    if (!rawPassword || typeof rawPassword !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Password is required.',
      });
    }

    const employeeNumber = rawNumber.trim().toUpperCase();
    const employee = await Employee.findOne({ employeeNumber }).select('+passwordHash');

    if (!employee) {
      await logAudit({
        req,
        actorRole: 'system',
        action: 'EMPLOYEE_LOGIN_FAILED',
        targetCollection: 'employees',
        newValue: { employeeNumber },
        reason: 'Employee number not found',
      });
      return res.status(401).json({
        success: false,
        message: 'Invalid Employee ID or password.',
      });
    }

    if (employee.status !== 'active') {
      await logAudit({
        req,
        actorId: employee._id,
        actorRole: 'employee',
        actorName: employee.name,
        action: 'EMPLOYEE_LOGIN_BLOCKED',
        targetCollection: 'employees',
        targetId: employee._id,
        reason: 'Account is deactivated',
      });
      return res.status(403).json({
        success: false,
        message: 'Your account is deactivated. Please contact Super Admin.',
      });
    }

    let passwordMatch = false;
    if (employee.passwordHash) {
      passwordMatch = await bcrypt.compare(String(rawPassword), employee.passwordHash);
    } else if (String(rawPassword).trim().toUpperCase() === employee.employeeNumber) {
      // Zero-loss migration for legacy employees without passwordHash: first login with Employee ID sets hash
      employee.passwordHash = await bcrypt.hash(String(rawPassword).trim(), 10);
      passwordMatch = true;
    }

    if (!passwordMatch) {
      await logAudit({
        req,
        actorId: employee._id,
        actorRole: 'employee',
        actorName: employee.name,
        action: 'EMPLOYEE_LOGIN_FAILED',
        targetCollection: 'employees',
        targetId: employee._id,
        reason: 'Incorrect password',
      });
      return res.status(401).json({
        success: false,
        message: 'Invalid Employee ID or password.',
      });
    }

    const previousSessionId = employee.activeSessionId;

    req.session.regenerate((err) => {
      if (err) return next(err);

      req.session.user = {
        id: employee._id.toString(),
        employeeNumber: employee.employeeNumber,
        name: employee.name,
        role: 'employee',
      };

      req.session.save(async (saveErr) => {
        if (saveErr) return next(saveErr);

        const newSid = req.sessionID;
        employee.activeSessionId = newSid;
        await employee.save();
        invalidateUserCache(employee._id);

        // Single-session enforcement: immediately sign out any previous device
        if (previousSessionId && previousSessionId !== newSid) {
          await destroySessionInStore(req.sessionStore, previousSessionId);
        }

        await logAudit({
          req,
          actorId: employee._id,
          actorRole: 'employee',
          actorName: employee.name,
          action: 'EMPLOYEE_LOGIN_SUCCESS',
          targetCollection: 'employees',
          targetId: employee._id,
          newValue: {
            employeeNumber: employee.employeeNumber,
            replacedPreviousSession: Boolean(previousSessionId && previousSessionId !== newSid),
          },
        });

        const token = signAuthToken({
          id: employee._id,
          role: 'employee',
          sid: newSid,
        });

        return res.json({
          success: true,
          message: 'Login successful',
          token,
          user: {
            id: employee._id,
            employeeNumber: employee.employeeNumber,
            name: employee.name,
            department: employee.department,
            designation: employee.designation,
            role: 'employee',
          },
        });
      });
    });
  } catch (err) {
    return next(err);
  }
}

async function adminLogin(req, res, next) {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required.',
      });
    }

    const admin = await Admin.findOne({ email: String(email).trim().toLowerCase() });
    if (!admin) {
      await logAudit({
        req,
        actorRole: 'system',
        action: 'ADMIN_LOGIN_FAILED',
        targetCollection: 'admins',
        newValue: { email },
        reason: 'Admin not found',
      });
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.',
      });
    }

    if (admin.status !== 'active') {
      return res.status(403).json({
        success: false,
        message: 'Admin account is inactive.',
      });
    }

    const passwordMatch = await bcrypt.compare(String(password), admin.passwordHash);
    if (!passwordMatch) {
      await logAudit({
        req,
        actorId: admin._id,
        actorRole: 'super_admin',
        actorName: admin.name,
        action: 'ADMIN_LOGIN_FAILED',
        targetCollection: 'admins',
        targetId: admin._id,
        reason: 'Incorrect password',
      });
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.',
      });
    }

    const previousSessionId = admin.activeSessionId;

    req.session.regenerate((err) => {
      if (err) return next(err);

      req.session.user = {
        id: admin._id.toString(),
        email: admin.email,
        name: admin.name,
        role: 'super_admin',
      };

      req.session.save(async (saveErr) => {
        if (saveErr) return next(saveErr);

        const newSid = req.sessionID;
        admin.activeSessionId = newSid;
        await admin.save();
        invalidateUserCache(admin._id);

        // Single-session enforcement: immediately sign out any previous device
        if (previousSessionId && previousSessionId !== newSid) {
          await destroySessionInStore(req.sessionStore, previousSessionId);
        }

        await logAudit({
          req,
          actorId: admin._id,
          actorRole: 'super_admin',
          actorName: admin.name,
          action: 'ADMIN_LOGIN_SUCCESS',
          targetCollection: 'admins',
          targetId: admin._id,
          newValue: { replacedPreviousSession: Boolean(previousSessionId && previousSessionId !== newSid) },
        });

        const token = signAuthToken({
          id: admin._id,
          role: 'super_admin',
          sid: newSid,
        });

        return res.json({
          success: true,
          message: 'Admin login successful',
          token,
          user: {
            id: admin._id,
            name: admin.name,
            email: admin.email,
            role: 'super_admin',
          },
        });
      });
    });
  } catch (err) {
    return next(err);
  }
}

async function logout(req, res, next) {
  try {
    let actor = req.session?.user;
    if (!actor) {
      const authHeader = req.headers.authorization || '';
      const rawToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const decoded = verifyAuthToken(rawToken);
      if (decoded) actor = { id: decoded.id, role: decoded.role, name: '' };
    }
    req.session.destroy(async (err) => {
      if (err) return next(err);
      res.clearCookie('etms.sid');
      if (actor) {
        if (actor.role === 'super_admin') {
          await Admin.findByIdAndUpdate(actor.id, { $set: { activeSessionId: null } }).catch(() => {});
        } else {
          await Employee.findByIdAndUpdate(actor.id, { $set: { activeSessionId: null } }).catch(() => {});
        }
        invalidateUserCache(actor.id);
        await logAudit({
          req,
          actorId: actor.id,
          actorRole: actor.role === 'super_admin' ? 'super_admin' : 'employee',
          actorName: actor.name,
          action: 'LOGOUT',
          targetCollection: actor.role === 'super_admin' ? 'admins' : 'employees',
          targetId: actor.id,
        });
      }
      return res.json({ success: true, message: 'Logged out successfully.' });
    });
  } catch (err) {
    return next(err);
  }
}

async function getMe(req, res) {
  return res.json({
    success: true,
    user: req.user,
  });
}

module.exports = {
  employeeLogin,
  adminLogin,
  logout,
  getMe,
};
