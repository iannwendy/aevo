const express = require('express');
const router = express.Router();
const elasticsearchUtils = require('../../utils/elasticsearch');
const {
  getCacheValue,
  setCacheValue,
  invalidateSearchCache,
} = require('../../utils/redis');
const { rateLimit } = require('../../middleware/rateLimit');

const SEARCH_CACHE_TTL_SECONDS = 20;

const heavySearchOpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many search reindex or benchmark requests, please try again later',
});

function buildCanonicalSearchCacheKey(prefix, queryObj = {}) {
  const entries = Object.entries(queryObj)
    .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
    .map(([k, v]) => [k, String(v).trim().toLowerCase()])
    .sort(([a], [b]) => a.localeCompare(b));
  const serialized = entries.map(([k, v]) => `${k}=${v}`).join('&');
  return `search:${prefix}:${serialized || 'all'}`;
}

// GET /api/search/health — Elasticsearch cluster health & index status
router.get('/health', async (req, res) => {
  try {
    const health = await elasticsearchUtils.checkEsClusterHealth();
    res.json(health);
  } catch (error) {
    res.status(500).json({ error: 'Failed to check Elasticsearch health' });
  }
});

// GET /api/search or GET /api/search/elasticsearch — Elasticsearch BM25 + Fuzzy Search
async function handleEsSearch(req, res) {
  try {
    const rawQ = String(req.query.q || req.query.search || '');
    if (rawQ.length > 200) {
      return res.status(400).json({ error: 'Search query must not exceed 200 characters' });
    }

    const cacheKey = buildCanonicalSearchCacheKey('es', req.query);
    const cached = await getCacheValue(cacheKey);
    if (cached) {
      res.set('X-Cache', 'HIT');
      return res.json(cached);
    }

    const result = await elasticsearchUtils.searchProductsWithElasticsearch(req.query);
    await setCacheValue(cacheKey, result, SEARCH_CACHE_TTL_SECONDS);
    res.set('X-Cache', 'MISS');
    return res.json(result);
  } catch (error) {
    console.error('Elasticsearch search error:', error);
    return res.status(500).json({ error: 'Failed to execute Elasticsearch query' });
  }
}

router.get('/', handleEsSearch);
router.get('/elasticsearch', handleEsSearch);

// GET /api/search/suggest — Instant autocomplete suggestions
router.get('/suggest', async (req, res) => {
  try {
    const q = String(req.query.q || req.query.search || '').trim();
    if (q.length > 200) {
      return res.status(400).json({ error: 'Search suggestion query must not exceed 200 characters' });
    }
    const limit = Math.max(1, Math.min(20, parseInt(req.query.limit, 10) || 6));

    const cacheKey = `search:suggest:${q.toLowerCase()}:${limit}`;
    const cached = await getCacheValue(cacheKey);
    if (cached) {
      res.set('X-Cache', 'HIT');
      return res.json({
        query: q,
        suggestions: cached,
      });
    }

    const suggestions = await elasticsearchUtils.suggestProductsWithElasticsearch(q, limit);
    await setCacheValue(cacheKey, suggestions, SEARCH_CACHE_TTL_SECONDS);
    res.set('X-Cache', 'MISS');
    return res.json({
      query: q,
      suggestions,
    });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to fetch search suggestions' });
  }
});

// POST /api/search/reindex — Synchronize all PostgreSQL products into Elasticsearch
router.post('/reindex', heavySearchOpLimiter, async (req, res) => {
  try {
    const stats = await elasticsearchUtils.syncAllProductsToElasticsearch();
    await invalidateSearchCache();
    res.json({
      status: 'ok',
      message: 'Products synchronized with Elasticsearch index',
      ...stats,
    });
  } catch (error) {
    console.error('Elasticsearch reindex error:', error);
    res.status(500).json({ error: 'Failed to reindex products' });
  }
});

// GET /api/search/benchmark & POST /api/search/benchmark — Elasticsearch vs PostgreSQL comparison
async function handleBenchmark(req, res) {
  try {
    if (Array.isArray(req.body?.queries) && req.body.queries.length > 10) {
      return res.status(400).json({ error: 'Benchmark queries array cannot exceed 10 items' });
    }
    const queries = req.body?.queries || (req.query.q ? [String(req.query.q)] : undefined);
    const iterations = req.body?.iterations || req.query.iterations || 8;
    const report = await elasticsearchUtils.runSearchBenchmark({ queries, iterations });
    res.json(report);
  } catch (error) {
    console.error('Search benchmark error:', error);
    res.status(500).json({ error: 'Failed to run search benchmark' });
  }
}

router.get('/benchmark', heavySearchOpLimiter, handleBenchmark);
router.post('/benchmark', heavySearchOpLimiter, handleBenchmark);

module.exports = router;
