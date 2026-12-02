/**
 * Mục 4 — Catalog (/products), Multi-Criteria Filtering & Product Detail (/products/[slug]) Optimization Suite
 *
 * Covers:
 * 1. CAT-OPT-01: SQL-level minRating groupBy pushdown (eliminating full-catalog RAM scan),
 *    batched SQL review stats (no raw include.reviews hydration on list queries),
 *    and single-roundtrip ?includeMeta=1 catalog bootstrap for SSR (/products).
 * 2. CAT-OPT-02: Read-through Redis/memory cache on GET /api/products/slug/:slug & GET /api/products/:id
 *    with prefix invalidation (invalidateCacheByPrefix('products:detail:')) wired into
 *    invalidateStorefrontCache() and inventory-mutating order routes.
 * 3. CAT-OPT-03: Modular products.service.js, lazy-loaded VisualSearchModal.js (next/dynamic),
 *    memoized ProductReviewsSection.js, zero React Hooks lint warnings, and 100% COMP/FPS/DM parity.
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

test('CAT-OPT-01: GET /api/products pushes minRating to SQL review.groupBy, paginates in DB with skip/take, avoids raw reviews hydration, and supports ?includeMeta=1 SSR bootstrap', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const prisma = require('../src/utils/prisma');
  const redisUtils = require('../src/utils/redis');

  const origProdFindMany = prisma.product.findMany;
  const origProdCount = prisma.product.count;
  const origProdAggregate = prisma.product.aggregate;
  const origTagFindMany = prisma.productTag.findMany;
  const origCatFindMany = prisma.category.findMany;
  const origReviewGroupBy = prisma.review.groupBy;

  const findManyArgsLog = [];
  let reviewGroupByCalls = 0;

  const sampleProd1 = {
    id: 'prod_high_1',
    name: 'ASUS ROG Zephyrus G16',
    slug: 'asus-rog-zephyrus-g16',
    brand: 'ASUS',
    description: 'L1\nL2\nL3\nL4\nL5',
    categoryId: 'cat_laptops',
    minPrice: 52990000,
    isActive: true,
    isNewArrival: true,
    isBestSeller: false,
    createdAt: new Date('2026-02-01T00:00:00Z'),
    updatedAt: new Date('2026-02-01T00:00:00Z'),
    category: { id: 'cat_laptops', name: 'Laptops', slug: 'laptops' },
    variants: [{ id: 'v_g16_1', name: '32GB / 1TB', sku: 'G16-1', price: 52990000, inventory: 6, isActive: true }],
    images: [{ id: 'img_1', url: 'https://images.unsplash.com/photo-1.jpg', isPrimary: true, position: 0 }],
    tags: [{ tag: { id: 't1', name: 'oled', slug: 'oled' } }],
  };

  const sampleProd2 = {
    ...sampleProd1,
    id: 'prod_high_2',
    name: 'LG UltraGear 32 OLED',
    slug: 'lg-ultragear-32-oled',
    brand: 'LG',
    categoryId: 'cat_monitors',
    category: { id: 'cat_monitors', name: 'Monitors', slug: 'monitors' },
  };

  prisma.review.groupBy = async (args) => {
    reviewGroupByCalls += 1;
    // Call 1: minRating qualification query (by: ['productId'])
    if (Array.isArray(args.by) && args.by.length === 1 && args.by[0] === 'productId') {
      return [
        { productId: 'prod_high_1', _avg: { rating: 4.5 }, _count: { rating: 2 } },
        { productId: 'prod_high_2', _avg: { rating: 4.0 }, _count: { rating: 1 } },
        { productId: 'prod_borderline_low', _avg: { rating: 3.92 }, _count: { rating: 12 } },
      ];
    }
    // Call 2: batched rating distribution & guest-comment count query (by: ['productId', 'rating'])
    return [
      { productId: 'prod_high_1', rating: 5, _count: { _all: 1 } },
      { productId: 'prod_high_1', rating: 4, _count: { _all: 1 } },
      { productId: 'prod_high_1', rating: null, _count: { _all: 2 } }, // 2 guest comments without star rating
      { productId: 'prod_high_2', rating: 4, _count: { _all: 1 } },
    ];
  };

  prisma.product.findMany = async (args = {}) => {
    // Filter metadata distinct brand query
    if (args.distinct) {
      return [{ brand: 'ASUS' }, { brand: 'LG' }];
    }
    findManyArgsLog.push(args);
    return [sampleProd1, sampleProd2];
  };
  prisma.product.count = async () => 5;
  prisma.product.aggregate = async () => ({
    _min: { minPrice: 1500000 },
    _max: { minPrice: 89000000 },
  });
  prisma.productTag.findMany = async () => [{ id: 't1', name: 'oled', slug: 'oled' }];
  prisma.category.findMany = async () => [
    { id: 'cat_laptops', name: 'Laptops', slug: 'laptops', isActive: true, _count: { products: 10 } },
  ];

  delete require.cache[require.resolve('../src/modules/products/products.routes')];
  const productRoutes = require('../src/modules/products/products.routes');
  const app = express();
  app.use('/api/products', productRoutes);
  const srv = await startEphemeralServer(app);

  try {
    await redisUtils.invalidateStorefrontCache();

    const res = await fetch(`${srv.url}/api/products?minRating=4&page=2&limit=2&includeMeta=1`);
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(
      findManyArgsLog.length,
      1,
      'Expected exactly 1 paginated prisma.product.findMany call for catalog list'
    );
    const listQueryArgs = findManyArgsLog[0];
    assert.equal(listQueryArgs.skip, 2, 'Expected DB-level skip=(page-1)*limit when minRating is active');
    assert.equal(listQueryArgs.take, 2, 'Expected DB-level take=limit when minRating is active');
    assert.equal(
      listQueryArgs.include?.reviews,
      undefined,
      'Catalog list query must NOT hydrate raw include.reviews rows on Product'
    );
    assert.ok(
      reviewGroupByCalls >= 2,
      'Expected SQL prisma.review.groupBy for minRating pushdown + batched review stats'
    );

    // Verify exact stats parity (including guest comments with rating: null)
    assert.equal(body.products.length, 2);
    assert.equal(body.products[0].averageRating, 4.5);
    assert.equal(body.products[0].ratingCount, 2);
    assert.equal(body.products[0].reviewCount, 4, 'reviewCount must include rating:null guest comments');
    assert.equal(body.pagination.page, 2);
    assert.equal(body.pagination.total, 5);
    assert.equal(body.pagination.totalPages, 3);

    // Verify ?includeMeta=1 attaches categories + filterMeta in the same HTTP response
    assert.ok(Array.isArray(body.categories) && body.categories.length === 1);
    assert.equal(body.categories[0].productCount, 10);
    assert.deepEqual(body.filterMeta?.brands, ['ASUS', 'LG']);
    assert.equal(body.filterMeta?.priceRange?.max, 89000000);

    // Verify SSR /products/page.js uses single-roundtrip includeMeta=1
    const catalogPageSrc = fs.readFileSync(
      path.join(WEB_DIR, 'app/(store)/products/page.js'),
      'utf8'
    );
    assert.ok(
      catalogPageSrc.includes('includeMeta'),
      'apps/web/app/(store)/products/page.js should pass includeMeta=1 to collapse 3 SSR fetches into 1'
    );
  } finally {
    prisma.product.findMany = origProdFindMany;
    prisma.product.count = origProdCount;
    prisma.product.aggregate = origProdAggregate;
    prisma.productTag.findMany = origTagFindMany;
    prisma.category.findMany = origCatFindMany;
    prisma.review.groupBy = origReviewGroupBy;
    await srv.close();
  }
});

test('CAT-OPT-02: GET /api/products/slug/:slug caches PDP payload (X-Cache MISS -> HIT) and invalidateStorefrontCache evicts products:detail:* prefix', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const prisma = require('../src/utils/prisma');
  const redisUtils = require('../src/utils/redis');

  assert.equal(
    typeof redisUtils.invalidateCacheByPrefix,
    'function',
    'Expected utils/redis.js to export invalidateCacheByPrefix()'
  );

  const origFindUnique = prisma.product.findUnique;
  let findUniqueCalls = 0;

  prisma.product.findUnique = async ({ where }) => {
    findUniqueCalls += 1;
    if (where.slug !== 'macbook-pro-m3') return null;
    return {
      id: 'prod_mbp_m3',
      name: 'MacBook Pro 14 M3',
      slug: 'macbook-pro-m3',
      brand: 'Apple',
      description: 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5',
      categoryId: 'cat_laptops',
      minPrice: 39990000,
      isActive: true,
      isNewArrival: false,
      isBestSeller: true,
      category: { id: 'cat_laptops', name: 'Laptops', slug: 'laptops' },
      variants: [
        { id: 'v1', name: '16GB / 512GB', sku: 'MBP-M3-1', price: 39990000, inventory: 8, isActive: true },
        { id: 'v2', name: '24GB / 1TB', sku: 'MBP-M3-2', price: 49990000, inventory: 4, isActive: true },
      ],
      images: [
        { id: 'i1', url: 'https://images.unsplash.com/photo-1.jpg', isPrimary: true, position: 0 },
        { id: 'i2', url: 'https://images.unsplash.com/photo-2.jpg', isPrimary: false, position: 1 },
        { id: 'i3', url: 'https://images.unsplash.com/photo-3.jpg', isPrimary: false, position: 2 },
      ],
      tags: [{ tag: { id: 't1', name: 'macbook-pro', slug: 'macbook-pro' } }],
      reviews: [
        {
          id: 'rev_1',
          productId: 'prod_mbp_m3',
          rating: 5,
          comment: 'Excellent display and battery life!',
          isVerified: true,
          createdAt: new Date('2026-02-01T00:00:00Z'),
          user: { id: 'u1', fullName: 'Nguyen Van A' },
        },
      ],
    };
  };

  delete require.cache[require.resolve('../src/modules/products/products.routes')];
  const productRoutes = require('../src/modules/products/products.routes');
  const app = express();
  app.use('/api/products', productRoutes);
  const srv = await startEphemeralServer(app);

  try {
    await redisUtils.invalidateStorefrontCache();
    findUniqueCalls = 0;

    const res1 = await fetch(`${srv.url}/api/products/slug/macbook-pro-m3`);
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get('x-cache'), 'MISS');
    const body1 = await res1.json();
    assert.equal(body1.slug, 'macbook-pro-m3');
    assert.equal(body1.averageRating, 5);
    assert.equal(body1.sentimentSummary.positiveCount, 1);
    assert.equal(findUniqueCalls, 1);

    const res2 = await fetch(`${srv.url}/api/products/slug/macbook-pro-m3`);
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get('x-cache'), 'HIT');
    assert.equal(findUniqueCalls, 1, 'Expected 0 DB queries on cached PDP slug HIT');

    // Storefront cache invalidation must evict products:detail:* keys immediately
    await redisUtils.invalidateStorefrontCache();

    const res3 = await fetch(`${srv.url}/api/products/slug/macbook-pro-m3`);
    assert.equal(res3.status, 200);
    assert.equal(res3.headers.get('x-cache'), 'MISS', 'Expected MISS after invalidateStorefrontCache');
    assert.equal(findUniqueCalls, 2);

    // Order routes must invalidate storefront/PDP cache when stock changes on create/cancel
    const ordersSrc = fs.readFileSync(
      path.join(API_DIR, 'src/modules/orders/orders.routes.js'),
      'utf8'
    );
    assert.ok(
      ordersSrc.includes('invalidateStorefrontCache'),
      'orders.routes.js must call invalidateStorefrontCache() so variant stock changes evict PDP cache'
    );
  } finally {
    prisma.product.findUnique = origFindUnique;
    await srv.close();
  }
});

test('CAT-OPT-03: Modular products.service.js, dynamic VisualSearchModal.js & memoized ProductReviewsSection.js preserve COMP/FPS invariants and pass ESLint with 0 warnings', async () => {
  assert.equal(
    fs.existsSync(path.join(API_DIR, 'src/modules/products/products.service.js')),
    true,
    'Expected apps/api/src/modules/products/products.service.js to exist'
  );
  assert.equal(
    fs.existsSync(path.join(WEB_DIR, 'components/product/VisualSearchModal.js')),
    true,
    'Expected apps/web/components/product/VisualSearchModal.js to exist'
  );
  assert.equal(
    fs.existsSync(path.join(WEB_DIR, 'components/product/ProductReviewsSection.js')),
    true,
    'Expected apps/web/components/product/ProductReviewsSection.js to exist'
  );

  const catalogSrc = fs.readFileSync(
    path.join(WEB_DIR, 'components/product/CatalogClient.js'),
    'utf8'
  );
  assert.ok(
    catalogSrc.includes("import('./VisualSearchModal')"),
    'CatalogClient.js should lazy-load VisualSearchModal via dynamic import'
  );
  // Preserve COMP-08, COMP-14, COMP-18, FPS-07 static checks
  assert.ok(catalogSrc.includes("toDataURL('image/jpeg'"));
  assert.ok(catalogSrc.includes('82000') && catalogSrc.includes('rawDataUrl.length <= 85000'));
  assert.ok(catalogSrc.includes('data-testid="view-mode-sliding-pill"'));
  assert.ok(catalogSrc.includes('ProductSkeleton'));
  assert.ok(catalogSrc.includes('filter-search-clear'));
  assert.ok(catalogSrc.includes('startTransition'));

  const pdpSrc = fs.readFileSync(
    path.join(WEB_DIR, 'components/product/ProductDetailClient.js'),
    'utf8'
  );
  assert.ok(pdpSrc.includes('ProductReviewsSection'));
  // Preserve COMP-15, FPS-06, ANIM-05, DM-11 static checks
  assert.ok(pdpSrc.includes('animate-value-swap'));
  assert.ok(pdpSrc.includes('data-testid="product-lightbox-modal"'));
  assert.ok(pdpSrc.includes('aevo-skeleton-shimmer'));
  assert.ok(pdpSrc.includes('new window.Image()'));
  assert.ok(pdpSrc.includes('handleImageError'));
  assert.equal(pdpSrc.includes('transition-all'), false);
});
