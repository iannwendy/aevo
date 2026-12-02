const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const prisma = require('../utils/prisma');
const {
  getCacheValue,
  setCacheValue,
  invalidateCacheKeys,
  deleteSessionState,
} = require('../utils/redis');

/**
 * Two separate signing keys on purpose.
 *
 * The session token authenticates a request. The reset token authorises a
 * password change. Previously both were signed with the same secret, so a
 * password-reset token was accepted as a session token - anyone who
 * intercepted one could impersonate the account.
 */
const JWT_SECRET = process.env.JWT_SECRET;
const RESET_TOKEN_SECRET = process.env.RESET_TOKEN_SECRET || `${JWT_SECRET}:reset`;

if (!JWT_SECRET) {
  // Fail fast at boot rather than silently signing tokens with a known literal.
  throw new Error(
    'JWT_SECRET is not set. Add it to apps/api/.env (see .env.example).'
  );
}

const SESSION_TTL = '7d';
const AUTH_USER_CACHE_TTL_SEC = 60;

function authUserCacheKey(userId) {
  return `auth_user:${userId}`;
}

/**
 * Immediately evict cached authentication state for a user across Redis and
 * local fallback memory so bans, deactivations, or role updates take effect on
 * the very next request.
 */
async function invalidateAuthUserCache(userId) {
  if (!userId) return;
  await Promise.all([
    invalidateCacheKeys([authUserCacheKey(userId)]),
    deleteSessionState(`auth:${userId}`),
  ]);
}

function readToken(req) {
  return req.cookies?.token || req.headers?.authorization?.split(' ')[1];
}

/**
 * Resolve the token owner against short-TTL Redis/memory cache backed by PostgreSQL.
 *
 * Active user snapshots are cached briefly (60s) to avoid hitting PostgreSQL on
 * every parallel asset/API call, while `invalidateAuthUserCache` evicts the
 * entry immediately whenever an account is banned, deactivated, or modified.
 */
async function resolveUser(req) {
  const token = readToken(req);
  if (!token || typeof token !== 'string' || token.length > 2048) return null;

  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return null;
  }

  // A reset token must never authenticate a session, and id must be a valid string.
  if (!decoded || typeof decoded !== 'object' || decoded.purpose || typeof decoded.id !== 'string') {
    return null;
  }

  const cacheKey = authUserCacheKey(decoded.id);
  const cachedUser = await getCacheValue(cacheKey);
  if (cachedUser && cachedUser.id === decoded.id) {
    if (!cachedUser.isActive) return null;
    req.user = cachedUser;
    return cachedUser;
  }

  const user = await prisma.user.findUnique({
    where: { id: decoded.id },
    select: { id: true, email: true, fullName: true, role: true, isActive: true },
  });

  if (!user || !user.isActive) {
    invalidateAuthUserCache(decoded.id).catch(() => {});
    return null;
  }

  await setCacheValue(cacheKey, user, AUTH_USER_CACHE_TTL_SEC);
  req.user = user;
  return user;
}

const authMiddleware = async (req, res, next) => {
  try {
    const user = await resolveUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    next();
  } catch (error) {
    next(error);
  }
};

const optionalAuth = async (req, res, next) => {
  try {
    await resolveUser(req);
    next();
  } catch (error) {
    next(error);
  }
};

const adminOnly = (req, res, next) => {
  if (!req.user || req.user.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
};

const signSessionToken = (user) =>
  jwt.sign(
    { id: user.id, email: user.email, role: user.role },
    JWT_SECRET,
    { algorithm: 'HS256', expiresIn: SESSION_TTL }
  );

const signResetToken = (user) =>
  jwt.sign(
    { id: user.id, purpose: 'password_reset', jti: crypto.randomUUID() },
    RESET_TOKEN_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: '1h',
    }
  );

module.exports = {
  authMiddleware,
  optionalAuth,
  adminOnly,
  signSessionToken,
  signResetToken,
  invalidateAuthUserCache,
  JWT_SECRET,
  RESET_TOKEN_SECRET,
  SESSION_TTL,
};
