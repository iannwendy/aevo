/**
 * Wave 3 Zero-Logic Infrastructure, SSR Timeout & SQL Slimming Test Suite
 *
 * Covers:
 * 1. PERF3-01: Graceful SIGTERM/SIGINT shutdown helper (`utils/shutdown.js`) drains HTTP,
 *    Socket.IO, Prisma & Redis idempotently and is wired into server.js & service-runner.js.
 * 2. PERF3-02: Shared bounded SSR fetch utility (`apps/web/lib/ssr-fetch.js`) aborts stalled
 *    upstreams via AbortController timeout and replaces duplicated fetchJsonSafe across all
 *    4 SSR pages (`page.js`, `products/page.js`, `products/[slug]/page.js`, `sitemap.js`).
 * 3. PERF3-03: `recalculateProductMinPrice` uses SQL `productVariant.aggregate({ _min })`,
 *    `ORDER_DETAIL_INCLUDE` slims product fields (no description bloat), and `GET /api/orders`
 *    bounds query with `take <= 200`.
 * 4. PERF3-04: `Dockerfile.api` & `Dockerfile.web` clean npm cache & disable audit/fund noise
 *    while preserving IPv4 DNS order & Prisma generation.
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
const { pathToFileURL } = require('node:url');
const express = require('express');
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

test('PERF3-01: Graceful shutdown handler drains HTTP, Socket.IO, Prisma & Redis idempotently and is wired into server.js & service-runner.js', async () => {
  const shutdownPath = path.join(API_DIR, 'src/utils/shutdown.js');
  assert.equal(fs.existsSync(shutdownPath), true, 'Expected apps/api/src/utils/shutdown.js to exist');

  const { createGracefulShutdownHandler } = require('../src/utils/shutdown');
  const events = [];
  let exitCode = null;

  const handler = createGracefulShutdownHandler({
    name: 'test-svc',
    server: { close: (cb) => { events.push('http'); cb(); } },
    io: { close: (cb) => { events.push('io'); cb(); } },
    prisma: { $disconnect: async () => { events.push('prisma'); } },
    redisClient: { status: 'ready', quit: async () => { events.push('redis'); } },
    exitFn: (code) => { exitCode = code; events.push('exit'); },
    forceTimeoutMs: 2000,
  });

  // Trigger twice concurrently -> must execute shutdown steps exactly once
  await Promise.all([handler('SIGTERM'), handler('SIGINT')]);
  assert.equal(exitCode, 0);
  assert.deepEqual(events, ['io', 'http', 'prisma', 'redis', 'exit']);

  // Also verify closeRedis + closeEventBus callbacks close all Redis & Event Bus handles
  let closeRedisCalled = false;
  let closeEventBusCalled = false;
  const handlerWithCloseRedis = createGracefulShutdownHandler({
    name: 'test-svc-close-redis',
    server: { close: (cb) => cb() },
    closeRedis: async () => { closeRedisCalled = true; },
    closeEventBus: async () => { closeEventBusCalled = true; },
    exitFn: () => {},
  });
  await handlerWithCloseRedis('SIGTERM');
  assert.equal(closeRedisCalled, true, 'Shutdown handler must invoke closeRedis() when provided');
  assert.equal(closeEventBusCalled, true, 'Shutdown handler must invoke closeEventBus() when provided');

  const serverSrc = fs.readFileSync(path.join(API_DIR, 'src/server.js'), 'utf8');
  const runnerSrc = fs.readFileSync(path.join(API_DIR, 'src/microservices/service-runner.js'), 'utf8');
  assert.ok(
    serverSrc.includes('registerGracefulShutdown') &&
      serverSrc.includes('closeRedis') &&
      serverSrc.includes('closeEventBus'),
    'server.js must wire registerGracefulShutdown with closeRedis and closeEventBus'
  );
  assert.ok(
    runnerSrc.includes('registerGracefulShutdown') &&
      runnerSrc.includes('closeRedis') &&
      runnerSrc.includes('closeEventBus'),
    'service-runner.js must wire registerGracefulShutdown with closeRedis and closeEventBus'
  );
});

test('PERF3-02: Shared apps/web/lib/ssr-fetch.js enforces AbortController timeout and is used across all 4 SSR entrypoints', async () => {
  const ssrFetchPath = path.join(WEB_DIR, 'lib/ssr-fetch.js');
  assert.equal(fs.existsSync(ssrFetchPath), true, 'Expected apps/web/lib/ssr-fetch.js to exist');

  const mockApp = express();
  mockApp.get('/fast', (req, res) => res.json({ ok: true }));
  mockApp.get('/slow', async (req, res) => {
    await new Promise((r) => setTimeout(r, 400));
    res.json({ slow: true });
  });
  mockApp.get('/missing', (req, res) => res.status(404).json({ error: 'Not found' }));
  const srv = await startEphemeralServer(mockApp);
  const prevInternal = process.env.INTERNAL_API_URL;
  process.env.INTERNAL_API_URL = srv.url;

  try {
    const modUrl = `${pathToFileURL(ssrFetchPath).href}?t=${Date.now()}`;
    const ssrMod = await import(modUrl);

    // Fast endpoint succeeds
    const fast = await ssrMod.ssrFetchJson('/fast', { timeoutMs: 1000 });
    assert.deepEqual(fast, { ok: true });

    // Slow endpoint aborts promptly instead of hanging SSR
    const t0 = Date.now();
    const slow = await ssrMod.ssrFetchJson('/slow', { timeoutMs: 60 });
    const elapsed = Date.now() - t0;
    assert.equal(slow, null);
    assert.ok(elapsed < 260, `Expected slow SSR fetch to abort promptly (<260ms), took ${elapsed}ms`);

    // 404 returns structured { data: null, notFound: true } via ssrFetchWithStatus
    const missing = await ssrMod.ssrFetchWithStatus('/missing', { timeoutMs: 1000 });
    assert.equal(missing.notFound, true);
    assert.equal(missing.data, null);

    // Verify all 4 SSR entrypoints import ssr-fetch
    for (const rel of [
      'app/page.js',
      'app/(store)/products/page.js',
      'app/(store)/products/[slug]/page.js',
      'app/sitemap.js',
    ]) {
      const src = fs.readFileSync(path.join(WEB_DIR, rel), 'utf8');
      assert.ok(src.includes('ssr-fetch'), `Expected apps/web/${rel} to use shared ssr-fetch helper`);
    }
  } finally {
    if (prevInternal === undefined) delete process.env.INTERNAL_API_URL;
    else process.env.INTERNAL_API_URL = prevInternal;
    await srv.close();
  }
});

test('PERF3-03: products.routes.js uses SQL _min aggregate, ORDER_DETAIL_INCLUDE slims product payload & GET /api/orders bounds take', async () => {
  const productsSrc = fs.readFileSync(path.join(API_DIR, 'src/modules/products/products.routes.js'), 'utf8');
  assert.ok(
    productsSrc.includes('productVariant.aggregate(') && productsSrc.includes('_min: { price: true }'),
    'recalculateProductMinPrice must use SQL productVariant.aggregate({ _min: { price: true } })'
  );

  const { ORDER_DETAIL_INCLUDE } = require('../src/modules/orders/orders.service');
  const productSelect = ORDER_DETAIL_INCLUDE.items?.include?.variant?.include?.product?.select;
  assert.ok(productSelect, 'ORDER_DETAIL_INCLUDE should use slim `select` on product instead of full include');
  assert.equal(productSelect.description, undefined, 'ORDER_DETAIL_INCLUDE must omit heavy product.description');
  assert.equal(productSelect.name, true);
  assert.equal(productSelect.slug, true);

  // Verify GET /api/orders bounds `take` to <= 200
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const prisma = require('../src/utils/prisma');
  const { invalidateAuthUserCache } = require('../src/middleware/auth');
  const origUserFind = prisma.user.findUnique;
  const origOrderFindMany = prisma.order.findMany;
  let capturedTake = null;

  prisma.user.findUnique = async ({ where }) =>
    where?.id === 'u_perf3'
      ? { id: 'u_perf3', email: 'u@aevo.com', fullName: 'Perf3', role: 'CUSTOMER', isActive: true }
      : null;
  prisma.order.findMany = async (args) => {
    capturedTake = args?.take;
    return [];
  };

  delete require.cache[require.resolve('../src/modules/orders/orders.routes')];
  const ordersRoutes = require('../src/modules/orders/orders.routes');
  const app = express();
  app.use('/api/orders', ordersRoutes);
  const srv = await startEphemeralServer(app);
  const token = jwt.sign({ id: 'u_perf3', role: 'CUSTOMER' }, process.env.JWT_SECRET);

  try {
    await invalidateAuthUserCache('u_perf3');
    const res = await fetch(`${srv.url}/api/orders?limit=9999`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    assert.ok(
      typeof capturedTake === 'number' && capturedTake > 0 && capturedTake <= 200,
      `Expected GET /api/orders to enforce bounded take (1..200), got ${capturedTake}`
    );
  } finally {
    prisma.user.findUnique = origUserFind;
    prisma.order.findMany = origOrderFindMany;
    await srv.close();
  }
});

test('PERF3-04: Dockerfiles clean npm cache and disable audit/fund noise while preserving DNS order', () => {
  const apiDocker = fs.readFileSync(path.join(ROOT_DIR, 'docker/Dockerfile.api'), 'utf8');
  const webDocker = fs.readFileSync(path.join(ROOT_DIR, 'docker/Dockerfile.web'), 'utf8');

  assert.ok(apiDocker.includes('--no-audit') && apiDocker.includes('npm cache clean --force'));
  assert.ok(apiDocker.includes('--dns-result-order=ipv4first'));
  assert.ok(webDocker.includes('--no-audit') && webDocker.includes('npm cache clean --force'));
  assert.ok(webDocker.includes('--dns-result-order=ipv4first'));
});
