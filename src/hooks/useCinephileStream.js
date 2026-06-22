/**
 * useCinephileStream.js
 *
 * Custom hook that resolves stream URLs + all quality options + subtitles
 * from the Cinephile API via our /api/cinephile serverless proxy.
 *
 * Strategies:
 *   1. Auto-detect HEVC (H.265) browser compatibility and filter/fallback to H.264
 *      to avoid blank screens and decoder errors on unsupported platforms (like Linux Chrome/Firefox).
 *   2. Identify all language versions (Hindi, English, Tamil, etc.) available for
 *      a given title and expose them as a list so the UI can render a language switcher.
 */
import { useState, useEffect, useRef } from 'react';
import { fetchWithCache, getApiBase } from '../utils/cinephileCache';

const API_BASE = getApiBase();

// Cached value for HEVC support
let _hevcSupported = null;

/**
 * Checks if the browser supports playing HEVC/H.265 encoded streams.
 */
function isHEVCSupported() {
  if (typeof window === 'undefined') return false;
  if (_hevcSupported !== null) return _hevcSupported;

  // Force HEVC to false on Linux Chrome/Firefox since hardware decode is rarely supported/functional
  if (navigator.platform && navigator.platform.toLowerCase().includes('linux')) {
    console.log('[isHEVCSupported] Linux platform detected. Forcing HEVC support to false for compatibility.');
    _hevcSupported = false;
    return false;
  }
  if (navigator.userAgent && navigator.userAgent.toLowerCase().includes('linux')) {
    console.log('[isHEVCSupported] Linux user agent detected. Forcing HEVC support to false for compatibility.');
    _hevcSupported = false;
    return false;
  }

  const hevcMimeTypes = [
    'video/mp4; codecs="hvc1.1.6.L93.B0"',
    'video/mp4; codecs="hev1.1.6.L93.B0"',
    'video/mp4; codecs="hvc1"',
    'video/mp4; codecs="hev1"',
    'video/mp4; codecs="hvc1.1.6.L93.B0,mp4a.40.2"'
  ];

  // 1. Check MediaSource support (for DASH/HLS)
  if ('MediaSource' in window) {
    for (const mime of hevcMimeTypes) {
      try {
        if (MediaSource.isTypeSupported(mime)) {
          _hevcSupported = true;
          return true;
        }
      } catch (_) {}
    }
  }

  // 2. Check HTMLVideoElement support (for progressive MP4)
  try {
    const video = document.createElement('video');
    for (const mime of hevcMimeTypes) {
      const support = video.canPlayType(mime);
      if (support === 'probably' || support === 'maybe') {
        _hevcSupported = true;
        return true;
      }
    }
  } catch (_) {}

  _hevcSupported = false;
  return false;
}

/**
 * Upgrades a URL from http:// to https:// to prevent Mixed Content blocking,
 * except for local development addresses.
 */
function upgradeToHttps(url) {
  if (!url || typeof url !== 'string') return url;
  if (url.startsWith('http://')) {
    const isLocalhost = url.includes('://localhost') || url.includes('://127.0.0.1') || url.includes('://192.168.') || url.includes('://10.');
    if (!isLocalhost) {
      return url.replace(/^http:\/\//i, 'https://');
    }
  }
  return url;
}

/**
 * Resolves a subtitle path by prepending the absolute API_BASE URL in production,
 * and falls back to upgradeToHttps.
 */
function resolveSubtitleUrl(url) {
  if (!url || typeof url !== 'string') return url;
  if (url.startsWith('/api/cinephile')) {
    return url.replace('/api/cinephile', API_BASE);
  }
  return upgradeToHttps(url);
}

async function mbFetch(params) {
  const qs  = new URLSearchParams(params).toString();
  const url = `${API_BASE}?${qs}`;
  const json = await fetchWithCache(url, 'session', 10 * 60 * 1000);
  if (!json.ok) throw new Error(json.error ?? 'API error');
  return json.data;
}

async function fetchAOneRoomPlayInfo(subjectId, se, ep) {
  const params = { subjectId, se, ep };
  const qs = new URLSearchParams(params).toString();
  
  // 1. Ask backend to sign the headers
  const signUrl = `${API_BASE}?action=sign_headers&path=${encodeURIComponent('/wefeed-mobile-bff/subject-api/play-info')}&qs=${encodeURIComponent(qs)}&includePlayMode=true`;
  const signRes = await fetch(signUrl);
  if (!signRes.ok) throw new Error(`Signing failed: HTTP ${signRes.status}`);
  const signJson = await signRes.json();
  if (!signJson.ok) throw new Error(signJson.error || 'Header signing failed');
  
  const { url, headers } = signJson.data;

  // 2. POST signed headers + URL to proxy to bypass CORS/geo-block.
  //    Sending headers in body avoids browser polluting the HMAC-signed headers.
  const proxyUrl = `${API_BASE}?action=proxy_client`;
  const apiRes = await fetch(proxyUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, headers }),
  });
  if (!apiRes.ok) throw new Error(`AOneRoom API returned HTTP ${apiRes.status}`);
  const apiJson = await apiRes.json();
  if (apiJson.code !== 0 && apiJson.code !== undefined) {
    throw new Error(`AOneRoom API error: ${apiJson.message}`);
  }

  // 3. Post the raw response back to backend to sign/proxy the stream URLs
  const rawData = apiJson.data ?? apiJson;
  const postUrl = `${API_BASE}?action=sign_playinfo`;
  const postRes = await fetch(postUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: rawData })
  });
  if (!postRes.ok) throw new Error(`Stream URL signing failed: HTTP ${postRes.status}`);
  const postJson = await postRes.json();
  if (!postJson.ok) throw new Error(postJson.error || 'Stream URL signing failed');

  return postJson.data;
}

async function fetchAOneRoomResources(subjectId, se, ep) {
  const params = { subjectId, se, ep, page: 1, perPage: 20 };
  const qs = new URLSearchParams(params).toString();
  
  // 1. Ask backend to sign the headers
  const signUrl = `${API_BASE}?action=sign_headers&path=${encodeURIComponent('/wefeed-mobile-bff/subject-api/resource')}&qs=${encodeURIComponent(qs)}`;
  const signRes = await fetch(signUrl);
  if (!signRes.ok) throw new Error(`Signing failed: HTTP ${signRes.status}`);
  const signJson = await signRes.json();
  if (!signJson.ok) throw new Error(signJson.error || 'Header signing failed');
  
  const { url, headers } = signJson.data;

  // 2. POST signed headers + URL to proxy to bypass CORS/geo-block.
  //    Sending headers in body avoids browser polluting the HMAC-signed headers.
  const proxyUrl = `${API_BASE}?action=proxy_client`;
  const apiRes = await fetch(proxyUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, headers }),
  });
  if (!apiRes.ok) throw new Error(`AOneRoom API returned HTTP ${apiRes.status}`);
  const apiJson = await apiRes.json();
  if (apiJson.code !== 0 && apiJson.code !== undefined) {
    throw new Error(`AOneRoom API error: ${apiJson.message}`);
  }

  // 3. Post the raw response back to backend to sign/proxy the stream URLs
  const rawData = apiJson.data ?? apiJson;
  const postUrl = `${API_BASE}?action=sign_resources`;
  const postRes = await fetch(postUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: rawData })
  });
  if (!postRes.ok) throw new Error(`Resources URL signing failed: HTTP ${postRes.status}`);
  const postJson = await postRes.json();
  if (!postJson.ok) throw new Error(postJson.error || 'Resources URL signing failed');

  return postJson.data;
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
 * Normalized string for comparison (strips language tags and punctuation).
 */
const cleanTitle = (s) => {
  if (!s) return '';
  return s
    .toLowerCase()
    .replace(/\[.*?\]/g, '') // Remove [Hindi], [Dubbed] etc.
    .replace(/\(.*?\)/g, '') // Remove (Hindi Dubbed) etc.
    .replace(/\b(chapter|part|volume|vol|season|s)\b/gi, '') // Remove partitions
    .replace(/\b(in|the|of|and|a|an|to|for|with|on|at|by|from)\b/gi, '') // Remove stop words
    .replace(/[^a-z0-9]/g, ''); // Remove all special chars including spaces
};

const LANG_MAP = [
  { keywords: ['hindi', '[hi]', '(hi)', 'hin'], code: 'hi', label: 'Hindi' },
  { keywords: ['tamil', '[ta]', '(ta)', 'tam'], code: 'ta', label: 'Tamil' },
  { keywords: ['telugu', '[te]', '(te)', 'tel'], code: 'te', label: 'Telugu' },
  { keywords: ['bengali', '[bn]', '(bn)', 'ben', 'bangla'], code: 'bn', label: 'Bengali' },
  { keywords: ['malayalam', '[ml]', '(ml)', 'mal'], code: 'ml', label: 'Malayalam' },
  { keywords: ['kannada', '[kn]', '(kn)', 'kan'], code: 'kn', label: 'Kannada' },
  { keywords: ['marathi', '[mr]', '(mr)', 'mar'], code: 'mr', label: 'Marathi' },
  { keywords: ['punjabi', '[pa]', '(pa)', 'pan'], code: 'pa', label: 'Punjabi' },
  { keywords: ['bhojpuri', '[bho]', '(bho)'], code: 'bho', label: 'Bhojpuri' },
  { keywords: ['spanish', 'espanol', '[es]', '(es)', 'spa'], code: 'es', label: 'Spanish' },
  { keywords: ['french', 'francais', '[fr]', '(fr)', 'fre'], code: 'fr', label: 'French' },
  { keywords: ['german', 'deutsch', '[de]', '(de)', 'ger'], code: 'de', label: 'German' },
  { keywords: ['japanese', '[ja]', '(ja)', 'jap'], code: 'ja', label: 'Japanese' },
  { keywords: ['korean', '[ko]', '(ko)', 'kor'], code: 'ko', label: 'Korean' },
  { keywords: ['chinese', '[zh]', '(zh)', 'chi'], code: 'zh', label: 'Chinese' },
  { keywords: ['russian', '[ru]', '(ru)', 'rus'], code: 'ru', label: 'Russian' },
  { keywords: ['urdu', '[ur]', '(ur)', 'urd'], code: 'ur', label: 'Urdu' },
];

/**
 * Find all language versions of the title within the search results.
 */
function findLanguageCandidates(items, title, year) {
  const cleanTarget = cleanTitle(title);
  const candidates = [];
  const seenLangs = new Set();

  // Sort items to prioritize those that actually have resources
  const sortedItems = [...items].sort((a, b) => (b.hasResource ? 1 : 0) - (a.hasResource ? 1 : 0));

  for (const item of sortedItems) {
    const rawTitle = (item.title || '').toLowerCase();
    const cleanItem = cleanTitle(item.title);

    const titleMatch = cleanTarget === cleanItem;

    // Year penalty check (allow up to 6 years difference to handle late dub releases or season differences)
    const itemYear = Number(item.year);
    const targetYear = Number(year);
    const yearDiff = (!targetYear || !itemYear) ? 0 : Math.abs(itemYear - targetYear);

    // Filter items matching title closely and year correctly
    if (titleMatch && yearDiff <= 6) {
      let code = 'en';
      let label = 'English';

      const foundLang = LANG_MAP.find(lang => 
        lang.keywords.some(kw => rawTitle.includes(kw))
      );

      if (foundLang) {
        code = foundLang.code;
        label = foundLang.label;
      }

      if (!seenLangs.has(code)) {
        seenLangs.add(code);
        candidates.push({
          code,
          label,
          subjectId: item.subjectId,
          title: item.title,
          year: item.year,
        });
      }
    }
  }

  // Ensure there is at least one candidate fallback
  if (candidates.length === 0 && items.length > 0) {
    candidates.push({
      code: 'en',
      label: 'English',
      subjectId: items[0].subjectId,
      title: items[0].title,
      year: items[0].year,
    });
  }

  return candidates;
}

/**
 * Parse playinfo streams into quality entries, filtering out HEVC if unsupported.
 */
function parsePlayInfoResult(playData, hevcSupported) {
  const streams = playData?.streams ?? [];
  const captions = playData?.captions ?? [];

  if (!streams.length) return null;

  const isStreamHevc = (s) => {
    return (s.codecName || '').toLowerCase().includes('hevc') ||
           (s.codecName || '').toLowerCase().includes('h265') ||
           (s.url || '').toLowerCase().includes('/h265/');
  };

  // Keep all streams so all options (like 1080p HEVC) show up in the quality switcher.
  // We will demote HEVC from being the default (primary) stream if it's not supported by the browser.
  const filteredStreams = streams;

  // Prefer DASH > HLS > MP4, and prefer highest resolution within the same format.
  // If HEVC is not supported, we sort H.264 streams to the top.
  const ranked = [...filteredStreams].sort((a, b) => {
    if (!hevcSupported) {
      const isHevcA = isStreamHevc(a);
      const isHevcB = isStreamHevc(b);
      if (isHevcA !== isHevcB) {
        return isHevcA ? 1 : -1;
      }
    }
    const fmtA = a.format?.toUpperCase();
    const fmtB = b.format?.toUpperCase();
    const rankA = { DASH: 0, HLS: 1, MP4: 2 }[fmtA] ?? 3;
    const rankB = { DASH: 0, HLS: 1, MP4: 2 }[fmtB] ?? 3;
    if (rankA !== rankB) return rankA - rankB;
    const resA = parseInt(a.resolutions, 10) || 0;
    const resB = parseInt(b.resolutions, 10) || 0;
    return resB - resA;
  });

  // Select primary stream intelligently:
  // - For DASH/HLS: prefer the master manifest (resolution 0/empty/Auto) to enable Adaptive Bitrate Streaming (ABR)
  // - For MP4: prefer 720p to prevent heavy buffering on start
  let primary = ranked[0];
  const fmt = primary.format?.toUpperCase();
  const isDash = fmt === 'DASH';
  const isHls  = fmt === 'HLS';

  if (isDash || isHls) {
    const masterManifest = filteredStreams.find(s => 
      s.format?.toUpperCase() === fmt && 
      (!s.resolutions || parseInt(s.resolutions, 10) === 0) &&
      (hevcSupported || !isStreamHevc(s))
    );
    if (masterManifest) {
      primary = masterManifest;
    }
  } else {
    // For MP4, prefer 720p for smooth progressive loading
    const targetRes = 720;
    const mp4Streams = filteredStreams.filter(s => 
      s.format?.toUpperCase() === 'MP4' &&
      (hevcSupported || !isStreamHevc(s))
    );
    if (mp4Streams.length > 0) {
      const sortedByPreference = [...mp4Streams].sort((a, b) => {
        const resA = parseInt(a.resolutions, 10) || 0;
        const resB = parseInt(b.resolutions, 10) || 0;
        const diffA = Math.abs(resA - targetRes);
        const diffB = Math.abs(resB - targetRes);
        if (diffA !== diffB) return diffA - diffB;
        return resB - resA;
      });
      primary = sortedByPreference[0];
    }
  }

  const streamFormat = isDash ? 'dash' : isHls ? 'hls' : 'mp4';
  const streamUrl = primary.url;

  const qualities = [];
  if (isHls) {
    const hlsStreams = filteredStreams
      .filter(s => s.format?.toUpperCase() === 'HLS')
      .sort((a, b) => {
        const resA = parseInt(a.resolutions, 10) || 0;
        const resB = parseInt(b.resolutions, 10) || 0;
        return resA - resB;
      });

    hlsStreams.forEach(s => {
      const label = s.resolutions ? `${parseInt(s.resolutions, 10)}p` : 'Auto';
      qualities.push({
        label,
        url: s.url,
        default: s.id === primary.id,
      });
    });
  } else if (isDash) {
    if (primary.resolutions) {
      const resList = String(primary.resolutions)
        .split(',')
        .map(r => r.trim())
        .filter(Boolean)
        .sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0));

      resList.forEach((r, i) => {
        qualities.push({
          label: `${parseInt(r, 10)}p`,
          url: streamUrl,
          default: i === resList.length - 1,
        });
      });
    } else {
      qualities.push({
        label: 'Auto',
        url: streamUrl,
        default: true,
      });
    }
  } else {
    const mp4Streams = filteredStreams
      .filter(s => s.format?.toUpperCase() === 'MP4')
      .sort((a, b) => {
        const resA = parseInt(a.resolutions, 10) || 0;
        const resB = parseInt(b.resolutions, 10) || 0;
        return resA - resB;
      });

    mp4Streams.forEach(s => {
      const label = s.resolutions ? `${parseInt(s.resolutions, 10)}p` : 'Auto';
      qualities.push({
        label,
        url: s.url,
        default: s.id === primary.id,
      });
    });
  }

  const subtitles = captions.map(c => ({
    lan:  c.lan,
    name: c.name || c.lanName || c.lan,
    url:  resolveSubtitleUrl(c.url),
  }));

  return { streamUrl, streamFormat, qualities, subtitles };
}

/**
 * Parse resources (MP4) into quality entries.
 */
function parseResourcesResult(resources) {
  if (!resources?.length) return null;

  const sorted = [...resources]
    .filter(r => r.resourceLink)
    .sort((a, b) => {
      const resDiff = (parseInt(b.resolution, 10) || 0) - (parseInt(a.resolution, 10) || 0);
      if (resDiff !== 0) return resDiff;
      return (Number(b.size) || 0) - (Number(a.size) || 0);
    });

  if (!sorted.length) return null;

  const uniqueQualities = [];
  const seen = new Set();
  for (const r of sorted) {
    const res = parseInt(r.resolution, 10) || 0;
    if (!seen.has(res)) {
      seen.add(res);
      uniqueQualities.push({ label: res ? `${res}p` : 'Auto', url: r.resourceLink });
    }
  }

  const streamUrl = uniqueQualities[0]?.url || null;

  const qualities = [...uniqueQualities]
    .sort((a, b) => {
      const resA = parseInt(a.label, 10) || 0;
      const resB = parseInt(b.label, 10) || 0;
      return resA - resB;
    })
    .map(q => ({ ...q, default: q.url === streamUrl }));

  const subtitles = (sorted[0]?.extCaptions ?? []).map(c => ({
    lan:  c.lan,
    name: c.name || c.lanName || c.lan,
    url:  resolveSubtitleUrl(c.url),
  }));

  return { streamUrl, streamFormat: 'mp4', qualities, subtitles };
}

const STREAM_CACHE_TTL = 4 * 60 * 60 * 1000; // 4 hours cache since token lasts 24 hours

const getStreamCacheKey = (subjectId, title, season, episode, lang) => {
  const identifier = subjectId || title;
  return `cinephile_stream_cache_v2_${identifier}_${season}_${episode}_${lang}`;
};

const getCachedStream = (key) => {
  if (!key) return null;
  try {
    const cached = sessionStorage.getItem(key);
    if (!cached) return null;
    const { data, timestamp } = JSON.parse(cached);
    if (Date.now() - timestamp < STREAM_CACHE_TTL) {
      return data;
    }
    return null;
  } catch (e) {
    return null;
  }
};

export function useCinephileStream({
  title,
  year,
  type = 'movie',
  season = 1,
  episode = 1,
  targetLang = 'en',
  enabled = true,
  subjectId: subjectIdProp = null,
  dubs = null,
}) {
  const prefLang = typeof window !== 'undefined'
    ? localStorage.getItem('cinephile_pref_lang') || targetLang
    : targetLang;

  const cacheKey = enabled && (title || subjectIdProp)
    ? getStreamCacheKey(subjectIdProp, title, type === 'tv' ? season : 0, type === 'tv' ? episode : 0, prefLang)
    : null;

  const [state, setState] = useState(() => {
    const cachedRecord = getCachedStream(cacheKey);
    if (cachedRecord) {
      return {
        loading:      false,
        error:        null,
        streamUrl:    cachedRecord.streamUrl,
        streamFormat: cachedRecord.streamFormat,
        fallbackUrl:  cachedRecord.fallbackUrl,
        qualities:    cachedRecord.qualities,
        subtitles:    cachedRecord.subtitles,
        subjectId:    cachedRecord.subjectId,
        languages:    cachedRecord.languages,
        activeLang:   cachedRecord.activeLang,
      };
    }
    return {
      loading:      false,
      error:        null,
      streamUrl:    null,
      streamFormat: null,
      fallbackUrl:  null,
      qualities:    [],
      subtitles:    [],
      subjectId:    null,
      languages:    [],
      activeLang:   prefLang,
    };
  });

  const abortRef = useRef(null);
  const prevTitleRef = useRef(title);
  const prevSeasonRef = useRef(season);
  const prevEpisodeRef = useRef(episode);

  useEffect(() => {
    if (!enabled) return;
    if (!title && !subjectIdProp) return;

    if (abortRef.current) abortRef.current = false;
    const alive = { current: true };
    abortRef.current = alive.current;

    const isSameVideo = prevTitleRef.current === title &&
                        prevSeasonRef.current === season &&
                        prevEpisodeRef.current === episode;

    prevTitleRef.current = title;
    prevSeasonRef.current = season;
    prevEpisodeRef.current = episode;

    // Check if cache is fresh inside effect
    const currentKey = getStreamCacheKey(subjectIdProp, title, type === 'tv' ? season : 0, type === 'tv' ? episode : 0, prefLang);
    const cached = getCachedStream(currentKey);
    if (cached) {
      setState({
        loading:      false,
        error:        null,
        streamUrl:    cached.streamUrl,
        streamFormat: cached.streamFormat,
        fallbackUrl:  cached.fallbackUrl,
        qualities:    cached.qualities,
        subtitles:    cached.subtitles,
        subjectId:    cached.subjectId,
        languages:    cached.languages,
        activeLang:   cached.activeLang,
      });
      return;
    }

    if (isSameVideo) {
      setState(s => ({
        ...s,
        loading:      true,
        error:        null,
      }));
    } else {
      setState({
        loading:      true,
        error:        null,
        streamUrl:    null,
        streamFormat: null,
        fallbackUrl:  null,
        qualities:    [],
        subtitles:    [],
        subjectId:    null,
        languages:    [],
        activeLang:   prefLang,
      });
    }

    (async () => {
      try {
        let subjectId = subjectIdProp;
        let languages = [];
        let activeLang = prefLang;

        const hevcSupported = isHEVCSupported();

        // ── Step 1: Resolve subjectId via search (skip if already known) ──────
        let resolvedSubjectId = subjectIdProp;

        if (!resolvedSubjectId) {
          const searchItems = await mbFetch({ action: 'search', q: title, type });
          if (!alive.current) return;
          if (!searchItems?.length) throw new Error('No results found for this title.');

          const candidates = findLanguageCandidates(searchItems, title, year);
          let match = candidates.find(c => c.code === prefLang);
          if (!match) match = candidates.find(c => c.code === 'en') || candidates[0];
          resolvedSubjectId = match.subjectId;
        }

        if (!alive.current) return;

        const se = type === 'tv' ? Number(season) : 0;
        const ep = type === 'tv' ? Number(episode) : 0;

        // ── Step 2: Fire detail + playinfo + resources IN PARALLEL ────────────
        // Prefetch streams with current resolvedSubjectId while simultaneously
        // fetching dubs from detail. Common case (subjectId unchanged after dub
        // matching) saves ~600ms. If dub requires different ID, we re-fetch
        // using fetchWithCache which deduplicates in-flight requests.
        let searchDubs = dubs && Array.isArray(dubs)
          ? dubs.filter(d => !d.langName.toLowerCase().includes('sub'))
          : null; // null = need to fetch from detail API

        const prefetchSubjectId = resolvedSubjectId;

        // Start requests in parallel
        const detailPromise = searchDubs === null
          ? mbFetch({ action: 'detail', subjectId: resolvedSubjectId })
          : Promise.resolve(null);
        
        const playinfoPromise = fetchAOneRoomPlayInfo(resolvedSubjectId, se, ep);
        const resourcesPromise = fetchAOneRoomResources(resolvedSubjectId, se, ep);

        const [detailRes, playinfoRes] = await Promise.allSettled([
          detailPromise,
          playinfoPromise
        ]);

        if (!alive.current) return;

        // Extract dubs from detail response (if we fetched it)
        if (searchDubs === null) {
          if (detailRes.status === 'fulfilled' && detailRes.value?.dubs?.length) {
            searchDubs = detailRes.value.dubs.filter(d => !d.langName.toLowerCase().includes('sub'));
          } else {
            searchDubs = [];
          }
        }

        // Map dubs to languages list and determine active language
        if (searchDubs.length > 0) {
          languages = searchDubs.map(d => ({
            code: d.langCode,
            label: d.langName,
            subjectId: d.subjectId,
          }));

          let matchedDub = null;
          if (subjectIdProp) {
            matchedDub = searchDubs.find(d => String(d.subjectId) === String(subjectIdProp));
          }
          if (!matchedDub) {
            matchedDub = searchDubs.find(d => d.langCode === prefLang) ||
                         searchDubs.find(d => d.langCode === 'en') ||
                         searchDubs[0];
          }
          if (matchedDub) {
            resolvedSubjectId = matchedDub.subjectId;
            activeLang = matchedDub.langCode;
          }
        } else {
          languages = [{ code: prefLang, label: prefLang === 'hi' ? 'Hindi' : 'English' }];
          activeLang = prefLang;
        }

        subjectId = resolvedSubjectId;

        if (!alive.current) return;

        // ── Step 3: Re-fetch streams if dub resolved to a different subjectId ─
        // e.g. user prefers Hindi but search/detail returned English ID.
        let finalPlayinfoRes = playinfoRes;
        let finalResourcesPromise = resourcesPromise;

        if (String(subjectId) !== String(prefetchSubjectId)) {
          const [correctedPlayinfo] = await Promise.allSettled([
            fetchAOneRoomPlayInfo(subjectId, se, ep)
          ]);
          if (!alive.current) return;
          finalPlayinfoRes = correctedPlayinfo;
          finalResourcesPromise = fetchAOneRoomResources(subjectId, se, ep);
        }

        // ── Step 4: Parse stream results ──────────────────────────────────────
        let primaryParsed = null;

        // Parse playinfo (DASH/HLS)
        if (finalPlayinfoRes.status === 'fulfilled' && finalPlayinfoRes.value?.streams?.length) {
          primaryParsed = parsePlayInfoResult(finalPlayinfoRes.value, hevcSupported);
        }

        if (primaryParsed) {
          const upgradedUrl = upgradeToHttps(primaryParsed.streamUrl);
          const upgradedQualities = primaryParsed.qualities.map(q => ({
            ...q,
            url: upgradeToHttps(q.url),
          }));
          const upgradedSubtitles = primaryParsed.subtitles.map(s => ({
            ...s,
            url: resolveSubtitleUrl(s.url),
          }));

          const resultState = {
            loading:      false,
            error:        null,
            streamUrl:    upgradedUrl,
            streamFormat: primaryParsed.streamFormat,
            fallbackUrl:  null,
            qualities:    upgradedQualities,
            subtitles:    upgradedSubtitles,
            subjectId,
            languages,
            activeLang,
          };

          setState(resultState);

          try {
            const cacheKeyToStore = getStreamCacheKey(subjectIdProp, title, type === 'tv' ? season : 0, type === 'tv' ? episode : 0, prefLang);
            sessionStorage.setItem(cacheKeyToStore, JSON.stringify({ data: resultState, timestamp: Date.now() }));
          } catch (e) {}

          finalResourcesPromise.then(resData => {
            if (!alive.current) return;
            let resources = resData;
            if (type === 'tv' && ep > 0) {
              resources = resources.filter(r =>
                Number(r.se) === se &&
                (Number(r.ep) === ep || Number(r.episode) === ep)
              );
            }
            const fallbackParsed = parseResourcesResult(resources);
            if (fallbackParsed) {
              const upgradedFallbackUrl = fallbackParsed.streamUrl ? upgradeToHttps(fallbackParsed.streamUrl) : null;
              const upgradedQualities = (fallbackParsed.qualities || []).map(q => ({
                ...q,
                url: upgradeToHttps(q.url),
              }));
              const upgradedSubtitles = (fallbackParsed.subtitles || []).map(s => ({
                ...s,
                url: resolveSubtitleUrl(s.url),
              }));

              setState(prev => {
                if (prev.streamUrl !== upgradedUrl) return prev;
                const updated = {
                  ...prev,
                  fallbackUrl: upgradedFallbackUrl || prev.fallbackUrl,
                  qualities: [
                    ...prev.qualities,
                    ...upgradedQualities.filter(q => !prev.qualities.some(pq => pq.label === q.label))
                  ],
                  subtitles: [
                    ...prev.subtitles,
                    ...upgradedSubtitles.filter(sub => !prev.subtitles.some(ps => ps.lan === sub.lan))
                  ]
                };
                try {
                  const cacheKeyToStore = getStreamCacheKey(subjectIdProp, title, type === 'tv' ? season : 0, type === 'tv' ? episode : 0, prefLang);
                  sessionStorage.setItem(cacheKeyToStore, JSON.stringify({ data: updated, timestamp: Date.now() }));
                } catch (e) {}
                return updated;
              });
            }
          }).catch(err => {
            console.warn('[useCinephileStream] background resources resolution failed:', err);
          });

          return;
        }

        // If playinfo failed, wait for resources fallback
        let fallbackParsed = null;
        try {
          const fallbackData = await finalResourcesPromise;
          if (!alive.current) return;
          let resources = fallbackData;
          if (type === 'tv' && ep > 0) {
            resources = resources.filter(r =>
              Number(r.se) === se &&
              (Number(r.ep) === ep || Number(r.episode) === ep)
            );
          }
          fallbackParsed = parseResourcesResult(resources);
        } catch (err) {
          console.warn('[useCinephileStream] fallback resources fetch failed:', err);
        }

        if (!alive.current) return;

        const finalUrl = fallbackParsed?.streamUrl;
        const finalFormat = fallbackParsed?.streamFormat || 'mp4';
        const finalSubtitles = fallbackParsed?.subtitles ?? [];
        const finalQualities = fallbackParsed?.qualities ?? [];

        const upgradedUrl = upgradeToHttps(finalUrl);
        const upgradedQualities = finalQualities.map(q => ({
          ...q,
          url: upgradeToHttps(q.url),
        }));
        const upgradedSubtitles = finalSubtitles.map(s => ({
          ...s,
          url: resolveSubtitleUrl(s.url),
        }));

        if (!upgradedUrl) throw new Error('No playable stream found for this title.');

        const resultState = {
          loading:      false,
          error:        null,
          streamUrl:    upgradedUrl,
          streamFormat: finalFormat,
          fallbackUrl:  null,
          qualities:    upgradedQualities,
          subtitles:    upgradedSubtitles,
          subjectId,
          languages,
          activeLang,
        };

        try {
          const cacheKeyToStore = getStreamCacheKey(subjectIdProp, title, type === 'tv' ? season : 0, type === 'tv' ? episode : 0, prefLang);
          sessionStorage.setItem(cacheKeyToStore, JSON.stringify({ data: resultState, timestamp: Date.now() }));
        } catch (e) {}

        setState(resultState);

      } catch (err) {
        if (!alive.current) return;
        setState(s => ({ ...s, loading: false, error: err.message }));
      }
    })();

    return () => { alive.current = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, year, type, season, episode, targetLang, enabled, subjectIdProp, dubs]);

  return state;
}
