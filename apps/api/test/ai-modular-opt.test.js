/**
 * Mục 8 — AI Commerce (`AEVO Intelligence v2`) Modularization, Redis Gemini Circuit Breaker & React Hooks Fix Suite
 *
 * Covers:
 * 1. AI-OPT-01: Modular backend split (gemini.client.js, intent.parser.js, advisor.service.js,
 *    visual-search.service.js, slim ai.routes.js < 220 lines) + Redis-shared Gemini circuit breaker
 *    preventing upstream retry storms across horizontally scaled replicas.
 * 2. AI-OPT-02: End-to-end API behavior for /api/ai/status, /api/ai/chat (VI/EN intent, comparison,
 *    accurate 30k/50k shipping policy copy), /api/ai/image-search, and cached /api/ai/sentiment/product/:id.
 * 3. AI-OPT-03: Extracted AiMarkdownRenderer.js + Rules-of-Hooks fix in AiAssistantWidget.js
 *    (0 hooks after early return null, stable sendQuery ref preserving memo(ChatMessageBubble))
 *    while preserving 100% of COMP-16 & FPS-12 invariants.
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

test('AI-OPT-01: Modular AI backend files exist (slim ai.routes.js < 220 lines) and Gemini circuit breaker shares cooldown state via Redis cache across replicas', async () => {
  for (const rel of [
    'src/modules/ai/gemini.client.js',
    'src/modules/ai/intent.parser.js',
    'src/modules/ai/advisor.service.js',
    'src/modules/ai/visual-search.service.js',
  ]) {
    assert.equal(
      fs.existsSync(path.join(API_DIR, rel)),
      true,
      `Expected apps/api/${rel} to exist`
    );
  }

  const aiRoutesSrc = fs.readFileSync(path.join(API_DIR, 'src/modules/ai/ai.routes.js'), 'utf8');
  const routeLines = aiRoutesSrc.split(/\r?\n/).length;
  assert.ok(
    routeLines < 220,
    `Expected modularized ai.routes.js to be < 220 lines (was 1,839), got ${routeLines}`
  );

  // Test cross-replica shared cooldown via Redis/memory cache
  const prevKey = process.env.GEMINI_API_KEY;
  const origFetch = global.fetch;
  process.env.GEMINI_API_KEY = 'test-fake-gemini-key-for-unit-test';

  let upstreamFetchCalls = 0;
  global.fetch = async () => {
    upstreamFetchCalls += 1;
    return {
      ok: false,
      status: 429,
      json: async () => ({ error: { message: 'Resource exhausted (429)' } }),
    };
  };

  try {
    // 0. Generic HTTP 400 bad payload MUST NOT trip cluster-wide 5-min Gemini cooldown
    delete require.cache[require.resolve('../src/modules/ai/gemini.client')];
    const replica0 = require('../src/modules/ai/gemini.client');
    await replica0.resetGeminiCircuitBreaker();
    global.fetch = async () => {
      upstreamFetchCalls += 1;
      return {
        ok: false,
        status: 400,
        json: async () => ({ error: { message: 'Unable to process input image' } }),
      };
    };
    const r400 = await replica0.callGeminiGenerateContent([{ text: 'Bad image' }]);
    assert.equal(r400, null);
    assert.equal(
      await replica0.isGeminiCoolingDown(),
      false,
      'Generic HTTP 400 must NOT trigger global Gemini circuit-breaker cooldown'
    );

    // Restore 429 mock for shared cooldown verification
    upstreamFetchCalls = 0;
    global.fetch = async () => {
      upstreamFetchCalls += 1;
      return {
        ok: false,
        status: 429,
        json: async () => ({ error: { message: 'Resource exhausted (429)' } }),
      };
    };

    // Replica 1 hits 429 -> writes shared cooldown to Redis/memory cache
    delete require.cache[require.resolve('../src/modules/ai/gemini.client')];
    const replica1 = require('../src/modules/ai/gemini.client');
    await replica1.resetGeminiCircuitBreaker();

    const r1 = await replica1.callGeminiGenerateContent([{ text: 'Hello' }]);
    assert.equal(r1, null);
    assert.equal(upstreamFetchCalls, 1);

    // Replica 2 loads fresh module state (local cooldown = 0), MUST see shared Redis cooldown and skip upstream fetch!
    delete require.cache[require.resolve('../src/modules/ai/gemini.client')];
    const replica2 = require('../src/modules/ai/gemini.client');
    const coolingDown = await replica2.isGeminiCoolingDown();
    assert.equal(
      coolingDown,
      true,
      'Replica 2 must detect shared Gemini cooldown persisted by Replica 1 in Redis cache'
    );

    const r2 = await replica2.callGeminiGenerateContent([{ text: 'Second query on Replica 2' }]);
    assert.equal(r2, null);
    assert.equal(
      upstreamFetchCalls,
      1,
      'Replica 2 must short-circuit without calling upstream Gemini API while shared cooldown is active'
    );

    const status = await replica2.getGeminiProviderStatus();
    assert.equal(status.providerStatus, 'auth-or-rate-limit-fallback');
    await replica2.resetGeminiCircuitBreaker();
  } finally {
    global.fetch = origFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    delete require.cache[require.resolve('../src/modules/ai/gemini.client')];
  }
});

test('AI-OPT-02: /api/ai/chat, /api/ai/image-search, /api/ai/status & cached /api/ai/sentiment/product/:id preserve exact API contracts and accurate shipping policy copy', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const prisma = require('../src/utils/prisma');
  const esMod = require('../src/utils/elasticsearch');
  const redisUtils = require('../src/utils/redis');

  const origEsSearch = esMod.searchProductsWithElasticsearch;
  const origEsSync = esMod.ensureIndexSynced;
  const origReviewFindMany = prisma.review.findMany;

  let reviewDbCalls = 0;

  esMod.ensureIndexSynced = async () => true;
  esMod.searchProductsWithElasticsearch = async (params = {}) => ({
    products: [
      {
        id: 'p_mbp_1',
        name: 'MacBook Pro 14 M5',
        slug: 'macbook-pro-14-m5',
        brand: 'Apple',
        category: 'Laptops',
        categorySlug: 'laptops',
        price: 42990000,
        image: 'https://images.unsplash.com/photo-1.jpg',
        averageRating: 4.9,
        reviewCount: 12,
        inStock: true,
        totalInventory: 8,
        description: 'Apple M5 Pro chip\n16GB Unified Memory\n512GB NVMe SSD\n14-inch Liquid Retina XDR\n22h battery',
        variants: [
          { id: 'v_1', name: '16GB / 512GB', price: 42990000, inventory: 8, isActive: true },
        ],
      },
    ],
    total: 1,
    query: params,
  });

  prisma.review.findMany = async () => {
    reviewDbCalls += 1;
    return [
      {
        id: 'rev_ai_1',
        productId: 'p_mbp_1',
        rating: 5,
        comment: 'Màn hình sắc nét, chạy mát và không nóng!',
        createdAt: new Date('2026-02-01T00:00:00Z'),
        user: { id: 'u1', fullName: 'Nguyen Van A' },
      },
    ];
  };

  delete require.cache[require.resolve('../src/modules/ai/intent.parser')];
  delete require.cache[require.resolve('../src/modules/ai/advisor.service')];
  delete require.cache[require.resolve('../src/modules/ai/visual-search.service')];
  delete require.cache[require.resolve('../src/modules/ai/ai.routes')];
  const aiRoutes = require('../src/modules/ai/ai.routes');

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/ai', aiRoutes);
  const srv = await startEphemeralServer(app);

  try {
    await redisUtils.invalidateStorefrontCache();

    // 1. /api/ai/status
    const statusRes = await fetch(`${srv.url}/api/ai/status`);
    assert.equal(statusRes.status, 200);
    const statusBody = await statusRes.json();
    assert.ok(Array.isArray(statusBody.capabilities) && statusBody.capabilities.length >= 5);

    // 2. /api/ai/chat VI laptop budget intent
    const chatRes = await fetch(`${srv.url}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'Tư vấn cho mình laptop lập trình dưới 45 triệu',
        locale: 'vi',
      }),
    });
    assert.equal(chatRes.status, 200);
    const chatBody = await chatRes.json();
    assert.equal(chatBody.intent.language, 'vi');
    assert.equal(chatBody.intent.detectedCategory, 'laptops');
    assert.equal(chatBody.intent.maxBudget, 45000000);
    assert.equal(chatBody.recommendations.length, 1);

    // 3. /api/ai/chat policy support reflects accurate 30.000 ₫ / 50.000 ₫ shipping fees (not outdated 150k/350k)
    const policyRes = await fetch(`${srv.url}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'Chính sách bảo hành và phí vận chuyển như thế nào?',
        locale: 'vi',
      }),
    });
    assert.equal(policyRes.status, 200);
    const policyBody = await policyRes.json();
    assert.ok(policyBody.reply.includes('30.000 ₫') && policyBody.reply.includes('50.000 ₫'));
    assert.equal(policyBody.reply.includes('150.000 ₫'), false);

    // 4. /api/ai/image-search
    const imgRes = await fetch(`${srv.url}/api/ai/image-search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'asus-rog-rtx-4080-graphics-card.png',
        limit: 4,
      }),
    });
    assert.equal(imgRes.status, 200);
    const imgBody = await imgRes.json();
    assert.equal(imgBody.detectedCategory, 'components');
    assert.equal(imgBody.detectedBrand, 'ASUS');
    assert.ok(imgBody.products.length > 0);

    // 5. /api/ai/sentiment/product/:productId leverages cached reviews summary (X-Cache MISS -> HIT)
    reviewDbCalls = 0;
    const sent1 = await fetch(`${srv.url}/api/ai/sentiment/product/p_mbp_1`);
    assert.equal(sent1.status, 200);
    assert.equal(sent1.headers.get('x-cache'), 'MISS');
    const sentBody1 = await sent1.json();
    assert.equal(sentBody1.positiveCount, 1);
    assert.equal(reviewDbCalls, 1);

    const sent2 = await fetch(`${srv.url}/api/ai/sentiment/product/p_mbp_1`);
    assert.equal(sent2.status, 200);
    assert.equal(sent2.headers.get('x-cache'), 'HIT');
    assert.equal(reviewDbCalls, 1, 'Expected 0 DB calls on cached product sentiment HIT');
  } finally {
    esMod.searchProductsWithElasticsearch = origEsSearch;
    esMod.ensureIndexSynced = origEsSync;
    prisma.review.findMany = origReviewFindMany;
    await srv.close();
  }
});

test('AI-OPT-03: AiAssistantWidget extracts AiMarkdownRenderer, moves all React Hooks above early return null, and preserves COMP-16 & FPS-12 invariants', async () => {
  const mdPath = path.join(WEB_DIR, 'components/ai/AiMarkdownRenderer.js');
  assert.equal(
    fs.existsSync(mdPath),
    true,
    'Expected apps/web/components/ai/AiMarkdownRenderer.js to exist'
  );

  const aiSrc = fs.readFileSync(
    path.join(WEB_DIR, 'components/ai/AiAssistantWidget.js'),
    'utf8'
  );

  // Verify NO React hooks are called after `return null;` inside AiAssistantWidget
  const widgetBody = aiSrc.split('export default function AiAssistantWidget')[1] || '';
  const returnNullIdx = widgetBody.indexOf('return null;');
  assert.ok(returnNullIdx > 0, 'Expected hidden-route early return null in AiAssistantWidget');
  const afterReturnNull = widgetBody.slice(returnNullIdx);
  assert.equal(
    /\buse(State|Effect|Callback|Memo|Ref)\s*\(/.test(afterReturnNull),
    false,
    'AiAssistantWidget must NEVER call React Hooks after early return null'
  );

  // Preserve COMP-16 & FPS-12 static checks on AiAssistantWidget.js
  assert.ok(aiSrc.includes('animate-value-swap'));
  assert.ok(aiSrc.includes('data-testid="ai-dot-matrix"'));
  assert.ok(aiSrc.includes('requestAnimationFrame') && aiSrc.includes('cancelAnimationFrame'));
  assert.ok(aiSrc.includes('memo(function ChatMessageBubble'));
  assert.ok(aiSrc.includes('overscroll-contain'));
  assert.equal(aiSrc.includes('clearInterval(streamTimerRef'), false);
  assert.equal(aiSrc.includes('transition-all'), false);

  // Verify AiMarkdownRenderer blocks javascript:/data:/protocol-relative XSS hrefs
  const mdSrc = fs.readFileSync(mdPath, 'utf8');
  assert.ok(
    mdSrc.includes('sanitizeMarkdownHref'),
    'AiMarkdownRenderer.js must sanitize markdown link hrefs via sanitizeMarkdownHref'
  );
  const fnMatch = mdSrc.match(/export function sanitizeMarkdownHref\([\s\S]*?\n\}/);
  assert.ok(fnMatch, 'Expected sanitizeMarkdownHref function definition in AiMarkdownRenderer.js');
  const sanitizeMarkdownHref = new Function(`${fnMatch[0].replace('export ', '')}; return sanitizeMarkdownHref;`)();
  assert.equal(sanitizeMarkdownHref('javascript:alert(1)'), null);
  assert.equal(sanitizeMarkdownHref('java\tscript:alert(1)'), null);
  assert.equal(sanitizeMarkdownHref('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeMarkdownHref('//evil.com/phish'), null);
  assert.equal(sanitizeMarkdownHref('/products/macbook-pro'), '/products/macbook-pro');
  assert.equal(sanitizeMarkdownHref('https://aevo.io.vn/products'), 'https://aevo.io.vn/products');
});

test('AI-OPT-04: AI order tracking enforces owner/ADMIN auth (blocks IDOR) and visual search validates raster magic bytes', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const jwt = require('jsonwebtoken');
  const prisma = require('../src/utils/prisma');
  const esMod = require('../src/utils/elasticsearch');
  const { invalidateAuthUserCache } = require('../src/middleware/auth');

  const origOrderFindUnique = prisma.order.findUnique;
  const origUserFindUnique = prisma.user.findUnique;
  const origEsSync = esMod.ensureIndexSynced;
  const origEsSearch = esMod.searchProductsWithElasticsearch;

  prisma.user.findUnique = async ({ where }) => {
    if (where?.id === 'u_victim') {
      return { id: 'u_victim', email: 'victim@aevo.com', fullName: 'Victim User', role: 'CUSTOMER', isActive: true };
    }
    if (where?.id === 'u_attacker') {
      return { id: 'u_attacker', email: 'attacker@aevo.com', fullName: 'Attacker User', role: 'CUSTOMER', isActive: true };
    }
    if (where?.id === 'u_admin_ai') {
      return { id: 'u_admin_ai', email: 'admin@aevo.com', fullName: 'AEVO Admin', role: 'ADMIN', isActive: true };
    }
    return null;
  };
  prisma.order.findUnique = async ({ where }) => {
    if (where?.orderNumber === 'AEVO-VICTIM99') {
      return {
        id: 'ord_victim',
        orderNumber: 'AEVO-VICTIM99',
        userId: 'u_victim',
        status: 'SHIPPING',
        totalAmount: 55000000,
        paymentMethod: 'card',
        createdAt: new Date('2026-03-01T00:00:00Z'),
        items: [{ quantity: 1, productName: 'Secret RTX 5090 Workstation', variantName: '64GB', price: 55000000 }],
        statusHistory: [],
      };
    }
    return null;
  };
  esMod.ensureIndexSynced = async () => true;
  esMod.searchProductsWithElasticsearch = async () => ({ products: [], total: 0 });

  delete require.cache[require.resolve('../src/modules/ai/advisor.service')];
  delete require.cache[require.resolve('../src/modules/ai/visual-search.service')];
  delete require.cache[require.resolve('../src/modules/ai/ai.routes')];
  const aiRoutes = require('../src/modules/ai/ai.routes');
  const { extractImageBinaryMetadata } = require('../src/modules/ai/visual-search.service');

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/ai', aiRoutes);
  const srv = await startEphemeralServer(app);

  const victimToken = jwt.sign({ id: 'u_victim', role: 'CUSTOMER' }, process.env.JWT_SECRET);
  const attackerToken = jwt.sign({ id: 'u_attacker', role: 'CUSTOMER' }, process.env.JWT_SECRET);
  const adminToken = jwt.sign({ id: 'u_admin_ai', role: 'ADMIN' }, process.env.JWT_SECRET);

  try {
    await Promise.all([
      invalidateAuthUserCache('u_victim'),
      invalidateAuthUserCache('u_attacker'),
      invalidateAuthUserCache('u_admin_ai'),
    ]);

    // 1. Anonymous user cannot view victim's order
    const anonRes = await fetch(`${srv.url}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Track order AEVO-VICTIM99', locale: 'en' }),
    });
    assert.equal(anonRes.status, 200);
    const anonBody = await anonRes.json();
    assert.equal(anonBody.reply.includes('Secret RTX 5090'), false, 'Anonymous caller must not receive order details');
    assert.match(anonBody.reply, /Sign in/i);

    // 2. Different logged-in customer cannot view victim's order (IDOR blocked)
    const atkRes = await fetch(`${srv.url}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${attackerToken}` },
      body: JSON.stringify({ message: 'Track order AEVO-VICTIM99', locale: 'en' }),
    });
    assert.equal(atkRes.status, 200);
    const atkBody = await atkRes.json();
    assert.equal(atkBody.reply.includes('Secret RTX 5090'), false, 'Other user must not receive victim order details');

    // 3. Order owner and ADMIN can view order details
    const ownerRes = await fetch(`${srv.url}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${victimToken}` },
      body: JSON.stringify({ message: 'Track order AEVO-VICTIM99', locale: 'en' }),
    });
    const ownerBody = await ownerRes.json();
    assert.ok(ownerBody.reply.includes('Secret RTX 5090'), 'Order owner must be able to track their own order');

    const adminRes = await fetch(`${srv.url}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ message: 'Track order AEVO-VICTIM99', locale: 'en' }),
    });
    const adminBody = await adminRes.json();
    assert.ok(adminBody.reply.includes('Secret RTX 5090'), 'ADMIN must be able to track orders');

    // 4. Visual search magic-byte validation rejects non-raster SVG/garbage
    const badMeta = extractImageBinaryMetadata('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=');
    assert.equal(badMeta.isValidRaster, false);
    const garbageMeta = extractImageBinaryMetadata('data:image/png;base64,bm90LWEtcG5n');
    assert.equal(garbageMeta.isValidRaster, false);
    const validJpegB64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).toString('base64');
    const goodMeta = extractImageBinaryMetadata(`data:image/jpeg;base64,${validJpegB64}`);
    assert.equal(goodMeta.isValidRaster, true);
    assert.equal(goodMeta.mimeType, 'image/jpeg');
  } finally {
    prisma.order.findUnique = origOrderFindUnique;
    prisma.user.findUnique = origUserFindUnique;
    esMod.ensureIndexSynced = origEsSync;
    esMod.searchProductsWithElasticsearch = origEsSearch;
    await srv.close();
  }
});
