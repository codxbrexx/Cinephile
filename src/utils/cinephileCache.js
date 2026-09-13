// Memory cache for active concurrent requests to prevent duplicate fetching
const inFlightRequests = new Map();

/**
 * Fetches a URL with request deduplication and client-side caching in localStorage/sessionStorage.
 * 
 * @param {string} url - The URL to fetch.
 * @param {'local' | 'session'} cacheType - Storage type to use ('local' = localStorage, 'session' = sessionStorage).
 * @param {number} ttlMs - Cache TTL in milliseconds.
 * @returns {Promise<any>} Resolves to parsed JSON response data.
 */
export async function fetchWithCache(url, cacheType = 'session', ttlMs = 10 * 60 * 1000) {
  // 1. Return in-flight promise if the exact same URL is currently fetching
  if (inFlightRequests.has(url)) {
    return inFlightRequests.get(url);
  }

  // 2. Check storage cache
  const storage = cacheType === 'local' ? localStorage : sessionStorage;
  const cacheKey = `cinephile_api_cache_${url}`;

  try {
    const cached = storage.getItem(cacheKey);
    if (cached) {
      const { data, timestamp } = JSON.parse(cached);
      
      // Invalidate stale detail cache missing detailPath
      const result = data?.data ?? data;
      if (result && result.subjectId && !result.detailPath) {
        // Stale detail data, force network request by bypassing cache
      } else if (Date.now() - timestamp < ttlMs) {
        return data;
      }
    }
  } catch (e) {
    // Ignore storage errors (like quota exceeded or private browsing restrictions)
  }

  // 3. Perform network request and cache the result
  const promise = (async () => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = await res.json();
      
      if (json && json.ok !== false) {
        // For search results: only cache non-empty arrays to avoid poisoning the cache
        // with empty results caused by temporary proxy failures (would block recovery for TTL duration).
        const isSearchUrl = url.includes('action=search');
        const hasData = !isSearchUrl || (Array.isArray(json.data) && json.data.length > 0);
        if (hasData) {
          try {
            storage.setItem(cacheKey, JSON.stringify({
              data: json,
              timestamp: Date.now()
            }));
          } catch (e) {
            // Ignore storage write issues
          }
        }
      }

      return json;
    } finally {
      // Remove from in-flight map when finished
      inFlightRequests.delete(url);
    }
  })();

  inFlightRequests.set(url, promise);
  return promise;
}

/**
 * Prefetch the Cinephile search result on hover so it's in cache when the user clicks.
 *
 * Uses the same URL format and cache parameters as useCinephileStream's mbFetch,
 * so the result is immediately available as a cache hit on click.
 * Fire-and-forget — errors are silently ignored.
 *
 * @param {string} title  - Movie/show title
 * @param {'movie'|'tv'}  type  - Content type
 */
export function prefetchCinephileSearch(title, type) {
  if (!title || !type) return;
  try {
    const base = getApiBase();
    const params = new URLSearchParams({ action: 'search', q: title, type });
    const url = `${base}?${params.toString()}`;
    // fetchWithCache deduplicates in-flight calls — safe to call on every hover
    fetchWithCache(url, 'session', 10 * 60 * 1000).catch(() => {});
  } catch (_) {}
}

const prefetchTimers = new Map();

/**
 * Prefetch the Cinephile detail result on hover so it's in cache when the user clicks.
 * Uses a 120ms hover-intent threshold so sweeping the mouse fast over cards doesn't spam requests.
 *
 * @param {string} slug      - Movie/show URL slug
 * @param {string} subjectId - Content subject ID
 */
export function prefetchCinephileDetail(slug, subjectId) {
  if (!slug) return;
  try {
    const base = getApiBase();
    let url = `${base}?action=detail&slug=${encodeURIComponent(slug)}`;
    if (subjectId) url += `&subjectId=${encodeURIComponent(subjectId)}`;

    // Skip setting duplicate timers if already queued or fetching
    if (prefetchTimers.has(url) || inFlightRequests.has(url)) return;

    const timer = setTimeout(() => {
      prefetchTimers.delete(url);
      fetchWithCache(url, 'local', 24 * 60 * 60 * 1000).catch(() => {});
    }, 120); // 120ms hover-intent threshold

    prefetchTimers.set(url, timer);
  } catch (_) {}
}

export const getApiBase = () => {
  let base = import.meta.env.VITE_API_BASE;
  if (base && typeof base === 'string' && base.trim()) {
    base = base.trim().replace(/\/+$/, '');
    if (base.endsWith('/api/cinephile')) {
      return base;
    }
    return `${base}/api/cinephile`;
  }

  if (typeof window !== 'undefined' && window.location) {
    const host = window.location.hostname;
    if (host.includes('cinephile.live') || host.includes('pages.dev')) {
      return 'https://api.cinephile.live/api/cinephile';
    }
  }

  return '/api/cinephile';
};



