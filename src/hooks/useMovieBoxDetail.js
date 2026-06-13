import { useState, useEffect } from 'react';

const getCacheKey = (key) => `cinephile_cache_detail_${key}`;

const getCachedData = (key) => {
  if (!key) return null;
  try {
    const cached = sessionStorage.getItem(getCacheKey(key));
    return cached ? JSON.parse(cached) : null;
  } catch (e) {
    return null;
  }
};

export function useMovieBoxDetail(slug, subjectId = null) {
  const cacheKey = slug || subjectId;
  const [data, setData] = useState(() => getCachedData(cacheKey));
  const [loading, setLoading] = useState(!data);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!slug && !subjectId) return;
    let cancelled = false;
    const cached = getCachedData(cacheKey);
    setData(cached);
    if (cached) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    
    const base = (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'))
      ? ''
      : 'https://cinephile1.vercel.app';
    let url = `${base}/api/moviebox?action=detail`;
    if (slug) url += `&slug=${encodeURIComponent(slug)}`;
    if (subjectId) url += `&subjectId=${encodeURIComponent(subjectId)}`;

    fetch(url)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(json => {
        if (cancelled) return;
        const result = json.data ?? json;
        if (cacheKey) {
          try {
            sessionStorage.setItem(getCacheKey(cacheKey), JSON.stringify(result));
          } catch (e) {
            // ignore quota errors
          }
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
  }, [slug, subjectId, cacheKey]);

  return { data, loading, error };
}
