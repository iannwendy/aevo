# AEVO E-Commerce — Horizontal Scaling Architecture (Task 5.5)

## 1. Overview

AEVO is engineered as a **100% stateless API tier** (`apps/api`) backed by **Redis 7**, **PostgreSQL 16**, and **Elasticsearch**, enabling zero-downtime horizontal scaling across multiple API replicas behind any L7 load balancer (Nginx `least_conn`, AWS ALB, Cloudflare, or Kubernetes Ingress).

```text
                     ┌──────────────────────────┐
                     │   Client Browser / Web   │
                     └────────────┬─────────────┘
                                  │
                                  ▼
                     ┌──────────────────────────┐
                     │   Nginx Load Balancer    │
                     │     (least_conn :3001)   │
                     └─────┬──────────────┬─────┘
                           │              │
              ┌────────────▼───┐      ┌───▼────────────┐
              │ API Instance 1 │      │ API Instance 2 │
              │ (Stateless)    │      │ (Stateless)    │
              └───────┬────────┘      └────────┬───────┘
                      │                        │
          ┌───────────┴───────────┬────────────┴───────────┐
          ▼                       ▼                        ▼
┌───────────────────┐   ┌───────────────────┐    ┌───────────────────┐
│   Redis 7 Store   │   │   Redis Pub/Sub   │    │   PostgreSQL 16   │
│ Cache · Lua Limit │   │ Socket.IO · Bus   │    │  20 Models · 29   │
│ Auth · CircuitBrk │   │   SET NX Dedup    │    │    SQL Indexes    │
└───────────────────┘   └───────────────────┘    └───────────────────┘
```

---

## 2. Key Stateless Design Pillars (`SCALE-01` & `SCALE-02`)

1. **Stateless JWT Authentication & Shared Auth Cache ([`apps/api/src/middleware/auth.js`](../apps/api/src/middleware/auth.js))**
   - Authentication tokens are signed with `HS256` (`JWT_SECRET`) and sent via `httpOnly` cookie (`token`) or `Authorization: Bearer <token>`.
   - Verified active user lookups are cached for 60s in Redis and immediately revoked across all replicas via `invalidateAuthUserCache(userId)` whenever an account is banned or modified (`SEC-OPT-04`).
   - Next.js Edge Middleware ([`apps/web/middleware.js`](../apps/web/middleware.js)) validates `/admin` sessions fail-closed (`403` when `JWT_SECRET` is unset, `SEC-OPT-02`).

2. **Shared Session, Read-Through Cache & Lua Rate Limiting ([`apps/api/src/utils/redis.js`](../apps/api/src/utils/redis.js), [`apps/api/src/middleware/rateLimit.js`](../apps/api/src/middleware/rateLimit.js))**
   - Active session/cart state (`aevo:session:*`) and read-through response caches (`home-feed`, `sitemap`, `categories/:id`, PDP, reviews, search, analytics, AI sentiment) live in Redis with automatic TTL expiration and cross-replica prefix invalidation.
   - Sliding-window **Redis Lua rate limiting** enforces consistent per-route quotas across every replica (`api-1`, `api-2`), with transparent in-memory fallback when Redis is unavailable locally (`SEC-OPT-03`).

3. **Cross-Instance Socket.IO Realtime Broadcasts via Redis Pub/Sub**
   - Review mutations (`POST`, `PUT`, `DELETE /api/reviews`) publish `new-review`, `review-updated`, and `review-deleted` events to Redis channel `aevo:socket:events`.
   - Every API replica subscribes via `initSocketRedisBridge(io)` and rebroadcasts peer events to its local `product-<productId>` Socket.IO room subscribers.

4. **At-Most-Once Microservices EventBus & Shared AI Circuit-Breaker**
   - Domain events on `aevo:events:bus` use atomic **Redis `SET NX` claim locks** (`acquireEventClaim`) so scaled consumer replicas process each `(eventId, consumerService)` pair at most once (`MS-OPT-01`).
   - [`apps/api/src/modules/ai/gemini.client.js`](../apps/api/src/modules/ai/gemini.client.js) shares Gemini rate-limit cooldown state in Redis so replicas do not hammer upstream APIs simultaneously (`AI-OPT-01`).

5. **Compression, Graceful Draining & Instance Telemetry ([`apps/api/src/utils/shutdown.js`](../apps/api/src/utils/shutdown.js), [`apps/api/src/middleware/compression.js`](../apps/api/src/middleware/compression.js))**
   - Zero-dependency `node:zlib` Brotli/Gzip compression runs on the API Gateway and every domain microservice.
   - Idempotent `SIGTERM` / `SIGINT` handlers cleanly drain active HTTP connections, Socket.IO rooms, Prisma pools, and Redis sockets during zero-downtime rolling restarts (`PERF3-01`).
   - Every response emits `X-Instance-Id` identifying the serving replica, and `GET /health` reports live readiness:
     ```json
     {
       "status": "ok",
       "instanceId": "api-replica-1",
       "stateless": true,
       "authMode": "jwt",
       "database": "connected",
       "redis": {
         "connected": true,
         "status": "connected",
         "store": "redis"
       }
     }
     ```

---

## 3. Running Single-Command Docker Compose (`Task 5.3`)

```bash
# Initialize secret-free environment variables
cp .env.example .env

# Start all 8 services (web, api, product-service, order-service, user-service, elasticsearch, db, redis)
docker compose up -d --build
# (shortcut: npm run docker:up)

# Check container health
docker compose ps

# Stop all services
docker compose down
# (shortcut: npm run docker:down)
```

---

## 4. Running Multi-Instance Load-Balanced & Override Topologies (`Task 5.5`)

```bash
# Horizontal Scaling: 2 stateless API replicas (api-1, api-2) behind Nginx least_conn LB
docker compose -f docker-compose.yml -f docker-compose.scale.yml up -d --build
# (shortcut: npm run docker:scale:up)

# Dedicated Microservices Proxy Mode (GATEWAY_PROXY_MODE=true, EMBEDDED_CONSUMERS=false)
docker compose -f docker-compose.yml -f docker-compose.microservices.yml up -d --build
# (shortcut: npm run docker:microservices:up)

# Official Elasticsearch 8.15.0 Single-Node Override
docker compose -f docker-compose.yml -f docker-compose.elasticsearch.yml up -d --build
# (shortcut: npm run docker:elasticsearch:up)
```

---

## 5. Verification & Grading Evidence Checklist

```bash
# 1. Verify load balancing rotates X-Instance-Id across api-1 and api-2
curl -i http://localhost:3001/health
curl -i http://localhost:3001/health

# 2. Verify stateless scaling, deduplication, proxy fallback & graceful shutdown offline
npm run test:security-unit       # SEC-OPT-03 (Redis rate limit), SEC-OPT-04 (Auth cache)
npm run test:microservices-unit  # MS-OPT-01 (SET NX dedup), MS-OPT-02 (Gateway proxy fallback)
npm run test:perf3-unit          # PERF3-01 (Graceful SIGTERM/SIGINT draining)
```
