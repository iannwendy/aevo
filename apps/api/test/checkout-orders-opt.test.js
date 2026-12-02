/**
 * Mục 6 — Cart, 5-Step Checkout Modularization, Discount/Loyalty & Inventory/ES Sync Suite
 *
 * Covers:
 * 1. ORD-OPT-01: orders.service.js + orders.routes.js batches directItems variant hydration into
 *    1 prisma.productVariant.findMany query (0 N+1 findUnique loops), syncs affected productIds
 *    to Elasticsearch + evicts storefront/PDP cache on order create & cancel, and verifies exact
 *    pricing/tax/shipping/loyalty calculation parity.
 * 2. ORD-OPT-02: cart.routes.js avoids redundant cartItem.findFirst on POST /items and avoids
 *    redundant 4-table cart.findUnique re-fetch on DELETE /, projecting primary image cleanly.
 * 3. ORD-OPT-03: CheckoutClient.js modularizes into CheckoutSteps.js + CheckoutOrderSummary.js,
 *    skips duplicate client profile/cart fetches when SSR initialUser/initialCart are hydrated,
 *    and preserves 100% of COMP-07/09/15/16/17, DM-12/13, FPS-09 & ANIM-05 invariants.
 */
process.env.DISABLE_REDIS = process.env.DISABLE_REDIS || 'true';
const test = require('node:test');
test.after(async () => {
  const eventBusMod = require.cache[require.resolve('../src/utils/eventBus')]?.exports;
  if (eventBusMod?.closeEventBus) await eventBusMod.closeEventBus();
  const redisMod = require.cache[require.resolve('../src/utils/redis')]?.exports;
  if (redisMod?.closeRedis) await redisMod.closeRedis();
});
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');

const ROOT_DIR = path.resolve(__dirname, '../../..');
const API_DIR = path.join(ROOT_DIR, 'apps/api');
const WEB_DIR = path.join(ROOT_DIR, 'apps/web');

function startEphemeralServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('ORD-OPT-01: orders.service.js batches directItems variant lookup (0 N+1), syncs Elasticsearch + cache on create & cancel, and computes exact totals', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const ordersServicePath = path.join(API_DIR, 'src/modules/orders/orders.service.js');
  assert.equal(
    fs.existsSync(ordersServicePath),
    true,
    'Expected apps/api/src/modules/orders/orders.service.js to exist'
  );

  const ordersService = require('../src/modules/orders/orders.service');
  assert.equal(typeof ordersService.calculateCheckoutTotals, 'function');

  // Verify exact financial formula:
  // subtotal = 15,000,000; 10% coupon -> discount=1,500,000 -> afterDiscount=13,500,000 (<20M -> express=50,000)
  // tax = 1,350,000; 100 loyalty pts -> 100,000 VND; total = 13,500,000 + 50,000 + 1,350,000 - 100,000 = 14,800,000
  // earnedPoints = floor(14,800,000 / 10,000) = 1,480
  const calc = ordersService.calculateCheckoutTotals({
    subtotal: 15000000,
    discountAmount: 1500000,
    pointsToRedeem: 100,
    shippingMethod: 'express',
  });
  assert.equal(calc.afterDiscount, 13500000);
  assert.equal(calc.shippingFee, 50000);
  assert.equal(calc.taxAmount, 1350000);
  assert.equal(calc.loyaltyDiscount, 100000);
  assert.equal(calc.totalAmount, 14800000);
  assert.equal(calc.pointsToEarn, 1480);

  const prisma = require('../src/utils/prisma');
  const authMod = require('../src/middleware/auth');
  const esMod = require('../src/utils/elasticsearch');

  const origCartFindUnique = prisma.cart.findUnique;
  const origVariantFindUnique = prisma.productVariant.findUnique;
  const origVariantFindMany = prisma.productVariant.findMany;
  const origUserFindUnique = prisma.user.findUnique;
  const origOrderFindUnique = prisma.order.findUnique;
  const origTransaction = prisma.$transaction;
  const origSyncEs = esMod.syncSingleProductToElasticsearch;

  let variantFindUniqueCalls = 0;
  let variantFindManyCalls = 0;
  const esSyncedProductIds = [];

  esMod.syncSingleProductToElasticsearch = async (pid) => {
    esSyncedProductIds.push(pid);
    return true;
  };

  prisma.cart.findUnique = async () => null;
  prisma.productVariant.findUnique = async () => {
    variantFindUniqueCalls += 1;
    throw new Error('directItems must NOT call N+1 prisma.productVariant.findUnique');
  };
  prisma.productVariant.findMany = async ({ where }) => {
    variantFindManyCalls += 1;
    const ids = where?.id?.in || [];
    return ids.map((id, idx) => ({
      id,
      productId: `prod_${idx + 1}`,
      name: `Config ${idx + 1}`,
      sku: `SKU-${idx + 1}`,
      price: 10000000,
      inventory: 10,
      isActive: true,
      product: { id: `prod_${idx + 1}`, name: `Hardware ${idx + 1}`, isActive: true },
    }));
  };

  prisma.user.findUnique = async ({ where }) => {
    if (where.id === 'u_admin') {
      return {
        id: 'u_admin',
        email: 'admin@aevo.com',
        fullName: 'AEVO Admin',
        role: 'ADMIN',
        isActive: true,
        loyaltyPoints: 500,
      };
    }
    return null;
  };
  await authMod.invalidateAuthUserCache('u_admin');

  prisma.$transaction = async (fn) => {
    const tx = {
      productVariant: { updateMany: async () => ({ count: 1 }) },
      discount: { updateMany: async () => ({ count: 1 }) },
      user: {
        findUnique: async () => ({ id: 'u_admin', loyaltyPoints: 500 }),
        update: async () => ({}),
        updateMany: async () => ({ count: 1 }),
      },
      address: {
        count: async () => 0,
        create: async () => ({ id: 'addr_1' }),
      },
      order: {
        create: async ({ data }) => ({
          id: 'ord_1',
          orderNumber: data.orderNumber,
          userId: 'u_admin',
          status: 'PENDING',
          subtotal: data.subtotal,
          shippingFee: data.shippingFee,
          discountAmount: data.discountAmount,
          taxAmount: data.taxAmount,
          totalAmount: data.totalAmount,
          usedLoyaltyPoints: 0,
          items: [
            { id: 'oi_1', productId: 'prod_1', variantId: 'v_1', price: 10000000, quantity: 1 },
            { id: 'oi_2', productId: 'prod_2', variantId: 'v_2', price: 10000000, quantity: 1 },
          ],
        }),
        update: async ({ data }) => ({
          id: 'ord_1',
          orderNumber: 'AEVO-TEST1',
          userId: 'u_admin',
          status: data.status,
          totalAmount: 22000000,
          usedLoyaltyPoints: 0,
          items: [
            { id: 'oi_1', productId: 'prod_1', variantId: 'v_1', price: 10000000, quantity: 1 },
            { id: 'oi_2', productId: 'prod_2', variantId: 'v_2', price: 10000000, quantity: 1 },
          ],
        }),
      },
      payment: { create: async () => ({}) },
      loyaltyTransaction: {
        create: async () => ({}),
        findMany: async () => [],
      },
      cartItem: { deleteMany: async () => ({}) },
    };
    return fn(tx);
  };

  prisma.order.findUnique = async () => ({
    id: 'ord_1',
    orderNumber: 'AEVO-TEST1',
    userId: 'u_admin',
    status: 'PENDING',
    discountCodeId: null,
    usedLoyaltyPoints: 0,
    items: [
      { id: 'oi_1', productId: 'prod_1', variantId: 'v_1', quantity: 1 },
      { id: 'oi_2', productId: 'prod_2', variantId: 'v_2', quantity: 1 },
    ],
  });

  delete require.cache[require.resolve('../src/modules/orders/orders.routes')];
  const ordersRoutes = require('../src/modules/orders/orders.routes');
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/orders', ordersRoutes);
  const srv = await startEphemeralServer(app);

  const adminToken = jwt.sign({ id: 'u_admin', role: 'ADMIN' }, process.env.JWT_SECRET, {
    expiresIn: '15m',
  });

  try {
    // 1. POST /api/orders with 3 distinct directItems -> 1 batched findMany, 0 findUnique, ES synced
    const createRes = await fetch(`${srv.url}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        shippingAddress: {
          fullName: 'AEVO Admin',
          phone: '0901234567',
          address: '123 Nguyen Hue',
          ward: 'Phường Bến Nghé',
          city: 'Thành phố Hồ Chí Minh',
        },
        paymentMethod: 'cod',
        shippingMethod: 'standard',
        items: [
          { variantId: 'v_1', quantity: 1 },
          { variantId: 'v_2', quantity: 2 },
          { variantId: 'v_3', quantity: 1 },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    assert.equal(variantFindUniqueCalls, 0, 'Expected 0 N+1 findUnique calls on directItems');
    assert.equal(variantFindManyCalls, 1, 'Expected 1 batched findMany call on directItems');
    assert.deepEqual(
      [...esSyncedProductIds].sort(),
      ['prod_1', 'prod_2', 'prod_3'],
      'Expected all ordered productIds to sync inventory to Elasticsearch'
    );

    // 2. PUT /api/orders/:id/status -> CANCELLED syncs restored inventory to Elasticsearch
    esSyncedProductIds.length = 0;
    const cancelRes = await fetch(`${srv.url}/api/orders/ord_1/status`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'CANCELLED', note: 'Customer requested cancellation' }),
    });
    assert.equal(cancelRes.status, 200);
    assert.deepEqual(
      [...esSyncedProductIds].sort(),
      ['prod_1', 'prod_2'],
      'Expected cancelled order productIds to sync restored inventory to Elasticsearch'
    );
  } finally {
    prisma.cart.findUnique = origCartFindUnique;
    prisma.productVariant.findUnique = origVariantFindUnique;
    prisma.productVariant.findMany = origVariantFindMany;
    prisma.user.findUnique = origUserFindUnique;
    prisma.order.findUnique = origOrderFindUnique;
    prisma.$transaction = origTransaction;
    esMod.syncSingleProductToElasticsearch = origSyncEs;
    await srv.close();
  }
});

test('ORD-OPT-02: cart.routes.js eliminates redundant cartItem.findFirst on POST /items and redundant cart.findUnique on DELETE /', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-key-2026-safe';
  const prisma = require('../src/utils/prisma');

  const origCartFindUnique = prisma.cart.findUnique;
  const origCartItemFindFirst = prisma.cartItem.findFirst;
  const origCartItemUpdate = prisma.cartItem.update;
  const origCartItemDeleteMany = prisma.cartItem.deleteMany;
  const origVariantFindUnique = prisma.productVariant.findUnique;

  let cartFindUniqueCalls = 0;
  let cartItemFindFirstCalls = 0;

  const mockCart = {
    id: 'cart_opt_1',
    userId: null,
    sessionId: 'guest_valid_session_token_12345',
    items: [
      {
        id: 'ci_1',
        cartId: 'cart_opt_1',
        variantId: 'var_1',
        quantity: 1,
        createdAt: new Date('2026-02-01T00:00:00Z'),
        variant: {
          id: 'var_1',
          price: 15000000,
          inventory: 10,
          isActive: true,
          product: {
            id: 'p_1',
            name: 'Dell UltraSharp 27',
            slug: 'dell-ultrasharp-27',
            images: [{ url: 'https://images.unsplash.com/photo-1.jpg', isPrimary: true }],
          },
        },
      },
    ],
  };

  prisma.cart.findUnique = async () => {
    cartFindUniqueCalls += 1;
    return mockCart;
  };
  prisma.cartItem.findFirst = async () => {
    cartItemFindFirstCalls += 1;
    return mockCart.items[0];
  };
  prisma.cartItem.update = async () => ({ ...mockCart.items[0], quantity: 2 });
  prisma.cartItem.deleteMany = async () => ({ count: 1 });
  prisma.productVariant.findUnique = async () => ({
    id: 'var_1',
    price: 15000000,
    inventory: 10,
    isActive: true,
    product: { id: 'p_1', isActive: true },
  });

  delete require.cache[require.resolve('../src/modules/cart/cart.routes')];
  const cartRoutes = require('../src/modules/cart/cart.routes');
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/cart', cartRoutes);
  const srv = await startEphemeralServer(app);

  try {
    // 1. POST /api/cart/items reuses already-loaded cart.items instead of extra cartItem.findFirst
    const addRes = await fetch(`${srv.url}/api/cart/items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: 'sessionId=guest_valid_session_token_12345',
      },
      body: JSON.stringify({ variantId: 'var_1', quantity: 1 }),
    });
    assert.equal(addRes.status, 200);
    assert.equal(
      cartItemFindFirstCalls,
      0,
      'POST /api/cart/items should reuse cart.items from resolveOrCreateCart instead of calling cartItem.findFirst'
    );

    // 2. DELETE /api/cart formats cleared cart directly without a 2nd 4-table cart.findUnique
    cartFindUniqueCalls = 0;
    const clearRes = await fetch(`${srv.url}/api/cart`, {
      method: 'DELETE',
      headers: { Cookie: 'sessionId=guest_valid_session_token_12345' },
    });
    assert.equal(clearRes.status, 200);
    const clearBody = await clearRes.json();
    assert.equal(clearBody.items.length, 0);
    assert.equal(clearBody.subtotal, 0);
    assert.equal(
      cartFindUniqueCalls,
      1,
      'DELETE /api/cart should only lookup cart once (in resolveOrCreateCart) without re-querying empty joins'
    );
  } finally {
    prisma.cart.findUnique = origCartFindUnique;
    prisma.cartItem.findFirst = origCartItemFindFirst;
    prisma.cartItem.update = origCartItemUpdate;
    prisma.cartItem.deleteMany = origCartItemDeleteMany;
    prisma.productVariant.findUnique = origVariantFindUnique;
    await srv.close();
  }
});

test('ORD-OPT-03: CheckoutClient splits into modular CheckoutSteps + CheckoutOrderSummary, avoids duplicate SSR->CSR fetches, and preserves all COMP/DM/FPS invariants', async () => {
  for (const rel of [
    'components/checkout/CheckoutSteps.js',
    'components/checkout/CheckoutOrderSummary.js',
  ]) {
    assert.equal(
      fs.existsSync(path.join(WEB_DIR, rel)),
      true,
      `Expected apps/web/${rel} to exist`
    );
  }

  const checkoutSrc = fs.readFileSync(
    path.join(WEB_DIR, 'components/checkout/CheckoutClient.js'),
    'utf8'
  );
  const lineCount = checkoutSrc.split(/\r?\n/).length;
  assert.ok(
    lineCount < 560,
    `Expected modularized CheckoutClient.js to be < 560 lines (>50% reduction from 1,116), got ${lineCount}`
  );

  // Preserve COMP-07, COMP-16, DM-13 invariants on CheckoutClient.js
  assert.equal(checkoutSrc.includes('step="10"'), false);
  assert.ok(checkoutSrc.includes('animate-error-shake') && checkoutSrc.includes('shakeKey'));
  assert.ok(checkoutSrc.includes('animate-value-swap'));
  assert.equal(checkoutSrc.includes('bg-ink text-white'), false);
  assert.ok(checkoutSrc.includes('bg-primary text-primary-foreground'));
  assert.ok(checkoutSrc.includes('text-success'));
  assert.ok(checkoutSrc.includes('text-danger'));

  // Preserve COMP-15, DM-12, ANIM-05 invariants on CartClient.js + fresh mount re-sync (no dead localStorage token skip)
  const cartSrc = fs.readFileSync(
    path.join(WEB_DIR, 'components/cart/CartClient.js'),
    'utf8'
  );
  assert.ok(cartSrc.includes('data-testid="free-shipping-progress-bar"'));
  assert.ok(cartSrc.includes('animate-value-swap'));
  assert.ok(cartSrc.includes('aevo-skeleton-shimmer'));
  assert.ok(cartSrc.includes('handleImageError'));
  assert.equal(cartSrc.includes(', t]'), false, 'CartClient loadCart effect must not re-fetch on locale t change');
  assert.equal(
    cartSrc.includes("localStorage?.getItem('token')"),
    false,
    'CartClient must not skip cart re-sync based on non-existent localStorage token (auth is httpOnly cookie)'
  );
  assert.equal(
    checkoutSrc.includes("localStorage?.getItem('token')"),
    false,
    'CheckoutClient must not skip profile/cart re-sync based on non-existent localStorage token'
  );
});
