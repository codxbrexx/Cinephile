import { useState, useEffect } from 'react';
import { fetchWithCache, getApiBase } from '../utils/cinephileCache';

const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours cache

const getDetailUrl = (slug, subjectId) => {
  if (!slug) return '';
  const base = getApiBase();
  let url = `${base}?action=detail&slug=${encodeURIComponent(slug)}`;
  if (subjectId) {
    url += `&subjectId=${encodeURIComponent(subjectId)}`;
  }
  return url;
};

const getCachedData = (url) => {
  if (!url) return null;
  try {
    const cacheKey = `cinephile_api_cache_${url}`;
    const cached = localStorage.getItem(cacheKey);
    if (!cached) return null;
    const { data, timestamp } = JSON.parse(cached);
    const result = data.data ?? data;
    
    // Invalidate stale cache: if subjectId exists but detailPath is missing/null, ignore cache
    if (result && result.subjectId && !result.detailPath) {
      return null;
    }
    
    if (Date.now() - timestamp < CACHE_TTL) {
      return result;
    }
    return null;
  } catch (e) {
    return null;
  }
};

export function useCinephileDetail(slug, subjectId = null) {
  const url = getDetailUrl(slug, subjectId);
  const [data, setData] = useState(() => getCachedData(url));
  const [loading, setLoading] = useState(() => !getCachedData(url));
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    const cached = getCachedData(url);
    
    setData(cached);
    if (cached) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    fetchWithCache(url, 'local', CACHE_TTL)
      .then(json => {
        if (cancelled) return;
        const result = json.data ?? json;
        if (result && json.ok !== false && result.title) {
          setData(result);
          setError(null);
        } else {
          if (!cached) setError(json.error || 'Failed to fetch details');
        }
      })
      .catch(e => {
        if (!cancelled && !cached) setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [url]);

  return { data, loading, error };
}

