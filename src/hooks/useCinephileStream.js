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
 *
 * Performance Optimizations (request reduction):
 *   - Uses single action=playinfo endpoint instead of 3-step sign_headers+proxy_client+sign_playinfo
 *   - Caches stream results in sessionStorage (4h TTL)
 *   - Stabilizes dubs dependency with JSON serialization to prevent re-render loops
 */
import { useState, useEffect, useRef, useMemo } from 'react';
import { fetchWithCache, getApiBase } from '../utils/cinephileCache';

const API_BASE = getApiBase();

// Cached value for HEVC support (native video element)
let _hevcSupported = null;
// Cached value for HEVC support via MediaSource (MSE) — needed for DASH/HLS
let _hevcMseSupported = null;

// Clear any stale stream cache versions (like v2/v3 which might have had HEVC issues)
if (typeof window !== 'undefined') {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key && (key.startsWith('cinephile_stream_cache_v2_') || key.startsWith('cinephile_stream_cache_v3_') || key.startsWith('cinephile_stream_cache_v4_') || key.startsWith('cinephile_stream_cache_v5_') || key.startsWith('cinephile_stream_cache_v6_'))) {
        sessionStorage.removeItem(key);
      }
    }
  } catch (e) {}
}



/**
 * Checks if the browser supports HEVC/H.265 via MediaSource Extensions (MSE).
 * This is required for DASH and HLS streaming. Android Chrome supports HEVC
 * natively via <video src> but NOT via MSE — so this distinction is critical.
 */
function isHEVCMSESupported() {
  if (typeof window === 'undefined') return false;
  if (_hevcMseSupported !== null) return _hevcMseSupported;

  const hevcMseTypes = [
    'video/mp4; codecs="hvc1.1.6.L93.B0"',
    'video/mp4; codecs="hev1.1.6.L93.B0"',
    'video/mp4; codecs="hvc1"',
    'video/mp4; codecs="hev1"',
  ];

  if ('MediaSource' in window) {
    for (const mime of hevcMseTypes) {
      try {
        if (MediaSource.isTypeSupported(mime)) {
          _hevcMseSupported = true;
          return true;
        }
      } catch (_) {}
    }
  }

  _hevcMseSupported = false;
  return false;
}

/**
 * Checks if the browser supports playing HEVC/H.265 via native <video> element.
 * This covers both MSE (DASH) and progressive MP4 playback.
 * NOTE: Android Chrome supports HEVC MP4 natively but NOT via MSE/DASH.
 */
function isHEVCSupported() {
  if (typeof window === 'undefined') return false;
  if (_hevcSupported !== null) return _hevcSupported;

  // First check MSE (stricter — needed for DASH)
  if (isHEVCMSESupported()) {
    _hevcSupported = true;
    return true;
  }

  const hevcMimeTypes = [
    'video/mp4; codecs="hvc1.1.6.L93.B0"',
    'video/mp4; codecs="hev1.1.6.L93.B0"',
    'video/mp4; codecs="hvc1"',
    'video/mp4; codecs="hev1"',
    'video/mp4; codecs="hvc1.1.6.L93.B0,mp4a.40.2"'
  ];

  // Check HTMLVideoElement support (for progressive MP4 only)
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

/**
 * Resolves KissKH stream URL directly from the browser.
 * KissKH API is accessible from the user's browser (no ISP block on client side),
 * but not from our server (Jio blocks our server IP).
 * Returns the resolved HLS/MP4 stream URL, or null on failure.
 */
const _kisskHStreamCache = new Map(); // episodeId → { url, expiresAt }

async function resolveKissKHClientSide(episodeId) {
  if (!episodeId) return null;

  // Check cache
  const cached = _kisskHStreamCache.get(episodeId);
  if (cached && Date.now() < cached.expiresAt) return cached.url;

  // KissKH may have moved to kisskh.do
  const bases = ['https://kisskh.do', 'https://kisskh.co', 'https://kisskh.me'];

  for (const base of bases) {
    try {
      const apiUrl = `${base}/api/DramaList/GetEpisodeStream?id=${episodeId}&captionType=1`;
      const res = await fetch(apiUrl, {
        headers: {
          'Accept': 'application/json, text/plain, */*',
          'Referer': `${base}/`,
          'Origin': base,
        },
        signal: AbortSignal.timeout(12000),
      });

      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.includes('json')) continue;

      const data = await res.json();
      const streamUrl = data?.value || data?.stream || data?.url;
      if (!streamUrl || typeof streamUrl !== 'string') continue;

      console.log(`[KissKH Client] Resolved stream for episode ${episodeId}:`, streamUrl.slice(0, 80));
      _kisskHStreamCache.set(episodeId, { url: streamUrl, expiresAt: Date.now() + 4 * 60 * 60 * 1000 });
      return streamUrl;
    } catch (e) {
      console.warn(`[KissKH Client] Failed on ${base}:`, e.message);
    }
  }
  return null;
}

async function mbFetch(params) {
  const qs  = new URLSearchParams(params).toString();
  const url = `${API_BASE}?${qs}`;
  // 60 minutes client cache for search/detail (matches server-side CACHE_TTL_SEARCH)
  const json = await fetchWithCache(url, 'session', 60 * 60 * 1000);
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

function titlesMatch(target, candidate) {
  const cleanTarget = cleanTitle(target);
  const cleanCandidate = cleanTitle(candidate);
  if (cleanTarget === cleanCandidate) return true;

  const dubKeywords = ['hindi', 'dubbed', 'dub', 'multi', 'audio', 'org', 'original', 'english', 'eng', 'hin', 'tam', 'tel', 'tamil', 'telugu'];

  // If candidate starts with target, check if the suffix is only dub/language keywords
  if (cleanCandidate.startsWith(cleanTarget)) {
    const suffix = cleanCandidate.substring(cleanTarget.length);
    let remaining = suffix;
    let progress = true;
    while (remaining && progress) {
      progress = false;
      for (const kw of dubKeywords) {
        if (remaining.startsWith(kw)) {
          remaining = remaining.substring(kw.length);
          progress = true;
          break;
        }
      }
    }
    if (!remaining) return true;
  }

  // If target starts with candidate, check if the suffix is only dub/language keywords
  if (cleanTarget.startsWith(cleanCandidate)) {
    const suffix = cleanTarget.substring(cleanCandidate.length);
    let remaining = suffix;
    let progress = true;
    while (remaining && progress) {
      progress = false;
      for (const kw of dubKeywords) {
        if (remaining.startsWith(kw)) {
          remaining = remaining.substring(kw.length);
          progress = true;
          break;
        }
      }
    }
    if (!remaining) return true;
  }

  return false;
}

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
function findLanguageCandidates(items, title, year, type = 'movie', targetSeason = 1) {
  const candidates = [];
  const seenLangs = new Set();

  // Sort items to prioritize those that actually have resources
  const sortedItems = [...items].sort((a, b) => (b.hasResource ? 1 : 0) - (a.hasResource ? 1 : 0));

  const targetSeasonNum = Number(targetSeason);

  for (const item of sortedItems) {
    const rawTitle = (item.title || '').toLowerCase();

    // For TV shows, ensure we match the correct season-specific entry.
    // MovieBox titles use varied formats: "S1", "S3", "S1-S3", "S1-4", "Season 2" etc.
    // We must check if the target season is WITHIN the range the title covers.
    if (type === 'tv') {
      // Check for season range format like "S1-S3" or "S1-3"
      const rangeMatch = rawTitle.match(/\bS(\d+)\s*[-–]\s*(?:S)?(\d+)\b/i)
                      || rawTitle.match(/\bseason\s+(\d+)\s*[-–]\s*(\d+)\b/i);
      if (rangeMatch) {
        const seasonFrom = Number(rangeMatch[1]);
        const seasonTo   = Number(rangeMatch[2]);
        // Target season must be within the range — if so, include this entry
        if (targetSeasonNum < seasonFrom || targetSeasonNum > seasonTo) {
          continue; // Out of range
        }
        // else: in range, include this item (fall through)
      } else {
        // Single season format: "S1", "Season 3", etc.
        const seasonMatch = rawTitle.match(/\b(?:season|s)\s*(\d+)\b/i);
        if (seasonMatch) {
          const itemSeason = Number(seasonMatch[1]);
          if (itemSeason !== targetSeasonNum) {
            continue; // Season mismatch
          }
        }
        // No season number in title → treat as Season 1 (or all-season pack)
      }
    }

    // Check year penalty check (allow up to 6 years difference to handle late dub releases or season differences)
    const itemYear = Number(item.year);
    const targetYear = Number(year);
    const yearDiff = (!targetYear || !itemYear) ? 0 : Math.abs(itemYear - targetYear);

    // Filter items matching title closely and year correctly
    if (titlesMatch(title, item.title) && (type === 'tv' || yearDiff <= 6)) {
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
           (s.url || '').toLowerCase().includes('/h265/') ||
           (s.url || '').toLowerCase().includes('/hevc/');
  };

  const filteredStreams = streams;
  const allAreHevc = filteredStreams.every(isStreamHevc);

  // Detect mobile device
  const isMobile = typeof navigator !== 'undefined' && 
    (/Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 0));

  // CRITICAL FIX: On mobile, if ALL streams are HEVC and the browser cannot decode
  // HEVC via MediaSource Extensions (MSE), return null so the hook falls through to
  // the resources API which serves HEVC MP4 files. Android Chrome supports HEVC MP4
  // natively via <video src> (hardware decode) but DOES NOT support HEVC via MSE/DASH.
  // This is the root cause of "Your browser does not support" errors on Android.
  if (isMobile && allAreHevc && !isHEVCMSESupported()) {
    const hasDashOrHls = filteredStreams.some(s => {
      const fmt = (s.format || '').toUpperCase();
      return fmt === 'DASH' || fmt === 'HLS';
    });
    if (hasDashOrHls) {
      // All streaming formats are HEVC and MSE can't decode them — fall through to MP4
      console.log('[parsePlayInfoResult] Mobile + HEVC-only DASH/HLS streams + no MSE HEVC support → falling through to MP4 resources');
      return null;
    }
  }

  // Prefer HLS > DASH > MP4 on mobile (to avoid 5.1 surround sound dialogue issues),
  // and DASH > HLS > MP4 on desktop. Prefer highest resolution within the same format.
  // If HEVC is not supported, we sort H.264 streams to the top.
  const ranked = [...filteredStreams].sort((a, b) => {
    if (!hevcSupported && !allAreHevc) {
      const isHevcA = isStreamHevc(a);
      const isHevcB = isStreamHevc(b);
      if (isHevcA !== isHevcB) {
        return isHevcA ? 1 : -1;
      }
    }
    const fmtA = a.format?.toUpperCase();
    const fmtB = b.format?.toUpperCase();
    const rankMap = isMobile
      ? { HLS: 0, DASH: 1, MP4: 2 }
      : { DASH: 0, HLS: 1, MP4: 2 };
    const rankA = rankMap[fmtA] ?? 3;
    const rankB = rankMap[fmtB] ?? 3;
    if (rankA !== rankB) return rankA - rankB;
    const resA = parseInt(a.resolutions, 10) || 0;
    const resB = parseInt(b.resolutions, 10) || 0;
    return resB - resA;
  });

  // Select primary stream intelligently:
  let primary = ranked[0];
  const fmt = primary.format?.toUpperCase();
  const isDash = fmt === 'DASH';
  const isHls  = fmt === 'HLS';

  if (isDash || isHls) {
    const masterManifest = filteredStreams.find(s => 
      s.format?.toUpperCase() === fmt && 
      s.url &&
      (!s.resolutions || parseInt(s.resolutions, 10) === 0)
    );
    if (masterManifest) {
      primary = masterManifest;
    } else if (!hevcSupported && !allAreHevc) {
      // Find non-HEVC streams of the same format (DASH/HLS)
      const nonHevcStreams = filteredStreams.filter(s =>
        s.format?.toUpperCase() === fmt &&
        s.url &&
        s.resolutions &&
        parseInt(s.resolutions, 10) > 0 &&
        !isStreamHevc(s)
      );
      if (nonHevcStreams.length > 0) {
        const sortedByResolution = [...nonHevcStreams].sort((a, b) => {
          const resA = parseInt(a.resolutions, 10) || 0;
          const resB = parseInt(b.resolutions, 10) || 0;
          return resB - resA;
        });
        primary = sortedByResolution[0];
      }
    }
  } else {
    // For MP4, prefer 720p for smooth progressive loading
    const targetRes = 720;
    const mp4Streams = filteredStreams.filter(s =>
      s.format?.toUpperCase() === 'MP4' &&
      s.url &&
      (hevcSupported || allAreHevc || !isStreamHevc(s))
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
      .filter(s => s.format?.toUpperCase() === 'HLS' && s.url && (hevcSupported || allAreHevc || !isStreamHevc(s)))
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
      .filter(s => s.format?.toUpperCase() === 'MP4' && s.url && (hevcSupported || allAreHevc || !isStreamHevc(s)))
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

  // Extract a synchronous H.264 MP4 fallback url if primary stream is DASH or HLS
  let fallbackUrl = null;
  if (streamFormat === 'dash' || streamFormat === 'hls') {
    const mp4Fallback = filteredStreams.find(s => 
      s.format?.toUpperCase() === 'MP4' && (allAreHevc || !isStreamHevc(s))
    );
    if (mp4Fallback) {
      fallbackUrl = mp4Fallback.url;
    }
  }

  return { streamUrl, streamFormat, qualities, subtitles, fallbackUrl };
}

function inferResolution(r) {
  // 1. Check resolution field
  let res = parseInt(r.resolution, 10);
  if (res && res > 0) return res;

  // 2. Check title
  const title = (r.title || '').toLowerCase();
  if (title.includes('2160') || title.includes('4k')) return 2160;
  if (title.includes('1080')) return 1080;
  if (title.includes('720')) return 720;
  if (title.includes('480')) return 480;
  if (title.includes('360')) return 360;

  // 3. Check url path
  const url = (r.resourceLink || '').toLowerCase();
  if (url.includes('2160') || url.includes('4k')) return 2160;
  if (url.includes('1080')) return 1080;
  if (url.includes('720')) return 720;
  if (url.includes('480')) return 480;
  if (url.includes('360')) return 360;

  // 4. Infer from file size
  const size = parseInt(r.size, 10) || 0;
  if (size > 4.5 * 1024 * 1024 * 1024) return 1080; // > 4.5 GB
  if (size > 1.8 * 1024 * 1024 * 1024) return 720;  // > 1.8 GB
  if (size > 600 * 1024 * 1024) return 480;         // > 600 MB
  
  return 720; // Default fallback for movies is 720p if completely unknown
}

/**
 * Parse resources (MP4) into quality entries.
 */
function parseResourcesResult(resources) {
  if (!resources?.length) return null;

  const hevcSupported = isHEVCSupported();

  const isResHevc = (r) =>
    (r.codecName || '').toLowerCase().includes('hevc') ||
    (r.codecName || '').toLowerCase().includes('h265') ||
    (r.resourceLink || '').toLowerCase().includes('/h265/') ||
    (r.resourceLink || '').toLowerCase().includes('/hevc/');

  // Sort resources by resolution desc, then size desc
  const sorted = [...resources]
    .filter(r => r.resourceLink)
    .sort((a, b) => {
      const resA = inferResolution(a);
      const resB = inferResolution(b);
      if (resB !== resA) return resB - resA;
      const sizeA = parseInt(a.size, 10) || 0;
      const sizeB = parseInt(b.size, 10) || 0;
      return sizeB - sizeA;
    });

  if (!sorted.length) return null;

  const uniqueQualities = [];
  const seenLabels = new Set();

  const allAreHevc = sorted.every(isResHevc);

  for (const r of sorted) {
    if (!hevcSupported && isResHevc(r) && !allAreHevc) {
      // Skip HEVC streams/resources only if we have at least one H.264 stream available as alternative
      continue;
    }
    const baseRes = inferResolution(r);
    let label = `${baseRes}p`;

    if (seenLabels.has(label)) {
      const isHevc = isResHevc(r);
      const suffix = isHevc ? ' (HEVC)' : ' (Backup)';
      label = `${baseRes}p${suffix}`;

      let counter = 2;
      while (seenLabels.has(label)) {
        label = `${baseRes}p${suffix} ${counter}`;
        counter++;
      }
    }

    seenLabels.add(label);
    uniqueQualities.push({ label, url: r.resourceLink, sourceType: r.sourceType, sourceEpisodeId: r.sourceEpisodeId });
  }

  // Pick the best primary stream: prefer non-HEVC if browser doesn't support HEVC
  let primaryQuality = uniqueQualities[0];
  if (!hevcSupported) {
    // sorted is highest-res first; find first non-HEVC resource from original sorted list
    const firstNonHevc = sorted.find(r => !isResHevc(r));
    if (firstNonHevc) {
      // Find the matching quality entry
      const match = uniqueQualities.find(q => q.url === firstNonHevc.resourceLink);
      if (match) primaryQuality = match;
    }
    // If all resources are HEVC, primaryQuality stays as uniqueQualities[0] (we have no choice)
  }

  const streamUrl = primaryQuality?.url || null;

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

  // Carry sourceType and sourceEpisodeId on the top-level result
  const primarySource = sorted[0];
  return {
    streamUrl,
    streamFormat: 'mp4',
    qualities,
    subtitles,
    sourceType: primarySource?.sourceType || 'direct',
    sourceEpisodeId: primarySource?.sourceEpisodeId || null,
  };
}

/**
 * Like parseResourcesResult but resolves KissKH streams client-side when needed.
 * Returns the parsed result with streamUrl already resolved to actual HLS/MP4 URL.
 */
async function resolveResourcesWithClientExtraction(resources) {
  const parsed = parseResourcesResult(resources);
  if (!parsed) return null;

  // If sourced from KissKH, resolve client-side
  if (parsed.sourceType === 'kisskh' && parsed.sourceEpisodeId) {
    console.log('[useCinephileStream] KissKH source detected. Resolving stream client-side...');
    const resolvedUrl = await resolveKissKHClientSide(parsed.sourceEpisodeId);
    if (resolvedUrl) {
      const isHLS = resolvedUrl.includes('.m3u8');
      return {
        ...parsed,
        streamUrl: resolvedUrl,
        streamFormat: isHLS ? 'hls' : 'mp4',
        // Replace all quality URLs with the resolved URL (KissKH only provides one stream)
        qualities: parsed.qualities.map((q, i) => ({
          ...q,
          url: i === 0 ? resolvedUrl : q.url,
        })),
      };
    }
    console.warn('[useCinephileStream] KissKH client-side resolution failed. Using proxy fallback.');
  }

  return parsed;
}

const STREAM_CACHE_TTL = 2 * 60 * 1000; // 2 minutes cache since signed CDN links expire quickly

const getStreamCacheKey = (subjectId, title, season, episode, lang) => {
  const identifier = subjectId || title;
  return `cinephile_stream_cache_v7_${identifier}_${season}_${episode}_${lang}`;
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
  slug = '',
}) {
  const prefLang = typeof window !== 'undefined'
    ? localStorage.getItem('cinephile_pref_lang') || targetLang
    : targetLang;

  // ── FIX: Stabilize dubs with JSON serialization to avoid re-render loops ──
  // If dubs is an inline array [], every render creates a new reference → effect re-fires.
  // Memoize it by serializing to JSON so it's stable across renders.
  const dubsKey = useMemo(() => {
    if (!dubs || !Array.isArray(dubs)) return null;
    return JSON.stringify(dubs);
  }, [dubs]); // eslint-disable-line react-hooks/exhaustive-deps

  const stableDubs = useMemo(() => {
    if (!dubsKey) return null;
    try { return JSON.parse(dubsKey); } catch { return null; }
  }, [dubsKey]);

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
        let searchItems = null;

        if (!resolvedSubjectId) {
          searchItems = await mbFetch({ action: 'search', q: title, type });
          if (!alive.current) return;
          if (!searchItems?.length) throw new Error('No results found for this title.');

          const candidates = findLanguageCandidates(searchItems, title, year, type, season);
          let match = candidates.find(c => c.code === prefLang);
          if (!match) match = candidates.find(c => c.code === 'en') || candidates[0];
          resolvedSubjectId = match.subjectId;
        }

        if (!alive.current) return;

        const se = type === 'tv' ? Number(season) : 0;
        const ep = type === 'tv' ? Number(episode) : 0;

        // ── Step 2: Fire detail + playinfo + resources IN PARALLEL ────────────
        // KEY OPTIMIZATION: Use single action=playinfo endpoint (1 request) instead of
        // the old 3-step sign_headers+proxy_client+sign_playinfo flow (3 requests).
        let searchDubs = stableDubs && Array.isArray(stableDubs)
          ? stableDubs.filter(d => !d.langName.toLowerCase().includes('sub'))
          : null; // null = need to fetch from detail API

        const prefetchSubjectId = resolvedSubjectId;

        // Start requests in parallel
        const detailPromise = searchDubs === null
          ? mbFetch({ action: 'detail', subjectId: resolvedSubjectId })
          : Promise.resolve(null);
        
        // Detect mobile browser environment
        const isMobileDevice = typeof navigator !== 'undefined' && 
          (/Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 0));

        // ── OPTIMIZATION: Single playinfo request with mobile optimization flag ──
        const playinfoPromise = mbFetch({ action: 'playinfo', id: resolvedSubjectId, se, ep, slug, mobile: isMobileDevice ? 'true' : 'false' });

        const [detailRes, playinfoRes] = await Promise.allSettled([
          detailPromise,
          playinfoPromise
        ]);

        if (!alive.current) return;

        // Extract dubs from detail response (if we fetched it)
        if (searchDubs === null) {
          if (detailRes.status === 'fulfilled' && detailRes.value?.dubs?.length) {
            searchDubs = detailRes.value.dubs.filter(d => d.langName && typeof d.langName === 'string' && !d.langName.toLowerCase().includes('sub'));
          } else {
            searchDubs = [];
          }
        }

        // Fallback: If detail API returned no dubs, compile language options from search candidates
        if (searchDubs.length === 0) {
          if (!searchItems) {
            try {
              searchItems = await mbFetch({ action: 'search', q: title, type });
            } catch (_) {}
          }
          if (searchItems && searchItems.length > 0) {
            const candidates = findLanguageCandidates(searchItems, title, year, type, season);
            if (candidates && candidates.length > 1) { // Only if there are multiple languages
              searchDubs = candidates.map(c => ({
                langCode: c.code,
                langName: c.label,
                subjectId: c.subjectId,
              }));
            }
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

        if (String(subjectId) !== String(prefetchSubjectId)) {
          // Re-fetch with correct subjectId using single playinfo endpoint
          const [correctedPlayinfo] = await Promise.allSettled([
            mbFetch({ action: 'playinfo', id: subjectId, se, ep, slug })
          ]);
          if (!alive.current) return;
          finalPlayinfoRes = correctedPlayinfo;
        }

        // ── Step 4: Parse stream results ──────────────────────────────────────
        let primaryParsed = null;

        // Parse playinfo (DASH/HLS) — result is already shaped by the backend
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
            fallbackUrl:  primaryParsed.fallbackUrl ? upgradeToHttps(primaryParsed.fallbackUrl) : null,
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

          return;
        }

        // If playinfo failed, fetch resources fallback dynamically
        let fallbackParsed = null;
        try {
          const resources = await mbFetch({ action: 'resources', id: subjectId, se, ep });
          if (!alive.current) return;
          let filteredResources = resources;
          if (type === 'tv' && ep > 0) {
            filteredResources = resources.filter(r =>
              Number(r.se) === se &&
              (Number(r.ep) === ep || Number(r.episode) === ep)
            );
            // Fallback: if no matches found but resources exist, fall back to first resource (e.g. for se:0 ep:0 TV packs)
            if (filteredResources.length === 0 && resources.length > 0) {
              filteredResources = [resources[0]];
            }
          }
          fallbackParsed = await resolveResourcesWithClientExtraction(filteredResources);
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
  }, [title, year, type, season, episode, targetLang, enabled, subjectIdProp, dubsKey, slug]);

  return state;
}
