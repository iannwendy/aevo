import { ssrFetchJson } from '../lib/ssr-fetch';

export const dynamic = 'force-dynamic';

const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL || process.env.CLIENT_URL || 'http://localhost:3000';

export default async function sitemap() {
  const now = new Date();
  const entries = [
    {
      url: `${SITE_URL}/`,
      lastModified: now,
      changeFrequency: 'daily',
      priority: 1.0,
    },
    {
      url: `${SITE_URL}/products`,
      lastModified: now,
      changeFrequency: 'daily',
      priority: 0.9,
    },
  ];

  // Prefer the slim Redis-cached /api/products/sitemap index ({ slug, updatedAt } only)
  const slimIndex = await ssrFetchJson('/api/products/sitemap');
  let categories = Array.isArray(slimIndex?.categories) ? slimIndex.categories : null;
  let products = Array.isArray(slimIndex?.products) ? slimIndex.products : null;

  if (!categories || !products) {
    const [categoriesData, productsData] = await Promise.all([
      ssrFetchJson('/api/categories'),
      ssrFetchJson('/api/products?limit=500'),
    ]);
    categories = Array.isArray(categoriesData) ? categoriesData : [];
    products = Array.isArray(productsData?.products) ? productsData.products : [];
  }

  for (const cat of categories) {
    if (cat?.slug) {
      entries.push({
        url: `${SITE_URL}/products?category=${encodeURIComponent(cat.slug)}`,
        lastModified: cat.updatedAt ? new Date(cat.updatedAt) : now,
        changeFrequency: 'daily',
        priority: 0.8,
      });
    }
  }

  for (const product of products) {
    if (product?.slug) {
      entries.push({
        url: `${SITE_URL}/products/${encodeURIComponent(product.slug)}`,
        lastModified: product.updatedAt ? new Date(product.updatedAt) : now,
        changeFrequency: 'weekly',
        priority: 0.8,
      });
    }
  }

  return entries;
}
