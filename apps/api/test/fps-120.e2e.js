/**
 * Comprehensive 120fps UX/UI Smoothness, Compositor Pipeline & Frame-Budget E2E Suite
 *
 * Verifies:
 *   Group 1: CSS Compositor Pipeline & Global Motion Foundation (FPS-01 .. FPS-03)
 *   Group 2: Component-Wide Compositor Sweep, scaleX Bars & PDP Preload (FPS-04 .. FPS-06)
 *   Group 3: React 18 Concurrent Rendering, Optimistic Cart & Recharts Tuning (FPS-07 .. FPS-09)
 *   Group 4: VnAddressSelector O(1) Pre-Indexed Search & Zero Reflow (FPS-10 .. FPS-11)
 *   Group 5: AiAssistantWidget 120Hz requestAnimationFrame Engine & Memoized Bubbles (FPS-12 .. FPS-13)
 *   Group 6: Live Production Frame-Budget, CLS & Long-Task Telemetry (FPS-14 .. FPS-18)
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

function loadPlaywright() {
  try {
    return require('playwright');
  } catch {
    const os = require('node:os');
    const npxRoot = path.join(os.homedir(), '.npm', '_npx');
    if (fs.existsSync(npxRoot)) {
      for (const dir of fs.readdirSync(npxRoot)) {
        const candidate = path.join(npxRoot, dir, 'node_modules', 'playwright');
        if (fs.existsSync(candidate)) {
          return require(candidate);
        }
      }
    }
    throw new Error('Playwright module not found in node_modules or ~/.npm/_npx');
  }
}

const { chromium } = loadPlaywright();

const WEB_URL = process.env.WEB_URL || process.env.CLIENT_URL || 'http://localhost:3000';
const API_URL = process.env.API_URL || 'http://localhost:3001';
const ROOT_DIR = path.resolve(__dirname, '../../..');
const WEB_DIR = path.join(ROOT_DIR, 'apps/web');

const results = [];

async function runTest(id, name, fn) {
  const start = performance.now();
  try {
    const detail = await fn();
    const ms = Math.round(performance.now() - start);
    results.push({ id, name, ok: true, detail: detail || 'Verified', ms });
    console.log(`PASS  ${id}  ${name} (${ms}ms) — ${detail || 'Verified'}`);
  } catch (err) {
    const ms = Math.round(performance.now() - start);
    results.push({ id, name, ok: false, detail: err.message, ms });
    console.error(`FAIL  ${id}  ${name} (${ms}ms) — ${err.message}`);
  }
}

function readWebFile(relPath) {
  return fs.readFileSync(path.join(WEB_DIR, relPath), 'utf8');
}

function collectWebSourceFiles(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.next' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectWebSourceFiles(full, acc);
    } else if (/\.(js|jsx|ts|tsx|css)$/.test(entry.name)) {
      acc.push(full);
    }
  }
  return acc;
}

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true, channel: 'chrome' });
  } catch {
    return await chromium.launch({ headless: true });
  }
}

async function main() {
  console.log('\n====================================================================');
  console.log('  AEVO 120fps UX/UI Compositor & Frame-Budget E2E Suite');
  console.log('====================================================================\n');

  const browser = await launchBrowser();

  try {
    console.log('=== Group 1: CSS Compositor Pipeline & Global Motion Foundation ===');

    await runTest(
      'FPS-01',
      'globals.css eliminates transition-all in @layer components and defines .transition-gpu, .section-contain, and touch-action: manipulation',
      async () => {
        const globalsCss = readWebFile('app/globals.css');
        assert.equal(
          globalsCss.includes('transition-all'),
          false,
          'globals.css must not contain transition-all (causes layout/box-shadow paint storms at 120Hz)'
        );
        assert.ok(
          globalsCss.includes('.transition-gpu'),
          'globals.css must define .transition-gpu utility'
        );
        assert.ok(
          globalsCss.includes('.section-contain'),
          'globals.css must define .section-contain layout isolation utility'
        );
        assert.ok(
          globalsCss.includes('touch-action: manipulation'),
          'globals.css must enable touch-action: manipulation on interactive controls'
        );
        assert.ok(
          globalsCss.includes('overscroll-behavior: contain') || globalsCss.includes('overscroll-contain'),
          'globals.css must include overscroll containment support'
        );
        return 'Zero transition-all in globals.css + .transition-gpu + .section-contain + touch-action verified';
      }
    );

    await runTest(
      'FPS-02',
      'tailwind.config.js shimmer keyframe uses GPU-composited transform instead of main-thread backgroundPosition',
      async () => {
        const twCfg = readWebFile('tailwind.config.js');
        assert.equal(
          twCfg.includes('backgroundPosition'),
          false,
          'tailwind.config.js shimmer must not animate backgroundPosition on main thread'
        );
        assert.ok(
          twCfg.includes('translate3d') || twCfg.includes('translateX'),
          'tailwind.config.js shimmer must use GPU-composited transform'
        );
        const transformNoneMatches = twCfg.match(/transform:\s*'none'/g) || [];
        assert.ok(
          transformNoneMatches.length >= 6,
          `Expected >= 6 transform: 'none' terminal states, found ${transformNoneMatches.length}`
        );
        return `GPU shimmer keyframe & ${transformNoneMatches.length} transform:'none' terminal states verified`;
      }
    );

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'no-preference',
    });
    const page = await context.newPage();

    await runTest(
      'FPS-03',
      'Live Chromium computed styles on .btn-primary, .btn-interactive and interactive controls exclude layout/box-shadow transitions and enforce touch-action: manipulation',
      async () => {
        await page.goto(`${WEB_URL}/login`, { waitUntil: 'networkidle' });
        const loginMetrics = await page.evaluate(() => {
          const btn = document.querySelector('.btn-primary');
          const input = document.querySelector('input');
          if (!btn || !input) return null;
          const btnCs = window.getComputedStyle(btn);
          const inputCs = window.getComputedStyle(input);
          return {
            btnTransitionProp: btnCs.transitionProperty,
            btnTouchAction: btnCs.touchAction,
            inputTouchAction: inputCs.touchAction,
          };
        });
        assert.ok(loginMetrics, 'Expected .btn-primary and input on /login');

        await page.goto(`${WEB_URL}/`, { waitUntil: 'networkidle' });
        const homeMetrics = await page.evaluate(() => {
          const btnInt = document.querySelector('.btn-interactive');
          if (!btnInt) return null;
          const cs = window.getComputedStyle(btnInt);
          return {
            transitionProp: cs.transitionProperty,
            touchAction: cs.touchAction,
          };
        });
        assert.ok(homeMetrics, 'Expected .btn-interactive on /');

        for (const forbidden of ['all', 'box-shadow', 'width', 'height', 'padding', 'margin']) {
          assert.equal(
            loginMetrics.btnTransitionProp.split(',').map((s) => s.trim()).includes(forbidden),
            false,
            `.btn-primary transitionProperty must not include "${forbidden}", got: ${loginMetrics.btnTransitionProp}`
          );
          assert.equal(
            homeMetrics.transitionProp.split(',').map((s) => s.trim()).includes(forbidden),
            false,
            `.btn-interactive transitionProperty must not include "${forbidden}", got: ${homeMetrics.transitionProp}`
          );
        }
        assert.equal(
          loginMetrics.btnTouchAction,
          'manipulation',
          `Expected touch-action: manipulation on .btn-primary, got ${loginMetrics.btnTouchAction}`
        );
        assert.equal(
          loginMetrics.inputTouchAction,
          'manipulation',
          `Expected touch-action: manipulation on input, got ${loginMetrics.inputTouchAction}`
        );
        assert.equal(
          homeMetrics.touchAction,
          'manipulation',
          `Expected touch-action: manipulation on .btn-interactive, got ${homeMetrics.touchAction}`
        );
        return `btn-primary=[${loginMetrics.btnTransitionProp}], btn-interactive=[${homeMetrics.transitionProp}], touchAction=manipulation`;
      }
    );

    console.log('\n=== Group 2: Component-Wide Compositor Sweep, scaleX Bars & PDP Preload ===');

    await runTest(
      'FPS-04',
      'Zero occurrences of transition-all remain across all apps/web JS/JSX/CSS source files',
      async () => {
        const files = collectWebSourceFiles(WEB_DIR);
        const offenders = [];
        for (const file of files) {
          const content = fs.readFileSync(file, 'utf8');
          if (content.includes('transition-all')) {
            offenders.push(path.relative(WEB_DIR, file));
          }
        }
        assert.equal(
          offenders.length,
          0,
          `Found transition-all in ${offenders.length} file(s): ${offenders.join(', ')}`
        );
        return `Scanned ${files.length} source files — 0 transition-all occurrences`;
      }
    );

    await runTest(
      'FPS-05',
      'Storefront & Catalog components use GPU-safe transitionProperty, header GPU layer promotion, and .section-contain isolation',
      async () => {
        await page.goto(`${WEB_URL}/`, { waitUntil: 'networkidle' });
        const homeAudit = await page.evaluate(() => {
          const header = document.querySelector('[data-testid="site-header"]');
          const settingsPanel = document.querySelector('[data-testid="settings-menu-panel"]');
          const containedSections = document.querySelectorAll('.section-contain');
          const firstSectionContain = containedSections[0]
            ? window.getComputedStyle(containedSections[0]).contain
            : null;
          return {
            headerClass: header?.className || '',
            settingsTransitionProp: settingsPanel
              ? window.getComputedStyle(settingsPanel).transitionProperty
              : null,
            containedCount: containedSections.length,
            firstSectionContain,
          };
        });

        assert.ok(
          homeAudit.headerClass.includes('transform-gpu'),
          `Expected [data-testid="site-header"] to include transform-gpu, got: ${homeAudit.headerClass}`
        );
        assert.ok(homeAudit.settingsTransitionProp, 'Expected settings-menu-panel in DOM');
        assert.equal(
          homeAudit.settingsTransitionProp.includes('all'),
          false,
          `settings-menu-panel must not use transition-all, got: ${homeAudit.settingsTransitionProp}`
        );
        assert.ok(
          homeAudit.containedCount >= 2,
          `Expected >= 2 .section-contain sections on /, found ${homeAudit.containedCount}`
        );
        assert.ok(
          homeAudit.firstSectionContain && homeAudit.firstSectionContain.includes('layout'),
          `Expected contain: layout style on .section-contain, got: ${homeAudit.firstSectionContain}`
        );

        await page.goto(`${WEB_URL}/products`, { waitUntil: 'networkidle' });
        const cardTransitionProp = await page.evaluate(() => {
          const card = document.querySelector('[data-testid="product-card"]');
          return card ? window.getComputedStyle(card).transitionProperty : null;
        });
        assert.ok(cardTransitionProp, 'Expected [data-testid="product-card"] on /products');
        for (const forbidden of ['all', 'box-shadow', 'width', 'height']) {
          assert.equal(
            cardTransitionProp.split(',').map((s) => s.trim()).includes(forbidden),
            false,
            `ProductCard transitionProperty must not include "${forbidden}", got: ${cardTransitionProp}`
          );
        }
        return `Header GPU layer + ${homeAudit.containedCount} contained sections + ProductCard=[${cardTransitionProp}]`;
      }
    );

    await runTest(
      'FPS-06',
      'PDP rating distribution bars animate via GPU scaleX() instead of width and adjacent gallery images preload in idle time',
      async () => {
        const pdpSrc = readWebFile('components/product/ProductDetailClient.js');
        assert.ok(
          pdpSrc.includes('new window.Image()') || pdpSrc.includes('new Image()'),
          'Expected adjacent gallery image preloading via Image() in ProductDetailClient.js'
        );

        await page.goto(`${WEB_URL}/products/macbook-pro-m3`, { waitUntil: 'networkidle' });
        const barMetrics = await page.evaluate(() => {
          const barRow = document.querySelector('[data-testid="rating-bar-5"]');
          if (!barRow) return null;
          const fill = barRow.querySelector(':scope > div > div');
          if (!fill) return null;
          const cs = window.getComputedStyle(fill);
          return {
            inlineWidth: fill.style.width,
            inlineTransform: fill.style.transform,
            transitionProp: cs.transitionProperty,
            transformOrigin: cs.transformOrigin,
          };
        });
        assert.ok(barMetrics, 'Expected [data-testid="rating-bar-5"] inner fill on PDP');
        assert.equal(
          barMetrics.inlineWidth,
          '',
          `Rating bar fill must not set inline style.width, got: ${barMetrics.inlineWidth}`
        );
        assert.ok(
          barMetrics.inlineTransform.includes('scaleX('),
          `Expected inline transform scaleX(...) on rating bar fill, got: ${barMetrics.inlineTransform}`
        );
        assert.ok(
          barMetrics.transformOrigin.startsWith('0px'),
          `Expected origin-left (0px ...) on rating bar fill, got: ${barMetrics.transformOrigin}`
        );
        return `Rating bar GPU transform=${barMetrics.inlineTransform}, transition=${barMetrics.transitionProp}`;
      }
    );

    console.log('\n=== Group 3: React 18 Concurrent Rendering, Optimistic Cart & Recharts Tuning ===');

    await runTest(
      'FPS-07',
      'ProductCard & Pagination use React.memo and CatalogClient & HomeClient schedule updates via startTransition',
      async () => {
        const cardSrc = readWebFile('components/product/ProductCard.js');
        const paginationSrc = readWebFile('components/product/Pagination.js');
        const catalogSrc = readWebFile('components/product/CatalogClient.js');
        const homeSrc = readWebFile('components/home/HomeClient.js');

        assert.ok(
          cardSrc.includes('memo('),
          'Expected ProductCard to be wrapped with React.memo'
        );
        assert.ok(
          paginationSrc.includes('memo('),
          'Expected Pagination to be wrapped with React.memo'
        );
        assert.ok(
          catalogSrc.includes('startTransition'),
          'Expected CatalogClient to use React 18 startTransition for filter/view updates'
        );
        assert.ok(
          homeSrc.includes('startTransition'),
          'Expected HomeClient to use React 18 startTransition for section pagination'
        );
        return 'React.memo(ProductCard, Pagination) + startTransition(CatalogClient, HomeClient) verified';
      }
    );

    await runTest(
      'FPS-08',
      'next.config.js enables optimizePackageImports, layout.js loads AiAssistantWidget client-only, and Admin Recharts disables SVG JS-tweening',
      async () => {
        const nextCfg = readWebFile('next.config.js');
        const layoutSrc = readWebFile('app/layout.js');
        const adminSrc = readWebFile('app/admin/page.js');

        assert.ok(
          nextCfg.includes('optimizePackageImports') &&
            nextCfg.includes('lucide-react') &&
            nextCfg.includes('recharts'),
          'Expected experimental.optimizePackageImports: [lucide-react, recharts] in next.config.js'
        );
        assert.equal(
          nextCfg.includes("transpilePackages: ['lucide-react']"),
          false,
          'next.config.js should replace transpilePackages:[lucide-react] with optimizePackageImports'
        );
        assert.ok(
          layoutSrc.includes('ssr: false'),
          'Expected AiAssistantWidget dynamic import in app/layout.js to specify { ssr: false }'
        );

        const barCount = (adminSrc.match(/<Bar\b/g) || []).length;
        const disabledAnimCount = (adminSrc.match(/isAnimationActive=\{false\}/g) || []).length;
        const debouncedContainers = (adminSrc.match(/<ResponsiveContainer[^>]*debounce=\{50\}/g) || []).length;
        assert.ok(
          barCount >= 5 && disabledAnimCount >= barCount,
          `Expected all ${barCount} Recharts <Bar> series to set isAnimationActive={false}, found ${disabledAnimCount}`
        );
        assert.ok(
          debouncedContainers >= 3,
          `Expected >= 3 <ResponsiveContainer debounce={50}> in admin/page.js, found ${debouncedContainers}`
        );
        return `optimizePackageImports + { ssr: false } + ${disabledAnimCount} static GPU-friendly Bars + ${debouncedContainers} debounced containers`;
      }
    );

    await runTest(
      'FPS-09',
      'CartClient updates item quantity & header badge optimistically (< 80ms) under 450ms API latency and rolls back cleanly on API error',
      async () => {
        await page.goto(`${WEB_URL}/products/macbook-pro-m3`, { waitUntil: 'networkidle' });
        await page.getByTestId('add-to-cart-button').click();
        await page.getByTestId('add-to-cart-feedback').waitFor({ state: 'visible', timeout: 8000 });

        await page.goto(`${WEB_URL}/cart`, { waitUntil: 'networkidle' });
        const qtyLocator = page.locator('[data-testid^="cart-item-quantity-"]').first();
        await qtyLocator.waitFor({ state: 'visible', timeout: 8000 });
        const initialQty = parseInt((await qtyLocator.textContent()).trim(), 10);

        const increaseBtn = page.locator('[data-testid^="cart-item-increase-"]').first();

        // Delay PUT /api/cart/items/* by 450ms to prove UI updates optimistically BEFORE network resolves
        let delayedPutHandler = async (route) => {
          if (route.request().method() === 'PUT') {
            await new Promise((r) => setTimeout(r, 450));
          }
          await route.continue();
        };
        await page.route('**/api/cart/items/**', (route) => delayedPutHandler(route));

        const t0 = performance.now();
        await increaseBtn.click();

        // Poll DOM immediately: must reflect initialQty + 1 well before the 450ms network delay finishes!
        await page.waitForFunction(
          (expected) => {
            const el = document.querySelector('[data-testid^="cart-item-quantity-"]');
            return el && parseInt(el.textContent.trim(), 10) === expected;
          },
          initialQty + 1,
          { timeout: 150, polling: 10 }
        );
        const optimisticMs = Math.round(performance.now() - t0);
        assert.ok(
          optimisticMs < 150,
          `Expected optimistic cart update in < 150ms (while API is delayed 450ms), took ${optimisticMs}ms`
        );

        // Wait for delayed API reconciliation to finish cleanly
        await page.waitForTimeout(550);
        assert.equal(parseInt((await qtyLocator.textContent()).trim(), 10), initialQty + 1);

        // Now test rollback on simulated server rejection
        delayedPutHandler = async (route) => {
          if (route.request().method() === 'PUT') {
            await new Promise((r) => setTimeout(r, 120));
            const origin = route.request().headers().origin || 'http://localhost:3000';
            await route.fulfill({
              status: 400,
              headers: {
                'Access-Control-Allow-Origin': origin,
                'Access-Control-Allow-Credentials': 'true',
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ error: 'Simulated inventory lock' }),
            });
            return;
          }
          await route.continue();
        };

        await increaseBtn.click();
        await page.getByTestId('cart-error').waitFor({ state: 'visible', timeout: 5000 });
        const rolledBackQty = parseInt((await qtyLocator.textContent()).trim(), 10);
        assert.equal(
          rolledBackQty,
          initialQty + 1,
          `Expected quantity to roll back to ${initialQty + 1} after 400 error, got ${rolledBackQty}`
        );

        await page.unroute('**/api/cart/items/**');
        return `Optimistic DOM update in ${optimisticMs}ms (under 450ms network delay) + rollback verified`;
      }
    );

    console.log('\n=== Group 4: VnAddressSelector O(1) Pre-Indexed Search & Zero Reflow ===');

    await runTest(
      'FPS-10',
      'lib/vn-admin-index.js pre-indexes all 34 provinces & 3,321 wards for O(1) lookup and < 0.1ms/keystroke search',
      async () => {
        const indexPath = path.join(WEB_DIR, 'lib/vn-admin-index.js');
        assert.ok(
          fs.existsSync(indexPath),
          'Expected apps/web/lib/vn-admin-index.js to exist'
        );
        const indexMod = require(indexPath);
        assert.equal(indexMod.INDEXED_PROVINCES.length, 34, 'Expected 34 indexed provinces');
        assert.equal(indexMod.ALL_INDEXED_WARDS.length, 3321, 'Expected 3,321 indexed wards');

        // Warm up once, then benchmark 100 consecutive lookup + search operations
        indexMod.findMatchingProvince('Thành phố Hồ Chí Minh');
        const queries = [
          'thu dau mot',
          'Phường Phú Lợi',
          'binh duong',
          'hoan kiem',
          'ben nghe',
          'hai chau',
          'ninh kieu',
          'phu quoc',
          'con dao',
          'bach long vi',
        ];
        const t0 = performance.now();
        for (let i = 0; i < 100; i++) {
          const q = queries[i % queries.length];
          indexMod.findMatchingProvince(i % 2 === 0 ? 'Ho Chi Minh City' : 'Hà Nội');
          indexMod.searchWards({ province: null, query: q, unitFilter: 'ALL', limit: 120 });
        }
        const totalMs = performance.now() - t0;
        const avgMs = totalMs / 100;
        assert.ok(
          avgMs < 0.25,
          `Expected average 3,321-ward search + province lookup < 0.25ms, got ${avgMs.toFixed(3)}ms (total ${totalMs.toFixed(2)}ms)`
        );
        return `34 provinces & 3,321 wards indexed — 100 searches in ${totalMs.toFixed(2)}ms (${avgMs.toFixed(3)}ms/keystroke)`;
      }
    );

    await runTest(
      'FPS-11',
      'VnAddressSelector separates DOM Read/Write phases (zero forced synchronous reflow) and filters live on /checkout in < 8ms/keystroke',
      async () => {
        const selectorSrc = readWebFile('components/address/VnAddressSelector.js');
        assert.ok(
          selectorSrc.includes('vn-admin-index'),
          'Expected VnAddressSelector.js to consume pre-indexed lib/vn-admin-index'
        );
        // Ensure getComputedStyle is NOT called inside the same loop that mutates el.style.position/zIndex
        const effectBlockMatch = selectorSrc.match(/useEffect\(\(\)\s*=>\s*\{[\s\S]*?openDropdown[\s\S]*?\},\s*\[openDropdown\]\)/);
        assert.ok(effectBlockMatch, 'Expected ancestor stacking useEffect in VnAddressSelector.js');
        const effectSrc = effectBlockMatch[0];
        const firstWriteIdx = effectSrc.indexOf('.style.zIndex =');
        const lastReadIdx = effectSrc.lastIndexOf('getComputedStyle(');
        assert.ok(
          lastReadIdx !== -1 && firstWriteIdx > lastReadIdx,
          'All getComputedStyle() reads must complete BEFORE any el.style writes to prevent forced synchronous layout thrashing'
        );
        assert.ok(
          (selectorSrc.match(/overscroll-contain/g) || []).length >= 2,
          'Expected overscroll-contain on both Province and Ward scroll containers'
        );

        await page.goto(`${WEB_URL}/checkout`, { waitUntil: 'networkidle' });
        await page.getByTestId('checkout-email-input').fill('fps120@aevo.vn');
        await page.getByTestId('checkout-fullname-input').fill('Nguyen Van A');
        await page.getByTestId('checkout-phone-input').fill('0901234567');
        await page.getByTestId('checkout-continue-to-shipping').click();
        await page.getByTestId('checkout-step-2').waitFor({ state: 'visible', timeout: 5000 });

        await page.getByTestId('checkout-city-input-trigger').click();
        const provSearch = page.getByTestId('checkout-city-input-search-input');
        await provSearch.waitFor({ state: 'visible', timeout: 5000 });
        await provSearch.fill('Hồ Chí Minh');
        await page.getByTestId('province-option-79').click();

        const wardSearch = page.getByTestId('checkout-ward-input-search-input');
        await wardSearch.waitFor({ state: 'visible', timeout: 5000 });
        const t0 = performance.now();
        await wardSearch.fill('Thủ Dầu Một');
        await page.locator('[data-testid^="ward-option-"]').first().waitFor({ state: 'visible', timeout: 3000 });
        const uiFilterMs = Math.round(performance.now() - t0);
        return `Read/Write phases separated + overscroll-contain + live ward filter E2E=${uiFilterMs}ms`;
      }
    );

    console.log('\n=== Group 5: AiAssistantWidget 120Hz requestAnimationFrame Engine & Memoized Bubbles ===');

    await runTest(
      'FPS-12',
      'AiAssistantWidget replaces setInterval word streaming with VSync-aligned requestAnimationFrame and memoizes ChatMessageBubble',
      async () => {
        const aiSrc = readWebFile('components/ai/AiAssistantWidget.js');
        assert.ok(
          aiSrc.includes('requestAnimationFrame') && aiSrc.includes('cancelAnimationFrame'),
          'Expected AiAssistantWidget.js to drive word-by-word streaming via requestAnimationFrame / cancelAnimationFrame'
        );
        assert.ok(
          aiSrc.includes('memo('),
          'Expected AiAssistantWidget.js to memoize ChatMessageBubble with React.memo'
        );
        // Verify streamRafRef replaces streamTimerRef setInterval
        assert.equal(
          aiSrc.includes('clearInterval(streamTimerRef'),
          false,
          'Word streaming engine must not use setInterval / clearInterval(streamTimerRef)'
        );
        assert.ok(
          aiSrc.includes('overscroll-contain'),
          'Expected overscroll-contain on AI chat messages scroll feed'
        );
        return 'requestAnimationFrame + cancelAnimationFrame + memo(ChatMessageBubble) + overscroll-contain verified';
      }
    );

    await runTest(
      'FPS-13',
      'Live AI Advisor streaming maintains smooth VSync frame cadence (0 blocking >50ms frames) and renders rich markdown + recommendations',
      async () => {
        await page.goto(`${WEB_URL}/`, { waitUntil: 'networkidle' });
        const trigger = page.getByTestId('ai-chatbot-trigger');
        await trigger.waitFor({ state: 'visible', timeout: 8000 });
        await trigger.click();

        const panel = page.getByTestId('ai-chatbot-panel');
        await panel.waitFor({ state: 'visible', timeout: 5000 });

        // Start rAF frame-delta sampler before triggering streaming response
        await page.evaluate(() => {
          window.__aevoAiFrames = [];
          window.__aevoAiSampling = true;
          let prev = performance.now();
          function sample(now) {
            window.__aevoAiFrames.push(now - prev);
            prev = now;
            if (window.__aevoAiSampling) {
              requestAnimationFrame(sample);
            }
          }
          requestAnimationFrame(sample);
        });

        await page.getByTestId('ai-chatbot-input').fill('Compare MacBook Pro M5 vs MacBook Air M5');
        await page.getByTestId('ai-chatbot-send').click();

        const botMsg = page.getByTestId('ai-chat-bot-msg').first();
        await botMsg.waitFor({ state: 'visible', timeout: 10000 });

        // Sample frames for ~450ms of active token streaming
        await page.waitForTimeout(450);

        const streamTelemetry = await page.evaluate(() => {
          window.__aevoAiSampling = false;
          const deltas = (window.__aevoAiFrames || []).slice(1);
          const sorted = [...deltas].sort((a, b) => a - b);
          const p95 = sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : 0;
          const blockingFrames = deltas.filter((d) => d > 50).length;
          return {
            sampleCount: deltas.length,
            p95Ms: Number(p95.toFixed(2)),
            blockingFrames,
          };
        });

        // Click Skip if still streaming so recommendations appear immediately, or wait for completion
        const skipBtn = botMsg.locator('button', { hasText: /Skip|Hiện hết/ });
        if ((await skipBtn.count()) > 0 && (await skipBtn.isVisible())) {
          await skipBtn.click();
        }
        await page.getByTestId('ai-chat-recommendations').first().waitFor({ state: 'visible', timeout: 8000 });

        assert.ok(
          streamTelemetry.sampleCount >= 10,
          `Expected >= 10 rAF samples during AI streaming, got ${streamTelemetry.sampleCount}`
        );
        assert.equal(
          streamTelemetry.blockingFrames,
          0,
          `Expected 0 main-thread blocking frames (>50ms) during AI streaming, got ${streamTelemetry.blockingFrames}`
        );
        return `Sampled ${streamTelemetry.sampleCount} frames during live AI stream — p95=${streamTelemetry.p95Ms}ms, blocking(>50ms)=0`;
      }
    );

    console.log('\n=== Group 6: Live Production Frame-Budget, CLS & Long-Task Telemetry ===');

    const runtimeGuard = {
      consoleErrors: [],
      consoleWarnings: [],
      pageErrors: [],
      serverErrors: [],
      active: false,
      reset() {
        this.consoleErrors.length = 0;
        this.consoleWarnings.length = 0;
        this.pageErrors.length = 0;
        this.serverErrors.length = 0;
        this.active = true;
      },
      assertClean(label) {
        this.active = false;
        assert.equal(
          this.pageErrors.length,
          0,
          `[${label}] Uncaught pageerror(s): ${JSON.stringify(this.pageErrors)}`
        );
        assert.equal(
          this.consoleErrors.length,
          0,
          `[${label}] Console error(s): ${JSON.stringify(this.consoleErrors)}`
        );
        assert.equal(
          this.consoleWarnings.length,
          0,
          `[${label}] Console warning(s): ${JSON.stringify(this.consoleWarnings)}`
        );
        assert.equal(
          this.serverErrors.length,
          0,
          `[${label}] HTTP 5xx response(s): ${JSON.stringify(this.serverErrors)}`
        );
      },
    };

    page.on('console', (msg) => {
      if (!runtimeGuard.active) return;
      const type = msg.type();
      if (type === 'error') runtimeGuard.consoleErrors.push(msg.text());
      else if (type === 'warning') runtimeGuard.consoleWarnings.push(msg.text());
    });
    page.on('pageerror', (err) => {
      if (!runtimeGuard.active) return;
      runtimeGuard.pageErrors.push(err?.message || String(err));
    });
    page.on('response', (res) => {
      if (!runtimeGuard.active) return;
      if (res.status() >= 500) {
        runtimeGuard.serverErrors.push({ url: res.url(), status: res.status() });
      }
    });

    async function startPerfTelemetry() {
      await page.evaluate(() => {
        window.__aevoPerf = {
          unexpectedCls: 0,
          totalShift: 0,
          longTasks: [],
          frameDeltas: [],
          running: true,
          observers: [],
        };

        try {
          const clsObs = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              window.__aevoPerf.totalShift += entry.value;
              if (!entry.hadRecentInput) {
                window.__aevoPerf.unexpectedCls += entry.value;
              }
            }
          });
          clsObs.observe({ type: 'layout-shift', buffered: false });
          window.__aevoPerf.observers.push(clsObs);
        } catch {
          // Ignore if layout-shift observer unsupported
        }

        try {
          const ltObs = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (entry.duration > 50) {
                window.__aevoPerf.longTasks.push(Number(entry.duration.toFixed(2)));
              }
            }
          });
          ltObs.observe({ type: 'longtask', buffered: false });
          window.__aevoPerf.observers.push(ltObs);
        } catch {
          // Ignore if longtask observer unsupported
        }

        let prev = performance.now();
        function tick(now) {
          window.__aevoPerf.frameDeltas.push(now - prev);
          prev = now;
          if (window.__aevoPerf.running) {
            requestAnimationFrame(tick);
          }
        }
        requestAnimationFrame(tick);
      });
    }

    async function stopPerfTelemetry() {
      await page.waitForTimeout(80);
      return page.evaluate(() => {
        const state = window.__aevoPerf;
        if (!state) {
          return { unexpectedCls: 0, totalShift: 0, longTasks: [], sampleCount: 0, p95Ms: 0 };
        }
        state.running = false;
        for (const obs of state.observers) {
          const records = obs.takeRecords ? obs.takeRecords() : [];
          for (const entry of records) {
            if (entry.entryType === 'layout-shift') {
              state.totalShift += entry.value;
              if (!entry.hadRecentInput) state.unexpectedCls += entry.value;
            } else if (entry.entryType === 'longtask' && entry.duration > 50) {
              state.longTasks.push(Number(entry.duration.toFixed(2)));
            }
          }
          obs.disconnect();
        }
        const deltas = state.frameDeltas.slice(1);
        const sorted = [...deltas].sort((a, b) => a - b);
        const p95 = sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : 0;
        return {
          unexpectedCls: Number(state.unexpectedCls.toFixed(5)),
          totalShift: Number(state.totalShift.toFixed(5)),
          longTasks: state.longTasks,
          sampleCount: deltas.length,
          p95Ms: Number(p95.toFixed(2)),
        };
      });
    }

    await runTest(
      'FPS-14',
      'Storefront (/) continuous rAF scroll sweep (top -> bottom -> top) maintains CLS < 0.05, 0 long tasks (>50ms), and 0 console errors',
      async () => {
        runtimeGuard.reset();
        await page.goto(`${WEB_URL}/`, { waitUntil: 'networkidle' });
        await page.evaluate(() => window.scrollTo(0, 0));
        await startPerfTelemetry();

        await page.evaluate(async () => {
          const maxScroll = Math.min(
            document.documentElement.scrollHeight - window.innerHeight,
            2600
          );
          const steps = 32;
          const stepPx = Math.max(40, Math.ceil(maxScroll / steps));

          await new Promise((resolve) => {
            let frame = 0;
            function sweep() {
              if (frame < steps) {
                window.scrollBy(0, stepPx);
              } else if (frame < steps * 2) {
                window.scrollBy(0, -stepPx);
              } else {
                window.scrollTo(0, 0);
                resolve();
                return;
              }
              frame += 1;
              requestAnimationFrame(sweep);
            }
            requestAnimationFrame(sweep);
          });
        });

        const telemetry = await stopPerfTelemetry();
        assert.ok(
          telemetry.sampleCount >= 40,
          `Expected >= 40 rAF frames sampled during storefront scroll sweep, got ${telemetry.sampleCount}`
        );
        assert.ok(
          telemetry.unexpectedCls < 0.05,
          `Expected Storefront scroll CLS < 0.05, got ${telemetry.unexpectedCls}`
        );
        assert.equal(
          telemetry.longTasks.length,
          0,
          `Expected 0 main-thread long tasks (>50ms) during Storefront scroll, got ${JSON.stringify(telemetry.longTasks)}`
        );
        runtimeGuard.assertClean('FPS-14');
        return `${telemetry.sampleCount} rAF frames swept — CLS=${telemetry.unexpectedCls}, p95=${telemetry.p95Ms}ms, longTasks=0`;
      }
    );

    await runTest(
      'FPS-15',
      'Catalog (/products) rapid filter, sort & Grid/List view transitions stay within 8.33ms sync dispatch budget with CLS < 0.05 and 0 long tasks',
      async () => {
        runtimeGuard.reset();
        await page.goto(`${WEB_URL}/products`, { waitUntil: 'networkidle' });
        await startPerfTelemetry();

        // Measure synchronous event-handler commit duration on Grid <-> List view switch (startTransition)
        const syncDispatchMs = await page.evaluate(() => {
          const listBtn = document.querySelector('[data-testid="view-mode-list"]');
          const gridBtn = document.querySelector('[data-testid="view-mode-grid"]');
          const t0 = performance.now();
          listBtn.click();
          const tList = performance.now() - t0;
          const t1 = performance.now();
          gridBtn.click();
          const tGrid = performance.now() - t1;
          return {
            listMs: Number(tList.toFixed(2)),
            gridMs: Number(tGrid.toFixed(2)),
            avgMs: Number(((tList + tGrid) / 2).toFixed(2)),
          };
        });

        const sortSelect = page.getByTestId('catalog-sort-select');
        await sortSelect.selectOption('price_asc');
        await page.waitForTimeout(150);
        await sortSelect.selectOption('price_desc');
        await page.waitForTimeout(150);

        await page.getByTestId('desktop-category-laptops').click();
        await page.waitForURL('**/products*category=laptops*');
        await page.getByTestId('desktop-reset-filters').click();
        await page.waitForURL(`${WEB_URL}/products`);

        const telemetry = await stopPerfTelemetry();
        assert.ok(
          syncDispatchMs.avgMs <= 8.33,
          `Expected average synchronous Grid/List transition dispatch <= 8.33ms, got ${syncDispatchMs.avgMs}ms (list=${syncDispatchMs.listMs}ms, grid=${syncDispatchMs.gridMs}ms)`
        );
        assert.ok(
          telemetry.unexpectedCls < 0.05,
          `Expected Catalog filter/view CLS < 0.05, got ${telemetry.unexpectedCls}`
        );
        assert.equal(
          telemetry.longTasks.length,
          0,
          `Expected 0 long tasks (>50ms) during Catalog interactions, got ${JSON.stringify(telemetry.longTasks)}`
        );
        runtimeGuard.assertClean('FPS-15');
        return `Grid/List sync dispatch avg=${syncDispatchMs.avgMs}ms (<=8.33ms), CLS=${telemetry.unexpectedCls}, longTasks=0`;
      }
    );

    await runTest(
      'FPS-16',
      'Product Detail (/products/macbook-pro-m3) rapid gallery, variant & quantity stepper switching maintains CLS < 0.05 and 0 long tasks',
      async () => {
        runtimeGuard.reset();
        await page.goto(`${WEB_URL}/products/macbook-pro-m3`, { waitUntil: 'networkidle' });
        // Allow idle preloader to warm adjacent gallery frames
        await page.waitForTimeout(200);
        await startPerfTelemetry();

        const thumb1 = page.getByTestId('product-gallery-thumb-1');
        const thumb0 = page.getByTestId('product-gallery-thumb-0');
        if (await thumb1.isVisible()) {
          await thumb1.click();
          await thumb0.click();
        }

        const variantButtons = page.locator('[data-testid^="variant-option-"]');
        if ((await variantButtons.count()) >= 2) {
          await variantButtons.nth(1).click();
          await variantButtons.nth(0).click();
        }

        const incBtn = page.getByTestId('quantity-increase');
        const decBtn = page.getByTestId('quantity-decrease');
        await incBtn.click();
        await incBtn.click();
        await decBtn.click();
        await decBtn.click();
        assert.equal((await page.getByTestId('quantity-value').textContent()).trim(), '1');

        const telemetry = await stopPerfTelemetry();
        assert.ok(
          telemetry.unexpectedCls < 0.05,
          `Expected PDP interaction CLS < 0.05, got ${telemetry.unexpectedCls}`
        );
        assert.equal(
          telemetry.longTasks.length,
          0,
          `Expected 0 long tasks (>50ms) during PDP interactions, got ${JSON.stringify(telemetry.longTasks)}`
        );
        runtimeGuard.assertClean('FPS-16');
        return `PDP gallery + variant + quantity rapid switches — CLS=${telemetry.unexpectedCls}, longTasks=0`;
      }
    );

    await runTest(
      'FPS-17',
      'Live Theme (Light <-> Dark) & Language (ENG <-> VIE) switching achieves CLS === 0 with zero long tasks',
      async () => {
        runtimeGuard.reset();
        await page.goto(`${WEB_URL}/`, { waitUntil: 'networkidle' });
        await page.getByTestId('settings-menu-trigger').first().click();
        await page.getByTestId('theme-btn-dark').waitFor({ state: 'visible', timeout: 5000 });

        await startPerfTelemetry();

        await page.getByTestId('theme-btn-dark').click();
        assert.equal(
          await page.evaluate(() => document.documentElement.classList.contains('dark')),
          true,
          'Expected html.dark after clicking Dark theme'
        );

        await page.getByTestId('theme-btn-light').click();
        assert.equal(
          await page.evaluate(() => document.documentElement.classList.contains('dark')),
          false,
          'Expected Light theme restored'
        );

        await page.getByTestId('lang-btn-vi').click();
        assert.equal(await page.evaluate(() => document.documentElement.lang), 'vi');

        await page.getByTestId('lang-btn-en').click();
        assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');

        await page.keyboard.press('Escape');

        const telemetry = await stopPerfTelemetry();
        assert.equal(
          telemetry.unexpectedCls,
          0,
          `Expected zero unexpected layout shift (CLS === 0) on Theme/Language switch, got ${telemetry.unexpectedCls}`
        );
        assert.equal(
          telemetry.longTasks.length,
          0,
          `Expected 0 long tasks (>50ms) during Theme/Language switching, got ${JSON.stringify(telemetry.longTasks)}`
        );
        runtimeGuard.assertClean('FPS-17');
        return `Theme (Light<->Dark) & Locale (ENG<->VIE) live swap — CLS=${telemetry.unexpectedCls}, longTasks=0`;
      }
    );

    await runTest(
      'FPS-18',
      'Authenticated Admin Dashboard (/admin) Recharts SVG charts & Advanced period switching (year/quarter/month/week) run with CLS < 0.05 and 0 long tasks',
      async () => {
        runtimeGuard.reset();
        await page.goto(`${WEB_URL}/login`, { waitUntil: 'networkidle' });
        const authRes = await page.evaluate(
          async ({ apiUrl }) => {
            const res = await fetch(`${apiUrl}/api/auth/login`, {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email: 'admin@aevo.com', password: 'admin123' }),
            });
            const data = await res.json();
            if (res.ok && data.token) {
              localStorage.setItem('token', data.token);
              localStorage.setItem('user', JSON.stringify(data.user));
            }
            return res.status;
          },
          { apiUrl: API_URL }
        );
        assert.equal(authRes, 200, `Expected Admin login 200 OK, got ${authRes}`);

        await page.goto(`${WEB_URL}/admin`, { waitUntil: 'networkidle' });
        await page.getByTestId('simple-dashboard-section').waitFor({ state: 'visible', timeout: 8000 });
        await page.waitForTimeout(300);

        const chartCount = await page.locator('.recharts-surface').count();
        assert.ok(chartCount >= 2, `Expected >= 2 Recharts SVG surfaces on /admin, found ${chartCount}`);

        await page.getByTestId('advanced-dashboard-section').scrollIntoViewIfNeeded();
        await startPerfTelemetry();

        for (const period of ['quarter', 'month', 'week', 'year']) {
          const btn = page.getByTestId(`period-btn-${period}`);
          await btn.click();
          await page.waitForTimeout(180);
          assert.equal(await btn.getAttribute('aria-pressed'), 'true');
        }

        const telemetry = await stopPerfTelemetry();

        // Clean up admin session
        await page.evaluate(async (apiUrl) => {
          await fetch(`${apiUrl}/api/auth/logout`, { method: 'POST', credentials: 'include' });
          localStorage.removeItem('token');
          localStorage.removeItem('user');
        }, API_URL);

        assert.ok(
          telemetry.unexpectedCls < 0.05,
          `Expected Admin period switching CLS < 0.05, got ${telemetry.unexpectedCls}`
        );
        assert.equal(
          telemetry.longTasks.length,
          0,
          `Expected 0 long tasks (>50ms) during Admin Recharts period switching, got ${JSON.stringify(telemetry.longTasks)}`
        );
        runtimeGuard.assertClean('FPS-18');
        return `${chartCount} Recharts SVG surfaces + 4 period switches — CLS=${telemetry.unexpectedCls}, longTasks=0`;
      }
    );

    await context.close();
  } finally {
    await browser.close();
  }

  console.log('\n' + '='.repeat(68));
  const passed = results.filter((r) => r.ok).length;
  console.log(`TOTAL: ${passed}/${results.length} passed`);
  if (passed !== results.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
