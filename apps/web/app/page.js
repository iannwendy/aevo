import { cookies } from 'next/headers';
import SiteHeader from '../components/SiteHeader';
import SiteFooter from '../components/SiteFooter';
import HomeClient from '../components/home/HomeClient';
import {
  LOCALE_COOKIE_NAME,
  normalizeLocale,
  translate,
  formatAevoTitle,
} from '../lib/i18n/dictionaries';

const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL || process.env.CLIENT_URL || 'http://localhost:3000';

export async function generateMetadata() {
  const cookieStore = cookies();
  const locale = normalizeLocale(cookieStore.get(LOCALE_COOKIE_NAME)?.value);
  const title = formatAevoTitle(translate(locale, 'pageTitles.home'));
  const description = 'Discover exceptional hardware for everything you create.';
  return {
    title,
    description,
    alternates: {
      canonical: '/',
    },
    openGraph: {
      title,
      description,
      url: `${SITE_URL}/`,
      siteName: 'AEVO',
      locale: locale === 'vi' ? 'vi_VN' : 'en_US',
      type: 'website',
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
    },
  };
}

const API_URL =
  process.env.INTERNAL_API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

async function fetchJsonSafe(path) {
  try {
    const res = await fetch(`${API_URL}${path}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

const EMPTY_CATEGORY_SHOWCASE = {
  products: [],
  pagination: { page: 1, limit: 4, total: 0, totalPages: 1 },
};

export default async function HomePage() {
  // Single aggregated SSR fetch backed by Redis cache (replaces 6 separate HTTP calls)
  const feed = await fetchJsonSafe('/api/products/home-feed');

  const initialData = {
    newArrivals: Array.isArray(feed?.newArrivals) ? feed.newArrivals : [],
    bestSellers: Array.isArray(feed?.bestSellers) ? feed.bestSellers : [],
    categories: Array.isArray(feed?.categories) ? feed.categories : [],
    categoryProducts: {
      laptops: feed?.categoryProducts?.laptops || EMPTY_CATEGORY_SHOWCASE,
      components: feed?.categoryProducts?.components || EMPTY_CATEGORY_SHOWCASE,
      monitors: feed?.categoryProducts?.monitors || EMPTY_CATEGORY_SHOWCASE,
    },
  };

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'AEVO',
      url: SITE_URL,
      potentialAction: {
        '@type': 'SearchAction',
        target: `${SITE_URL}/products?search={search_term_string}`,
        'query-input': 'required name=search_term_string',
      },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'ComputerStore',
      name: 'AEVO',
      url: SITE_URL,
      description: 'Discover exceptional hardware for everything you create.',
      currenciesAccepted: 'VND',
      priceRange: '₫₫₫',
    },
  ];

  return (
    <main className="min-h-screen">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd)
            .replace(/</g, '\\u003c')
            .replace(/>/g, '\\u003e')
            .replace(/&/g, '\\u0026'),
        }}
      />
      <SiteHeader />
      <HomeClient initialData={initialData} />
      <SiteFooter />
    </main>
  );
}
