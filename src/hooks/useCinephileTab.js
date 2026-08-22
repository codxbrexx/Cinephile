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

    if (!initialData) {
      setLoading(true);
    }

    const base = getApiBase();
    fetch(`${base}?action=tabcontent&tabId=${encodeURIComponent(tabId)}`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(json => {
        if (cancelled) return;
        if (!json || json.ok === false) {
          throw new Error(json?.error || 'Failed to load tab content');
        }
        const result = json.data ?? json;
        if (!result || !Array.isArray(result.sections) || result.sections.length === 0) {
          throw new Error('No content sections returned from server');
        }
        try {
          localStorage.setItem(getCacheKey(tabId), JSON.stringify({ data: result, timestamp: Date.now() }));
        } catch (e) {
          // ignore localStorage quota errors
        }
        setData(result);
        setError(null);
      })
      .catch(e => {
        if (!cancelled) {
          if (!data || !Array.isArray(data.sections) || data.sections.length === 0) {
            setError(e.message || 'Failed to load tab content');
          }
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [tabId]);

  return { data, loading, error };
}

