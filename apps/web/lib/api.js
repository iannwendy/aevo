export const API_URL =
  typeof window !== 'undefined' &&
  window.location.hostname !== 'localhost' &&
  window.location.hostname !== '127.0.0.1'
    ? window.location.origin
    : process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

const BASE_URL = `${API_URL}/api`;
const inflightGets = new Map();
let mutationEpoch = 0;

function cloneResponseData(data) {
  if (data === null || data === undefined || typeof data !== 'object') {
    return data;
  }
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(data);
    } catch {
      // Fall through to JSON clone
    }
  }
  try {
    return JSON.parse(JSON.stringify(data));
  } catch {
    return data;
  }
}

function invalidateInflightGets() {
  mutationEpoch += 1;
  inflightGets.clear();
}

function buildUrl(path, params) {
  const fullPath = path.startsWith('http://') || path.startsWith('https://')
    ? path
    : `${BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;

  if (!params || typeof params !== 'object') {
    return fullPath;
  }

  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null) {
          searchParams.append(key, String(item));
        }
      }
    } else {
      searchParams.append(key, String(value));
    }
  }

  const qs = searchParams.toString();
  if (!qs) return fullPath;
  return `${fullPath}${fullPath.includes('?') ? '&' : '?'}${qs}`;
}

async function parseResponseBody(res) {
  if (res.status === 204 || res.status === 205) {
    return null;
  }
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      return await res.json();
    } catch {
      return null;
    }
  }
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function executeRequest(method, path, data, config = {}) {
  const upperMethod = String(method || 'GET').toUpperCase();
  const isMutation = upperMethod !== 'GET' && upperMethod !== 'HEAD';
  const url = buildUrl(path, config.params);
  const canDedup =
    upperMethod === 'GET' && !config.signal && !config.headers;

  if (isMutation) {
    invalidateInflightGets();
  }

  const dedupKey = `${mutationEpoch}:${url}`;
  if (canDedup && inflightGets.has(dedupKey)) {
    return inflightGets.get(dedupKey).then((result) => ({
      ...result,
      data: cloneResponseData(result.data),
    }));
  }

  const headers = {
    Accept: 'application/json',
    ...(config.headers || {}),
  };

  let body;
  if (data !== undefined && isMutation) {
    if (typeof FormData !== 'undefined' && data instanceof FormData) {
      body = data;
    } else if (typeof data === 'string') {
      if (!headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = 'application/json';
      }
      body = data;
    } else {
      if (!headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = 'application/json';
      }
      body = JSON.stringify(data);
    }
  }

  const promise = (async () => {
    try {
      const res = await fetch(url, {
        method: upperMethod,
        credentials: 'include',
        headers,
        body,
        signal: config.signal,
      });

      const parsedData = await parseResponseBody(res);

      if (!res.ok) {
        const message =
          (parsedData && (parsedData.error || parsedData.message)) ||
          `Request failed with status code ${res.status}`;
        const err = new Error(message);
        err.isAxiosError = true;
        err.status = res.status;
        err.response = {
          status: res.status,
          statusText: res.statusText,
          data: parsedData,
          headers: res.headers,
        };
        throw err;
      }

      return {
        data: parsedData,
        status: res.status,
        statusText: res.statusText,
        headers: res.headers,
      };
    } finally {
      if (canDedup && inflightGets.get(dedupKey) === promise) {
        inflightGets.delete(dedupKey);
      }
      if (isMutation) {
        invalidateInflightGets();
      }
    }
  })();

  if (canDedup) {
    inflightGets.set(dedupKey, promise);
    return promise.then((result) => ({
      ...result,
      data: cloneResponseData(result.data),
    }));
  }

  return promise;
}

const apiClient = {
  request: (config = {}) =>
    executeRequest(config.method || 'GET', config.url || '', config.data, config),
  get: (url, config) => executeRequest('GET', url, undefined, config),
  post: (url, data, config) => executeRequest('POST', url, data, config),
  put: (url, data, config) => executeRequest('PUT', url, data, config),
  patch: (url, data, config) => executeRequest('PATCH', url, data, config),
  delete: (url, config) => executeRequest('DELETE', url, config?.data, config),
};

export default apiClient;

// Auth API
export const authApi = {
  register: (data) => apiClient.post('/auth/register', data),
  login: (data) => apiClient.post('/auth/login', data),
  logout: () => apiClient.post('/auth/logout'),
  forgotPassword: (data) => apiClient.post('/auth/forgot-password', data),
  resetPassword: (data) => apiClient.post('/auth/reset-password', data),
  getProfile: () => apiClient.get('/auth/profile'),
  updateProfile: (data) => apiClient.put('/auth/profile', data),
  changePassword: (data) => apiClient.put('/auth/password', data),
  googleAuth: () => apiClient.get('/auth/google'),
  facebookAuth: () => apiClient.get('/auth/facebook'),
};

// Products API
export const productsApi = {
  getAll: (params) => apiClient.get('/products', { params }),
  getAdminAll: (params) => apiClient.get('/products/admin/all', { params }),
  getNewArrivals: (params) => apiClient.get('/products/new-arrivals', { params }),
  getBestSellers: (params) => apiClient.get('/products/best-sellers', { params }),
  getHomeFeed: () => apiClient.get('/products/home-feed'),
  getFilters: () => apiClient.get('/products/filters'),
  getById: (id) => apiClient.get(`/products/${id}`),
  getBySlug: (slug) => apiClient.get(`/products/slug/${slug}`),
  search: (q, params = {}) => apiClient.get('/products/search', { params: { q, ...params } }),
  create: (data) => apiClient.post('/products', data),
  update: (id, data) => apiClient.put(`/products/${id}`, data),
  delete: (id) => apiClient.delete(`/products/${id}`),
  addVariant: (productId, data) => apiClient.post(`/products/${productId}/variants`, data),
  updateVariant: (productId, variantId, data) =>
    apiClient.put(`/products/${productId}/variants/${variantId}`, data),
  updateVariantInventory: (variantId, inventory) =>
    apiClient.put(`/products/variants/${variantId}/inventory`, { inventory }),
  deleteVariant: (productId, variantId) =>
    apiClient.delete(`/products/${productId}/variants/${variantId}`),
};

// Categories API
export const categoriesApi = {
  getAll: () => apiClient.get('/categories'),
  getById: (id) => apiClient.get(`/categories/${id}`),
  create: (data) => apiClient.post('/categories', data),
  update: (id, data) => apiClient.put(`/categories/${id}`, data),
  delete: (id) => apiClient.delete(`/categories/${id}`),
};

// Cart API
export const cartApi = {
  getCart: () => apiClient.get('/cart'),
  addItem: (data) => apiClient.post('/cart/items', data),
  updateItem: (itemId, data) => apiClient.put(`/cart/items/${itemId}`, data),
  removeItem: (itemId) => apiClient.delete(`/cart/items/${itemId}`),
  clearCart: () => apiClient.delete('/cart'),
};

// Orders API
export const ordersApi = {
  create: (data) => apiClient.post('/orders', data),
  getAll: () => apiClient.get('/orders'),
  getAdminAll: (params) => apiClient.get('/orders/admin/all', { params }),
  getById: (id) => apiClient.get(`/orders/${id}`),
  getByOrderNumber: (orderNumber) => apiClient.get(`/orders/number/${orderNumber}`),
  updateStatus: (id, status, note) => apiClient.put(`/orders/${id}/status`, { status, note }),
};

// Addresses API (Customer)
export const addressesApi = {
  getAll: () => apiClient.get('/users/addresses'),
  create: (data) => apiClient.post('/users/addresses', data),
  update: (id, data) => apiClient.put(`/users/addresses/${id}`, data),
  setDefault: (id) => apiClient.put(`/users/addresses/${id}/default`),
  delete: (id) => apiClient.delete(`/users/addresses/${id}`),
};

// Discounts API
export const discountsApi = {
  validate: (code, params) => apiClient.get(`/discounts/validate/${code}`, { params }),
  getAll: () => apiClient.get('/discounts'),
  getById: (id) => apiClient.get(`/discounts/${id}`),
  create: (data) => apiClient.post('/discounts', data),
  update: (id, data) => apiClient.put(`/discounts/${id}`, data),
  delete: (id) => apiClient.delete(`/discounts/${id}`),
};

// Reviews API
export const reviewsApi = {
  getByProduct: (productId) => apiClient.get(`/reviews/product/${productId}`),
  create: (data) => apiClient.post('/reviews', data),
  update: (id, data) => apiClient.put(`/reviews/${id}`, data),
  delete: (id) => apiClient.delete(`/reviews/${id}`),
};

// Loyalty API
export const loyaltyApi = {
  getPoints: () => apiClient.get('/loyalty/points'),
  getHistory: () => apiClient.get('/loyalty/history'),
};

// Users API (Admin)
export const usersApi = {
  getAll: (params) => apiClient.get('/users', { params }),
  getById: (id) => apiClient.get(`/users/${id}`),
  update: (id, data) => apiClient.put(`/users/${id}`, data),
  ban: (id) => apiClient.put(`/users/${id}/ban`),
  unban: (id) => apiClient.put(`/users/${id}/unban`),
};

// Analytics API (Admin)
export const analyticsApi = {
  getSimpleDashboard: () => apiClient.get('/analytics/simple'),
  getAdvancedDashboard: (params) => apiClient.get('/analytics/advanced', { params }),
};

// Elasticsearch Search API (Phase 6 Bonus)
export const searchApi = {
  search: (params) => apiClient.get('/search/elasticsearch', { params }),
  suggest: (q, limit = 6) => apiClient.get('/search/suggest', { params: { q, limit } }),
  health: () => apiClient.get('/search/health'),
  reindex: () => apiClient.post('/search/reindex'),
  benchmark: (params) => apiClient.get('/search/benchmark', { params }),
};

// AI Features API (Phase 6 Bonus)
export const aiApi = {
  chat: (data) => apiClient.post('/ai/chat', data),
  imageSearch: (data) => apiClient.post('/ai/image-search', data),
  analyzeSentiment: (data) => apiClient.post('/ai/sentiment', data),
  getProductSentiment: (productId) => apiClient.get(`/ai/sentiment/product/${productId}`),
};

// Microservices & Gateway API (Phase 6 Bonus)
export const microservicesApi = {
  getStatus: () => apiClient.get('/microservices/status'),
  publishEvent: (data) => apiClient.post('/microservices/events/publish', data),
  getEventHistory: (limit = 25) =>
    apiClient.get('/microservices/events/history', { params: { limit } }),
};
