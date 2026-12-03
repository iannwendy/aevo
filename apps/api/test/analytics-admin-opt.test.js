/**
 * Mục 7 — Admin Dashboard (`AEVO Control`) SQL Analytics Aggregation, Redis Cache & Dynamic Recharts Suite
 *
 * Covers:
 * 1. ANA-OPT-01: GET /api/analytics/simple uses parallel DB queries + SQL $queryRaw for bestSellers
 *    (0 orderItem.findMany row scans), caches under analytics:simple (X-Cache MISS -> HIT),
 *    and invalidates immediately via invalidateAnalyticsCache() wired into orders & auth mutations.
 * 2. ANA-OPT-02: GET /api/analytics/advanced pushes summary, previous-period comparison, daily/yearly
 *    time-series, category mix, and topProducts into PostgreSQL $queryRaw (0 prisma.order.findMany scans),
 *    preserves exact DASH-04..08 & COMP-03 shapes, and caches with X-Cache HIT/MISS.
 * 3. ANA-OPT-03: apps/web/app/admin/page.js dynamically imports tree-shaken recharts-bar-bundle.js
 *    (eliminating synchronous Recharts from First Load JS) while preserving COMP-18 & FPS-08 invariants.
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
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');

const ROOT_DIR = path.resolve(__dirname, '../../..');
const API_DIR = path.join(ROOT_DIR, 'apps/api');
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

test('ANA-OPT-01: GET /api/analytics/simple aggregates bestSellers in SQL (0 orderItem.findMany scans), caches HIT/MISS, and invalidates via invalidateAnalyticsCache()', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const servicePath = path.join(API_DIR, 'src/modules/analytics/analytics.service.js');
  assert.equal(
    fs.existsSync(servicePath),
    true,
    'Expected apps/api/src/modules/analytics/analytics.service.js to exist'
  );

  const redisUtils = require('../src/utils/redis');
  assert.equal(
    typeof redisUtils.invalidateAnalyticsCache,
    'function',
    'Expected utils/redis.js to export invalidateAnalyticsCache()'
  );

  const prisma = require('../src/utils/prisma');
  const authMod = require('../src/middleware/auth');

  const origUserFindUnique = prisma.user.findUnique;
  const origUserCount = prisma.user.count;
  const origOrderCount = prisma.order.count;
  const origOrderAggregate = prisma.order.aggregate;
  const origOrderFindMany = prisma.order.findMany;
  const origOrderItemFindMany = prisma.orderItem.findMany;
  const origQueryRaw = prisma.$queryRaw;

  let orderItemFindManyCalls = 0;
  let queryRawCalls = 0;

  prisma.user.findUnique = async ({ where }) => {
    if (where.id === 'u_admin_ana') {
      return {
        id: 'u_admin_ana',
        email: 'admin@aevo.com',
        fullName: 'AEVO Admin',
        role: 'ADMIN',
        isActive: true,
      };
    }
    return null;
  };
  await authMod.invalidateAuthUserCache('u_admin_ana');

  prisma.user.count = async (args) => (args?.where ? 12 : 48);
  prisma.order.count = async () => 30;
  prisma.order.aggregate = async () => ({ _sum: { totalAmount: 450000000 } });
  prisma.order.findMany = async () => [
    {
      id: 'ord_r1',
      orderNumber: 'AEVO-00030',
      totalAmount: 42000000,
      status: 'DELIVERED',
      createdAt: new Date('2026-03-10T00:00:00Z'),
      user: { id: 'u1', fullName: 'Nguyen Van A', email: 'customer@aevo.com' },
      _count: { items: 2 },
    },
  ];
  prisma.orderItem.findMany = async () => {
    orderItemFindManyCalls += 1;
    throw new Error('Simple dashboard must NOT pull raw orderItem rows via findMany');
  };
  prisma.$queryRaw = async () => {
    queryRawCalls += 1;
    return [
      {
        product_id: 'prod_mbp',
        product_name: 'MacBook Pro 16 M5',
        quantity_sold: 15,
        revenue: 300000000,
      },
    ];
  };

  delete require.cache[require.resolve('../src/modules/analytics/analytics.service')];
  delete require.cache[require.resolve('../src/modules/analytics/analytics.routes')];
  const analyticsRoutes = require('../src/modules/analytics/analytics.routes');
  const app = express();
  app.use(cookieParser());
  app.use('/api/analytics', analyticsRoutes);
  const srv = await startEphemeralServer(app);

  const token = jwt.sign({ id: 'u_admin_ana', role: 'ADMIN' }, process.env.JWT_SECRET, {
    expiresIn: '15m',
  });

  try {
    await redisUtils.invalidateAnalyticsCache();
    queryRawCalls = 0;

    const res1 = await fetch(`${srv.url}/api/analytics/simple`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get('x-cache'), 'MISS');
    const body1 = await res1.json();

    assert.equal(orderItemFindManyCalls, 0);
    assert.equal(queryRawCalls, 1, 'Expected 1 SQL $queryRaw for bestSellers revenue + units');
    assert.equal(body1.totalUsers, 48);
    assert.equal(body1.newUsers, 12);
    assert.equal(body1.totalOrders, 30);
    assert.equal(body1.revenue, 450000000);
    assert.equal(body1.profit, 90000000);
    assert.equal(body1.bestSellers[0].quantitySold, 15);
    assert.equal(body1.bestSellers[0]._sum.quantity, 15);
    assert.equal(body1.bestSellers[0].revenue, 300000000);
    assert.equal(body1.bestSellers[0].profit, 60000000);

    // Repeat call -> HIT, 0 additional SQL queries
    const res2 = await fetch(`${srv.url}/api/analytics/simple`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get('x-cache'), 'HIT');
    assert.equal(queryRawCalls, 1, 'Expected 0 SQL queries on cached /simple HIT');

    // Invalidation immediately forces fresh MISS
    await redisUtils.invalidateAnalyticsCache();
    const res3 = await fetch(`${srv.url}/api/analytics/simple`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res3.headers.get('x-cache'), 'MISS');
    assert.equal(queryRawCalls, 2);

    // Verify orders.routes.js & auth.routes.js wire invalidateAnalyticsCache
    const ordersSrc = fs.readFileSync(
      path.join(API_DIR, 'src/modules/orders/orders.routes.js'),
      'utf8'
    );
    const authSrc = fs.readFileSync(
      path.join(API_DIR, 'src/modules/auth/auth.routes.js'),
      'utf8'
    );
    assert.ok(
      ordersSrc.includes('invalidateAnalyticsCache'),
      'orders.routes.js must call invalidateAnalyticsCache() on order create & status updates'
    );
    assert.ok(
      authSrc.includes('invalidateAnalyticsCache'),
      'auth.routes.js must call invalidateAnalyticsCache() when new users register'
    );
  } finally {
    prisma.user.findUnique = origUserFindUnique;
    prisma.user.count = origUserCount;
    prisma.order.count = origOrderCount;
    prisma.order.aggregate = origOrderAggregate;
    prisma.order.findMany = origOrderFindMany;
    prisma.orderItem.findMany = origOrderItemFindMany;
    prisma.$queryRaw = origQueryRaw;
    await srv.close();
  }
});

test('ANA-OPT-02: GET /api/analytics/advanced uses SQL $queryRaw aggregations (0 order.findMany scans), computes multi-year & interval category mix, and caches HIT/MISS', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const prisma = require('../src/utils/prisma');
  const redisUtils = require('../src/utils/redis');
  const authMod = require('../src/middleware/auth');

  const origUserFindUnique = prisma.user.findUnique;
  const origOrderFindMany = prisma.order.findMany;
  const origOrderGroupBy = prisma.order.groupBy;
  const origQueryRaw = prisma.$queryRaw;

  let orderFindManyCalls = 0;
  let rawSqlCalls = 0;

  prisma.user.findUnique = async ({ where }) => {
    if (where.id === 'u_admin_adv') {
      return {
        id: 'u_admin_adv',
        email: 'admin@aevo.com',
        fullName: 'AEVO Admin',
        role: 'ADMIN',
        isActive: true,
      };
    }
    return null;
  };
  await authMod.invalidateAuthUserCache('u_admin_adv');

  prisma.order.findMany = async () => {
    orderFindManyCalls += 1;
    throw new Error('Advanced dashboard must NOT hydrate raw orders via prisma.order.findMany');
  };

  prisma.order.groupBy = async () => [
    { status: 'DELIVERED', _count: 3 },
    { status: 'PENDING', _count: 1 },
  ];

  prisma.$queryRaw = async (strings) => {
    rawSqlCalls += 1;
    const sql = Array.isArray(strings) ? strings.join(' ') : String(strings || '');

    // 1. Period + previous period summary query
    if (sql.includes('prev_order_count')) {
      return [
        {
          order_count: 3,
          revenue: 120000000,
          products_sold: 5,
          prev_order_count: 2,
          prev_revenue: 80000000,
          prev_products_sold: 3,
        },
      ];
    }
    // 2. Prior-year comparative category query
    if (sql.includes('prior_year_categories')) {
      return [
        {
          year_key: '2025',
          category_slug: 'laptops',
          category_name: 'Laptops',
          units: 4,
          revenue: 90000000,
        },
      ];
    }
    // 3. Prior-year comparative orders query
    if (sql.includes('prior_year_orders')) {
      return [
        {
          year_key: '2025',
          orders: 2,
          revenue: 90000000,
          units: 4,
        },
      ];
    }
    // 4. Daily category breakdown query
    if (sql.includes('category_slug') && sql.includes('day_key')) {
      return [
        {
          day_key: '2026-02-10',
          category_id: 'cat_lap',
          category_slug: 'laptops',
          category_name: 'Laptops',
          units: 3,
          revenue: 90000000,
          order_count: 2,
        },
        {
          day_key: '2026-03-05',
          category_id: 'cat_mon',
          category_slug: 'monitors',
          category_name: 'Monitors',
          units: 2,
          revenue: 30000000,
          order_count: 1,
        },
      ];
    }
    // 5. Daily order time-series query
    if (sql.includes('day_key')) {
      return [
        { day_key: '2026-02-10', orders: 2, revenue: 90000000, units: 3 },
        { day_key: '2026-03-05', orders: 1, revenue: 30000000, units: 2 },
      ];
    }
    // 6. Top 10 products query
    if (sql.includes('product_name')) {
      return [
        {
          product_id: 'p_1',
          product_name: 'MacBook Pro 14 M5',
          category_slug: 'laptops',
          category_name: 'Laptops',
          quantity_sold: 3,
          revenue: 90000000,
          line_count: 2,
        },
      ];
    }
    return [];
  };

  delete require.cache[require.resolve('../src/modules/analytics/analytics.service')];
  delete require.cache[require.resolve('../src/modules/analytics/analytics.routes')];
  const analyticsRoutes = require('../src/modules/analytics/analytics.routes');
  const app = express();
  app.use(cookieParser());
  app.use('/api/analytics', analyticsRoutes);
  const srv = await startEphemeralServer(app);

  const token = jwt.sign({ id: 'u_admin_adv', role: 'ADMIN' }, process.env.JWT_SECRET, {
    expiresIn: '15m',
  });

  try {
    await redisUtils.invalidateAnalyticsCache();
    rawSqlCalls = 0;

    const res1 = await fetch(`${srv.url}/api/analytics/advanced?period=year`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get('x-cache'), 'MISS');
    const body = await res1.json();

    assert.equal(orderFindManyCalls, 0, 'Expected 0 raw prisma.order.findMany calls');
    assert.ok(rawSqlCalls >= 4, 'Expected SQL $queryRaw aggregations');
    assert.equal(body.summary.orderCount, 3);
    assert.equal(body.summary.revenue, 120000000);
    assert.equal(body.summary.profit, 24000000);
    assert.equal(body.summary.productsSold, 5);
    assert.equal(body.comparison.revenueChange, 50);
    assert.equal(body.comparativeByInterval.year.length, 2, 'Expected multi-year 2025 + 2026 series');
    assert.equal(body.productTypes.length, 2);
    assert.equal(body.productTypes[0].categorySlug, 'laptops');
    assert.equal(body.productTypes[0].sharePercent, 60);
    assert.equal(body.productTypesByInterval.year.length, 2);
    assert.equal(body.topProducts[0].quantitySold, 3);
    assert.equal(body.topProducts[0]._sum.quantity, 3);

    const callsAfterMiss = rawSqlCalls;
    const res2 = await fetch(`${srv.url}/api/analytics/advanced?period=year`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get('x-cache'), 'HIT');
    assert.equal(rawSqlCalls, callsAfterMiss, 'Expected 0 SQL queries on cached /advanced HIT');

    // Invalid custom startDate must fall back gracefully instead of throwing RangeError (500)
    const invalidCustomRes = await fetch(
      `${srv.url}/api/analytics/advanced?period=custom&startDate=invalid&endDate=not-a-date`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    assert.equal(
      invalidCustomRes.status,
      200,
      'Invalid custom startDate/endDate must not throw 500 RangeError'
    );

    // UTC boundary check: resolveAnalyticsDateRange({ period: 'year' }) must start on Jan 1 00:00:00.000Z
    const { resolveAnalyticsDateRange } = require('../src/modules/analytics/analytics.service');
    const yearRange = resolveAnalyticsDateRange({ period: 'year' });
    assert.equal(
      yearRange.start.toISOString(),
      `${yearRange.now.getUTCFullYear()}-01-01T00:00:00.000Z`,
      'period=year must start at exact UTC Jan 1 00:00:00.000Z regardless of server local timezone'
    );
  } finally {
    prisma.user.findUnique = origUserFindUnique;
    prisma.order.findMany = origOrderFindMany;
    prisma.order.groupBy = origOrderGroupBy;
    prisma.$queryRaw = origQueryRaw;
    await srv.close();
  }
});

test('ANA-OPT-03: Admin Dashboard dynamically loads recharts-bar-bundle.js while preserving COMP-03, COMP-18 & FPS-08 invariants', async () => {
  const bundlePath = path.join(WEB_DIR, 'components/admin/recharts-bar-bundle.js');
  assert.equal(
    fs.existsSync(bundlePath),
    true,
    'Expected apps/web/components/admin/recharts-bar-bundle.js to exist'
  );

  const adminSrc = fs.readFileSync(path.join(WEB_DIR, 'app/admin/page.js'), 'utf8');
  assert.equal(
    /from\s+['"]recharts['"]/.test(adminSrc),
    false,
    'apps/web/app/admin/page.js should lazy-load Recharts via dynamic import instead of static import'
  );
  assert.ok(
    adminSrc.includes('recharts-bar-bundle'),
    'apps/web/app/admin/page.js should dynamically import recharts-bar-bundle'
  );

  // Preserve COMP-18 & FPS-08 static checks on apps/web/app/admin/page.js
  assert.ok(adminSrc.includes('productTypesByInterval'));
  const barCount = (adminSrc.match(/<Bar\b/g) || []).length;
  const disabledAnimCount = (adminSrc.match(/isAnimationActive=\{false\}/g) || []).length;
  const debouncedContainers = (
    adminSrc.match(/<ResponsiveContainer[^>]*debounce=\{50\}/g) || []
  ).length;
  assert.ok(barCount >= 5 && disabledAnimCount >= barCount);
  assert.ok(debouncedContainers >= 3);
  assert.equal(adminSrc.includes('transition-all'), false);

  // Preserve COMP-03 static check on analytics.routes.js
  const analyticsRouteSrc = fs.readFileSync(
    path.join(API_DIR, 'src/modules/analytics/analytics.routes.js'),
    'utf8'
  );
  assert.ok(analyticsRouteSrc.includes('productTypesByInterval'));
});
