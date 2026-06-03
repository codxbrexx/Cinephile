/**
 * useMovieBoxStream.js
 *
 * Custom hook that resolves stream URLs + all quality options + subtitles
 * from the MovieBox API via our /api/moviebox serverless proxy.
 *
 * @param {Object} opts
 * @param {string}  opts.title       – Movie/show title (used for search)
 * @param {number}  opts.year        – Release year (used to filter search results)
 * @param {'movie'|'tv'} opts.type   – Content type
 * @param {number}  [opts.season]    – Season number (TV only, default 1)
 * @param {number}  [opts.episode]   – Episode number (TV only, default 1)
 * @param {boolean} [opts.enabled]   – Whether to start fetching (default true)
 */
import { useState, useEffect, useRef } from 'react';

// In dev Vite proxies /api → the same origin, in prod it is a Vercel function.
const API_BASE = '/api/moviebox';

async function mbFetch(params) {
  const qs  = new URLSearchParams(params).toString();
  const res = await fetch(`${API_BASE}?${qs}`);
  if (!res.ok) {
    try {
      const json = await res.json();
      if (json && json.error) {
        throw new Error(`${json.error} (${res.status})`);
      }
    } catch (_) {}
    throw new Error(`HTTP ${res.status}`);
  }
  const json = await res.json();
  if (!json.ok) throw new Error(json.error ?? 'API error');
  return json.data;
}

/**
 * Levenshtein distance – used to pick the closest title match.
 */
function levenshtein(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  dp[0] = [...Array(n + 1).keys()];
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

/**
 * Pick the best-matching item from search results by title similarity.
 * Strips language tags like [Hindi], [Spanish], (Dubbed) etc. from comparison.
 */
function pickBestMatch(items, title, year, targetLang = 'en') {
  const normalize = s =>
    s
      .toLowerCase()
      .replace(/\[.*?\]/g, '') // [Hindi], [Dubbed] etc.
      .replace(/\(.*?\)/g, '') // (Hindi Dubbed) etc.
      .replace(/[^a-z0-9\s]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const normTitle = normalize(title);

  let best = null, bestScore = Infinity;
  for (const item of items) {
    const rawTitle = (item.title || '').toLowerCase();
    const normItem = normalize(item.title);
    
    let score = levenshtein(normTitle, normItem);
    
    // Year penalty
    const yearPen = (!year || !item.year || Math.abs(Number(item.year) - Number(year)) <= 1) ? 0 : 10;
    score += yearPen;

    // Language preference
    const isHindi = rawTitle.includes('hindi');
    if (targetLang === 'hi') {
      if (!isHindi) score += 50; // Penalize if it's NOT Hindi
    } else {
      if (isHindi) score += 50;  // Penalize if it IS Hindi
    }

    if (score < bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best;
}

export function useMovieBoxStream({ title, year, type = 'movie', season = 1, episode = 1, targetLang = 'en', enabled = true }) {
  const [state, setState] = useState({
    loading:      false,
    error:        null,
    streamUrl:    null,    // primary MP4 URL (highest quality)
    streamFormat: null,    // 'mp4'
    qualities:    [],      // [{ label: '720p', url: '...', default: true }]
    subtitles:    [],      // [{ lan, name, url }]
    subjectId:    null,
  });

  const abortRef = useRef(null);

  useEffect(() => {
    if (!enabled || !title) return;

    if (abortRef.current) abortRef.current = false;
    const alive = { current: true };
    abortRef.current = alive.current;

    setState({ loading: true, error: null, streamUrl: null, streamFormat: null, qualities: [], subtitles: [], subjectId: null });

    (async () => {
      try {
        // 1️⃣ Search
        const searchItems = await mbFetch({ action: 'search', q: title, type });
        if (!alive.current) return;

        if (!searchItems?.length) throw new Error('No results found for this title.');

        const best = pickBestMatch(searchItems, title, year, targetLang);
        if (!best) throw new Error('Could not match title in search results.');
        
        if (targetLang === 'hi' && !(best.title || '').toLowerCase().includes('hindi')) {
          throw new Error('Hindi version is not available for this title.');
        }

        const subjectId = best.subjectId;
        const se = type === 'tv' ? Number(season) : 0;
        const ep = type === 'tv' ? Number(episode) : 0;

        // 2️⃣ Fetch ALL resolutions (MP4 – no CloudFront cookies needed)
        let resources = await mbFetch({ action: 'resources', id: subjectId, se, ep });
        if (!alive.current) return;

        if (!resources?.length) throw new Error('No stream found for this title.');

        if (type === 'tv' && ep > 0) {
          resources = resources.filter(r => Number(r.ep) === ep || Number(r.episode) === ep);
        }

        // Sort highest → lowest resolution, then largest size
        let sorted = [...resources]
          .filter(r => r.resourceLink)
          .sort((a, b) => {
            const resDiff = (Number(b.resolution) || 0) - (Number(a.resolution) || 0);
            if (resDiff !== 0) return resDiff;
            return (Number(b.size) || 0) - (Number(a.size) || 0);
          });

        if (!sorted.length) {
          throw new Error('No playable stream found for this title.');
        }

        // Deduplicate qualities (keep only one per resolution)
        const uniqueQualities = [];
        const seenResolutions = new Set();
        for (const r of sorted) {
          const res = Number(r.resolution) || 0;
          if (!seenResolutions.has(res)) {
            seenResolutions.add(res);
            uniqueQualities.push({
              label: res ? `${res}p` : 'Auto',
              url:   r.resourceLink,
            });
          }
        }

        // Primary URL = highest quality (which is uniqueQualities[0].url since uniqueQualities is highest-res first)
        const streamUrl    = uniqueQualities[0]?.url || null;
        const streamFormat = 'mp4';

        // Build quality array – sorted in ascending order of resolution (lowest first)
        const qualities = [...uniqueQualities]
          .sort((a, b) => {
            const resA = Number(a.label.replace('p', '')) || 0;
            const resB = Number(b.label.replace('p', '')) || 0;
            return resA - resB;
          })
          .map(q => ({
            ...q,
            default: q.url === streamUrl,
          }));

        // 3️⃣ Subtitles from highest-res resource
        let subtitles = sorted[0].extCaptions ?? [];
        if (!subtitles.length && sorted[0].resourceId) {
          try {
            const caps = await mbFetch({ action: 'captions', id: subjectId, rid: sorted[0].resourceId });
            if (alive.current) subtitles = caps ?? [];
          } catch (_) { /* subtitles are optional */ }
        }

        if (!alive.current) return;

        setState({ loading: false, error: null, streamUrl, streamFormat, qualities, subtitles, subjectId });

      } catch (err) {
        if (!alive.current) return;
        setState(s => ({ ...s, loading: false, error: err.message }));
      }
    })();

    return () => { alive.current = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, year, type, season, episode, targetLang, enabled]);

  return state;
}
