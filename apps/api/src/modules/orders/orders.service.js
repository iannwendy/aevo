const crypto = require('crypto');
const { invalidateStorefrontCache } = require('../../utils/redis');
const elasticsearchUtils = require('../../utils/elasticsearch');

const PAYMENT_METHODS = ['cod', 'bank_transfer', 'card', 'momo'];
const SHIPPING_METHODS = ['standard', 'express'];
const VALID_ORDER_STATUSES = ['PENDING', 'CONFIRMED', 'SHIPPING', 'DELIVERED', 'CANCELLED'];

// Points are worth 1,000 VND each; 100 points = 100,000 VND.
const POINT_VALUE = 1000;

// Loyalty earn rate: 10% in points (1,000,000 VND = 100 points -> 1 point per 10,000 VND).
const EARN_DIVISOR = 10000;

const FREE_SHIPPING_THRESHOLD = 20000000;
const SHIPPING_FEE = 30000;
const EXPRESS_SHIPPING_FEE = 50000;
const TAX_RATE = 0.1;

const ORDER_DETAIL_INCLUDE = {
  user: { select: { id: true, email: true, fullName: true } },
  items: {
    include: {
      variant: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              slug: true,
              brand: true,
              images: {
                orderBy: { position: 'asc' },
                take: 1,
                select: { id: true, url: true, isPrimary: true, position: true },
              },
            },
          },
        },
      },
    },
  },
  statusHistory: { orderBy: { createdAt: 'desc' } },
  shippingAddress: true,
  discountCode: true,
  payments: true,
};

function roundVnd(amount) {
  return Math.round(amount);
}

function generateGuestPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += chars[crypto.randomInt(0, chars.length)];
  }
  return `Aevo${suffix}`;
}

function calculateCheckoutTotals({
  subtotal,
  discountAmount = 0,
  pointsToRedeem = 0,
  shippingMethod = 'standard',
}) {
  const cleanSubtotal = Math.max(0, Number(subtotal) || 0);
  const cleanDiscount = Math.max(0, Math.min(cleanSubtotal, Number(discountAmount) || 0));
  const afterDiscount = Math.max(0, cleanSubtotal - cleanDiscount);

  const normalizedShipping = String(shippingMethod || 'standard').toLowerCase();
  const baseShipping =
    normalizedShipping === 'express' ? EXPRESS_SHIPPING_FEE : SHIPPING_FEE;
  const shippingFee =
    cleanSubtotal === 0
      ? 0
      : afterDiscount >= FREE_SHIPPING_THRESHOLD
      ? 0
      : baseShipping;

  const taxAmount = roundVnd(afterDiscount * TAX_RATE);
  const loyaltyDiscount = Math.min(
    Math.max(0, Number(pointsToRedeem) || 0) * POINT_VALUE,
    afterDiscount + shippingFee + taxAmount
  );
  const totalAmount = Math.max(
    0,
    afterDiscount + shippingFee + taxAmount - loyaltyDiscount
  );
  const pointsToEarn = Math.floor(totalAmount / EARN_DIVISOR);

  return {
    afterDiscount,
    shippingFee,
    taxAmount,
    loyaltyDiscount,
    totalAmount,
    pointsToEarn,
  };
}

/**
 * Resolves direct checkout line items in a single batched `findMany` query
 * instead of N sequential `findUnique` round-trips.
 */
async function hydrateDirectOrderItems(prismaClient, directItems = []) {
  const mergedMap = new Map();
  for (const di of directItems) {
    if (!di || typeof di.variantId !== 'string' || !di.variantId.trim()) {
      return {
        errorStatus: 400,
        error: 'Valid variantId is required for each item',
      };
    }
    const rawQty = di.quantity === undefined ? 1 : Number(di.quantity);
    if (!Number.isInteger(rawQty) || rawQty < 1 || rawQty > 1000) {
      return {
        errorStatus: 400,
        error: 'Item quantity must be a positive integer',
      };
    }
    const vId = di.variantId.trim();
    mergedMap.set(vId, (mergedMap.get(vId) || 0) + rawQty);
  }

  const variantIds = Array.from(mergedMap.keys());
  const variants = await prismaClient.productVariant.findMany({
    where: { id: { in: variantIds } },
    include: { product: true },
  });
  const variantById = new Map((variants || []).map((v) => [v.id, v]));

  const hydrated = [];
  for (const [vId, totalQty] of mergedMap.entries()) {
    const variant = variantById.get(vId);
    if (!variant || !variant.isActive || !variant.product?.isActive) {
      return {
        errorStatus: 404,
        error: 'Product variant not found',
      };
    }
    hydrated.push({
      variantId: variant.id,
      quantity: totalQty,
      variant,
    });
  }

  return { items: hydrated };
}

function buildAdminOrderWhereFilter({
  status,
  startDate,
  endDate,
  dateRange,
  timeRange,
  search,
} = {}) {
  const where = {};

  if (status && VALID_ORDER_STATUSES.includes(String(status).toUpperCase())) {
    where.status = String(status).toUpperCase();
  }

  const rangePreset = String(dateRange || timeRange || '').toLowerCase();
  const now = new Date();
  let computedStart = null;
  let computedEnd = null;

  if (rangePreset === 'today') {
    computedStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    computedEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  } else if (rangePreset === 'yesterday') {
    computedStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0, 0);
    computedEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 59, 59, 999);
  } else if (rangePreset === 'week' || rangePreset === 'this_week') {
    const day = now.getDay();
    const diffToMonday = day === 0 ? 6 : day - 1;
    computedStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - diffToMonday,
      0,
      0,
      0,
      0
    );
    computedEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  } else if (rangePreset === 'month' || rangePreset === 'this_month') {
    computedStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    computedEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  }

  if (startDate) {
    const parsedStart = new Date(startDate);
    if (!Number.isNaN(parsedStart.getTime())) {
      computedStart = parsedStart;
    }
  }

  if (endDate) {
    const parsedEnd = new Date(endDate);
    if (!Number.isNaN(parsedEnd.getTime())) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(endDate).trim())) {
        parsedEnd.setUTCHours(23, 59, 59, 999);
      }
      computedEnd = parsedEnd;
    }
  }

  if (computedStart || computedEnd) {
    where.createdAt = {
      ...(computedStart && { gte: computedStart }),
      ...(computedEnd && { lte: computedEnd }),
    };
  }

  if (search && String(search).trim()) {
    const q = String(search).trim();
    where.OR = [
      { orderNumber: { contains: q, mode: 'insensitive' } },
      { guestName: { contains: q, mode: 'insensitive' } },
      { guestEmail: { contains: q, mode: 'insensitive' } },
      { user: { fullName: { contains: q, mode: 'insensitive' } } },
      { user: { email: { contains: q, mode: 'insensitive' } } },
    ];
  }

  return where;
}

function enrichOrder(order, extra = {}, getLocalGuestCreds = null) {
  if (!order) return order;
  const items = (order.items || []).map((item) => ({
    ...item,
    total:
      item.total !== undefined
        ? item.total
        : (Number(item.price) || 0) * (Number(item.quantity) || 1),
  }));
  const earnedPoints =
    extra.earnedPoints !== undefined
      ? extra.earnedPoints
      : order.earnedPoints !== undefined
      ? order.earnedPoints
      : order.status === 'CANCELLED'
      ? 0
      : Math.floor((Number(order.totalAmount) || 0) / EARN_DIVISOR);
  const includeGuestCredentials = Boolean(extra.includeGuestCredentials);
  const autoCreatedAccount =
    extra.autoCreatedAccount ||
    order.autoCreatedAccount ||
    (includeGuestCredentials && typeof getLocalGuestCreds === 'function'
      ? getLocalGuestCreds(order.orderNumber)
      : null) ||
    null;

  return {
    ...order,
    items,
    loyaltyDiscount: (order.usedLoyaltyPoints || 0) * POINT_VALUE,
    earnedPoints,
    ...(autoCreatedAccount && { autoCreatedAccount }),
  };
}

async function syncOrderInventorySideEffects(productIds = []) {
  const uniqueProductIds = Array.from(new Set((productIds || []).filter(Boolean)));
  await invalidateStorefrontCache();
  if (
    uniqueProductIds.length > 0 &&
    typeof elasticsearchUtils.syncSingleProductToElasticsearch === 'function'
  ) {
    await Promise.allSettled(
      uniqueProductIds.map((pid) =>
        elasticsearchUtils.syncSingleProductToElasticsearch(pid)
      )
    );
  }
}

module.exports = {
  PAYMENT_METHODS,
  SHIPPING_METHODS,
  VALID_ORDER_STATUSES,
  POINT_VALUE,
  EARN_DIVISOR,
  FREE_SHIPPING_THRESHOLD,
  SHIPPING_FEE,
  EXPRESS_SHIPPING_FEE,
  TAX_RATE,
  ORDER_DETAIL_INCLUDE,
  roundVnd,
  generateGuestPassword,
  calculateCheckoutTotals,
  hydrateDirectOrderItems,
  buildAdminOrderWhereFilter,
  enrichOrder,
  syncOrderInventorySideEffects,
};
