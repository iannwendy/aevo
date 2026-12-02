const express = require('express');
const router = express.Router();
const prisma = require('../../utils/prisma');
const { authMiddleware, adminOnly } = require('../../middleware/auth');
const {
  getSimpleDashboardData,
  getAdvancedDashboardData,
} = require('./analytics.service');

// Simple Dashboard (parallel SQL aggregation + short-TTL Redis cache)
router.get('/simple', authMiddleware, adminOnly, async (req, res) => {
  try {
    const { data, cacheHit } = await getSimpleDashboardData(prisma);
    res.setHeader('X-Cache', cacheHit ? 'HIT' : 'MISS');
    res.json(data);
  } catch (error) {
    console.error('Simple dashboard error:', error);
    res.status(500).json({ error: 'Failed to fetch dashboard data' });
  }
});

// Advanced Dashboard (SQL GROUP BY + multi-year comparison + productTypesByInterval + Redis cache)
router.get('/advanced', authMiddleware, adminOnly, async (req, res) => {
  try {
    const { data, cacheHit } = await getAdvancedDashboardData(prisma, req.query);
    res.setHeader('X-Cache', cacheHit ? 'HIT' : 'MISS');
    res.json({
      ...data,
      productTypesByInterval: data.productTypesByInterval,
    });
  } catch (error) {
    console.error('Advanced dashboard error:', error);
    res.status(500).json({ error: 'Failed to fetch advanced analytics' });
  }
});

module.exports = router;
