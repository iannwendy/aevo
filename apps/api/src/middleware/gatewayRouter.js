/**
 * API Gateway Reverse-Proxy Middleware with Circuit-Breaker & Safe Local Fallback
 *
 * When `GATEWAY_PROXY_MODE=true` (e.g., docker-compose.microservices.yml), routes
 * domain traffic (`/api/products`, `/api/orders`, `/api/users`, etc.) directly to
 * dedicated microservice containers (:3002, :3003, :3004). If a target microservice
 * is temporarily unreachable or times out, records a short circuit-breaker cooldown
 * and transparently falls back to the gateway's local Express module (`next()`).
 */
const GATEWAY_SERVICE_TARGETS = {
  'product-service': () =>
    [process.env.PRODUCT_SERVICE_URL, 'http://product-service:3002', 'http://localhost:3002'].filter(
      Boolean
    ),
  'order-service': () =>
    [process.env.ORDER_SERVICE_URL, 'http://order-service:3003', 'http://localhost:3003'].filter(
      Boolean
    ),
  'user-service': () =>
    [process.env.USER_SERVICE_URL, 'http://user-service:3004', 'http://localhost:3004'].filter(
      Boolean
    ),
};

const FORWARDED_REQ_HEADERS = [
  'authorization',
  'cookie',
  'content-type',
  'accept',
  'accept-language',
  'user-agent',
  'x-forwarded-for',
  'x-request-id',
];

function isGatewayProxyEnabled() {
  return String(process.env.GATEWAY_PROXY_MODE || '').toLowerCase() === 'true';
}

function createGatewayProxyMiddleware({
  serviceName,
  urls,
  enabled = isGatewayProxyEnabled,
  timeoutMs = 2500,
  cooldownMs = 15000,
}) {
  let cooldownUntil = 0;

  return async function gatewayProxyMiddleware(req, res, next) {
    const active = typeof enabled === 'function' ? enabled() : Boolean(enabled);
    if (!active) {
      return next();
    }

    if (Date.now() < cooldownUntil) {
      res.setHeader('X-Gateway-Fallback', 'local');
      return next();
    }

    const candidateUrls = typeof urls === 'function' ? urls() : Array.isArray(urls) ? urls : [];
    const reqHeaders = {};
    for (const hName of FORWARDED_REQ_HEADERS) {
      if (req.headers[hName] !== undefined) {
        reqHeaders[hName] = req.headers[hName];
      }
    }

    const hasBody =
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      req.body !== undefined &&
      (typeof req.body === 'string' || Object.keys(req.body || {}).length > 0);
    const serializedBody = hasBody
      ? typeof req.body === 'string'
        ? req.body
        : JSON.stringify(req.body)
      : undefined;
    if (serializedBody && !reqHeaders['content-type']) {
      reqHeaders['content-type'] = 'application/json';
    }

    for (const baseUrl of candidateUrls) {
      let timer = null;
      try {
        const parsedBase = new URL(baseUrl);
        const parsedTarget = new URL(req.originalUrl, parsedBase);
        if (parsedTarget.origin !== parsedBase.origin) {
          continue;
        }

        const controller = new AbortController();
        timer = setTimeout(() => controller.abort(), timeoutMs);
        const upstream = await fetch(parsedTarget.toString(), {
          method: req.method,
          headers: reqHeaders,
          body: serializedBody,
          redirect: 'manual',
          signal: controller.signal,
        });
        clearTimeout(timer);
        timer = null;

        // Treat upstream 502/503/504 as transient gateway outages -> try fallback
        if (upstream.status === 502 || upstream.status === 503 || upstream.status === 504) {
          continue;
        }

        const contentType = upstream.headers.get('content-type');
        if (contentType) res.setHeader('Content-Type', contentType);
        const cacheHdr = upstream.headers.get('x-cache');
        if (cacheHdr) res.setHeader('X-Cache', cacheHdr);
        const upstreamInstance = upstream.headers.get('x-instance-id');
        if (upstreamInstance) res.setHeader('X-Upstream-Instance', upstreamInstance);

        if (typeof upstream.headers.getSetCookie === 'function') {
          const cookies = upstream.headers.getSetCookie();
          if (cookies && cookies.length > 0) {
            res.setHeader('Set-Cookie', cookies);
          }
        } else {
          const singleCookie = upstream.headers.get('set-cookie');
          if (singleCookie) res.setHeader('Set-Cookie', singleCookie);
        }

        res.setHeader('X-Gateway-Routed-To', serviceName);
        res.setHeader('X-Gateway-Mode', 'proxy');
        res.setHeader('X-Upstream-Url', baseUrl);

        const bodyBuf = Buffer.from(await upstream.arrayBuffer());
        return res.status(upstream.status).send(bodyBuf);
      } catch {
        if (timer) clearTimeout(timer);
      }
    }

    cooldownUntil = Date.now() + cooldownMs;
    res.setHeader('X-Gateway-Fallback', 'local');
    return next();
  };
}

module.exports = {
  GATEWAY_SERVICE_TARGETS,
  isGatewayProxyEnabled,
  createGatewayProxyMiddleware,
};
