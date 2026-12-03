/**
 * Mục 2 — Auth Modularization, Atomic Reset Tokens & VN Address Bundle Optimization Suite
 *
 * Covers:
 * 1. Lightweight 34-province lookup & formatVnAddress without loading 814KB vn-admin-units.json
 * 2. Dynamic chunk splitting of vn-admin-index in VnAddressSelector + FPS-10/11 & WCAG keyboard nav
 * 3. Modular auth.service.js with atomic single-use password reset token consumption (no TOCTOU race)
 * 4. Transactional profile + default address update & hardened OAuth link cookie attributes
 */
process.env.DISABLE_REDIS = process.env.DISABLE_REDIS || 'true';
const test = require('node:test');
test.after(async () => {
  const redisMod = require.cache[require.resolve('../src/utils/redis')]?.exports;
  if (redisMod?.closeRedis) await redisMod.closeRedis();
});
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '../../..');
const API_DIR = path.join(ROOT_DIR, 'apps/api');
const WEB_DIR = path.join(ROOT_DIR, 'apps/web');

test('AUTH-OPT-01: vn-provinces-lite.js resolves all 34 provinces & formats addresses without loading 814KB vn-admin-units.json', () => {
  const litePath = path.join(WEB_DIR, 'lib/vn-provinces-lite.js');
  const heavyJsonPath = path.join(WEB_DIR, 'lib/vn-admin-units.json');

  assert.equal(fs.existsSync(litePath), true, 'Expected apps/web/lib/vn-provinces-lite.js to exist');
  delete require.cache[heavyJsonPath];
  delete require.cache[litePath];

  const lite = require(litePath);
  assert.equal(
    Boolean(require.cache[heavyJsonPath]),
    false,
    'Requiring vn-provinces-lite.js must NOT load 814KB vn-admin-units.json into memory'
  );

  assert.equal(lite.PROVINCES_LITE.length, 34, 'Expected 34 Vietnam provinces/cities');
  assert.equal(lite.MAJOR_CITIES_LITE.length, 6, 'Expected 6 centrally-run cities');

  assert.equal(lite.findMatchingProvinceLite('Ho Chi Minh City')?.name, 'Thành phố Hồ Chí Minh');
  assert.equal(lite.findMatchingProvinceLite('tphcm')?.code, '79');
  assert.equal(lite.findMatchingProvinceLite('hn')?.name, 'Thành phố Hà Nội');
  assert.equal(lite.findMatchingProvinceLite('Da Nang')?.name, 'Thành phố Đà Nẵng');

  assert.equal(
    lite.formatVnAddress({
      address: '123 Lê Lợi',
      ward: 'Phường Bến Thành',
      city: 'Ho Chi Minh City',
    }),
    '123 Lê Lợi, Phường Bến Thành, Thành phố Hồ Chí Minh'
  );

  // Legacy district-style values placed in ward field should be omitted cleanly
  assert.equal(
    lite.formatVnAddress({
      address: '45 Nguyễn Huệ',
      ward: 'Quận 1',
      city: 'tphcm',
    }),
    '45 Nguyễn Huệ, Thành phố Hồ Chí Minh'
  );

  // All 13 English "Special administrative region" (Đặc khu) ward labels must be preserved
  assert.equal(
    lite.isValidTwoTierWardLabel('Con Dao Special administrative region'),
    true,
    'isValidTwoTierWardLabel must accept English Đặc khu "Special administrative region" labels'
  );
  assert.equal(
    lite.formatVnAddress({
      address: '10 Tôn Đức Thắng',
      ward: 'Phu Quoc Special administrative region',
      city: 'An Giang',
    }),
    '10 Tôn Đức Thắng, Phu Quoc Special administrative region, Tỉnh An Giang'
  );
});

test('AUTH-OPT-02: VnAddressSelector lazy-loads vn-admin-index, preserves FPS-10/11 invariants, and adds WCAG keyboard support', () => {
  const selectorSrc = fs.readFileSync(
    path.join(WEB_DIR, 'components/address/VnAddressSelector.js'),
    'utf8'
  );

  // Must NOT statically import the 814KB index at module top-level
  assert.equal(
    /import\s+\{[\s\S]*?\}\s+from\s+['"]\.\.\/\.\.\/lib\/vn-admin-index['"]/.test(selectorSrc),
    false,
    'VnAddressSelector.js must not statically import ../../lib/vn-admin-index at top level'
  );

  // Must dynamically import vn-admin-index (also satisfies FPS-11 substring check)
  assert.ok(
    selectorSrc.includes("import('../../lib/vn-admin-index')"),
    "VnAddressSelector.js must lazy-load import('../../lib/vn-admin-index')"
  );

  // Preserve FPS-11 DOM Read/Write phase separation & overscroll-contain invariants
  const effectBlockMatch = selectorSrc.match(
    /useEffect\(\(\)\s*=>\s*\{[\s\S]*?openDropdown[\s\S]*?\},\s*\[openDropdown\]\)/
  );
  assert.ok(effectBlockMatch, 'Expected ancestor stacking useEffect in VnAddressSelector.js');
  const effectSrc = effectBlockMatch[0];
  assert.ok(
    effectSrc.lastIndexOf('getComputedStyle(') !== -1 &&
      effectSrc.indexOf('.style.zIndex =') > effectSrc.lastIndexOf('getComputedStyle('),
    'FPS-11: getComputedStyle reads must precede style writes'
  );
  assert.ok(
    (selectorSrc.match(/overscroll-contain/g) || []).length >= 2,
    'FPS-11: expected overscroll-contain on both scroll lists'
  );

  // WCAG AA keyboard navigation (ArrowDown / ArrowUp) & accessible search labels
  assert.ok(
    selectorSrc.includes('ArrowDown') && selectorSrc.includes('ArrowUp'),
    'Expected ArrowDown/ArrowUp keyboard option navigation in VnAddressSelector'
  );

  // Read-only display pages should import formatVnAddress from lightweight vn-provinces-lite
  for (const relPage of [
    'app/account/profile/page.js',
    'app/account/orders/[id]/page.js',
    'app/admin/orders/[id]/page.js',
  ]) {
    const pageSrc = fs.readFileSync(path.join(WEB_DIR, relPage), 'utf8');
    assert.ok(
      pageSrc.includes('vn-provinces-lite'),
      `${relPage} should import formatVnAddress from lightweight vn-provinces-lite`
    );
    assert.equal(
      pageSrc.includes('VnAddressSelector'),
      false,
      `${relPage} does not render VnAddressSelector and must not import it`
    );
  }

  // FPS-10: lib/vn-admin-index.js still pre-indexes 34 provinces & 3,321 wards
  const indexMod = require(path.join(WEB_DIR, 'lib/vn-admin-index.js'));
  assert.equal(indexMod.INDEXED_PROVINCES.length, 34);
  assert.equal(indexMod.ALL_INDEXED_WARDS.length, 3321);
});

test('AUTH-OPT-03: auth.service.js enforces atomic single-use password reset token consumption (blocks concurrent TOCTOU replay)', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const authServicePath = path.join(API_DIR, 'src/modules/auth/auth.service.js');
  assert.equal(fs.existsSync(authServicePath), true, 'Expected auth.service.js to exist');

  const { signResetToken } = require('../src/middleware/auth');
  const authService = require(authServicePath);

  const rawToken = signResetToken({ id: 'usr_reset_race_1' });
  const expectedHash = authService.hashResetToken(rawToken);

  let tokenConsumed = false;
  let userPasswordUpdatedCount = 0;

  const mockPrisma = {
    passwordResetToken: {
      findUnique: async ({ where }) => {
        if (where.token !== expectedHash) return null;
        return {
          id: 'prt_1',
          userId: 'usr_reset_race_1',
          token: expectedHash,
          usedAt: tokenConsumed ? new Date() : null,
          expiresAt: new Date(Date.now() + 60_000),
        };
      },
    },
    $transaction: async (fn) => {
      const tx = {
        passwordResetToken: {
          updateMany: async ({ where }) => {
            if (where.id === 'prt_1' && where.usedAt === null) {
              if (tokenConsumed) return { count: 0 };
              tokenConsumed = true;
              return { count: 1 };
            }
            return { count: 0 };
          },
          deleteMany: async () => ({ count: 0 }),
        },
        user: {
          update: async () => {
            userPasswordUpdatedCount += 1;
            return { id: 'usr_reset_race_1' };
          },
        },
      };
      return fn(tx);
    },
  };

  // Fire two concurrent reset attempts with the exact same single-use token
  const outcomes = await Promise.allSettled([
    authService.consumePasswordResetToken(
      { token: rawToken, newPassword: 'NewPassword123' },
      { prismaClient: mockPrisma }
    ),
    authService.consumePasswordResetToken(
      { token: rawToken, newPassword: 'AttackerPassword999' },
      { prismaClient: mockPrisma }
    ),
  ]);

  const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
  const rejected = outcomes.filter((o) => o.status === 'rejected');

  assert.equal(fulfilled.length, 1, 'Exactly one concurrent reset request may succeed');
  assert.equal(rejected.length, 1, 'Second concurrent replay with same token must fail');
  assert.equal(userPasswordUpdatedCount, 1, 'User password must only be updated once');
});

test('AUTH-OPT-04: auth.service.js wraps profile + default address update in $transaction and hardens OAuth link cookie', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const authService = require('../src/modules/auth/auth.service');

  let ranInsideTransaction = false;
  const mockPrisma = {
    $transaction: async (fn) => {
      ranInsideTransaction = true;
      const tx = {
        user: {
          update: async ({ data }) => ({
            id: 'usr_prof_1',
            email: 'u@aevo.com',
            fullName: data.fullName,
            role: 'CUSTOMER',
            loyaltyPoints: 50,
          }),
          findUnique: async () => ({
            id: 'usr_prof_1',
            email: 'u@aevo.com',
            fullName: 'Updated Name',
            role: 'CUSTOMER',
            loyaltyPoints: 50,
            addresses: [
              {
                id: 'addr_1',
                fullName: 'Updated Name',
                phone: '0909888777',
                address: '10 Le Duan',
                city: 'Thành phố Hồ Chí Minh',
                isDefault: true,
              },
            ],
          }),
        },
        address: {
          findFirst: async () => ({
            id: 'addr_1',
            isDefault: true,
          }),
          update: async () => ({ id: 'addr_1' }),
        },
      };
      return fn(tx);
    },
  };

  const result = await authService.updateUserProfileAndDefaultAddress(
    'usr_prof_1',
    { fullName: 'Updated Name', phone: '0909888777' },
    { prismaClient: mockPrisma }
  );

  assert.equal(ranInsideTransaction, true, 'Expected profile + address update to run inside $transaction');
  assert.equal(result.fullName, 'Updated Name');
  assert.equal(result.addresses.length, 1);

  // Verify OAuth link cookie sets secure: true behind HTTPS proxy & path: '/'
  let capturedCookie = null;
  const mockRes = {
    req: { secure: false, headers: { 'x-forwarded-proto': 'https' } },
    cookie(name, val, opts) {
      capturedCookie = { name, val, opts };
    },
  };
  authService.setOAuthLinkCookie(mockRes, 'link-jwt-value');
  assert.equal(capturedCookie.name, 'oauth_link_token');
  assert.equal(capturedCookie.opts.httpOnly, true);
  assert.equal(capturedCookie.opts.secure, true);
  assert.equal(capturedCookie.opts.sameSite, 'lax');
  assert.equal(capturedCookie.opts.path, '/');
});
