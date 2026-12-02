const {
  getCacheValue,
  setCacheValue,
  publishSocketEvent,
  invalidateStorefrontCache,
} = require('../../utils/redis');
const { publishDomainEvent } = require('../../utils/eventBus');
const elasticsearchUtils = require('../../utils/elasticsearch');
const {
  enrichReviewWithSentiment,
  computeSentimentSummary,
} = require('../../utils/sentiment');

function buildReviewStats(reviews = []) {
  const ratings = reviews.filter(
    (r) => typeof r.rating === 'number' && r.rating >= 1 && r.rating <= 5
  );
  const avgRating = ratings.length
    ? Number((ratings.reduce((sum, r) => sum + r.rating, 0) / ratings.length).toFixed(1))
    : 0;

  return {
    averageRating: avgRating,
    totalReviews: reviews.length,
    ratingCount: ratings.length,
    ratingDistribution: {
      5: ratings.filter((r) => r.rating === 5).length,
      4: ratings.filter((r) => r.rating === 4).length,
      3: ratings.filter((r) => r.rating === 3).length,
      2: ratings.filter((r) => r.rating === 2).length,
      1: ratings.filter((r) => r.rating === 1).length,
    },
  };
}

async function getCachedProductReviewsSummary(prismaClient, productId) {
  const cacheKey = `reviews:product:${productId}`;
  const cached = await getCacheValue(cacheKey);
  if (cached) {
    return { data: cached, cacheHit: true };
  }

  const reviews = await prismaClient.review.findMany({
    where: { productId },
    include: {
      user: { select: { id: true, fullName: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  const enrichedReviews = reviews.map(enrichReviewWithSentiment);
  const stats = buildReviewStats(enrichedReviews);
  const sentimentSummary = computeSentimentSummary(enrichedReviews);

  const payload = {
    reviews: enrichedReviews,
    ...stats,
    sentimentSummary,
  };

  await setCacheValue(cacheKey, payload, 30);
  return { data: payload, cacheHit: false };
}

function paginateProductReviewsPayload(summaryPayload, query = {}) {
  const hasPaginationParams =
    (query.page !== undefined && query.page !== '') ||
    (query.limit !== undefined && query.limit !== '');

  if (!hasPaginationParams) {
    return summaryPayload;
  }

  const allReviews = Array.isArray(summaryPayload?.reviews) ? summaryPayload.reviews : [];
  const total = allReviews.length;
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.max(1, Math.min(200, parseInt(query.limit, 10) || 20));
  const skip = (page - 1) * limit;

  return {
    ...summaryPayload,
    reviews: allReviews.slice(skip, skip + limit),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

async function broadcastAndSyncReviewMutation({
  app,
  productId,
  socketEvent,
  socketPayload,
  domainEvent,
  domainPayload,
}) {
  await invalidateStorefrontCache();

  const room = `product-${productId}`;
  const io = app?.get?.('io');
  if (io) {
    io.to(room).emit(socketEvent, socketPayload);
  }

  publishSocketEvent(socketEvent, room, socketPayload).catch(() => {});
  if (typeof elasticsearchUtils.syncSingleProductToElasticsearch === 'function') {
    elasticsearchUtils.syncSingleProductToElasticsearch(productId).catch(() => {});
  }
  if (domainEvent) {
    publishDomainEvent(domainEvent, domainPayload).catch(() => {});
  }
}

module.exports = {
  buildReviewStats,
  getCachedProductReviewsSummary,
  paginateProductReviewsPayload,
  broadcastAndSyncReviewMutation,
};
