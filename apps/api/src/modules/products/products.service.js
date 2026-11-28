const { getCacheValue, setCacheValue } = require('../../utils/redis');
const {
  enrichReviewWithSentiment,
  computeSentimentSummary,
} = require('../../utils/sentiment');

const EMPTY_RATING_DISTRIBUTION = Object.freeze({
  5: 0,
  4: 0,
  3: 0,
  2: 0,
  1: 0,
});

const PRODUCT_CARD_INCLUDE = {
  category: true,
  variants: {
    where: { isActive: true },
    orderBy: { price: 'asc' },
  },
  images: {
    orderBy: { position: 'asc' },
  },
  tags: {
    include: { tag: true },
  },
};

const PRODUCT_DETAIL_INCLUDE = {
  category: true,
  variants: {
    where: { isActive: true },
    orderBy: { price: 'asc' },
  },
  images: {
    orderBy: { position: 'asc' },
  },
  tags: {
    include: { tag: true },
  },
  reviews: {
    include: { user: { select: { id: true, fullName: true } } },
    orderBy: { createdAt: 'desc' },
  },
};

function computeReviewStats(reviews = []) {
  const ratings = reviews.filter(
    (r) => typeof r.rating === 'number' && r.rating >= 1 && r.rating <= 5
  );
  const avg = ratings.length
    ? Number((ratings.reduce((sum, r) => sum + r.rating, 0) / ratings.length).toFixed(1))
    : 0;
  const ratingDistribution = {
    5: ratings.filter((r) => r.rating === 5).length,
    4: ratings.filter((r) => r.rating === 4).length,
    3: ratings.filter((r) => r.rating === 3).length,
    2: ratings.filter((r) => r.rating === 2).length,
    1: ratings.filter((r) => r.rating === 1).length,
  };
  return {
    averageRating: avg,
    reviewCount: reviews.length,
    ratingCount: ratings.length,
    ratingDistribution,
  };
}

/**
 * Aggregates review counts, verified star ratings, and star distributions in SQL
 * for a batch of product IDs without hydrating individual Review rows into Node RAM.
 */
async function loadBatchedReviewStatsMap(prismaClient, productIds = []) {
  const uniqueIds = Array.from(new Set(productIds.filter(Boolean)));
  const statsMap = new Map();
  if (uniqueIds.length === 0 || typeof prismaClient?.review?.groupBy !== 'function') {
    return statsMap;
  }

  const buckets = await prismaClient.review.groupBy({
    by: ['productId', 'rating'],
    where: { productId: { in: uniqueIds } },
    _count: { _all: true },
  });

  const accByProduct = new Map();
  for (const row of buckets || []) {
    if (!row?.productId) continue;
    let entry = accByProduct.get(row.productId);
    if (!entry) {
      entry = {
        reviewCount: 0,
        ratingCount: 0,
        ratingSum: 0,
        ratingDistribution: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
      };
      accByProduct.set(row.productId, entry);
    }

    const bucketCount = Number(row._count?._all ?? row._count ?? 0) || 0;
    entry.reviewCount += bucketCount;

    if (typeof row.rating === 'number' && row.rating >= 1 && row.rating <= 5) {
      entry.ratingCount += bucketCount;
      entry.ratingSum += row.rating * bucketCount;
      entry.ratingDistribution[row.rating] =
        (entry.ratingDistribution[row.rating] || 0) + bucketCount;
    }
  }

  for (const [productId, entry] of accByProduct.entries()) {
    statsMap.set(productId, {
      averageRating:
        entry.ratingCount > 0
          ? Number((entry.ratingSum / entry.ratingCount).toFixed(1))
          : 0,
      reviewCount: entry.reviewCount,
      ratingCount: entry.ratingCount,
      ratingDistribution: entry.ratingDistribution,
    });
  }

  return statsMap;
}

/**
 * Pushes minRating qualification down to PostgreSQL GROUP BY + HAVING
 * while preserving exact 1-decimal rounding parity with computeReviewStats().
 */
async function resolveProductIdsMeetingMinRating(prismaClient, minRating) {
  if (typeof prismaClient?.review?.groupBy !== 'function') {
    return [];
  }
  const thresholdFloor = Math.max(0, Number((minRating - 0.05).toFixed(4)));
  const grouped = await prismaClient.review.groupBy({
    by: ['productId'],
    where: { rating: { gte: 1, lte: 5 } },
    _avg: { rating: true },
    _count: { rating: true },
    having: {
      rating: {
        _avg: { gte: thresholdFloor },
      },
    },
  });

  return (grouped || [])
    .filter((row) => {
      const avg = Number((Number(row._avg?.rating) || 0).toFixed(1));
      return avg >= minRating;
    })
    .map((row) => row.productId)
    .filter(Boolean);
}

function formatProductListItem(p, precomputedStats = null) {
  const stats =
    precomputedStats ||
    (Array.isArray(p.reviews)
      ? computeReviewStats(p.reviews)
      : {
          averageRating: 0,
          reviewCount: 0,
          ratingCount: 0,
          ratingDistribution: { ...EMPTY_RATING_DISTRIBUTION },
        });
  const primaryImage = p.images?.find((img) => img.isPrimary) || p.images?.[0] || null;
  const lowestVariant = p.variants?.[0] || null;
  const totalInventory = (p.variants || []).reduce((sum, v) => sum + (v.inventory || 0), 0);

  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    brand: p.brand,
    description: p.description,
    categoryId: p.categoryId,
    category: p.category?.name || null,
    categorySlug: p.category?.slug || null,
    categoryObj: p.category || null,
    price: lowestVariant?.price ?? p.minPrice ?? 0,
    comparePrice: lowestVariant?.comparePrice ?? null,
    minPrice: p.minPrice ?? lowestVariant?.price ?? 0,
    image: primaryImage?.url || null,
    images: p.images || [],
    variants: p.variants || [],
    tags: (p.tags || []).map((t) => t.tag || t),
    averageRating: stats.averageRating,
    reviewCount: stats.reviewCount,
    ratingCount: stats.ratingCount,
    inStock: (p.variants || []).some((v) => v.inventory > 0),
    totalInventory,
    isActive: p.isActive,
    isNewArrival: p.isNewArrival,
    isBestSeller: p.isBestSeller,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

async function formatProductsWithBatchedStats(prismaClient, products = []) {
  if (!Array.isArray(products) || products.length === 0) return [];
  const idsNeedingStats = products
    .filter((p) => !Array.isArray(p?.reviews))
    .map((p) => p.id);
  const statsMap =
    idsNeedingStats.length > 0
      ? await loadBatchedReviewStatsMap(prismaClient, idsNeedingStats)
      : new Map();
  return products.map((p) => formatProductListItem(p, statsMap.get(p.id) || null));
}

function formatProductDetail(product) {
  const enrichedReviews = (product.reviews || []).map(enrichReviewWithSentiment);
  const stats = computeReviewStats(enrichedReviews);
  const sentimentSummary = computeSentimentSummary(enrichedReviews);
  const lowestVariant = product.variants?.[0] || null;
  const primaryImage =
    product.images?.find((img) => img.isPrimary) || product.images?.[0] || null;

  return {
    ...product,
    reviews: enrichedReviews,
    price: lowestVariant?.price ?? product.minPrice ?? 0,
    comparePrice: lowestVariant?.comparePrice ?? null,
    image: primaryImage?.url || null,
    tagList: (product.tags || []).map((t) => t.tag || t),
    averageRating: stats.averageRating,
    reviewCount: stats.reviewCount,
    ratingCount: stats.ratingCount,
    ratingDistribution: stats.ratingDistribution,
    sentimentSummary,
  };
}

async function getCachedCategoriesWithCounts(prismaClient) {
  const cached = await getCacheValue('categories:all');
  if (cached) {
    return { data: cached, cacheHit: true };
  }

  const rows = await prismaClient.category.findMany({
    where: { isActive: true },
    orderBy: { name: 'asc' },
    include: {
      _count: {
        select: {
          products: { where: { isActive: true } },
        },
      },
    },
  });

  const formatted = rows.map((c) => ({
    ...c,
    productCount: c._count?.products ?? 0,
  }));
  await setCacheValue('categories:all', formatted, 30);
  return { data: formatted, cacheHit: false };
}

async function getCachedFilterMetadata(prismaClient) {
  const cached = await getCacheValue('products:filters');
  if (cached) {
    return { data: cached, cacheHit: true };
  }

  const [brandRows, priceAgg, tags] = await Promise.all([
    prismaClient.product.findMany({
      where: { isActive: true },
      distinct: ['brand'],
      select: { brand: true },
    }),
    prismaClient.product.aggregate({
      where: { isActive: true },
      _min: { minPrice: true },
      _max: { minPrice: true },
    }),
    prismaClient.productTag.findMany({
      orderBy: { name: 'asc' },
    }),
  ]);

  const brandMap = new Map();
  for (const p of brandRows || []) {
    if (p.brand) {
      const key = p.brand.toLowerCase();
      if (!brandMap.has(key)) {
        brandMap.set(key, p.brand);
      }
    }
  }

  const payload = {
    brands: Array.from(brandMap.values()).sort((a, b) => a.localeCompare(b)),
    tags: tags || [],
    priceRange: {
      min: priceAgg?._min?.minPrice ?? 0,
      max: priceAgg?._max?.minPrice ?? 0,
    },
  };

  await setCacheValue('products:filters', payload, 30);
  return { data: payload, cacheHit: false };
}

module.exports = {
  PRODUCT_CARD_INCLUDE,
  PRODUCT_DETAIL_INCLUDE,
  computeReviewStats,
  loadBatchedReviewStatsMap,
  resolveProductIdsMeetingMinRating,
  formatProductListItem,
  formatProductsWithBatchedStats,
  formatProductDetail,
  getCachedCategoriesWithCounts,
  getCachedFilterMetadata,
};
