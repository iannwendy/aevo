<div align="center">

# `aevo.` — Premium Computing, Refined.

**Full-Stack Computing & PC Hardware E-Commerce Platform · Microservices · AI Commerce · Elasticsearch**

[![CI/CD Pipeline](https://github.com/iannwendy/aevo/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/iannwendy/aevo/actions/workflows/ci-cd.yml)
[![Next.js 14](https://img.shields.io/badge/Next.js-14.2_(App_Router)-000000?style=flat-square&logo=next.js&logoColor=white)](https://nextjs.org/)
[![Express.js](https://img.shields.io/badge/Express.js-4.19_(Pure_JS)-171717?style=flat-square&logo=express&logoColor=white)](https://expressjs.com/)
[![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16_(Prisma_ORM)-336791?style=flat-square&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Redis 7](https://img.shields.io/badge/Redis-7_(Cache_%26_Pub%2FSub)-DC382D?style=flat-square&logo=redis&logoColor=white)](https://redis.io/)
[![Elasticsearch](https://img.shields.io/badge/Elasticsearch-BM25_%2B_ES_8.15-005571?style=flat-square&logo=elasticsearch&logoColor=white)](https://www.elastic.co/)
[![Docker](https://img.shields.io/badge/Docker-8_Containers-2496ED?style=flat-square&logo=docker&logoColor=white)](./docker-compose.yml)

<p align="center">
  <em>"Exceptional hardware. Effortless experience."</em><br/>
  100% pure JavaScript (ES2023) · Stateless horizontal scaling · Real-time Socket.IO · Bilingual (EN / VI) · Adaptive Light &amp; OLED Dark editorial design.
</p>

[**Demo Gallery**](#3-visual-demo--ui-walkthrough) · [**Architecture**](#2-system-architecture) · [**Benchmarks**](#6-performance--engineering-optimizations) · [**Quick Start**](#9-quick-start--deployment) · [**Bonus (+2.0/2.0)**](#5-bonus-features-implemented-20--20-points) · [**Docs**](#14-documentation-index)

</div>

---

![AEVO Storefront Hero — Light Mode](./docs/screenshots/01-home-light.png)

<div align="center">

| **187** | **8** | **20 / 29** | **50 / 50** | **0** | **`-116 kB`** |
| :---: | :---: | :---: | :---: | :---: | :---: |
| Curated Hardware Products | Dockerized Services | Prisma Models / SQL Indexes | Offline Unit Tests (`14` Suites) | ESLint Warnings (`70` Web Files) | `/admin` First Load JS Saved |

</div>

---

## Table of Contents

1. [Overview & Brand Philosophy](#1-overview--brand-philosophy)
2. [System Architecture](#2-system-architecture)
3. [Visual Demo & UI Walkthrough](#3-visual-demo--ui-walkthrough)
4. [Complete Feature Matrix](#4-complete-feature-matrix)
5. [Bonus Features Implemented (`+2.0 / 2.0 Points`)](#5-bonus-features-implemented-20--20-points)
6. [Performance & Engineering Optimizations](#6-performance--engineering-optimizations)
7. [Tech Stack](#7-tech-stack)
8. [Monorepo Structure](#8-monorepo-structure)
9. [Quick Start & Deployment](#9-quick-start--deployment)
10. [Default Credentials & Discount Codes](#10-default-credentials--discount-codes)
11. [Docker Services & Port Matrix](#11-docker-services--port-matrix)
12. [API Reference Overview](#12-api-reference-overview)
13. [Automated Verification & Testing](#13-automated-verification--testing)
14. [Documentation Index](#14-documentation-index)
15. [Contributing & Branch Workflow](#15-contributing--branch-workflow)
16. [Troubleshooting & FAQ](#16-troubleshooting--faq)

---

## 1. Overview & Brand Philosophy

**AEVO** (`aevo.`) is a production-grade e-commerce ecosystem built exclusively for **computers, workstations, studio displays, and PC hardware components**. Moving away from cluttered neon storefronts, AEVO applies a **Premium Minimal Editorial Design System** inspired by industrial hardware studios:

- **Curated Computing Catalog**: **187 computer & PC hardware products** across **6 specialized categories** (*Laptops, Components, Monitors, Storage, Peripherals, Accessories*). Every product ships with **≥ 2 independent SKU variants**, **≥ 3 studio gallery images**, and **≥ 5 lines of technical specifications**.
- **Dual-Interface Experience**:
  - **`AEVO Store` (`/`)**: High-contrast editorial storefront with instant fuzzy search, multi-facet filtering, real-time WebSocket reviews, 5-step guest/member checkout, bilingual (`ENG` / `VIE`) localization, and zero-FOUC **Light / Dark Mode**.
  - **`AEVO Control` (`/admin`)**: Single-administrator executive suite delivering live KPI telemetry, SQL-aggregated comparative timeframe analytics (`Year`, `Quarter`, `Month`, `Week`, `Custom Range`), inventory variant control, order lifecycle management, and discount governance.
- **Production Engineering**: **100% stateless API tier** across **8 Docker containers**, **Redis Pub/Sub asynchronous microservices bus** with `SET NX` deduplication, **Socket.IO cross-instance rooms**, **O(1) prefix/bigram BM25 Elasticsearch** (plus Official ES 8.15.0 override), **zero-dependency Brotli/Gzip compression**, **graceful `SIGTERM` draining**, and **AEVO Intelligence v2** agentic AI shopping.

---

## 2. System Architecture

```mermaid
flowchart LR
    Client["Browser · Storefront & Admin UI"] --> Web["web (:3000) · Next.js 14 App Router"]
    Client -.->|"WebSocket (Socket.IO)"| Gateway
    Web --> LB["Nginx LB (scale.yml) · least_conn"]
    LB --> Gateway["api (:3001) · Stateless Express Gateway"]

    Gateway -->|"Proxy / Local"| ProdSvc["product-service (:3002) · Catalog & ES Sync"]
    Gateway -->|"Proxy / Local"| OrdSvc["order-service (:3003) · Cart & Orders"]
    Gateway -->|"Proxy / Local"| UserSvc["user-service (:3004) · Auth & Loyalty"]

    Gateway <-->|"Pub/Sub · SET NX · Cache"| Redis[("redis (:6379) · Redis 7")]
    ProdSvc <--> Redis
    OrdSvc <--> Redis
    UserSvc <--> Redis

    Gateway --> PG[("db (:5434) · PostgreSQL 16 (20 Models, 29 Indexes)")]
    ProdSvc --> PG
    OrdSvc --> PG
    UserSvc --> PG

    Gateway <--> ES[("elasticsearch (:9200) · BM25 + Fuzzy / ES 8.15")]
    ProdSvc --> ES
    Gateway -.->|"Redis Circuit-Breaker"| Gemini["Google Gemini AI · Built-in RAG Fallback"]
```

**Supported Deployment Topologies** (validated in CI):
- **Standard Stack (`docker-compose.yml`)**: Full 8-container local/production deployment with embedded + standalone services.
- **Horizontal Scaling (`docker-compose.scale.yml`)**: Multiple stateless API replicas (`api-1`, `api-2`) behind an Nginx `least_conn` load balancer with shared Redis state & Socket.IO bridge.
- **Dedicated Microservices Proxy (`docker-compose.microservices.yml`)**: Enables `GATEWAY_PROXY_MODE=true` (with circuit-breaker & local fallback) and `EMBEDDED_CONSUMERS=false` with Redis `SET NX` at-most-once event processing.
- **Official Elasticsearch 8 (`docker-compose.elasticsearch.yml`)**: Swaps the search node to official `elasticsearch:8.15.0` using native Query DSL & NDJSON `_bulk`.

---

## 3. Visual Demo & UI Walkthrough

### 3.1. Editorial Storefront — Adaptive Light & Dark Mode
Warm porcelain surfaces (`#F5F5F3`) paired with obsidian ink (`#171717`) in Light Mode transition cleanly into an OLED-friendly Dark Mode with zero layout shift or FOUC.

| **AEVO Light Mode (`Porcelain & Ink`)** | **AEVO Dark Mode (`Obsidian Studio`)** |
| :---: | :---: |
| ![Home Light Mode](./docs/screenshots/01-home-light.png) | ![Home Dark Mode](./docs/screenshots/02-home-dark.png) |

### 3.2. Hardware Catalog, Multi-Facet Filtering & AI Visual Search
Browse all 187 computing products with combined keyword search, category pills, multi-brand selection, price sliders, SQL-aggregated star rating filters, 6 sort modes, Grid/List switching, and lazy-loaded **AI Visual Hardware Search**.

| **Multi-Criteria Catalog & Ecosystem Filters** | **AI Visual Search by Image Upload** |
| :---: | :---: |
| ![Product Catalog](./docs/screenshots/04-catalog.png) | ![Visual Hardware Search](./docs/screenshots/05-visual-search.png) |

### 3.3. AEVO Intelligence v2 — Multi-Turn Agentic AI Concierge
The floating **AEVO Intelligence v2** assistant (`AiAssistantWidget` + `POST /api/ai/chat`) delivers an executive bilingual (EN/VI) hardware shopping specialist backed by a modular 5-file AI backend and a Redis-shared Gemini circuit-breaker:

- **Multi-Turn Memory & Page Context**: Persists history in `sessionStorage` and detects `/products/[slug]` pages for 1-click spec & variant deep-dives.
- **6 Agentic Capabilities**:
  1. **Hardware & SKU Variant Consultation**: Parses flexible budgets (*"dưới 45 triệu"*, *"từ 25 đến 40 triệu"*) and workflows (*Coding/AI, 3D/8K, 240Hz Gaming, Executive Mobility*) to recommend exact in-stock `ProductVariant` SKUs.
  2. **Head-to-Head Spec Comparison Matrix**: Renders side-by-side Markdown comparison tables (`| Spec | Model A | Model B |`) with pricing, variants, ratings, and buying verdicts.
  3. **Workspace Setup Builder**: Allocates target budgets across *Laptops + Monitors + Peripherals* with bundle totals and **10% Loyalty Points** calculation.
  4. **Live Promo Codes & Loyalty Lookup**: Queries PostgreSQL in real time for active 5-character promo codes (`remaining / maxUses`) and member point balances.
  5. **Real-Time Order Tracking**: Tracks fulfillment status and order history directly in chat via order code (e.g., `AEVO-10001`).
  6. **Policy Concierge**: Covers 24-month official warranty, insured shipping (free over 20M ₫; `30,000 ₫` standard / `50,000 ₫` express under 20M ₫), and payments (COD, VietQR, Visa/Mastercard/JCB, MoMo).
- **Rich Interactive UI**: Modular `AiMarkdownRenderer`, Expand/Compact studio mode, 1-click Copy, and inline **Quick Add to Cart (`+ Giỏ` / `+ Add`)**.

| **Bilingual AI Hardware Advisor Chatbot** | **Product Detail & Multi-Variant Configurator** |
| :---: | :---: |
| ![AI Chatbot Advisor](./docs/screenshots/03-ai-chatbot.png) | ![Product Detail Page](./docs/screenshots/06-product-detail.png) |

### 3.4. Real-Time WebSocket Reviews, AI Sentiment Analysis & Cart
Reviews stream live across connected browsers via lazy-loaded **Socket.IO** (create, edit, and delete events), enriched with cached **AI Review Sentiment Analysis** (polarity breakdown & hardware aspect extraction). Cart totals recalculate tax, shipping, loyalty points, and discounts in real time.

| **Live WebSocket Reviews & AI Sentiment Summary** | **Real-Time Cart & Order Summary** |
| :---: | :---: |
| ![Product Reviews & AI Sentiment](./docs/screenshots/07-product-reviews-ai.png) | ![Shopping Cart](./docs/screenshots/10-shopping-cart.png) |

### 3.5. `AEVO Control` — Executive Admin Dashboard & Inventory Governance
The single-administrator suite (`admin@aevo.com`) combines a **Simple KPI Dashboard** and an **Advanced Comparative Timeframe Analytics Suite** (SQL `$queryRaw` aggregations in VND with 20% gross margin modeling) alongside full CRUD for products, variants, categories, orders, users, and discount codes.

| **Admin Simple Dashboard & KPI Telemetry** | **Advanced Analytics & Timeframe Breakdown (VND)** |
| :---: | :---: |
| ![Admin Dashboard](./docs/screenshots/08-admin-dashboard.png) | ![Admin Advanced Analytics](./docs/screenshots/11-admin-analytics.png) |

<div align="center">

#### **Admin Multi-Variant Product & Inventory Management**
![Admin Products Management](./docs/screenshots/09-admin-products.png)

</div>

---

## 4. Complete Feature Matrix

| Module | Key Capabilities |
| :--- | :--- |
| **Storefront Home (`/`)** | Curated **New Arrivals**, **Best Sellers**, and **6 Hardware Categories** backed by a single Redis-cached `/api/products/home-feed` aggregation with inline pagination. |
| **Catalog (`/products`)** | Multi-criteria filtering (**Keyword, Category, Multi-Brand, Price Range, SQL `groupBy` Rating, Tags**), **6 Sort Modes**, always-visible pagination, and lazy-loaded **AI Visual Search**. |
| **Product Detail (`/products/[slug]`)** | ≥ 3 gallery images, ≥ 5-line specs, ≥ 2 independent SKU variants with live stock, hybrid guest/member reviews streaming live over lazy-loaded **Socket.IO**, and cached **AI Sentiment Summary**. |
| **Cart & 5-Step Checkout (`/cart`, `/checkout`)** | Live subtotal/tax/shipping calculation, atomic guest auto-registration (`AevoXXXXXX` temp password + reset link), 5-character discount codes (max 10 uses, rate-limited), and **10% Loyalty Points** earn/redeem (`1 pt = 1,000 VND`). |
| **Customer Account (`/account/*`)** | Lightweight signup (Full Name, Email, Address), **Google & Facebook OAuth 2.0**, multi-address book (lazy-loaded 814 KB VN wards), password reset/change, bounded loyalty history, and order timeline. |
| **Admin Control (`/admin`)** | Single-admin RBAC (`admin@aevo.com`) with fail-closed Next.js middleware, Simple + Advanced SQL Analytics (lazy Recharts), full Product/Variant/Category/Order/User/Discount CRUD, automatic stock/ES sync, and cancellation rollbacks. |

---

## 5. Bonus Features Implemented (`+2.0 / 2.0 Points`)

> [!NOTE]
> Full technical proofs, event flows, and verification scripts are documented in [`Bonus/README.md`](./Bonus/README.md).

| # | Bonus Feature | Score | Key Implementation Details |
| :-: | :--- | :-: | :--- |
| **1** | **CI/CD Pipeline (GitHub Actions)** | **`+0.5`** | 4-stage pipeline ([`.github/workflows/ci-cd.yml`](./.github/workflows/ci-cd.yml)):<br/>• **Stage 1 (`lint-and-validate`)**: Pure JS check (`0` `.ts/.tsx`), Prisma schema & **all 4 Docker Compose configs**, strict **Next.js ESLint (`0` warnings)**, and **14 offline unit suites (`50` tests)**.<br/>• **Stage 2 (`test-and-verify`, `15m` timeout)**: Live `postgres:16` + `redis:7`, catalog seed, Next.js build, Playwright Chromium, and automated E2E (`compliance`, Phases 1–4, `security`, `phase6`).<br/>• **Stage 3 (`docker-build`)**: Production multi-stage Docker builds (`Dockerfile.api`, `Dockerfile.web`).<br/>• **Stage 4 (`deploy`)**: Automated production rollout upon merge to `main`. |
| **2** | **Microservices & Async Redis Messaging** | **`+0.5`** | **8 containers** (`web`, `api` `:3001`, `product-service` `:3002`, `order-service` `:3003`, `user-service` `:3004`, `elasticsearch` `:9200`, `redis` `:6379`, `db` `:5434`). Supports transparent reverse-proxy mode (`GATEWAY_PROXY_MODE=true`) with circuit-breaker & fallback, `EMBEDDED_CONSUMERS=false`, Redis Pub/Sub (`aevo:events:bus`) with **`SET NX` at-most-once deduplication**, `node:zlib` compression, and graceful `SIGTERM` draining. |
| **3** | **AI-Powered Commerce Suite (`AEVO Intelligence v2`)** | **`+0.5`** | Modular 5-file backend (`ai.routes.js`, `gemini.client.js` with Redis-shared circuit-breaker, `intent.parser.js`, `advisor.service.js`, `visual-search.service.js`): multi-turn bilingual chatbot with Spec Comparison Tables, Setup Builder, live Discount/Loyalty/Order lookup, Quick Add to Cart, Visual Image Search (`POST /api/ai/image-search`), and pre-indexed LRU-cached Review Sentiment (`POST /api/ai/sentiment`). |
| **4** | **Elasticsearch Search Engine** | **`+0.5`** | Dedicated search node (`:9200`) with **O(1) Edge-N-Gram prefix & bigram** BM25 multi-field ranking (`name^4`, `brand^3.5`, `tags^2.5`, `category^2`, `description^1`), **1D Levenshtein fuzzy tolerance** (`"macbok"` → `"MacBook"`), Redis `X-Cache` caching, **Official Elasticsearch 8.15.0** override (`docker-compose.elasticsearch.yml` with Query DSL + NDJSON `_bulk`), autocomplete, and live ES vs. PostgreSQL benchmark. |

---

## 6. Performance & Engineering Optimizations

### 6.1. Measured Frontend Bundle & Quality Benchmarks

| Metric / Route | Before | After | Measured Gain |
| :--- | :---: | :---: | :--- |
| **`/admin` First Load JS** | `243 kB` | **`127 kB`** | **`-116 kB` (`-47.7%`)** — lazy Recharts + native `fetch` |
| **`/products/[slug]` First Load JS** | `160 kB` | **`129 kB`** | **`-31 kB` (`-19.4%`)** — lazy Socket.IO + native `fetch` |
| **Checkout & Account Address Selector** | Eager 814 KB JSON | **Dynamic chunk** | **`-73 to -77 kB`** First Load JS (lazy VN wards index) |
| **All 18 Main Storefront & Auth Routes** | Axios bundle | **Native `fetch`** | **`-18 to -19 kB`** per route + GET dedup & 0 GET preflight |
| **Sentiment Analysis (2,000 cached calls)** | `~13–17 ms` | **`< 4 ms`** | **~10× faster** LRU lookup before Unicode regex |
| **Code Quality & Security Gates** | Unlinted | **Automated CI** | **`0`** ESLint warnings (`70` files) · **`50/50`** unit tests · **`0`** Gitleaks |

### 6.2. Full-Stack Optimization Pillars

- **Frontend & SSR**: Zero-dependency native `fetch` client (`apps/web/lib/api.js`) with in-flight GET deduplication; shared `ssr-fetch.js` (`4s` `AbortController` timeout across all SSR routes); split EN/VI i18n bundles; expanded Radix UI `optimizePackageImports`; concurrent `fetchProfile()` deduplication.
- **Database & SQL**: SQL `groupBy`, `aggregate` (`_min`), and `$queryRaw` analytics replacing JS full-table scans; **29 PostgreSQL indexes** (including 6 composite indexes on orders, reviews, variants, loyalty, and cart items); batched atomic `$transaction` stock deduction; slim `ORDER_DETAIL_INCLUDE` (omits bulky `product.description`); bounded `take` limits on orders & loyalty history.
- **Caching & Transport**: Redis read-through caching (`X-Cache` HIT/MISS + instant mutation eviction) across `home-feed`, `sitemap`, `categories/:id`, PDP, reviews, search, analytics (20s), and AI sentiment; zero-dependency `node:zlib` Brotli/Gzip compression on API Gateway & all microservices.
- **Security & Reliability**: Secret-free `.env.example`, fail-closed `/admin` middleware, Redis Lua sliding-window rate limiting (including public `/api/discounts/validate/:code`), Redis-shared Gemini circuit-breaker, `SET NX` EventBus deduplication, and idempotent `SIGTERM`/`SIGINT` connection draining (`utils/shutdown.js`).

### 6.3. Security & Compliance Highlights

Verified against **OWASP Top 10 (2021)** via `30` E2E security checks ([`security.e2e.js`](./apps/api/test/security.e2e.js), `SEC-01` .. `SEC-30`) and offline unit assertions ([`docs/SECURITY_REPORT.md`](./docs/SECURITY_REPORT.md) · [`docs/E2E_REQUIREMENT_AUDIT.md`](./docs/E2E_REQUIREMENT_AUDIT.md)):

- **Access Control & Identity**: Single-admin enforcement (`admin@aevo.com`), fail-closed Edge `/admin` JWT validation (`403` when `JWT_SECRET` is unset), BOLA/IDOR ownership guards on orders/cart/addresses/variants, and instant `invalidateAuthUserCache` revocation on account ban.
- **Injection, SSRF & XSS Defense**: Unicode-escaped SSR JSON-LD (`\u003c`, `\u003e`, `\u0026`), recursive prototype-pollution & null-byte sanitizer (`Date`-safe), strict image URL SSRF/credential filter, and HMAC-SHA256 `X-Internal-Sync-Token` protection on Elasticsearch write routes.
- **Transactional Integrity & Abuse Control**: Atomic `prisma.$transaction` stock deduction, single-use password reset token consumption (TOCTOU-proof), discount percentage `<= 100%` guard, Redis Lua rate limiting, and **0 leaked secrets** verified by Gitleaks.

---

## 7. Tech Stack

| Layer | Technologies Used |
| :--- | :--- |
| **Frontend (`apps/web`)** | Next.js 14.2 (App Router, Pure JS), React 18.3, Tailwind CSS 3.4, Radix UI / shadcn/ui, Lucide Icons, **Native `fetch` API Client** (GET deduplication), lazy-loaded Recharts & Socket.IO Client, ESLint (`next/core-web-vitals`) |
| **Backend & Services (`apps/api`)** | Node.js 20, Express.js 4.19 (Pure JS), Socket.IO 4.7, Prisma ORM 5.13 (`20` models, `29` indexes), Passport.js (Google & Facebook OAuth 2.0), JWT, `bcryptjs`, `express-validator`, `helmet`, `nodemailer`, `node:zlib` (Brotli/Gzip), graceful `SIGTERM` draining |
| **Database & Caching** | PostgreSQL 16 (`postgres:16-alpine`), Redis 7 (`redis:7-alpine` via `ioredis` for Lua rate limiting, read-through caching, auth user cache, Socket.IO bridge & Pub/Sub `SET NX` deduplication) |
| **Search & AI Engine** | Dedicated Elasticsearch Node (`:9200` O(1) prefix/bigram BM25 + 1D Levenshtein + Official ES 8.15.0 dual-protocol), Google Gemini (Redis circuit-breaker) & Modular Bilingual Hardware AI Engine |
| **DevOps, Scaling & QA** | Docker & Docker Compose (4 topologies + Nginx LB), GitHub Actions 4-stage CI/CD, `node:test` (`14` offline suites / `50` tests), Playwright E2E Browser Testing, Gitleaks |

---

## 8. Monorepo Structure

<details open>
<summary><strong>Inspect full repository layout (<code>apps/api</code>, <code>apps/web</code>, <code>docker/</code>, <code>docs/</code>, <code>Bonus/</code>)</strong></summary>

```text
aevo/
├── .github/workflows/ci-cd.yml        # 4-stage GitHub Actions CI/CD pipeline
├── apps/
│   ├── api/                           # Express.js API Gateway & Microservice Runner
│   │   ├── prisma/
│   │   │   ├── schema.prisma          # PostgreSQL relational schema (20 models, 29 indexes)
│   │   │   ├── seed.js                # Idempotent database seeder (187 hardware products)
│   │   │   ├── apple-2026.json        # Curated Apple M3/M4/M5 hardware catalog
│   │   │   └── products-2026.json     # PC components, GPUs, monitors & peripherals
│   │   ├── src/
│   │   │   ├── config/                # Database, Passport OAuth & environment config
│   │   │   ├── microservices/         # Standalone microservice runner (:3002/:3003/:3004/:9200)
│   │   │   ├── middleware/            # JWT auth, RBAC, Redis Lua rate-limit, zlib compression, gatewayRouter
│   │   │   ├── modules/               # Domain modules (auth, products, orders, cart, modular ai/, search, analytics, admin...)
│   │   │   ├── utils/                 # Redis client, EventBus (SET NX), Elasticsearch BM25, Sentiment, Mailer, shutdown.js
│   │   │   └── server.js              # Main API Gateway & Socket.IO entrypoint (:3001)
│   │   └── test/                      # 14 offline unit suites (50 tests) + E2E & Playwright suites
│   └── web/                           # Next.js 14 Storefront & Admin Control Panel (:3000)
│       ├── .env.example               # Frontend local env template (matches API JWT_SECRET)
│       ├── .eslintrc.json             # Strict next/core-web-vitals ESLint config (0 warnings)
│       ├── app/                       # App Router pages ((storefront), admin, auth routes)
│       ├── components/                # UI, Product, Checkout, AI Chatbot/Markdown, Admin & Layout components
│       ├── lib/                       # Native fetch API client, ssr-fetch, split i18n/, lazy vn-provinces-lite & providers
│       └── styles/                    # Global Tailwind CSS & AEVO design tokens
├── Bonus/README.md                    # Bonus features architecture & evidence (+2.0 / 2.0 pts)
├── docker/
│   ├── Dockerfile.api                 # Multi-stage production Dockerfile for Backend/Microservices
│   ├── Dockerfile.web                 # Multi-stage production Dockerfile for Next.js Frontend
│   └── nginx.conf                     # Nginx least_conn load balancer config
├── docs/                              # Specifications, architecture guides, audit reports & screenshots
├── docker-compose.yml                 # Primary 8-container full-stack & microservices deployment
├── docker-compose.microservices.yml   # True API Gateway proxy + SET NX dedup consumer override
├── docker-compose.elasticsearch.yml   # Official Elasticsearch 8.15.0 single-node override
├── docker-compose.scale.yml           # Multi-instance API horizontal scaling with Nginx LB
├── .env.example                       # Secret-free environment variable template
├── Readme.txt                         # Concise plain-text grading quick reference
└── package.json                       # Cross-platform workspace scripts & monorepo config
```

</details>

<details>
<summary><strong>Database Schema Overview (<code>20</code> Prisma Models &amp; <code>29</code> PostgreSQL Indexes)</strong></summary>

| Domain | Prisma Models ([`apps/api/prisma/schema.prisma`](./apps/api/prisma/schema.prisma)) | Key Responsibilities |
| :--- | :--- | :--- |
| **Identity & Access** | `User`, `OAuthAccount`, `Address`, `PasswordResetToken` | Single-admin RBAC, social OAuth linking, multi-address book & single-use SHA-256 reset tokens |
| **Catalog & Inventory** | `Category`, `Product`, `ProductImage`, `ProductVariant`, `ProductTag`, `ProductTagOnProduct` | 187 products, ≥ 2 SKU variants/product with independent stock, ≥ 3 studio images & SEO tags |
| **Cart & Checkout** | `Cart`, `CartItem`, `Discount`, `DiscountUsage` | Real-time guest/member cart persistence & 5-char discount codes (max 10 atomic redemptions) |
| **Orders & Payments** | `Order`, `OrderItem`, `OrderStatusHistory`, `Payment` | Atomic order creation, reverse-chronological status timeline & cancellation inventory rollback |
| **Reviews & Loyalty** | `Review`, `LoyaltyTransaction` | Hybrid guest comments / member star ratings (Socket.IO) & 10% loyalty points ledger |

</details>

---

## 9. Quick Start & Deployment

### Option 1: One-Command Docker Compose (Recommended — Full 8-Container Stack)

Boots all 8 containers, pushes the Prisma schema, and seeds the 187-product hardware catalog automatically — **no `.env` file required** for local evaluation:

```bash
# 1. Clone the repository
git clone https://github.com/iannwendy/aevo.git
cd aevo

# 2. Build and launch all 8 containers with a single command
docker compose up -d
# (shortcut: npm run docker:up)

# 3. Verify container health
docker compose ps
```

> [!NOTE]
> Safe local defaults are pre-configured in `docker-compose.yml` so `docker compose up -d` works immediately on macOS, Linux, and Windows. To enable live Google/Facebook OAuth, real SMTP emails, or Gemini Vision API (or in production), copy `.env.example` to `.env` and fill in your credentials before running `docker compose up -d --build`.

> [!TIP]
> **Local Service URLs once running:**
> - **Storefront (`AEVO Store`)**: http://localhost:3000
> - **Admin Panel (`AEVO Control`)**: http://localhost:3000/admin
> - **API Gateway Health**: http://localhost:3001/health
> - **Microservices Topology**: http://localhost:3001/api/microservices/status
> - **Elasticsearch Health**: http://localhost:9200/_cluster/health

### Option 2: Scaling, Dedicated Microservices Proxy & Official Elasticsearch 8

```bash
# Horizontal Scaling: 2 stateless API replicas behind Nginx least_conn LB
docker compose -f docker-compose.yml -f docker-compose.scale.yml up -d --build
# (shortcut: npm run docker:scale:up)

# Dedicated Microservices Proxy Mode (GATEWAY_PROXY_MODE=true, EMBEDDED_CONSUMERS=false)
docker compose -f docker-compose.yml -f docker-compose.microservices.yml up -d --build
# (shortcut: npm run docker:microservices:up)

# Official Elasticsearch 8.15.0 Single-Node Override (Query DSL + NDJSON _bulk)
docker compose -f docker-compose.yml -f docker-compose.elasticsearch.yml up -d --build
# (shortcut: npm run docker:elasticsearch:up)

# Verify replica load balancing via X-Instance-Id header
curl -i http://localhost:3001/health
```

### Option 3: Local Development (Node.js 20+ & npm Workspaces)

When running outside Docker, both `apps/api/.env` and `apps/web/.env.local` must define the **same** `JWT_SECRET` (Next.js `/admin` middleware fails closed with `403` if `JWT_SECRET` is missing):

```bash
npm install
docker compose up -d db redis

# Create workspace env files and set the SAME generated JWT_SECRET in both:
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
# Generate a secret with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
# Paste that secret into JWT_SECRET= in BOTH apps/api/.env and apps/web/.env.local

npm run db:generate && npm run db:push && npm run db:seed
npm run dev
```

<details>
<summary><strong>Key Environment Variables (from <code>.env.example</code>)</strong></summary>

| Variable | Default / Example | Purpose |
| :--- | :--- | :--- |
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5434/aevo` | PostgreSQL 16 connection string |
| `REDIS_URL` | `redis://localhost:6379` | Redis 7 cache, Lua rate-limit, Socket.IO & EventBus |
| `ELASTICSEARCH_URL` | `http://localhost:9200` | Search engine node (built-in or ES 8.15.0) |
| `JWT_SECRET` / `RESET_TOKEN_SECRET` | Generate via `openssl rand -hex 32` | Session & password-reset token signing |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | Optional (`gemini-flash-lite-latest`) | Google Gemini AI (auto-falls back to built-in RAG) |
| `GOOGLE_*` / `FACEBOOK_*` | Optional | Social OAuth 2.0 (routes reply `503` gracefully if omitted) |
| `SMTP_*` | Optional | Transactional mailer (logs previews to console if omitted) |
| `GATEWAY_PROXY_MODE` / `EMBEDDED_CONSUMERS` | `false` / `true` (overridden in `microservices.yml`) | Controls transparent reverse-proxy & publisher-only EventBus |

</details>

<details>
<summary><strong>Root NPM Workspace Scripts Reference (from <code>package.json</code>)</strong></summary>

| Script | Scope | Description |
| :--- | :---: | :--- |
| `npm run dev` / `npm run start` | Full Stack | Run Next.js (`:3000`) and Express API (`:3001`) concurrently |
| `npm run build` / `npm run lint:web` | Quality | Build both workspaces / run strict ESLint (`0` warnings) |
| `npm run db:generate` · `db:push` · `db:seed` | Database | Generate Prisma Client, push schema (`20` models) & seed `187` products |
| `npm run docker:up` / `npm run docker:down` | Docker | Launch or stop the standard 8-container full-stack environment |
| `npm run docker:scale:up` | Scaling | Start 2 stateless API replicas behind Nginx `least_conn` LB |
| `npm run docker:microservices:up` | Microservices | Start API Gateway proxy mode with Redis `SET NX` dedup |
| `npm run docker:elasticsearch:up` | Search | Start Official Elasticsearch 8.15.0 single-node override |
| `npm run test:unit:all` | Offline QA | Run all `14` offline unit & optimization suites (`50` tests) |
| `npm run test:compliance` · `test:phase6` · `test:ux-ui` | Live E2E | Run compliance (`COMP-01..18`), Phase 6 bonus, and Playwright UX suites |
| `npm run test:perf-seo` · `npm run test:120fps` | Perf E2E | Run Core Web Vitals/SEO and 120 FPS motion verification suites |

</details>

---

## 10. Default Credentials & Discount Codes

### Pre-Seeded Accounts

| Role | Email | Password | Notes |
| :--- | :--- | :--- | :--- |
| **Administrator** | `admin@aevo.com` | `admin123` | Full access to `AEVO Control` (`/admin`) — single admin enforced |
| **Customer 1** | `customer@aevo.com` | `customer123` | Pre-loaded with `250` Loyalty Points (`250,000 VND`) & verified reviews |
| **Customer 2** | `customer2@aevo.com` | `customer123` | Pre-configured default Ho Chi Minh City delivery address |

### Pre-Seeded 5-Character Discount Codes

| Code | Type | Value | Max Uses | Description |
| :---: | :---: | :---: | :---: | :--- |
| **`AEV10`** | Percentage | `10% OFF` | `10` | 10% off any hardware order |
| **`SAV20`** | Percentage | `20% OFF` | `10` | 20% off orders over 5,000,000 VND |
| **`VIP15`** | Percentage | `15% OFF` | `10` | 15% off shipping-inclusive orders |
| **`NEW50`** | Fixed Amount | `500,000 VND` | `10` | 500,000 VND off for new customers |
| **`PRO1M`** | Fixed Amount | `1,000,000 VND` | `10` | 1,000,000 VND off workstation hardware |

---

## 11. Docker Services & Port Matrix

| Container Service | Host Port | Internal Port | Role & Responsibility |
| :--- | :---: | :---: | :--- |
| **`web`** | `3000` | `3000` | Next.js 14 Storefront & `AEVO Control` Admin UI |
| **`api`** | `3001` | `3001` | Stateless Express.js API Gateway, Auth & Socket.IO Server |
| **`product-service`** | `3002` | `3002` | Product Catalog, Variants, Inventory & Search Sync Microservice |
| **`order-service`** | `3003` | `3003` | Order Processing, Cart, Discounts & Audit Microservice |
| **`user-service`** | `3004` | `3004` | User Identity, Address Book & Loyalty Ledger Microservice |
| **`elasticsearch`** | `9200` | `9200` | Inverted-Index BM25 & Fuzzy Typo-Tolerant Search Engine Node |
| **`db`** | `5434` | `5432` | PostgreSQL 16 Relational Database (`aevo`) |
| **`redis`** | `6379` | `6379` | Redis 7 Cache, Rate-Limiter, Socket.IO Adapter & Event Bus |

---

## 12. API Reference Overview

| Domain | Key Endpoints | Description |
| :--- | :--- | :--- |
| **Auth & Identity** | `POST /api/auth/register` · `POST /api/auth/login`<br/>`GET /api/auth/google` · `GET /api/auth/facebook` | Passwordless-initial registration (temp password + reset link), JWT login, and Social OAuth 2.0. |
| **Catalog & Products** | `GET /api/products` · `GET /api/products/home-feed`<br/>`GET /api/products/slug/:slug` · `GET /api/products/sitemap`<br/>`GET /api/categories` · `GET /api/categories/:id` | Paginated catalog with SQL `groupBy` rating filter, Redis-cached home feed/PDP/sitemap/categories, and SKU variants. |
| **Elasticsearch** | `GET /api/search/elasticsearch?q=...&fuzzy=true`<br/>`GET /api/search/suggest?q=...` · `GET /api/search/benchmark` | O(1) prefix/bigram BM25 search with Levenshtein typo tolerance, Redis `X-Cache`, autocomplete, and ES vs. SQL benchmark. |
| **AI Commerce** | `POST /api/ai/chat` · `POST /api/ai/image-search`<br/>`POST /api/ai/sentiment` · `GET /api/ai/sentiment/product/:id` | Bilingual hardware concierge (Redis Gemini circuit-breaker), visual image search, and cached sentiment/aspect analysis. |
| **Cart & Checkout** | `GET /api/cart` · `POST /api/cart/items`<br/>`POST /api/orders` · `GET /api/discounts/validate/:code` | Real-time guest/member cart, 5-step atomic order creation with loyalty & rate-limited discount validation, and tracking. |
| **Microservices Bus** | `GET /api/microservices/status`<br/>`POST /api/microservices/events/publish` · `GET /api/microservices/events/history` | Inspect service topology, publish Redis Pub/Sub events (`SET NX` dedup), and verify asynchronous consumer ACKs. |
| **Admin Control** | `GET /api/analytics/simple` · `GET /api/analytics/advanced`<br/>`CRUD /api/products · /api/orders · /api/users · /api/discounts` | SQL-aggregated KPIs (20s Redis cache), timeframe analytics (`YEAR`, `QUARTER`, `MONTH`, `WEEK`, `CUSTOM`), and governance. |

### Real-Time Socket.IO Events & Redis Pub/Sub Channels

| Transport | Room / Channel / Event | Purpose |
| :--- | :--- | :--- |
| **Socket.IO Rooms** | `join-product` / `leave-product` → `product-<productId>` | Subscribe/unsubscribe active product detail pages for real-time updates |
| **Socket.IO Events** | `new-review` · `review-updated` · `review-deleted` | Stream sentiment-enriched review mutations live across connected browsers |
| **Socket.IO Bridge** | `aevo:socket:events` (Redis Pub/Sub) | Rebroadcast Socket.IO room events across horizontally scaled API replicas |
| **Microservices Bus** | `aevo:events:bus` · `aevo:events:acks` · `aevo:events:history` | Asynchronous domain event delivery (`ORDER_CREATED`, `ORDER_CANCELLED`, `LOYALTY_UPDATED`, `REVIEW_SUBMITTED`) with `SET NX` deduplication |

---

## 13. Automated Verification & Testing

All test suites live in [`apps/api/test/`](./apps/api/test). Offline gates run with zero external services; E2E suites verify live PostgreSQL, Redis, Elasticsearch, API Gateway, and Chromium UI flows.

```bash
# ── Offline Quality & Optimization Gates (zero DB / Redis required) ──────────
npm run test:unit:all          # 14 offline unit suites (50 tests)
npm run lint:web               # Strict Next.js ESLint check (0 errors, 0 warnings across 70 files)

# ── Live Full-Stack & Playwright Browser E2E Suites ──────────────────────────
npm run test:compliance        # Academic & Architecture Compliance (COMP-01 .. COMP-18)
npm run test:ux-ui             # 40-test Playwright UX/UI & DevTools Suite (UX-01 .. UX-40)
npm run test:phase6            # 20-test Bonus Features Suite (CI/CD, Microservices, AI, ES)

# Individual Phase 1–5 & Security Hardening (SEC-01 .. SEC-30) Suites
node apps/api/test/phase1.e2e.js
node apps/api/test/phase2.e2e.js
node apps/api/test/phase3.e2e.js
node apps/api/test/phase4.e2e.js
node apps/api/test/phase5.e2e.js
node apps/api/test/security.e2e.js
```

---

## 14. Documentation Index

| Document | Scope |
| :--- | :--- |
| [**`Bonus/README.md`**](./Bonus/README.md) | Bonus Features architecture, Redis EventBus flows, AI v2, Elasticsearch 8 & verification (`+2.0 / 2.0 pts`) |
| [**`Readme.txt`**](./Readme.txt) | Concise plain-text grading sheet (Quick Start, accounts, discount codes & benchmarks) |
| [**`docs/concept.md`**](./docs/concept.md) | Brand identity, minimal editorial design system & system architecture |
| [**`docs/requirement.md`**](./docs/requirement.md) · [**`docs/reqVN.md`**](./docs/reqVN.md) | Official project functional requirements (English & Vietnamese) |
| [**`docs/E2E_REQUIREMENT_AUDIT.md`**](./docs/E2E_REQUIREMENT_AUDIT.md) | End-to-end requirement compliance audit report (`100%` pass) |
| [**`docs/HORIZONTAL_SCALING.md`**](./docs/HORIZONTAL_SCALING.md) | Stateless API scaling, Redis Socket.IO bridge & Nginx `least_conn` guide |
| [**`docs/PERFORMANCE_AND_SEO_OPTIMIZATION.md`**](./docs/PERFORMANCE_AND_SEO_OPTIMIZATION.md) | Bundle slimming, SSR metadata/JSON-LD, caching & Core Web Vitals guide |
| [**`docs/SECURITY_REPORT.md`**](./docs/SECURITY_REPORT.md) | Security hardening audit & `SEC-01` .. `SEC-30` threat verification |
| [**`docs/darkmode.md`**](./docs/darkmode.md) · [**`docs/DARKMODE_TEST_PLAN.md`**](./docs/DARKMODE_TEST_PLAN.md) | Adaptive Dark Mode architecture & visual verification plan |
| [**`docs/E2E_TEST_PLAN.md`**](./docs/E2E_TEST_PLAN.md) · [**`docs/UX_UI_TEST_PLAN.md`**](./docs/UX_UI_TEST_PLAN.md) | Phases 1–6 API E2E & 40-test Playwright UX/UI test plans |
| [**`docs/UX_UI_120FPS_OPTIMIZATION_PLAN.md`**](./docs/UX_UI_120FPS_OPTIMIZATION_PLAN.md) | 120 FPS motion architecture & GPU-composited transitions |
| [**`docs/I18N_TEST_PLAN.md`**](./docs/I18N_TEST_PLAN.md) | Bilingual (`ENG` / `VIE`) parity & localization test plan |

---

## 15. Contributing & Branch Workflow

1. **Branching**: Create a dedicated feature branch from `main` (e.g., `feat/<scope>` or `fix/<scope>`). Never commit directly to `main`.
2. **Engineering Guardrails**:
   - Keep `apps/api` and `apps/web` **100% pure JavaScript** (`0` `.ts`/`.tsx` files).
   - Never hardcode credentials or API keys; update `.env.example` when introducing new variables and verify with `gitleaks protect --staged`.
   - Maintain single-admin boundaries (`admin@aevo.com`) and zero regressions across existing `data-testid` selectors.
   - **STRICTLY DO NOT TOUCH GOOGLE OAUTH (`NGHIÊM CẤM THUẬN / @Thuannnnnnnnn TỰ Ý FIX/SỬA`):** Google OAuth on production (`https://aevo.io.vn`) is already enabled and managed directly in GCE `/opt/aevo/.env`. Do **not** modify Google OAuth credentials, `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` passthrough in `docker-compose*.yml`, `apps/api/src/config/passport.js`, or OAuth callback/routes without explicit approval from the repo owner (`@iannwendy`).
3. **Pre-PR Verification**:
   ```bash
   npm run test:unit:all   # All 14 offline unit suites (50 tests) must pass
   npm run lint:web        # 0 ESLint errors and 0 warnings across apps/web
   ```
4. **Pull Request & CI**: Open a PR targeting `main`, request team code review, and confirm all GitHub Actions checks (**Validate Schema & Compliance**, **Verify Docker Container Builds**, **Build & Run E2E Test Suites**) are green before merging.

---

## 16. Troubleshooting & FAQ

| Issue | Resolution |
| :--- | :--- |
| **Port already in use (`3000`, `3001`, `5434`, `6379`, `9200`)** | Stop conflicting local services or run `npm run docker:down` before restarting the stack. |
| **Prisma Client out of sync after pulling schema updates** | Run `npm run db:generate && npm run db:push` (or rebuild API container with `docker compose up -d --build api`). |
| **Elasticsearch results empty or stale after bulk edits** | Trigger a full index rebuild via `curl -X POST http://localhost:3001/api/search/reindex`. |
| **Running tests without Docker, PostgreSQL, or Redis** | Run `npm run test:unit:all` — all 14 unit suites (`50` tests) run 100% offline with zero external dependencies. |
| **`/admin` returns `403 Forbidden` during local non-Docker `npm run dev`** | Copy `apps/web/.env.example` to `apps/web/.env.local` and set `JWT_SECRET` to the exact same value as `apps/api/.env`, then restart `npm run dev`. |
| **Missing `GEMINI_API_KEY`, OAuth, or SMTP credentials** | All third-party integrations are optional: AI auto-falls back to the built-in Hardware Advisor RAG, OAuth returns `503` gracefully, and SMTP logs previews to console. |

---

<div align="center">

**`aevo.` — Technology, refined.**  
Course: **Web Programming with Node.js (502070) — Final Project** · Next.js 14 · Express.js · PostgreSQL 16 · Redis 7 · Elasticsearch · Docker  
[Repository](https://github.com/iannwendy/aevo) · [Back to Top ↑](#aevo--premium-computing-refined)

</div>
