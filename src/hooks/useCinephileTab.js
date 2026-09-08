import { useState, useEffect } from 'react';
import { getApiBase } from '../utils/cinephileCache';

const getCacheKey = (tabId) => `cinephile_cache_tab_${tabId}`;
const CACHE_TTL = 30 * 60 * 1000; // 30 minutes client cache

const getValidCachedRecord = (tabId) => {
  try {
    const cached = localStorage.getItem(getCacheKey(tabId));
    if (!cached) return null;
    const parsed = JSON.parse(cached);
    const sections = parsed?.data?.sections;
    if (Array.isArray(sections) && sections.length > 0) {
      return parsed;
    }
    // Remove invalid cache record
    localStorage.removeItem(getCacheKey(tabId));
    return null;
  } catch (e) {
    return null;
  }
};

/**
 * Fetches a Cinephile tab (Movies / TV / 0=Home) section list with caching and error handling.
 * @param {string} tabId - 'Movie', 'TV', 'Animation', '0', etc.
 */
export function useCinephileTab(tabId = '0') {
  const cachedRecord = getValidCachedRecord(tabId);
  const initialData = cachedRecord ? cachedRecord.data : null;

  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const record = getValidCachedRecord(tabId);
    
    // Check if cache is fresh and contains valid sections
    if (record && record.timestamp && (Date.now() - record.timestamp < CACHE_TTL)) {
      const hasSections = Array.isArray(record.data?.sections) && record.data.sections.length > 0;
      if (hasSections) {
        setData(record.data);
        setLoading(false);
        setError(null);
        return;
      }
    }

    // Stale-While-Revalidate: render stale cache immediately while fetching fresh data in background
    if (record && Array.isArray(record.data?.sections) && record.data.sections.length > 0) {
      setData(record.data);
      setLoading(false);
      setError(null);
    } else if (!initialData) {
      setLoading(true);
    }

    const base = getApiBase();

    const fetchTabFeed = async () => {
      let tabRes = null;

      // Primary: try tabcontent action
      try {
        const r = await fetch(`${base}?action=tabcontent&tabId=${encodeURIComponent(tabId)}`);
        if (r.ok) {
          const json = await r.json();
          if (json && json.ok !== false) {
            const res = json.data ?? json;
            if (res && Array.isArray(res.sections) && res.sections.length > 0) {
              tabRes = res;
            }
          }
        }
      } catch (_) {}

      // Fallback: try action=home if tabcontent failed or returned empty
      if (!tabRes) {
        try {
          const r2 = await fetch(`${base}?action=home`);
          if (r2.ok) {
            const json2 = await r2.json();
            if (json2 && json2.ok !== false) {
              const res2 = json2.data ?? json2;
              if (res2 && Array.isArray(res2.sections) && res2.sections.length > 0) {
                tabRes = res2;
              }
            }
          }
        } catch (_) {}
      }

      if (cancelled) return;

      if (tabRes) {
        try {
          localStorage.setItem(getCacheKey(tabId), JSON.stringify({ data: tabRes, timestamp: Date.now() }));
        } catch (_) {}
        setData(tabRes);
        setError(null);
      } else {
        if (!data || !Array.isArray(data.sections) || data.sections.length === 0) {
          setError('Failed to load tab content');
        }
      }
      setLoading(false);
    };

    fetchTabFeed();
    return () => { cancelled = true; };
  }, [tabId]);

  return { data, loading, error };
}

