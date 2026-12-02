const express = require('express');
const router = express.Router();
const prisma = require('../../utils/prisma');
const {
  analyzeReviewSentiment,
  computeSentimentSummary,
} = require('../../utils/sentiment');
const { rateLimit } = require('../../middleware/rateLimit');
const { optionalAuth } = require('../../middleware/auth');
const { getCachedProductReviewsSummary } = require('../reviews/reviews.service');
const { getGeminiProviderStatus } = require('./gemini.client');
const { handleAiChatRequest } = require('./advisor.service');
const { runVisualImageSearch } = require('./visual-search.service');

const aiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: 'Too many AI assistant requests, please try again later',
});

// 0. Provider & Capabilities Health Check: GET /api/ai/status
router.get('/status', async (req, res) => {
  try {
    const status = await getGeminiProviderStatus();
    res.json({
      geminiConfigured: status.geminiConfigured,
      geminiModel: status.geminiModel,
      providerStatus: status.providerStatus,
      providerNote: status.providerNote,
      fallbackEngine: 'aevo-intelligence-v2 (Multi-Turn Agentic RAG + Elasticsearch BM25)',
      capabilities: [
        'multi-turn-chat-rag',
        'spec-comparison-matrix',
        'workspace-setup-builder',
        'live-order-tracking',
        'live-discount-loyalty-lookup',
        'vision-image-search',
        'bilingual-sentiment',
      ],
    });
  } catch (error) {
    console.error('AI status error:', error);
    res.status(500).json({ error: 'Failed to inspect AI provider status' });
  }
});

// 1. Smart Product Recommendation & Concierge Chatbot: POST /api/ai/chat
router.post('/chat', aiRateLimiter, optionalAuth, async (req, res) => {
  try {
    const result = await handleAiChatRequest({
      body: req.body,
      user: req.user,
    });
    return res.status(result.status).json(result.payload);
  } catch (error) {
    console.error('AI chat error:', error);
    return res.status(500).json({ error: 'Failed to process AI chat request' });
  }
});

// 2. Product Search by Image Upload: POST /api/ai/image-search
router.post('/image-search', aiRateLimiter, async (req, res) => {
  try {
    const result = await runVisualImageSearch(req.body);
    return res.status(result.status).json(result.payload);
  } catch (error) {
    console.error('AI image search error:', error);
    return res.status(500).json({ error: 'Failed to process image search' });
  }
});

// 3. Review Sentiment Analysis: POST /api/ai/sentiment
router.post('/sentiment', aiRateLimiter, async (req, res) => {
  try {
    const { comment, text, rating, reviews } = req.body || {};

    if (Array.isArray(reviews)) {
      if (reviews.length > 50) {
        return res.status(400).json({
          error: 'Batch sentiment analysis cannot exceed 50 reviews per request',
        });
      }
      const analyzedReviews = reviews.map((r) => ({
        ...r,
        sentiment: analyzeReviewSentiment(
          String(r?.comment || r?.text || '').slice(0, 2000),
          r?.rating
        ),
      }));
      const summary = computeSentimentSummary(analyzedReviews);
      return res.json({
        summary,
        reviews: analyzedReviews,
      });
    }

    const inputComment = String(comment ?? text ?? '').trim();
    if (!inputComment && (rating === undefined || rating === null)) {
      return res.status(400).json({ error: 'Comment text or rating is required' });
    }
    if (inputComment.length > 2000) {
      return res.status(400).json({ error: 'Comment text must not exceed 2000 characters' });
    }

    const sentiment = analyzeReviewSentiment(
      inputComment,
      rating !== undefined && rating !== null ? Number(rating) : null
    );
    return res.json({
      comment: inputComment,
      rating: rating ?? null,
      sentiment,
    });
  } catch (error) {
    console.error('AI sentiment analysis error:', error);
    return res.status(500).json({ error: 'Failed to analyze sentiment' });
  }
});

// 4. Cached Product Review Sentiment Summary: GET /api/ai/sentiment/product/:productId
router.get('/sentiment/product/:productId', async (req, res) => {
  try {
    const { productId } = req.params;
    const { data, cacheHit } = await getCachedProductReviewsSummary(prisma, productId);
    res.set('X-Cache', cacheHit ? 'HIT' : 'MISS');
    return res.json({
      productId,
      ...(data?.sentimentSummary || computeSentimentSummary([])),
    });
  } catch (error) {
    console.error('Product sentiment summary error:', error);
    return res.status(500).json({ error: 'Failed to compute product sentiment summary' });
  }
});

module.exports = router;
