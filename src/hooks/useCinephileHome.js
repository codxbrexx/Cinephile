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

    // If fresh cache exists, use it and avoid network call
    if (record && record.timestamp && (Date.now() - record.timestamp < CACHE_TTL)) {
      const hasSections = Array.isArray(record.data?.sections) && record.data.sections.length > 0;
      if (hasSections) {
        setData(record.data);
        setLoading(false);
        setError(null);
        return;
      }
    }

    // Stale-While-Revalidate: If stale cache exists, render it immediately while fetching fresh data in background
    if (record && Array.isArray(record.data?.sections) && record.data.sections.length > 0) {
      setData(record.data);
      setLoading(false);
      setError(null);
    } else if (!initialData) {
      setLoading(true);
    }
    const base = getApiBase();

    const fetchHomeFeed = async () => {
      let homeRes = null;

      // Primary: try action=home
      try {
        const r = await fetch(`${base}?action=home`);
        if (r.ok) {
          const json = await r.json();
          if (json && json.ok !== false) {
            const res = json.data ?? json;
            if (res && Array.isArray(res.sections) && res.sections.length > 0) {
              homeRes = res;
            }
          }
        }
      } catch (_) {}

      // Fallback: try action=tabcontent&tabId=0 if action=home fails or returns empty
      if (!homeRes) {
        try {
          const r2 = await fetch(`${base}?action=tabcontent&tabId=0`);
          if (r2.ok) {
            const json2 = await r2.json();
            if (json2 && json2.ok !== false) {
              const res2 = json2.data ?? json2;
              if (res2 && Array.isArray(res2.sections) && res2.sections.length > 0) {
                homeRes = res2;
              }
            }
          }
        } catch (_) {}
      }

      if (cancelled) return;

      if (homeRes) {
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({ data: homeRes, timestamp: Date.now() }));
        } catch (_) {}
        setData(homeRes);
        setError(null);
      } else {
        if (!data || !Array.isArray(data.sections) || data.sections.length === 0) {
          setError('Failed to load home content');
        }
      }
      setLoading(false);
    };

    fetchHomeFeed();
    return () => { cancelled = true; };
  }, []);

  return { data, loading, error };
}

