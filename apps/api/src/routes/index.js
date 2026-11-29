const express = require('express');
const router = express.Router();
const {
  GATEWAY_SERVICE_TARGETS,
  isGatewayProxyEnabled,
  createGatewayProxyMiddleware,
} = require('../middleware/gatewayRouter');

// Import module routes
const authRoutes = require('../modules/auth/auth.routes');
const userRoutes = require('../modules/users/users.routes');
const productRoutes = require('../modules/products/products.routes');
const categoryRoutes = require('../modules/categories/categories.routes');
const cartRoutes = require('../modules/cart/cart.routes');
const orderRoutes = require('../modules/orders/orders.routes');
const discountRoutes = require('../modules/discounts/discounts.routes');
const reviewRoutes = require('../modules/reviews/reviews.routes');
const loyaltyRoutes = require('../modules/loyalty/loyalty.routes');
const analyticsRoutes = require('../modules/analytics/analytics.routes');
const searchRoutes = require('../modules/search/search.routes');
const aiRoutes = require('../modules/ai/ai.routes');
const microservicesRoutes = require('../modules/microservices/microservices.routes');

// Optional API Gateway proxy middleware (active when GATEWAY_PROXY_MODE=true;
// falls back seamlessly to local route handlers when microservices are unavailable)
const productServiceProxy = createGatewayProxyMiddleware({
  serviceName: 'product-service',
  urls: GATEWAY_SERVICE_TARGETS['product-service'],
  enabled: isGatewayProxyEnabled,
});
const orderServiceProxy = createGatewayProxyMiddleware({
  serviceName: 'order-service',
  urls: GATEWAY_SERVICE_TARGETS['order-service'],
  enabled: isGatewayProxyEnabled,
});
const userServiceProxy = createGatewayProxyMiddleware({
  serviceName: 'user-service',
  urls: GATEWAY_SERVICE_TARGETS['user-service'],
  enabled: isGatewayProxyEnabled,
});

// Public & domain-routed endpoints
router.use('/auth', userServiceProxy, authRoutes);
router.use('/products', productServiceProxy, productRoutes);
router.use('/categories', productServiceProxy, categoryRoutes);
router.use('/cart', orderServiceProxy, cartRoutes);
router.use('/orders', orderServiceProxy, orderRoutes);
router.use('/discounts', orderServiceProxy, discountRoutes);
router.use('/reviews', productServiceProxy, reviewRoutes);
router.use('/loyalty', userServiceProxy, loyaltyRoutes);

// Phase 6 Bonus routes: Elasticsearch, AI, Microservices & Gateway
router.use('/search', searchRoutes);
router.use('/ai', aiRoutes);
router.use('/microservices', microservicesRoutes);
router.use('/gateway', microservicesRoutes);

// Protected routes
router.use('/users', userServiceProxy, userRoutes);
router.use('/analytics', analyticsRoutes);

module.exports = router;
