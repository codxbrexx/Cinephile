/**
 * /api/moviebox.js  – Vercel serverless edge-compatible proxy for the
 * MovieBox / aoneroom.com streaming API (v3).
 *
 * Routes (via ?action=…):
 *   search       ?action=search&q=<title>&type=<movie|tv>
 *   resources    ?action=resources&id=<subjectId>&se=<season>&ep=<episode>
 *   playinfo     ?action=playinfo&id=<subjectId>&se=<season>&ep=<episode>
 *   captions     ?action=captions&id=<subjectId>&rid=<resourceId>
 */

import crypto from 'crypto';

// ─── Constants (sourced from moviebox_api v3/constants.py + v3/urls.py) ──────

const HOST_POOL = [
  'https://api6.aoneroom.com',
  'https://api5.aoneroom.com',
  'https://api4.aoneroom.com',
  'https://api3.aoneroom.com',
  'https://api.inmoviebox.com',
];

// Base64-encoded HMAC-MD5 secret keys (from library source)
const SECRET_KEY_DEFAULT = '76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O';
const SECRET_KEY_ALT     = 'Xqn2nnO41/L92o1iuXhSLHTbXvY4Z5ZZ62m8mSLA';

const SEARCH_PATH         = '/wefeed-mobile-bff/subject-api/search';
const RESOURCE_PATH       = '/wefeed-mobile-bff/subject-api/resource';
const PLAY_INFO_PATH      = '/wefeed-mobile-bff/subject-api/play-info';
const EXT_CAPTIONS_PATH   = '/wefeed-mobile-bff/subject-api/get-ext-captions';

const RETRY_STATUS_CODES  = new Set([403, 407, 429, 500, 502, 503, 504]);

// ─── Crypto helpers (ported from v3/crypto.py) ───────────────────────────────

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
function randomUUID() { return crypto.randomUUID(); }

function generateClientInfo() {
  const androidVersions = [
    { version: '11', build: 'RP1A.200720.011' },
    { version: '12', build: 'S1B.220414.015' },
    { version: '13', build: 'TQ2A.230405.003' },
  ];
  const devices = [
    { model: '23078RKD5C', brand: 'Redmi' },
    { model: '2201117TY',  brand: 'Redmi' },
    { model: '22101316G',  brand: 'Redmi' },
  ];
  const versionCodes = [50020042, 50020043, 50020044, 50020045];
  const timezones    = ['Asia/Kolkata', 'Asia/Shanghai', 'America/New_York', 'Europe/London'];

  const android     = randomChoice(androidVersions);
  const device      = randomChoice(devices);
  const versionCode = randomChoice(versionCodes);
  const network     = randomChoice(['NETWORK_WIFI', 'NETWORK_MOBILE']);
  const timezone    = randomChoice(timezones);
  const gaid        = randomUUID();
  const deviceId    = randomHex(32);

  const userAgent = `com.community.oneroom/${versionCode} (Linux; U; Android ${android.version}; en_US; ${device.model}; Build/${android.build}; Cronet/135.0.7012.3)`;
  const clientInfo = JSON.stringify({
    package_name: 'com.community.oneroom',
    version_name: '3.0.03.0529.03',
    version_code: versionCode,
    os: 'android',
    os_version: android.version,
    install_ch: 'ps',
    device_id: deviceId,
    install_store: 'ps',
    gaid,
    brand: device.brand,
    model: device.model,
    system_language: 'en',
    net: network,
    region: 'US',
    timezone,
    sp_code: '40401',
    'X-Play-Mode': '0',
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
  // type: 'movie' → subjectType 1, 'tv' → 2
  const subjectType = type === 'tv' ? 2 : 1;
  const data = await apiRequest(SEARCH_PATH, {
    method: 'POST',
    json: { keyword: q, page: 1, perPage: 20, subjectType },
  });

  const items = (data.items ?? []).map(item => ({
    subjectId:   item.subjectId,
    title:       item.title,
    year:        item.releaseDate?.slice(0, 4),
    cover:       item.cover?.url,
    imdb:        item.imdbRatingValue,
    hasResource: item.hasResource,
    // Grab first direct download URL from resourceDetectors if present
    directUrl: item.resourceDetectors?.[0]?.downloadUrl ?? null,
    resourceId: item.resourceDetectors?.[0]?.resourceId ?? null,
  }));

  return items;
}

async function handleResources(subjectId, se = 0, ep = 0) {
  const data = await apiRequest(RESOURCE_PATH, {
    params: { subjectId, se, ep, page: 1, perPage: 100 },
    includePlayMode: false,
  });

  const list = (data.list ?? []).map(r => ({
    resourceId:   r.resourceId,
    resourceLink: r.resourceLink,
    resolution:   r.resolution,
    codecName:    r.codecName,
    size:         r.size,
    se:           r.se,
    ep:           r.ep,
    episode:      r.episode,
    title:        r.title,
    extCaptions:  (r.extCaptions ?? []).map(c => ({
      lan:  c.lan,
      name: c.lanName,
      url:  c.url,
    })),
  }));

  return list;
}

async function handlePlayInfo(subjectId, se = 0, ep = 0) {
  const data = await apiRequest(PLAY_INFO_PATH, {
    params: { subjectId, se, ep },
    includePlayMode: true,
  });

  const streams = (data.streams ?? []).map(s => ({
    id:          s.id,
    format:      s.format,
    url:         s.url,
    resolutions: s.resolutions,
    signCookie:  s.signCookie ?? '',
    codecName:   s.codecName,
    duration:    s.duration,
  }));

  return { streams, title: data.title };
}

async function handleCaptions(subjectId, resourceId) {
  const data = await apiRequest(EXT_CAPTIONS_PATH, {
    params: { subjectId, resourceId },
  });

  const captions = (data.extCaptions ?? []).map(c => ({
    id:   c.id,
    lan:  c.lan,
    name: c.lanName,
    url:  c.url,
  }));

  return captions;
}

/**
 * Proxy a subtitle file (SRT/VTT) from hakunaymatata.com with CORS headers.
 * Called with ?action=subtitle&url=<encoded subtitle url>
 */
async function handleSubtitleProxy(subtitleUrl, res) {
  try {
    const parsed = new URL(subtitleUrl);
    // Allowlist only the known subtitle CDN domains for security
    const allowed = ['cacdn.hakunaymatata.com', 'pacdn.aoneroom.com'];
    if (!allowed.some(d => parsed.hostname.endsWith(d))) {
      res.status(403).json({ ok: false, error: 'Domain not allowed for subtitle proxy.' });
      return;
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
      res.status(upstream.status).json({ ok: false, error: `Upstream ${upstream.status}` });
      return;
    }

    const text = await upstream.text();
    const isVtt = subtitleUrl.includes('.vtt') || text.trim().startsWith('WEBVTT');

    // Convert SRT → WebVTT if needed
    let vtt = text;
    if (!isVtt) {
      vtt = 'WEBVTT\n\n' + text
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    }

    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200);
    res._body = vtt;
    // Use raw response write if available
    if (typeof res.send === 'function') {
      res.send(vtt);
    } else {
      res.end(vtt);
    }
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
}


// ─── Vercel handler ───────────────────────────────────────────────────────────

export default async function handler(req, res) {
  // CORS – allow all origins (this is a streaming helper, not sensitive data)
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const { action, q, id, type, se, ep, rid } = req.query;

  try {
    let result;
    switch (action) {
      case 'search':
        if (!q) return res.status(400).json({ error: 'Missing q' });
        result = await handleSearch(q, type ?? 'movie');
        break;

      case 'resources':
        if (!id) return res.status(400).json({ error: 'Missing id' });
        result = await handleResources(id, Number(se ?? 0), Number(ep ?? 0));
        break;

      case 'playinfo':
        if (!id) return res.status(400).json({ error: 'Missing id' });
        result = await handlePlayInfo(id, Number(se ?? 0), Number(ep ?? 0));
        break;

      case 'captions':
        if (!id || !rid) return res.status(400).json({ error: 'Missing id or rid' });
        result = await handleCaptions(id, rid);
        break;

      case 'subtitle': {
        // Direct subtitle file proxy – returns VTT text with CORS headers
        const { url: subUrl } = req.query;
        if (!subUrl) return res.status(400).json({ error: 'Missing url' });
        await handleSubtitleProxy(decodeURIComponent(subUrl), res);
        return; // handleSubtitleProxy writes its own response
      }

      default:
        return res.status(400).json({ error: `Unknown action: ${action}` });
    }

    return res.status(200).json({ ok: true, data: result });
  } catch (err) {
    console.error('[moviebox api]', err);
    return res.status(500).json({ ok: false, error: err.message });
  }
}
