/**
 * /functions/api/moviebox.js
 * Cloudflare Pages Function / Worker compatible proxy for the MovieBox streaming API (v3).
 */

import crypto from 'node:crypto';

// ─── Security Signature & Rate Limiting constants/helpers ─────────────────────
let STREAM_SIGN_SECRET = 'cinephile_default_secure_stream_signature_secret_key_12345';

const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const MAX_REQUESTS_PER_WINDOW = 120; // 120 requests per minute

function isRateLimited(ip) {
  if (!ip) return false;
  const now = Date.now();
  const limitInfo = rateLimitMap.get(ip) || { count: 0, resetTime: now + RATE_LIMIT_WINDOW };

  if (now > limitInfo.resetTime) {
    limitInfo.count = 1;
    limitInfo.resetTime = now + RATE_LIMIT_WINDOW;
  } else {
    limitInfo.count += 1;
  }

  rateLimitMap.set(ip, limitInfo);
  return limitInfo.count > MAX_REQUESTS_PER_WINDOW;
}

function generateStreamSignature(action, url, sign, exp) {
  const hmac = crypto.createHmac('sha256', STREAM_SIGN_SECRET);
  hmac.update(`${action}:${url}:${sign}:${exp}`);
  return hmac.digest('hex');
}

function verifyStreamSignature(action, url, sign, exp, token) {
  if (!exp || !token) {
    console.warn(`[Security] verifyStreamSignature missing exp or token: exp=${exp}, token=${token}`);
    return false;
  }
  const now = Date.now();
  if (now > Number(exp)) {
    console.warn(`[Security] Token expired: ${now} > ${exp}`);
    return false;
  }
  let verifyUrl = url || '';
  if (action === 'segment' && url) {
    verifyUrl = url.substring(0, url.lastIndexOf('/') + 1);
  }
  const expectedToken = generateStreamSignature(action, verifyUrl, sign, exp);
  console.log(`[Security] verifyStreamSignature:`, {
    action,
    verifyUrl,
    sign,
    exp,
    token,
    expectedToken,
    match: token === expectedToken
  });
  const bufA = Buffer.from(token, 'hex');
  const bufB = Buffer.from(expectedToken, 'hex');
  if (bufA.length !== bufB.length) {
    console.warn(`[Security] Token buffer length mismatch: ${bufA.length} vs ${bufB.length}`);
    return false;
  }
  const verified = crypto.timingSafeEqual(bufA, bufB);
  if (!verified) {
    console.warn(`[Security] Token mismatch: timingSafeEqual returned false`);
  }
  return verified;
}

// ─── Constants (sourced from moviebox_api v3/constants.py + v3/urls.py) ──────

const HOST_POOL = [
  'https://api.inmoviebox.com',
  'https://api4.aoneroom.com',
  'https://api3.aoneroom.com',
  'https://api6.aoneroom.com',
  'https://api5.aoneroom.com',
];

const SECRET_KEY_DEFAULT = '76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O';
const SECRET_KEY_ALT     = 'Xqn2nnO41/L92o1iuXhSLHTbXvY4Z5ZZ62m8mSLA';

const SEARCH_PATH         = '/wefeed-mobile-bff/subject-api/search';
const RESOURCE_PATH       = '/wefeed-mobile-bff/subject-api/resource';
const PLAY_INFO_PATH      = '/wefeed-mobile-bff/subject-api/play-info';
const EXT_CAPTIONS_PATH   = '/wefeed-mobile-bff/subject-api/get-ext-captions';
const TAB_OPERATING_PATH  = '/wefeed-mobile-bff/tab-operating';

const H5_BASE             = 'https://h5-api.aoneroom.com';
const H5_HOME_PATH        = '/wefeed-h5api-bff/home';
const H5_SUGGEST_PATH     = '/wefeed-h5api-bff/subject/search-suggest';
const H5_DETAIL_PATH      = '/wefeed-h5api-bff/page-api/subject/detail';

const MOVIEBOX_BASE_URL   = 'https://moviebox.ph';

const RETRY_STATUS_CODES  = new Set([403, 407, 429, 500, 502, 503, 504]);

// ─── Crypto helpers ──────────────────────────────────────────────────────────

function md5Hex(data) {
  return crypto.createHash('md5').update(data).digest('hex');
}

function b64Decode(value) {
  const padding = (4 - (value.length % 4)) % 4;
  return Buffer.from(value + '='.repeat(padding), 'base64');
}

function b64Encode(data) {
  return Buffer.from(data).toString('base64');
}

function generateXClientToken(tsMs) {
  const ts       = String(tsMs ?? Date.now());
  const reversed = ts.split('').reverse().join('');
  const hash     = md5Hex(reversed);
  return `${ts},${hash}`;
}

function sortedQueryString(url) {
  const u   = new URL(url, 'https://placeholder.invalid');
  const qs  = u.searchParams;
  const keys = [...new Set(qs.keys())].sort();
  return keys.flatMap(k => qs.getAll(k).map(v => `${k}=${v}`)).join('&');
}

function buildCanonicalString(method, accept, contentType, url, body, tsMs) {
  const u         = new URL(url, 'https://placeholder.invalid');
  const path      = u.pathname || '';
  const query     = sortedQueryString(url);
  const canonical = query ? `${path}?${query}` : path;

  let bodyHash   = '';
  let bodyLength = '';
  if (body != null) {
    const bytes  = Buffer.from(body, 'utf8');
    const trunc  = bytes.subarray(0, 102_400);
    bodyHash     = md5Hex(trunc);
    bodyLength   = String(bytes.length);
  }

  return [
    method.toUpperCase(),
    accept ?? '',
    contentType ?? '',
    bodyLength,
    String(tsMs),
    bodyHash,
    canonical,
  ].join('\n');
}

function generateXTrSignature(method, accept, contentType, url, body = null, useAlt = false, tsMs) {
  const ts        = tsMs ?? Date.now();
  const canonical = buildCanonicalString(method, accept, contentType, url, body, ts);
  const secretB64 = useAlt ? SECRET_KEY_ALT : SECRET_KEY_DEFAULT;
  const secret    = b64Decode(secretB64);
  const mac       = crypto.createHmac('md5', secret).update(canonical, 'utf8').digest();
  const sigB64    = b64Encode(mac);
  return `${ts}|2|${sigB64}`;
}

// ─── Client-info / UA generator ──────────────────────────────────────────────

function randomChoice(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function randomHex(len) { return [...Array(len)].map(() => Math.floor(Math.random() * 16).toString(16)).join(''); }

function generateClientInfo() {
  const timezones    = ['Asia/Kolkata', 'Asia/Shanghai', 'America/New_York', 'Europe/London'];
  const timezone    = randomChoice(timezones);
  const deviceId    = randomHex(32);

  const userAgent = 'com.community.oneroom/50020045 (Linux; U; Android 13; en_US; 22101316G; Build/TQ2A.230405.003; Cronet/135.0.7012.3)';
  const clientInfo = JSON.stringify({
    package_name: 'web',
    version_name: '1.0.0',
    version_code: 1,
    os: 'web',
    os_version: '1.0',
    install_ch: 'web',
    device_id: deviceId,
    install_store: 'web',
    gaid: '',
    brand: 'browser',
    model: 'chrome',
    system_language: 'en',
    net: 'NETWORK_WIFI',
    region: 'US',
    timezone,
    sp_code: '40401',
  });

  return { userAgent, clientInfo };
}

function generateMobileClientInfo() {
  const timezones = ['Asia/Kolkata', 'Asia/Shanghai', 'America/New_York', 'Europe/London'];
  const timezone  = randomChoice(timezones);
  const deviceId  = randomHex(32);
  const userAgent = 'com.community.oneroom/50020045 (Linux; U; Android 13; en_US; 22101316G; Build/TQ2A.230405.003; Cronet/135.0.7012.3)';
  const clientInfo = JSON.stringify({
    package_name: 'com.community.oneroom',
    version_name: '5.2.4',
    version_code: 50020045,
    os: 'android',
    os_version: '13',
    install_ch: 'googleplay',
    device_id: deviceId,
    install_store: 'googleplay',
    gaid: '00000000-0000-0000-0000-000000000000',
    brand: 'google',
    model: 'Pixel 7 Pro',
    system_language: 'en',
    net: 'NETWORK_WIFI',
    region: 'US',
    timezone,
    sp_code: '40401',
  });
  return { userAgent, clientInfo };
}

const SUBTITLE_USER_AGENT = 'com.community.oneroom/50020045 (Linux; U; Android 13; en_US; 22101316G; Build/TQ2A.230405.003; Cronet/135.0.7012.3)';

// ─── Signed header builder ────────────────────────────────────────────────────

function buildSignedHeaders(method, url, accept = 'application/json', contentType = 'application/json', body = null, includePlayMode = false, authToken = null) {
  const ts = Date.now();
  const { userAgent, clientInfo } = generateClientInfo();
  const headers = {
    'User-Agent':      userAgent,
    'Accept':          accept,
    'Content-Type':    contentType,
    'Connection':      'keep-alive',
    'X-Client-Token':  generateXClientToken(ts),
    'x-tr-signature':  generateXTrSignature(method, accept, contentType, url, body, false, ts),
    'X-Client-Info':   clientInfo,
    'X-Client-Status': '0',
  };
  if (authToken)      headers['Authorization'] = `Bearer ${authToken}`;
  if (includePlayMode) headers['X-Play-Mode'] = '2';
  return headers;
}

// ─── Host-pool HTTP helper ────────────────────────────────────────────────────

async function apiRequest(path, { method = 'GET', params = {}, json = null, includePlayMode = false } = {}) {
  const qs = new URLSearchParams(params).toString();
  const pathAndQuery = qs ? `${path}?${qs}` : path;
  const body = json != null ? JSON.stringify(json) : null;
  const contentType = json != null ? 'application/json; charset=utf-8' : 'application/json';

  let lastErr = null;
  for (const base of HOST_POOL) {
    const url     = `${base}${pathAndQuery}`;
    const headers = buildSignedHeaders(method, url, 'application/json', contentType, body, includePlayMode);

    try {
      const res = await fetch(url, {
        method,
        headers,
        body: body ?? undefined,
      });

      if (!RETRY_STATUS_CODES.has(res.status)) {
        const data = await res.json();
        if (data.code !== 0 && data.code !== undefined) {
          throw new Error(`API error code ${data.code}: ${data.message}`);
        }
        return data.data ?? data;
      }
      lastErr = new Error(`HTTP ${res.status} from ${base}`);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error('All hosts exhausted');
}

// ─── Action handlers ──────────────────────────────────────────────────────────

async function handleSearch(q, type) {
  const subjectType = type === 'tv' ? 2 : 1;
  const queries = [q];
  const KNOWN_ACRONYMS = new Set(['swat', 'ai', 'et', 'gi', 'og', 'cia', 'fbi', 'usa', 'mcu']);
  
  const words = q.trim().split(/\s+/);
  let hasAcronym = false;
  const dottedWords = words.map(word => {
    const cleanWord = word.replace(/[^a-zA-Z]/g, '');
    const isAcronym = KNOWN_ACRONYMS.has(cleanWord.toLowerCase()) || 
                      /^[b-df-hj-np-tv-xz]{2,4}$/i.test(cleanWord);
    if (isAcronym) {
      hasAcronym = true;
      const dotted = cleanWord.split('').join('.');
      return word.replace(cleanWord, dotted);
    }
    return word;
  });

  if (hasAcronym) {
    queries.push(dottedWords.join(' '));
  }

  const results = await Promise.all(
    queries.map(queryText =>
      apiRequest(SEARCH_PATH, {
        method: 'POST',
        json: { keyword: queryText, page: 1, perPage: 20, subjectType },
      }).catch(err => {
        console.error(`[handleSearch] API request failed for query "${queryText}":`, err);
        return null;
      })
    )
  );

  const seenIds = new Set();
  const mergedItems = [];

  for (const data of results) {
    if (!data || !data.items) continue;
    for (const item of data.items) {
      if (item && item.subjectId && !seenIds.has(item.subjectId)) {
        const titleLower = (item.title ?? '').toLowerCase();
        const isMarathi = titleLower.includes('marathi');
        const isDeoolBand = titleLower.includes('deool band') || titleLower.includes('deoolband');
        const isWorldCup = titleLower.includes('world cup') || titleLower.includes('worldcup');
        if (isMarathi || isDeoolBand || isWorldCup) continue;

        seenIds.add(item.subjectId);
        mergedItems.push({
          subjectId:   item.subjectId,
          title:       item.title,
          year:        item.releaseDate?.slice(0, 4),
          cover:       item.cover?.url,
          imdb:        item.imdbRatingValue,
          hasResource: item.hasResource,
          directUrl: item.resourceDetectors?.[0]?.downloadUrl ?? null,
          resourceId: item.resourceDetectors?.[0]?.resourceId ?? null,
        });
      }
    }
  }

  return mergedItems;
}

async function handleResources(subjectId, se = 0, ep = 0) {
  const [page1, page2, page3] = await Promise.all([
    apiRequest(RESOURCE_PATH, { params: { subjectId, se, ep, page: 1, perPage: 20 }, includePlayMode: false }),
    apiRequest(RESOURCE_PATH, { params: { subjectId, se, ep, page: 2, perPage: 20 }, includePlayMode: false }),
    apiRequest(RESOURCE_PATH, { params: { subjectId, se, ep, page: 3, perPage: 20 }, includePlayMode: false }),
  ]).catch(err => {
    console.error('[handleResources] parallel fetch error:', err);
    return [null, null, null];
  });

  const allItems = [
    ...(page1?.list ?? []),
    ...(page2?.list ?? []),
    ...(page3?.list ?? []),
  ];

  const seenIds = new Set();
  const uniqueItems = [];
  for (const r of allItems) {
    if (r && r.resourceId && !seenIds.has(r.resourceId)) {
      seenIds.add(r.resourceId);
      uniqueItems.push(r);
    }
  }

  const list = uniqueItems.map(r => {
    const exp = Date.now() + 15 * 60 * 1000;
    const isHevc = (r.codecName || '').toLowerCase().includes('hevc') ||
                   (r.codecName || '').toLowerCase().includes('h265') ||
                   (r.resourceLink || '').toLowerCase().includes('/h265/');

    const actionName = isHevc ? 'transcode' : 'video';
    const token = generateStreamSignature(actionName, r.resourceLink || '', '', exp);
    const proxyUrl = `/api/moviebox?action=${actionName}&url=${encodeURIComponent(r.resourceLink || '')}&exp=${exp}&token=${token}`;

    return {
      resourceId:   r.resourceId,
      resourceLink: proxyUrl,
      resolution:   r.resolution,
      codecName:    r.codecName,
      size:         r.size,
      se:           r.se,
      ep:           r.ep,
      episode:      r.episode,
      title:        r.title,
      extCaptions:  (r.extCaptions ?? []).map(c => {
        const subExp = Date.now() + 15 * 60 * 1000;
        const subToken = generateStreamSignature('subtitle', c.url || '', '', subExp);
        const subProxyUrl = `/api/moviebox?action=subtitle&url=${encodeURIComponent(c.url || '')}&exp=${subExp}&token=${subToken}`;
        return {
          lan:  c.lan,
          name: c.lanName || c.lan,
          url:  subProxyUrl,
        };
      }),
    };
  });

  return list;
}

async function handlePlayInfo(subjectId, se = 0, ep = 0) {
  const data = await apiRequest(PLAY_INFO_PATH, {
    params: { subjectId, se, ep },
    includePlayMode: true,
  });

  const streams = (data.streams ?? []).map(s => {
    const format = s.format?.toUpperCase();
    const actionName = format === 'DASH' ? 'mpd' : format === 'HLS' ? 'hls' : 'video';
    const exp = Date.now() + 15 * 60 * 1000;
    const token = generateStreamSignature(actionName, s.url || '', s.signCookie ?? '', exp);
    const proxyUrl = `/api/moviebox?action=${actionName}&url=${encodeURIComponent(s.url || '')}` +
                     (s.signCookie ? `&sign=${encodeURIComponent(s.signCookie)}` : '') +
                     `&exp=${exp}&token=${token}`;

    return {
      id:          s.id,
      format:      s.format,
      url:         proxyUrl,
      resolutions: s.resolutions,
      signCookie:  '',
      codecName:   s.codecName,
      duration:    s.duration,
    };
  });

  const captions = (data.captions ?? data.extCaptions ?? []).map(c => {
    const subExp = Date.now() + 15 * 60 * 1000;
    const subToken = generateStreamSignature('subtitle', c.url || '', '', subExp);
    const subProxyUrl = `/api/moviebox?action=subtitle&url=${encodeURIComponent(c.url || '')}&exp=${subExp}&token=${subToken}`;
    return {
      id:   c.id,
      lan:  c.lan,
      name: c.name || c.lanName || c.lan,
      url:  subProxyUrl,
    };
  });

  return { streams, captions, title: data.title };
}

async function handleCaptions(subjectId, resourceId) {
  const data = await apiRequest(EXT_CAPTIONS_PATH, {
    params: { subjectId, resourceId },
  });

  const captions = (data.extCaptions ?? []).map(c => {
    const subExp = Date.now() + 15 * 60 * 1000;
    const subToken = generateStreamSignature('subtitle', c.url || '', '', subExp);
    const subProxyUrl = `/api/moviebox?action=subtitle&url=${encodeURIComponent(c.url || '')}&exp=${subExp}&token=${subToken}`;
    return {
      id:   c.id,
      lan:  c.lan,
      name: c.lanName || c.lan,
      url:  subProxyUrl,
    };
  });

  return captions;
}

// ─── H5 API helpers ──────────────────────────────────────────────────────────

async function h5Get(path, params = {}) {
  const qs = new URLSearchParams(params).toString();
  const url = qs ? `${H5_BASE}${path}?${qs}` : `${H5_BASE}${path}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
      'Accept': 'application/json',
    },
  });
  if (!res.ok) throw new Error(`H5 API error ${res.status} for ${path}`);
  const json = await res.json();
  if (json.code !== 0) throw new Error(`H5 API code ${json.code}: ${json.message}`);
  return json.data ?? json;
}

async function h5Post(path, body) {
  const url = `${H5_BASE}${path}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'User-Agent': 'Mozilla/5.0',
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`H5 API error ${res.status} for ${path}`);
  const json = await res.json();
  if (json.code !== 0) throw new Error(`H5 API code ${json.code}: ${json.message}`);
  return json.data ?? json;
}

function processOperatingItem(op) {
  if (op.banner) {
    const items = (op.banner.items ?? []).filter(i => i.title && !i.title.includes('Communities')).map(item => ({
      name:       item.title,
      poster_url: item.image?.url ?? item.subject?.cover?.url ?? null,
      url:        item.detailPath ? `${MOVIEBOX_BASE_URL}/detail/${item.detailPath}` : null,
      slug:       item.detailPath ?? null,
      subjectId:  item.subjectId ?? item.subject?.subjectId ?? null,
      badge:      item.subject?.corner ?? null,
      subjectType: item.subjectType ?? item.subject?.subjectType ?? 1,
      year:       item.subject?.releaseDate ? String(item.subject.releaseDate).slice(0, 4) : null,
      genres:     item.subject?.genre ? (Array.isArray(item.subject.genre) ? item.subject.genre : item.subject.genre.split(',').map(g => g.trim())) : [],
      imdb:       item.subject?.imdbRatingValue ?? null,
    }));
    const filteredItems = items.filter(m => {
      const nameLower = (m.name ?? '').toLowerCase();
      const badgeLower = (m.badge ?? '').toLowerCase();
      const isMarathi = nameLower.includes('marathi') || badgeLower.includes('marathi');
      const isDeoolBand = nameLower.includes('deool band') || nameLower.includes('deoolband');
      const isWorldCup = nameLower.includes('world cup') || nameLower.includes('worldcup');
      return !isMarathi && !isDeoolBand && !isWorldCup;
    });
    return { section: 'Banner', count: filteredItems.length, movies: filteredItems, more_url: null, type: 'BANNER' };
  }

  const subs = op.subjects ?? [];
  const title = op.title ?? '';
  if (!subs.length || !title) return null;

  const movies = subs.map(sub => ({
    name:       sub.title ?? sub.name ?? '',
    poster_url: sub.cover?.url ?? sub.thumbnail ?? null,
    url:        sub.detailPath ? `${MOVIEBOX_BASE_URL}/detail/${sub.detailPath}` : null,
    slug:       sub.detailPath ?? null,
    subjectId:  sub.subjectId ?? null,
    badge:      sub.corner ?? null,
    imdb:       sub.imdbRatingValue ?? null,
    year:       sub.releaseDate ? String(sub.releaseDate).slice(0, 4) : null,
    subjectType: sub.subjectType ?? 1,
    genres:     sub.genre ? (Array.isArray(sub.genre) ? sub.genre : sub.genre.split(',').map(g => g.trim())) : [],
  }));

  const filteredMovies = movies.filter(m => {
    const nameLower = (m.name ?? '').toLowerCase();
    const badgeLower = (m.badge ?? '').toLowerCase();
    const isMarathi = nameLower.includes('marathi') || badgeLower.includes('marathi');
    const isDeoolBand = nameLower.includes('deool band') || nameLower.includes('deoolband');
    const isWorldCup = nameLower.includes('world cup') || nameLower.includes('worldcup');
    return !isMarathi && !isDeoolBand && !isWorldCup;
  });

  return { section: title, count: filteredMovies.length, movies: filteredMovies, more_url: null, type: op.type ?? 'SUBJECTS_MOVIE' };
}

const serverCache = {
  home: null,
  homeTime: 0,
  tabs: {},
  details: {},
};
const CACHE_TTL_HOME = 5 * 60 * 1000;    // 5 minutes
const CACHE_TTL_TAB = 5 * 60 * 1000;     // 5 minutes
const CACHE_TTL_DETAIL = 30 * 60 * 1000; // 30 minutes

async function handleHome() {
  const now = Date.now();
  if (serverCache.home && (now - serverCache.homeTime < CACHE_TTL_HOME)) {
    return serverCache.home;
  }
  const data = await h5Get(H5_HOME_PATH, { host: 'moviebox.ph' });
  const ops = data.operatingList ?? [];
  const sections = ops.map(processOperatingItem).filter(Boolean);
  const result = { total_sections: sections.length, sections };
  serverCache.home = result;
  serverCache.homeTime = now;
  return result;
}

const TAB_ID_MAP = {
  'home':      0,
  'all':       0,
  'movie':     2,
  'movies':    2,
  'film':      2,
  'tv':        5,
  'tvseries':  5,
  'series':    5,
  'tvshow':    5,
  'animation': 8,
  'anime':     8,
};

async function handleTabContent(tabId = '0') {
  const resolved = TAB_ID_MAP[String(tabId).toLowerCase()] ?? Number(tabId) ?? 0;
  const now = Date.now();
  const cacheKey = String(resolved);
  if (serverCache.tabs[cacheKey] && (now - serverCache.tabs[cacheKey].time < CACHE_TTL_TAB)) {
    return serverCache.tabs[cacheKey].data;
  }

  const qs = new URLSearchParams({ page: 1, tabId: resolved }).toString();
  const pathAndQuery = `${TAB_OPERATING_PATH}?${qs}`;
  const body = null;
  const contentType = 'application/json';
  const accept = 'application/json';

  let lastErr = null;
  for (const base of HOST_POOL) {
    const url = `${base}${pathAndQuery}`;
    const ts = Date.now();
    const { userAgent, clientInfo } = generateMobileClientInfo();
    const headers = {
      'User-Agent':      userAgent,
      'Accept':          accept,
      'Content-Type':    contentType,
      'Connection':      'keep-alive',
      'X-Client-Token':  generateXClientToken(ts),
      'x-tr-signature':  generateXTrSignature('GET', accept, contentType, url, body, false, ts),
      'X-Client-Info':   clientInfo,
      'X-Client-Status': '0',
    };
    try {
      const res = await fetch(url, { method: 'GET', headers });
      if (!RETRY_STATUS_CODES.has(res.status)) {
        const json = await res.json();
        if (json.code !== 0 && json.code !== undefined) throw new Error(`Tab API code ${json.code}: ${json.message}`);
        const items = json.data?.items ?? [];
        const sections = items.map(op => {
          if (op.type === 'BANNER') {
            const bannerItems = (op.banner?.banners ?? []).map(b => ({
              name:       b.subject?.title ?? b.content ?? '',
              poster_url: b.image?.url ?? b.subject?.cover?.url ?? null,
              url:        b.subject?.detailUrl ?? null,
              slug:       b.deepLink?.split('/detail/')?.pop() ?? null,
              subjectId:  b.subjectId ?? b.subject?.subjectId ?? null,
              badge:      b.subject?.corner ?? null,
              imdb:       b.subject?.imdbRatingValue ?? null,
              year:       b.subject?.releaseDate ? String(b.subject.releaseDate).slice(0, 4) : null,
              genres:     b.subject?.genre ?? [],
              subjectType: b.subject?.subjectType ?? 1,
            }));
            const filteredBannerItems = bannerItems.filter(m => {
              const nameLower = (m.name ?? '').toLowerCase();
              const badgeLower = (m.badge ?? '').toLowerCase();
              const isMarathi = nameLower.includes('marathi') || badgeLower.includes('marathi');
              const isDeoolBand = nameLower.includes('deool band') || nameLower.includes('deoolband');
              const isWorldCup = nameLower.includes('world cup') || nameLower.includes('worldcup');
              return !isMarathi && !isDeoolBand && !isWorldCup;
            });
            return { section: 'Banner', count: filteredBannerItems.length, movies: filteredBannerItems, more_url: null, type: 'BANNER' };
          }
          const subs = op.subjects ?? [];
          if (!subs.length || !op.title) return null;
          const movies = subs.map(sub => ({
            name:       sub.title ?? '',
            poster_url: sub.cover?.url ?? null,
            slug:       sub.detailUrl ? sub.detailUrl.toString().split('/detail/')?.pop() : null,
            subjectId:  sub.subjectId ?? null,
            badge:      sub.corner ?? null,
            imdb:       sub.imdbRatingValue ?? null,
            year:       sub.releaseDate ? String(sub.releaseDate).slice(0, 4) : null,
            subjectType: sub.subjectType ?? 1,
            genres:     Array.isArray(sub.genre) ? sub.genre : (sub.genre ?? '').split(',').map(g => g.trim()).filter(Boolean),
          }));
          const filteredMovies = movies.filter(m => {
            const nameLower = (m.name ?? '').toLowerCase();
            const badgeLower = (m.badge ?? '').toLowerCase();
            const isMarathi = nameLower.includes('marathi') || badgeLower.includes('marathi');
            const isDeoolBand = nameLower.includes('deool band') || nameLower.includes('deoolband');
            const isWorldCup = nameLower.includes('world cup') || nameLower.includes('worldcup');
            return !isMarathi && !isDeoolBand && !isWorldCup;
          });
          return { section: op.title, count: filteredMovies.length, movies: filteredMovies, more_url: null, type: op.type ?? 'SUBJECTS' };
        }).filter(Boolean);
        
        const result = { total_sections: sections.length, sections };
        serverCache.tabs[cacheKey] = { data: result, time: now };
        return result;
      }
      lastErr = new Error(`HTTP ${res.status} from ${base}`);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error('All hosts exhausted for tab-operating');
}

const SUBJECT_GET_PATH = '/wefeed-mobile-bff/subject-api/get';

async function handleDetail(slug, subjectIdParam) {
  const cacheKey = `${slug || ''}_${subjectIdParam || ''}`;
  const now = Date.now();
  if (serverCache.details[cacheKey] && (now - serverCache.details[cacheKey].time < CACHE_TTL_DETAIL)) {
    return serverCache.details[cacheKey].data;
  }

  let rawDetail;
  if (subjectIdParam) {
    try {
      rawDetail = await apiRequest(SUBJECT_GET_PATH, { params: { subjectId: subjectIdParam } });
    } catch (e) {
      // fall through
    }
  }

  if (!rawDetail) {
    try {
      rawDetail = await h5Get(H5_DETAIL_PATH, { detailPath: slug, host: 'moviebox.ph' });
    } catch (_) {}
  }

  if (!rawDetail) {
    try {
      const titlePart = slug.replace(/-[a-zA-Z0-9]{8,}$/, '').replace(/-/g, ' ');
      const results = await handleSearch(titlePart, 'movie');
      const match = results.find(r => r.subjectId) ?? results[0];
      if (match?.subjectId) {
        rawDetail = await apiRequest(SUBJECT_GET_PATH, { params: { subjectId: match.subjectId } });
      }
    } catch (_) {}
  }

  if (!rawDetail) {
    throw new Error(`Could not load details for '${slug}'. Please go back and try again.`);
  }

  const result = shapeSubjectDetail(slug, rawDetail);
  serverCache.details[cacheKey] = { data: result, time: now };
  return result;
}

function shapeSubjectDetail(slug, data) {
  return {
    slug,
    subjectId:    data.subjectId ?? null,
    subjectType:  data.subjectType ?? 1,
    title:        data.title ?? '',
    description:  data.description ?? data.introduction ?? '',
    poster_url:   data.cover?.url ?? data.horizontalCover?.url ?? null,
    release_date: data.releaseDate ?? null,
    duration:     data.duration ?? null,
    genres:       Array.isArray(data.genre)
                    ? data.genre
                    : (data.genre ?? '').split(',').map(g => g.trim()).filter(Boolean),
    country:      data.countryName ?? null,
    imdb:         data.imdbRatingValue ?? null,
    badge:        data.corner ?? null,
    dubs:         (data.dubs ?? []).map(d => ({
                    subjectId: d.subjectId, langName: d.lanName, langCode: d.lanCode, original: d.original,
                  })),
    season_count: data.seNum ?? data.seasonNumbers ?? data.totalSeason ?? null,
    has_resource: data.hasResource ?? false,
  };
}

async function handleSuggest(q) {
  try {
    const data = await h5Post(H5_SUGGEST_PATH, { keyword: q, perPage: 10 });
    const items = data.items ?? [];
    return items.map(i => i.word).filter(Boolean);
  } catch {
    return [];
  }
}

async function handleSubtitleProxy(subtitleUrl) {
  try {
    const parsed = new URL(subtitleUrl);
    const allowed = ['cacdn.hakunaymatata.com', 'pacdn.aoneroom.com'];
    if (!allowed.some(d => parsed.hostname.endsWith(d))) {
      return new Response(JSON.stringify({ ok: false, error: 'Domain not allowed for subtitle proxy.' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const upstream = await fetch(subtitleUrl, {
      headers: {
        'Referer':     'https://movie-box.co/',
        'User-Agent':  SUBTITLE_USER_AGENT,
        'Accept':      '*/*',
        'Origin':      'https://movie-box.co',
      },
    });

    if (!upstream.ok) {
      return new Response(JSON.stringify({ ok: false, error: `Upstream ${upstream.status}` }), {
        status: upstream.status,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const text = await upstream.text();
    const isVtt = subtitleUrl.includes('.vtt') || text.trim().startsWith('WEBVTT');

    let vtt = text;
    if (!isVtt) {
      vtt = 'WEBVTT\n\n' + text
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    }

    return new Response(vtt, {
      status: 200,
      headers: {
        'Content-Type': 'text/vtt; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=3600'
      }
    });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: e.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

function parseCloudfrontSignCookie(signCookie) {
  const params = {};
  if (signCookie) {
    signCookie.split(';').forEach(part => {
      const trimmed = part.trim();
      if (!trimmed) return;
      const idx = trimmed.indexOf('=');
      if (idx === -1) return;
      const key = trimmed.substring(0, idx).trim();
      const val = trimmed.substring(idx + 1).trim();
      if (key === 'CloudFront-Policy')       params['Policy']       = val;
      else if (key === 'CloudFront-Signature')   params['Signature']    = val;
      else if (key === 'CloudFront-Key-Pair-Id') params['Key-Pair-Id']  = val;
    });
  }
  const qs = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return { qs };
}

async function handleMpdProxy(mpdUrl, signCookie, exp, token) {
  try {
    const { qs } = parseCloudfrontSignCookie(signCookie);
    let signedMpdUrl = mpdUrl;
    if (qs) {
      const sep = mpdUrl.includes('?') ? '&' : '?';
      signedMpdUrl = `${mpdUrl}${sep}${qs}`;
    }

    console.log('[MPD Proxy] Fetching from upstream:', signedMpdUrl);

    const upstream = await fetch(signedMpdUrl, {
      headers: {
        'Referer':    'https://movie-box.co/',
        'User-Agent': SUBTITLE_USER_AGENT,
        'Accept':     '*/*',
        'Origin':     'https://movie-box.co',
      },
    });

    if (!upstream.ok) {
      return new Response(JSON.stringify({ ok: false, error: `Upstream MPD ${upstream.status}` }), {
        status: upstream.status,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    let xml = await upstream.text();
    const mpdBase = mpdUrl.substring(0, mpdUrl.lastIndexOf('/') + 1);
    xml = xml.replace(/<BaseURL>[^<]+<\/BaseURL>/g, '');

    xml = xml.replace(
      /\b(initialization|media)="([^"]+)"/g,
      (match, attr, tpl) => {
        const absUrl = /^https?:\/\//i.test(tpl) ? tpl : `${mpdBase}${tpl}`;
        const { qs } = parseCloudfrontSignCookie(signCookie);
        let signedUrl = absUrl;
        if (qs) {
          const sep = absUrl.includes('?') ? '&' : '?';
          signedUrl = `${absUrl}${sep}${qs}`;
        }
        signedUrl = signedUrl
          .replace(/%24Number%24/g, '$Number$')
          .replace(/%24RepresentationID%24/g, '$RepresentationID$')
          .replace(/%24Time%24/g, '$Time$')
          .replace(/%24Bandwidth%24/g, '$Bandwidth$')
          .replace(/&/g, '&amp;');
        return `${attr}="${signedUrl}"`;
      }
    );

    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/dash+xml; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store'
      }
    });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: e.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

async function handleHlsProxy(hlsUrl, signCookie, exp, token) {
  try {
    const { qs } = parseCloudfrontSignCookie(signCookie);
    let signedHlsUrl = hlsUrl;
    if (qs) {
      const sep = hlsUrl.includes('?') ? '&' : '?';
      signedHlsUrl = `${hlsUrl}${sep}${qs}`;
    }

    console.log('[HLS Proxy] Fetching from upstream:', signedHlsUrl);

    const upstream = await fetch(signedHlsUrl, {
      headers: {
        'Referer':    'https://movie-box.co/',
        'User-Agent': SUBTITLE_USER_AGENT,
        'Accept':     '*/*',
        'Origin':     'https://movie-box.co',
      },
    });

    if (!upstream.ok) {
      return new Response(JSON.stringify({ ok: false, error: `Upstream HLS ${upstream.status}` }), {
        status: upstream.status,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    let manifest = await upstream.text();
    const hlsBase = hlsUrl.substring(0, hlsUrl.lastIndexOf('/') + 1);

    const lines = manifest.split('\n');
    const rewrittenLines = lines.map(line => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return line;
      
      const absUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `${hlsBase}${trimmed}`;
      
      const isSubPlaylist = absUrl.toLowerCase().includes('.m3u8');
      if (isSubPlaylist) {
        const subToken = generateStreamSignature('hls', absUrl, signCookie || '', exp);
        return `/api/moviebox?action=hls&url=${encodeURIComponent(absUrl)}` +
               (signCookie ? `&sign=${encodeURIComponent(signCookie)}` : '') +
               `&exp=${exp}&token=${subToken}`;
      }
      
      let signedUrl = absUrl;
      if (qs) {
        const sep = absUrl.includes('?') ? '&' : '?';
        signedUrl = `${absUrl}${sep}${qs}`;
      }
      return signedUrl;
    });

    const finalManifest = rewrittenLines.join('\n');

    return new Response(finalManifest, {
      status: 200,
      headers: {
        'Content-Type': 'application/x-mpegURL; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store'
      }
    });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: e.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

async function handleSegmentProxy(segmentUrl, signCookie) {
  try {
    const { qs } = parseCloudfrontSignCookie(signCookie);
    let signedUrl = segmentUrl;
    if (qs) {
      const sep = segmentUrl.includes('?') ? '&' : '?';
      signedUrl = `${segmentUrl}${sep}${qs}`;
    }

    return new Response(null, {
      status: 302,
      headers: {
        'Location': signedUrl,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store'
      }
    });
  } catch (e) {
    return new Response(null, { status: 500 });
  }
}

async function handleVideoProxy(videoUrl) {
  return new Response(null, {
    status: 302,
    headers: {
      'Location': videoUrl,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store'
    }
  });
}

// ─── Cloudflare onRequest handler ─────────────────────────────────────────────

export async function onRequest(context) {
  const { request, env } = context;
  
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store'
  };

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  // Rate Limiting by IP
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (isRateLimited(ip)) {
    console.warn(`[Security] Rate limit exceeded for IP: ${ip}`);
    return new Response(JSON.stringify({ error: 'Too many requests. Please try again later.' }), {
      status: 429,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }

  // Security Referrer / Origin Check
  const origin = request.headers.get('origin') || '';
  const referer = request.headers.get('referer') || '';

  const isAllowedHost = (urlStr, type) => {
    if (!urlStr) return true;
    try {
      const urlWithProto = urlStr.startsWith('http') ? urlStr : `https://${urlStr}`;
      const parsed = new URL(urlWithProto);
      const hostname = parsed.hostname;
      return (
        hostname === 'localhost' ||
        hostname === '127.0.0.1' ||
        hostname === 'cinephile1.vercel.app' ||
        hostname.endsWith('.vercel.app') ||
        hostname.endsWith('.pages.dev')
      );
    } catch (e) {
      console.warn(`[Security] isAllowedHost error parsing ${type}: ${urlStr}`, e);
      return false;
    }
  };

  if (!isAllowedHost(origin, 'origin') || !isAllowedHost(referer, 'referer')) {
    console.warn(`[Security] Blocked unauthorized request. Origin: ${origin}, Referer: ${referer}`);
    return new Response(JSON.stringify({ error: 'Access Denied: Unauthorized origin or referrer.' }), {
      status: 403,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }

  const url = new URL(request.url);
  const getParam = (name) => url.searchParams.get(name);

  const action = getParam('action');
  const q = getParam('q');
  const id = getParam('id');
  const type = getParam('type');
  const se = getParam('se');
  const ep = getParam('ep');
  const rid = getParam('rid');
  const tabId = getParam('tabId');
  const slug = getParam('slug');
  const subjectIdParam = getParam('subjectId');

  // Set the secret key from Cloudflare env variables
  STREAM_SIGN_SECRET = env.STREAM_SIGN_SECRET || 'cinephile_default_secure_stream_signature_secret_key_12345';

  try {
    let result;
    let responseHeaders = { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' };

    switch (action) {
      case 'home':
        responseHeaders['Cache-Control'] = 'public, max-age=300, s-maxage=600';
        result = await handleHome();
        break;

      case 'tabcontent':
        responseHeaders['Cache-Control'] = 'public, max-age=300, s-maxage=600';
        result = await handleTabContent(tabId ?? '0');
        break;

      case 'detail':
        responseHeaders['Cache-Control'] = 'public, max-age=3600, s-maxage=86400';
        if (!slug && !subjectIdParam) {
          return new Response(JSON.stringify({ error: 'Missing slug or subjectId' }), { status: 400, headers: responseHeaders });
        }
        result = await handleDetail(slug ?? '', subjectIdParam ?? null);
        break;

      case 'suggest':
        responseHeaders['Cache-Control'] = 'public, max-age=600, s-maxage=1800';
        if (!q) {
          return new Response(JSON.stringify({ error: 'Missing q' }), { status: 400, headers: responseHeaders });
        }
        result = await handleSuggest(q);
        break;

      case 'search':
        responseHeaders['Cache-Control'] = 'public, max-age=0, s-maxage=1800';
        if (!q) {
          return new Response(JSON.stringify({ error: 'Missing q' }), { status: 400, headers: responseHeaders });
        }
        result = await handleSearch(q, type ?? 'movie');
        break;

      case 'resources':
        if (!id) {
          return new Response(JSON.stringify({ error: 'Missing id' }), { status: 400, headers: responseHeaders });
        }
        result = await handleResources(id, Number(se ?? 0), Number(ep ?? 0));
        break;

      case 'playinfo':
        if (!id) {
          return new Response(JSON.stringify({ error: 'Missing id' }), { status: 400, headers: responseHeaders });
        }
        result = await handlePlayInfo(id, Number(se ?? 0), Number(ep ?? 0));
        break;

      case 'captions':
        if (!id || !rid) {
          return new Response(JSON.stringify({ error: 'Missing id or rid' }), { status: 400, headers: responseHeaders });
        }
        result = await handleCaptions(id, rid);
        break;

      case 'subtitle': {
        const subUrl = getParam('url');
        const exp = getParam('exp');
        const token = getParam('token');
        if (!subUrl) {
          return new Response(JSON.stringify({ error: 'Missing url' }), { status: 400, headers: responseHeaders });
        }
        if (!verifyStreamSignature('subtitle', decodeURIComponent(subUrl), '', exp, token)) {
          return new Response(JSON.stringify({ error: 'Forbidden: Invalid or expired token.' }), { status: 403, headers: responseHeaders });
        }
        return await handleSubtitleProxy(decodeURIComponent(subUrl));
      }

      case 'mpd': {
        const mpdUrl = getParam('url');
        const sign = getParam('sign');
        const exp = getParam('exp');
        const token = getParam('token');
        if (!mpdUrl) {
          return new Response(JSON.stringify({ error: 'Missing url' }), { status: 400, headers: responseHeaders });
        }
        if (!verifyStreamSignature('mpd', decodeURIComponent(mpdUrl), sign ? decodeURIComponent(sign) : '', exp, token)) {
          return new Response(JSON.stringify({ error: 'Forbidden: Invalid or expired token.' }), { status: 403, headers: responseHeaders });
        }
        return await handleMpdProxy(decodeURIComponent(mpdUrl), sign ? decodeURIComponent(sign) : '', exp, token);
      }

      case 'hls': {
        const hlsUrl = getParam('url');
        const sign = getParam('sign');
        const exp = getParam('exp');
        const token = getParam('token');
        if (!hlsUrl) {
          return new Response(JSON.stringify({ error: 'Missing url' }), { status: 400, headers: responseHeaders });
        }
        if (!verifyStreamSignature('hls', decodeURIComponent(hlsUrl), sign ? decodeURIComponent(sign) : '', exp, token)) {
          return new Response(JSON.stringify({ error: 'Forbidden: Invalid or expired token.' }), { status: 403, headers: responseHeaders });
        }
        return await handleHlsProxy(decodeURIComponent(hlsUrl), sign ? decodeURIComponent(sign) : '', exp, token);
      }

      case 'segment': {
        const segUrl = getParam('url');
        const sign = getParam('sign');
        const exp = getParam('exp');
        const token = getParam('token');
        if (!segUrl) {
          return new Response(JSON.stringify({ error: 'Missing url' }), { status: 400, headers: responseHeaders });
        }
        if (!verifyStreamSignature('segment', decodeURIComponent(segUrl), sign ? decodeURIComponent(sign) : '', exp, token)) {
          return new Response(JSON.stringify({ error: 'Forbidden: Invalid or expired token.' }), { status: 403, headers: responseHeaders });
        }
        return await handleSegmentProxy(decodeURIComponent(segUrl), sign ? decodeURIComponent(sign) : '');
      }

      case 'video': {
        const videoUrl = getParam('url');
        const exp = getParam('exp');
        const token = getParam('token');
        if (!videoUrl) {
          return new Response(JSON.stringify({ error: 'Missing url' }), { status: 400, headers: responseHeaders });
        }
        if (!verifyStreamSignature('video', decodeURIComponent(videoUrl), '', exp, token)) {
          return new Response(JSON.stringify({ error: 'Forbidden: Invalid or expired token.' }), { status: 403, headers: responseHeaders });
        }
        return await handleVideoProxy(decodeURIComponent(videoUrl));
      }

      case 'transcode': {
        const streamUrl = getParam('url');
        const exp = getParam('exp');
        const token = getParam('token');
        if (!streamUrl) {
          return new Response(JSON.stringify({ error: 'Missing url' }), { status: 400, headers: responseHeaders });
        }
        if (!verifyStreamSignature('transcode', decodeURIComponent(streamUrl), '', exp, token)) {
          return new Response(JSON.stringify({ error: 'Forbidden: Invalid or expired token.' }), { status: 403, headers: responseHeaders });
        }
        return await handleVideoProxy(decodeURIComponent(streamUrl)); // fallback to direct play redirect since workers can't run ffmpeg
      }

      default:
        return new Response(JSON.stringify({ error: `Unknown action: ${action}` }), { status: 400, headers: responseHeaders });
    }

    return new Response(JSON.stringify({ ok: true, data: result }), { status: 200, headers: responseHeaders });
  } catch (err) {
    console.error('[moviebox api]', err);
    return new Response(JSON.stringify({ ok: false, error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
}
