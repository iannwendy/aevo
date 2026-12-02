/**
 * Mục 1 — Security, Environment Hygiene & Middleware Optimization Test Suite
 *
 * Covers:
 * 1. Secret-free Docker Compose / CI configs + root .env.example completeness
 *    (while preserving COMP-04 and COMP-18 academic compliance invariants)
 * 2. Fail-closed Next.js /admin middleware when JWT_SECRET is missing
 * 3. Route-isolated (baseUrl + path), header-emitting, Redis-distributed rate limiter
 * 4. Short-TTL verified user auth cache + instant revocation helper on ban/update
 * 5. Sanitizer Date preservation + SSRF metadata/credentialed URL blocking in isSafeImageUrl
 */
process.env.DISABLE_REDIS = process.env.DISABLE_REDIS || 'true';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

test.after(async () => {
  const redisMod = require.cache[require.resolve('../src/utils/redis')]?.exports;
  if (redisMod?.closeRedis) await redisMod.closeRedis();
});

const ROOT_DIR = path.resolve(__dirname, '../../..');
const API_DIR = path.join(ROOT_DIR, 'apps/api');
const WEB_DIR = path.join(ROOT_DIR, 'apps/web');

test('SEC-OPT-01: Docker Compose & CI configs contain zero leaked third-party secrets and root .env.example exists', () => {
  const rootEnvExamplePath = path.join(ROOT_DIR, '.env.example');
  assert.equal(fs.existsSync(rootEnvExamplePath), true, 'Expected root .env.example to exist');

  const rootEnvSrc = fs.readFileSync(rootEnvExamplePath, 'utf8');
  for (const requiredKey of [
    'DATABASE_URL=',
    'REDIS_URL=',
    'ELASTICSEARCH_URL=',
    'JWT_SECRET=',
    'GEMINI_API_KEY=',
    'GOOGLE_CLIENT_ID=',
    'GOOGLE_CLIENT_SECRET=',
    'SMTP_HOST=',
    'SMTP_USER=',
    'SMTP_PASS=',
  ]) {
    assert.ok(rootEnvSrc.includes(requiredKey), `Root .env.example missing ${requiredKey}`);
  }

  const composeMain = fs.readFileSync(path.join(ROOT_DIR, 'docker-compose.yml'), 'utf8');
  const composeScale = fs.readFileSync(path.join(ROOT_DIR, 'docker-compose.scale.yml'), 'utf8');
  const ciWorkflow = fs.readFileSync(path.join(ROOT_DIR, '.github/workflows/ci-cd.yml'), 'utf8');

  const leakedPatterns = [
    'GOCSPX-',
    'AQ.Ab8RN6',
    'ewscrhryhmsndyxi',
    'baominh.internship',
    '699562916647-',
    'aevo-ci-secret-key-2026',
  ];

  for (const pattern of leakedPatterns) {
    assert.equal(
      composeMain.includes(pattern),
      false,
      `docker-compose.yml must not contain hardcoded secret "${pattern}"`
    );
    assert.equal(
      composeScale.includes(pattern),
      false,
      `docker-compose.scale.yml must not contain hardcoded secret "${pattern}"`
    );
    assert.equal(
      ciWorkflow.includes(pattern),
      false,
      `.github/workflows/ci-cd.yml must not contain hardcoded secret "${pattern}"`
    );
  }

  // Preserve COMP-04 & COMP-18 invariants across both LF and CRLF checkouts
  const esBlock =
    composeMain.split(/\r?\n  elasticsearch:\r?\n/)[1]?.split('# PostgreSQL')[0] || '';
  assert.ok(esBlock.includes('JWT_SECRET='), 'COMP-04: elasticsearch service must pass JWT_SECRET');
  assert.ok(esBlock.includes('api:'), 'COMP-04: elasticsearch service must depend on api');
  assert.ok(
    composeScale.includes('GEMINI_API_KEY') && composeScale.includes('SMTP_HOST'),
    'COMP-18: docker-compose.scale.yml must pass GEMINI_API_KEY and SMTP_HOST'
  );
});

test('SEC-OPT-02: Next.js /admin middleware fails closed (403) when JWT_SECRET is missing', async () => {
  const middlewareSrc = fs.readFileSync(path.join(WEB_DIR, 'middleware.js'), 'utf8');

  // Transform minimal ESM imports/exports to evaluate Next.js middleware logic directly in Node
  const transformed = middlewareSrc
    .replace(
      /import\s*\{\s*NextResponse\s*\}\s*from\s*['"]next\/server['"];?/,
      `const NextResponse = {
        next: () => ({ status: 200, headers: new Map() }),
        redirect: (url, status = 307) => ({ status, location: String(url), headers: { set() {} } }),
      };
      const NextResponseCtor = function(body, init = {}) {
        return { status: init.status || 200, body, headers: init.headers || {} };
      };`
    )
    .replace(/new NextResponse\(/g, 'NextResponseCtor(')
    .replace(/export async function middleware/, 'async function middleware')
    .replace(/export const config[\s\S]*$/, 'module.exports = { middleware };');

  const tmpEvalFile = path.join(
    os.tmpdir(),
    `.aevo-mw-eval-${crypto.randomBytes(4).toString('hex')}.cjs`
  );
  fs.writeFileSync(tmpEvalFile, transformed, 'utf8');

  const prevSecret = process.env.JWT_SECRET;
  try {
    delete process.env.JWT_SECRET;
    const { middleware } = require(tmpEvalFile);

    const forgedHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString(
      'base64url'
    );
    const forgedPayload = Buffer.from(
      JSON.stringify({
        id: 'attacker-id',
        role: 'ADMIN',
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    ).toString('base64url');
    const forgedToken = `${forgedHeader}.${forgedPayload}.forged-signature`;

    const mockReq = {
      nextUrl: {
        pathname: '/admin',
        search: '',
        origin: 'http://localhost:3000',
        protocol: 'http:',
        hostname: 'localhost',
        searchParams: new URLSearchParams(),
      },
      cookies: {
        get: (name) => (name === 'token' ? { value: forgedToken } : undefined),
      },
      headers: {
        get: () => null,
      },
    };

    const res = await middleware(mockReq);
    assert.equal(
      res.status,
      403,
      `Expected /admin middleware to fail closed with 403 when JWT_SECRET is unset, got ${res.status}`
    );
  } finally {
    if (prevSecret !== undefined) process.env.JWT_SECRET = prevSecret;
    fs.rmSync(tmpEvalFile, { force: true });
  }
});

test('SEC-OPT-03: rateLimit isolates mounted routers by baseUrl+path, sets headers, and supports shared Redis store', async () => {
  const { rateLimit } = require('../src/middleware/rateLimit');

  // 1. Sub-router isolation (/api/orders vs /api/reviews both mounted at path '/')
  const testIp = `10.0.${crypto.randomInt(1, 250)}.${crypto.randomInt(1, 250)}`;
  const ordersLimiter = rateLimit({ windowMs: 60_000, max: 2, message: 'Orders limit', store: null });
  const reviewsLimiter = rateLimit({ windowMs: 60_000, max: 2, message: 'Reviews limit', store: null });

  function invokeMiddleware(
    mw,
    { ip = testIp, baseUrl = '', reqPath = '/', routePath = null, body = {} } = {}
  ) {
    return new Promise((resolve, reject) => {
      const headers = {};
      const listeners = {};
      const req = {
        ip,
        baseUrl,
        path: reqPath,
        ...(routePath ? { route: { path: routePath } } : {}),
        body,
      };
      const res = {
        statusCode: 200,
        set(k, v) {
          headers[k.toLowerCase()] = String(v);
        },
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          resolve({ blocked: true, status: this.statusCode, headers, body: payload });
          return this;
        },
        on(evt, cb) {
          listeners[evt] = cb;
        },
        emitFinish(code = 200) {
          this.statusCode = code;
          if (listeners.finish) listeners.finish();
        },
      };
      Promise.resolve(mw(req, res, (err) => {
        if (err) return reject(err);
        resolve({ blocked: false, status: 200, headers, res });
      })).catch(reject);
    });
  }

  const o1 = await invokeMiddleware(ordersLimiter, { baseUrl: '/api/orders', reqPath: '/' });
  const o2 = await invokeMiddleware(ordersLimiter, { baseUrl: '/api/orders', reqPath: '/' });
  const o3 = await invokeMiddleware(ordersLimiter, { baseUrl: '/api/orders', reqPath: '/' });

  assert.equal(o1.blocked, false);
  assert.equal(o1.headers['x-ratelimit-limit'], '2', 'Expected X-RateLimit-Limit header');
  assert.equal(o2.blocked, false);
  assert.equal(o3.blocked, true);
  assert.equal(o3.status, 429);

  // Reviews router at '/' must NOT share the bucket with Orders router at '/'
  const r1 = await invokeMiddleware(reviewsLimiter, { baseUrl: '/api/reviews', reqPath: '/' });
  assert.equal(
    r1.blocked,
    false,
    'Separate Express routers mounted on "/" must not collide in rateLimit buckets'
  );

  // 2. Distributed Redis store coordination across two independent limiter instances
  const sharedRedisCounters = new Map();
  const mockRedisStore = {
    isReady: () => true,
    async increment(key, windowMs) {
      const now = Date.now();
      let rec = sharedRedisCounters.get(key);
      if (!rec || rec.expiresAt <= now) {
        rec = { count: 0, expiresAt: now + windowMs };
        sharedRedisCounters.set(key, rec);
      }
      rec.count += 1;
      return { count: rec.count, ttlMs: Math.max(1, rec.expiresAt - now) };
    },
    async decrement(key) {
      const rec = sharedRedisCounters.get(key);
      if (rec && rec.count > 0) rec.count -= 1;
    },
  };

  const replica1Limiter = rateLimit({
    windowMs: 60_000,
    max: 2,
    store: mockRedisStore,
  });
  const replica2Limiter = rateLimit({
    windowMs: 60_000,
    max: 2,
    store: mockRedisStore,
  });

  const repA = await invokeMiddleware(replica1Limiter, {
    ip: '10.0.0.9',
    baseUrl: '/api/auth',
    reqPath: '/login',
  });
  const repB = await invokeMiddleware(replica2Limiter, {
    ip: '10.0.0.9',
    baseUrl: '/api/auth',
    reqPath: '/login',
  });
  const repC = await invokeMiddleware(replica1Limiter, {
    ip: '10.0.0.9',
    baseUrl: '/api/auth',
    reqPath: '/login',
  });

  assert.equal(repA.blocked, false);
  assert.equal(repB.blocked, false);
  assert.equal(repC.blocked, true, 'Expected 3rd request across replicas to be blocked via shared store');

  // 3. Parameterized Express routes share 1 bucket via req.route.path (blocks brute-force bypass)
  const paramLimiter = rateLimit({ windowMs: 60_000, max: 2, store: mockRedisStore });
  const p1 = await invokeMiddleware(paramLimiter, {
    ip: '10.0.0.15',
    baseUrl: '/api/discounts',
    reqPath: '/validate/AAAAA',
    routePath: '/validate/:code',
  });
  const p2 = await invokeMiddleware(paramLimiter, {
    ip: '10.0.0.15',
    baseUrl: '/api/discounts',
    reqPath: '/validate/AAAAB',
    routePath: '/validate/:code',
  });
  const p3 = await invokeMiddleware(paramLimiter, {
    ip: '10.0.0.15',
    baseUrl: '/api/discounts',
    reqPath: '/validate/AAAAC',
    routePath: '/validate/:code',
  });
  assert.equal(p1.blocked, false);
  assert.equal(p2.blocked, false);
  assert.equal(
    p3.blocked,
    true,
    'Parameterized route /validate/:code must enforce shared per-IP limit across distinct codes'
  );
});

test('SEC-OPT-04: auth.js caches verified active user lookups and immediately revokes via invalidateAuthUserCache', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const prisma = require('../src/utils/prisma');
  delete require.cache[require.resolve('../src/middleware/auth')];
  const auth = require('../src/middleware/auth');

  assert.equal(
    typeof auth.invalidateAuthUserCache,
    'function',
    'Expected auth.js to export invalidateAuthUserCache(userId)'
  );

  let dbLookups = 0;
  let dbUserState = {
    id: 'usr_cache_test_1',
    email: 'cachetest@aevo.com',
    fullName: 'Cache Test User',
    role: 'CUSTOMER',
    isActive: true,
  };

  const origFindUnique = prisma.user.findUnique;
  prisma.user.findUnique = async () => {
    dbLookups += 1;
    return dbUserState ? { ...dbUserState } : null;
  };

  try {
    await auth.invalidateAuthUserCache(dbUserState.id);
    const token = auth.signSessionToken(dbUserState);

    const runAuth = () =>
      new Promise((resolve, reject) => {
        const req = { cookies: { token }, headers: {} };
        const res = {
          status(code) {
            this.statusCode = code;
            return this;
          },
          json(payload) {
            resolve({ status: this.statusCode, body: payload, req });
          },
        };
        auth.authMiddleware(req, res, (err) => {
          if (err) return reject(err);
          resolve({ status: 200, user: req.user });
        });
      });

    const first = await runAuth();
    const second = await runAuth();
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(dbLookups, 1, 'Expected second request to hit short-TTL auth user cache instead of DB');

    // Simulate admin ban + cache invalidation -> immediate 401
    dbUserState.isActive = false;
    await auth.invalidateAuthUserCache('usr_cache_test_1');

    const afterBan = await runAuth();
    assert.equal(afterBan.status, 401, 'Expected immediate 401 after invalidateAuthUserCache on banned user');
  } finally {
    prisma.user.findUnique = origFindUnique;
  }
});

test('SEC-OPT-05: security.js preserves Date instances in sanitizeRequest and blocks SSRF/credentialed image URLs', () => {
  const { sanitizeRequest, isSafeImageUrl } = require('../src/utils/security');

  const sampleDate = new Date('2026-05-01T12:00:00.000Z');
  const req = {
    body: JSON.parse(
      '{"fullName":"Thuan\\u0000Dev","__proto__":{"polluted":true},"nested":{"prototype":{"bad":1}}}'
    ),
    query: {},
    params: {},
  };
  req.body.createdAt = sampleDate;

  let nextCalled = false;
  sanitizeRequest(req, {}, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.body.fullName, 'ThuanDev');
  assert.equal(({}).polluted, undefined);
  assert.ok(req.body.createdAt instanceof Date, 'sanitizeRequest must preserve Date instances');
  assert.equal(req.body.createdAt.toISOString(), sampleDate.toISOString());

  // Safe URLs still pass
  assert.equal(isSafeImageUrl('https://images.unsplash.com/photo-123.jpg'), true);
  assert.equal(isSafeImageUrl('/images/laptop.png'), true);
  assert.equal(isSafeImageUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg=='), true);

  // Dangerous / SSRF / credentialed URLs are rejected
  assert.equal(isSafeImageUrl('javascript:alert(1)'), false);
  assert.equal(
    isSafeImageUrl('http://169.254.169.254/latest/meta-data/'),
    false,
    'isSafeImageUrl must block AWS/Cloud link-local metadata SSRF IP'
  );
  assert.equal(
    isSafeImageUrl('http://metadata.google.internal/computeMetadata/v1/'),
    false,
    'isSafeImageUrl must block GCP metadata hostname'
  );
  assert.equal(
    isSafeImageUrl('https://user:secretpass@example.com/avatar.png'),
    false,
    'isSafeImageUrl must reject embedded URL credentials'
  );
});
