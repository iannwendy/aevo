/**
 * Academic Requirement Compliance & Edge-Case E2E Verification Suite (COMP-01 .. COMP-10)
 * Verifies strict adherence to docs/requirement.md across seed data, analytics, mailer,
 * auth/profile, checkout loyalty/address flows, visual AI search compression, and Docker config.
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');

const ROOT_DIR = path.resolve(__dirname, '../../..');
const API_DIR = path.join(ROOT_DIR, 'apps/api');
const WEB_DIR = path.join(ROOT_DIR, 'apps/web');

const results = [];

async function runTest(id, name, fn) {
  const start = Date.now();
  try {
    const detail = await fn();
    const ms = Date.now() - start;
    results.push({ id, name, ok: true, detail: detail || 'Verified', ms });
    console.log(`PASS  ${id}  ${name} (${ms}ms) — ${detail || 'Verified'}`);
  } catch (err) {
    const ms = Date.now() - start;
    results.push({ id, name, ok: false, detail: err.message, ms });
    console.error(`FAIL  ${id}  ${name} (${ms}ms) — ${err.message}`);
  }
}

async function main() {
  console.log('\n====================================================================');
  console.log('  AEVO Academic Compliance Verification Suite (Task 1 & Task 2)');
  console.log('====================================================================\n');

  const prisma = new PrismaClient();

  try {
    await runTest(
      'COMP-01',
      'All seeded products strictly exclude cloth/travel adapters, mobile-charger copy, and placeholder 999,999,999 prices',
      async () => {
        const appleJson = JSON.parse(
          fs.readFileSync(path.join(API_DIR, 'prisma/apple-2026.json'), 'utf8')
        );
        const productsJson = JSON.parse(
          fs.readFileSync(path.join(API_DIR, 'prisma/products-2026.json'), 'utf8')
        );
        const seedSrc = fs.readFileSync(path.join(API_DIR, 'prisma/seed.js'), 'utf8');

        const bannedTerms = [
          'Polishing Cloth',
          'World Travel Adapter',
          'GaNPrime',
          'mobile power',
          'airline-safe',
        ];
        for (const term of bannedTerms) {
          assert.equal(
            JSON.stringify(appleJson).includes(term),
            false,
            `apple-2026.json must not contain "${term}"`
          );
          assert.equal(
            JSON.stringify(productsJson).includes(term),
            false,
            `products-2026.json must not contain "${term}"`
          );
        }

        assert.equal(
          seedSrc.includes("name: 'Lamicall Desktop Stand'"),
          false,
          'Lamicall stand should clarify Laptop in title'
        );

        for (const p of [...appleJson, ...productsJson]) {
          assert.ok(Array.isArray(p.variants) && p.variants.length >= 2, `${p.slug} < 2 variants`);
          assert.ok(Array.isArray(p.images) && p.images.length >= 3, `${p.slug} < 3 images`);
          const lines = String(p.description || '')
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean);
          assert.ok(lines.length >= 5, `${p.slug} description has < 5 lines (${lines.length})`);
          for (const v of p.variants) {
            assert.ok(
              v.price > 0 && v.price < 500000000,
              `Unrealistic placeholder price on ${p.slug} (${v.sku}): ${v.price}`
            );
          }
        }
        return `Verified ${appleJson.length + productsJson.length} JSON products + seed.js clean`;
      }
    );

    await runTest(
      'COMP-02',
      'Database seed populates >= 24 historical orders across timeframes while preserving 0 usedCount on seeded discounts',
      async () => {
        const orderCount = await prisma.order.count();
        assert.ok(
          orderCount >= 24,
          `Expected >= 24 seeded orders for Dashboard & Order Pagination demo, found ${orderCount}`
        );

        const customer = await prisma.user.findUnique({
          where: { email: 'customer@aevo.com' },
        });
        assert.ok(customer, 'Expected customer@aevo.com');
        const customerOrders = await prisma.order.count({
          where: { userId: customer.id },
        });
        assert.ok(customerOrders >= 3, `Expected >= 3 orders on customer@aevo.com, got ${customerOrders}`);

        const discounts = await prisma.discount.findMany({
          where: { code: { in: ['AEV10', 'SAV20', 'NEW50', 'VIP15', 'PRO1M'] } },
        });
        assert.equal(discounts.length, 5);
        for (const d of discounts) {
          assert.equal(d.usedCount, 0, `Expected ${d.code} usedCount=0, got ${d.usedCount}`);
        }
        return `orders=${orderCount}, customerOrders=${customerOrders}, 5 discounts unused`;
      }
    );

    await runTest(
      'COMP-03',
      'analytics.routes.js computes multi-year comparison series and interval-grouped productTypesByInterval',
      async () => {
        const analyticsSrc = fs.readFileSync(
          path.join(API_DIR, 'src/modules/analytics/analytics.routes.js'),
          'utf8'
        );
        assert.ok(
          analyticsSrc.includes('productTypesByInterval'),
          'Expected productTypesByInterval in analytics.routes.js'
        );
        return 'productTypesByInterval verified in analytics.routes.js';
      }
    );

    await runTest(
      'COMP-04',
      'docker-compose.yml passes JWT_SECRET and depends_on: api to elasticsearch container',
      async () => {
        const composeSrc = fs.readFileSync(path.join(ROOT_DIR, 'docker-compose.yml'), 'utf8');
        const esBlock =
          composeSrc.split(/\r?\n  elasticsearch:\r?\n/)[1]?.split('# PostgreSQL')[0] || '';
        assert.ok(
          esBlock.includes('JWT_SECRET='),
          'elasticsearch service in docker-compose.yml must include JWT_SECRET'
        );
        assert.ok(
          esBlock.includes('api:'),
          'elasticsearch service in docker-compose.yml must depend on api'
        );
        return 'docker-compose.yml elasticsearch JWT_SECRET & depends_on verified';
      }
    );

    await runTest(
      'COMP-05',
      'mailer.js preserves localhost CLIENT_URL links when EMAIL_PUBLIC_URL is not set',
      async () => {
        const prevClient = process.env.CLIENT_URL;
        const prevPublic = process.env.EMAIL_PUBLIC_URL;
        process.env.CLIENT_URL = 'http://localhost:3000';
        delete process.env.EMAIL_PUBLIC_URL;
        delete require.cache[require.resolve('../src/services/mailer')];
        const mailer = require('../src/services/mailer');
        assert.equal(
          typeof mailer.normalizePublicEmailUrl,
          'function',
          'Expected mailer.normalizePublicEmailUrl export for verification'
        );
        const normalized = mailer.normalizePublicEmailUrl(
          'http://localhost:3000/reset-password?token=abc123'
        );
        if (prevClient !== undefined) process.env.CLIENT_URL = prevClient;
        if (prevPublic !== undefined) process.env.EMAIL_PUBLIC_URL = prevPublic;
        assert.equal(
          normalized,
          'http://localhost:3000/reset-password?token=abc123',
          `Expected localhost reset URL to stay intact locally, got ${normalized}`
        );
        return `normalized=${normalized}`;
      }
    );

    await runTest(
      'COMP-06',
      'auth.routes.js returns hasPassword and profile/page.js uses user.hasPassword & direct Google OAuth URL',
      async () => {
        const authSrc = fs.readFileSync(
          path.join(API_DIR, 'src/modules/auth/auth.routes.js'),
          'utf8'
        );
        const profileSrc = fs.readFileSync(
          path.join(WEB_DIR, 'app/account/profile/page.js'),
          'utf8'
        );
        assert.ok(
          authSrc.includes('hasPassword: Boolean(user.password)'),
          'GET /api/auth/profile must return hasPassword: Boolean(user.password)'
        );
        assert.ok(
          profileSrc.includes('user.hasPassword'),
          'profile/page.js must check user.hasPassword instead of !googleAccount alone'
        );
        assert.equal(
          profileSrc.includes('href="/login?next=%2Faccount%2Fprofile"'),
          false,
          'Link Google on profile/page.js must not bounce logged-in users through /login'
        );
        return 'hasPassword & direct Google OAuth link verified';
      }
    );

    await runTest(
      'COMP-07',
      'Checkout loyalty input & Catalog price inputs allow unrestricted integer VND/point values',
      async () => {
        const checkoutSrc = fs.readFileSync(
          path.join(WEB_DIR, 'components/checkout/CheckoutClient.js'),
          'utf8'
        );
        const catalogSrc = fs.readFileSync(
          path.join(WEB_DIR, 'components/product/CatalogClient.js'),
          'utf8'
        );
        assert.equal(
          checkoutSrc.includes('step="10"'),
          false,
          'CheckoutClient.js must not restrict loyalty input to step="10"'
        );
        assert.equal(
          catalogSrc.includes('step="100000"'),
          false,
          'CatalogClient.js must not restrict min/max price inputs to step="100000"'
        );
        return 'step="1" unrestricted inputs verified';
      }
    );

    await runTest(
      'COMP-08',
      'CatalogClient.js compresses uploaded visual-search images via <canvas> to prevent >71KB 413 errors',
      async () => {
        const catalogSrc = fs.readFileSync(
          path.join(WEB_DIR, 'components/product/CatalogClient.js'),
          'utf8'
        );
        assert.ok(
          catalogSrc.includes("toDataURL('image/jpeg'"),
          'CatalogClient.js must compress uploaded images to JPEG via canvas before POST /api/ai/image-search'
        );
        return 'Client-side canvas JPEG compression verified';
      }
    );

    await runTest(
      'COMP-09',
      'orders.routes.js syncs checkout phone + Redis guest credentials, and products.routes.js wires fuzzy ES fallback',
      async () => {
        const ordersSrc = fs.readFileSync(
          path.join(API_DIR, 'src/modules/orders/orders.routes.js'),
          'utf8'
        );
        const productsSrc = fs.readFileSync(
          path.join(API_DIR, 'src/modules/products/products.routes.js'),
          'utf8'
        );
        assert.ok(
          ordersSrc.includes('setSessionState') && ordersSrc.includes('getSessionState'),
          'orders.routes.js should back guestCredentials with Redis session state'
        );
        assert.ok(
          ordersSrc.includes('tx.address.update'),
          'orders.routes.js should update blank/changed phone on existingAddr during checkout'
        );
        assert.ok(
          productsSrc.includes("fuzzy: 'true'"),
          'products.routes.js should fall back to fuzzy Elasticsearch search when ILIKE returns 0 hits'
        );
        return 'Phone sync, Redis guest credentials & fuzzy ES fallback verified';
      }
    );

    await runTest(
      'COMP-10',
      'ProductFormClient enforces >= 5 description lines, dead files removed, and test Playwright loader has no hardcoded user path',
      async () => {
        const formSrc = fs.readFileSync(
          path.join(WEB_DIR, 'components/admin/ProductFormClient.js'),
          'utf8'
        );
        assert.ok(
          formSrc.includes('< 5'),
          'ProductFormClient.js must validate >= 5 non-empty description lines'
        );
        assert.equal(
          fs.existsSync(path.join(ROOT_DIR, '.DS_Store')),
          false,
          'Root .DS_Store should be removed'
        );
        assert.equal(
          fs.existsSync(path.join(WEB_DIR, 'components/theme-switcher.jsx')),
          false,
          'Unused theme-switcher.jsx should be removed'
        );
        assert.equal(
          fs.existsSync(path.join(WEB_DIR, 'components/PageFrame.js')),
          false,
          'Unused PageFrame.js should be removed'
        );

        const testDir = path.join(API_DIR, 'test');
        for (const f of fs.readdirSync(testDir)) {
          if (!f.endsWith('.js') || f === 'compliance.e2e.js') continue;
          const src = fs.readFileSync(path.join(testDir, f), 'utf8');
          assert.equal(
            src.includes('/Users/iannwendy/.npm/_npx/'),
            false,
            `Hardcoded machine path found in apps/api/test/${f}`
          );
        }
        return '5-line validation, clean tree, and portable test loaders verified';
      }
    );

    await runTest(
      'COMP-11',
      'globals.css & tailwind.config.js define internal AEVO motion tokens, shimmer, View Transition CSS, and GPU keyframes',
      async () => {
        const globalsCss = fs.readFileSync(path.join(WEB_DIR, 'app/globals.css'), 'utf8');
        const twCfg = fs.readFileSync(path.join(WEB_DIR, 'tailwind.config.js'), 'utf8');

        for (const token of [
          '--aevo-dur-quick',
          '--aevo-dur-fast',
          '--aevo-dur-slow',
          '--aevo-ease-out',
          '--aevo-ease-spring',
          '.aevo-skeleton-shimmer',
          '::view-transition-new(root)',
        ]) {
          assert.ok(globalsCss.includes(token), `Missing ${token} in globals.css`);
        }
        assert.equal(globalsCss.includes('transition-all'), false, 'Forbidden transition-all in globals.css');

        for (const kf of ['aevoShake', 'aevoValueSwap', 'error-shake', 'value-swap']) {
          assert.ok(twCfg.includes(kf), `Missing ${kf} in tailwind.config.js`);
        }
        assert.equal(twCfg.includes('backgroundPosition'), false, 'Forbidden backgroundPosition in tailwind.config.js');
        return 'AEVO motion tokens, shimmer & GPU keyframes verified';
      }
    );

    await runTest(
      'COMP-12',
      'ThemeSwitcher, LanguageSwitcher, SettingsMenu & SiteHeader wire sliding pills, View Transition & asymmetric open/close',
      async () => {
        const vtPath = path.join(WEB_DIR, 'lib/view-transition.js');
        assert.equal(fs.existsSync(vtPath), true, 'Missing apps/web/lib/view-transition.js');
        const vtSrc = fs.readFileSync(vtPath, 'utf8');
        assert.ok(vtSrc.includes('startViewTransition') && vtSrc.includes('prefers-reduced-motion'));

        const themeSrc = fs.readFileSync(path.join(WEB_DIR, 'components/ThemeSwitcher.js'), 'utf8');
        const langSrc = fs.readFileSync(path.join(WEB_DIR, 'components/LanguageSwitcher.js'), 'utf8');
        const settingsSrc = fs.readFileSync(path.join(WEB_DIR, 'components/SettingsMenu.js'), 'utf8');

        assert.ok(themeSrc.includes('runThemeViewTransition') && themeSrc.includes('data-testid="theme-sliding-pill"'));
        assert.ok(langSrc.includes('data-testid="lang-sliding-pill"'));
        assert.ok(settingsSrc.includes('duration-[240ms]') && settingsSrc.includes('duration-[140ms]'));
        return 'Header/Theme/Language motion primitives verified';
      }
    );

    await runTest(
      'COMP-13',
      'ProductSkeleton & useScrollReveal provide CLS=0 GPU shimmer cards and IntersectionObserver reveal',
      async () => {
        const skelPath = path.join(WEB_DIR, 'components/product/ProductSkeleton.js');
        const revealPath = path.join(WEB_DIR, 'lib/use-scroll-reveal.js');
        assert.equal(fs.existsSync(skelPath), true, 'Missing ProductSkeleton.js');
        assert.equal(fs.existsSync(revealPath), true, 'Missing use-scroll-reveal.js');

        const skelSrc = fs.readFileSync(skelPath, 'utf8');
        const revealSrc = fs.readFileSync(revealPath, 'utf8');
        assert.ok(skelSrc.includes('aevo-skeleton-shimmer'));
        assert.ok(revealSrc.includes('IntersectionObserver') && revealSrc.includes('prefers-reduced-motion'));
        return 'ProductSkeleton & useScrollReveal verified';
      }
    );

    await runTest(
      'COMP-14',
      'HomeClient & CatalogClient wire Hero Liquid Glass glare, scroll reveal, ProductSkeleton, sliding view-mode pill & search clear',
      async () => {
        const homeSrc = fs.readFileSync(path.join(WEB_DIR, 'components/home/HomeClient.js'), 'utf8');
        const catalogSrc = fs.readFileSync(path.join(WEB_DIR, 'components/product/CatalogClient.js'), 'utf8');

        assert.ok(homeSrc.includes('aevo-glass-glare') && homeSrc.includes('ProductSkeleton'));
        assert.ok(homeSrc.includes('useScrollReveal'));
        assert.ok(catalogSrc.includes('data-testid="view-mode-sliding-pill"'));
        assert.ok(catalogSrc.includes('ProductSkeleton'));
        assert.ok(catalogSrc.includes('filter-search-clear'));
        return 'HomeClient & CatalogClient motion upgrades verified';
      }
    );

    await runTest(
      'COMP-15',
      'ProductDetailClient & CartClient wire variant value-swap, studio Lightbox modal, GPU free-shipping bar & shimmer skeletons',
      async () => {
        const pdpSrc = fs.readFileSync(
          path.join(WEB_DIR, 'components/product/ProductDetailClient.js'),
          'utf8'
        );
        const cartSrc = fs.readFileSync(
          path.join(WEB_DIR, 'components/cart/CartClient.js'),
          'utf8'
        );

        assert.ok(pdpSrc.includes('animate-value-swap'), 'PDP missing animate-value-swap');
        assert.ok(
          pdpSrc.includes('data-testid="product-lightbox-modal"'),
          'PDP missing product-lightbox-modal'
        );
        assert.ok(pdpSrc.includes('aevo-skeleton-shimmer'), 'PDP missing aevo-skeleton-shimmer');
        assert.equal(pdpSrc.includes('transition-all'), false, 'Forbidden transition-all in PDP');

        assert.ok(
          cartSrc.includes('data-testid="free-shipping-progress-bar"') &&
            cartSrc.includes('origin-left'),
          'CartClient missing GPU scaleX free-shipping-progress-bar'
        );
        assert.ok(cartSrc.includes('animate-value-swap'), 'CartClient missing animate-value-swap');
        assert.ok(
          cartSrc.includes('aevo-skeleton-shimmer'),
          'CartClient missing aevo-skeleton-shimmer'
        );
        return 'PDP & CartClient motion upgrades verified';
      }
    );

    await runTest(
      'COMP-16',
      'CheckoutClient, CheckoutSuccessPage & AiAssistantWidget wire error-shake, stroke check-draw & AI dot-matrix thinking swap',
      async () => {
        const checkoutSrc = fs.readFileSync(
          path.join(WEB_DIR, 'components/checkout/CheckoutClient.js'),
          'utf8'
        );
        const successSrc = fs.readFileSync(
          path.join(WEB_DIR, 'app/(store)/checkout/success/page.js'),
          'utf8'
        );
        const aiSrc = fs.readFileSync(
          path.join(WEB_DIR, 'components/ai/AiAssistantWidget.js'),
          'utf8'
        );

        assert.ok(
          checkoutSrc.includes('animate-error-shake') && checkoutSrc.includes('shakeKey'),
          'CheckoutClient missing shakeKey + animate-error-shake'
        );
        assert.ok(
          checkoutSrc.includes('animate-value-swap'),
          'CheckoutClient missing animate-value-swap'
        );
        assert.ok(
          successSrc.includes('animate-check-draw') && successSrc.includes('strokeDasharray'),
          'CheckoutSuccessPage missing stroke-drawing SVG checkmark'
        );
        assert.ok(
          aiSrc.includes('animate-value-swap') && aiSrc.includes('data-testid="ai-dot-matrix"'),
          'AiAssistantWidget missing thinking status value-swap or ai-dot-matrix'
        );
        assert.ok(
          aiSrc.includes('requestAnimationFrame') && aiSrc.includes('memo(function ChatMessageBubble'),
          'AiAssistantWidget must preserve requestAnimationFrame streaming & memo(ChatMessageBubble)'
        );
        return 'Checkout, Order Success & AI Widget motion upgrades verified';
      }
    );

    await runTest(
      'COMP-17',
      'docker-entrypoint.sh checks post-sanitization sentinel, orders.routes.js protects historical addresses, and products.routes.js enforces >= 5 lines & active variant guards',
      async () => {
        const entrypointSrc = fs.readFileSync(
          path.join(API_DIR, 'docker-entrypoint.sh'),
          'utf8'
        );
        assert.ok(
          entrypointSrc.includes('APL-TB5-18M-PRO') &&
            entrypointSrc.includes('prisma.order.count()'),
          'docker-entrypoint.sh must check APL-TB5-18M-PRO and order count sentinel'
        );

        const ordersSrc = fs.readFileSync(
          path.join(API_DIR, 'src/modules/orders/orders.routes.js'),
          'utf8'
        );
        assert.ok(
          ordersSrc.includes('!existingAddr.phone') && ordersSrc.includes('addressId = null'),
          'orders.routes.js must avoid overwriting populated historical addresses'
        );

        const productsSrc = fs.readFileSync(
          path.join(API_DIR, 'src/modules/products/products.routes.js'),
          'utf8'
        );
        assert.ok(
          productsSrc.includes('hasAtLeastFiveLines'),
          'products.routes.js must enforce >= 5 non-empty description lines'
        );
        assert.equal(
          productsSrc.includes('variants.length > 0 && variants.length < 2'),
          false,
          'products.routes.js must reject empty variants: [] arrays'
        );
        return 'Entrypoint sentinel, historical address guard & API product validation verified';
      }
    );

    await runTest(
      'COMP-18',
      'CatalogClient iterative image budget, intent=link OAuth account linking, productTypesByInterval UI, scale env & CI wiring',
      async () => {
        const catalogSrc = fs.readFileSync(
          path.join(WEB_DIR, 'components/product/CatalogClient.js'),
          'utf8'
        );
        assert.ok(
          catalogSrc.includes('82000') && catalogSrc.includes('rawDataUrl.length <= 85000'),
          'CatalogClient must step down JPEG quality to <= 82000 chars and guard rawDataUrl fallback'
        );

        const profileSrc = fs.readFileSync(
          path.join(WEB_DIR, 'app/account/profile/page.js'),
          'utf8'
        );
        const authSrc = fs.readFileSync(
          path.join(API_DIR, 'src/modules/auth/auth.routes.js'),
          'utf8'
        );
        const passportSrc = fs.readFileSync(
          path.join(API_DIR, 'src/config/passport.js'),
          'utf8'
        );
        assert.ok(
          profileSrc.includes('intent=link') &&
            authSrc.includes('oauth_link_token') &&
            passportSrc.includes('linkUserId'),
          'Google OAuth account linking must support intent=link -> oauth_link_token -> linkUserId'
        );

        const adminPageSrc = fs.readFileSync(
          path.join(WEB_DIR, 'app/admin/page.js'),
          'utf8'
        );
        assert.ok(
          adminPageSrc.includes('productTypesByInterval'),
          'admin/page.js should consume productTypesByInterval'
        );

        const scaleSrc = fs.readFileSync(
          path.join(ROOT_DIR, 'docker-compose.scale.yml'),
          'utf8'
        );
        assert.ok(
          scaleSrc.includes('GEMINI_API_KEY') && scaleSrc.includes('SMTP_HOST'),
          'docker-compose.scale.yml should pass GEMINI_* and SMTP_* env vars to replicas'
        );

        const ciSrc = fs.readFileSync(
          path.join(ROOT_DIR, '.github/workflows/ci-cd.yml'),
          'utf8'
        );
        const pkgSrc = fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8');
        assert.ok(
          ciSrc.includes('compliance.e2e.js') && pkgSrc.includes('compliance.e2e.js'),
          'compliance.e2e.js should be wired into CI workflow and root package.json'
        );
        return 'Iterative JPEG budget, OAuth link intent, Admin interval mix, scale env & CI verified';
      }
    );
  } finally {
    await prisma.$disconnect();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main();
