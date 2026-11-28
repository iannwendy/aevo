const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const defaultPrisma = require('../../utils/prisma');
const {
  signResetToken,
  invalidateAuthUserCache,
  RESET_TOKEN_SECRET,
} = require('../../middleware/auth');
const { CLIENT_URL } = require('../../config/passport');

const COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const OAUTH_LINK_COOKIE_MAX_AGE = 10 * 60 * 1000;

/**
 * bcrypt only reads the first 72 bytes of a password. Enforcing an explicit
 * ceiling avoids silent truncation collisions on long passwords.
 */
const PASSWORD_MAX = 72;
const DUMMY_BCRYPT_HASH = bcrypt.hashSync('aevo-dummy-timing-shield', 10);

function generateTemporaryPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += chars[crypto.randomInt(0, chars.length)];
  }
  return `Aevo${suffix}`;
}

function hashResetToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

function isSecureRequest(req) {
  return Boolean(req?.secure || req?.headers?.['x-forwarded-proto'] === 'https');
}

function setAuthCookie(res, token) {
  res.cookie('token', token, {
    httpOnly: true,
    secure: isSecureRequest(res.req),
    sameSite: 'lax',
    maxAge: COOKIE_MAX_AGE,
    path: '/',
  });
}

function clearAuthCookie(req, res) {
  res.clearCookie('token', {
    path: '/',
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: 'lax',
  });
}

function setOAuthLinkCookie(res, linkToken) {
  res.cookie('oauth_link_token', linkToken, {
    httpOnly: true,
    secure: isSecureRequest(res.req),
    sameSite: 'lax',
    maxAge: OAUTH_LINK_COOKIE_MAX_AGE,
    path: '/',
  });
}

function clearOAuthLinkCookie(req, res) {
  res.clearCookie('oauth_link_token', {
    path: '/',
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: 'lax',
  });
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    loyaltyPoints: user.loyaltyPoints,
  };
}

/**
 * Issues a single active hashed password-reset token for `user` inside an atomic
 * transaction, revoking any prior unused tokens and pruning expired records.
 */
async function issuePasswordResetRecord(
  user,
  { ttlMs = 60 * 60 * 1000, revokeExisting = true, prismaClient = defaultPrisma } = {}
) {
  const resetJwt = signResetToken(user);
  const tokenHash = hashResetToken(resetJwt);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);

  await prismaClient.$transaction(async (tx) => {
    if (revokeExisting) {
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      });
    }
    await tx.passwordResetToken.deleteMany({
      where: { userId: user.id, expiresAt: { lt: now } },
    });
    await tx.passwordResetToken.create({
      data: {
        userId: user.id,
        token: tokenHash,
        expiresAt,
      },
    });
  });

  const resetUrl = `${CLIENT_URL}/reset-password?token=${encodeURIComponent(resetJwt)}`;
  return { resetJwt, tokenHash, resetUrl };
}

/**
 * Atomically consumes a single-use password reset token, preventing concurrent
 * TOCTOU double-spend races during bcrypt hashing.
 */
async function consumePasswordResetToken(
  { token, newPassword },
  { prismaClient = defaultPrisma } = {}
) {
  let decoded;
  try {
    decoded = jwt.verify(token, RESET_TOKEN_SECRET, { algorithms: ['HS256'] });
  } catch {
    const err = new Error('Invalid or expired token');
    err.status = 400;
    throw err;
  }

  if (!decoded || decoded.purpose !== 'password_reset' || typeof decoded.id !== 'string') {
    const err = new Error('Invalid token');
    err.status = 400;
    throw err;
  }

  const tokenHash = hashResetToken(token);
  const record = await prismaClient.passwordResetToken.findUnique({
    where: { token: tokenHash },
  });

  const now = new Date();
  if (!record || record.usedAt || record.expiresAt < now || record.userId !== decoded.id) {
    const err = new Error('Invalid or expired token');
    err.status = 400;
    throw err;
  }

  const hashedPassword = await bcrypt.hash(newPassword, 10);

  await prismaClient.$transaction(async (tx) => {
    const claimed = await tx.passwordResetToken.updateMany({
      where: {
        id: record.id,
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { usedAt: new Date() },
    });

    if (claimed.count === 0) {
      const raceErr = new Error('Invalid or expired token');
      raceErr.status = 400;
      throw raceErr;
    }

    await tx.user.update({
      where: { id: decoded.id },
      data: { password: hashedPassword },
    });

    await tx.passwordResetToken.updateMany({
      where: { userId: decoded.id, usedAt: null },
      data: { usedAt: new Date() },
    });
  });

  await invalidateAuthUserCache(decoded.id);
  return { userId: decoded.id };
}

/**
 * Atomically updates a user's password and revokes any outstanding reset tokens.
 */
async function changeUserPassword(
  userId,
  { currentPassword, newPassword },
  { prismaClient = defaultPrisma } = {}
) {
  const user = await prismaClient.user.findUnique({ where: { id: userId } });
  if (!user || !user.password) {
    const err = new Error('Cannot change password for social login accounts');
    err.status = 400;
    throw err;
  }

  const isMatch = await bcrypt.compare(currentPassword, user.password);
  if (!isMatch) {
    const err = new Error('Current password is incorrect');
    err.status = 400;
    throw err;
  }

  const hashedPassword = await bcrypt.hash(newPassword, 10);
  const now = new Date();

  await prismaClient.$transaction([
    prismaClient.user.update({
      where: { id: userId },
      data: { password: hashedPassword },
    }),
    prismaClient.passwordResetToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: now },
    }),
  ]);

  await invalidateAuthUserCache(userId);
}

/**
 * Updates `user.fullName` and synchronizes the user's default shipping address
 * atomically inside a single database transaction.
 */
async function updateUserProfileAndDefaultAddress(
  userId,
  { fullName, phone, address, city },
  { prismaClient = defaultPrisma } = {}
) {
  const cleanPhone = typeof phone === 'string' ? phone.trim() : undefined;
  const cleanAddress = typeof address === 'string' && address.trim() ? address.trim() : undefined;
  const cleanCity = typeof city === 'string' && city.trim() ? city.trim() : undefined;

  const updatedUser = await prismaClient.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { fullName },
    });

    if (cleanPhone !== undefined || cleanAddress !== undefined) {
      const targetAddr = await tx.address.findFirst({
        where: { userId },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
      });

      if (targetAddr) {
        await tx.address.update({
          where: { id: targetAddr.id },
          data: {
            fullName,
            ...(cleanPhone !== undefined && { phone: cleanPhone }),
            ...(cleanAddress !== undefined && { address: cleanAddress }),
            ...(cleanCity !== undefined && { city: cleanCity }),
            isDefault: true,
          },
        });
      } else if (cleanPhone || cleanAddress) {
        await tx.address.create({
          data: {
            userId,
            fullName,
            phone: cleanPhone || '',
            address: cleanAddress || 'Ho Chi Minh City',
            city: cleanCity || 'Ho Chi Minh City',
            isDefault: true,
          },
        });
      }
    }

    return tx.user.findUnique({
      where: { id: userId },
      include: { addresses: true },
    });
  });

  await invalidateAuthUserCache(userId);
  return {
    ...publicUser(updatedUser),
    addresses: updatedUser.addresses,
  };
}

module.exports = {
  PASSWORD_MAX,
  DUMMY_BCRYPT_HASH,
  generateTemporaryPassword,
  hashResetToken,
  isSecureRequest,
  setAuthCookie,
  clearAuthCookie,
  setOAuthLinkCookie,
  clearOAuthLinkCookie,
  publicUser,
  issuePasswordResetRecord,
  consumePasswordResetToken,
  changeUserPassword,
  updateUserProfileAndDefaultAddress,
};
