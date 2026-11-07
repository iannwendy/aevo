/**
 * Comprehensive 120fps UX/UI Smoothness, Compositor Pipeline & Frame-Budget E2E Suite
 *
 * Verifies:
 *   Group 1: CSS Compositor Pipeline & Global Motion Foundation (FPS-01 .. FPS-03)
 *   (Expanded incrementally across Steps 2 .. 6 following strict TDD)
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
