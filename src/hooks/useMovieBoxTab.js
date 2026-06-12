import { useState, useEffect } from 'react';

const getCacheKey = (tabId) => `cinephile_cache_tab_${tabId}`;

const getCachedData = (tabId) => {
  try {
    const cached = localStorage.getItem(getCacheKey(tabId));
    return cached ? JSON.parse(cached) : null;
  } catch (e) {
    return null;
  }
};

/**
 * Fetches a MovieBox tab (Movies / TV / 0=Home) section list with Stale-While-Revalidate caching.
 * @param {string} tabId - 'Movie', 'TV', 'Animation', '0', etc.
 */
export function useMovieBoxTab(tabId = '0') {
  const [data, setData] = useState(() => getCachedData(tabId));
  const [loading, setLoading] = useState(!data);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const cached = getCachedData(tabId);
    setData(cached);
    if (!cached) {
      setLoading(true);
    }

    const base = (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'))
      ? ''
      : 'https://cinephile1.vercel.app';
    fetch(`${base}/api/moviebox?action=tabcontent&tabId=${encodeURIComponent(tabId)}`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(json => {
        if (cancelled) return;
        const result = json.data ?? json;
        try {
          localStorage.setItem(getCacheKey(tabId), JSON.stringify(result));
        } catch (e) {
          // ignore localStorage quota errors
        }
        setData(result);
        setError(null);
      })
      .catch(e => {
        if (!cancelled && !cached) setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [tabId]);

  return { data, loading, error };
}
