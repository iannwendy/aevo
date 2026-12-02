/**
 * Bounded Server-Side Rendering (SSR) API Fetch Helper
 * Enforces an AbortController timeout so slow/restarting API containers never hang
 * Next.js SSR rendering or metadata generation.
 */
function getSsrApiUrl() {
  return (
    process.env.INTERNAL_API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://localhost:3001'
  );
}

export async function ssrFetchWithStatus(path, { timeoutMs = 4000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${getSsrApiUrl()}${path}`, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (res.status === 404) {
      return { data: null, notFound: true, status: 404 };
    }
    if (!res.ok) {
      return { data: null, notFound: false, status: res.status };
    }
    const data = await res.json();
    return { data, notFound: false, status: res.status };
  } catch {
    return { data: null, notFound: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

export async function ssrFetchJson(path, options = {}) {
  const { data } = await ssrFetchWithStatus(path, options);
  return data;
}
