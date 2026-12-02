/**
 * Mục 5 — Real-time Reviews (Socket.IO), Redis Review Cache & Bilingual Sentiment Optimization Suite
 *
 * Covers:
 * 1. REV-OPT-01: GET /api/reviews/product/:productId read-through Redis/memory cache (X-Cache MISS -> HIT),
 *    optional ?page=&limit= pagination while preserving full aggregate stats/sentimentSummary,
 *    and instant eviction via invalidateStorefrontCache() ('reviews:product:' prefix).
 * 2. REV-OPT-02: Real-time Socket.IO room broadcasts ('review-updated', 'review-deleted') + sentiment enrichment
 *    on PUT/DELETE /api/reviews/:id, Elasticsearch rating sync, and ProductDetailClient socket listeners.
 * 3. REV-OPT-03: Pre-indexed token/phrase sentiment engine + bounded LRU memoization eliminating substring
 *    aspect false-positives ('typing' != 'pin', 'frame' != 'ram', 'chips' != 'ips') while preserving AI-03 parity.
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

test('REV-OPT-01: GET /api/reviews/product/:productId caches enriched payload (X-Cache MISS -> HIT), supports pagination, and evicts on invalidateStorefrontCache()', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const prisma = require('../src/utils/prisma');
  const redisUtils = require('../src/utils/redis');

  assert.equal(
    fs.existsSync(path.join(API_DIR, 'src/modules/reviews/reviews.service.js')),
    true,
    'Expected apps/api/src/modules/reviews/reviews.service.js to exist'
  );

  const origReviewFindMany = prisma.review.findMany;
  let findManyCalls = 0;

  prisma.review.findMany = async ({ where }) => {
    findManyCalls += 1;
    if (where.productId !== 'prod_rev_1') return [];
    return [
      {
        id: 'r1',
        productId: 'prod_rev_1',
        rating: 5,
        comment: 'Excellent OLED display and super quiet fans!',
        isVerified: true,
        createdAt: new Date('2026-02-03T00:00:00Z'),
        user: { id: 'u1', fullName: 'Nguyen Van A' },
      },
      {
        id: 'r2',
        productId: 'prod_rev_1',
        rating: 4,
        comment: 'Solid aluminum build quality.',
        isVerified: true,
        createdAt: new Date('2026-02-02T00:00:00Z'),
        user: { id: 'u2', fullName: 'Tran Thi B' },
      },
      {
        id: 'r3',
        productId: 'prod_rev_1',
        rating: null,
        guestName: 'Minh Guest',
        comment: 'Does this support Thunderbolt 5?',
        isVerified: false,
        createdAt: new Date('2026-02-01T00:00:00Z'),
        user: null,
      },
    ];
  };

  delete require.cache[require.resolve('../src/modules/reviews/reviews.routes')];
  const reviewsRoutes = require('../src/modules/reviews/reviews.routes');
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/reviews', reviewsRoutes);
  const srv = await startEphemeralServer(app);

  try {
    await redisUtils.invalidateStorefrontCache();
    findManyCalls = 0;

    // 1. Default unpaginated request -> MISS, returns all 3 reviews + stats
    const res1 = await fetch(`${srv.url}/api/reviews/product/prod_rev_1`);
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get('x-cache'), 'MISS');
    const body1 = await res1.json();
    assert.equal(body1.reviews.length, 3);
    assert.equal(body1.totalReviews, 3);
    assert.equal(body1.ratingCount, 2);
    assert.equal(body1.averageRating, 4.5);
    assert.ok(body1.sentimentSummary.positiveCount >= 2);
    assert.equal(findManyCalls, 1);

    // 2. Repeat request -> HIT, 0 DB calls
    const res2 = await fetch(`${srv.url}/api/reviews/product/prod_rev_1`);
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get('x-cache'), 'HIT');
    assert.equal(findManyCalls, 1, 'Expected 0 DB queries on cached review list HIT');

    // 3. Paginated slice (?page=2&limit=2) served directly from cached summary with 0 extra DB calls
    const resPaged = await fetch(`${srv.url}/api/reviews/product/prod_rev_1?page=2&limit=2`);
    assert.equal(resPaged.status, 200);
    assert.equal(resPaged.headers.get('x-cache'), 'HIT');
    const pagedBody = await resPaged.json();
    assert.equal(pagedBody.reviews.length, 1);
    assert.equal(pagedBody.reviews[0].id, 'r3');
    assert.equal(pagedBody.totalReviews, 3, 'Aggregate totalReviews must still reflect all 3 reviews');
    assert.equal(pagedBody.averageRating, 4.5);
    assert.deepEqual(pagedBody.pagination, {
      page: 2,
      limit: 2,
      total: 3,
      totalPages: 2,
    });
    assert.equal(findManyCalls, 1);

    // 4. invalidateStorefrontCache() must evict reviews:product:* immediately
    await redisUtils.invalidateStorefrontCache();
    const res3 = await fetch(`${srv.url}/api/reviews/product/prod_rev_1`);
    assert.equal(res3.headers.get('x-cache'), 'MISS');
    assert.equal(findManyCalls, 2);
  } finally {
    prisma.review.findMany = origReviewFindMany;
    await srv.close();
  }
});

test('REV-OPT-02: PUT and DELETE /api/reviews/:id enrich sentiment, emit review-updated / review-deleted to Socket.IO room, sync ES, and wire client listeners', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const prisma = require('../src/utils/prisma');
  const authMiddlewareMod = require('../src/middleware/auth');
  const esMod = require('../src/utils/elasticsearch');

  const origUserFindUnique = prisma.user.findUnique;
  const origRevFindUnique = prisma.review.findUnique;
  const origRevUpdate = prisma.review.update;
  const origRevDelete = prisma.review.delete;
  const origSyncEs = esMod.syncSingleProductToElasticsearch;

  const syncedProducts = [];
  esMod.syncSingleProductToElasticsearch = async (prodId) => {
    syncedProducts.push(prodId);
    return true;
  };

  prisma.user.findUnique = async ({ where }) => {
    if (where.id === 'u_author') {
      return {
        id: 'u_author',
        email: 'customer@aevo.com',
        fullName: 'Nguyen Van A',
        role: 'CUSTOMER',
        isActive: true,
      };
    }
    return null;
  };
  await authMiddlewareMod.invalidateAuthUserCache('u_author');

  prisma.review.findUnique = async ({ where }) => {
    if (where.id === 'rev_edit_1') {
      return {
        id: 'rev_edit_1',
        productId: 'prod_socket_1',
        userId: 'u_author',
        rating: 3,
        comment: 'Initial comment',
      };
    }
    return null;
  };

  prisma.review.update = async ({ where, data }) => ({
    id: where.id,
    productId: 'prod_socket_1',
    userId: 'u_author',
    rating: data.rating ?? 3,
    comment: data.comment ?? 'Initial comment',
    isVerified: true,
    createdAt: new Date('2026-02-05T00:00:00Z'),
    user: { id: 'u_author', fullName: 'Nguyen Van A' },
  });

  prisma.review.delete = async () => ({ id: 'rev_edit_1' });

  delete require.cache[require.resolve('../src/modules/reviews/reviews.service')];
  delete require.cache[require.resolve('../src/modules/reviews/reviews.routes')];
  const reviewsRoutes = require('../src/modules/reviews/reviews.routes');

  const emittedEvents = [];
  const fakeIo = {
    to(room) {
      return {
        emit(event, payload) {
          emittedEvents.push({ room, event, payload });
        },
      };
    },
  };

  const app = express();
  app.set('io', fakeIo);
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/reviews', reviewsRoutes);
  const srv = await startEphemeralServer(app);

  const token = jwt.sign({ id: 'u_author', role: 'CUSTOMER' }, process.env.JWT_SECRET, {
    expiresIn: '15m',
  });

  try {
    // 1. PUT /api/reviews/:id -> enriches sentiment + emits 'review-updated' + syncs ES
    const putRes = await fetch(`${srv.url}/api/reviews/rev_edit_1`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        rating: 5,
        comment: 'Updated: blazing fast performance and crisp OLED screen!',
      }),
    });
    assert.equal(putRes.status, 200);
    const updatedBody = await putRes.json();
    assert.equal(updatedBody.rating, 5);
    assert.equal(updatedBody.sentiment?.label, 'POSITIVE');

    const updateEmit = emittedEvents.find((e) => e.event === 'review-updated');
    assert.ok(updateEmit, 'Expected PUT /api/reviews/:id to emit review-updated Socket.IO event');
    assert.equal(updateEmit.room, 'product-prod_socket_1');
    assert.equal(updateEmit.payload.id, 'rev_edit_1');
    assert.equal(updateEmit.payload.sentiment?.label, 'POSITIVE');
    assert.ok(syncedProducts.includes('prod_socket_1'), 'Expected ES sync after review update');

    // 2. DELETE /api/reviews/:id -> emits 'review-deleted' + syncs ES
    syncedProducts.length = 0;
    const delRes = await fetch(`${srv.url}/api/reviews/rev_edit_1`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(delRes.status, 200);

    const deleteEmit = emittedEvents.find((e) => e.event === 'review-deleted');
    assert.ok(deleteEmit, 'Expected DELETE /api/reviews/:id to emit review-deleted Socket.IO event');
    assert.equal(deleteEmit.room, 'product-prod_socket_1');
    assert.deepEqual(deleteEmit.payload, {
      id: 'rev_edit_1',
      productId: 'prod_socket_1',
    });
    assert.ok(syncedProducts.includes('prod_socket_1'), 'Expected ES sync after review delete');

    // 3. Frontend ProductDetailClient must subscribe to review-updated and review-deleted
    const pdpSrc = fs.readFileSync(
      path.join(WEB_DIR, 'components/product/ProductDetailClient.js'),
      'utf8'
    );
    assert.ok(
      pdpSrc.includes("'review-updated'") && pdpSrc.includes("'review-deleted'"),
      'ProductDetailClient.js should listen for review-updated and review-deleted Socket.IO events'
    );
  } finally {
    prisma.user.findUnique = origUserFindUnique;
    prisma.review.findUnique = origRevFindUnique;
    prisma.review.update = origRevUpdate;
    prisma.review.delete = origRevDelete;
    esMod.syncSingleProductToElasticsearch = origSyncEs;
    await srv.close();
  }
});

test('REV-OPT-03: Pre-indexed sentiment engine eliminates false-positive substring aspects, preserves AI-03 EN/VI negation accuracy, and runs 2,000 memoized analyses in < 50ms', async () => {
  delete require.cache[require.resolve('../src/utils/sentiment')];
  const {
    analyzeReviewSentiment,
    computeSentimentSummary,
  } = require('../src/utils/sentiment');

  // 1. AI-03 Vietnamese positive + negation ("không nóng")
  const viPos = analyzeReviewSentiment(
    'Màn hình cực kỳ sắc nét, máy chạy rất mát, không nóng và rất đáng tiền!',
    5
  );
  assert.equal(viPos.label, 'POSITIVE');
  assert.ok(viPos.score > 0.3);
  assert.ok(viPos.aspects.includes('display'));
  assert.ok(viPos.aspects.includes('thermals'));
  assert.ok(viPos.aspects.includes('value'));

  // 2. AI-03 Vietnamese negative
  const viNeg = analyzeReviewSentiment(
    'Quá nóng, quạt kêu to ồn và bị giật lag, rất thất vọng.',
    1
  );
  assert.equal(viNeg.label, 'NEGATIVE');
  assert.ok(viNeg.score < -0.3);

  // 3. Negated positive in Vietnamese ("không tốt") must be NEGATIVE, not POSITIVE
  const negatedPos = analyzeReviewSentiment('Chất lượng hoàn thiện không tốt, pin yếu.', 2);
  assert.equal(negatedPos.label, 'NEGATIVE');

  // 4. Eliminate false-positive substring aspect matches:
  //    'typing'/'shipping' contain 'pin', 'frame' contains 'ram', 'chips' contains 'ips'
  const boundaryCheck = analyzeReviewSentiment(
    'Comfortable typing experience, quick shipping, sturdy frame, modern chips.',
    5
  );
  assert.equal(
    boundaryCheck.aspects.includes('battery'),
    false,
    'Words like "typing"/"shipping" must not trigger Vietnamese "pin" (battery) aspect'
  );
  assert.equal(
    boundaryCheck.aspects.includes('performance'),
    false,
    'Word "frame" must not trigger "ram" (performance) aspect'
  );
  assert.equal(
    boundaryCheck.aspects.includes('display'),
    false,
    'Word "chips" must not trigger "ips" (display) aspect'
  );

  // 5. Summary parity & high-throughput benchmark
  const summary = computeSentimentSummary([
    { comment: 'Excellent build quality and blazing fast SSD!', rating: 5 },
    { comment: 'Terrible battery and overheating issue.', rating: 1 },
  ]);
  assert.equal(summary.positiveCount, 1);
  assert.equal(summary.negativeCount, 1);

  const t0 = performance.now();
  for (let i = 0; i < 1000; i += 1) {
    analyzeReviewSentiment(
      'Màn hình cực kỳ sắc nét, máy chạy rất mát, không nóng và rất đáng tiền!',
      5
    );
    analyzeReviewSentiment('Excellent build quality and blazing fast SSD!', 5);
  }
  const elapsedMs = performance.now() - t0;
  assert.ok(
    elapsedMs < 50,
    `Expected 2,000 memoized/indexed analyzeReviewSentiment calls in < 50ms, took ${elapsedMs.toFixed(2)}ms`
  );

  // 6. Client ProductReviewsSection Unicode word-boundary negation regex handles Vietnamese diacritics ("không tệ", "chẳng tệ")
  const reviewsCompSrc = fs.readFileSync(
    path.join(WEB_DIR, 'components/product/ProductReviewsSection.js'),
    'utf8'
  );
  const negNegMatch = reviewsCompSrc.match(/const NEGATED_NEG_PATTERN =\s*([\s\S]*?);/);
  const negPosMatch = reviewsCompSrc.match(/const NEGATED_POS_PATTERN =\s*([\s\S]*?);/);
  assert.ok(negNegMatch && negPosMatch, 'Expected NEGATED_NEG_PATTERN and NEGATED_POS_PATTERN in ProductReviewsSection.js');
  const negNegRegex = new Function(`return ${negNegMatch[1]};`)();
  const negPosRegex = new Function(`return ${negPosMatch[1]};`)();
  assert.equal(negNegRegex.test('Máy dùng không tệ chút nào'), true, '"không tệ" must match NEGATED_NEG_PATTERN');
  assert.equal(negNegRegex.test('Hiệu năng chẳng tệ'), true, '"chẳng tệ" must match NEGATED_NEG_PATTERN');
  assert.equal(negPosRegex.test('Màn hình không tốt lắm'), true, '"không tốt" must match NEGATED_POS_PATTERN');
});
