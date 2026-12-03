const { redisClient, isRedisReady } = require('../utils/redis');

/**
 * Distributed Redis-backed rate limiter with automatic bounded in-memory
 * sliding-window fallback.
 *
 * - Isolates mounted Express sub-routers via `req.baseUrl + req.path` so
 *   separate routers mounted at `'/'` (e.g. `/api/orders` and `/api/reviews`)
 *   never share rate-limit buckets.
 * - Uses an atomic Lua script (`INCR` + `PEXPIRE` + `PTTL`) on Redis when
 *   connected so horizontally scaled replicas enforce a single shared quota.
 * - Falls back seamlessly to an in-memory sliding-window Map when Redis is
 *   unavailable.
 */
const buckets = new Map();
const MAX_BUCKETS = 5000;

const REDIS_INCR_SCRIPT = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("PTTL", KEYS[1])
if ttl < 0 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;

const REDIS_DECR_SCRIPT = `
local current = tonumber(redis.call("GET", KEYS[1]) or "0")
if current > 0 then
  return redis.call("DECR", KEYS[1])
end
return 0
`;

// Drop expired in-memory buckets periodically so the map cannot grow without bound.
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of buckets) {
    const live = entry.hits.filter((t) => now - t < entry.windowMs);
    if (live.length === 0) buckets.delete(key);
    else entry.hits.splice(0, entry.hits.length, ...live);
  }
}, 60_000).unref?.();

const defaultRedisStore = {
  isReady: () => isRedisReady(),
  async increment(key, windowMs) {
    const redisKey = `aevo:rl:${key}`;
    const res = await redisClient.eval(REDIS_INCR_SCRIPT, 1, redisKey, String(windowMs));
    return {
      count: Number(res?.[0]) || 1,
      ttlMs: Math.max(1, Number(res?.[1]) || windowMs),
    };
  },
  async decrement(key) {
    const redisKey = `aevo:rl:${key}`;
    await redisClient.eval(REDIS_DECR_SCRIPT, 1, redisKey);
  },
};

/**
 * @param {object} options
 * @param {number} [options.windowMs] - window length in milliseconds
 * @param {number} [options.max] - max requests per window per key
 * @param {string} [options.message] - error message returned when limit is exceeded
 * @param {(req: import('express').Request) => string} [options.keyGenerator] - extra key discriminator
 * @param {boolean} [options.skipSuccessfulRequests] - refund quota when statusCode < 400
 * @param {object} [options.store] - optional custom distributed store (defaults to Redis)
 */
function rateLimit({
  windowMs = 15 * 60 * 1000,
  max = 20,
  message = 'Too many requests, please try again later',
  keyGenerator,
  routeKey,
  skipSuccessfulRequests = false,
  store = defaultRedisStore,
} = {}) {
  return async (req, res, next) => {
    const matchedPath =
      typeof req.route?.path === 'string' ? req.route.path : req.path || '';
    const routePath =
      typeof routeKey === 'string' && routeKey.trim()
        ? routeKey.trim()
        : `${req.baseUrl || ''}${matchedPath}`.replace(/\/+/g, '/') || '/';
    const suffix = keyGenerator ? `:${keyGenerator(req)}` : '';
    const key = `${req.ip || 'unknown'}:${routePath}${suffix}`;

    // 1. Attempt distributed Redis store when ready
    if (store && typeof store.isReady === 'function' && store.isReady()) {
      try {
        const { count, ttlMs } = await store.increment(key, windowMs);
        const remaining = Math.max(0, max - count);
        res.set('X-RateLimit-Limit', String(max));
        res.set('X-RateLimit-Remaining', String(remaining));

        if (count > max) {
          const retryAfter = Math.max(1, Math.ceil(ttlMs / 1000));
          res.set('Retry-After', String(retryAfter));
          return res.status(429).json({ error: message, retryAfter });
        }

        if (skipSuccessfulRequests && typeof store.decrement === 'function') {
          res.on('finish', () => {
            if (res.statusCode < 400) {
              Promise.resolve(store.decrement(key)).catch(() => {});
            }
          });
        }

        return next();
      } catch {
        // Fall through seamlessly to local in-memory sliding window
      }
    }

    // 2. Local in-memory sliding-window fallback
    const now = Date.now();
    let entry = buckets.get(key);
    if (!entry) {
      if (buckets.size >= MAX_BUCKETS) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) buckets.delete(oldestKey);
      }
      entry = { hits: [], windowMs };
      buckets.set(key, entry);
    }

    entry.hits = entry.hits.filter((t) => now - t < windowMs);

    if (entry.hits.length >= max) {
      const retryAfter = Math.max(1, Math.ceil((entry.windowMs - (now - entry.hits[0])) / 1000));
      res.set('X-RateLimit-Limit', String(max));
      res.set('X-RateLimit-Remaining', '0');
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({ error: message, retryAfter });
    }

    entry.hits.push(now);
    res.set('X-RateLimit-Limit', String(max));
    res.set('X-RateLimit-Remaining', String(Math.max(0, max - entry.hits.length)));

    if (skipSuccessfulRequests) {
      res.on('finish', () => {
        if (res.statusCode < 400) {
          const idx = entry.hits.indexOf(now);
          if (idx !== -1) entry.hits.splice(idx, 1);
        }
      });
    }

    return next();
  };
}

module.exports = { rateLimit };
