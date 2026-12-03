/**
 * Final Polish & Quality Gate Test Suite
 *
 * Covers:
 * 1. POL-01: apps/web/.eslintrc.json exists and ESLint (next/core-web-vitals) passes with
 *    0 errors and 0 warnings across ALL 69 files in apps/web.
 * 2. POL-02: discounts.routes.js rate-limits public GET /validate/:code, rejects oversized codes,
 *    and blocks converting a fixed (>100) discount to percentage without lowering discountValue.
 * 3. POL-03: categories.routes.js caches GET /:id (X-Cache MISS -> HIT + eviction),
 *    users.routes.js wraps PUT /:id user+address updates in prisma.$transaction, and
 *    loyalty.routes.js bounds GET /history with a safe `take` limit.
 * 4. POL-04: README.md & CI workflow document/wire docker-compose.elasticsearch.yml,
 *    test:unit:all, and apps/web ESLint quality gate.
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
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const ROOT_DIR = path.resolve(__dirname, '../../..');
const WEB_DIR = path.join(ROOT_DIR, 'apps/web');

function startEphemeralServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('POL-01: apps/web/.eslintrc.json exists and ESLint reports 0 errors and 0 warnings across all apps/web files', async () => {
  const eslintrcPath = path.join(WEB_DIR, '.eslintrc.json');
  assert.equal(fs.existsSync(eslintrcPath), true, 'Expected apps/web/.eslintrc.json to exist');

  const { ESLint } = require(require.resolve('eslint', { paths: [WEB_DIR] }));
  const eslint = new ESLint({ cwd: WEB_DIR });
  const results = await eslint.lintFiles([
    'app/**/*.js',
    'components/**/*.js',
    'lib/**/*.js',
    'middleware.js',
  ]);
  const totalErrors = results.reduce((sum, r) => sum + r.errorCount, 0);
  const totalWarnings = results.reduce((sum, r) => sum + r.warningCount, 0);
  assert.equal(totalErrors, 0, `Expected 0 ESLint errors in apps/web, got ${totalErrors}`);
  assert.equal(totalWarnings, 0, `Expected 0 ESLint warnings in apps/web, got ${totalWarnings}`);
});

test('POL-02: discounts.routes.js rate-limits GET /validate/:code and prevents fixed->percentage >100% overflow bug', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const prisma = require('../src/utils/prisma');
  const { invalidateAuthUserCache } = require('../src/middleware/auth');

  const origFindUser = prisma.user.findUnique;
  const origFindDiscount = prisma.discount.findUnique;
  const origUpdateDiscount = prisma.discount.update;

  prisma.user.findUnique = async ({ where }) => {
    if (where?.id === 'admin_pol') {
      return { id: 'admin_pol', email: 'admin@aevo.com', fullName: 'Admin', role: 'ADMIN', isActive: true };
    }
    return null;
  };
  prisma.discount.findUnique = async ({ where }) => {
    if (where?.code === 'AEV10') {
      return {
        id: 'disc_1',
        code: 'AEV10',
        discountType: 'percentage',
        discountValue: 10,
        description: '10% off',
        maxUses: 10,
        usedCount: 1,
        isActive: true,
      };
    }
    if (where?.id === 'disc_fixed') {
      return {
        id: 'disc_fixed',
        code: 'NEW50',
        discountType: 'fixed',
        discountValue: 500000,
        maxUses: 10,
        usedCount: 0,
        isActive: true,
      };
    }
    return null;
  };
  prisma.discount.update = async () => {
    throw new Error('Should not update invalid >100% percentage discount');
  };

  delete require.cache[require.resolve('../src/modules/discounts/discounts.routes')];
  const discountsRoutes = require('../src/modules/discounts/discounts.routes');
  const app = express();
  app.use(express.json());
  app.use('/api/discounts', discountsRoutes);
  const srv = await startEphemeralServer(app);
  const adminToken = jwt.sign({ id: 'admin_pol', role: 'ADMIN' }, process.env.JWT_SECRET);

  try {
    await invalidateAuthUserCache('admin_pol');

    // 1. Public /validate/:code emits rate-limit headers AND shares 1 quota across distinct codes (anti-brute-force)
    const valRes = await fetch(`${srv.url}/api/discounts/validate/AEV10?subtotal=1000000`);
    assert.equal(valRes.status, 200);
    assert.ok(
      valRes.headers.get('x-ratelimit-limit'),
      'Expected X-RateLimit-Limit header on public /api/discounts/validate/:code'
    );
    const rem1 = Number(valRes.headers.get('x-ratelimit-remaining'));

    const probeA = await fetch(`${srv.url}/api/discounts/validate/AAAAA`);
    assert.equal(probeA.status, 404);
    const rem2 = Number(probeA.headers.get('x-ratelimit-remaining'));

    const probeB = await fetch(`${srv.url}/api/discounts/validate/AAAAB`);
    assert.equal(probeB.status, 404);
    const rem3 = Number(probeB.headers.get('x-ratelimit-remaining'));

    assert.equal(
      rem2,
      rem1 - 1,
      `Distinct discount code AAAAA must share quota bucket with AEV10 (expected ${rem1 - 1}, got ${rem2})`
    );
    assert.equal(
      rem3,
      rem2 - 1,
      `Distinct discount code AAAAB must share quota bucket with AAAAA (expected ${rem2 - 1}, got ${rem3})`
    );

    // 2. Oversized code rejected with 400
    const longRes = await fetch(`${srv.url}/api/discounts/validate/${'A'.repeat(30)}`);
    assert.equal(longRes.status, 400);

    // 3. Converting fixed (500,000) to percentage without lowering discountValue MUST fail with 400
    const badPut = await fetch(`${srv.url}/api/discounts/disc_fixed`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ discountType: 'percentage' }),
    });
    assert.equal(badPut.status, 400);
    const badBody = await badPut.json();
    assert.match(badBody.error, /100%/);
  } finally {
    prisma.user.findUnique = origFindUser;
    prisma.discount.findUnique = origFindDiscount;
    prisma.discount.update = origUpdateDiscount;
    await srv.close();
  }
});

test('POL-03: categories/:id caches with X-Cache, users PUT /:id is atomic via $transaction, and loyalty /history bounds take', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const prisma = require('../src/utils/prisma');
  const redisUtils = require('../src/utils/redis');
  const { invalidateAuthUserCache } = require('../src/middleware/auth');

  const origCatFindFirst = prisma.category.findFirst;
  const origLoyaltyFindMany = prisma.loyaltyTransaction.findMany;
  const origUserFindUnique = prisma.user.findUnique;
  const origTransaction = prisma.$transaction;

  let catDbCalls = 0;
  let loyaltyTakePassed = null;
  let txCalled = false;

  prisma.category.findFirst = async () => {
    catDbCalls += 1;
    return {
      id: 'cat_lap',
      name: 'Laptops',
      slug: 'laptops',
      isActive: true,
      products: [
        {
          id: 'p1',
          name: 'MacBook Pro',
          minPrice: 40000000,
          images: [{ url: 'https://images.unsplash.com/1.jpg', isPrimary: true }],
          variants: [{ id: 'v1', price: 40000000, comparePrice: null }],
        },
      ],
    };
  };

  prisma.loyaltyTransaction.findMany = async (args) => {
    loyaltyTakePassed = args?.take;
    return [{ id: 'lt_1', points: 100, type: 'EARNED', order: null }];
  };

  prisma.user.findUnique = async ({ where }) => {
    if (where?.id === 'admin_pol2') {
      return { id: 'admin_pol2', email: 'admin@aevo.com', fullName: 'Admin', role: 'ADMIN', isActive: true };
    }
    if (where?.id === 'cust_pol2') {
      return {
        id: 'cust_pol2',
        email: 'cust@aevo.com',
        fullName: 'Cust',
        role: 'CUSTOMER',
        isActive: true,
        loyaltyPoints: 50,
        addresses: [{ id: 'addr_1', isDefault: true, phone: '0900000000' }],
      };
    }
    return null;
  };

  prisma.$transaction = async (fn) => {
    txCalled = true;
    const tx = {
      user: {
        update: async () => ({ id: 'cust_pol2' }),
        findUnique: async () => ({
          id: 'cust_pol2',
          email: 'cust@aevo.com',
          fullName: 'Cust Updated',
          role: 'CUSTOMER',
          isActive: true,
          loyaltyPoints: 50,
          createdAt: new Date(),
          addresses: [{ id: 'addr_1', phone: '0911111111', isDefault: true }],
        }),
      },
      address: {
        update: async () => ({ id: 'addr_1' }),
        create: async () => ({ id: 'addr_new' }),
      },
    };
    return fn(tx);
  };

  delete require.cache[require.resolve('../src/modules/categories/categories.routes')];
  delete require.cache[require.resolve('../src/modules/loyalty/loyalty.routes')];
  delete require.cache[require.resolve('../src/modules/users/users.routes')];

  const app = express();
  app.use(express.json());
  app.use('/api/categories', require('../src/modules/categories/categories.routes'));
  app.use('/api/loyalty', require('../src/modules/loyalty/loyalty.routes'));
  app.use('/api/users', require('../src/modules/users/users.routes'));
  const srv = await startEphemeralServer(app);
  const adminToken = jwt.sign({ id: 'admin_pol2', role: 'ADMIN' }, process.env.JWT_SECRET);

  try {
    await redisUtils.invalidateStorefrontCache();
    await invalidateAuthUserCache('admin_pol2');

    // 1. GET /api/categories/:id MISS -> HIT -> evicted on invalidateStorefrontCache()
    const c1 = await fetch(`${srv.url}/api/categories/laptops`);
    assert.equal(c1.status, 200);
    assert.equal(c1.headers.get('x-cache'), 'MISS');
    assert.equal(catDbCalls, 1);

    const c2 = await fetch(`${srv.url}/api/categories/laptops`);
    assert.equal(c2.status, 200);
    assert.equal(c2.headers.get('x-cache'), 'HIT');
    assert.equal(catDbCalls, 1);

    await redisUtils.invalidateStorefrontCache();
    const c3 = await fetch(`${srv.url}/api/categories/laptops`);
    assert.equal(c3.status, 200);
    assert.equal(c3.headers.get('x-cache'), 'MISS');
    assert.equal(catDbCalls, 2);

    // 2. GET /api/loyalty/history passes bounded `take`
    const lRes = await fetch(`${srv.url}/api/loyalty/history?limit=9999`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(lRes.status, 200);
    assert.ok(
      typeof loyaltyTakePassed === 'number' && loyaltyTakePassed > 0 && loyaltyTakePassed <= 200,
      `Expected bounded take (1..200) on loyalty history, got ${loyaltyTakePassed}`
    );

    // 3. PUT /api/users/:id runs atomically inside prisma.$transaction
    const uRes = await fetch(`${srv.url}/api/users/cust_pol2`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ fullName: 'Cust Updated', phone: '0911111111' }),
    });
    assert.equal(uRes.status, 200);
    assert.equal(txCalled, true, 'Expected PUT /api/users/:id to wrap user+address writes in prisma.$transaction');

    // 4. PUT /api/users/:id blocks falsy isActive values (e.g., 0, "") from deactivating admin self
    const selfDeactivate = await fetch(`${srv.url}/api/users/admin_pol2`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ isActive: 0 }),
    });
    assert.equal(
      selfDeactivate.status,
      400,
      'Falsy isActive (0) must not bypass admin self-deactivation guard'
    );
  } finally {
    prisma.category.findFirst = origCatFindFirst;
    prisma.loyaltyTransaction.findMany = origLoyaltyFindMany;
    prisma.user.findUnique = origUserFindUnique;
    prisma.$transaction = origTransaction;
    await srv.close();
  }
});

test('POL-04: README.md and CI workflow wire ESLint gate, docker-compose.elasticsearch.yml, and test:unit:all', () => {
  const readme = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8');
  const ci = fs.readFileSync(path.join(ROOT_DIR, '.github/workflows/ci-cd.yml'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));

  assert.ok(readme.includes('docker-compose.elasticsearch.yml'), 'README must document docker-compose.elasticsearch.yml');
  assert.ok(readme.includes('test:unit:all'), 'README must document npm run test:unit:all');
  assert.ok(readme.includes('GET /api/discounts/validate/:code'), 'README API table must list accurate discount validation endpoint');
  assert.ok(ci.includes('npm run lint --workspace=apps/web'), 'CI workflow must enforce Next.js ESLint check');
  assert.ok(ci.includes('final-polish-quality.test.js'), 'CI workflow must run final-polish-quality.test.js');
  assert.equal(pkg.scripts?.['lint:web'], 'npm run lint --workspace=apps/web');
});
