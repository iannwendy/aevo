/**
 * Zero-Logic-Impact Performance Optimization Pack Test Suite
 *
 * Covers:
 * 1. PERF-01: ProductDetailClient.js lazy-loads `socket.io-client` via dynamic import() inside
 *    useEffect (zero top-level static import) while preserving realtime review listeners, and
 *    next.config.js expands optimizePackageImports for Radix UI + explicit compress: true.
 * 2. PERF-02: prisma/schema.prisma adds 6 targeted query indexes (OrderStatusHistory, Review,
 *    Order.discountCodeId, LoyaltyTransaction, User.createdAt, CartItem) without altering models.
 * 3. PERF-03: Zero-dependency node:zlib HTTP compression middleware (br/gzip >= 1KB, skips tiny
 *    payloads & already-encoded responses, sets Vary: Accept-Encoding) wired into server.js.
 * 4. PERF-04: Parallelized Promise.all execution in domain-consumers.js, orders.routes.js cancel
 *    stock restore, and products.routes.js tag upsert + createMany batching.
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
const zlib = require('node:zlib');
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
        port,
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

function rawHttpGet({ port, reqPath, headers = {} }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path: reqPath, method: 'GET', headers },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          })
        );
      }
    );
    req.on('error', reject);
    req.end();
  });
}

test('PERF-01: ProductDetailClient lazy-loads socket.io-client dynamically and next.config.js optimizes Radix UI imports', () => {
  const pdpSrc = fs.readFileSync(
    path.join(WEB_DIR, 'components/product/ProductDetailClient.js'),
    'utf8'
  );
  assert.equal(
    /import\s+[^;]*from\s+['"]socket\.io-client['"]/.test(pdpSrc),
    false,
    'ProductDetailClient.js must not statically import socket.io-client at top level'
  );
  assert.ok(
    pdpSrc.includes("import('socket.io-client')"),
    'ProductDetailClient.js must dynamically import socket.io-client inside useEffect'
  );
  for (const evt of ['join-product', 'leave-product', 'new-review', 'review-updated', 'review-deleted']) {
    assert.ok(pdpSrc.includes(evt), `Expected Socket.IO event "${evt}" preserved in ProductDetailClient.js`);
  }

  const nextCfg = require(path.join(WEB_DIR, 'next.config.js'));
  assert.equal(nextCfg.compress, true, 'Expected next.config.js to explicitly set compress: true');
  const optPkgs = nextCfg.experimental?.optimizePackageImports || [];
  assert.ok(optPkgs.includes('@radix-ui/react-dialog'), 'Expected @radix-ui/react-dialog in optimizePackageImports');
  assert.ok(optPkgs.includes('@radix-ui/react-select'), 'Expected @radix-ui/react-select in optimizePackageImports');
});

test('PERF-02: prisma/schema.prisma defines all 6 targeted query indexes for zero-logic SQL speedup', () => {
  const schemaSrc = fs.readFileSync(path.join(API_DIR, 'prisma/schema.prisma'), 'utf8');

  const requiredIndexes = [
    ['User.createdAt', /model User\s*\{[^}]*@@index\(\[createdAt\(sort:\s*Desc\)\]\)/],
    ['CartItem.(cartId, variantId)', /model CartItem\s*\{[^}]*@@index\(\[cartId,\s*variantId\]\)/],
    ['Order.discountCodeId', /model Order\s*\{[^}]*@@index\(\[discountCodeId\]\)/],
    ['OrderStatusHistory.(orderId, createdAt)', /model OrderStatusHistory\s*\{[^}]*@@index\(\[orderId,\s*createdAt\(sort:\s*Desc\)\]\)/],
    ['Review.(productId, rating)', /model Review\s*\{[^}]*@@index\(\[productId,\s*rating\]\)/],
    ['LoyaltyTransaction.(userId, createdAt)', /model LoyaltyTransaction\s*\{[^}]*@@index\(\[userId,\s*createdAt\(sort:\s*Desc\)\]\)/],
  ];

  for (const [label, pattern] of requiredIndexes) {
    assert.match(schemaSrc, pattern, `schema.prisma missing index for ${label}`);
  }
});

test('PERF-03: Zero-dependency compression middleware compresses >= 1KB JSON with br/gzip, skips small payloads, and is wired in server.js', async () => {
  const compPath = path.join(API_DIR, 'src/middleware/compression.js');
  assert.equal(fs.existsSync(compPath), true, 'Expected apps/api/src/middleware/compression.js to exist');

  const { createCompressionMiddleware } = require('../src/middleware/compression');
  const app = express();
  app.use(createCompressionMiddleware({ threshold: 1024 }));
  app.get('/small', (req, res) => res.json({ ok: true }));
  app.get('/large', (req, res) => {
    const items = Array.from({ length: 40 }, (_, i) => ({
      id: `prod_${i}`,
      name: `MacBook Pro Workstation Hardware Series ${i}`,
      description: 'Anodized aluminum chassis with Thunderbolt 5, PCIe Gen 5 NVMe and high-efficiency cooling',
      price: 45990000 + i * 100000,
    }));
    res.json({ total: items.length, items });
  });
  app.get('/html', (req, res) => {
    res.send(`<p>${'AEVO Premium Computing Hardware '.repeat(80)}</p>`);
  });

  const srv = await startEphemeralServer(app);
  try {
    // 1. Small payload (< 1KB) stays uncompressed
    const smallRes = await rawHttpGet({
      port: srv.port,
      reqPath: '/small',
      headers: { 'Accept-Encoding': 'gzip, br' },
    });
    assert.equal(smallRes.status, 200);
    assert.equal(smallRes.headers['content-encoding'], undefined);

    // 2. Large JSON payload compressed with Brotli when accepted
    const brRes = await rawHttpGet({
      port: srv.port,
      reqPath: '/large',
      headers: { 'Accept-Encoding': 'gzip, deflate, br' },
    });
    assert.equal(brRes.status, 200);
    assert.equal(brRes.headers['content-encoding'], 'br');
    assert.match(String(brRes.headers.vary || ''), /Accept-Encoding/i);
    const brDecoded = JSON.parse(zlib.brotliDecompressSync(brRes.body).toString('utf8'));
    assert.equal(brDecoded.total, 40);
    assert.ok(brRes.body.length < 1500, `Expected strong Brotli compression (<1500B), got ${brRes.body.length}B`);

    // 3. Large JSON payload compressed with Gzip when br not accepted or br;q=0
    const gzRes = await rawHttpGet({
      port: srv.port,
      reqPath: '/large',
      headers: { 'Accept-Encoding': 'br;q=0, gzip;q=1' },
    });
    assert.equal(gzRes.status, 200);
    assert.equal(gzRes.headers['content-encoding'], 'gzip', 'br;q=0 must negotiate gzip instead of br');
    const gzDecoded = JSON.parse(zlib.gunzipSync(gzRes.body).toString('utf8'));
    assert.equal(gzDecoded.total, 40);

    // 3b. Both br;q=0 and gzip;q=0 -> uncompressed
    const noneRes = await rawHttpGet({
      port: srv.port,
      reqPath: '/large',
      headers: { 'Accept-Encoding': 'br;q=0, gzip;q=0' },
    });
    assert.equal(noneRes.status, 200);
    assert.equal(noneRes.headers['content-encoding'], undefined);

    // 3c. 304 Not Modified via ETag must NEVER leak Content-Encoding header
    assert.ok(gzRes.headers.etag, 'Expected ETag on /large response');
    const notModRes = await rawHttpGet({
      port: srv.port,
      reqPath: '/large',
      headers: {
        'Accept-Encoding': 'gzip',
        'If-None-Match': gzRes.headers.etag,
      },
    });
    assert.equal(notModRes.status, 304);
    assert.equal(
      notModRes.headers['content-encoding'],
      undefined,
      '304 Not Modified must never emit Content-Encoding header'
    );

    // 3d. res.send(string) without explicit Content-Type preserves text/html (not application/octet-stream)
    const htmlRes = await rawHttpGet({
      port: srv.port,
      reqPath: '/html',
      headers: { 'Accept-Encoding': 'gzip' },
    });
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers['content-encoding'], 'gzip');
    assert.match(String(htmlRes.headers['content-type'] || ''), /^text\/html/i);

    // 4. Mounted in server.js
    const serverSrc = fs.readFileSync(path.join(API_DIR, 'src/server.js'), 'utf8');
    assert.ok(serverSrc.includes('compression'), 'server.js must mount compression middleware');
  } finally {
    await srv.close();
  }
});

test('PERF-04: Parallel Promise.all execution in domain-consumers.js, orders.routes.js & products.routes.js', async () => {
  const consumersSrc = fs.readFileSync(path.join(API_DIR, 'src/microservices/domain-consumers.js'), 'utf8');
  assert.ok(
    consumersSrc.includes('Promise.all('),
    'domain-consumers.js should parallelize multi-product Elasticsearch sync with Promise.all'
  );

  const ordersSrc = fs.readFileSync(path.join(API_DIR, 'src/modules/orders/orders.routes.js'), 'utf8');
  assert.ok(
    ordersSrc.includes('restoreByVariant'),
    'orders.routes.js cancel flow should aggregate & restore variant inventory in parallel via Promise.all'
  );

  const productsSrc = fs.readFileSync(path.join(API_DIR, 'src/modules/products/products.routes.js'), 'utf8');
  assert.ok(
    productsSrc.includes('productTagOnProduct.createMany'),
    'products.routes.js should batch tag links with productTagOnProduct.createMany'
  );
});
