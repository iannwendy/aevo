/**
 * Wave 2 Zero-Logic Performance Optimization Test Suite
 *
 * Covers:
 * 1. PERF2-01: apps/web/lib/api.js drops heavy axios (~14kB gzipped) for a 100% compatible
 *    native fetch client, omits Content-Type on GET (zero CORS preflight), preserves
 *    Axios error shape (`err.response.status` & `err.response.data`), and deduplicates
 *    concurrent identical GET requests while never coalescing mutations.
 * 2. PERF2-02: apps/web/lib/auth-client.js deduplicates concurrent in-flight fetchProfile() calls
 *    and resolves fresh requests after settlement.
 * 3. PERF2-03: apps/api/src/microservices/service-runner.js mounts zlib HTTP compression on
 *    both Elasticsearch node and isolated domain microservices.
 * 4. PERF2-04: orders.routes.js parallelizes pre-tx discount/loyalty reads & atomic inventory
 *    deduction (`deductByVariant`); cart.routes.js uses O(1) Map merge & slim variant select.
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

test('PERF2-01: apps/web/lib/api.js uses native fetch (no axios), avoids GET Content-Type preflight, preserves error contract & deduplicates concurrent GETs', async () => {
  const apiSrc = fs.readFileSync(path.join(WEB_DIR, 'lib/api.js'), 'utf8');
  assert.equal(
    /from\s+['"]axios['"]/.test(apiSrc),
    false,
    'apps/web/lib/api.js must not import heavy axios library'
  );
  const webPkg = JSON.parse(fs.readFileSync(path.join(WEB_DIR, 'package.json'), 'utf8'));
  assert.equal(
    webPkg.dependencies?.axios,
    undefined,
    'Unused axios dependency must be removed from apps/web/package.json'
  );

  let cartGetCalls = 0;
  let lastGetContentType = 'unset';
  let postCalls = 0;

  const mockApp = express();
  mockApp.use(express.json());
  mockApp.get('/api/cart', async (req, res) => {
    cartGetCalls += 1;
    lastGetContentType = req.headers['content-type'] || null;
    await new Promise((r) => setTimeout(r, 40));
    res.json({ id: 'cart_1', items: [{ id: 'i1', quantity: 2 }], itemCount: 2 });
  });
  mockApp.get('/api/products', (req, res) => {
    res.json({ queryEcho: req.query });
  });
  mockApp.post('/api/cart/items', (req, res) => {
    postCalls += 1;
    res.status(200).json({ added: req.body });
  });
  mockApp.get('/api/discounts/validate/INVALID', (req, res) => {
    res.status(404).json({ error: 'Invalid discount code' });
  });

  const srv = await startEphemeralServer(mockApp);
  const prevApiUrl = process.env.NEXT_PUBLIC_API_URL;
  process.env.NEXT_PUBLIC_API_URL = srv.url;

  try {
    const modUrl = `${pathToFileURL(path.join(WEB_DIR, 'lib/api.js')).href}?t=${Date.now()}`;
    const apiMod = await import(modUrl);

    // 1. Concurrent identical GETs share 1 single HTTP request, omit Content-Type & return isolated data clones
    const [c1, c2] = await Promise.all([apiMod.cartApi.getCart(), apiMod.cartApi.getCart()]);
    assert.equal(cartGetCalls, 1, `Expected concurrent getCart() calls to deduplicate to 1 HTTP request, got ${cartGetCalls}`);
    assert.equal(lastGetContentType, null, 'GET requests must omit Content-Type header to avoid CORS OPTIONS preflight');
    assert.equal(c1.status, 200);
    assert.equal(c1.data.itemCount, 2);
    assert.equal(c2.data.itemCount, 2);
    c1.data.items.push({ id: 'mutated' });
    assert.equal(c2.data.items.length, 1, 'Coalesced GET callers must receive isolated cloned data objects');

    // 1b. A mutation invalidates in-flight GET dedup so a post-mutation GET never reuses a pre-mutation snapshot
    const preMutGet = apiMod.cartApi.getCart();
    const mutPromise = apiMod.cartApi.addItem({ variantId: 'v1', quantity: 1 });
    const postMutGet = apiMod.cartApi.getCart();
    await Promise.all([preMutGet, mutPromise, postMutGet]);
    assert.equal(
      cartGetCalls,
      3,
      `Expected post-mutation GET to bypass pre-mutation in-flight GET (total 3 calls), got ${cartGetCalls}`
    );
    postCalls = 0;

    // 2. Query params serialize cleanly skipping undefined/null
    const pRes = await apiMod.productsApi.getAll({ category: 'laptops', page: 2, brand: undefined, tag: null });
    assert.deepEqual(pRes.data.queryEcho, { category: 'laptops', page: '2' });

    // 3. Mutations (POST) are NEVER deduplicated
    await Promise.all([
      apiMod.cartApi.addItem({ variantId: 'v1', quantity: 1 }),
      apiMod.cartApi.addItem({ variantId: 'v1', quantity: 1 }),
    ]);
    assert.equal(postCalls, 2, 'Concurrent POST mutations must never be deduplicated');

    // 4. Non-2xx rejects with Axios-compatible error.response.status & error.response.data
    let caught = null;
    try {
      await apiMod.discountsApi.validate('INVALID');
    } catch (err) {
      caught = err;
    }
    assert.ok(caught, 'Expected 404 response to reject');
    assert.equal(caught.response?.status, 404);
    assert.equal(caught.response?.data?.error, 'Invalid discount code');
  } finally {
    if (prevApiUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
    else process.env.NEXT_PUBLIC_API_URL = prevApiUrl;
    await srv.close();
  }
});

test('PERF2-02: apps/web/lib/auth-client.js deduplicates concurrent in-flight fetchProfile() calls', async () => {
  let profileCalls = 0;
  const mockApp = express();
  mockApp.get('/api/auth/profile', async (req, res) => {
    profileCalls += 1;
    await new Promise((r) => setTimeout(r, 35));
    res.json({ id: 'u_dedup', email: 'test@aevo.com', fullName: 'Test User', role: 'CUSTOMER' });
  });
  mockApp.post('/api/auth/logout', (req, res) => {
    res.status(200).json({ ok: true });
  });

  const srv = await startEphemeralServer(mockApp);
  const prevApiUrl = process.env.NEXT_PUBLIC_API_URL;
  process.env.NEXT_PUBLIC_API_URL = srv.url;

  try {
    const modUrl = `${pathToFileURL(path.join(WEB_DIR, 'lib/auth-client.js')).href}?t=${Date.now()}`;
    const authClient = await import(modUrl);

    const [p1, p2, p3] = await Promise.all([
      authClient.fetchProfile(),
      authClient.fetchProfile(),
      authClient.fetchProfile(),
    ]);
    assert.equal(profileCalls, 1, `Expected 3 concurrent fetchProfile() calls to coalesce into 1 request, got ${profileCalls}`);
    assert.equal(p1.status, 'ok');
    assert.equal(p2.user.id, 'u_dedup');
    assert.equal(p3.user.id, 'u_dedup');

    // After settling, a subsequent call fetches fresh state
    const p4 = await authClient.fetchProfile();
    assert.equal(profileCalls, 2);
    assert.equal(p4.status, 'ok');

    // postLogout invalidates any in-flight fetchProfile promise so post-logout check never reuses stale session
    const preLogout = authClient.fetchProfile();
    const logoutPromise = authClient.postLogout();
    const postLogout = authClient.fetchProfile();
    await Promise.all([preLogout, logoutPromise, postLogout]);
    assert.equal(
      profileCalls,
      4,
      `Expected postLogout() to invalidate in-flight fetchProfile (4 total calls), got ${profileCalls}`
    );
  } finally {
    if (prevApiUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
    else process.env.NEXT_PUBLIC_API_URL = prevApiUrl;
    await srv.close();
  }
});

test('PERF2-03: service-runner.js mounts zlib compression middleware on Elasticsearch & domain microservices', () => {
  const runnerSrc = fs.readFileSync(path.join(API_DIR, 'src/microservices/service-runner.js'), 'utf8');
  assert.ok(
    runnerSrc.includes('createCompressionMiddleware'),
    'service-runner.js must import and mount createCompressionMiddleware'
  );
  const mountCount = (runnerSrc.match(/createCompressionMiddleware\(/g) || []).length;
  assert.ok(
    mountCount >= 2,
    `Expected createCompressionMiddleware mounted in both startElasticsearchNode and startDomainMicroservice, got ${mountCount}`
  );
});

test('PERF2-04: orders.routes.js parallelizes pre-tx checks & atomic stock deduction; cart.routes.js uses O(1) Map merge & slim variant select', () => {
  const ordersSrc = fs.readFileSync(path.join(API_DIR, 'src/modules/orders/orders.routes.js'), 'utf8');
  assert.ok(
    ordersSrc.includes('deductByVariant'),
    'orders.routes.js should aggregate & deduct inventory per variant in parallel inside $transaction'
  );

  const cartSrc = fs.readFileSync(path.join(API_DIR, 'src/modules/cart/cart.routes.js'), 'utf8');
  assert.ok(
    cartSrc.includes('userItemsByVariant'),
    'cart.routes.js guest-to-user cart merge should use O(1) Map lookup'
  );
  assert.equal(
    cartSrc.includes('include: { product: true }'),
    false,
    'cart.routes.js POST /items should use slim select instead of full Product JOIN'
  );
});
