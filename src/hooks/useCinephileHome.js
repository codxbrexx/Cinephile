import { useState, useEffect } from 'react';
import { getApiBase } from '../utils/cinephileCache';

const CACHE_KEY = 'cinephile_cache_home';
const CACHE_TTL = 30 * 60 * 1000; // 30 minutes client cache

const getValidCachedRecord = () => {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (!cached) return null;
    const parsed = JSON.parse(cached);
    const sections = parsed?.data?.sections;
    if (Array.isArray(sections) && sections.length > 0) {
      return parsed;
    }
    // Remove invalid cache record
    localStorage.removeItem(CACHE_KEY);
    return null;
  } catch (e) {
    return null;
  }
};

/**
 * Fetches the Cinephile home feed (Banner + Trending Now + Hot + Cinema etc.)
 * via /api/cinephile?action=home with caching and error recovery.
 */
export function useCinephileHome() {
  const cachedRecord = getValidCachedRecord();
  const initialData = cachedRecord ? cachedRecord.data : null;

  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const record = getValidCachedRecord();

    // Skip network request if cache is fresh and contains sections
    if (record && record.timestamp && (Date.now() - record.timestamp < CACHE_TTL)) {
      const hasSections = Array.isArray(record.data?.sections) && record.data.sections.length > 0;
      if (hasSections) {
        setData(record.data);
        setLoading(false);
        setError(null);
        return;
      }
    }

    if (!initialData) {
      setLoading(true);
    }
    const base = getApiBase();
    fetch(`${base}?action=home`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(json => {
        if (cancelled) return;
        if (!json || json.ok === false) {
          throw new Error(json?.error || 'Failed to load home content');
        }
        const result = json.data ?? json;
        if (!result || !Array.isArray(result.sections) || result.sections.length === 0) {
          throw new Error('No content sections returned from server');
        }
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({ data: result, timestamp: Date.now() }));
        } catch (e) {
          // ignore localStorage quota errors
        }
        setData(result);
        setError(null);
      })
      .catch(e => {
        if (!cancelled) {
          // If we don't have valid sections rendering, surface the error
          if (!data || !Array.isArray(data.sections) || data.sections.length === 0) {
            setError(e.message || 'Failed to load home content');
          }
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  return { data, loading, error };
}

