/**
 * Mục 10 — Microservices Deduplicated Event Bus, True API Gateway Proxy with Safe Fallback
 * & Cross-Platform Root Scripts Verification Suite
 *
 * Covers:
 * 1. MS-OPT-01: Distributed idempotent event claim (`acquireEventClaim`) prevents duplicate
 *    processing across Gateway + Microservice replicas, and `shouldRegisterEmbeddedConsumers()`
 *    honors `EMBEDDED_CONSUMERS=false` in server.js.
 * 2. MS-OPT-02: True API Gateway reverse-proxy middleware (`gatewayRouter.js`) forwards domain
 *    traffic to healthy microservices with `X-Gateway-Routed-To` & `X-Gateway-Mode: proxy`,
 *    and safely falls back to local handlers with circuit-breaker cooldown when upstream fails.
 * 3. MS-OPT-03: Cross-platform root `package.json` scripts (uses `concurrently`, `docker compose` v2,
 *    and `test:unit:all` covering all 10 modules) + `SEC-23` proxy SSRF/traversal guards preserved.
 */
process.env.DISABLE_REDIS = process.env.DISABLE_REDIS || 'true';
const test = require('node:test');
test.after(async () => {
  const eventBusMod = require.cache[require.resolve('../src/utils/eventBus')]?.exports;
  if (eventBusMod?.closeEventBus) await eventBusMod.closeEventBus();
  const redisMod = require.cache[require.resolve('../src/utils/redis')]?.exports;
  if (redisMod?.closeRedis) await redisMod.closeRedis();
});
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');

const ROOT_DIR = path.resolve(__dirname, '../../..');
const API_DIR = path.join(ROOT_DIR, 'apps/api');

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

test('MS-OPT-01: Event Bus deduplicates (eventId, consumerService) at-most-once and server.js honors EMBEDDED_CONSUMERS=false', async () => {
  delete require.cache[require.resolve('../src/utils/eventBus')];
  const eventBus = require('../src/utils/eventBus');

  assert.equal(typeof eventBus.acquireEventClaim, 'function', 'Expected acquireEventClaim helper in eventBus.js');
  assert.equal(typeof eventBus.dispatchToConsumers, 'function', 'Expected dispatchToConsumers export in eventBus.js');

  let executionCount = 0;
  eventBus.registerServiceConsumer('dedup-test-service', ['DEDUP_SYNC_EVENT'], async (payload) => {
    executionCount += 1;
    await new Promise((r) => setTimeout(r, 15));
    return { handled: true, sku: payload?.sku };
  });

  const envelope1 = {
    eventId: `evt_dedup_${Date.now()}_a`,
    type: 'DEDUP_SYNC_EVENT',
    publisher: 'api-gateway',
    timestamp: new Date().toISOString(),
    payload: { sku: 'MBP-M5' },
  };

  // Simulate duplicate delivery arriving simultaneously on multiple replicas / gateway+worker
  const [r1, r2] = await Promise.all([
    eventBus.dispatchToConsumers(envelope1),
    eventBus.dispatchToConsumers(envelope1),
  ]);

  assert.equal(
    executionCount,
    1,
    `Duplicate eventId must execute consumer handler at most once, got ${executionCount}`
  );
  assert.equal(r1.length + r2.length, 1, 'Expected exactly 1 processing receipt across duplicate deliveries');

  // Distinct eventId executes normally
  const envelope2 = { ...envelope1, eventId: `evt_dedup_${Date.now()}_b` };
  const r3 = await eventBus.dispatchToConsumers(envelope2);
  assert.equal(executionCount, 2);
  assert.equal(r3.length, 1);

  // Verify role-aware consumer gating for dedicated microservices mode
  const domainConsumers = require('../src/microservices/domain-consumers');
  assert.equal(
    typeof domainConsumers.shouldRegisterEmbeddedConsumers,
    'function',
    'Expected shouldRegisterEmbeddedConsumers() export in domain-consumers.js'
  );

  const prevEmb = process.env.EMBEDDED_CONSUMERS;
  try {
    process.env.EMBEDDED_CONSUMERS = 'false';
    assert.equal(domainConsumers.shouldRegisterEmbeddedConsumers(), false);
    process.env.EMBEDDED_CONSUMERS = 'true';
    assert.equal(domainConsumers.shouldRegisterEmbeddedConsumers(), true);
    delete process.env.EMBEDDED_CONSUMERS;
    assert.equal(domainConsumers.shouldRegisterEmbeddedConsumers(), true);
  } finally {
    if (prevEmb === undefined) delete process.env.EMBEDDED_CONSUMERS;
    else process.env.EMBEDDED_CONSUMERS = prevEmb;
  }

  // Verify DISABLE_REDIS=true keeps busPubClient/busSubClient unopened and closeEventBus resets state
  assert.equal(typeof eventBus.closeEventBus, 'function', 'Expected closeEventBus export in eventBus.js');
  assert.equal(typeof eventBus.getEventBusStatus, 'function', 'Expected getEventBusStatus export in eventBus.js');
  await eventBus.initEventBus();
  await eventBus.publishDomainEvent('UNIT_ISOLATION_TEST', { ok: true });
  const busStatus = eventBus.getEventBusStatus();
  assert.equal(busStatus.initialized, true, 'initEventBus() must mark busInitialized=true even when DISABLE_REDIS=true');
  assert.equal(
    busStatus.hasClients,
    false,
    'DISABLE_REDIS=true must prevent initEventBus() from opening busPubClient/busSubClient sockets'
  );
  await eventBus.closeEventBus();
  assert.equal(eventBus.getEventBusStatus().initialized, false, 'closeEventBus() must reset busInitialized state');

  const serverSrc = fs.readFileSync(path.join(API_DIR, 'src/server.js'), 'utf8');
  assert.ok(
    serverSrc.includes('shouldRegisterEmbeddedConsumers'),
    'server.js must gate registerAllDomainConsumers with shouldRegisterEmbeddedConsumers()'
  );
});

test('MS-OPT-02: API Gateway reverse-proxy middleware routes healthy microservice traffic and safely falls back with circuit breaker when upstream is down', async () => {
  const gatewayRouterPath = path.join(API_DIR, 'src/middleware/gatewayRouter.js');
  assert.equal(
    fs.existsSync(gatewayRouterPath),
    true,
    'Expected apps/api/src/middleware/gatewayRouter.js to exist'
  );

  const { createGatewayProxyMiddleware } = require('../src/middleware/gatewayRouter');

  // Spin up ephemeral mock product-service / user-service endpoints
  const mockUpstreamApp = express();
  mockUpstreamApp.set('trust proxy', 1);
  mockUpstreamApp.use(express.json());
  mockUpstreamApp.use(express.urlencoded({ extended: true }));
  mockUpstreamApp.get('/api/products', (req, res) => {
    res.setHeader('X-Instance-Id', 'product-service-dedicated-1');
    res.setHeader('X-RateLimit-Limit', '60');
    res.setHeader('X-RateLimit-Remaining', '59');
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      source: 'dedicated-product-service',
      limit: req.query.limit,
      authEcho: req.headers.authorization || null,
      forwardedFor: req.headers['x-forwarded-for'] || null,
      forwardedProto: req.headers['x-forwarded-proto'] || null,
      resolvedIp: req.ip,
    });
  });
  mockUpstreamApp.get('/api/products/oauth-redirect', (req, res) => {
    res.redirect(302, 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test');
  });
  mockUpstreamApp.get('/api/products/unconfigured-oauth', (req, res) => {
    res.status(503).json({ error: 'Google OAuth is not configured' });
  });
  mockUpstreamApp.post('/api/products/form-submit', (req, res) => {
    res.status(200).json({
      receivedBody: req.body,
      contentType: req.headers['content-type'] || null,
    });
  });
  const mockUpstream = await startEphemeralServer(mockUpstreamApp);

  // Mount gateway proxy middleware in front of local fallback handler
  const gwApp = express();
  gwApp.set('trust proxy', 1);
  gwApp.use(express.json());
  gwApp.use(express.urlencoded({ extended: true }));
  gwApp.use(
    '/api/products',
    createGatewayProxyMiddleware({
      serviceName: 'product-service',
      urls: [mockUpstream.url],
      enabled: () => true,
      timeoutMs: 800,
      cooldownMs: 10000,
    })
  );
  gwApp.get('/api/products', (req, res) => {
    res.json({
      source: 'local-gateway-fallback',
      limit: req.query.limit,
    });
  });

  const gwSrv = await startEphemeralServer(gwApp);

  try {
    // 1. Healthy upstream -> proxied cleanly with gateway headers, no internal URL leak, XFF/XFP propagated
    const okRes = await fetch(`${gwSrv.url}/api/products?limit=4`, {
      headers: {
        Authorization: 'Bearer test-jwt-header',
        'X-Forwarded-Proto': 'https',
      },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('x-gateway-routed-to'), 'product-service');
    assert.equal(okRes.headers.get('x-gateway-mode'), 'proxy');
    assert.equal(okRes.headers.get('x-upstream-url'), null, 'Gateway must not leak internal X-Upstream-Url header');
    assert.equal(okRes.headers.get('x-ratelimit-limit'), '60');
    assert.equal(okRes.headers.get('cache-control'), 'no-store');
    const okBody = await okRes.json();
    assert.equal(okBody.source, 'dedicated-product-service');
    assert.equal(okBody.limit, '4');
    assert.equal(okBody.authEcho, 'Bearer test-jwt-header');
    assert.ok(okBody.forwardedFor, 'Gateway must propagate client IP in x-forwarded-for');
    assert.equal(okBody.forwardedProto, 'https', 'Gateway must propagate x-forwarded-proto');

    // 1b. 302 OAuth redirect preserves Location header cleanly
    const redirRes = await fetch(`${gwSrv.url}/api/products/oauth-redirect`, { redirect: 'manual' });
    assert.equal(redirRes.status, 302);
    assert.equal(
      redirRes.headers.get('location'),
      'https://accounts.google.com/o/oauth2/v2/auth?client_id=test',
      'Gateway proxy must preserve 302 Location header for OAuth redirects'
    );

    // 1c. Business 503 passes through WITHOUT tripping circuit-breaker cooldown
    const unconfRes = await fetch(`${gwSrv.url}/api/products/unconfigured-oauth`);
    assert.equal(unconfRes.status, 503);
    assert.equal(unconfRes.headers.get('x-gateway-mode'), 'proxy');
    const after503Res = await fetch(`${gwSrv.url}/api/products?limit=2`);
    assert.equal(after503Res.headers.get('x-gateway-mode'), 'proxy', '503 response must not trip circuit breaker');
    assert.equal(after503Res.headers.get('x-gateway-fallback'), null);

    // 1d. application/x-www-form-urlencoded POST re-serializes cleanly as application/json
    const formRes = await fetch(`${gwSrv.url}/api/products/form-submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'email=user%40aevo.com&code=AEV10',
    });
    assert.equal(formRes.status, 200);
    const formBody = await formRes.json();
    assert.deepEqual(formBody.receivedBody, { email: 'user@aevo.com', code: 'AEV10' });
    assert.match(String(formBody.contentType || ''), /application\/json/i);

    // 2. Upstream goes down -> safe local fallback (no 502 crash) + circuit breaker short-circuit
    await mockUpstream.close();

    const fb1 = await fetch(`${gwSrv.url}/api/products?limit=4`);
    assert.equal(fb1.status, 200);
    assert.equal(fb1.headers.get('x-gateway-fallback'), 'local');
    const fbBody1 = await fb1.json();
    assert.equal(fbBody1.source, 'local-gateway-fallback');

    const fastStart = Date.now();
    const fb2 = await fetch(`${gwSrv.url}/api/products?limit=4`);
    const fastElapsed = Date.now() - fastStart;
    assert.equal(fb2.status, 200);
    assert.equal(fb2.headers.get('x-gateway-fallback'), 'local');
    assert.ok(fastElapsed < 300, `Expected circuit-breaker short-circuit < 300ms, took ${fastElapsed}ms`);

    // 3. Verify routes/index.js, service-runner.js & docker-compose configs wire proxy/trust-proxy/OAuth env
    const routesSrc = fs.readFileSync(path.join(API_DIR, 'src/routes/index.js'), 'utf8');
    assert.ok(routesSrc.includes('gatewayRouter'), 'routes/index.js must wire gatewayRouter middleware');

    const runnerSrc = fs.readFileSync(path.join(API_DIR, 'src/microservices/service-runner.js'), 'utf8');
    assert.ok(runnerSrc.includes("app.set('trust proxy', 1)"), 'service-runner.js must enable trust proxy for per-IP rate limits');
    assert.ok(runnerSrc.includes('passport.initialize()'), 'user-service must initialize passport for OAuth routes');

    const msCompose = fs.readFileSync(path.join(ROOT_DIR, 'docker-compose.microservices.yml'), 'utf8');
    assert.ok(msCompose.includes('GATEWAY_PROXY_MODE=true'));
    assert.ok(msCompose.includes('EMBEDDED_CONSUMERS=false'));

    const baseCompose = fs.readFileSync(path.join(ROOT_DIR, 'docker-compose.yml'), 'utf8');
    const orderBlock = baseCompose.split(/\r?\n  order-service:\r?\n/)[1]?.split(/\r?\n  # Microservice 3:/)[0] || '';
    const userBlock = baseCompose.split(/\r?\n  user-service:\r?\n/)[1]?.split(/\r?\n  # Elasticsearch/)[0] || '';
    assert.ok(orderBlock.includes('ELASTICSEARCH_URL='), 'order-service must define ELASTICSEARCH_URL in docker-compose.yml');
    assert.ok(userBlock.includes('GOOGLE_CLIENT_ID=') && userBlock.includes('API_URL='), 'user-service must define OAuth & API_URL env vars');
  } finally {
    await gwSrv.close();
  }
});

test('MS-OPT-03: Cross-platform root package.json scripts & SEC-23 gateway proxy/event guards preserved', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const startScript = String(pkg.scripts?.start || '');
  assert.ok(
    startScript.includes('concurrently'),
    `Root package.json "start" script must use concurrently for Windows/Linux parity, got: ${startScript}`
  );
  assert.equal(
    /\s&\s/.test(startScript),
    false,
    'Root package.json "start" script must not use Unix-only single "&" background operator'
  );
  assert.ok(
    String(pkg.scripts?.['docker:up'] || '').startsWith('docker compose'),
    'Root docker:up must use Docker Compose v2 ("docker compose")'
  );

  const unitAll = String(pkg.scripts?.['test:unit:all'] || '');
  for (const suiteFile of [
    'security-config.test.js',
    'auth-address-opt.test.js',
    'home-i18n-seo-opt.test.js',
    'catalog-pdp-opt.test.js',
    'reviews-sentiment-opt.test.js',
    'checkout-orders-opt.test.js',
    'analytics-admin-opt.test.js',
    'ai-modular-opt.test.js',
    'search-es-opt.test.js',
    'microservices-gateway-opt.test.js',
  ]) {
    assert.ok(unitAll.includes(suiteFile), `test:unit:all must include ${suiteFile}`);
  }

  // Verify /api/microservices/status observability & SEC-23 guards
  const msRoutes = require('../src/modules/microservices/microservices.routes');
  const app = express();
  app.use(express.json());
  app.use('/api/microservices', msRoutes);
  const srv = await startEphemeralServer(app);

  try {
    const statusRes = await fetch(`${srv.url}/api/microservices/status`);
    assert.equal(statusRes.status, 200);
    const statusBody = await statusRes.json();
    assert.equal(statusBody.architecture, 'microservices');
    assert.equal(typeof statusBody.gatewayProxyMode, 'boolean');
    assert.equal(typeof statusBody.embeddedConsumers, 'boolean');

    // SEC-23: Path traversal & SSRF blocked
    const travRes = await fetch(`${srv.url}/api/microservices/proxy/product-service/..%2f..%2fetc/passwd`);
    assert.equal(travRes.status, 400);
    const ssrfRes = await fetch(`${srv.url}/api/microservices/proxy/product-service/@evil.com/pwn`);
    assert.equal(ssrfRes.status, 400);
    const badEvtRes = await fetch(`${srv.url}/api/microservices/events/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'bad event!!', payload: [] }),
    });
    assert.equal(badEvtRes.status, 400);
  } finally {
    await srv.close();
  }
});
