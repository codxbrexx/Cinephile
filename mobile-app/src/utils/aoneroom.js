/**
 * aoneroom.js — Core API engine for React Native (Hermes-compatible).
 * Calls aoneroom.com directly from the phone's residential IP.
 *
 * Key fix: AbortSignal.timeout() is NOT available in React Native Hermes.
 * We use AbortController + setTimeout everywhere instead.
 */

import { getApiBase } from './api';

// ─── Hermes-safe timeout helper ───────────────────────────────────────────────
function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal })
    .finally(() => clearTimeout(timer));
}

// ─── In-memory cache ──────────────────────────────────────────────────────────

const memCache = new Map();

function cacheGet(key) {
  const entry = memCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.time > entry.ttl) { memCache.delete(key); return null; }
  return entry.data;
}

function cacheSet(key, value, ttlMs) {
  memCache.set(key, { data: value, time: Date.now(), ttl: ttlMs });
}

let persistentStorage = null;
try {
  persistentStorage = require('@react-native-async-storage/async-storage').default;
} catch {}

export async function getPersistentHome() {
  if (persistentStorage) {
    try {
      const raw = await persistentStorage.getItem('cinephile:cached_home');
      if (raw) return JSON.parse(raw);
    } catch {}
  }
  return null;
}

export async function setPersistentHome(data) {
  if (persistentStorage) {
    try {
      await persistentStorage.setItem('cinephile:cached_home', JSON.stringify(data));
    } catch {}
  }
}

export async function getPersistentTab(tabId) {
  if (persistentStorage) {
    try {
      const raw = await persistentStorage.getItem(`cinephile:cached_tab:${tabId}`);
      if (raw) return JSON.parse(raw);
    } catch {}
  }
  return null;
}

export async function setPersistentTab(tabId, data) {
  if (persistentStorage) {
    try {
      await persistentStorage.setItem(`cinephile:cached_tab:${tabId}`, JSON.stringify(data));
    } catch {}
  }
}

const CACHE_TTL_HOME = 10 * 60 * 1000;
const CACHE_TTL_SEARCH = 5 * 60 * 1000;
const CACHE_TTL_PLAYINFO = 60 * 60 * 1000;

// ─── Exported API functions ───────────────────────────────────────────────────

/**
 * Calls our local/deployed Cinephile Backend Server instead of Aoneroom directly.
 * This bypasses geoblocks and handles stream signing automatically.
 */
async function backendRequest(action, params = {}) {
  const base = getApiBase();
  const qs = new URLSearchParams({ action, ...params }).toString();
  const url = `${base}?${qs}`;

  console.log(`[Backend Proxy] Fetching: ${url}`);
  try {
    const res = await fetchWithTimeout(url, { method: 'GET' }, 15000);

    if (!res.ok) {
      console.error(`[Backend Proxy] HTTP Error: ${res.status} for ${action}`);
      throw new Error(`Backend returned ${res.status}`);
    }

    const json = await res.json();
    if (!json.ok) {
      console.error(`[Backend Proxy] API Error: ${json.error} for ${action}`);
      throw new Error(json.error || 'Backend API error');
    }

    return json.data;
  } catch (err) {
    console.error(`[Backend Proxy] Connection failed for ${url}:`, err.message);
    throw err;
  }
}

/**
 * Direct Aoneroom client-side requests signed by backend.
 * Bypasses server IP bans since it is executed directly from the user's phone IP.
 */
async function fetchAoneroomDirect(path, params = {}, includePlayMode = false) {
  try {
    const qs = new URLSearchParams(params).toString();
    const signRes = await backendRequest('sign_headers', {
      path: encodeURIComponent(path),
      qs: encodeURIComponent(qs),
      includePlayMode: String(includePlayMode)
    });
    
    console.log(`[Direct Fetch] Performing direct client request to: ${signRes.url}`);
    const res = await fetchWithTimeout(signRes.url, {
      method: 'GET',
      headers: signRes.headers
    }, 3000);
    
    if (!res.ok) {
      throw new Error(`Direct fetch HTTP status ${res.status}`);
    }
    
    const json = await res.json();
    if (json.code !== 0) {
      throw new Error(json.message || 'Direct API error');
    }
    return json.data;
  } catch (err) {
    console.warn(`[Direct Fetch] Failed for ${path}:`, err.message);
    throw err;
  }
}

export async function fetchHome() {
  const cached = cacheGet('home:backend');
  if (cached) return cached;

  try {
    const data = await backendRequest('home');
    const sections = data.sections || [];

    let banners = [];
    const rows = [];

    for (const sec of sections) {
      const items = (sec.movies || []).map(m => ({
        subjectId: m.subjectId,
        title: m.name,
        poster_url: m.poster_url,
        cover_url: m.poster_url, // Backend often returns horizontal or vertical cover
        slug: m.slug,
        detailPath: m.slug,
        subjectType: m.subjectType,
        year: m.year,
        score: m.score || m.rating || null,
      }));

      if (sec.type === 'BANNER' || sec.section === 'Banner') {
        banners = items;
      } else if (items.length > 0) {
        rows.push({ title: sec.section, items });
      }
    }

    const result = { banners, rows };
    cacheSet('home:backend', result, CACHE_TTL_HOME);
    return result;
  } catch (err) {
    console.error('[Backend Proxy] fetchHome error:', err.message);
    throw err;
  }
}

export function getCachedHome() {
  return cacheGet('home:backend');
}

export function getCachedTab(tabId) {
  const cacheKey = `tab:${tabId}:1:backend`;
  return cacheGet(cacheKey);
}

export async function fetchTab(tabId, page = 1) {
  const cacheKey = `tab:${tabId}:${page}:backend`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  try {
    // Backend uses action=tabcontent and tabId can be numeric or string
    const data = await backendRequest('tabcontent', { tabId, page });
    const sections = data.sections || [];

    let banners = [];
    const rows = [];

    for (const sec of sections) {
      const items = (sec.movies || []).map(m => ({
        subjectId: m.subjectId,
        title: m.name,
        poster_url: m.poster_url,
        cover_url: m.poster_url,
        slug: m.slug,
        detailPath: m.slug,
        subjectType: m.subjectType,
        year: m.year,
        score: m.score || m.rating || null,
      }));

      if (sec.type === 'BANNER' || sec.section === 'Banner') {
        banners = items;
      } else if (items.length > 0) {
        rows.push({ title: sec.section, items });
      }
    }

    const result = { banners, rows };
    cacheSet(cacheKey, result, CACHE_TTL_HOME);
    return result;
  } catch (err) {
    console.error(`[Backend Proxy] fetchTab(${tabId}) error:`, err.message);
    throw err;
  }
}

export async function fetchSearch(q) {
  const cacheKey = `search:${q}:backend`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  try {
    // Backend search returns a merged list of items
    const data = await backendRequest('search', { q, type: 'all' });
    const results = (data || []).map(item => ({
      subjectId: item.subjectId,
      title: item.title,
      poster_url: item.cover,
      slug: item.slug,
      detailPath: item.slug,
      subjectType: item.subjectType,
      year: item.year,
      score: item.score || item.rating || null,
    }));

    cacheSet(cacheKey, results, CACHE_TTL_SEARCH);
    return results;
  } catch (err) {
    console.error('[Backend Proxy] fetchSearch error:', err.message);
    throw err;
  }
}

export async function fetchPlayInfo(subjectId, se = 0, ep = 0, detailPath = '') {
  const cacheKey = `play:${subjectId}:${se}:${ep}:backend`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  try {
    let data = null;
    try {
      const PLAY_INFO_PATH = '/wefeed-mobile-bff/subject-api/play-info';
      data = await fetchAoneroomDirect(PLAY_INFO_PATH, { subjectId, se, ep }, true);
    } catch (err) {
      console.log(`[aoneroom.js] Direct playinfo fetch failed, falling back to server proxy:`, err.message);
      data = await backendRequest('playinfo', {
        id: subjectId,
        se: String(se),
        ep: String(ep),
        slug: detailPath
      });
    }

    const streams = data.streams || data.dash || data.hls || [];
    const hlsStreams = streams.filter(s => (s.format ?? '').toUpperCase() === 'HLS');
    const bestStream = hlsStreams[0] ?? streams[0] ?? null;

    const baseUrl = getApiBase().replace('/api/cinephile', '');

    const mappedStreams = streams.map(s => {
      let url = s.url || '';
      if (!url.startsWith('http')) {
        url = `${baseUrl}${url}`;
      }
      return {
        url,
        format: s.format,
        resolutions: s.resolutions,
        codecName: s.codecName,
      };
    });

    const result = {
      streamUrl: bestStream ? (bestStream.url.startsWith('http') ? bestStream.url : `${baseUrl}${bestStream.url}`) : null,
      streams: mappedStreams,
      captions: (data.captions || []).map(c => {
        let url = c.url || '';
        if (!url.startsWith('http')) {
          url = `${baseUrl}${url}`;
        }
        return {
          id: c.id,
          lan: c.lan,
          name: c.name || c.lanName || c.lan,
          url,
        };
      }),
      title: data.title ?? '',
    };

    if (result.streamUrl) {
      cacheSet(cacheKey, result, CACHE_TTL_PLAYINFO);
    }
    return result;
  } catch (err) {
    console.error('[Backend Proxy] fetchPlayInfo error:', err.message);
    throw err;
  }
}

export async function fetchDetail(slug, subjectId = '') {
  try {
    const data = await backendRequest('detail', { slug, subjectId });
    return data;
  } catch (err) {
    console.error('[Backend Proxy] fetchDetail error:', err.message);
    throw err;
  }
}
export async function fetchSeasonInfo(subjectId) {
  const cacheKey = `season-info:${subjectId}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  try {
    const PATH = '/wefeed-mobile-bff/subject-api/season-info';
    const data = await fetchAoneroomDirect(PATH, { subjectId });
    if (data) {
      cacheSet(cacheKey, data);
      return data;
    }
  } catch (err) {
    console.log(`[aoneroom.js] Direct season-info fetch failed, falling back to server proxy:`, err.message);
  }

  // Fallback to server proxy
  return backendRequest('season_info', { id: subjectId });
}
export async function fetchSuggestions(q) {
  try {
    const data = await backendRequest('suggest', { q });
    return data || [];
  } catch (err) {
    console.error('[Backend Proxy] fetchSuggestions error:', err.message);
    return [];
  }
}

export async function fetchResources(id, se = 0, ep = 0) {
  const cacheKey = `resources:${id}:${se}:${ep}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  try {
    let data = null;
    try {
      const RESOURCE_PATH = '/wefeed-mobile-bff/subject-api/resources';
      data = await fetchAoneroomDirect(RESOURCE_PATH, { subjectId: id, se, ep, page: 1, perPage: 20 });
      data = data?.list || data || [];
    } catch (err) {
      console.log(`[aoneroom.js] Direct resources fetch failed, falling back to server proxy:`, err.message);
      data = await backendRequest('resources', { id, se, ep });
    }

    const baseUrl = getApiBase().replace('/api/cinephile', '');
    const mapped = (data || []).map(r => {
      let link = r.resourceLink || '';
      if (link && !link.startsWith('http')) {
        link = `${baseUrl}${link}`;
      }
      return {
        resourceId: r.resourceId,
        resourceLink: link,
        resolution: r.resolution,
        codecName: r.codecName,
        size: r.size,
        se: r.se,
        ep: r.ep,
        episode: r.episode,
        title: r.title,
      };
    });

    cacheSet(cacheKey, mapped, CACHE_TTL_SEARCH);
    return mapped;
  } catch (err) {
    console.error('[Backend Proxy] fetchResources error:', err.message);
    return [];
  }
}
