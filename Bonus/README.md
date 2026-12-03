# AEVO E-Commerce — Bonus Features Documentation & Evidence (`+2.0 / 2.0 Points`)

This directory documents the **4 Bonus Features** (Section II.10 of `docs/requirement.md`) implemented in the AEVO Premium Computing E-Commerce platform, along with architecture details, API endpoints, engineering optimizations, and automated verification commands.

---

## Summary of Implemented Bonus Features

| # | Bonus Feature (`requirement.md` Section II.10) | Points | Implementation & Key Files | Verification Suite |
| :-: | :--- | :-: | :--- | :--- |
| **1** | **CI/CD Pipeline (GitHub Actions)** | `+0.5` | [`.github/workflows/ci-cd.yml`](../.github/workflows/ci-cd.yml) — 4-stage pipeline: pure JS & Prisma checks, all **4 Docker Compose configs**, strict **Next.js ESLint (`0` warnings)**, **14 offline unit suites (`50` tests)**, PostgreSQL/Redis E2E suites (`15m` timeout), Docker build verification, and automated rollout on merge to `main`. | `CICD-01` .. `CICD-04` + `test:unit:all` |
| **2** | **Microservices Architecture & Async Redis Messaging** | `+0.5` | [`docker-compose.yml`](../docker-compose.yml), [`docker-compose.microservices.yml`](../docker-compose.microservices.yml), [`service-runner.js`](../apps/api/src/microservices/service-runner.js), [`gatewayRouter.js`](../apps/api/src/middleware/gatewayRouter.js), [`eventBus.js`](../apps/api/src/utils/eventBus.js), [`shutdown.js`](../apps/api/src/utils/shutdown.js) — 8 containers decoupled via Redis Pub/Sub (`aevo:events:bus`) with `SET NX` deduplication, reverse-proxy fallback, `node:zlib` compression & graceful `SIGTERM` draining. | `MS-01` .. `MS-05` + `MS-OPT-01..03` |
| **3** | **AI-Related Features (Chatbot, Image Search, Sentiment Analysis)** | `+0.5` | Modular 5-file backend ([`ai.routes.js`](../apps/api/src/modules/ai/ai.routes.js), [`gemini.client.js`](../apps/api/src/modules/ai/gemini.client.js), [`intent.parser.js`](../apps/api/src/modules/ai/intent.parser.js), [`advisor.service.js`](../apps/api/src/modules/ai/advisor.service.js), [`visual-search.service.js`](../apps/api/src/modules/ai/visual-search.service.js)), [`sentiment.js`](../apps/api/src/utils/sentiment.js), [`AiAssistantWidget.js`](../apps/web/components/ai/AiAssistantWidget.js), [`AiMarkdownRenderer.js`](../apps/web/components/ai/AiMarkdownRenderer.js), lazy [`VisualSearchModal.js`](../apps/web/components/product/VisualSearchModal.js). | `AI-01` .. `AI-06` + `AI-OPT-01..04` |
| **4** | **Elasticsearch Integration for Product Search** | `+0.5` | [`elasticsearch.js`](../apps/api/src/utils/elasticsearch.js), [`search.routes.js`](../apps/api/src/modules/search/search.routes.js), [`docker-compose.elasticsearch.yml`](../docker-compose.elasticsearch.yml) — O(1) Edge-N-Gram prefix + bigram inverted-index BM25 ranking, 1D Levenshtein fuzzy tolerance, Redis `X-Cache`, Official ES 8.15.0 dual-protocol, autocomplete & live PostgreSQL benchmark. | `ES-01` .. `ES-05` + `ES-OPT-01..03` |

---

## 1. CI/CD Pipeline during Development (`+0.5 pts`)

### Architecture & Workflow Stages (`.github/workflows/ci-cd.yml`)
1. **Stage 1 (`lint-and-validate`)**:
   - Checks out code, configures Node.js 20 with npm cache, installs workspace packages.
   - Enforces the strict JavaScript-only rule (verifies `0` `.ts`/`.tsx` files in `apps/`).
   - Validates Prisma schema (`npx prisma validate`) and **all 4 Docker Compose configurations** (`docker-compose.yml`, `docker-compose.scale.yml`, `docker-compose.microservices.yml`, `docker-compose.elasticsearch.yml`).
   - Enforces strict **Next.js ESLint (`npm run lint --workspace=apps/web`)** with `0` errors and `0` warnings across all `70` frontend files.
   - Executes all **14 offline unit & optimization suites (`50` tests)** covering security, auth, SSR/i18n, catalog, reviews/sentiment, checkout/orders, analytics, modular AI, Elasticsearch, microservices, code quality, and performance waves.
2. **Stage 2 (`test-and-verify`, `timeout-minutes: 15`)**:
   - Provisions ephemeral `postgres:16-alpine` and `redis:7-alpine` service containers with healthchecks and generates an ephemeral CI `JWT_SECRET`.
   - Runs `prisma db push` and seeds the 187-product computer hardware catalog.
   - Builds the Next.js production bundle (`npm run build --workspace=apps/web`) and verifies backend syntax.
   - Installs Playwright Chromium, boots all microservices, Elasticsearch node, API Gateway, and Next.js server, and executes the automated E2E suites (`compliance.e2e.js`, `phase1`–`phase4`, `security.e2e.js`, `phase6.e2e.js`).
3. **Stage 3 (`docker-build`)**:
   - Verifies production multi-stage Docker image builds (`Dockerfile.api`, `Dockerfile.web`) using Docker Buildx.
4. **Stage 4 (`deploy`)**:
   - Automatically triggers production deployment rollout when changes are merged into `main` and all upstream verification jobs pass.

---

## 2. Microservices Architecture & Asynchronous Communication (`+0.5 pts`)

### Service Topology
In addition to the **Next.js Frontend (`web`)** and **PostgreSQL Database (`db`)**, the system deploys **6 backend/infrastructure services**:
1. **`api` (`:3001`)** — **API Gateway & Orchestrator**: Entrypoint, JWT authentication, Socket.IO realtime gateway, `/api/gateway/proxy/:service/*` router, and optional transparent reverse-proxy (`GATEWAY_PROXY_MODE=true` via `gatewayRouter.js` with circuit-breaker & local fallback).
2. **`product-service` (`:3002`)** — **Product & Catalog Microservice**: Handles `/api/products`, `/api/categories`, `/api/reviews`, inventory updates, and Elasticsearch synchronization.
3. **`order-service` (`:3003`)** — **Order & Checkout Microservice**: Handles `/api/orders`, `/api/cart`, `/api/discounts`, and asynchronous order confirmation/audit processing.
4. **`user-service` (`:3004`)** — **User & Loyalty Microservice**: Handles `/api/auth`, `/api/users`, `/api/loyalty`, address management, and loyalty point ledger synchronization.
5. **`elasticsearch` (`:9200`)** — **Dedicated Search Engine Node**: Handles inverted-index BM25 product search and bulk indexing (or swappable to Official Elasticsearch 8.15.0).
6. **`redis` (`:6379`)** — **Intermediary Asynchronous Message Broker**: Powers decoupled Redis Pub/Sub channels (`aevo:events:bus` and `aevo:events:acks`), persistent event ledger (`aevo:events:history`), and **`SET NX` at-most-once event deduplication (`acquireEventClaim`)**.

### Asynchronous Event Flow & Production Resilience
- When an order is placed (`POST /api/orders`), the API publishes `ORDER_CREATED` and `LOYALTY_UPDATED` events onto Redis channel `aevo:events:bus`.
- `product-service` asynchronously consumes `ORDER_CREATED` / `ORDER_CANCELLED` to refresh variant inventory and re-index affected products in Elasticsearch (batched in parallel with `Promise.all`).
- `order-service` asynchronously consumes `ORDER_CREATED` / `ORDER_STATUS_CHANGED` to record audit receipts.
- `user-service` asynchronously consumes `LOYALTY_UPDATED` and `REVIEW_SUBMITTED` to synchronize customer loyalty balances and index review sentiment.
- **Dedicated Microservices Mode (`docker-compose.microservices.yml`)**: Sets `GATEWAY_PROXY_MODE=true` and `EMBEDDED_CONSUMERS=false` so the gateway acts purely as publisher + reverse proxy while domain consumers process each event at-most-once via Redis `SET NX`.
- **Compression & Graceful Shutdown**: Every service mounts zero-dependency `node:zlib` (`compression.js`) for Brotli/Gzip responses and registers idempotent `SIGTERM`/`SIGINT` connection draining via `utils/shutdown.js`.

### Verification Endpoints
- `GET /api/microservices/status` — Live status of all microservices, routes, subscribed channels, and Redis broker.
- `POST /api/microservices/events/publish` — Publish a domain event over Redis and receive the asynchronous consumer `ACK` receipt.
- `GET /api/microservices/events/history` — Inspect processed asynchronous event receipts and latency metrics.

---

## 3. AI-Related Features (`+0.5 pts`)

### 3.1. AEVO Intelligence v2 — Multi-Turn Agentic AI Concierge & Hardware Advisor
- **Backend**: Slim `POST /api/ai/chat` controller ([`ai.routes.js`](../apps/api/src/modules/ai/ai.routes.js)) orchestrating modular services:
  - [`gemini.client.js`](../apps/api/src/modules/ai/gemini.client.js): Google Gemini API client with a **Redis-shared circuit-breaker** so cooldown state syncs across all API replicas.
  - [`intent.parser.js`](../apps/api/src/modules/ai/intent.parser.js): Bilingual EN/VI intent, budget, workflow, and product-entity parser.
  - [`advisor.service.js`](../apps/api/src/modules/ai/advisor.service.js): Deterministic multi-turn RAG hardware advisor backed by Elasticsearch BM25 and PostgreSQL.
- **Frontend**: Floating [`AiAssistantWidget`](../apps/web/components/ai/AiAssistantWidget.js) (`[data-testid="ai-chatbot-trigger"]`) with extracted [`AiMarkdownRenderer`](../apps/web/components/ai/AiMarkdownRenderer.js), Expand/Compact studio view, `sessionStorage` multi-turn persistence, and 1-click **Quick Add to Cart** (`+ Giỏ` / `+ Add`).
- **Key Highlights**:
  1. **Multi-Turn Memory & Product Page Context**: Tracks conversation history for follow-up queries (*"So sánh 2 mẫu đầu tiên"*, *"Còn mẫu nào rẻ hơn không?"*) and automatically detects the active `/products/[slug]` page to offer instant product analysis.
  2. **Variant-Level SKU & Budget Matching**: Parses flexible Vietnamese & English budget expressions (*"dưới 45 triệu"*, *"từ 25 đến 40 triệu"*, *"tầm 30 triệu"*), selects the optimal in-stock `ProductVariant` within budget, and highlights discount percentages and technical specs.
  3. **Side-by-Side Spec Comparison Matrix**: Renders structured Markdown comparison tables (`| Spec | Model A | Model B |`) comparing brands, starting prices, featured configurations, star ratings, and specialist recommendations.
  4. **Workspace Setup / Bundle Builder**: Intelligently allocates total budgets across complementary categories (*Laptops + Monitors + Peripherals*), calculating bundle totals and **10% Loyalty Points** earned.
  5. **Live Promo Codes, Loyalty Balance & Order Tracking**: Queries PostgreSQL live to display active 5-character discount codes (`remaining / maxUses`), authenticated user Loyalty Points, and real-time order tracking by order number (`AEVO-...`).

### 3.2. Product Search by Image Upload
- **Backend**: `POST /api/ai/image-search` ([`visual-search.service.js`](../apps/api/src/modules/ai/visual-search.service.js))
- **Frontend**: Visual Search button (`[data-testid="image-search-trigger"]`) & dynamically lazy-loaded Upload Modal ([`VisualSearchModal.js`](../apps/web/components/product/VisualSearchModal.js), `[data-testid="image-search-modal"]`) in `/products`.
- **Capabilities**: Parses uploaded PNG/JPEG/WebP images (dimensions, aspect ratio, studio luminance signature, and visual metadata), detects the matching computer hardware category & brand cues, and returns ranked visual matches with similarity confidence scores.

### 3.3. Review Sentiment Analysis
- **Backend**: `POST /api/ai/sentiment`, Redis-cached `GET /api/ai/sentiment/product/:productId`, and automatic enrichment on `GET /api/reviews/product/:productId` & `POST /api/reviews` + real-time Socket.IO `review-updated`/`review-deleted` broadcasts.
- **Frontend**: AI Sentiment Summary card (`[data-testid="ai-sentiment-summary"]`) and per-review Sentiment Badges (`[data-testid="review-sentiment-badge"]`) on `/products/[slug]`.
- **Capabilities**: Pre-indexed word-boundary bilingual (EN/VI) lexicon analyzer ([`sentiment.js`](../apps/api/src/utils/sentiment.js)) with LRU fast-path before Unicode regex normalization, negation handling (e.g., *"rất mát, không nóng"*, *"not bad"*), false-positive substring prevention, and aspect extraction (`performance`, `thermals`, `display`, `build_quality`, `value`, `battery`).

---

## 4. Elasticsearch Integration for Product Search (`+0.5 pts`)

### Capabilities & Endpoints
- `GET /api/search/elasticsearch?q=...&fuzzy=true` — Executes **O(1) Edge-N-Gram prefix + bigram inverted-index** BM25 multi-field search (`name^4`, `brand^3.5`, `tags^2.5`, `category^2`, `description^1`) with **1D Levenshtein fuzzy typo tolerance** (e.g., `"macbok"` automatically matches `"MacBook"`), Redis read-through caching (`X-Cache`), boolean filters, and facet aggregations (`brands`, `categories`, `priceStats`).
- `GET /api/search/suggest?q=...` — Sub-millisecond prefix & edge-ngram autocomplete suggestions with Redis caching.
- `POST /api/search/reindex` — Bulk-synchronizes all 187 active PostgreSQL products into the `aevo_products` index and evicts stale search caches.
- `GET /api/search/benchmark` — Runs a multi-iteration performance benchmark comparing **Elasticsearch Inverted Index Search** vs **PostgreSQL `ILIKE` Sequential Scan**, returning average, min, max, P95 latencies and speedup factor.
- **Official Elasticsearch 8.15.0 Dual-Protocol Support**: Launch with `docker compose -f docker-compose.yml -f docker-compose.elasticsearch.yml up -d --build` (or `npm run docker:elasticsearch:up`) to run against an official `elasticsearch:8.15.0` node using native Query DSL & NDJSON `_bulk`.

---

## Running Automated Verification Suites

```bash
# Run all 14 offline unit & optimization suites (50 tests, zero DB required)
npm run test:unit:all

# Run strict Next.js ESLint check (0 errors, 0 warnings across 70 files)
npm run lint:web

# Ensure Docker Compose stack is up for live E2E verification
docker compose up -d

# Run the 20-test Phase 6 Bonus E2E Suite (CICD, Microservices, AI, Elasticsearch + Playwright UI)
npm run test:phase6
```
