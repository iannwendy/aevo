/**
 * Mục 9 — Elasticsearch BM25/Fuzzy Index Optimization, Official ES 8 Dual-Protocol & Search Caching Suite
 *
 * Covers:
 * 1. ES-OPT-01: O(1) Edge-N-Gram Prefix Index + Bigram Candidate Fuzzy Index, O(1) incremental avgDocLength,
 *    zero stale token/posting leaks on document update & removal, and sub-millisecond fuzzy latency.
 * 2. ES-OPT-02: Official Elasticsearch 8 Query DSL + NDJSON _bulk compatibility (tested against a live
 *    ephemeral mock ES 8 HTTP server) + safe local fallback + docker-compose.elasticsearch.yml override.
 * 3. ES-OPT-03: Redis read-through cache (X-Cache: MISS -> HIT) on /api/search/elasticsearch &
 *    /api/search/suggest, automatic eviction on /api/search/reindex & invalidateStorefrontCache(),
 *    and SEC-25 input length bounds preserved.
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

function startEphemeralServer(handlerOrApp) {
  return new Promise((resolve) => {
    const server = http.createServer(handlerOrApp);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('ES-OPT-01: InvertedSearchIndex uses O(1) prefixIndex + bigramIndex, O(1) avgDocLength, cleans stale tokens on update/delete, and runs fast fuzzy search', () => {
  const { InvertedSearchIndex } = require('../src/utils/elasticsearch');
  const idx = new InvertedSearchIndex('test_opt_idx');

  assert.ok(idx.prefixIndex instanceof Map, 'Expected InvertedSearchIndex to maintain prefixIndex Map');
  assert.ok(idx.bigramIndex instanceof Map, 'Expected InvertedSearchIndex to maintain bigramIndex Map');

  // Bulk index 1,200 realistic hardware documents
  const brands = ['Apple', 'ASUS', 'Dell', 'Lenovo', 'LG', 'Samsung', 'NVIDIA', 'AMD', 'Logitech', 'Keychron'];
  const categories = [
    { name: 'Laptops', slug: 'laptops' },
    { name: 'Monitors', slug: 'monitors' },
    { name: 'Components', slug: 'components' },
    { name: 'Storage', slug: 'storage' },
    { name: 'Peripherals', slug: 'peripherals' },
  ];

  const bulkDocs = [];
  for (let i = 0; i < 1200; i += 1) {
    const brand = brands[i % brands.length];
    const cat = categories[i % categories.length];
    bulkDocs.push({
      id: `prod_${i}`,
      name:
        i === 0
          ? 'MacBook Pro 16 M5 Max'
          : i === 1
          ? 'AMD Ryzen 9 9950X Processor'
          : i === 2
          ? 'UltraSharp 4K Studio Monitor'
          : `${brand} Hardware Series ${i} Model X${i}`,
      slug: `prod-${i}`,
      brand,
      category: cat.name,
      categorySlug: cat.slug,
      minPrice: 10_000_000 + i * 50_000,
      price: 10_000_000 + i * 50_000,
      averageRating: 4.8,
      inStock: true,
      isActive: true,
      tags: [{ name: cat.slug, slug: cat.slug }],
      variants: [{ name: 'Standard 32GB 1TB', sku: `SKU-${i}`, price: 10_000_000 + i * 50_000 }],
      description: `High performance ${brand} ${cat.name} workstation hardware unit ${i} with Thunderbolt and PCIe 5.0`,
    });
  }

  const bulkStart = process.hrtime.bigint();
  const bulkRes = idx.bulkIndex(bulkDocs);
  const bulkMs = Number(process.hrtime.bigint() - bulkStart) / 1e6;
  assert.equal(bulkRes.total, 1200);
  assert.ok(bulkMs < 600, `Expected O(N) bulkIndex(1200) to finish < 600ms, took ${bulkMs.toFixed(1)}ms`);

  // Verify exact incremental avgDocLength matches full sum
  let exactSum = 0;
  for (const d of idx.documents.values()) exactSum += d._docLength;
  assert.ok(
    Math.abs(idx.avgDocLength - exactSum / idx.documents.size) < 1e-6,
    'Incremental avgDocLength must match exact average'
  );

  // Prefix & Fuzzy accuracy + performance across 100 fuzzy lookups
  const prefixRes = idx.search({ q: 'macbo', limit: 5 });
  assert.ok(prefixRes.totalHits >= 1 && prefixRes.products[0].id === 'prod_0');

  const fuzzyStart = process.hrtime.bigint();
  let lastFuzzy = null;
  for (let i = 0; i < 100; i += 1) {
    lastFuzzy = idx.search({ q: 'macbok', fuzzy: true, limit: 5 });
  }
  const fuzzy100Ms = Number(process.hrtime.bigint() - fuzzyStart) / 1e6;
  assert.ok(lastFuzzy.totalHits >= 1 && lastFuzzy.fuzzyCorrections.includes('macbook'));
  assert.ok(
    fuzzy100Ms < 250,
    `Expected 100 fuzzy searches across 1,200 docs to run < 250ms, took ${fuzzy100Ms.toFixed(1)}ms`
  );

  const ryzenFuzzy = idx.search({ q: 'ryzn', fuzzy: true, limit: 5 });
  assert.ok(ryzenFuzzy.totalHits >= 1 && ryzenFuzzy.fuzzyCorrections.includes('ryzen'));

  const monitorFuzzy = idx.search({ q: 'monitr', fuzzy: true, limit: 5 });
  assert.ok(monitorFuzzy.totalHits >= 1 && monitorFuzzy.fuzzyCorrections.includes('monitor'));

  // Stale token cleanup on document update & removal
  idx.indexDocument('p_mut', {
    id: 'p_mut',
    name: 'Quantum Zephyr Laptop',
    brand: 'AEVO',
    category: 'Laptops',
    categorySlug: 'laptops',
    minPrice: 25_000_000,
    inStock: true,
    isActive: true,
    description: 'Unique quantumtesttoken workstation',
  });
  assert.equal(idx.search({ q: 'quantumtesttoken', fuzzy: false }).totalHits, 1);

  // Re-index same doc ID with completely different terms -> old term MUST be pruned
  idx.indexDocument('p_mut', {
    id: 'p_mut',
    name: 'Titanium Studio Display',
    brand: 'AEVO',
    category: 'Monitors',
    categorySlug: 'monitors',
    minPrice: 30_000_000,
    inStock: true,
    isActive: true,
    description: 'Unique titaniumdisplaytoken monitor',
  });
  assert.equal(idx.search({ q: 'quantumtesttoken', fuzzy: false }).totalHits, 0);
  assert.equal(
    idx.tokenVocab.has('quantumtesttoken'),
    false,
    'Stale token from updated document must be pruned from tokenVocab'
  );
  assert.equal(idx.search({ q: 'titaniumdisplaytoken', fuzzy: false }).totalHits, 1);

  // Remove document -> new term MUST also be pruned cleanly
  assert.equal(idx.removeDocument('p_mut'), true);
  assert.equal(idx.search({ q: 'titaniumdisplaytoken', fuzzy: false }).totalHits, 0);
  assert.equal(
    idx.tokenVocab.has('titaniumdisplaytoken'),
    false,
    'Removed document unique token must be pruned from tokenVocab'
  );
  assert.equal(idx.documents.size, 1200);
});

test('ES-OPT-02: Official Elasticsearch 8 Query DSL + NDJSON _bulk protocol works end-to-end and docker-compose.elasticsearch.yml override is valid', async () => {
  const esOverridePath = path.join(ROOT_DIR, 'docker-compose.elasticsearch.yml');
  assert.equal(
    fs.existsSync(esOverridePath),
    true,
    'Expected docker-compose.elasticsearch.yml official Elastic 8 override to exist'
  );
  const overrideYaml = fs.readFileSync(esOverridePath, 'utf8');
  assert.ok(
    overrideYaml.includes('elasticsearch:8.'),
    'docker-compose.elasticsearch.yml must use official Elasticsearch 8 image'
  );
  assert.ok(
    overrideYaml.includes('discovery.type=single-node') && overrideYaml.includes('ES_JAVA_OPTS'),
    'docker-compose.elasticsearch.yml must configure single-node mode and bounded JVM heap'
  );

  // Spin up ephemeral mock Official Elasticsearch 8 HTTP server
  const receivedCalls = { bulkNdjson: null, searchDsl: null, putDoc: false };
  const mockEsApp = express();
  mockEsApp.use((req, res, next) => {
    res.setHeader('X-Elastic-Product', 'Elasticsearch');
    next();
  });
  mockEsApp.use('/_bulk', express.text({ type: '*/*', limit: '5mb' }));
  mockEsApp.use(express.json());

  mockEsApp.get('/_cluster/health', (req, res) => {
    res.json({ cluster_name: 'docker-cluster', status: 'green', number_of_nodes: 1 });
  });
  mockEsApp.post('/_bulk', (req, res) => {
    receivedCalls.bulkNdjson = req.body;
    res.json({ took: 4, errors: false, items: [] });
  });
  mockEsApp.put('/:index/_doc/:id', (req, res) => {
    receivedCalls.putDoc = true;
    res.json({ _index: req.params.index, _id: req.params.id, result: 'updated' });
  });
  mockEsApp.post('/:index/_search', (req, res) => {
    receivedCalls.searchDsl = req.body;
    res.json({
      took: 3,
      timed_out: false,
      hits: {
        total: { value: 1, relation: 'eq' },
        max_score: 12.45,
        hits: [
          {
            _id: 'es8_prod_1',
            _score: 12.45,
            _source: {
              id: 'es8_prod_1',
              name: 'MacBook Pro 14 M5',
              slug: 'macbook-pro-14-m5',
              brand: 'Apple',
              category: 'Laptops',
              categorySlug: 'laptops',
              minPrice: 42990000,
              price: 42990000,
              inStock: true,
              isActive: true,
            },
          },
        ],
      },
      aggregations: {
        brands: { buckets: [{ key: 'Apple', doc_count: 1 }] },
        categories: { buckets: [{ key: 'laptops', doc_count: 1 }] },
        price_stats: { min: 42990000, max: 42990000 },
      },
    });
  });

  const mockSrv = await startEphemeralServer(mockEsApp);
  const prevEsUrl = process.env.ELASTICSEARCH_URL;
  const prevEsProto = process.env.ELASTICSEARCH_PROTOCOL;
  const prisma = require('../src/utils/prisma');
  const origFindMany = prisma.product.findMany;

  process.env.ELASTICSEARCH_URL = mockSrv.url;
  process.env.ELASTICSEARCH_PROTOCOL = 'auto';

  prisma.product.findMany = async () => [
    {
      id: 'es8_prod_1',
      name: 'MacBook Pro 14 M5',
      slug: 'macbook-pro-14-m5',
      brand: 'Apple',
      description: 'Apple M5 Pro Workstation Laptop',
      categoryId: 'cat_lap',
      category: { id: 'cat_lap', name: 'Laptops', slug: 'laptops' },
      minPrice: 42990000,
      isActive: true,
      isNewArrival: true,
      isBestSeller: true,
      variants: [{ id: 'v1', name: '16GB/512GB', sku: 'MBP-14', price: 42990000, inventory: 10, isActive: true }],
      images: [{ url: 'https://images.unsplash.com/photo-1.jpg', isPrimary: true }],
      tags: [],
      reviews: [{ rating: 5 }],
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    },
  ];

  try {
    delete require.cache[require.resolve('../src/utils/elasticsearch')];
    const esMod = require('../src/utils/elasticsearch');

    assert.equal(typeof esMod.buildElastic8QueryDsl, 'function');
    assert.equal(typeof esMod.buildElastic8NdjsonBulkPayload, 'function');

    // 1. Health check auto-detects official Elasticsearch 8 via X-Elastic-Product header
    const health = await esMod.checkEsClusterHealth();
    assert.equal(health.status, 'green');
    assert.equal(health.clusterName, 'docker-cluster');
    assert.equal(health.protocol, 'elasticsearch-8');

    // 2. Sync uses standard ES 8 NDJSON POST /_bulk
    const syncRes = await esMod.syncAllProductsToElasticsearch();
    assert.equal(syncRes.indexed, 1);
    assert.ok(
      typeof receivedCalls.bulkNdjson === 'string' &&
        receivedCalls.bulkNdjson.includes('{"index":{"_index":"aevo_products","_id":"es8_prod_1"}}'),
      'Expected official ES 8 sync to send NDJSON _bulk payload'
    );

    // 3. Search sends standard ES 8 Query DSL (including tags.slug.keyword for hyphenated tags) and maps response
    const searchRes = await esMod.searchProductsWithElasticsearch({
      q: 'MacBook Pro',
      category: 'laptops',
      brand: 'Apple',
      tag: 'macbook-pro,rtx-5090',
      minPrice: 20000000,
      maxPrice: 60000000,
      inStock: 'true',
      limit: 5,
    });
    assert.ok(receivedCalls.searchDsl?.query?.bool?.must?.[0]?.multi_match, 'Expected ES 8 multi_match Query DSL');
    const serializedDsl = JSON.stringify(receivedCalls.searchDsl);
    assert.ok(
      serializedDsl.includes('"tags.slug.keyword":["macbook-pro","rtx-5090"]'),
      'Expected ES 8 tag filter to query tags.slug.keyword for hyphenated slugs'
    );
    assert.equal(searchRes.engine, 'elasticsearch');
    assert.equal(searchRes.totalHits, 1);
    assert.equal(searchRes.maxScore, 12.45);
    assert.equal(searchRes.products[0].id, 'es8_prod_1');
    assert.equal(searchRes.aggregations.brands[0].key, 'Apple');

    // 4. Cold-boot safety: if remote ES 8 becomes healthy before initial bulk sync succeeded,
    //    search falls back to localIndex (non-zero results) and triggers background bulk resync.
    assert.ok(
      overrideYaml.includes('order-service:') && overrideYaml.includes('ELASTICSEARCH_PROTOCOL=official'),
      'docker-compose.elasticsearch.yml must configure order-service with official protocol'
    );
    receivedCalls.bulkNdjson = null;
    delete require.cache[require.resolve('../src/utils/elasticsearch')];
    const coldEsMod = require('../src/utils/elasticsearch');
    // Populate localIndex while simulating failed remote sync (e.g. ES 8 still booting)
    coldEsMod.localIndex.indexDocument('es8_prod_1', {
      id: 'es8_prod_1',
      name: 'MacBook Pro 14 M5',
      slug: 'macbook-pro-14-m5',
      brand: 'Apple',
      category: 'Laptops',
      categorySlug: 'laptops',
      minPrice: 42990000,
      price: 42990000,
      inStock: true,
      isActive: true,
      tags: [{ name: 'macbook-pro', slug: 'macbook-pro' }],
      variants: [{ name: '16GB/512GB', sku: 'MBP-14', price: 42990000, inventory: 10 }],
      description: 'Apple M5 Pro Workstation Laptop',
    });
    // Now /health sees ES 8 come up (esClusterReachable = true) and search runs immediately
    await coldEsMod.checkEsClusterHealth();
    const coldSearch = await coldEsMod.searchProductsWithElasticsearch({ q: 'MacBook', limit: 5 });
    assert.ok(
      coldSearch.totalHits >= 1,
      'Cold-boot search must return localIndex results instead of 0 hits before remote sync finishes'
    );
    // Wait briefly for triggered background bulk sync to hit mock ES 8
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(
      typeof receivedCalls.bulkNdjson === 'string' && receivedCalls.bulkNdjson.includes('es8_prod_1'),
      'Expected cold-boot health/search path to trigger background NDJSON bulk resync'
    );
  } finally {
    prisma.product.findMany = origFindMany;
    if (prevEsUrl === undefined) delete process.env.ELASTICSEARCH_URL;
    else process.env.ELASTICSEARCH_URL = prevEsUrl;
    if (prevEsProto === undefined) delete process.env.ELASTICSEARCH_PROTOCOL;
    else process.env.ELASTICSEARCH_PROTOCOL = prevEsProto;
    delete require.cache[require.resolve('../src/utils/elasticsearch')];
    await mockSrv.close();
  }
});

test('ES-OPT-03: /api/search/elasticsearch & /api/search/suggest use Redis read-through cache (X-Cache MISS -> HIT), evict on reindex, and preserve SEC-25 bounds', async () => {
  const esMod = require('../src/utils/elasticsearch');
  const redisUtils = require('../src/utils/redis');

  const origSearch = esMod.searchProductsWithElasticsearch;
  const origSuggest = esMod.suggestProductsWithElasticsearch;
  const origSyncAll = esMod.syncAllProductsToElasticsearch;

  let searchCalls = 0;
  let suggestCalls = 0;

  esMod.searchProductsWithElasticsearch = async (params) => {
    searchCalls += 1;
    return {
      engine: 'elasticsearch',
      index: 'aevo_products',
      tookMs: 0.42,
      totalHits: 1,
      maxScore: 9.5,
      fuzzyCorrections: [],
      products: [{ id: 'p_1', name: 'MacBook Pro 14 M5', slug: 'macbook-pro-14-m5', price: 42990000 }],
      pagination: { page: 1, limit: Number(params.limit) || 12, total: 1, totalPages: 1 },
      aggregations: { brands: [{ key: 'Apple', doc_count: 1 }], categories: [], priceStats: { min: 42990000, max: 42990000 } },
    };
  };

  esMod.suggestProductsWithElasticsearch = async (prefix, limit) => {
    suggestCalls += 1;
    return [{ id: 'p_rtx', name: 'RTX 4080 Super', slug: 'rtx-4080-super', brand: 'NVIDIA', score: 8.2 }].slice(0, limit);
  };

  esMod.syncAllProductsToElasticsearch = async () => ({
    indexed: 158,
    index: 'aevo_products',
    timestamp: new Date().toISOString(),
  });

  delete require.cache[require.resolve('../src/modules/search/search.routes')];
  const searchRoutes = require('../src/modules/search/search.routes');
  const app = express();
  app.use(express.json());
  app.use('/api/search', searchRoutes);
  const srv = await startEphemeralServer(app);

  try {
    await redisUtils.invalidateStorefrontCache();

    // 1. /api/search/elasticsearch MISS -> HIT (param order independent)
    const r1 = await fetch(`${srv.url}/api/search/elasticsearch?q=MacBook&limit=5`);
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get('x-cache'), 'MISS');
    assert.equal(searchCalls, 1);

    const r2 = await fetch(`${srv.url}/api/search/elasticsearch?limit=5&q=MacBook`);
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get('x-cache'), 'HIT');
    assert.equal(searchCalls, 1, 'Expected 0 engine calls on cached search HIT');

    // 2. /api/search/suggest MISS -> HIT
    const s1 = await fetch(`${srv.url}/api/search/suggest?q=rtx&limit=5`);
    assert.equal(s1.status, 200);
    assert.equal(s1.headers.get('x-cache'), 'MISS');
    assert.equal(suggestCalls, 1);

    const s2 = await fetch(`${srv.url}/api/search/suggest?q=RTX&limit=5`);
    assert.equal(s2.status, 200);
    assert.equal(s2.headers.get('x-cache'), 'HIT');
    assert.equal(suggestCalls, 1, 'Expected 0 engine calls on cached suggest HIT');

    // 3. Reindex evicts search:* cache prefix
    const reindexRes = await fetch(`${srv.url}/api/search/reindex`, { method: 'POST' });
    assert.equal(reindexRes.status, 200);

    const r3 = await fetch(`${srv.url}/api/search/elasticsearch?q=MacBook&limit=5`);
    assert.equal(r3.status, 200);
    assert.equal(r3.headers.get('x-cache'), 'MISS');
    assert.equal(searchCalls, 2, 'Expected cache MISS after reindex eviction');

    // 4. SEC-25 input DoS bounds preserved
    const longQ = await fetch(`${srv.url}/api/search/elasticsearch?q=${'Q'.repeat(250)}`);
    assert.equal(longQ.status, 400);

    const floodBench = await fetch(`${srv.url}/api/search/benchmark`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ queries: Array.from({ length: 15 }, (_, i) => `q${i}`) }),
    });
    assert.equal(floodBench.status, 400);
  } finally {
    esMod.searchProductsWithElasticsearch = origSearch;
    esMod.suggestProductsWithElasticsearch = origSuggest;
    esMod.syncAllProductsToElasticsearch = origSyncAll;
    delete require.cache[require.resolve('../src/modules/search/search.routes')];
    await srv.close();
  }
});
