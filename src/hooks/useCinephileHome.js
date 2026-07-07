import { useState, useEffect } from 'react';
import { getApiBase } from '../utils/cinephileCache';

const CACHE_KEY = 'cinephile_cache_home';
const CACHE_TTL = 30 * 60 * 1000; // 30 minutes client cache

const getCachedRecord = () => {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    return cached ? JSON.parse(cached) : null;
  } catch (e) {
    return null;
  }
};

/**
 * Fetches the Cinephile home feed (Banner + Trending Now + Hot + Cinema etc.)
 * via /api/cinephile?action=home with caching.
 */
export function useCinephileHome() {
  const cachedRecord = getCachedRecord();
  const initialData = cachedRecord ? cachedRecord.data : null;

  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(!data);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const record = getCachedRecord();

    // Skip network request if cache is fresh and not empty
    if (record && record.timestamp && (Date.now() - record.timestamp < CACHE_TTL)) {
      const hasSections = record.data?.sections && record.data.sections.length > 0;
      if (hasSections) {
        setData(record.data);
        setLoading(false);
        return;
      }
    }

    if (!data) {
      setLoading(true);
    }
    const base = getApiBase();
    fetch(`${base}?action=home`)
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
