/**
 * useMovieBoxStream.js
 *
 * Custom hook that resolves stream URLs + all quality options + subtitles
 * from the MovieBox API via our /api/moviebox serverless proxy.
 *
 * Strategies:
 *   1. Auto-detect HEVC (H.265) browser compatibility and filter/fallback to H.264
 *      to avoid blank screens and decoder errors on unsupported platforms (like Linux Chrome/Firefox).
 *   2. Identify all language versions (Hindi, English, Tamil, etc.) available for
 *      a given title and expose them as a list so the UI can render a language switcher.
 */
import { useState, useEffect, useRef } from 'react';

const API_BASE = '/api/moviebox';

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

async function mbFetch(params) {
  const qs  = new URLSearchParams(params).toString();
  const res = await fetch(`${API_BASE}?${qs}`);
  if (!res.ok) {
    try {
      const json = await res.json();
      if (json?.error) throw new Error(`${json.error} (${res.status})`);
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
 * Build a proxied MPD URL through our server to handle signCookie.
 */
function buildMpdProxyUrl(mpdUrl, signCookie) {
  const params = new URLSearchParams({ action: 'mpd', url: mpdUrl });
  if (signCookie) params.set('sign', signCookie);
  return `${API_BASE}?${params.toString()}`;
}

/**
 * Build a proxied HLS URL through our server to handle signCookie.
 */
function buildHlsProxyUrl(hlsUrl, signCookie) {
  const params = new URLSearchParams({ action: 'hls', url: hlsUrl });
  if (signCookie) params.set('sign', signCookie);
  return `${API_BASE}?${params.toString()}`;
}

/**
 * Build a transcode proxy URL to transcode HEVC stream to H.264 MP4.
 */
function buildTranscodeProxyUrl(streamUrl) {
  const params = new URLSearchParams({ action: 'transcode', url: streamUrl });
  return `${API_BASE}?${params.toString()}`;
}

/**
 * Parse playinfo streams into quality entries, filtering out HEVC if unsupported.
 */
function parsePlayInfoResult(playData, hevcSupported) {
  const streams = playData?.streams ?? [];
  const captions = playData?.captions ?? [];

  if (!streams.length) return null;

  // Filter out HEVC streams if the browser doesn't support them.
  // We do NOT fall back to HEVC streams in playinfo because DASH/HLS HEVC streams cannot be played on unsupported browsers
  // and they cannot be dynamically transcoded by our simple MP4 transcoder.
  const filteredStreams = streams.filter(s => {
    if (!hevcSupported) {
      const isHevc = (s.codecName || '').toLowerCase().includes('hevc') ||
                     (s.codecName || '').toLowerCase().includes('h265') ||
                     (s.url || '').toLowerCase().includes('/h265/');
      if (isHevc) {
        console.warn('[useMovieBoxStream] Filtering out HEVC DASH/HLS stream because browser HEVC support is false.');
        return false;
      }
    }
    return true;
  });

  if (!filteredStreams.length) {
    console.warn('[useMovieBoxStream] No non-HEVC DASH/HLS streams available.');
    return null;
  }

  // Prefer DASH > HLS > MP4, and prefer highest resolution within the same format
  const ranked = [...filteredStreams].sort((a, b) => {
    const fmtA = a.format?.toUpperCase();
    const fmtB = b.format?.toUpperCase();
    const rankA = { DASH: 0, HLS: 1, MP4: 2 }[fmtA] ?? 3;
    const rankB = { DASH: 0, HLS: 1, MP4: 2 }[fmtB] ?? 3;
    if (rankA !== rankB) return rankA - rankB;
    const resA = Number(a.resolutions || 0);
    const resB = Number(b.resolutions || 0);
    return resB - resA;
  });

  const primary = ranked[0];
  const fmt = primary.format?.toUpperCase();
  const isDash = fmt === 'DASH';
  const isHls  = fmt === 'HLS';
  const streamFormat = isDash ? 'dash' : isHls ? 'hls' : 'mp4';

  const streamUrl = isDash
    ? buildMpdProxyUrl(primary.url, primary.signCookie)
    : isHls
      ? buildHlsProxyUrl(primary.url, primary.signCookie)
      : primary.url;

  const qualities = [];
  if (isHls) {
    // For HLS, map all HLS streams to separate proxied quality URLs
    const hlsStreams = filteredStreams
      .filter(s => s.format?.toUpperCase() === 'HLS')
      .sort((a, b) => {
        const resA = Number(a.resolutions || 0);
        const resB = Number(b.resolutions || 0);
        return resA - resB;
      });

    hlsStreams.forEach(s => {
      const label = s.resolutions ? `${s.resolutions}p` : 'Auto';
      const proxyUrl = buildHlsProxyUrl(s.url, s.signCookie);
      qualities.push({
        label,
        url: proxyUrl,
        default: s.id === primary.id,
      });
    });
  } else if (isDash) {
    if (primary.resolutions) {
      const resList = String(primary.resolutions)
        .split(',')
        .map(r => r.trim())
        .filter(Boolean)
        .sort((a, b) => Number(a) - Number(b));

      resList.forEach((r, i) => {
        qualities.push({
          label: `${r}p`,
          url: streamUrl,
          default: i === resList.length - 1,
        });
      });
    }
  } else {
    // For MP4, map all MP4 streams to separate quality URLs
    const mp4Streams = filteredStreams
      .filter(s => s.format?.toUpperCase() === 'MP4')
      .sort((a, b) => {
        const resA = Number(a.resolutions || 0);
        const resB = Number(b.resolutions || 0);
        return resA - resB;
      });

    mp4Streams.forEach(s => {
      const label = s.resolutions ? `${s.resolutions}p` : 'Auto';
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
    url:  c.url,
  }));

  return { streamUrl, streamFormat, qualities, subtitles };
}

/**
 * Parse resources (MP4) into quality entries, wrapping HEVC in a transcode proxy if unsupported.
 */
function parseResourcesResult(resources, hevcSupported) {
  if (!resources?.length) return null;

  // Map resources and transcode HEVC resources if browser doesn't support them
  const mapped = resources.map(r => {
    const isHevc = (r.codecName || '').toLowerCase().includes('hevc') ||
                   (r.codecName || '').toLowerCase().includes('h265') ||
                   (r.resourceLink || '').toLowerCase().includes('/h265/');

    let link = r.resourceLink;
    if (isHevc && !hevcSupported) {
      console.log(`[useMovieBoxStream] Wrapping HEVC resource (${r.resolution}p) in transcode proxy.`);
      link = buildTranscodeProxyUrl(r.resourceLink);
    }

    return {
      ...r,
      resourceLink: link,
      isTranscoded: isHevc && !hevcSupported
    };
  });

  const sorted = [...mapped]
    .filter(r => r.resourceLink)
    .sort((a, b) => {
      const resDiff = (Number(b.resolution) || 0) - (Number(a.resolution) || 0);
      if (resDiff !== 0) return resDiff;
      return (Number(b.size) || 0) - (Number(a.size) || 0);
    });

  if (!sorted.length) return null;

  const uniqueQualities = [];
  const seen = new Set();
  for (const r of sorted) {
    const res = Number(r.resolution) || 0;
    if (!seen.has(res)) {
      seen.add(res);
      uniqueQualities.push({ label: res ? `${res}p` : 'Auto', url: r.resourceLink });
    }
  }

  const streamUrl = uniqueQualities[0]?.url || null;

  const qualities = [...uniqueQualities]
    .sort((a, b) => {
      const resA = Number(a.label.replace('p', '')) || 0;
      const resB = Number(b.label.replace('p', '')) || 0;
      return resA - resB;
    })
    .map(q => ({ ...q, default: q.url === streamUrl }));

  const subtitles = (sorted[0]?.extCaptions ?? []).map(c => ({
    lan:  c.lan,
    name: c.name || c.lanName || c.lan,
    url:  c.url,
  }));

  return { streamUrl, streamFormat: 'mp4', qualities, subtitles };
}

export function useMovieBoxStream({
  title,
  year,
  type = 'movie',
  season = 1,
  episode = 1,
  targetLang = 'en',
  enabled = true,
  subjectId: subjectIdProp = null,
}) {
  const [state, setState] = useState({
    loading:      false,
    error:        null,
    streamUrl:    null,
    streamFormat: null,
    fallbackUrl:  null,
    qualities:    [],
    subtitles:    [],
    subjectId:    null,
    languages:    [],
    activeLang:   'en',
  });

  const abortRef = useRef(null);

  useEffect(() => {
    if (!enabled) return;
    if (!title && !subjectIdProp) return;

    const prefLang = typeof window !== 'undefined'
      ? localStorage.getItem('cinephile_pref_lang') || targetLang
      : targetLang;

    if (abortRef.current) abortRef.current = false;
    const alive = { current: true };
    abortRef.current = alive.current;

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

    (async () => {
      try {
        let subjectId = subjectIdProp;
        let languages = [];
        let activeLang = prefLang;

        const hevcSupported = isHEVCSupported();
        console.log(`[useMovieBoxStream] Browser HEVC support: ${hevcSupported}`);

        // ── Step 1: Search & Language candidate discovery (if no direct subjectId) ────────────────
        if (!subjectId) {
          const searchItems = await mbFetch({ action: 'search', q: title, type });
          if (!alive.current) return;

          if (!searchItems?.length) throw new Error('No results found for this title.');

          // Find all available language candidates matching this title + year
          const candidates = findLanguageCandidates(searchItems, title, year);
          languages = candidates.map(c => ({ code: c.code, label: c.label }));

          // Find the candidate matching the requested prefLang
          let match = candidates.find(c => c.code === prefLang);

          if (!match) {
            // Fallback to English, or whatever candidate is first
            match = candidates.find(c => c.code === 'en') || candidates[0];
            activeLang = match.code;
          }

          subjectId = match.subjectId;
        } else {
          // If direct subjectId is provided, we default to the prefLang passed
          languages = [{ code: prefLang, label: prefLang === 'hi' ? 'Hindi' : 'English' }];
          activeLang = prefLang;
        }

        if (!alive.current) return;

        const se = type === 'tv' ? Number(season) : 0;
        const ep = type === 'tv' ? Number(episode) : 0;

        // ── Step 2: Parallel fetch of playinfo and resources ─────────────
        let primaryParsed = null;
        let fallbackParsed = null;

        const [playinfoRes, resourcesRes] = await Promise.allSettled([
          mbFetch({ action: 'playinfo', id: subjectId, se, ep }),
          mbFetch({ action: 'resources', id: subjectId, se, ep })
        ]);

        if (!alive.current) return;

        // Parse playinfo (DASH/HLS) - pass hevcSupported flag
        if (playinfoRes.status === 'fulfilled' && playinfoRes.value?.streams?.length) {
          primaryParsed = parsePlayInfoResult(playinfoRes.value, hevcSupported);
        }

        // Parse resources (MP4) - pass hevcSupported flag
        if (resourcesRes.status === 'fulfilled' && resourcesRes.value?.length) {
          let resources = resourcesRes.value;
          if (type === 'tv' && ep > 0) {
            resources = resources.filter(r => 
              Number(r.se) === se && 
              (Number(r.ep) === ep || Number(r.episode) === ep)
            );
          }
          fallbackParsed = parseResourcesResult(resources, hevcSupported);
        }

        if (!alive.current) return;

        // Determine final output streams
        const finalUrl = primaryParsed?.streamUrl || fallbackParsed?.streamUrl;
        const finalFormat = primaryParsed?.streamFormat || fallbackParsed?.streamFormat || 'mp4';
        const finalFallbackUrl = primaryParsed ? fallbackParsed?.streamUrl : null;
        
        // Merge subtitles/captions
        const finalSubtitles = primaryParsed?.subtitles?.length 
          ? primaryParsed.subtitles 
          : (fallbackParsed?.subtitles ?? []);

        // Merge qualities (if primary is MP4 or if we only have fallback)
        const finalQualities = primaryParsed?.qualities?.length 
          ? primaryParsed.qualities 
          : (fallbackParsed?.qualities ?? []);

        if (!finalUrl) throw new Error('No playable stream (H.264 compatible) found for this title.');

        setState({
          loading:      false,
          error:        null,
          streamUrl:    finalUrl,
          streamFormat: finalFormat,
          fallbackUrl:  finalFallbackUrl,
          qualities:    finalQualities,
          subtitles:    finalSubtitles,
          subjectId,
          languages,
          activeLang,
        });

      } catch (err) {
        if (!alive.current) return;
        setState(s => ({ ...s, loading: false, error: err.message }));
      }
    })();

    return () => { alive.current = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, year, type, season, episode, targetLang, enabled, subjectIdProp]);

  return state;
}
