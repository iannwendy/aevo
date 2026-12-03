/**
 * Mục 3 — Homepage Aggregated Feed, Sitemap Slimming & I18n Bundle Optimization Suite
 *
 * Covers:
 * 1. GET /api/products/home-feed (1 round-trip + Redis X-Cache HIT/MISS + invalidateStorefrontCache)
 * 2. GET /api/products/sitemap (slim { slug, updatedAt } payload + Redis cache + SSR wiring)
 * 3. Split I18n architecture (shared.js, en.js, vi.js) eliminating dual-locale client bloat
 *    while preserving 100% SSR & i18n.e2e.js compatibility
 * 4. O(1) pre-flattened dictionary lookup performance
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

test('HOME-OPT-01: GET /api/products/home-feed aggregates homepage collections with Redis X-Cache HIT/MISS & instant invalidation', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const prisma = require('../src/utils/prisma');
  const redisUtils = require('../src/utils/redis');

  assert.equal(
    typeof redisUtils.invalidateStorefrontCache,
    'function',
    'Expected utils/redis.js to export invalidateStorefrontCache()'
  );

  let productFindCalls = 0;
  const sampleProduct = {
    id: 'prod_1',
    name: 'MacBook Pro 16 M5 Max',
    slug: 'macbook-pro-16-m5-max',
    brand: 'Apple',
    description: 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5',
    categoryId: 'cat_laptops',
    minPrice: 65990000,
    isActive: true,
    isNewArrival: true,
    isBestSeller: true,
    createdAt: new Date('2026-01-10T00:00:00Z'),
    updatedAt: new Date('2026-01-10T00:00:00Z'),
    category: { id: 'cat_laptops', name: 'Laptops', slug: 'laptops' },
    variants: [{ id: 'v1', name: '48GB / 1TB', sku: 'MBP-1', price: 65990000, inventory: 10, isActive: true }],
    images: [{ id: 'i1', url: 'https://images.unsplash.com/photo-1.jpg', isPrimary: true, position: 0 }],
    tags: [],
    reviews: [{ rating: 5 }],
  };

  const origProdFindMany = prisma.product.findMany;
  const origProdCount = prisma.product.count;
  const origCatFindMany = prisma.category.findMany;

  prisma.product.findMany = async () => {
    productFindCalls += 1;
    return [sampleProduct];
  };
  prisma.product.count = async () => 1;
  prisma.category.findMany = async () => [
    {
      id: 'cat_laptops',
      name: 'Laptops',
      slug: 'laptops',
      description: 'Pro laptops',
      isActive: true,
      _count: { products: 1 },
    },
  ];

  delete require.cache[require.resolve('../src/modules/products/products.routes')];
  const productRoutes = require('../src/modules/products/products.routes');
  const app = express();
  app.use('/api/products', productRoutes);
  const srv = await startEphemeralServer(app);

  try {
    await redisUtils.invalidateStorefrontCache();
    productFindCalls = 0;

    const res1 = await fetch(`${srv.url}/api/products/home-feed`);
    assert.equal(res1.status, 200, 'Expected GET /api/products/home-feed to return 200');
    assert.equal(res1.headers.get('x-cache'), 'MISS');
    const body1 = await res1.json();

    assert.ok(Array.isArray(body1.newArrivals) && body1.newArrivals.length === 1);
    assert.ok(Array.isArray(body1.bestSellers) && body1.bestSellers.length === 1);
    assert.ok(Array.isArray(body1.categories) && body1.categories.length === 1);
    assert.ok(body1.categoryProducts?.laptops?.products?.length === 1);
    assert.ok(body1.categoryProducts?.components);
    assert.ok(body1.categoryProducts?.monitors);
    assert.ok(productFindCalls > 0);

    const callsAfterMiss = productFindCalls;
    const res2 = await fetch(`${srv.url}/api/products/home-feed`);
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get('x-cache'), 'HIT');
    assert.equal(productFindCalls, callsAfterMiss, 'Expected 0 DB queries on cached home-feed HIT');

    await redisUtils.invalidateStorefrontCache();
    const res3 = await fetch(`${srv.url}/api/products/home-feed`);
    assert.equal(res3.headers.get('x-cache'), 'MISS', 'Expected MISS after invalidateStorefrontCache');
  } finally {
    prisma.product.findMany = origProdFindMany;
    prisma.product.count = origProdCount;
    prisma.category.findMany = origCatFindMany;
    await srv.close();
  }
});

test('HOME-OPT-02: GET /api/products/sitemap returns slim { slug, updatedAt } entries and SSR page.js / sitemap.js wire aggregated routes', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const prisma = require('../src/utils/prisma');
  const redisUtils = require('../src/utils/redis');

  const origProdFindMany = prisma.product.findMany;
  const origCatFindMany = prisma.category.findMany;

  prisma.product.findMany = async ({ select }) => {
    assert.deepEqual(
      select,
      { slug: true, updatedAt: true },
      'GET /api/products/sitemap must select ONLY { slug, updatedAt } on Product'
    );
    return [{ slug: 'macbook-pro-m3', updatedAt: new Date('2026-02-01T00:00:00Z') }];
  };
  prisma.category.findMany = async ({ select }) => {
    assert.deepEqual(
      select,
      { slug: true, updatedAt: true },
      'GET /api/products/sitemap must select ONLY { slug, updatedAt } on Category'
    );
    return [{ slug: 'laptops', updatedAt: new Date('2026-02-01T00:00:00Z') }];
  };

  delete require.cache[require.resolve('../src/modules/products/products.routes')];
  const productRoutes = require('../src/modules/products/products.routes');
  const app = express();
  app.use('/api/products', productRoutes);
  const srv = await startEphemeralServer(app);

  try {
    await redisUtils.invalidateStorefrontCache();
    const res1 = await fetch(`${srv.url}/api/products/sitemap`);
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get('x-cache'), 'MISS');
    const data = await res1.json();
    assert.equal(data.products.length, 1);
    assert.equal(data.products[0].slug, 'macbook-pro-m3');
    assert.equal(data.products[0].variants, undefined);
    assert.equal(data.categories[0].slug, 'laptops');

    const res2 = await fetch(`${srv.url}/api/products/sitemap`);
    assert.equal(res2.headers.get('x-cache'), 'HIT');
  } finally {
    prisma.product.findMany = origProdFindMany;
    prisma.category.findMany = origCatFindMany;
    await srv.close();
  }

  const homePageSrc = fs.readFileSync(path.join(WEB_DIR, 'app/page.js'), 'utf8');
  const sitemapSrc = fs.readFileSync(path.join(WEB_DIR, 'app/sitemap.js'), 'utf8');
  assert.ok(
    homePageSrc.includes('/api/products/home-feed'),
    'apps/web/app/page.js should fetch aggregated /api/products/home-feed'
  );
  assert.ok(
    sitemapSrc.includes('/api/products/sitemap'),
    'apps/web/app/sitemap.js should fetch slim /api/products/sitemap'
  );
});

test('HOME-OPT-03: I18n splits shared/en/vi modules, removes static dual-dictionary imports from client components, and preserves O(1) parity', async () => {
  for (const rel of ['lib/i18n/shared.js', 'lib/i18n/en.js', 'lib/i18n/vi.js']) {
    assert.equal(
      fs.existsSync(path.join(WEB_DIR, rel)),
      true,
      `Expected apps/web/${rel} to exist`
    );
  }

  // Client components must NOT statically pull the combined dual-locale dictionaries.js
  for (const clientRel of [
    'components/PageTransition.js',
    'components/product/CatalogClient.js',
    'components/product/ProductDetailClient.js',
    'components/admin/ProductFormClient.js',
    'lib/i18n/index.js',
  ]) {
    const src = fs.readFileSync(path.join(WEB_DIR, clientRel), 'utf8');
    assert.equal(
      src.includes('i18n/dictionaries') || src.includes("'./dictionaries'"),
      false,
      `Client module ${clientRel} must not statically import combined dictionaries.js`
    );
  }

  const providerSrc = fs.readFileSync(path.join(WEB_DIR, 'lib/i18n/index.js'), 'utf8');
  assert.ok(
    providerSrc.includes("import('./vi')"),
    "lib/i18n/index.js should lazy-load './vi' dictionary chunk"
  );
  const setLocaleBlock = providerSrc.slice(
    providerSrc.indexOf('const setLocale = useCallback'),
    providerSrc.indexOf('const toggleLocale = useCallback')
  );
  assert.ok(
    setLocaleBlock.includes('setLocaleState(normalized)') &&
      setLocaleBlock.indexOf('setLocaleState(normalized)') <
        setLocaleBlock.indexOf('loadViDictionary()'),
    'lib/i18n/index.js must update locale synchronously before async loadViDictionary() so rapid en->vi->en toggles never race'
  );

  const layoutSrc = fs.readFileSync(path.join(WEB_DIR, 'app/layout.js'), 'utf8');
  assert.ok(
    layoutSrc.includes('initialMessages='),
    'app/layout.js should pass active locale initialMessages to I18nProvider for zero-FOUC SSR'
  );

  // Full parity with i18n.e2e.js (I18N-04) + O(1) flat lookup speed
  const dictUrl = pathToFileURL(path.join(WEB_DIR, 'lib/i18n/dictionaries.js')).href;
  const i18nDict = await import(dictUrl);

  assert.equal(
    i18nDict.translate('en', 'productDetail.inStockAvailable', { count: 8 }),
    'In stock · 8 available'
  );
  assert.equal(
    i18nDict.translate('vi', 'productDetail.inStockAvailable', { count: 8 }),
    'Còn hàng · 8 sản phẩm'
  );
  assert.equal(i18nDict.localizeCategoryName('laptops', 'en'), 'Laptops');
  assert.equal(i18nDict.localizeCategoryName('laptops', 'vi'), 'Laptop');
  assert.equal(i18nDict.localizeCategoryName('components', 'vi'), 'Linh kiện');
  assert.equal(i18nDict.localizeCategoryName('monitors', 'vi'), 'Màn hình');
  assert.equal(i18nDict.formatAevoTitle('Home'), 'AEVO - Home');

  const t0 = performance.now();
  for (let i = 0; i < 1000; i += 1) {
    i18nDict.translate('vi', 'checkout.step4Tab');
    i18nDict.translate('en', 'home.exploreCategory', { name: 'Laptops' });
  }
  const elapsedMs = performance.now() - t0;
  assert.ok(
    elapsedMs < 25,
    `Expected 2,000 flat-map translate() calls in < 25ms, took ${elapsedMs.toFixed(2)}ms`
  );
});
