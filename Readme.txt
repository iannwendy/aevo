================================================================================
AEVO — PREMIUM COMPUTING & PC HARDWARE E-COMMERCE PLATFORM
Course: Web Programming with Node.js (502070) — Final Project
================================================================================

1. QUICK START (SINGLE-COMMAND DOCKER COMPOSE DEPLOYMENT)
--------------------------------------------------------------------------------
To build and launch the complete 8-container AEVO stack (Next.js Storefront &
Admin UI, Express.js API Gateway, 3 Domain Microservices, Elasticsearch Node,
PostgreSQL 16, and Redis 7) with automatic Prisma schema sync and 187-product
hardware catalog seeding, run only:

    docker compose up -d

(No `.env` file is required for local Docker Compose evaluation — safe local
defaults are pre-configured in `docker-compose.yml`. Optionally copy
`.env.example` to `.env` to enable live Google/Facebook OAuth, real SMTP
emails, or Gemini Vision API. Shortcut: `npm run docker:up`.)

Once started, access the application at:
  - Storefront (AEVO Store):       http://localhost:3000
  - Admin Panel (AEVO Control):    http://localhost:3000/admin
  - Backend API Gateway Health:    http://localhost:3001/health
  - Microservices Topology Status: http://localhost:3001/api/microservices/status
  - Elasticsearch Cluster Health:  http://localhost:9200/_cluster/health


2. PRE-SEEDED ACCOUNTS FOR GRADING & EVALUATION
--------------------------------------------------------------------------------
  [Administrator Account — Single Admin Enforced]
  - Email:      admin@aevo.com
  - Password:   admin123
  - Dashboard:  http://localhost:3000/admin

  [Customer Account 1 — Pre-loaded with Loyalty Points & Verified Reviews]
  - Email:      customer@aevo.com
  - Password:   customer123

  [Customer Account 2 — Pre-configured with Default Delivery Address]
  - Email:      customer2@aevo.com
  - Password:   customer123


3. PRE-SEEDED 5-CHARACTER DISCOUNT CODES (MAX 10 USES, NO EXPIRATION)
--------------------------------------------------------------------------------
  - AEV10 : 10% OFF any computer hardware order (Max 10 uses)
  - SAV20 : 20% OFF orders over 5,000,000 VND (Max 10 uses)
  - VIP15 : 15% OFF shipping-inclusive orders (Max 10 uses)
  - NEW50 : 500,000 VND OFF for new customers (Max 10 uses)
  - PRO1M : 1,000,000 VND OFF workstation hardware (Max 10 uses)


4. BONUS FEATURES IMPLEMENTED (+2.0 / 2.0 POINTS)
--------------------------------------------------------------------------------
Full technical documentation and verification commands are located in `Bonus/README.md`:

  [1] CI/CD Pipeline (+0.5 pts):
      - `.github/workflows/ci-cd.yml` (4-stage GitHub Actions pipeline:
        pure JS validation, Prisma & all 4 Docker Compose config checks,
        strict Next.js ESLint gate (0 warnings across 70 files), 14 offline
        unit test suites (50 tests), PostgreSQL/Redis service containers +
        E2E test execution, Docker build verification, and deploy).

  [2] Microservices Architecture & Async Redis Messaging (+0.5 pts):
      - 8 Docker containers (`web`, `api` Gateway :3001, `product-service` :3002,
        `order-service` :3003, `user-service` :3004, `elasticsearch` :9200,
        `redis` :6379, `db` :5434) decoupled via Redis Pub/Sub (`aevo:events:bus`)
        with Redis `SET NX` at-most-once event deduplication, optional true
        API Gateway reverse-proxy (`GATEWAY_PROXY_MODE=true`) with fallback,
        `node:zlib` Brotli/Gzip compression, and graceful SIGTERM draining.

  [3] AI-Powered Commerce Suite — AEVO Intelligence v2 (+0.5 pts):
      - Modular 5-file AI backend (`ai.routes.js`, `gemini.client.js` with
        Redis-shared circuit-breaker, `intent.parser.js`, `advisor.service.js`,
        `visual-search.service.js`):
        * Workflow & budget-aware SKU variant consultation (EN & VI)
        * Side-by-side Markdown Spec Comparison Matrix (`| Spec | A | B |`)
        * Multi-category Workspace Setup Builder with Loyalty Point calculation
        * Live PostgreSQL 5-char Discount Code & Loyalty balance lookup
        * Real-time Order Tracking (`AEVO-XXXXX`), Page Context awareness,
          and 1-click Quick Add to Cart directly inside chat cards
      - Visual Product Search by Image Upload (`POST /api/ai/image-search`)
      - Bilingual Review Sentiment & Aspect Analysis (`POST /api/ai/sentiment`,
        cached `GET /api/ai/sentiment/product/:id`) with LRU fast-path

  [4] Elasticsearch Integration for Product Search (+0.5 pts):
      - O(1) Edge-N-Gram prefix & bigram inverted-index BM25 ranking with field
        boosting, 1D Levenshtein fuzzy typo tolerance (`GET /api/search/elasticsearch`),
        Redis `X-Cache` caching, autocomplete (`GET /api/search/suggest`), live
        ES vs PostgreSQL benchmark (`GET /api/search/benchmark`), and Official
        Elasticsearch 8.15.0 override (`docker-compose.elasticsearch.yml`).


5. DEPLOYMENT MODES & HORIZONTAL SCALING
--------------------------------------------------------------------------------
  [Horizontal Scaling — 2 Stateless API Replicas behind Nginx least_conn LB]
    docker compose -f docker-compose.yml -f docker-compose.scale.yml up -d --build
    (shortcut: `npm run docker:scale:up`)
    curl -i http://localhost:3001/health

  [Dedicated Microservices Proxy Mode — GATEWAY_PROXY_MODE=true & SET NX Dedup]
    docker compose -f docker-compose.yml -f docker-compose.microservices.yml up -d --build
    (shortcut: `npm run docker:microservices:up`)

  [Official Elasticsearch 8.15.0 Single-Node Override]
    docker compose -f docker-compose.yml -f docker-compose.elasticsearch.yml up -d --build
    (shortcut: `npm run docker:elasticsearch:up`)


6. AUTOMATED VERIFICATION & PERFORMANCE HIGHLIGHTS
--------------------------------------------------------------------------------
  - Run all 14 offline unit & optimization suites (50 tests, zero DB required):
      npm run test:unit:all
  - Run strict Next.js ESLint check (0 errors, 0 warnings across 70 files):
      npm run lint:web
  - Run compliance & Phase 6 Bonus E2E suites (requires running stack):
      npm run test:compliance
      npm run test:phase6

  Key Verified Engineering Benchmarks:
  - `/admin` First Load JS:          243 kB -> 127 kB (-116 kB, lazy Recharts + fetch)
  - `/products/[slug]` First Load:   160 kB -> 129 kB (-31 kB, lazy Socket.IO + fetch)
  - All 18 main routes:              -18 to -19 kB (native fetch client replacing axios)
  - Database Schema:                 20 Prisma models, 29 PostgreSQL indexes
  - Security & Quality:              0 ESLint warnings, 0 Gitleaks secrets, fail-closed /admin
================================================================================
