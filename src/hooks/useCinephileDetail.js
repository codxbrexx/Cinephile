import { useState, useEffect } from 'react';
import { fetchWithCache } from '../utils/cinephileCache';

const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours cache

const getDetailUrl = (slug, subjectId) => {
  if (!slug) return '';
  const base = (import.meta.env.VITE_API_BASE || '') + '/api/cinephile';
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
    if (Date.now() - timestamp < CACHE_TTL) {
      return data.data ?? data;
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
        setData(result);
        setError(null);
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

