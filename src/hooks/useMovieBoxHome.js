import { useState, useEffect } from 'react';

const CACHE_KEY = 'cinephile_cache_home';
const CACHE_TTL = 12 * 60 * 60 * 1000; // 12 hours client cache

const getCachedRecord = () => {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    return cached ? JSON.parse(cached) : null;
  } catch (e) {
    return null;
  }
};

/**
 * Fetches the MovieBox home feed (Banner + Trending Now + Hot + Cinema etc.)
 * via /api/moviebox?action=home with caching.
 */
export function useMovieBoxHome() {
  const cachedRecord = getCachedRecord();
  const initialData = cachedRecord ? cachedRecord.data : null;

  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(!data);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const record = getCachedRecord();

    // Skip network request if cache is fresh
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
    fetch(`${base}/api/moviebox?action=home`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(json => {
        if (cancelled) return;
        const result = json.data ?? json;
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({ data: result, timestamp: Date.now() }));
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
  }, []);

  return { data, loading, error };
}
