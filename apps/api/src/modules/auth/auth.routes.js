const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
const prisma = require('../../utils/prisma');
const {
  authMiddleware,
  optionalAuth,
  signSessionToken,
  invalidateAuthUserCache,
  JWT_SECRET,
} = require('../../middleware/auth');
const { rateLimit } = require('../../middleware/rateLimit');
const {
  setSessionState,
  deleteSessionState,
  invalidateAnalyticsCache,
} = require('../../utils/redis');
const { asyncHandler } = require('../../middleware/asyncHandler');
const { sendPasswordResetEmail, sendWelcomeAccountEmail } = require('../../services/mailer');
const {
  passport,
  isGoogleConfigured,
  isFacebookConfigured,
  CLIENT_URL,
} = require('../../config/passport');
const {
  PASSWORD_MAX,
  DUMMY_BCRYPT_HASH,
  generateTemporaryPassword,
  setAuthCookie,
  clearAuthCookie,
  setOAuthLinkCookie,
  clearOAuthLinkCookie,
  publicUser,
  issuePasswordResetRecord,
  consumePasswordResetToken,
  changeUserPassword,
  updateUserProfileAndDefaultAddress,
} = require('./auth.service');

// ---------------------------------------------------------------- Register
router.post(
  '/register',
  rateLimit({ windowMs: 15 * 60 * 1000, max: 200, message: 'Too many registration attempts' }),
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: 'Too many registration attempts for this email',
    keyGenerator: (req) => String(req.body?.email || '').toLowerCase(),
  }),
  [
    body('email').isString().isEmail().normalizeEmail(),
    body('password').optional({ checkFalsy: true }).isString().isLength({ min: 6, max: PASSWORD_MAX }),
    body('fullName').isString().trim().isLength({ min: 1, max: 120 }),
    body('address').optional().isString().trim(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { email, password, fullName, address, phone, ward, district, city } = req.body;

    try {
      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) {
        return res.status(400).json({ error: 'Email already registered' });
      }

      const generatedPassword = !password ? generateTemporaryPassword() : null;
      const passwordToHash = password || generatedPassword;
      const hashedPassword = await bcrypt.hash(passwordToHash, 10);
      const cleanAddress = typeof address === 'string' && address.trim() ? address.trim().slice(0, 300) : null;
      const cleanPhone = typeof phone === 'string' ? phone.trim().slice(0, 30) : '';
      const cleanWard = typeof ward === 'string' && ward.trim() ? ward.trim().slice(0, 120) : null;
      const cleanDistrict = typeof district === 'string' && district.trim() ? district.trim().slice(0, 120) : null;
      const cleanCity = typeof city === 'string' && city.trim() ? city.trim().slice(0, 120) : 'Ho Chi Minh City';

      const user = await prisma.user.create({
        data: {
          email,
          password: hashedPassword,
          fullName,
          role: 'CUSTOMER',
          loyaltyPoints: 0,
          isActive: true,
          addresses: cleanAddress
            ? {
                create: {
                  fullName,
                  phone: cleanPhone,
                  address: cleanAddress,
                  ward: cleanWard,
                  district: cleanDistrict,
                  city: cleanCity,
                  isDefault: true,
                },
              }
            : undefined,
        },
        include: { addresses: true },
      });

      const { resetUrl } = await issuePasswordResetRecord(user, {
        ttlMs: 24 * 60 * 60 * 1000,
        revokeExisting: false,
      });

      if (generatedPassword) {
        sendWelcomeAccountEmail({
          to: user.email,
          fullName: user.fullName,
          temporaryPassword: generatedPassword,
          resetUrl,
        }).catch(() => {});
      }

      const token = signSessionToken(user);
      setAuthCookie(res, token);
      await invalidateAnalyticsCache().catch(() => {});

      return res.status(201).json({
        user: { ...publicUser(user), addresses: user.addresses },
        token,
        ...(generatedPassword && { generatedPassword, resetUrl }),
      });
    } catch (error) {
      if (error.code === 'P2002') {
        return res.status(400).json({ error: 'Email already registered' });
      }
      console.error('Register error:', error);
      return res.status(500).json({ error: 'Registration failed' });
    }
  }
);

// ------------------------------------------------------------------- Login
router.post(
  '/login',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 200,
    message: 'Too many login attempts',
    skipSuccessfulRequests: true,
  }),
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many login attempts for this account',
    keyGenerator: (req) => String(req.body?.email || '').toLowerCase(),
    skipSuccessfulRequests: true,
  }),
  [
    body('email').isString().isEmail().normalizeEmail(),
    body('password').isString().isLength({ min: 1, max: 128 }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { email, password } = req.body;

    try {
      const user = await prisma.user.findUnique({
        where: { email },
        include: { addresses: true, oauthAccounts: true },
      });

      if (!user) {
        await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
        return res.status(401).json({ error: 'Invalid email or password' });
      }

      if (!user.password) {
        if (user.oauthAccounts && user.oauthAccounts.length > 0) {
          return res.status(401).json({ error: 'Please use social login' });
        }
        return res.status(401).json({ error: 'Invalid email or password' });
      }

      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        return res.status(401).json({ error: 'Invalid email or password' });
      }

      if (!user.isActive) {
        return res.status(403).json({ error: 'Account has been banned' });
      }

      const token = signSessionToken(user);
      setAuthCookie(res, token);
      await invalidateAnalyticsCache().catch(() => {});
      setSessionState(`auth:${user.id}`, {
        userId: user.id,
        role: user.role,
        active: true,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});

      return res.json({
        user: { ...publicUser(user), addresses: user.addresses },
        token,
      });
    } catch (error) {
      console.error('Login error:', error);
      return res.status(500).json({ error: 'Login failed' });
    }
  }
);

// ------------------------------------------------------------------ Logout
router.post('/logout', optionalAuth, (req, res) => {
  if (req.user?.id) {
    invalidateAuthUserCache(req.user.id).catch(() => {});
  } else {
    deleteSessionState('auth:anon').catch(() => {});
  }
  clearAuthCookie(req, res);
  res.json({ message: 'Logged out successfully' });
});

// ----------------------------------------------------------------- Profile
router.get(
  '/profile',
  (req, res, next) => {
    if (req.query.optional === '1') {
      return optionalAuth(req, res, next);
    }
    return authMiddleware(req, res, next);
  },
  asyncHandler(async (req, res) => {
    if (!req.user) {
      return res.json({ authenticated: false, user: null });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { addresses: true, oauthAccounts: true },
    });

    if (!user) {
      if (req.query.optional === '1') {
        return res.json({ authenticated: false, user: null });
      }
      return res.status(404).json({ error: 'User not found' });
    }

    return res.json({
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      hasPassword: Boolean(user.password),
      loyaltyPoints: user.loyaltyPoints,
      addresses: user.addresses,
      oauthAccounts: user.oauthAccounts,
    });
  })
);

router.put(
  '/profile',
  authMiddleware,
  [body('fullName').isString().trim().isLength({ min: 1, max: 120 })],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { fullName, phone, address, city } = req.body;

    if (
      (phone !== undefined && String(phone).length > 30) ||
      (address !== undefined && String(address).length > 300) ||
      (city !== undefined && String(city).length > 120)
    ) {
      return res.status(400).json({ error: 'Profile field exceeds maximum allowed length' });
    }

    try {
      const updated = await updateUserProfileAndDefaultAddress(req.user.id, {
        fullName,
        phone,
        address,
        city,
      });
      return res.json(updated);
    } catch (error) {
      console.error('Update profile error:', error);
      return res.status(500).json({ error: 'Update failed' });
    }
  }
);

// ---------------------------------------------------------- Change password
router.put(
  '/password',
  authMiddleware,
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many password change attempts, please try again later',
    keyGenerator: (req) => String(req.user?.id || req.ip || 'anon'),
    skipSuccessfulRequests: true,
  }),
  [
    body('currentPassword').isString().isLength({ min: 1, max: 128 }),
    body('newPassword').isString().isLength({ min: 6, max: PASSWORD_MAX }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    try {
      await changeUserPassword(req.user.id, req.body);
      return res.json({ message: 'Password changed successfully' });
    } catch (error) {
      if (error.status === 400) {
        return res.status(400).json({ error: error.message });
      }
      console.error('Change password error:', error);
      return res.status(500).json({ error: 'Password change failed' });
    }
  }
);

// ----------------------------------------------------------- Forgot password
router.post(
  '/forgot-password',
  rateLimit({ windowMs: 15 * 60 * 1000, max: 10, message: 'Too many reset requests' }),
  rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 5,
    message: 'Too many reset requests for this address',
    keyGenerator: (req) => String(req.body?.email || '').toLowerCase(),
  }),
  [body('email').isString().isEmail().normalizeEmail()],
  async (req, res) => {
    const errors = validationResult(req);
    const generic = { message: 'If email exists, reset link will be sent' };
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { email } = req.body;

    try {
      const user = await prisma.user.findUnique({ where: { email } });
      if (!user || !user.isActive) return res.json(generic);

      const { resetUrl } = await issuePasswordResetRecord(user, {
        ttlMs: 60 * 60 * 1000,
        revokeExisting: true,
      });

      await sendPasswordResetEmail(user.email, user.fullName, resetUrl);
      return res.json(generic);
    } catch (error) {
      console.error('Forgot password error:', error);
      return res.status(500).json({ error: 'Request failed' });
    }
  }
);

// ----------------------------------------------------------- Reset password
router.post(
  '/reset-password',
  rateLimit({ windowMs: 15 * 60 * 1000, max: 10, message: 'Too many reset attempts' }),
  [
    body('token').isString().notEmpty(),
    body('newPassword').isString().isLength({ min: 6, max: PASSWORD_MAX }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    try {
      await consumePasswordResetToken(req.body);
      return res.json({ message: 'Password reset successfully' });
    } catch (error) {
      if (error.status === 400 || error.name === 'TokenExpiredError' || error.name === 'JsonWebTokenError') {
        return res.status(400).json({ error: error.message || 'Invalid or expired token' });
      }
      console.error('Reset password error:', error);
      return res.status(400).json({ error: 'Invalid or expired token' });
    }
  }
);

// ------------------------------------------------------------ Social login
router.get('/google', (req, res) => {
  if (!isGoogleConfigured) {
    return res.status(503).json({
      error: 'Google login is not configured on this server',
    });
  }
  if (req.query?.intent === 'link' && req.cookies?.token) {
    try {
      const decoded = jwt.verify(req.cookies.token, JWT_SECRET, { algorithms: ['HS256'] });
      if (decoded?.id) {
        const linkToken = jwt.sign({ linkUserId: decoded.id }, JWT_SECRET, {
          algorithm: 'HS256',
          expiresIn: '10m',
        });
        // Uses oauth_link_token cookie with hardened secure/httpOnly/sameSite/path attributes
        setOAuthLinkCookie(res, linkToken);
      }
    } catch {
      clearOAuthLinkCookie(req, res);
    }
  } else {
    clearOAuthLinkCookie(req, res);
  }
  return passport.authenticate('google', { scope: ['email', 'profile'] })(req, res);
});

router.get('/google/callback', (req, res, next) => {
  if (!isGoogleConfigured) {
    return res.status(503).json({ error: 'Google login is not configured on this server' });
  }
  return passport.authenticate('google', { session: false }, (err, user) => {
    clearOAuthLinkCookie(req, res);
    if (err || !user) {
      console.warn(
        'Google OAuth callback failed:',
        err ? `${err.name || 'Error'}: ${err.message}` : 'no user (consent denied or state mismatch)'
      );
      return res.redirect(`${CLIENT_URL}/login?error=oauth_failed`);
    }
    if (!user.isActive) {
      return res.redirect(`${CLIENT_URL}/login?error=account_banned`);
    }
    const token = signSessionToken(user);
    setAuthCookie(res, token);
    return res.redirect(`${CLIENT_URL}/account/profile?login=success`);
  })(req, res, next);
});

router.get('/facebook', (req, res) => {
  if (!isFacebookConfigured) {
    return res.status(503).json({
      error: 'Facebook login is not configured on this server',
    });
  }
  return passport.authenticate('facebook', { scope: ['email'] })(req, res);
});

router.get('/facebook/callback', (req, res, next) => {
  if (!isFacebookConfigured) {
    return res.status(503).json({ error: 'Facebook login is not configured on this server' });
  }
  return passport.authenticate('facebook', { session: false }, (err, user) => {
    if (err || !user) {
      console.warn(
        'Facebook OAuth callback failed:',
        err ? `${err.name || 'Error'}: ${err.message}` : 'no user (consent denied or state mismatch)'
      );
      return res.redirect(`${CLIENT_URL}/login?error=oauth_failed`);
    }
    if (!user.isActive) {
      return res.redirect(`${CLIENT_URL}/login?error=account_banned`);
    }
    const token = signSessionToken(user);
    setAuthCookie(res, token);
    return res.redirect(`${CLIENT_URL}/account/profile?login=success`);
  })(req, res, next);
});

module.exports = router;
