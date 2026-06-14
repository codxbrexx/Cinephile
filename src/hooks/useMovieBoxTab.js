import { useState, useEffect } from 'react';

const getCacheKey = (tabId) => `cinephile_cache_tab_${tabId}`;
const CACHE_TTL = 12 * 60 * 60 * 1000; // 12 hours client cache

const getCachedRecord = (tabId) => {
  try {
    const cached = localStorage.getItem(getCacheKey(tabId));
    return cached ? JSON.parse(cached) : null;
  } catch (e) {
    return null;
  }
};

/**
 * Fetches a MovieBox tab (Movies / TV / 0=Home) section list with caching.
 * @param {string} tabId - 'Movie', 'TV', 'Animation', '0', etc.
 */
export function useMovieBoxTab(tabId = '0') {
  const cachedRecord = getCachedRecord(tabId);
  const initialData = cachedRecord ? cachedRecord.data : null;

  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(!data);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const record = getCachedRecord(tabId);
    
    // Check if cache is fresh
    if (record && record.timestamp && (Date.now() - record.timestamp < CACHE_TTL)) {
      setData(record.data);
      setLoading(false);
      return;
    }

    if (!data) {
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
          localStorage.setItem(getCacheKey(tabId), JSON.stringify({ data: result, timestamp: Date.now() }));
        } catch (e) {
          // ignore localStorage quota errors
        }
        setData(result);
        setError(null);
      })
      .catch(e => {
        if (!cancelled && !data) setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [tabId]);

  return { data, loading, error };
}
