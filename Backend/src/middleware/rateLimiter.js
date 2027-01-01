const rateLimit = require('express-rate-limit');
const { getClientIp } = require('../utils/geoUtils');

const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 60, // Accommodates 10-20 staff logging in from the same office Wi-Fi IP
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => getClientIp(req) || req.ip,
  message: {
    success: false,
    message: 'Too many login attempts. Please wait a few minutes and try again.',
  },
});

const apiRateLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 240, // Per authenticated user (or per IP if unauthenticated) so shared office Wi-Fi never throttles staff
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    if (req.session?.user?.id) {
      return `u:${req.session.user.role}:${req.session.user.id}`;
    }
    return `ip:${getClientIp(req) || req.ip}`;
  },
  message: {
    success: false,
    message: 'Too many requests. Please slow down.',
  },
});

module.exports = {
  authRateLimiter,
  apiRateLimiter,
};
