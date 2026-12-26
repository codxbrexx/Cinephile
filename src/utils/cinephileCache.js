// Memory cache for active concurrent requests to prevent duplicate fetching
const inFlightRequests = new Map();

/**
 * Fetches a URL with request deduplication and client-side caching in localStorage/sessionStorage.
 * 
 * @param {string} url - The URL to fetch.
 * @param {'local' | 'session'} cacheType - Storage type to use ('local' = localStorage, 'session' = sessionStorage).
 * @param {number} ttlMs - Cache TTL in milliseconds.
 * @returns {Promise<any>} Resolves to parsed JSON response data.
 */
export async function fetchWithCache(url, cacheType = 'session', ttlMs = 10 * 60 * 1000) {
  // 1. Return in-flight promise if the exact same URL is currently fetching
  if (inFlightRequests.has(url)) {
    return inFlightRequests.get(url);
  }

  // 2. Check storage cache
  const storage = cacheType === 'local' ? localStorage : sessionStorage;
  const cacheKey = `cinephile_api_cache_${url}`;

  try {
    const cached = storage.getItem(cacheKey);
    if (cached) {
      const { data, timestamp } = JSON.parse(cached);
      
      // Invalidate stale detail cache missing detailPath
      const result = data?.data ?? data;
      if (result && result.subjectId && !result.detailPath) {
        // Stale detail data, force network request by bypassing cache
      } else if (Date.now() - timestamp < ttlMs) {
        return data;
      }
    }
  } catch (e) {
    // Ignore storage errors (like quota exceeded or private browsing restrictions)
  }

  // 3. Perform network request and cache the result
  const promise = (async () => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) {
        // If Oracle Cloud VM is down (502/503/504), switch to Cloudflare edge fallback
        if ((res.status === 502 || res.status === 503 || res.status === 504) &&
            url.includes('api.cinephile.live')) {
          markPrimaryApiDead();
          // Retry with Cloudflare edge fallback (/api/cinephile)
          const fallbackUrl = url.replace('https://api.cinephile.live/api/cinephile', '/api/cinephile');
          const fallbackRes = await fetch(fallbackUrl, { signal: AbortSignal.timeout(6000) });
          if (fallbackRes.ok) {
            const fallbackJson = await fallbackRes.json();
            if (fallbackJson && fallbackJson.ok !== false) {
              try {
                storage.setItem(cacheKey, JSON.stringify({ data: fallbackJson, timestamp: Date.now() }));
              } catch (_) {}
            }
            return fallbackJson;
          }
        }
        throw new Error(`HTTP ${res.status}`);
      }
      const json = await res.json();
      
      if (json && json.ok !== false) {
        // For search results: only cache non-empty arrays to avoid poisoning the cache
        // with empty results caused by temporary proxy failures (would block recovery for TTL duration).
        const isSearchUrl = url.includes('action=search');
        const hasData = !isSearchUrl || (Array.isArray(json.data) && json.data.length > 0);
        if (hasData) {
          try {
            storage.setItem(cacheKey, JSON.stringify({
              data: json,
              timestamp: Date.now()
            }));
          } catch (e) {
            // Ignore storage write issues
          }
        }
      }

      return json;
    } catch (err) {
      // Network failure (e.g. VM unreachable) — try Cloudflare edge fallback
      if (url.includes('api.cinephile.live')) {
        markPrimaryApiDead();
        try {
          const fallbackUrl = url.replace('https://api.cinephile.live/api/cinephile', '/api/cinephile');
          const fallbackRes = await fetch(fallbackUrl, { signal: AbortSignal.timeout(6000) });
          if (fallbackRes.ok) {
            const fallbackJson = await fallbackRes.json();
            if (fallbackJson && fallbackJson.ok !== false) {
              try {
                storage.setItem(cacheKey, JSON.stringify({ data: fallbackJson, timestamp: Date.now() }));
              } catch (_) {}
            }
            return fallbackJson;
          }
        } catch (_) {}
      }
      throw err;
    } finally {
      // Remove from in-flight map when finished
      inFlightRequests.delete(url);
    }
  })();

  inFlightRequests.set(url, promise);
  return promise;
}

/**
 * Prefetch the Cinephile search result on hover so it's in cache when the user clicks.
 *
 * Uses the same URL format and cache parameters as useCinephileStream's mbFetch,
 * so the result is immediately available as a cache hit on click.
 * Fire-and-forget — errors are silently ignored.
 *
 * @param {string} title  - Movie/show title
 * @param {'movie'|'tv'}  type  - Content type
 */
export function prefetchCinephileSearch(title, type) {
  if (!title || !type) return;
  try {
    const base = getApiBase();
    const params = new URLSearchParams({ action: 'search', q: title, type });
    const url = `${base}?${params.toString()}`;
    // fetchWithCache deduplicates in-flight calls — safe to call on every hover
    fetchWithCache(url, 'session', 10 * 60 * 1000).catch(() => {});
  } catch (_) {}
}

const prefetchTimers = new Map();

/**
 * Prefetch the Cinephile detail result on hover so it's in cache when the user clicks.
 * Uses a 120ms hover-intent threshold so sweeping the mouse fast over cards doesn't spam requests.
 *
 * @param {string} slug      - Movie/show URL slug
 * @param {string} subjectId - Content subject ID
 */
export function prefetchCinephileDetail(slug, subjectId) {
  if (!slug) return;
  try {
    const base = getApiBase();
    let url = `${base}?action=detail&slug=${encodeURIComponent(slug)}`;
    if (subjectId) url += `&subjectId=${encodeURIComponent(subjectId)}`;

    // Skip setting duplicate timers if already queued or fetching
    if (prefetchTimers.has(url) || inFlightRequests.has(url)) return;

    const timer = setTimeout(() => {
      prefetchTimers.delete(url);
      fetchWithCache(url, 'local', 24 * 60 * 60 * 1000).catch(() => {});
    }, 120); // 120ms hover-intent threshold

    prefetchTimers.set(url, timer);
  } catch (_) {}
}

// Primary API base (Oracle Cloud VM) with automatic Cloudflare fallback
let _primaryApiDead = false;
let _primaryApiDeadUntil = 0;

/**
 * Cross-browser timeout helper (works on older iOS Safari / Android WebView
 * where AbortSignal.timeout is not supported).
 */
export function createTimeoutSignal(ms = 6000) {
  if (typeof AbortController === 'undefined') return undefined;
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), ms);
  controller.signal._timeoutId = id;
  return controller.signal;
}

function clearTimeoutSignal(signal) {
  if (signal && signal._timeoutId) {
    clearTimeout(signal._timeoutId);
  }
}

export const getApiBase = () => {
  let base = import.meta.env.VITE_API_BASE;
  if (base && typeof base === 'string' && base.trim()) {
    base = base.trim().replace(/\/+$/, '');
    if (base.endsWith('/api/cinephile')) {
      return base;
    }
    return `${base}/api/cinephile`;
  }

  if (typeof window !== 'undefined' && window.location) {
    const host = window.location.hostname;
    if (host.includes('cinephile.live') || host.includes('pages.dev')) {
      // If primary Oracle Cloud VM is known dead, use Cloudflare edge fallback
      if (_primaryApiDead && Date.now() < _primaryApiDeadUntil) {
        return '/api/cinephile';
      }
      return 'https://api.cinephile.live/api/cinephile';
    }
  }

  return '/api/cinephile';
};

// Mark Oracle Cloud VM as dead for 5 minutes, switch to Cloudflare fallback
export const markPrimaryApiDead = () => {
  _primaryApiDead = true;
  _primaryApiDeadUntil = Date.now() + 5 * 60 * 1000;
  console.warn('[CinephileCache] Primary API (Oracle VM) marked as dead. Using Cloudflare edge fallback for 5 minutes.');
};

export const resetPrimaryApi = () => {
  _primaryApiDead = false;
  _primaryApiDeadUntil = 0;
};

/**
 * Direct Browser H5 Fallback:
 * When both Oracle VM (api.cinephile.live) and Cloudflare Edge (/api/cinephile)
 * fail or are blocked, fetch directly from h5-api.aoneroom.com via native CORS
 * from the user's residential/mobile browser IP (bypasses datacenter IP bans).
 */
function stripEmojis(str) {
  if (typeof str !== 'string') return str;
  return str.replace(/[\uD83C-\uDBFF][\uDC00-\uDFFF]|\uD83C[\uDDE6-\uDDFF]|[\u2600-\u27BF]/g, '').trim();
}

function isBlockedH5Item(name, badge) {
  const n = (name ?? '').toLowerCase();
  const b = (badge ?? '').toLowerCase();
  return (
    n.includes('marathi') || b.includes('marathi') ||
    n.includes('deool band') || n.includes('deoolband') ||
    n.includes('world cup') || n.includes('worldcup') ||
    n.includes('avengers: doomsday') || n.includes('avengers doomsday')
  );
}

function transformH5OperatingItem(op) {
  if (op.banner) {
    const items = (op.banner.items ?? [])
      .filter((i) => i.title && !i.title.includes('Communities'))
      .map((item) => ({
        name: item.title,
        poster_url: item.image?.url ?? item.subject?.cover?.url ?? null,
        url: null,
        slug: item.detailPath ?? null,
        subjectId: item.subjectId ?? item.subject?.subjectId ?? null,
        badge: item.subject?.corner ?? null,
        subjectType: item.subjectType ?? item.subject?.subjectType ?? 1,
        year: item.subject?.releaseDate ? String(item.subject.releaseDate).slice(0, 4) : null,
        genres: item.subject?.genre
          ? Array.isArray(item.subject.genre)
            ? item.subject.genre
            : item.subject.genre.split(',').map((g) => g.trim())
          : [],
        imdb: item.subject?.imdbRatingValue ?? null,
      }))
      .filter((m) => !isBlockedH5Item(m.name, m.badge));
    return { section: 'Banner', count: items.length, movies: items, more_url: null, type: 'BANNER' };
  }

  const subs = op.subjects ?? [];
  const title = stripEmojis(op.title ?? '');
  if (!subs.length || !title) return null;

  const titleLower = title.toLowerCase();
  if (titleLower.includes('short tv') || titleLower.includes('hot short')) return null;

  const movies = subs
    .map((sub) => ({
      name: sub.title ?? sub.name ?? '',
      poster_url: sub.cover?.url ?? sub.thumbnail ?? null,
      url: null,
      slug: sub.detailPath ?? null,
      subjectId: sub.subjectId ?? null,
      badge: sub.corner ?? null,
      imdb: sub.imdbRatingValue ?? null,
      year: sub.releaseDate ? String(sub.releaseDate).slice(0, 4) : null,
      subjectType: sub.subjectType ?? 1,
      genres: sub.genre
        ? Array.isArray(sub.genre)
          ? sub.genre
          : sub.genre.split(',').map((g) => g.trim())
        : [],
    }))
    .filter((m) => !isBlockedH5Item(m.name, m.badge));

  return { section: title, count: movies.length, movies, more_url: null, type: op.type ?? 'SUBJECTS_MOVIE' };
}

async function fetchDirectH5Home(tabId = null) {
  const sig = createTimeoutSignal(6000);
  try {
    const t = tabId ? String(tabId).toLowerCase() : null;
    const channelMap = {
      'movie': 1, 'movies': 1, '2': 1,
      'tv': 2, 'tvseries': 2, 'series': 2, '5': 2,
      'animation': 1006, 'anime': 1006, '8': 1006,
    };

    if (t && channelMap[t]) {
      const channelId = channelMap[t];
      const sortTitles = channelId === 1
        ? [
            { sort: 'Hottest', title: 'Trending Movies' },
            { sort: 'ForYou', title: 'Popular Movies' },
            { sort: 'Latest', title: 'Latest Releases' },
            { sort: 'Rating', title: 'Top Rated Movies' },
          ]
        : channelId === 2
        ? [
            { sort: 'Hottest', title: 'Trending TV Shows' },
            { sort: 'ForYou', title: 'Popular TV Shows' },
            { sort: 'Latest', title: 'Latest Series' },
            { sort: 'Rating', title: 'Top Rated TV Shows' },
          ]
        : [
            { sort: 'Hottest', title: 'Trending Anime' },
            { sort: 'ForYou', title: 'Popular Anime' },
            { sort: 'Latest', title: 'New Releases' },
            { sort: 'Rating', title: 'Top Rated Anime' },
          ];

      const results = await Promise.allSettled(
        sortTitles.map(async ({ sort, title }) => {
          const r = await fetch('https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/filter', {
            method: 'POST',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({ page: 1, perPage: 24, channelId, sort }),
            ...(sig ? { signal: sig } : {}),
          });
          if (!r.ok) return null;
          const j = await r.json();
          if (j.code !== 0) return null;
          const movies = (j.data?.items ?? [])
            .map((sub) => ({
              name: sub.title ?? sub.name ?? '',
              poster_url: sub.cover?.url ?? sub.thumbnail ?? null,
              url: null,
              slug: sub.detailPath ?? null,
              subjectId: sub.subjectId ?? null,
              badge: sub.corner ?? null,
              imdb: sub.imdbRatingValue ?? null,
              year: sub.releaseDate ? String(sub.releaseDate).slice(0, 4) : null,
              subjectType: sub.subjectType ?? (channelId === 2 ? 2 : 1),
              genres: sub.genre
                ? Array.isArray(sub.genre)
                  ? sub.genre
                  : sub.genre.split(',').map((g) => g.trim())
                : [],
              hasResource: sub.hasResource !== false,
            }))
            .filter((m) => m.slug && m.subjectId && String(m.subjectId) !== '0' && m.hasResource !== false && !isBlockedH5Item(m.name, m.badge));
          return movies.length ? { section: title, count: movies.length, movies, more_url: null, type: 'SUBJECTS_MOVIE' } : null;
        })
      );
      clearTimeoutSignal(sig);
      const tabSections = results.filter((r) => r.status === 'fulfilled' && r.value).map((r) => r.value);
      if (tabSections.length > 0) {
        return { ok: true, data: { total_sections: tabSections.length, sections: tabSections }, directFallback: true };
      }
    }

    const res = await fetch('https://h5-api.aoneroom.com/wefeed-h5api-bff/home?host=movieboxonline.net', {
      headers: { Accept: 'application/json' },
      ...(sig ? { signal: sig } : {}),
    });
    clearTimeoutSignal(sig);
    if (!res.ok) return null;
    const json = await res.json();
    if (json.code !== 0) return null;
    const ops = json.data?.operatingList ?? [];
    let sections = ops.map(transformH5OperatingItem).filter(Boolean);

    if (tabId) {
      const t = String(tabId).toLowerCase();
      if (t === 'movie' || t === 'movies' || t === '2') {
        sections = sections
          .map((s) => {
            const filtered = (s.movies || []).filter((m) => m.subjectType === 1);
            return filtered.length ? { ...s, count: filtered.length, movies: filtered } : null;
          })
          .filter(Boolean);
      } else if (t === 'tv' || t === 'tvseries' || t === 'series' || t === '5') {
        sections = sections
          .map((s) => {
            const filtered = (s.movies || []).filter((m) => m.subjectType === 2);
            return filtered.length ? { ...s, count: filtered.length, movies: filtered } : null;
          })
          .filter(Boolean);
      } else if (t === 'animation' || t === 'anime' || t === '8') {
        sections = sections
          .map((s) => {
            const filtered = (s.movies || []).filter((m) =>
              (m.genres || []).some((g) => g.toLowerCase().includes('anime') || g.toLowerCase().includes('animation'))
            );
            return filtered.length ? { ...s, count: filtered.length, movies: filtered } : null;
          })
          .filter(Boolean);
      }
    }

    if (sections.length === 0) return null;
    return { ok: true, data: { total_sections: sections.length, sections }, directFallback: true };
  } catch (_) {
    clearTimeoutSignal(sig);
    return null;
  }
}

/**
 * Fetch an API query with automatic timeout, Cloudflare Edge (/api/cinephile) fallback,
 * and direct browser H5 CORS fallback if both Oracle VM and Edge are unavailable.
 */
export async function fetchApiWithFallback(queryString, timeoutMs = 3000) {
  const base = getApiBase();
  const primaryUrl = `${base}?${queryString}`;
  const sig = createTimeoutSignal(timeoutMs);

  const tryDirectH5IfApplicable = async () => {
    const params = new URLSearchParams(queryString);
    const action = params.get('action');
    if (action === 'home' || action === 'tabcontent') {
      return await fetchDirectH5Home(action === 'tabcontent' ? params.get('tabId') : null);
    }
    return null;
  };

  try {
    const res = await fetch(primaryUrl, sig ? { signal: sig } : undefined);
    clearTimeoutSignal(sig);
    if (res.ok) {
      return await res.json();
    }
    if (primaryUrl.includes('api.cinephile.live') && res.status >= 500) {
      markPrimaryApiDead();
      const fbSig = createTimeoutSignal(5500);
      try {
        const fbRes = await fetch(`/api/cinephile?${queryString}`, fbSig ? { signal: fbSig } : undefined);
        clearTimeoutSignal(fbSig);
        if (fbRes.ok) return await fbRes.json();
      } catch (_) {
        clearTimeoutSignal(fbSig);
      }
    }
    const h5 = await tryDirectH5IfApplicable();
    if (h5) return h5;
    throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    clearTimeoutSignal(sig);
    if (primaryUrl.includes('api.cinephile.live')) {
      markPrimaryApiDead();
      const fbSig = createTimeoutSignal(5500);
      try {
        const fbRes = await fetch(`/api/cinephile?${queryString}`, fbSig ? { signal: fbSig } : undefined);
        clearTimeoutSignal(fbSig);
        if (fbRes.ok) return await fbRes.json();
      } catch (_) {
        clearTimeoutSignal(fbSig);
      }
    }
    const h5 = await tryDirectH5IfApplicable();
    if (h5) return h5;
    throw err;
  }
}



