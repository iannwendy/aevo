const { getCacheValue, setCacheValue } = require('../../utils/redis');

const ANALYTICS_CACHE_TTL_SEC = 20;

function getIsoWeekLabel(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getQuarterLabel(date) {
  const q = Math.floor(date.getUTCMonth() / 3) + 1;
  return `${date.getUTCFullYear()}-Q${q}`;
}

function resolveAnalyticsDateRange({ period = 'year', startDate, endDate } = {}) {
  const now = new Date();
  const utcYear = now.getUTCFullYear();
  const utcMonth = now.getUTCMonth();
  const utcDate = now.getUTCDate();
  let start;
  let end = new Date(now);

  switch (period) {
    case 'quarter':
      start = new Date(Date.UTC(utcYear, Math.floor(utcMonth / 3) * 3, 1, 0, 0, 0, 0));
      break;
    case 'month':
      start = new Date(Date.UTC(utcYear, utcMonth, 1, 0, 0, 0, 0));
      break;
    case 'week':
      start = new Date(Date.UTC(utcYear, utcMonth, utcDate - 6, 0, 0, 0, 0));
      break;
    case 'custom':
      start = new Date(Date.UTC(utcYear, utcMonth - 1, utcDate, 0, 0, 0, 0));
      break;
    case 'year':
    default:
      start = new Date(Date.UTC(utcYear, 0, 1, 0, 0, 0, 0));
      break;
  }

  if (startDate) {
    const parsedStart = new Date(startDate);
    if (!Number.isNaN(parsedStart.getTime())) {
      start = parsedStart;
    }
  }

  if (endDate) {
    const parsedEnd = new Date(endDate);
    if (!Number.isNaN(parsedEnd.getTime())) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(endDate).trim())) {
        parsedEnd.setUTCHours(23, 59, 59, 999);
      }
      end = parsedEnd;
    }
  }

  const periodLength = Math.max(86400000, end.getTime() - start.getTime());
  const prevStart = new Date(start.getTime() - periodLength);
  const prevEnd = new Date(start.getTime());

  return { now, period, start, end, prevStart, prevEnd };
}

async function getSimpleDashboardData(prismaClient) {
  const cacheKey = 'analytics:simple';
  const cached = await getCacheValue(cacheKey);
  if (cached) {
    return { data: cached, cacheHit: true };
  }

  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const [
    totalUsers,
    newUsers,
    totalOrders,
    revenueResult,
    rawBestSellers,
    recentOrders,
  ] = await Promise.all([
    prismaClient.user.count(),
    prismaClient.user.count({ where: { createdAt: { gte: thirtyDaysAgo } } }),
    prismaClient.order.count(),
    prismaClient.order.aggregate({
      _sum: { totalAmount: true },
      where: { status: { not: 'CANCELLED' } },
    }),
    prismaClient.$queryRaw`
      SELECT
        oi."productId" AS product_id,
        oi."productName" AS product_name,
        COALESCE(SUM(oi.quantity), 0)::int AS quantity_sold,
        COALESCE(SUM(oi.price * oi.quantity), 0)::double precision AS revenue
      FROM "OrderItem" oi
      INNER JOIN "Order" o ON o.id = oi."orderId"
      WHERE o.status::text <> 'CANCELLED'
      GROUP BY oi."productId", oi."productName"
      ORDER BY quantity_sold DESC
      LIMIT 5
    `,
    prismaClient.order.findMany({
      take: 10,
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { id: true, fullName: true, email: true } },
        _count: { select: { items: true } },
      },
    }),
  ]);

  const revenue = Number(revenueResult?._sum?.totalAmount) || 0;
  const profit = revenue * 0.2;

  const bestSellers = (rawBestSellers || []).map((row) => {
    const quantitySold = Number(row.quantity_sold) || 0;
    const productRevenue = Number(row.revenue) || 0;
    return {
      productId: row.product_id,
      productName: row.product_name,
      _sum: { quantity: quantitySold },
      quantitySold,
      revenue: productRevenue,
      profit: productRevenue * 0.2,
    };
  });

  const payload = {
    totalUsers,
    newUsers,
    totalOrders,
    revenue,
    profit,
    bestSellers,
    recentOrders,
  };

  await setCacheValue(cacheKey, payload, ANALYTICS_CACHE_TTL_SEC);
  return { data: payload, cacheHit: false };
}

async function getAdvancedDashboardData(prismaClient, query = {}) {
  const { now, period, start, end, prevStart, prevEnd } = resolveAnalyticsDateRange(query);

  const cacheKey =
    period === 'custom'
      ? `analytics:advanced:custom:${start.toISOString()}:${end.toISOString()}`
      : `analytics:advanced:${period}:${start.toISOString().slice(0, 10)}:${end.toISOString().slice(0, 10)}`;

  const cached = await getCacheValue(cacheKey);
  if (cached) {
    return { data: cached, cacheHit: true };
  }

  const [
    summaryRows,
    ordersByStatus,
    dailyOrderRows,
    dailyCategoryRows,
    topProductRows,
  ] = await Promise.all([
    // 1. Current + previous period KPIs in 1 SQL query (zero raw order hydration)
    prismaClient.$queryRaw`
      SELECT
        COUNT(*) FILTER (WHERE o."createdAt" >= ${start} AND o."createdAt" <= ${end})::int AS order_count,
        COALESCE(SUM(o."totalAmount") FILTER (WHERE o."createdAt" >= ${start} AND o."createdAt" <= ${end}), 0)::double precision AS revenue,
        COALESCE(SUM(COALESCE(oi_agg.units, 0)) FILTER (WHERE o."createdAt" >= ${start} AND o."createdAt" <= ${end}), 0)::int AS products_sold,
        COUNT(*) FILTER (WHERE o."createdAt" >= ${prevStart} AND o."createdAt" <= ${prevEnd})::int AS prev_order_count,
        COALESCE(SUM(o."totalAmount") FILTER (WHERE o."createdAt" >= ${prevStart} AND o."createdAt" <= ${prevEnd}), 0)::double precision AS prev_revenue,
        COALESCE(SUM(COALESCE(oi_agg.units, 0)) FILTER (WHERE o."createdAt" >= ${prevStart} AND o."createdAt" <= ${prevEnd}), 0)::int AS prev_products_sold
      FROM "Order" o
      LEFT JOIN (
        SELECT oi."orderId", SUM(oi.quantity)::int AS units
        FROM "OrderItem" oi
        INNER JOIN "Order" o2 ON o2.id = oi."orderId"
        WHERE o2.status::text <> 'CANCELLED'
          AND o2."createdAt" >= ${prevStart}
          AND o2."createdAt" <= ${end}
        GROUP BY oi."orderId"
      ) oi_agg ON oi_agg."orderId" = o.id
      WHERE o.status::text <> 'CANCELLED'
        AND o."createdAt" >= ${prevStart}
        AND o."createdAt" <= ${end}
    `,
    // 2. Status distribution including cancelled
    prismaClient.order.groupBy({
      by: ['status'],
      _count: true,
      where: { createdAt: { gte: start, lte: end } },
    }),
    // 3. Daily time-series rollup in SQL (<= 366 rows for an entire year)
    prismaClient.$queryRaw`
      SELECT
        TO_CHAR(o."createdAt", 'YYYY-MM-DD') AS day_key,
        COUNT(o.id)::int AS orders,
        COALESCE(SUM(o."totalAmount"), 0)::double precision AS revenue,
        COALESCE(SUM(COALESCE(oi_agg.units, 0)), 0)::int AS units
      FROM "Order" o
      LEFT JOIN (
        SELECT oi."orderId", SUM(oi.quantity)::int AS units
        FROM "OrderItem" oi
        INNER JOIN "Order" o2 ON o2.id = oi."orderId"
        WHERE o2.status::text <> 'CANCELLED'
          AND o2."createdAt" >= ${start}
          AND o2."createdAt" <= ${end}
        GROUP BY oi."orderId"
      ) oi_agg ON oi_agg."orderId" = o.id
      WHERE o.status::text <> 'CANCELLED'
        AND o."createdAt" >= ${start}
        AND o."createdAt" <= ${end}
      GROUP BY day_key
      ORDER BY day_key ASC
    `,
    // 4. Daily category mix rollup in SQL
    prismaClient.$queryRaw`
      SELECT
        TO_CHAR(o."createdAt", 'YYYY-MM-DD') AS day_key,
        COALESCE(c.id, 'uncategorized') AS category_id,
        COALESCE(c.slug, 'uncategorized') AS category_slug,
        COALESCE(c.name, 'Hardware') AS category_name,
        COALESCE(SUM(oi.quantity), 0)::int AS units,
        COALESCE(SUM(oi.price * oi.quantity), 0)::double precision AS revenue,
        COUNT(DISTINCT o.id)::int AS order_count
      FROM "OrderItem" oi
      INNER JOIN "Order" o ON o.id = oi."orderId"
      LEFT JOIN "Product" p ON p.id = oi."productId"
      LEFT JOIN "Category" c ON c.id = p."categoryId"
      WHERE o.status::text <> 'CANCELLED'
        AND o."createdAt" >= ${start}
        AND o."createdAt" <= ${end}
      GROUP BY day_key, c.id, c.slug, c.name
      ORDER BY day_key ASC
    `,
    // 5. Top 10 best-selling products in selected period directly from SQL
    prismaClient.$queryRaw`
      SELECT
        oi."productId" AS product_id,
        oi."productName" AS product_name,
        COALESCE(c.slug, 'hardware') AS category_slug,
        COALESCE(c.name, 'Hardware') AS category_name,
        COALESCE(SUM(oi.quantity), 0)::int AS quantity_sold,
        COALESCE(SUM(oi.price * oi.quantity), 0)::double precision AS revenue,
        COUNT(*)::int AS line_count
      FROM "OrderItem" oi
      INNER JOIN "Order" o ON o.id = oi."orderId"
      LEFT JOIN "Product" p ON p.id = oi."productId"
      LEFT JOIN "Category" c ON c.id = p."categoryId"
      WHERE o.status::text <> 'CANCELLED'
        AND o."createdAt" >= ${start}
        AND o."createdAt" <= ${end}
      GROUP BY oi."productId", oi."productName", c.slug, c.name
      ORDER BY quantity_sold DESC
      LIMIT 10
    `,
  ]);

  const summaryRow = (summaryRows && summaryRows[0]) || {};
  const orderCount = Number(summaryRow.order_count) || 0;
  const revenue = Number(summaryRow.revenue) || 0;
  const profit = revenue * 0.2;
  const productsSold = Number(summaryRow.products_sold) || 0;

  const prevOrderCount = Number(summaryRow.prev_order_count) || 0;
  const prevRevenue = Number(summaryRow.prev_revenue) || 0;
  const prevProfit = prevRevenue * 0.2;
  const prevProductsSold = Number(summaryRow.prev_products_sold) || 0;

  const monthlyMap = {};
  const quarterlyMap = {};
  const weeklyMap = {};
  const yearlyMap = {};
  const dailyMap = {};
  const categoryMap = {};
  const categoryByIntervalMap = {
    year: {},
    quarter: {},
    month: {},
    week: {},
  };

  const accumulateBucket = (map, key, ordersDelta, revDelta, unitsDelta) => {
    if (!map[key]) {
      map[key] = { revenue: 0, profit: 0, orders: 0, productsSold: 0 };
    }
    map[key].revenue += revDelta;
    map[key].profit += revDelta * 0.2;
    map[key].orders += ordersDelta;
    map[key].productsSold += unitsDelta;
  };

  const accumulateCategoryBucket = (bucketGroup, periodLabel, catKey, catName, qty, rev, prof) => {
    if (!bucketGroup[periodLabel]) {
      bucketGroup[periodLabel] = {
        label: periodLabel,
        period: periodLabel,
        totalUnits: 0,
        categories: {},
      };
    }
    const entry = bucketGroup[periodLabel];
    entry.totalUnits += qty;
    if (!entry.categories[catKey]) {
      entry.categories[catKey] = {
        categorySlug: catKey,
        categoryName: catName,
        productsSold: 0,
        revenue: 0,
        profit: 0,
      };
    }
    entry.categories[catKey].productsSold += qty;
    entry.categories[catKey].revenue += rev;
    entry.categories[catKey].profit += prof;
  };

  for (const row of dailyOrderRows || []) {
    const dayKey = String(row.day_key || '').slice(0, 10);
    if (!dayKey) continue;
    const d = new Date(`${dayKey}T00:00:00Z`);
    const monthKey = dayKey.slice(0, 7);
    const quarterKey = getQuarterLabel(d);
    const weekKey = getIsoWeekLabel(d);
    const yearKey = dayKey.slice(0, 4);

    const ordersVal = Number(row.orders) || 0;
    const revVal = Number(row.revenue) || 0;
    const unitsVal = Number(row.units) || 0;

    accumulateBucket(dailyMap, dayKey, ordersVal, revVal, unitsVal);
    accumulateBucket(monthlyMap, monthKey, ordersVal, revVal, unitsVal);
    accumulateBucket(quarterlyMap, quarterKey, ordersVal, revVal, unitsVal);
    accumulateBucket(weeklyMap, weekKey, ordersVal, revVal, unitsVal);
    accumulateBucket(yearlyMap, yearKey, ordersVal, revVal, unitsVal);
  }

  for (const row of dailyCategoryRows || []) {
    const dayKey = String(row.day_key || '').slice(0, 10);
    if (!dayKey) continue;
    const d = new Date(`${dayKey}T00:00:00Z`);
    const monthKey = dayKey.slice(0, 7);
    const quarterKey = getQuarterLabel(d);
    const weekKey = getIsoWeekLabel(d);
    const yearKey = dayKey.slice(0, 4);

    const catKey = row.category_slug || 'uncategorized';
    const catName = row.category_name || 'Hardware';
    const catId = row.category_id || catKey;
    const qty = Number(row.units) || 0;
    const rev = Number(row.revenue) || 0;
    const prof = rev * 0.2;
    const ordCount = Number(row.order_count) || 0;

    accumulateCategoryBucket(categoryByIntervalMap.year, yearKey, catKey, catName, qty, rev, prof);
    accumulateCategoryBucket(categoryByIntervalMap.quarter, quarterKey, catKey, catName, qty, rev, prof);
    accumulateCategoryBucket(categoryByIntervalMap.month, monthKey, catKey, catName, qty, rev, prof);
    accumulateCategoryBucket(categoryByIntervalMap.week, weekKey, catKey, catName, qty, rev, prof);

    if (!categoryMap[catKey]) {
      categoryMap[catKey] = {
        categoryId: catId,
        categorySlug: catKey,
        categoryName: catName,
        productsSold: 0,
        revenue: 0,
        profit: 0,
        orderCount: 0,
      };
    }
    categoryMap[catKey].productsSold += qty;
    categoryMap[catKey].revenue += rev;
    categoryMap[catKey].profit += prof;
    categoryMap[catKey].orderCount += ordCount;
  }

  // Multi-year comparative series for prior calendar years via compact SQL GROUP BY.
  // Always query strictly before `start` (UTC Jan 1) when period === 'year' so prior years
  // are never skipped or double-counted under non-UTC server timezones (e.g., UTC+7).
  if (period === 'year') {
    const currentYearStart = start;
    const existingYearsInRange = new Set(Object.keys(yearlyMap));
    const currentYearStr = String(start.getUTCFullYear());

    const [priorYearOrders, priorYearCategories] = await Promise.all([
      prismaClient.$queryRaw`
        SELECT /* prior_year_orders */
          TO_CHAR(o."createdAt", 'YYYY') AS year_key,
          COUNT(o.id)::int AS orders,
          COALESCE(SUM(o."totalAmount"), 0)::double precision AS revenue,
          COALESCE(SUM(COALESCE(oi_agg.units, 0)), 0)::int AS units
        FROM "Order" o
        LEFT JOIN (
          SELECT oi."orderId", SUM(oi.quantity)::int AS units
          FROM "OrderItem" oi
          INNER JOIN "Order" o2 ON o2.id = oi."orderId"
          WHERE o2.status::text <> 'CANCELLED'
            AND o2."createdAt" < ${currentYearStart}
          GROUP BY oi."orderId"
        ) oi_agg ON oi_agg."orderId" = o.id
        WHERE o.status::text <> 'CANCELLED'
          AND o."createdAt" < ${currentYearStart}
        GROUP BY year_key
        ORDER BY year_key ASC
      `,
      prismaClient.$queryRaw`
        SELECT /* prior_year_categories */
          TO_CHAR(o."createdAt", 'YYYY') AS year_key,
          COALESCE(c.slug, 'uncategorized') AS category_slug,
          COALESCE(c.name, 'Hardware') AS category_name,
          COALESCE(SUM(oi.quantity), 0)::int AS units,
          COALESCE(SUM(oi.price * oi.quantity), 0)::double precision AS revenue
        FROM "OrderItem" oi
        INNER JOIN "Order" o ON o.id = oi."orderId"
        LEFT JOIN "Product" p ON p.id = oi."productId"
        LEFT JOIN "Category" c ON c.id = p."categoryId"
        WHERE o.status::text <> 'CANCELLED'
          AND o."createdAt" < ${currentYearStart}
        GROUP BY year_key, c.slug, c.name
        ORDER BY year_key ASC
      `,
    ]);

    for (const row of priorYearOrders || []) {
      const yKey = String(row.year_key || '');
      if (!yKey || yKey === currentYearStr || existingYearsInRange.has(yKey)) continue;
      accumulateBucket(
        yearlyMap,
        yKey,
        Number(row.orders) || 0,
        Number(row.revenue) || 0,
        Number(row.units) || 0
      );
    }

    for (const row of priorYearCategories || []) {
      const yKey = String(row.year_key || '');
      if (!yKey || yKey === currentYearStr || existingYearsInRange.has(yKey)) continue;
      const rev = Number(row.revenue) || 0;
      accumulateCategoryBucket(
        categoryByIntervalMap.year,
        yKey,
        row.category_slug || 'uncategorized',
        row.category_name || 'Hardware',
        Number(row.units) || 0,
        rev,
        rev * 0.2
      );
    }
  }

  const revenueByMonth = Object.entries(monthlyMap)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, data]) => ({
      month,
      label: month,
      ...data,
    }));

  const toSeries = (map) =>
    Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, data]) => ({
        label,
        period: label,
        ...data,
      }));

  const timeSeries =
    period === 'week' || period === 'month' ? toSeries(dailyMap) : toSeries(monthlyMap);

  const productTypes = Object.values(categoryMap)
    .sort((a, b) => b.productsSold - a.productsSold)
    .map((c) => ({
      ...c,
      sharePercent:
        productsSold > 0 ? Number(((c.productsSold / productsSold) * 100).toFixed(1)) : 0,
    }));

  const topProducts = (topProductRows || []).map((row) => {
    const qty = Number(row.quantity_sold) || 0;
    const rev = Number(row.revenue) || 0;
    return {
      productId: row.product_id,
      productName: row.product_name,
      _sum: { quantity: qty },
      _count: Number(row.line_count) || 0,
      quantitySold: qty,
      revenue: rev,
      profit: rev * 0.2,
      categoryName: row.category_name || 'Hardware',
      categorySlug: row.category_slug || 'hardware',
    };
  });

  const pctChange = (curr, prev) => (prev > 0 ? ((curr - prev) / prev) * 100 : 0);

  const formatIntervalCategories = (bucketObj) =>
    Object.entries(bucketObj)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, info]) => ({
        label,
        period: label,
        totalUnits: info.totalUnits,
        categories: Object.values(info.categories)
          .sort((a, b) => b.productsSold - a.productsSold)
          .map((c) => ({
            ...c,
            sharePercent:
              info.totalUnits > 0
                ? Number(((c.productsSold / info.totalUnits) * 100).toFixed(1))
                : 0,
          })),
      }));

  const sortedSeries = (map) =>
    Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, data]) => ({
        label,
        period: label,
        ...data,
      }));

  const payload = {
    period: { type: period, start, end },
    summary: {
      orderCount,
      revenue,
      profit,
      productsSold,
      avgOrderValue: orderCount > 0 ? revenue / orderCount : 0,
    },
    comparison: {
      revenueChange: pctChange(revenue, prevRevenue),
      profitChange: pctChange(profit, prevProfit),
      orderCountChange: pctChange(orderCount, prevOrderCount),
      productsSoldChange: pctChange(productsSold, prevProductsSold),
      previousPeriod: {
        start: prevStart,
        end: prevEnd,
        orderCount: prevOrderCount,
        revenue: prevRevenue,
        profit: prevProfit,
        productsSold: prevProductsSold,
      },
    },
    ordersByStatus,
    revenueByMonth,
    timeSeries,
    comparativeByInterval: {
      year: sortedSeries(yearlyMap),
      quarter: sortedSeries(quarterlyMap),
      month: sortedSeries(monthlyMap),
      week: sortedSeries(weeklyMap),
    },
    productTypes,
    productTypesByInterval: {
      year: formatIntervalCategories(categoryByIntervalMap.year),
      quarter: formatIntervalCategories(categoryByIntervalMap.quarter),
      month: formatIntervalCategories(categoryByIntervalMap.month),
      week: formatIntervalCategories(categoryByIntervalMap.week),
    },
    topProducts,
  };

  await setCacheValue(cacheKey, payload, ANALYTICS_CACHE_TTL_SEC);
  return { data: payload, cacheHit: false };
}

module.exports = {
  getIsoWeekLabel,
  getQuarterLabel,
  resolveAnalyticsDateRange,
  getSimpleDashboardData,
  getAdvancedDashboardData,
};
