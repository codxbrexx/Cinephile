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
      if (Date.now() - timestamp < ttlMs) {
        return data;
      }
    }
  } catch (e) {
    // Ignore storage errors (like quota exceeded or private browsing restrictions)
  }

  // 3. Perform network request and cache the result
  const promise = (async () => {
    try {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = await res.json();
      
      if (json && json.ok !== false) {
        try {
          storage.setItem(cacheKey, JSON.stringify({
            data: json,
            timestamp: Date.now()
          }));
        } catch (e) {
          // Ignore storage write issues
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
