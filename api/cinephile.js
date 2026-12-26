/**
 * /api/cinephile.js  – Vercel serverless edge-compatible proxy for the
 * Cinephile / aoneroom.com streaming API (v3).
 *
 * Routes (via ?action=…):
 *   home         ?action=home
 *   tabcontent   ?action=tabcontent&tabId=<Movie|TV|0>
 *   detail       ?action=detail&slug=<detailPath>
 *   suggest      ?action=suggest&q=<query>
 *   search       ?action=search&q=<title>&type=<movie|tv>
 *   resources    ?action=resources&id=<subjectId>&se=<season>&ep=<episode>
 *   playinfo     ?action=playinfo&id=<subjectId>&se=<season>&ep=<episode>
 *   captions     ?action=captions&id=<subjectId>&rid=<resourceId>
 */

import crypto from 'node:crypto';
import Redis from 'ioredis';
import fs from 'node:fs';
import path from 'node:path';
import { fetch, ProxyAgent, Agent } from 'undici';

// Disable TLS reject unauthorized globally to allow proxying third-party streams with invalid certs
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

// Custom Agent for direct requests to prevent keep-alive connection reuse hangs
const directAgent = new Agent({
  keepAliveTimeout: 10,
  keepAliveMaxTimeout: 10,
});

// # [COMPLETED] Pillar 2: Redis High-Performance Cache / In-Memory Fallback Adapter
const inMemoryCacheMap = new Map();
let redisClient = null;

if (process.env.REDIS_URL) {
  try {
    redisClient = new Redis(process.env.REDIS_URL, {
      maxRetriesPerRequest: 1,
      connectTimeout: 2500, // 2.5s connection timeout
    });
    redisClient.on('error', (err) => {
      console.warn('[Redis Cache] Error:', err.message);
    });
    console.log('[Redis Cache] Client initialized for REDIS_URL.');
  } catch (err) {
    console.error('[Redis Cache] Initialization failed:', err.message);
  }
}

async function cacheGet(key) {
  if (redisClient && redisClient.status === 'ready') {
    try {
      const val = await redisClient.get(key);
      if (val) {
        return JSON.parse(val);
      }
    } catch (err) {
      console.warn(`[Redis Cache] Get failed for key "${key}":`, err.message);
    }
  }

  // Fallback to in-memory cache
  const cached = inMemoryCacheMap.get(key);
  if (cached) {
    if (Date.now() - cached.time < cached.ttl) {
      return cached.data;
    }
    inMemoryCacheMap.delete(key);
  }
  return null;
}

async function cacheSet(key, value, ttlMs) {
  if (redisClient && redisClient.status === 'ready') {
    try {
      const seconds = Math.ceil(ttlMs / 1000);
      await redisClient.set(key, JSON.stringify(value), 'EX', seconds);
      return;
    } catch (err) {
      console.warn(`[Redis Cache] Set failed for key "${key}":`, err.message);
    }
  }

  // Fallback to in-memory cache
  inMemoryCacheMap.set(key, {
    data: value,
    time: Date.now(),
    ttl: ttlMs
  });
}

const CACHE_TTL_HOME = 60 * 60 * 1000;     // 60 minutes
const CACHE_TTL_TAB = 60 * 60 * 1000;      // 60 minutes
const CACHE_TTL_DETAIL = 48 * 60 * 60 * 1000; // 48 hours
const CACHE_TTL_SEARCH = 60 * 60 * 1000;   // 60 minutes
const CACHE_TTL_PLAYINFO = 2 * 60 * 60 * 1000;  // 2 hours
const CACHE_TTL_RESOURCES = 24 * 60 * 60 * 1000; // 24 hours

// ─── Security Signature & Rate Limiting constants/helpers ─────────────────────
const STREAM_SIGN_SECRET = process.env.STREAM_SIGN_SECRET || 'cinephile_default_secure_stream_signature_secret_key_12345';

const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const MAX_REQUESTS_PER_WINDOW = Number(process.env.RATE_LIMIT_MAX) || 120; // Honor RATE_LIMIT_MAX env var (production sets this to 3000)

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
  // Use only the base URL (strip query params) for consistent HMAC across generation & verification.
  // The CloudFront sign cookie is signed separately and passed as a dedicated query param.
  let baseUrl = url;
  try {
    const u = new URL(url);
    baseUrl = `${u.origin}${u.pathname}`;
  } catch (_) {}
  const inputStr = `${action}:${baseUrl}:${sign}:${exp}`;
  hmac.update(inputStr);
  return hmac.digest('hex');
}

function verifyStreamSignature(action, url, sign, exp, token) {
  if (!exp || !token) {
    return false;
  }
  const now = Date.now();
  if (now > Number(exp)) {
    return false;
  }
  let verifyUrl = url || '';
  if (action === 'segment' && url) {
    verifyUrl = url.substring(0, url.lastIndexOf('/') + 1);
  }
  // Decode sign cookie from base64 if it was encoded that way (new flow)
  let signValue = sign || '';
  if (signValue && !signValue.includes('CloudFront') && !signValue.includes(';')) {
    // Likely base64-encoded; try to decode
    try {
      const decoded = Buffer.from(signValue, 'base64').toString('utf8');
      if (decoded.includes('CloudFront') || decoded.includes(';') || decoded.length > 10) {
        signValue = decoded;
      }
    } catch (_) {}
  }
  const expectedToken = generateStreamSignature(action, verifyUrl, signValue, exp);
  const bufA = Buffer.from(token, 'hex');
  const bufB = Buffer.from(expectedToken, 'hex');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

// ─── Constants (sourced from cinephile_api v3/constants.py + v3/urls.py) ──────

const HOST_POOL = [
  'https://api.in' + 'movie' + 'box.com',
  'https://api3.aoneroom.com',
  'https://api6.aoneroom.com',
  'https://api5.aoneroom.com',
  'https://api4.aoneroom.com',
  'https://api4sg.aoneroom.com',
  'https://api6sg.aoneroom.com',
  'https://api.aoneroom.com',
];


let activeHostIndex = 0;

// Outgoing request proxies (for bypassing Cloud VM IP blocking on TV/Anime content)
const CF_PROXIES = process.env.CF_PROXIES
  ? process.env.CF_PROXIES.split(',').map(p => p.trim()).filter(Boolean)
  : (process.env.CF_PROXY ? [process.env.CF_PROXY.trim()] : []);

const deadProxies = new Map();

function markProxyDead(proxy) {
  if (!proxy) return;
  console.warn(`[Cinephile Backend] Marking proxy dead for 10m: ${proxy}`);
  deadProxies.set(proxy, Date.now() + 10 * 60 * 1000);
}

let currentProxyIndex = CF_PROXIES.length > 0 ? Math.floor(Math.random() * CF_PROXIES.length) : 0;
function getNextProxy() {
  if (CF_PROXIES.length === 0) return null;
  const now = Date.now();
  for (let i = 0; i < CF_PROXIES.length; i++) {
    const proxy = CF_PROXIES[currentProxyIndex];
    currentProxyIndex = (currentProxyIndex + 1) % CF_PROXIES.length;
    const deadUntil = deadProxies.get(proxy);
    if (!deadUntil || now > deadUntil) {
      return proxy;
    }
  }
  return null;
}

const PROXY_URL = process.env.PROXY_URL;
const WEBSHARE_API_KEY = process.env.WEBSHARE_API_KEY;

let proxyDispatchers = [];
let currentDispatcherIndex = 0;

async function fetchLatestWebshareProxies() {
  if (!WEBSHARE_API_KEY) return null;
  try {
    console.log('[Cinephile Backend] Webshare API Key found. Fetching fresh proxies...');
    // 1. Trigger list refresh to rotate IPs if needed
    try {
      await fetch('https://proxy.webshare.io/api/v2/proxy/list/refresh/', {
        method: 'POST',
        headers: {
          'Authorization': `Token ${WEBSHARE_API_KEY}`,
          'Content-Length': '0'
        },
        signal: AbortSignal.timeout(8000)
      });
      console.log('[Cinephile Backend] Webshare proxy list refresh triggered successfully.');
    } catch (refreshErr) {
      console.warn('[Cinephile Backend] Webshare proxy list refresh failed/skipped:', refreshErr.message);
    }

    // 2. Fetch the fresh list
    const res = await fetch('https://proxy.webshare.io/api/v2/proxy/list/?mode=direct&page=1&page_size=20', {
      headers: {
        'Authorization': `Token ${WEBSHARE_API_KEY}`
      },
      signal: AbortSignal.timeout(8000)
    });
    if (res.ok) {
      const data = await res.json();
      if (data.results && data.results.length > 0) {
        const fetchedUrls = data.results.map(p => {
          return `http://${p.username}:${p.password}@${p.proxy_address}:${p.port}`;
        });
        console.log(`[Cinephile Backend] Successfully fetched ${fetchedUrls.length} fresh proxies from Webshare API.`);
        return fetchedUrls;
      }
    } else {
      console.warn(`[Cinephile Backend] Webshare API returned status ${res.status}`);
    }
  } catch (err) {
    console.error('[Cinephile Backend] Failed to fetch proxies from Webshare API:', err.message);
  }
  return null;
}

async function validateProxies() {
  const { SocksClient } = await import('socks');
  
  const createSocksDispatcher = (proxyUrl) => {
    const parsed = new URL(proxyUrl);
    const type = parsed.protocol.startsWith('socks5') ? 5 : 4;
    return new Agent({
      connect: (opts, callback) => {
        SocksClient.createConnection({
          proxy: {
            host: parsed.hostname,
            port: parseInt(parsed.port, 10),
            type: type,
            userId: parsed.username ? decodeURIComponent(parsed.username) : undefined,
            password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
          },
          command: 'connect',
          destination: {
            host: opts.hostname,
            port: parseInt(opts.port, 10)
          }
        }).then(({ socket }) => {
          callback(null, socket);
        }).catch(err => {
          callback(err);
        });
      }
    });
  };

  const loadProxiesFromDataFile = () => {
    const dataPath = path.join(process.cwd(), 'data.txt');
    if (fs.existsSync(dataPath)) {
      try {
        const content = fs.readFileSync(dataPath, 'utf8');
        const list = content.split(/\r?\n/)
          .map(line => line.trim())
          .filter(line => line && !line.startsWith('#'));
        if (list.length > 0) {
          console.log(`[Cinephile Backend] Loaded ${list.length} static proxies from data.txt`);
        }
        return list;
      } catch (e) {
        console.warn('[Cinephile Backend] Failed to read data.txt:', e.message);
      }
    }
    return [];
  };

  // Try fetching dynamically first, fallback to static PROXY_URL and data.txt
  let urls = [];
  const fetchedUrls = await fetchLatestWebshareProxies();
  if (fetchedUrls && fetchedUrls.length > 0) {
    urls = fetchedUrls;
  } else {
    if (PROXY_URL) {
      urls.push(...PROXY_URL.split(',').map(u => u.trim()).filter(Boolean));
    }
    const dataFileUrls = loadProxiesFromDataFile();
    if (dataFileUrls && dataFileUrls.length > 0) {
      urls.push(...dataFileUrls);
    }
  }

  if (urls.length === 0) {
    console.warn('[Cinephile Backend] No proxies configured or fetched. Proxying will be disabled.');
    return;
  }
  
  console.log(`[Cinephile Backend] Starting validation of ${urls.length} residential proxies against Aonerooom API...`);
  
  const validDispatchers = [];
  
  for (const url of urls) {
    try {
      let dispatcher;
      if (url.startsWith('socks')) {
        dispatcher = createSocksDispatcher(url);
      } else {
        dispatcher = new ProxyAgent(url);
      }
      const testPath = '/wefeed-mobile-bff/tab-operating?page=1&tabId=0';
      const base = 'https://api3.aoneroom.com';
      const originalUrl = `${base}${testPath}`;
      
      const headers = buildSignedHeaders('GET', originalUrl, 'application/json', 'application/json', null, false, '', true);
      
      const res = await fetch(originalUrl, {
        method: 'GET',
        headers,
        dispatcher,
        signal: AbortSignal.timeout(12000), // 12s timeout per proxy test to allow SOCKS handshakes
      });
      
      if (!res.ok) {
        throw new Error(`HTTP status ${res.status}`);
      }
      
      const text = await res.text();
      const data = JSON.parse(text);
      
      if (data.code === 440 || data.code === 406 || data.code === 403) {
        throw new Error(`Blocked by Aoneroom (Code ${data.code}: ${data.message})`);
      }
      
      console.log(`[Cinephile Backend] Proxy ${url} is working and unblocked.`);
      validDispatchers.push(dispatcher);
    } catch (err) {
      console.warn(`[Cinephile Backend] Skipping proxy ${url} because it is blocked/invalid: ${err.message}`);
    }
  }
  
  proxyDispatchers = validDispatchers;
  console.log(`[Cinephile Backend] Proxy validation complete. Active proxies in rotation: ${proxyDispatchers.length} of ${urls.length}.`);
}

if (PROXY_URL || WEBSHARE_API_KEY) {
  // Let the module evaluation finish completely so buildSignedHeaders is defined
  setTimeout(validateProxies, 1000);
  // Auto-refresh and re-validate proxy list every 30 minutes in the background
  setInterval(validateProxies, 30 * 60 * 1000);
}

// # [COMPLETED] Pillar 1: Sticky Session Proxy Dispatcher Map (Binds guest handshakes & fetches to the same residential IP)
const tokenProxyMap = new Map();

function getProxyDispatcher(token) {
  if (proxyDispatchers.length === 0) return undefined;
  
  if (!token) {
    const dispatcher = proxyDispatchers[currentDispatcherIndex];
    currentDispatcherIndex = (currentDispatcherIndex + 1) % proxyDispatchers.length;
    return dispatcher;
  }

  if (tokenProxyMap.has(token)) {
    return tokenProxyMap.get(token);
  }

  const dispatcher = proxyDispatchers[currentDispatcherIndex];
  currentDispatcherIndex = (currentDispatcherIndex + 1) % proxyDispatchers.length;
  tokenProxyMap.set(token, dispatcher);

  // Auto clean sticky proxy associations after 15 minutes
  setTimeout(() => tokenProxyMap.delete(token), 15 * 60 * 1000);

  return dispatcher;
}

Object.defineProperty(globalThis, 'proxyDispatcher', {
  get() {
    return getProxyDispatcher(null);
  },
  configurable: true
});

if (CF_PROXIES.length > 0) {
  console.log(`[Cinephile Backend] Configured ${CF_PROXIES.length} Cloudflare/Vercel Worker API proxies:`, CF_PROXIES);
}


// Base64-encoded HMAC-MD5 secret keys (from library source)
const SECRET_KEY_DEFAULT = process.env.SECRET_KEY_DEFAULT || '76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O';
const SECRET_KEY_ALT = process.env.SECRET_KEY_ALT || 'Xqn2nnO41/L92o1iuXhSLHTbXvY4Z5ZZ62m8mSLA';

const SEARCH_PATH = '/wefeed-mobile-bff/subject-api/search';
const RESOURCE_PATH = '/wefeed-mobile-bff/subject-api/resource';
const PLAY_INFO_PATH = '/wefeed-mobile-bff/subject-api/play-info';
const EXT_CAPTIONS_PATH = '/wefeed-mobile-bff/subject-api/get-ext-captions';
const TAB_OPERATING_PATH = '/wefeed-mobile-bff/tab-operating';
const SUBJECT_GET_PATH = '/wefeed-mobile-bff/subject-api/get';

const H5_BASE = 'https://h5-api.aoneroom.com';
const H5_HOME_PATH = '/wefeed-h5api-bff/home';
const H5_SUGGEST_PATH = '/wefeed-h5api-bff/subject/search-suggest';
const H5_DETAIL_PATH = '/wefeed-h5api-bff/page-api/subject/detail';

const RETRY_STATUS_CODES = new Set([403, 407, 429, 500, 502, 503, 504]);

// ─── Crypto helpers (ported from v3/crypto.py) ───────────────────────────────

function md5Hex(data) {
  return crypto.createHash('md5').update(data).digest('hex');
}

// Custom polyfill for atob / btoa using Buffer
function b64Decode(value) {
  const padding = (4 - (value.length % 4)) % 4;
  return Buffer.from(value + '='.repeat(padding), 'base64');
}

function b64Encode(data) {
  return Buffer.from(data).toString('base64');
}

function generateXClientToken(tsMs) {
  const ts = String(tsMs ?? Date.now());
  const reversed = ts.split('').reverse().join('');
  const hash = md5Hex(reversed);
  return `${ts},${hash}`;
}

function sortedQueryString(url) {
  const u = new URL(url, 'https://placeholder.invalid');
  const qs = u.searchParams;
  const keys = [...new Set(qs.keys())].sort();
  return keys.flatMap(k => qs.getAll(k).map(v => `${k}=${v}`)).join('&');
}

function buildCanonicalString(method, accept, contentType, url, body, tsMs) {
  const u = new URL(url, 'https://placeholder.invalid');
  const path = u.pathname || '';
  const query = sortedQueryString(url);
  const canonical = query ? `${path}?${query}` : path;

  let bodyHash = '';
  let bodyLength = '';
  if (body != null) {
    const bytes = Buffer.from(body, 'utf8');
    const trunc = bytes.subarray(0, 102_400);
    bodyHash = md5Hex(trunc);
    bodyLength = String(bytes.length);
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
  const ts = tsMs ?? Date.now();
  const canonical = buildCanonicalString(method, accept, contentType, url, body, ts);
  const secretB64 = useAlt ? SECRET_KEY_ALT : SECRET_KEY_DEFAULT;
  const secret = b64Decode(secretB64);
  const mac = crypto.createHmac('md5', secret).update(canonical, 'utf8').digest();
  const sigB64 = b64Encode(mac);
  return `${ts}|2|${sigB64}`;
}

// # [COMPLETED] Pillar 4: Token Pool & Hardware Spoofing (Dynamic Client profiles, rotating models & GAID)
function randomChoice(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function randomHex(len) { return [...Array(len)].map(() => Math.floor(Math.random() * 16).toString(16)).join(''); }

// # Android hardware profiles to rotate (spoofs WAF device fingerprints)
const DEVICE_PROFILES = [
  { brand: 'google', model: 'Pixel 7 Pro', build: 'TQ2A.230405.003', release: '13' },
  { brand: 'google', model: 'Pixel 8 Pro', build: 'UD1A.230805.024', release: '14' },
  { brand: 'samsung', model: 'Galaxy S23 Ultra', build: 'TP1A.220624.014', release: '13' },
  { brand: 'samsung', model: 'Galaxy S24 Ultra', build: 'UP1A.231005.007', release: '14' },
  { brand: 'oneplus', model: 'OnePlus 11', build: 'SKQ1.221110.001', release: '13' },
  { brand: 'oneplus', model: 'OnePlus 12', build: 'UKQ1.230924.001', release: '14' },
  { brand: 'xiaomi', model: 'Xiaomi 13 Pro', build: 'UKQ1.221022.001', release: '13' },
  { brand: 'xiaomi', model: 'Xiaomi 14 Ultra', build: 'UQ1A.240105.004', release: '14' }
];

// Map tokens to their stable generated device profile
const tokenProfileMap = new Map();

function generateRandomProfile() {
  const deviceId = `${randomHex(8)}-${randomHex(4)}-${randomHex(4)}-${randomHex(4)}-${randomHex(12)}`.toUpperCase();
  const gaid = `${randomHex(8)}-${randomHex(4)}-${randomHex(4)}-${randomHex(4)}-${randomHex(12)}`.toUpperCase();
  const userAgent = 'MovieBoxPro/5.2.4 (iPhone; iOS 17.4.1; Scale/3.00)';
  
  return {
    userAgent,
    deviceId,
    gaid,
    brand: 'Apple',
    model: 'iPhone 15 Pro',
    osVersion: '17.4.1'
  };
}

// Fallback profiles if token does not have a bound profile
const defaultWebProfile = {
  userAgent: 'MovieBoxPro/5.2.4 (iPhone; iOS 17.4.1; Scale/3.00)',
  deviceId: '4F4F3D6C-7B13-4B9D-9F66-23D66F9AA11B',
  gaid: '',
  brand: 'browser',
  model: 'chrome',
  osVersion: '1.0'
};

const defaultMobileProfile = {
  userAgent: 'MovieBoxPro/5.2.4 (iPhone; iOS 17.4.1; Scale/3.00)',
  deviceId: '4F4F3D6C-7B13-4B9D-9F66-23D66F9AA11B',
  gaid: '3D9A11F6-4B8C-4D2A-99FF-22E55A9AA11A',
  brand: 'Apple',
  model: 'iPhone 15 Pro',
  osVersion: '17.4.1'
};

function generateClientInfo(profile) {
  const p = profile || defaultWebProfile;
  const timezone = 'Asia/Kolkata';

  const clientInfo = JSON.stringify({
    package_name: 'web',
    version_name: '1.0.0',
    version_code: 1,
    os: 'web',
    os_version: p.osVersion,
    install_ch: 'web',
    device_id: p.deviceId,
    install_store: 'web',
    gaid: p.gaid || '',
    brand: p.brand || 'browser',
    model: p.model || 'chrome',
    system_language: 'en',
    net: 'NETWORK_WIFI',
    region: 'IN', // Stabilize to Indian region to avoid geoblocks on Indian content
    timezone,
    sp_code: '40401',
  });

  return { userAgent: p.userAgent, clientInfo };
}

function generateMobileClientInfo(profile) {
  const p = profile || defaultMobileProfile;
  const timezone = 'Asia/Kolkata';

  const userAgent = p.userAgent;

  const clientInfo = JSON.stringify({
    package_name: 'com.community.oneroom',
    version_name: '5.2.4',
    version_code: 50020045,
    os: 'ios',
    os_version: p.osVersion,
    install_ch: 'appstore',
    device_id: p.deviceId,
    install_store: 'appstore',
    gaid: p.gaid,
    brand: p.brand,
    model: p.model,
    system_language: 'en',
    net: 'NETWORK_WIFI',
    region: 'IN', // Stabilize to Indian region
    timezone,
    sp_code: '40401',
  });
  
  return { userAgent, clientInfo };
}

const SUBTITLE_USER_AGENT = 'MovieBoxPro/5.2.4 (iPhone; iOS 17.4.1; Scale/3.00)';

// ─── Signed header builder ────────────────────────────────────────────────────

function buildSignedHeaders(method, url, accept = 'application/json', contentType = 'application/json', body = null, includePlayMode = false, authToken = null, isMobile = false) {
  const ts = Date.now();
  // Lookup the stable dynamic device profile bound to this token (Pillar 4)
  const profile = authToken ? tokenProfileMap.get(authToken) : null;
  const { userAgent, clientInfo } = isMobile ? generateMobileClientInfo(profile) : generateClientInfo(profile);
  const headers = {
    'User-Agent': userAgent,
    'Accept': accept,
    'Content-Type': contentType,
    'Connection': 'keep-alive',
    'X-Client-Token': generateXClientToken(ts),
    'x-tr-signature': generateXTrSignature(method, accept, contentType, url, body, false, ts),
    'X-Client-Info': clientInfo,
    'X-Client-Status': '0',
  };
  if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
  if (includePlayMode) headers['X-Play-Mode'] = '2';
  return headers;
}

const getVercelProxyUrl = () => {
  const base = process.env.VERCEL_SEARCH_PROXY || 'https://cinephilee.pages.dev/api/cinephile';
  if (base.includes('/api/cinephile')) return base;
  return `${base.replace(/\/$/, '')}/api/cinephile`;
};

// ─── Host-pool HTTP helper ────────────────────────────────────────────────────

export async function apiRequest(path, { method = 'GET', params = {}, json = null, includePlayMode = false, timeout = 8000 } = {}) {
  const makeRequest = async (token) => {
    const qs = new URLSearchParams(params).toString();
    const pathAndQuery = qs ? `${path}?${qs}` : path;
    const body = json != null ? JSON.stringify(json) : null;
    const contentType = json != null ? 'application/json; charset=utf-8' : 'application/json';

    const orderedHosts = [
      HOST_POOL[activeHostIndex],
      ...HOST_POOL.filter((_, i) => i !== activeHostIndex)
    ];

    let lastErr = null;
    for (const base of orderedHosts) {
      const hostIdx = HOST_POOL.indexOf(base);
      const originalUrl = `${base}${pathAndQuery}`;
      const tryFetch = async (useProxy = false, forceNoProxy = false) => {
        const activeProxy = useProxy ? getNextProxy() : null;
        const requestUrl = activeProxy ? `${activeProxy.replace(/\/$/, '')}${pathAndQuery}` : originalUrl;
        const headers = buildSignedHeaders(method, originalUrl, 'application/json', contentType, body, includePlayMode, token, true);
        if (activeProxy) {
          headers['X-Target-Host'] = base;
        }

        const controller = new AbortController();
        const localDev = !process.env.VERCEL && !process.env.AWS_LAMBDA_FUNCTION_NAME;
        const noProxyTimeout = localDev ? 3500 : 1500;
        const timeoutId = setTimeout(() => controller.abort(), forceNoProxy ? noProxyTimeout : timeout);

        try {
          const fetchOpts = {
            method,
            headers,
            body: body ?? undefined,
            signal: controller.signal,
          };
          if (!activeProxy && !forceNoProxy) {
            const dispatcher = getProxyDispatcher(token);
            if (dispatcher) {
              fetchOpts.dispatcher = dispatcher;
            } else {
              fetchOpts.dispatcher = directAgent;
            }
          } else if (forceNoProxy) {
            fetchOpts.dispatcher = directAgent;
          }

          const res = await fetch(requestUrl, fetchOpts);
          clearTimeout(timeoutId);

          if (!RETRY_STATUS_CODES.has(res.status)) {
            const text = await res.text();
            let data;
            try {
              data = JSON.parse(text);
            } catch (jsonErr) {
              throw new Error(`HTTP ${res.status} JSON parse failed: ${jsonErr.message}. Content: ${text.slice(0, 500)}`);
            }
            if (data.code === 440 || data.code === 406 || data.code === 403) {
              if (data.code === 406 && (data.message === 'find no content' || (data.message || '').toLowerCase().includes('no content'))) {
                return { searchResults: [] };
              }
              throw new Error(`API block code ${data.code}: ${data.message}`);
            }
            if (data.code === 441) {
              throw new Error('MOBILE_TOKEN_EXPIRED');
            }
            if (data.code !== 0 && data.code !== undefined) {
              throw new Error(`API error code ${data.code}: ${data.message}`);
            }
            const resultData = data.data ?? data;
            if (originalUrl.includes('/search') && forceNoProxy) {
              const rawItems = resultData?.items || resultData?.searchResults || [];
              if (Array.isArray(rawItems) && rawItems.length === 0) {
                throw new Error('WAF_DATACENTER_IP_BLOCKED_EMPTY_SEARCH');
              }
            }
            if (hostIdx !== -1) {
              activeHostIndex = hostIdx;
            }
            return resultData;
          }
          const errText = await res.text().catch(() => '');
          throw new Error(`HTTP ${res.status} from ${base}. Content: ${errText.slice(0, 200)}`);
        } catch (e) {
          clearTimeout(timeoutId);
          throw e;
        }
      };

      // 1. Try true direct fetch first (completely bypassing SOCKS proxies for maximum speed)
      try {
        return await tryFetch(false, true);
      } catch (directErr) {
        if (directErr.message === 'MOBILE_TOKEN_EXPIRED') {
          throw directErr;
        }
        console.warn(`[apiRequest] Direct request to ${base} failed: ${directErr.message}. Falling back...`);
      }

        // 2. Strategy 1: Cloudflare Edge Proxy Fallback (Bypassing VM Datacenter WAF blocks)
        const proxyUrl = getVercelProxyUrl();
        if (proxyUrl) {
          try {
            const requestHeaders = buildSignedHeaders(method, originalUrl, 'application/json', contentType, body, includePlayMode, token, true);
            const res = await fetch(`${proxyUrl}?action=proxy_client`, {
              method: 'POST',
              headers: { 
                'Content-Type': 'application/json',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
              },
              body: JSON.stringify({
                url: originalUrl,
                headers: requestHeaders,
                body: body ?? undefined
              }),
              signal: AbortSignal.timeout(timeout)
            });
            if (res.ok) {
              const text = await res.text();
              let data;
              try {
                data = JSON.parse(text);
              } catch (jsonErr) {
                throw new Error(`Edge Proxy HTTP ${res.status} JSON parse failed: ${jsonErr.message}`);
              }
              if (data.code === 440 || data.code === 406 || data.code === 403) {
                if (data.code === 406 && (data.message === 'find no content' || (data.message || '').toLowerCase().includes('no content'))) {
                  return { searchResults: [] };
                }
                throw new Error(`API block code ${data.code}: ${data.message}`);
              }
              if (data.code === 441) {
                throw new Error('MOBILE_TOKEN_EXPIRED');
              }
              if (data.code !== 0 && data.code !== undefined) {
                throw new Error(`API error code ${data.code}: ${data.message}`);
              }
              if (hostIdx !== -1) {
                activeHostIndex = hostIdx;
              }
              return data.data ?? data;
            }
            throw new Error(`Edge Proxy returned HTTP ${res.status}`);
          } catch (proxyErr) {
            if (proxyErr.message === 'MOBILE_TOKEN_EXPIRED') {
              throw proxyErr;
            }
            lastErr = proxyErr;
            console.warn(`[apiRequest] Edge proxy request to ${base} failed: ${proxyErr.message}. Trying SOCKS proxy fallback...`);
          }
        }

        // 3. Strategy 2: Rotating residential proxy dispatcher (SOCKS/HTTP)
        try {
          if (proxyDispatchers.length > 0) {
            return await tryFetch(false, false);
          } else {
            throw new Error('No active proxy dispatchers configured.');
          }
        } catch (socksErr) {
          if (socksErr.message === 'MOBILE_TOKEN_EXPIRED') {
            throw socksErr;
          }
          lastErr = socksErr;
          console.warn(`[apiRequest] SOCKS proxy request to ${base} failed: ${socksErr.message}. Trying CF Worker fallback...`);
        }

        // 4. Strategy 3: Fallback to Cloudflare Worker proxies (slowest backup)
        if (CF_PROXIES.length > 0) {
          try {
            return await tryFetch(true);
          } catch (proxyErr) {
            if (proxyErr.message === 'MOBILE_TOKEN_EXPIRED') {
              throw proxyErr;
            }
            lastErr = proxyErr;
            console.warn(`[apiRequest] CF Proxy request to ${base} failed: ${proxyErr.message}`);
          }
        } else {
          lastErr = lastErr ?? new Error('All proxy strategies failed.');
        }
    }
    throw lastErr ?? new Error('All hosts exhausted');
  };

  const token = await getOrFetchMobileToken();
  try {
    return await makeRequest(token);
  } catch (err) {
    if (err.message === 'MOBILE_TOKEN_EXPIRED' || err.message.startsWith('API block code')) {
      console.warn(`[apiRequest] Mobile token expired or blocked (${err.message}), refetching...`);
      reportMobileTokenFailure(token);
      const newToken = await getOrFetchMobileToken();
      try {
        return await makeRequest(newToken);
      } catch (retryErr) {
        if (retryErr.message === 'MOBILE_TOKEN_EXPIRED' || retryErr.message.startsWith('API block code')) {
          reportMobileTokenFailure(newToken);
        }
        throw retryErr;
      }
    }
    throw err;
  }
}

// ─── Action handlers ──────────────────────────────────────────────────────────

// Helper for proxy-aware H5 requests
// Helper for proxy-aware H5 requests
async function h5Fetch(path, options = {}) {
  const originalUrl = `${H5_BASE}${path}`;
  const forceProxy = options.forceProxy ?? false;

  const authHeader = options.headers?.['Authorization'] || options.headers?.['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null;

  // Try direct request first unless forceProxy is true
  if (!forceProxy) {
    try {
      const fetchOpts = { ...options };
      // On Vercel production, direct cloud IP is blocked by Aoneroom (406), so we MUST route through residential SOCKS proxies.
      // Locally, we bypass proxyDispatcher for sub-second speed since our residential IP is not blocked.
      if (proxyDispatcher) {
        fetchOpts.dispatcher = proxyDispatcher;
      } else {
        fetchOpts.dispatcher = directAgent;
      }
      
      // Use a 2.0s timeout for direct attempt
      fetchOpts.signal = AbortSignal.timeout(2000);
      
      const res = await fetch(originalUrl, fetchOpts);
      if (res.status === 404) {
        return res; // Target host confirmed it's 404, no need to fallback or proxy
      }
      // HTTP 406 is returned by Aoneroom H5 API when it blocks search requests on VM IPs
      if (res.ok && res.status !== 406) {
        return res;
      }
      if (res.status === 429 && token) {
        reportTokenFailure(token);
      }
      console.warn(`[h5Fetch] Direct request to ${originalUrl} returned status ${res.status}. Falling back to proxy...`);
    } catch (err) {
      console.warn(`[h5Fetch] Direct request to ${originalUrl} failed: ${err.message}. Falling back to proxy...`);
    }
  }

  // Fallback to proxy rotation with retries (tries up to maxRetries proxies)
  const maxRetries = options.maxRetries ?? 2;
  if (CF_PROXIES.length > 0) {
    const maxTries = Math.min(maxRetries, CF_PROXIES.length);
    for (let attempt = 0; attempt < maxTries; attempt++) {
      const activeProxy = getNextProxy();
      if (!activeProxy) break;

      const requestUrl = `${activeProxy.replace(/\/$/, '')}${path}`;
      const headers = { ...(options.headers || {}) };
      headers['X-Target-Host'] = H5_BASE;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 1500); // 1.5s timeout for proxy request

      let res;
      try {
        res = await fetch(requestUrl, {
          ...options,
          headers,
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
      } catch (err) {
        clearTimeout(timeoutId);
        markProxyDead(activeProxy);
        console.warn(`[h5Fetch] Proxy ${activeProxy} failed: ${err.message}. Retrying...`);
        continue;
      }

      if (res && res.status === 404) {
        return res; // Stop retrying, target host confirmed it's a 404
      }
      if (res && res.ok && res.status !== 406 && res.status !== 429) {
        return res;
      }
      markProxyDead(activeProxy);
      if (res && res.status === 429 && token) {
        reportTokenFailure(token);
      }
      console.warn(`[h5Fetch] Proxy ${activeProxy} returned status ${res ? res.status : 'unknown'}. Retrying...`);
    }
  }

  // Final fallback to direct if all proxies fail
  const finalOpts = { ...options };
  delete finalOpts.forceProxy;
  return fetch(originalUrl, finalOpts);
}

const TOKEN_POOL_SIZE = 5;
const tokenPool = []; // Array of { token, createdAt }
let tokenFetchPromise = null;

const MOBILE_TOKEN_POOL_SIZE = 5;
const mobileTokenPool = []; // Array of { token, createdAt }
let mobileTokenFetchPromise = null;

export async function getOrFetchMobileToken() {
  const now = Date.now();

  // Clean up expired tokens (older than 20 minutes) (Pillar 4)
  for (let i = mobileTokenPool.length - 1; i >= 0; i--) {
    if (now - mobileTokenPool[i].createdAt > 20 * 60 * 1000) {
      tokenProfileMap.delete(mobileTokenPool[i].token);
      mobileTokenPool.splice(i, 1);
    }
  }

  // If we have tokens, return a random one for load balancing (Pillar 4)
  if (mobileTokenPool.length >= MOBILE_TOKEN_POOL_SIZE) {
    const luckyObj = mobileTokenPool[Math.floor(Math.random() * mobileTokenPool.length)];
    return luckyObj.token;
  }

  // If a fetch is already in progress, handle appropriately
  if (mobileTokenFetchPromise) {
    if (mobileTokenPool.length > 0) {
      return mobileTokenPool[0].token;
    }
    return mobileTokenFetchPromise;
  }

  mobileTokenFetchPromise = (async () => {
    try {
      const pathAndQuery = '/wefeed-mobile-bff/tab-operating?page=1&tabId=0&version=';
      const orderedHosts = [
        HOST_POOL[activeHostIndex],
        ...HOST_POOL.filter((_, i) => i !== activeHostIndex)
      ];

      let lastErr = null;
      for (const base of orderedHosts) {
        const hostIdx = HOST_POOL.indexOf(base);
        const originalUrl = `${base}${pathAndQuery}`;
        
        // Dynamic profile created for this guest token fetch handshake
        const tempProfile = generateRandomProfile();

        let usedDispatcher = null;
        const tryFetch = async (useProxy = false) => {
          const activeProxy = useProxy ? getNextProxy() : null;
          const requestUrl = activeProxy ? `${activeProxy.replace(/\/$/, '')}${pathAndQuery}` : originalUrl;
          const ts = Date.now();
          const { userAgent, clientInfo } = generateMobileClientInfo(tempProfile);
          
          const headers = {
            'User-Agent': userAgent,
            'Accept': 'application/json',
            'Content-Type': 'application/json',
            'Connection': 'keep-alive',
            'X-Client-Token': generateXClientToken(ts),
            'x-tr-signature': generateXTrSignature('GET', 'application/json', 'application/json', originalUrl, null, false, ts),
            'X-Client-Info': clientInfo,
            'X-Client-Status': '0',
            'X-Play-Mode': '2'
          };
          
          if (activeProxy) {
            headers['X-Target-Host'] = base;
          }

          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 8000);

          try {
            const fetchOpts = {
               method: 'GET',
               headers,
               signal: controller.signal,
            };
            if (!activeProxy) {
              usedDispatcher = getProxyDispatcher(null);
              if (usedDispatcher) {
                fetchOpts.dispatcher = usedDispatcher;
              }
            }

            const res = await fetch(requestUrl, fetchOpts);
            clearTimeout(timeoutId);

            if (!RETRY_STATUS_CODES.has(res.status)) {
              const userHeader = res.headers.get('x-user');
              if (!userHeader) {
                throw new Error('x-user header missing');
              }
              const userData = JSON.parse(userHeader);
              if (!userData || !userData.token) {
                throw new Error('Token missing in x-user header');
              }
              if (hostIdx !== -1) {
                activeHostIndex = hostIdx;
              }
              // Bind token to this specific profile (Pillar 4)
              tokenProfileMap.set(userData.token, tempProfile);
              // Bind token to this specific proxy dispatcher for sticky session (Pillar 1)
              if (usedDispatcher) {
                tokenProxyMap.set(userData.token, usedDispatcher);
              }
              return userData.token;
            }
            throw new Error(`HTTP ${res.status}`);
          } catch (e) {
            clearTimeout(timeoutId);
            throw e;
          }
        };

        try {
          return await tryFetch(false);
        } catch (directErr) {
          console.warn(`[getOrFetchMobileToken] Direct request to ${base} failed: ${directErr.message}. Trying via Vercel proxy...`);

           // Strategy 1: Vercel Proxy Fallback
          if (!process.env.VERCEL && process.env.VERCEL_SEARCH_PROXY) {
            try {
              const requestHeaders = buildSignedHeaders('GET', originalUrl, 'application/json', 'application/json', null, true, null, true);
              const res = await fetch(`${getVercelProxyUrl()}?action=proxy_client`, {
                method: 'POST',
                headers: { 
                  'Content-Type': 'application/json',
                  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
                },
                body: JSON.stringify({
                  url: originalUrl,
                  headers: requestHeaders
                }),
                signal: AbortSignal.timeout(8000)
              });
              if (res.ok) {
                const userHeader = res.headers.get('x-user');
                if (userHeader) {
                  const userData = JSON.parse(userHeader);
                  if (userData && userData.token) {
                    if (hostIdx !== -1) {
                      activeHostIndex = hostIdx;
                    }
                    // Bind token to this specific profile
                    tokenProfileMap.set(userData.token, tempProfile);
                    return userData.token;
                  }
                }
              }
              throw new Error(`Vercel Proxy returned HTTP ${res.status}`);
            } catch (vercelErr) {
              lastErr = vercelErr;
              console.warn(`[getOrFetchMobileToken] Vercel proxy token fetch failed: ${vercelErr.message}`);
            }
          }

          // Strategy 2: CF Proxy Fallback
          if (CF_PROXIES.length > 0) {
            try {
              return await tryFetch(true);
            } catch (proxyErr) {
              lastErr = proxyErr;
            }
          } else {
            lastErr = lastErr ?? directErr;
          }
        }
      }
      throw lastErr ?? new Error('All hosts exhausted');
    } catch (err) {
      console.error('[Cinephile API] Error fetching mobile guest token:', err.message);
      throw err;
    } finally {
      mobileTokenFetchPromise = null;
    }
  })();

  if (mobileTokenPool.length > 0) {
    mobileTokenFetchPromise.catch(() => {});
    return mobileTokenPool[0].token;
  }

  const token = await mobileTokenFetchPromise;
  if (token && !mobileTokenPool.some(t => t.token === token)) {
    // If not already in pool (e.g. from Vercel/CF proxy paths), bind a random profile in that case
    if (!tokenProfileMap.has(token)) {
      tokenProfileMap.set(token, generateRandomProfile());
    }
    mobileTokenPool.push({ token, createdAt: Date.now() });
    console.log(`[Cinephile API] Successfully fetched and added mobile guest token to pool. Size: ${mobileTokenPool.length}`);
  }
  return token;
}

function reportMobileTokenFailure(token) {
  const idx = mobileTokenPool.findIndex(t => t.token === token);
  if (idx !== -1) {
    console.warn(`[Cinephile API] Removing failed mobile token from pool: ${token.slice(0, 15)}...`);
    tokenProfileMap.delete(token);
    mobileTokenPool.splice(idx, 1);
  }
}

async function getOrFetchH5Token() {
  const now = Date.now();

  // Clean up expired tokens (older than 20 minutes)
  for (let i = tokenPool.length - 1; i >= 0; i--) {
    if (now - tokenPool[i].createdAt > 20 * 60 * 1000) {
      tokenPool.splice(i, 1);
    }
  }

  // If we have a full pool, return a random one
  if (tokenPool.length >= TOKEN_POOL_SIZE) {
    const luckyObj = tokenPool[Math.floor(Math.random() * tokenPool.length)];
    return luckyObj.token;
  }

  // If a fetch is already in progress, handle appropriately
  if (tokenFetchPromise) {
    if (tokenPool.length > 0) {
      return tokenPool[0].token;
    }
    return tokenFetchPromise;
  }

  tokenFetchPromise = (async () => {
    try {
      const res = await h5Fetch(H5_SUGGEST_PATH, {
        method: 'POST',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({ keyword: 'a', perPage: 1 }),
        signal: AbortSignal.timeout(5000),
      });

      if (!res.ok) {
        throw new Error(`Failed to fetch H5 token: HTTP ${res.status}`);
      }

      let token = null;
      const userHeader = res.headers.get('x-user');
      if (userHeader) {
        const userData = JSON.parse(userHeader);
        if (userData && userData.token) {
          token = userData.token;
        }
      }

      if (!token) {
        const cookieHeader = res.headers.get('set-cookie');
        if (cookieHeader) {
          const match = cookieHeader.match(/token=([^;]+)/);
          if (match && match[1]) {
            token = match[1];
          }
        }
      }

      if (!token) {
        throw new Error('Token not found in response headers');
      }

      if (!tokenPool.some(t => t.token === token)) {
        tokenPool.push({ token, createdAt: Date.now() });
        console.log(`[Cinephile API] Successfully fetched and added guest token to pool. Size: ${tokenPool.length}`);
      }
      return token;
    } catch (err) {
      console.error('[Cinephile API] Error fetching H5 guest token:', err.message);
      throw err;
    } finally {
      tokenFetchPromise = null;
    }
  })();

  if (tokenPool.length > 0) {
    tokenFetchPromise.catch(() => {});
    return tokenPool[0].token;
  }

  return tokenFetchPromise;
}

function reportTokenFailure(token) {
  const idx = tokenPool.findIndex(t => t.token === token);
  if (idx !== -1) {
    console.warn(`[Cinephile API] Removing failed token from pool: ${token.slice(0, 15)}...`);
    tokenPool.splice(idx, 1);
  }
}

export async function getSignedSearchRequest(q, type) {
  const token = await getOrFetchMobileToken().catch(() => null);
  if (!token) return null;
  const targetSubjectType = type === 'tv' ? 2 : type === 'movie' ? 1 : undefined;
  const payload = { keyword: q, page: 1, perPage: 20 };
  if (targetSubjectType) payload.subjectType = targetSubjectType;

  const url = 'https://api.inmoviebox.com/wefeed-mobile-bff/subject-api/search';
  const body = JSON.stringify(payload);
  const ts = Date.now();
  const sig = generateXTrSignature('POST', 'application/json', 'application/json; charset=utf-8', url, body, false, ts);

  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Accept': 'application/json',
    'Authorization': `Bearer ${token}`,
    'x-tr-signature': sig,
  };

  return { url, headers, body };
}

let _h5GuestToken = null;
let _h5GuestTokenTime = 0;

async function getH5GuestToken() {
  if (_h5GuestToken && Date.now() - _h5GuestTokenTime < 12 * 60 * 60 * 1000) {
    return _h5GuestToken;
  }
  const res = await fetch(`${H5_BASE}/wefeed-h5api-bff/home?host=movieboxonline.net`, {
    headers: {
      'Accept': 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    },
    signal: AbortSignal.timeout(5000),
  });
  const xUser = res.headers.get('x-user');
  if (xUser) {
    const parsed = JSON.parse(xUser);
    if (parsed?.token) {
      _h5GuestToken = parsed.token;
      _h5GuestTokenTime = Date.now();
      return _h5GuestToken;
    }
  }
  return null;
}

async function h5Search(q, page = 1, perPage = 20, targetSubjectType = null) {
  // Strategy 0: MovieBoxOnline H5 subject/search (returns exact detailPath + hasResource)
  try {
    const h5Tok = await getH5GuestToken();
    if (h5Tok) {
      const h5Res = await fetch(`${H5_BASE}/wefeed-h5api-bff/subject/search`, {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${h5Tok}`,
          'Origin': 'https://movieboxonline.net',
          'Referer': 'https://movieboxonline.net/',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        body: JSON.stringify({
          keyword: q,
          page,
          perPage,
          subjectType: targetSubjectType || 0,
        }),
        signal: AbortSignal.timeout(6000),
      });
      if (h5Res.ok) {
        const h5Json = await h5Res.json();
        const items = h5Json?.data?.items ?? [];
        if (h5Json.code === 0 && Array.isArray(items) && items.length > 0) {
          const parsed = items
            .map(item => ({
              subjectId: String(item.subjectId || item.id),
              title: item.title || item.name || q,
              detailPath: item.detailPath || null,
              releaseDate: item.releaseDate || null,
              cover: typeof item.cover === 'string' ? item.cover : (item.cover?.url || null),
              imdbRatingValue: item.imdbRatingValue || null,
              hasResource: item.hasResource !== false,
              subjectType: item.subjectType ?? (targetSubjectType || 1),
            }))
            .filter(i => i.subjectId && i.title && i.detailPath && i.hasResource !== false);
          if (parsed.length > 0) {
            return targetSubjectType ? parsed.filter(i => i.subjectType === targetSubjectType) : parsed;
          }
        }
      } else if (h5Res.status === 401 || h5Res.status === 400) {
        _h5GuestToken = null;
      }
    }
  } catch (h5Err) {
    console.warn('[Cinephile API] H5 subject/search failed:', h5Err.message);
  }

  // Strategy 1: Primary MovieBox Mobile API Search (Fastest & Unblocked via api.inmoviebox.com)
  try {
    const payload = { keyword: q, page, perPage };
    if (targetSubjectType) {
      payload.subjectType = targetSubjectType;
    }
    const mobileData = await apiRequest('/wefeed-mobile-bff/subject-api/search', {
      method: 'POST',
      json: payload,
      timeout: 5000,
      forceNoProxy: true,
    });

    const rawResults = mobileData?.searchResults || mobileData?.items || [];
    if (Array.isArray(rawResults) && rawResults.length > 0) {
      const parsedItems = rawResults
        .map(item => ({
          subjectId: String(item.subjectId || item.id),
          title: item.title || item.name || item.word || q,
          detailPath: item.detailPath || item.slug || (item.title ? item.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') : null),
          releaseDate: item.releaseDate || (item.year ? `${item.year}-01-01` : null),
          cover: typeof item.cover === 'string' ? item.cover : (item.cover?.url || null),
          imdbRatingValue: item.imdbRatingValue || item.imdb,
          hasResource: item.hasResource ?? true,
          subjectType: item.subjectType ?? (targetSubjectType || 1),
        }))
        .filter(i => i.subjectId && i.title);

      if (parsedItems.length > 0) {
        if (targetSubjectType) {
          return parsedItems.filter(item => item.subjectType === targetSubjectType);
        }
        return parsedItems;
      }
    }
  } catch (mobileErr) {
    console.warn('[Cinephile API] Mobile API search failed:', mobileErr.message);
  }

  // Strategy 2: MovieBox H5 suggest search (Fallback)
  try {
    const suggestData = await h5Post(H5_SUGGEST_PATH, { keyword: q, perPage: 30 });
    const rawSuggest = suggestData?.items ?? [];
    
    // Filter items to strictly valid MovieBox subjects (ignore plain text suggestion strings)
    const validSubjectItems = rawSuggest
      .map(i => {
        const s = i.subject;
        if (!s || (!s.subjectId && !s.detailPath)) return null;
        
        const titleStr = s.title || i.word || q;
        const slugVal = s.detailPath || (titleStr ? titleStr.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') : null);
        const coverUrl = typeof s.cover === 'string' ? s.cover : (s.cover?.url || null);
        
        return {
          subjectId: String(s.subjectId),
          title: titleStr,
          detailPath: slugVal,
          releaseDate: s.releaseDate || null,
          cover: coverUrl,
          imdbRatingValue: s.imdbRatingValue || null,
          hasResource: true,
          subjectType: s.subjectType ?? (targetSubjectType || 1),
        };
      })
      .filter(Boolean);

    if (validSubjectItems.length > 0) {
      if (targetSubjectType) {
        return validSubjectItems.filter(item => item.subjectType === targetSubjectType);
      }
      return validSubjectItems;
    }
  } catch (err) {
    console.warn('[Cinephile API] H5 suggest search error:', err.message);
  }

  return [];
}



async function handleSearch(q, type) {
  const cacheKey = `search_h5:${q}:${type}`;
  const cachedData = await cacheGet(cacheKey);
  if (cachedData) return cachedData;

  const cleanQ = q.trim();
  const targetSubjectType = type === 'tv' ? 2 : type === 'movie' ? 1 : null;

  // Perform direct search using MovieBox Mobile Search API
  const items = await h5Search(cleanQ, 1, 20, targetSubjectType);

  const seenIds = new Set();
  const mergedItems = [];

  for (const item of items) {
    const dedupKey = item ? `${item.subjectId}:${(item.title || '').toLowerCase().trim()}` : '';
    if (item && item.subjectId && !seenIds.has(dedupKey)) {
      seenIds.add(dedupKey);
      mergedItems.push({
        subjectId: item.subjectId,
        title: item.title,
        slug: item.detailPath || (item.detailUrl ? item.detailUrl.split('/detail/')[1] : null),
        year: item.releaseDate ? item.releaseDate.slice(0, 4) : (item.year ?? null),
        cover: item.cover?.url || item.cover,
        imdb: item.imdbRatingValue || item.imdb,
        hasResource: item.hasResource,
        subjectType: item.subjectType,
        directUrl: null,
        resourceId: null,
      });
    }
  }

  const queryClean = cleanTitle(q);
  mergedItems.sort((a, b) => {
    const titleCleanA = cleanTitle(a.title);
    const titleCleanB = cleanTitle(b.title);
    
    const exactA = titleCleanA === queryClean ? 1 : 0;
    const exactB = titleCleanB === queryClean ? 1 : 0;
    if (exactB !== exactA) return exactB - exactA;

    const startsA = titleCleanA.startsWith(queryClean) ? 1 : 0;
    const startsB = titleCleanB.startsWith(queryClean) ? 1 : 0;
    if (startsB !== startsA) return startsB - startsA;

    const includesA = titleCleanA.includes(queryClean) ? 1 : 0;
    const includesB = titleCleanB.includes(queryClean) ? 1 : 0;
    if (includesB !== includesA) return includesB - includesA;

    return 0;
  });

  if (mergedItems.length > 0) {
    await cacheSet(cacheKey, mergedItems, CACHE_TTL_SEARCH);
  }
  return mergedItems;
}


async function handleResources(baseUrl, subjectId, se = 0, ep = 0) {
  const cacheKey = `resources:${subjectId}:${se}:${ep}`;
  const cachedData = await cacheGet(cacheKey);
  if (cachedData) return cachedData;

  let allItems = [];
  const isTvShow = (se > 0 || ep > 0);

  try {
    const page1 = await apiRequest(RESOURCE_PATH, { params: { subjectId, se, ep, page: 1, perPage: 20 }, includePlayMode: false });
    if (page1 && page1.list) {
      allItems.push(...page1.list);

      // Fetch more pages if totalCount > 20 (backend ignores se/ep, returning all episodes)
      if (page1.pager && page1.pager.totalCount > 20) {
        const totalCount = page1.pager.totalCount;
        const totalPages = Math.ceil(totalCount / 20);

        const pagesToFetch = [];
        for (let p = 2; p <= totalPages; p++) {
          pagesToFetch.push(p);
        }

        if (pagesToFetch.length > 0) {
          // Fetch pages in batches of 10 to protect the API from socket/rate limits
          const BATCH_SIZE = 10;
          for (let i = 0; i < pagesToFetch.length; i += BATCH_SIZE) {
            const batch = pagesToFetch.slice(i, i + BATCH_SIZE);
            const results = await Promise.all(
              batch.map(p =>
                apiRequest(RESOURCE_PATH, { params: { subjectId, se, ep, page: p, perPage: 20 }, includePlayMode: false }).catch(err => {
                  console.error(`[handleResources] page ${p} fetch error:`, err);
                  return null;
                })
              )
            );

            for (const resPage of results) {
              if (resPage && resPage.list) {
                allItems.push(...resPage.list);
              }
            }
          }
        }
      } else if ((!page1.pager || page1.pager.totalCount === undefined) && page1.pager?.hasMore) {
        // Fallback in case totalCount is missing but hasMore is true
        let currentPage = 2;
        while (currentPage <= 30) { // Keep safe fallback limit higher now (up to 30 pages)
          const pageData = await apiRequest(RESOURCE_PATH, { params: { subjectId, se, ep, page: currentPage, perPage: 20 }, includePlayMode: false }).catch(err => {
            console.error(`[handleResources] page ${currentPage} fallback error:`, err);
            return null;
          });

          if (!pageData || !pageData.list || pageData.list.length === 0) {
            break;
          }
          allItems.push(...pageData.list);
          if (!pageData.pager?.hasMore) {
            break;
          }
          currentPage++;
        }
      }
    }
  } catch (err) {
    console.error('[handleResources] error:', err);
  }

  // Filter by season/episode if it is a TV show (ep > 0)
  if (ep > 0) {
    allItems = allItems.filter(r =>
      Number(r.se) === se &&
      (Number(r.ep) === ep || Number(r.episode) === ep)
    );
  }

  // Fallback to subject-api/get details (which contains resourceDetectors) if RESOURCE_PATH returns nothing
  if (allItems.length === 0) {
    try {
      console.log(`[handleResources] RESOURCE_PATH returned empty for subjectId=${subjectId}. Falling back to detail SUBJECT_GET_PATH (se=${se}, ep=${ep})...`);
      const params = { subjectId };
      if (se > 0) params.se = se;
      if (ep > 0) params.ep = ep;
      const detail = await apiRequest(SUBJECT_GET_PATH, { params });
      if (detail && detail.resourceDetectors && detail.resourceDetectors.length > 0) {
        allItems = detail.resourceDetectors.map(r => ({
          resourceId: r.resourceId || r.id || `res_${Math.random().toString(36).substring(2, 9)}`,
          resourceLink: r.downloadUrl || r.resourceLink || '',
          resolution: r.resolution,
          codecName: r.codecName,
          size: r.size || r.totalSize || '',
          se: r.se ?? se,
          ep: r.ep ?? ep,
          episode: r.ep ?? ep,
          title: r.uploadBy || r.uploadName || r.name || r.title || detail.title || '',
          extCaptions: (r.subtitles || r.extCaptions || []).map(c => ({
            lan: c.lan,
            lanName: c.lanName || c.name || c.lan,
            url: c.url,
          })),
        }));
      }
    } catch (err) {
      console.error('[handleResources] fallback to detail/get resourceDetectors failed:', err);
    }
  }

  const seenIds = new Set();
  const uniqueItems = [];
  for (const r of allItems) {
    if (r && r.resourceId && !seenIds.has(r.resourceId)) {
      seenIds.add(r.resourceId);
      uniqueItems.push(r);
    }
  }

  // Known dead/fake domains that cause DNS ENOTFOUND errors — skip these resources
  const DEAD_RESOURCE_DOMAINS = ['ailok.pe', 'ailok.net', 'ailok.com'];

  const filteredItems = uniqueItems.filter(r => {
    const rawLink = r.resourceLink || '';
    if (!rawLink.startsWith('http')) return false;
    try {
      const hostname = new URL(rawLink).hostname.toLowerCase();
      if (DEAD_RESOURCE_DOMAINS.some(d => hostname === d || hostname.endsWith('.' + d))) {
        console.warn(`[handleResources] Skipping resource from dead domain: ${hostname}`);
        return false;
      }
    } catch (_) { return false; }
    return true;
  });

  const list = filteredItems.map(r => {
    const rawLink = r.resourceLink || '';
    const exp = Date.now() + 24 * 60 * 60 * 1000;
    const isHevc = (r.codecName || '').toLowerCase().includes('hevc') ||
      (r.codecName || '').toLowerCase().includes('h265') ||
      rawLink.toLowerCase().includes('/h265/');

    // Detect source type for client-side handling
    let sourceType = 'direct';
    let sourceEpisodeId = null;
    if (rawLink.includes('kisskh.co') || rawLink.includes('kisskh.do')) {
      sourceType = 'kisskh';
      const m = rawLink.match(/\/\/?(\/?)(\d+)-/);
      sourceEpisodeId = m ? m[2] : null;
    } else if (rawLink.includes('fzmovies')) {
      sourceType = 'fzmovies';
    }

    const actionName = 'video';
    // Always proxy through our backend — this ensures proper range-request forwarding for seeking
    const token = generateStreamSignature(actionName, rawLink, '', exp);
    const proxyUrl = `${baseUrl}/api/cinephile?action=${actionName}&url=${encodeURIComponent(rawLink)}&exp=${exp}&token=${token}`;

    return {
      resourceId: r.resourceId,
      resourceLink: proxyUrl, // Direct for MP4, proxied for HLS/DASH or others
      sourceType,
      sourceEpisodeId,
      resolution: r.resolution,
      codecName: r.codecName,
      size: r.size,
      se: r.se,
      ep: r.ep,
      episode: r.episode,
      title: r.title,
      extCaptions: (r.extCaptions ?? []).map(c => {
        const subExp = Date.now() + 24 * 60 * 60 * 1000;
        const subToken = generateStreamSignature('subtitle', c.url || '', '', subExp);
        const subProxyUrl = `${baseUrl}/api/cinephile?action=subtitle&url=${encodeURIComponent(c.url || '')}&exp=${subExp}&token=${subToken}`;
        return {
          lan: c.lan,
          name: c.lanName || c.lan,
          url: subProxyUrl,
        };
      }),
    };
  });

  await cacheSet(cacheKey, list, CACHE_TTL_RESOURCES);
  return list;
}

function shapePlayInfo(data, baseUrl) {
  const streams = (data.streams ?? []).filter(s => s.url).map(s => {
    const format = s.format?.toUpperCase();
    const actionName = format === 'DASH' ? 'mpd' : format === 'HLS' ? 'hls' : 'video';
    const exp = Date.now() + 24 * 60 * 60 * 1000;
    // Base64-encode sign cookie to avoid semicolon (;) misparse in URL query strings
    const signCookieEncoded = s.signCookie ? Buffer.from(s.signCookie).toString('base64') : '';
    const token = generateStreamSignature(actionName, s.url || '', s.signCookie ?? '', exp);
    const proxyUrl = `${baseUrl}/api/cinephile?action=${actionName}&url=${encodeURIComponent(s.url || '')}` +
      (signCookieEncoded ? `&sign=${encodeURIComponent(signCookieEncoded)}` : '') +
      `&exp=${exp}&token=${token}`;

    return {
      id: s.id,
      format: s.format,
      url: proxyUrl, // Pre-proxied & signed
      resolutions: s.resolutions,
      signCookie: '', // Strip so client never sees it
      codecName: s.codecName,
      duration: s.duration,
    };
  });

  const captions = (data.captions ?? data.extCaptions ?? []).map(c => {
    const subExp = Date.now() + 24 * 60 * 60 * 1000;
    const subToken = generateStreamSignature('subtitle', c.url || '', '', subExp);
    const subProxyUrl = `${baseUrl}/api/cinephile?action=subtitle&url=${encodeURIComponent(c.url || '')}&exp=${subExp}&token=${subToken}`;
    return {
      id: c.id,
      lan: c.lan,
      name: c.name || c.lanName || c.lan,
      url: subProxyUrl,
    };
  });

  return { streams, captions, title: data.title };
}

function inferResolution(r) {
  let res = parseInt(r.resolution, 10);
  if (res && res > 0) return res;

  const title = (r.title || '').toLowerCase();
  if (title.includes('2160') || title.includes('4k')) return 2160;
  if (title.includes('1080')) return 1080;
  if (title.includes('720')) return 720;
  if (title.includes('480')) return 480;
  if (title.includes('360')) return 360;

  const url = (r.resourceLink || '').toLowerCase();
  if (url.includes('2160') || url.includes('4k')) return 2160;
  if (url.includes('1080')) return 1080;
  if (url.includes('720')) return 720;
  if (url.includes('480')) return 480;
  if (url.includes('360')) return 360;

  const size = parseInt(r.size, 10) || 0;
  if (size > 4.5 * 1024 * 1024 * 1024) return 1080;
  if (size > 1.8 * 1024 * 1024 * 1024) return 720;
  if (size > 600 * 1024 * 1024) return 480;
  
  return 720;
}

function levenshteinDistance(a, b) {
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

function shapeResources(list, baseUrl) {
  const seenIds = new Set();
  const uniqueItems = [];
  const items = Array.isArray(list) ? list : (list?.list ?? []);
  for (const r of items) {
    if (r && r.resourceId && !seenIds.has(r.resourceId)) {
      seenIds.add(r.resourceId);
      uniqueItems.push(r);
    }
  }

  return uniqueItems.map(r => {
    const exp = Date.now() + 24 * 60 * 60 * 1000;
    const actionName = 'video';
    const token = generateStreamSignature(actionName, r.resourceLink || '', '', exp);
    const proxyUrl = `${baseUrl}/api/cinephile?action=${actionName}&url=${encodeURIComponent(r.resourceLink || '')}&exp=${exp}&token=${token}`;

    return {
      resourceId: r.resourceId,
      resourceLink: proxyUrl, // Pre-proxied & signed
      resolution: inferResolution(r),
      codecName: r.codecName,
      size: r.size,
      se: r.se,
      ep: r.ep,
      episode: r.episode,
      title: r.title,
      extCaptions: (r.extCaptions ?? []).map(c => {
        const subExp = Date.now() + 24 * 60 * 60 * 1000;
        const subToken = generateStreamSignature('subtitle', c.url || '', '', subExp);
        const subProxyUrl = `${baseUrl}/api/cinephile?action=subtitle&url=${encodeURIComponent(c.url || '')}&exp=${subExp}&token=${subToken}`;
        return {
          lan: c.lan,
          name: c.lanName || c.lan,
          url: subProxyUrl,
        };
      }),
    };
  });
}

async function handlePlayInfo(baseUrl, subjectId, se = 0, ep = 0, detailPath = '', isMobile = false) {
  const cacheKey = `playinfo:${subjectId}:${se}:${ep}`;
  const cachedData = await cacheGet(cacheKey);
  if (cachedData) return cachedData;

  let data;

  // Resolve the exact slug matching this specific subjectId from the details API.
  // This prevents 404/Empty errors when switching between different audio languages (dubs).
  let activeSlug = await cacheGet(`resolved_slug:${subjectId}`);
  if (!activeSlug) {
    try {
      const detailRes = await apiRequest('/wefeed-mobile-bff/subject-api/subject-get', { params: { subjectId } }).catch(() => null);
      const rawUrl = detailRes?.detailUrl || detailRes?.detailPath;
      if (rawUrl) {
        if (rawUrl.startsWith('http')) {
          const urlObj = new URL(rawUrl);
          const parts = urlObj.pathname.split('/').filter(Boolean);
          activeSlug = parts[parts.length - 1] || null;
        } else {
          activeSlug = rawUrl;
        }
        if (activeSlug) {
          await cacheSet(`resolved_slug:${subjectId}`, activeSlug, 24 * 60 * 60 * 1000);
          console.log(`[handlePlayInfo] Auto-resolved exact slug for subjectId=${subjectId} -> ${activeSlug}`);
        }
      }
    } catch (e) {
      console.warn(`[handlePlayInfo] Failed to resolve slug for subjectId=${subjectId}:`, e.message);
    }
  }

  if (!activeSlug || activeSlug === 'undefined' || activeSlug === 'null') {
    activeSlug = detailPath;
  }

  if (activeSlug) {
    try {
      console.log(`[handlePlayInfo] Fetching streams via H5 play API for subjectId=${subjectId}, slug=${activeSlug}, se=${se}, ep=${ep}`);
      const qs = new URLSearchParams({
        subjectId,
        se: String(se),
        ep: String(ep),
        detailPath: activeSlug
      }).toString();
      const playUrlPath = `/wefeed-h5api-bff/subject/play?${qs}`;

      const token = await getOrFetchMobileToken().catch(() => null);
      const headers = {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4.1 Mobile/15E148 Safari/604.1',
        'Referer': `https://netfilm.world/spa/videoPlayPage/movies/${activeSlug}`,
        'Accept': 'application/json',
        'x-client-info': '{"timezone":"Asia/Kolkata"}'
      };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const res = await h5Fetch(playUrlPath, {
        headers,
        maxRetries: 1, // Only try 1 proxy if direct request fails
        signal: AbortSignal.timeout(9000), // Increase timeout to 9.0s to allow slow connections to resolve H5 API
      });
      if (res.ok) {
        const json = await res.json();
        if (json.code === 0 && json.data) {
          data = json.data;
        } else {
          console.warn(`[handlePlayInfo] H5 play API returned code ${json.code}: ${json.message}`);
        }
      } else {
        console.warn(`[handlePlayInfo] H5 play API returned status ${res.status}`);
      }
    } catch (err) {
      console.error(`[handlePlayInfo] H5 play API failed:`, err);
    }
  }

  // Fallback to mobile API request if H5 API did not return data
  if (!data) {
    console.log(`[handlePlayInfo] Fetching streams via mobile PLAY_INFO_PATH for subjectId=${subjectId}...`);
    data = await apiRequest(PLAY_INFO_PATH, {
      params: { subjectId, se, ep },
      includePlayMode: true,
    });
  }


  const rawStreams = [];
  if (data.streams) rawStreams.push(...data.streams);
  if (data.dash) rawStreams.push(...data.dash); // Keep DASH streams to allow Android app to access all qualities (iOS filters DASH in frontend)
  if (data.hls) rawStreams.push(...data.hls);

  const streams = rawStreams.filter(s => {
    if (!s.url) return false;
    return true;
  }).map(s => {
    const format = s.format?.toUpperCase();
    const actionName = format === 'DASH' ? 'mpd' : format === 'HLS' ? 'hls' : 'video';
    const exp = Date.now() + 24 * 60 * 60 * 1000;
    let proxyUrl = '';
    // Base64-encode the sign cookie to avoid semicolon (;) misparse in URL query strings
    const signCookieEncoded = s.signCookie ? Buffer.from(s.signCookie).toString('base64') : '';
    const token = generateStreamSignature(actionName, s.url, s.signCookie ?? '', exp);
    proxyUrl = `${baseUrl}/api/cinephile?action=${actionName}&url=${encodeURIComponent(s.url)}` +
      (signCookieEncoded ? `&sign=${encodeURIComponent(signCookieEncoded)}` : '') +
      `&exp=${exp}&token=${token}`;

    return {
      id: s.id,
      format: s.format,
      url: proxyUrl, // Pre-proxied & signed
      resolutions: s.resolutions,
      signCookie: '', // Strip so client never sees it
      codecName: s.codecName,
      duration: s.duration,
    };
  });

  const captions = (data.captions ?? data.extCaptions ?? []).map(c => {
    const subExp = Date.now() + 24 * 60 * 60 * 1000;
    const subToken = generateStreamSignature('subtitle', c.url || '', '', subExp);
    const subProxyUrl = `${baseUrl}/api/cinephile?action=subtitle&url=${encodeURIComponent(c.url || '')}&exp=${subExp}&token=${subToken}`;
    return {
      id: c.id,
      lan: c.lan,
      name: c.name || c.lanName || c.lan,
      url: subProxyUrl,
    };
  });

  const result = { streams, captions, title: data.title || '' };
  await cacheSet(cacheKey, result, CACHE_TTL_PLAYINFO);
  return result;
}

async function handleCaptions(baseUrl, subjectId, resourceId) {
  const data = await apiRequest(EXT_CAPTIONS_PATH, {
    params: { subjectId, resourceId },
  });

  const captions = (data.extCaptions ?? []).map(c => {
    const subExp = Date.now() + 24 * 60 * 60 * 1000;
    const subToken = generateStreamSignature('subtitle', c.url || '', '', subExp);
    const subProxyUrl = `/api/cinephile?action=subtitle&url=${encodeURIComponent(c.url || '')}&exp=${subExp}&token=${subToken}`;
    return {
      id: c.id,
      lan: c.lan,
      name: c.lanName || c.lan,
      url: subProxyUrl,
    };
  });

  return captions;
}

// ─── H5 API helpers (no signing needed) ──────────────────────────────────────

async function h5Get(path, params = {}) {
  const qs = new URLSearchParams(params).toString();
  const pathAndQuery = qs ? `${path}?${qs}` : path;
  const res = await h5Fetch(pathAndQuery, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
      'Accept': 'application/json',
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`H5 API error ${res.status} for ${path}`);
  const json = await res.json();
  if (json.code !== 0) throw new Error(`H5 API code ${json.code}: ${json.message}`);
  return json.data ?? json;
}

async function h5Post(path, body) {
  const res = await h5Fetch(path, {
    method: 'POST',
    headers: {
      'User-Agent': 'Mozilla/5.0',
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`H5 API error ${res.status} for ${path}`);
  const json = await res.json();
  if (json.code !== 0) throw new Error(`H5 API code ${json.code}: ${json.message}`);
  return json.data ?? json;
}

function stripEmojis(str) {
  if (typeof str !== 'string') return str;
  return str.replace(/[\uD83C-\uDBFF][\uDC00-\uDFFF]|\uD83C[\uDDE6-\uDDFF]|[\u2600-\u27BF]/g, '').trim();
}

function processOperatingItem(op) {
  if (op.banner) {
    // Banner section
    const items = (op.banner.items ?? []).filter(i => i.title && !i.title.includes('Communities') && i.subject?.hasResource !== false).map(item => ({
      name: item.title,
      poster_url: item.image?.url ?? item.subject?.cover?.url ?? null,
      url: null,
      slug: item.detailPath ?? null,
      subjectId: item.subjectId ?? item.subject?.subjectId ?? null,
      badge: item.subject?.corner ?? null,
      subjectType: item.subjectType ?? item.subject?.subjectType ?? 1,
      year: item.subject?.releaseDate ? String(item.subject.releaseDate).slice(0, 4) : null,
      genres: item.subject?.genre ? (Array.isArray(item.subject.genre) ? item.subject.genre : item.subject.genre.split(',').map(g => g.trim())) : [],
      imdb: item.subject?.imdbRatingValue ?? null,
      hasResource: item.subject?.hasResource !== false,
    }));
    const filteredItems = items.filter(m => {
      if (!m.slug || !m.subjectId || String(m.subjectId) === '0' || m.hasResource === false) return false;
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
  const title = stripEmojis(op.title ?? '');
  if (!subs.length || !title) return null;

  const titleLower = title.toLowerCase();
  if (titleLower.includes('short tv') || titleLower.includes('hot short')) return null;

  const movies = subs.map(sub => ({
    name: sub.title ?? sub.name ?? '',
    poster_url: sub.cover?.url ?? sub.thumbnail ?? null,
    url: null,
    slug: sub.detailPath ?? null,
    subjectId: sub.subjectId ?? null,
    badge: sub.corner ?? null,
    imdb: sub.imdbRatingValue ?? null,
    year: sub.releaseDate ? String(sub.releaseDate).slice(0, 4) : null,
    subjectType: sub.subjectType ?? 1,
    genres: sub.genre ? (Array.isArray(sub.genre) ? sub.genre : sub.genre.split(',').map(g => g.trim())) : [],
    hasResource: sub.hasResource !== false,
  }));

  const filteredMovies = movies.filter(m => {
    if (!m.slug || !m.subjectId || String(m.subjectId) === '0' || m.hasResource === false) return false;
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
  searches: {},
  playinfo: {},
  resources: {},
};
async function handleHome() {
  const cacheKey = 'home_movieboxonline';
  const cachedData = await cacheGet(cacheKey);
  if (cachedData && Array.isArray(cachedData.sections) && cachedData.sections.length > 0) {
    return cachedData;
  }
  const data = await h5Get(H5_HOME_PATH, { host: 'movieboxonline.net' });
  const ops = data.operatingList ?? [];
  const sections = ops.map(processOperatingItem).filter(Boolean);
  const result = { total_sections: sections.length, sections };
  if (sections.length > 0) {
    await cacheSet(cacheKey, result, CACHE_TTL_HOME);
  }
  return result;
}

const NETNAIJA_CHANNEL_MAP = {
  2: {
    channelId: 1,
    queries: [
      { sort: 'Hottest', title: 'Trending Movies' },
      { sort: 'ForYou', title: 'Popular Movies' },
      { sort: 'Latest', title: 'Latest Releases' },
      { sort: 'Rating', title: 'Top Rated Movies' },
    ],
  },
  5: {
    channelId: 2,
    queries: [
      { sort: 'Hottest', title: 'Trending TV Shows' },
      { sort: 'ForYou', title: 'Popular TV Shows' },
      { sort: 'Latest', title: 'Latest Series' },
      { sort: 'Rating', title: 'Top Rated TV Shows' },
    ],
  },
  8: {
    channelId: 1006,
    queries: [
      { sort: 'Hottest', title: 'Trending Anime' },
      { sort: 'ForYou', title: 'Popular Anime' },
      { sort: 'Latest', title: 'New Releases' },
      { sort: 'Rating', title: 'Top Rated Anime' },
    ],
  },
};

async function fetchNetnaijaChannelSections(resolved) {
  const cfg = NETNAIJA_CHANNEL_MAP[resolved];
  if (!cfg) return null;

  const results = await Promise.allSettled(
    cfg.queries.map(async ({ sort, title }) => {
      const res = await fetch(`${H5_BASE}/wefeed-h5api-bff/subject/filter`, {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
          'Origin': 'https://movieboxonline.net',
          'Referer': 'https://movieboxonline.net/',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        body: JSON.stringify({ page: 1, perPage: 24, channelId: cfg.channelId, sort }),
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.code !== 0) throw new Error(`Code ${json.code}`);
      const items = json.data?.items ?? [];
      const movies = items
        .map(sub => ({
          name: sub.title ?? sub.name ?? '',
          poster_url: sub.cover?.url ?? sub.thumbnail ?? null,
          url: null,
          slug: sub.detailPath ?? null,
          subjectId: sub.subjectId ?? null,
          badge: sub.corner ?? null,
          imdb: sub.imdbRatingValue ?? null,
          year: sub.releaseDate ? String(sub.releaseDate).slice(0, 4) : null,
          subjectType: sub.subjectType ?? (cfg.channelId === 2 ? 2 : 1),
          genres: sub.genre
            ? (Array.isArray(sub.genre) ? sub.genre : sub.genre.split(',').map(g => g.trim()).filter(Boolean))
            : [],
          hasResource: sub.hasResource !== false,
        }))
        .filter(m => {
          if (!m.slug || !m.subjectId || String(m.subjectId) === '0' || m.hasResource === false) return false;
          const nameLower = (m.name ?? '').toLowerCase();
          const badgeLower = (m.badge ?? '').toLowerCase();
          return (
            !nameLower.includes('marathi') && !badgeLower.includes('marathi') &&
            !nameLower.includes('deool band') && !nameLower.includes('deoolband') &&
            !nameLower.includes('world cup') && !nameLower.includes('worldcup')
          );
        });
      if (!movies.length) return null;
      return { section: title, count: movies.length, movies, more_url: null, type: 'SUBJECTS_MOVIE' };
    })
  );

  const sections = results
    .filter(r => r.status === 'fulfilled' && r.value)
    .map(r => r.value);

  return sections.length > 0 ? { total_sections: sections.length, sections } : null;
}

// Map human-readable tab names to numeric IDs (discovered by API enumeration)
const TAB_ID_MAP = {
  'home': 0,
  'all': 0,
  'movie': 2,
  'movies': 2,
  'film': 2,
  'tv': 5,
  'tvseries': 5,
  'series': 5,
  'tvshow': 5,
  'animation': 8,
  'anime': 8,
};

async function handleTabContent(tabId = '0') {
  // Resolve named tab → numeric ID
  const resolved = TAB_ID_MAP[String(tabId).toLowerCase()] ?? Number(tabId) ?? 0;
  const cacheKey = `tab_movieboxonline:${resolved}`;
  const cachedData = await cacheGet(cacheKey);
  if (cachedData && Array.isArray(cachedData.sections) && cachedData.sections.length > 0) {
    return cachedData;
  }

  // Use netnaija.film's direct H5 subject/filter API for Movies (2), TV (5), and Anime (8)
  if (NETNAIJA_CHANNEL_MAP[resolved]) {
    try {
      const netnaijaResult = await fetchNetnaijaChannelSections(resolved);
      if (netnaijaResult && netnaijaResult.sections.length > 0) {
        await cacheSet(cacheKey, netnaijaResult, CACHE_TTL_TAB);
        return netnaijaResult;
      }
    } catch (e) {
      console.warn(`[handleTabContent] Netnaija subject/filter failed for tabId=${resolved}:`, e.message);
    }
  }

  // tab-operating requires Android mobile client headers
  const qs = new URLSearchParams({ page: 1, tabId: resolved }).toString();
  const pathAndQuery = `${TAB_OPERATING_PATH}?${qs}`;
  const body = null;
  const contentType = 'application/json';
  const accept = 'application/json';

  const tryFetch = async (proxy = null) => {
    let lastErr = null;
    for (const base of HOST_POOL) {
      const originalUrl = `${base}${pathAndQuery}`;
      const requestUrl = proxy ? `${proxy.replace(/\/$/, '')}${pathAndQuery}` : originalUrl;
      const ts = Date.now();
      const { userAgent, clientInfo } = generateMobileClientInfo();
      const headers = {
        'User-Agent': userAgent,
        'Accept': accept,
        'Content-Type': contentType,
        'Connection': 'keep-alive',
        'X-Client-Token': generateXClientToken(ts),
        'x-tr-signature': generateXTrSignature('GET', accept, contentType, originalUrl, body, false, ts),
        'X-Client-Info': clientInfo,
        'X-Client-Status': '0',
      };
      if (proxy) {
        headers['X-Target-Host'] = base;
      }
      try {
        const fetchOpts = {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(8000)
        };
        if (proxyDispatcher && !proxy) {
          fetchOpts.dispatcher = proxyDispatcher;
        }
        const res = await fetch(requestUrl, fetchOpts);
        if (!RETRY_STATUS_CODES.has(res.status)) {
          const json = await res.json();
          if (json.code !== 0 && json.code !== undefined) {
            throw new Error(`Tab API code ${json.code}: ${json.message}`);
          }
          return json;
        }
        throw new Error(`HTTP ${res.status} from ${base}`);
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr ?? new Error('All hosts exhausted');
  };

  let json;
  try {
    // 1. Try direct fetch first for maximum speed and to bypass broken/local env proxies
    json = await tryFetch(null);
  } catch (directErr) {
    console.warn(`[handleTabContent] Direct fetch failed: ${directErr.message}. Retrying via Cloudflare Worker proxies...`);
    let proxySuccess = false;
    if (CF_PROXIES.length > 0) {
      for (let i = 0; i < CF_PROXIES.length; i++) {
        const activeProxy = getNextProxy();
        if (!activeProxy) continue;
        try {
          json = await tryFetch(activeProxy);
          if (json && json.data) {
            proxySuccess = true;
            break;
          }
        } catch (proxyErr) {
          console.warn(`[handleTabContent] Proxy ${activeProxy} failed: ${proxyErr.message}`);
        }
      }
    }

    // 2. Fallback to H5 API (handleHome) if Mobile Tab API and proxies failed / 429 / blocked on Cloud VM IPs
    if (!proxySuccess || !json) {
      console.warn(`[handleTabContent] Mobile Tab API and proxies failed. Falling back to H5 Home feed for tabId=${resolved}...`);
      try {
        const homeData = await handleHome();
        if (homeData && homeData.sections && homeData.sections.length > 0) {
          if (resolved === 0) {
            return homeData;
          }
          let filteredSections = homeData.sections;
          if (resolved === 2) {
            // Movies tab
            filteredSections = homeData.sections.filter(s => {
              const secName = (s.section || '').toLowerCase();
              return s.type === 'BANNER' || secName.includes('movie') || secName.includes('cinema') || secName.includes('bollywood') || secName.includes('hollywood') || secName.includes('south indian');
            });
          } else if (resolved === 5) {
            // TV Series tab
            filteredSections = homeData.sections.filter(s => {
              const secName = (s.section || '').toLowerCase();
              return s.type === 'BANNER' || secName.includes('tv') || secName.includes('series') || secName.includes('drama') || secName.includes('asian') || secName.includes('western');
            });
          } else if (resolved === 8) {
            // Anime tab
            filteredSections = homeData.sections.filter(s => {
              const secName = (s.section || '').toLowerCase();
              return s.type === 'BANNER' || secName.includes('anime') || secName.includes('animation') || secName.includes('cartoon');
            });
          }
          if (filteredSections.length > 0) {
            const fallbackResult = { total_sections: filteredSections.length, sections: filteredSections };
            await cacheSet(cacheKey, fallbackResult, CACHE_TTL_TAB);
            return fallbackResult;
          }
        }
      } catch (fallbackErr) {
        console.error(`[handleTabContent] Fallback to H5 Home feed failed:`, fallbackErr.message);
      }
      throw directErr;
    }
  }

  const items = json.data?.items ?? [];
  const sections = items.map(op => {
    // Mobile tab-operating uses same structure but slightly different field names
    if (op.type === 'BANNER') {
      const bannerItems = (op.banner?.banners ?? []).map(b => ({
        name: b.subject?.title ?? b.content ?? '',
        poster_url: b.image?.url ?? b.subject?.cover?.url ?? null,
        url: b.subject?.detailUrl ?? null,
        slug: b.deepLink?.split('/detail/')?.pop() ?? null,
        subjectId: b.subjectId ?? b.subject?.subjectId ?? null,
        badge: b.subject?.corner ?? null,
        imdb: b.subject?.imdbRatingValue ?? null,
        year: b.subject?.releaseDate ? String(b.subject.releaseDate).slice(0, 4) : null,
        genres: b.subject?.genre ?? [],
        subjectType: b.subject?.subjectType ?? 1,
        hasResource: b.subject?.hasResource !== false,
      }));
      const filteredBannerItems = bannerItems.filter(m => {
        if (!m.slug || !m.subjectId || String(m.subjectId) === '0' || m.hasResource === false) return false;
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
    const rawTitle = op.title ?? '';
    if (!subs.length || !rawTitle) return null;

    const titleLower = rawTitle.toLowerCase();
    if (titleLower.includes('short tv') || titleLower.includes('hot short')) return null;
    const movies = subs.map(sub => ({
      name: sub.title ?? '',
      poster_url: sub.cover?.url ?? null,
      slug: sub.detailUrl ? sub.detailUrl.toString().split('/detail/')?.pop() : null,
      subjectId: sub.subjectId ?? null,
      badge: sub.corner ?? null,
      imdb: sub.imdbRatingValue ?? null,
      year: sub.releaseDate ? String(sub.releaseDate).slice(0, 4) : null,
      subjectType: sub.subjectType ?? 1,
      genres: Array.isArray(sub.genre) ? sub.genre : (sub.genre ?? '').split(',').map(g => g.trim()).filter(Boolean),
      hasResource: sub.hasResource !== false,
    }));
    const filteredMovies = movies.filter(m => {
      if (!m.slug || !m.subjectId || String(m.subjectId) === '0' || m.hasResource === false) return false;
      const nameLower = (m.name ?? '').toLowerCase();
      const badgeLower = (m.badge ?? '').toLowerCase();
      const isMarathi = nameLower.includes('marathi') || badgeLower.includes('marathi');
      const isDeoolBand = nameLower.includes('deool band') || nameLower.includes('deoolband');
      const isWorldCup = nameLower.includes('world cup') || nameLower.includes('worldcup');
      return !isMarathi && !isDeoolBand && !isWorldCup;
    });
    const title = stripEmojis(rawTitle);
    return { section: title, count: filteredMovies.length, movies: filteredMovies, more_url: null, type: op.type ?? 'SUBJECTS' };
  }).filter(Boolean);

  const result = { total_sections: sections.length, sections };
  await cacheSet(cacheKey, result, CACHE_TTL_TAB);
  return result;
}

function derefDevalue(data, index) {
  const val = data[index];
  if (val === null || typeof val !== 'object') {
    return val;
  }
  if (Array.isArray(val)) {
    return val.map(i => derefDevalue(data, i));
  }
  const res = {};
  for (const k of Object.keys(val)) {
    res[k] = derefDevalue(data, val[k]);
  }
  return res;
}

async function fetchConsolidatedDubs(detailUrl) {
  if (!detailUrl || typeof detailUrl !== 'string') return null;

  // Replace domain with moviebox.pk for reliability
  const url = detailUrl.replace('moviebox.ph', 'moviebox.pk');

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000); // Strict 2s timeout to avoid blocking page load
    const fetchOpts = {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36'
      },
      signal: controller.signal
    };
    if (proxyDispatcher) {
      fetchOpts.dispatcher = proxyDispatcher;
    }
    const res = await fetch(url, fetchOpts);
    clearTimeout(timeout);

    if (res.status !== 200) return null;

    const html = await res.text();
    const regex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
    let match;

    while ((match = regex.exec(html)) !== null) {
      const script = match[1];
      if (script.includes('dubs') && script.includes('Original Audio')) {
        try {
          const data = JSON.parse(script);
          if (!Array.isArray(data)) continue;

          let dubsIndex = -1;
          for (let i = 0; i < data.length; i++) {
            const item = data[i];
            if (item && typeof item === 'object' && !Array.isArray(item) && 'dubs' in item && 'subjectId' in item) {
              dubsIndex = item.dubs;
              break;
            }
          }

          if (dubsIndex !== -1) {
            const resolved = derefDevalue(data, dubsIndex);
            if (Array.isArray(resolved) && resolved.length > 0) {
              return resolved.map(d => ({
                subjectId: d.subjectId,
                lanName: d.lanName,
                lanCode: d.lanCode,
                original: d.original ?? false,
                type: d.type ?? 0
              }));
            }
          }
        } catch (err) {
          // Ignore script parse errors
        }
      }
    }
  } catch (e) {
    console.error('[fetchConsolidatedDubs] Error fetching consolidated dubs:', e);
  }
  return null;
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

function cleanTitle(s) {
  if (!s) return '';
  return s
    .toLowerCase()
    .replace(/\[.*?\]/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/\b(chapter|part|volume|vol|season|s)\b/gi, '')
    .replace(/\b(in|the|of|and|a|an|to|for|with|on|at|by|from)\b/gi, '')
    .replace(/[^a-z0-9]/g, '');
}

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

async function consolidateSubjectDubs(rawDetail) {
  const title = rawDetail.title;
  if (!title) return;

  const subjectType = rawDetail.subjectType === 2 ? 'tv' : 'movie';
  const year = rawDetail.releaseDate ? rawDetail.releaseDate.slice(0, 4) : '';

  const titlePart = title
    .replace(/\[.*?\]/g, '')
    .replace(/\(.*?\)/g, '')
    .trim();

  try {
    const searchItems = await handleSearch(titlePart, subjectType);
    if (searchItems && searchItems.length > 0) {
      const existingDubs = rawDetail.dubs || [];
      const seenLangs = new Set();

      existingDubs.forEach(d => {
        const code = d.lanCode || d.langCode || 'en';
        seenLangs.add(code);
      });

      for (const item of searchItems) {
        if (!item.subjectId) continue;
        if (!titlesMatch(title, item.title)) continue;

        // Check year similarity (±3 years)
        const itemYear = item.year;
        const targetYear = year;
        const yearDiff = (!targetYear || !itemYear) ? 0 : Math.abs(Number(itemYear) - Number(targetYear));
        if (yearDiff > 3) {
          continue;
        }

        // Determine language of this search result
        const rawTitle = (item.title || '').toLowerCase();
        let code = 'en';
        let label = 'Original Audio';

        const foundLang = LANG_MAP.find(lang =>
          lang.keywords.some(kw => rawTitle.includes(kw))
        );

        if (foundLang) {
          code = foundLang.code;
          label = foundLang.label + ' dub';
        }

        if (!seenLangs.has(code)) {
          seenLangs.add(code);
          existingDubs.push({
            subjectId: item.subjectId,
            lanName: label,
            lanCode: code,
            original: code === 'en',
            type: 0
          });
        }
      }

      rawDetail.dubs = existingDubs;
    }
  } catch (err) {
    console.error('[consolidateSubjectDubs] Error consolidations:', err);
  }
}

const isValidDetail = (detail) => {
  return detail && detail.subjectId && (detail.title || detail.name);
};

async function handleDetail(slug, subjectIdParam) {
  const cacheKey = `detail:${slug || ''}:${subjectIdParam || ''}`;
  const cachedData = await cacheGet(cacheKey);
  if (cachedData) return cachedData;

  let rawDetail = null;
  
  // Strategy 1: If subjectId is provided directly, use mobile subject-api/get
  if (subjectIdParam) {
    try {
      const res = await apiRequest(SUBJECT_GET_PATH, { params: { subjectId: subjectIdParam } });
      if (isValidDetail(res)) {
        rawDetail = res;
      }
    } catch (e) {
      // fall through
    }
  }

  // Strategy 2: Try H5 detail path
  if (!rawDetail && slug) {
    try {
      const res = await h5Get(H5_DETAIL_PATH, { detailPath: slug, host: 'movie' + 'box.ph' });
      if (isValidDetail(res)) {
        rawDetail = res;
      }
    } catch (_) { }
  }

  const extractCleanTitle = (s) => {
    if (!s) return '';
    return s
      .replace(/-(?:[a-zA-Z0-9]{5,}|\d+)$/, '')
      .replace(/-(hindi|dubbed|english|sub|season-\d+|s\d+|e\d+)$/i, '')
      .replace(/-/g, ' ')
      .trim();
  };

  // Strategy 3: Search by clean title match
  if (!rawDetail && slug) {
    try {
      const cleanTitle = extractCleanTitle(slug);

      const [movieResults, tvResults] = await Promise.all([
        handleSearch(cleanTitle, 'movie').catch(() => []),
        handleSearch(cleanTitle, 'tv').catch(() => [])
      ]);
      const results = [...(movieResults || []), ...(tvResults || [])];
      
      if (results.length > 0) {
        for (const item of results.slice(0, 4)) {
          if (item.subjectId) {
            try {
              const res = await apiRequest(SUBJECT_GET_PATH, { params: { subjectId: item.subjectId } });
              if (isValidDetail(res)) {
                rawDetail = res;
                break;
              }
            } catch (_) {}
          }
        }
      }
    } catch (_) { }
  }

  // MovieBox Strict Mode: If AOneroom/MovieBox has no direct entry, do not create dummy TMDB placeholders.
  if (!rawDetail) {
    return { ok: false, error: 'Content not available on MovieBox' };
  }


  if (!rawDetail) {
    throw new Error(`Could not load details for '${slug}'. Please go back and try again.`);
  }

  // Fetch season-info and H5 dubs in parallel if applicable
  const detailPromises = [];

  if (rawDetail.subjectType === 2 && rawDetail.subjectId) {
    try {
      const seasonInfo = await apiRequest('/wefeed-mobile-bff/subject-api/season-info', { params: { subjectId: rawDetail.subjectId } });
      if (seasonInfo && seasonInfo.seasons) {
        rawDetail.seasons = seasonInfo.seasons;
      }
    } catch (e) {
      console.error('[handleDetail] Failed to fetch season-info:', e);
    }
  }

  if (rawDetail.detailUrl) {
    try {
      const consolidated = await fetchConsolidatedDubs(rawDetail.detailUrl);
      if (consolidated && consolidated.length > 0) {
        rawDetail.dubs = consolidated;
      }
    } catch (e) {
      console.error('[handleDetail] Synchronous fetchConsolidatedDubs failed:', e);
    }
  }

  if (detailPromises.length > 0) {
    await Promise.all(detailPromises);
  }

  if (!rawDetail.dubsConsolidated) {
    try {
      await consolidateSubjectDubs(rawDetail);
      rawDetail.dubsConsolidated = true;
    } catch (err) {
      console.warn(`[handleDetail] Synchronous dub consolidation failed for '${slug}':`, err.message);
    }
  }

  const result = shapeSubjectDetail(slug, rawDetail);
  await cacheSet(cacheKey, result, CACHE_TTL_DETAIL);

  return result;
}

function shapeSubjectDetail(slug, data) {
  return {
    slug,
    // detailPath: Aoneroom doesn't return detailPath directly.
    // We extract it from detailUrl (e.g. "https://moviebox.ph/detail/leo-hindi-40nWXlCm9X8" → "leo-hindi-40nWXlCm9X8")
    detailPath: (() => {
      const raw = data.detailPath ?? data.detailUrl ?? null;
      if (!raw) return null;
      try {
        // If it's a full URL, extract just the last path segment (the slug)
        if (raw.startsWith('http')) {
          const url = new URL(raw);
          const parts = url.pathname.split('/').filter(Boolean);
          return parts[parts.length - 1] || null;
        }
        // Otherwise use as-is (already a path slug)
        return raw;
      } catch (_) { return raw; }
    })(),
    subjectId: data.subjectId ?? null,
    subjectType: data.subjectType ?? 1,
    title: data.title ?? '',
    description: data.description ?? data.introduction ?? '',
    poster_url: data.cover?.url ?? data.horizontalCover?.url ?? null,
    release_date: data.releaseDate ?? null,
    duration: data.duration ?? null,
    genres: Array.isArray(data.genre)
      ? data.genre
      : (data.genre ?? '').split(',').map(g => g.trim()).filter(Boolean),
    country: data.countryName ?? null,
    imdb: data.imdbRatingValue ?? null,
    badge: data.corner ?? null,
    dubsConsolidated: data.dubsConsolidated ?? false,
    dubs: (() => {
      const mapped = (data.dubs ?? []).map(d => {
        const code = d.lanCode || d.langCode || 'en';
        let name = d.lanName || d.langName || 'Original Audio';
        if (code === 'en' && name.toLowerCase().includes('original')) {
          name = 'Original Audio';
        }
        return {
          subjectId: d.subjectId,
          langName: name,
          langCode: code,
          original: d.original || code === 'en',
        };
      });

      const filtered = mapped.filter(d => {
        const nameLower = (d.langName ?? '').toLowerCase();
        return !nameLower.includes('sub');
      });

      const uniqueMap = new Map();
      for (const d of filtered) {
        if (!uniqueMap.has(d.langCode)) {
          uniqueMap.set(d.langCode, d);
        } else {
          const existing = uniqueMap.get(d.langCode);
          if (!existing.original && d.original) {
            uniqueMap.set(d.langCode, d);
          }
        }
      }
      return Array.from(uniqueMap.values());
    })(),
    // Derive season_count: prefer direct API fields, then count from seasons array
    season_count: (() => {
      const direct = data.seNum ?? data.seasonNumbers ?? data.totalSeason ?? null;
      if (direct !== null && Number(direct) > 0) return Number(direct);
      const fromSeasons = (data.seasons ?? []).length;
      return fromSeasons > 0 ? fromSeasons : null;
    })(),
    episode_count: data.episodeCount ?? data.maxEpisode ?? data.episodeNum ?? data.totalEpisode ?? null,
    has_resource: data.hasResource ?? false,
    seasons: (data.seasons ?? []).map(s => ({
      se: s.se,
      maxEp: s.maxEp,
      // allEp may be a comma-separated string or a number — preserve as-is
      allEp: s.allEp,
    })),
  };
}

async function handleSuggest(q) {
  if (!q) return [];
  const cacheKey = `suggest:${q.trim().toLowerCase()}`;
  const cachedData = await cacheGet(cacheKey);
  if (cachedData) return cachedData;

  try {
    const data = await h5Post(H5_SUGGEST_PATH, { keyword: q, perPage: 10 });
    const items = data.items ?? [];
    const result = items.map(i => i.word).filter(Boolean);
    await cacheSet(cacheKey, result, 30 * 60 * 1000); // Cache suggestions for 30 minutes
    return result;
  } catch {
    return [];
  }
}

/**
 * Proxy a subtitle file (SRT/VTT) from hakunaymatata.com with CORS headers.
 * Called with ?action=subtitle&url=<encoded subtitle url>
 */
async function handleSubtitleProxy(subtitleUrl, res) {
  try {
    const parsed = new URL(subtitleUrl);
    // Allowlist only the known subtitle CDN domains for security
    const allowed = ['hakunaymatata.com', 'aoneroom.com'];
    const isAllowed = allowed.some(d => parsed.hostname === d || parsed.hostname.endsWith('.' + d));
    if (!isAllowed) {
      res.status(403).json({ ok: false, error: 'Domain not allowed for subtitle proxy.' });
      return;
    }

    const upstream = await fetch(subtitleUrl, {
      headers: {
        'Referer': 'https://movie-box.co/',
        'User-Agent': SUBTITLE_USER_AGENT,
        'Accept': '*/*',
        'Origin': 'https://movie-box.co',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!upstream.ok) {
      res.status(upstream.status).json({ ok: false, error: `Upstream ${upstream.status}` });
      return;
    }

    const text = await upstream.text();
    // Strip UTF-8 BOM if present
    const cleanedText = text.replace(/^\ufeff/, '');
    const isVtt = subtitleUrl.includes('.vtt') || cleanedText.trim().startsWith('WEBVTT');

    // Convert SRT → WebVTT if needed
    let vtt = cleanedText;
    if (!isVtt) {
      const lines = cleanedText.split(/\r?\n/);
      const convertedLines = lines.map(line => {
        if (line.includes('-->')) {
          return line.replace(/,/g, '.');
        }
        return line;
      });
      vtt = 'WEBVTT\n\n' + convertedLines.join('\n');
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

// ─── MPD Proxy ────────────────────────────────────────────────────────────────
// Fetches the DASH manifest and rewrites relative segment URLs to absolute
// signed URLs so the browser can fetch them without needing CloudFront cookies.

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
      if (key === 'CloudFront-Policy') params['Policy'] = val;
      else if (key === 'CloudFront-Signature') params['Signature'] = val;
      else if (key === 'CloudFront-Key-Pair-Id') params['Key-Pair-Id'] = val;
    });
  }
  const qs = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return { qs };
}

/**
 * Decodes the sign cookie from base64 (new encoding) or returns as-is (legacy).
 * The sign cookie is base64-encoded in the proxy URL to prevent semicolons (;)
 * from being misinterpreted as query string delimiters by some parsers.
 */
function decodeSignCookie(rawSign) {
  if (!rawSign) return '';
  // If it looks like a raw CloudFront cookie, return as-is (legacy support)
  if (rawSign.includes('CloudFront') || rawSign.includes(';')) return rawSign;
  // Otherwise try to decode from base64
  try {
    const decoded = Buffer.from(rawSign, 'base64').toString('utf8');
    if (decoded.includes('CloudFront') || decoded.includes(';')) {
      return decoded;
    }
  } catch (_) {}
  return rawSign;
}

async function handleMpdProxy(baseUrl, mpdUrl, signCookie, exp, token, res) {
  try {
    // ── Handle h5-api.aoneroom.com/playstream.mpd URLs ─────────────────────
    // These wrap the actual CDN URL inside a URL-safe base64-encoded JSON `q` param.
    // Format: https://h5-api.aoneroom.com/playstream.mpd?q=<base64_json>
    // where JSON = { url: "https://sacdn.hakunaymatata.com/dash/.../index.mpd?Policy=...&Signature=...&Key-Pair-Id=...", format: "DASH", ct: <ts> }
    let resolvedMpdUrl = mpdUrl;
    try {
      const mpdParsed = new URL(mpdUrl);
      if (mpdParsed.hostname === 'h5-api.aoneroom.com' && mpdParsed.pathname.includes('playstream.mpd')) {
        const qParam = mpdParsed.searchParams.get('q');
        if (qParam) {
          // URL-safe base64 → standard base64
          const qStd = qParam.replace(/-/g, '+').replace(/_/g, '/');
          const padding = (4 - (qStd.length % 4)) % 4;
          const qDecoded = Buffer.from(qStd + '='.repeat(padding), 'base64').toString('utf-8');
          const qSanitized = qDecoded
            .replace(/\\u0026/gi, '&')
            .replace(/\\&/g, '&')
            .replace(/\\u002/gi, '&') // handle truncated unicode
            .replace(/\\/g, '');      // strip all remaining backslashes to avoid JSON parse crashes
          const qData = JSON.parse(qSanitized);
          if (qData.url) {
            console.log('[MPD Proxy] Detected h5-api wrapper. Resolving real CDN URL:', qData.url.substring(0, 100));
            resolvedMpdUrl = qData.url.replace(/xu0026/gi, '&').replace(/\\u0026/g, '&').replace(/&amp;/g, '&');
          }
        }
      }
    } catch (parseErr) {
      console.warn('[MPD Proxy] Failed to parse h5-api wrapper URL:', parseErr.message);
    }

    const { qs } = parseCloudfrontSignCookie(signCookie);

    // For the resolved CDN URL, the CloudFront params are already embedded in the URL query string.
    // Only append separate sign cookie params if there are no CloudFront params already in the URL.
    let signedMpdUrl = resolvedMpdUrl;
    const alreadyHasCloudFront = resolvedMpdUrl.includes('Policy=') || resolvedMpdUrl.includes('Signature=');
    if (qs && !alreadyHasCloudFront) {
      const sep = resolvedMpdUrl.includes('?') ? '&' : '?';
      signedMpdUrl = `${resolvedMpdUrl}${sep}${qs}`;
    }

    console.log('[MPD Proxy] Fetching from upstream:', signedMpdUrl.substring(0, 150));

    const fetchOpts = {
      headers: {
        'Referer': 'https://movie-box.co/',
        'User-Agent': SUBTITLE_USER_AGENT,
        'Accept': '*/*',
        'Origin': 'https://movie-box.co',
      },
      signal: AbortSignal.timeout(8000),
    };
    if (proxyDispatcher) {
      fetchOpts.dispatcher = proxyDispatcher;
    }

    const upstream = await fetch(signedMpdUrl, fetchOpts);

    console.log('[MPD Proxy] Upstream status:', upstream.status);

    if (!upstream.ok) {
      res.status(upstream.status).json({ ok: false, error: `Upstream MPD ${upstream.status}` });
      return;
    }

    let xml = await upstream.text();
    console.log('[MPD Proxy] Got XML, length:', xml.length);

    // Base URL for resolving relative segment paths — use the resolved CDN URL, not the h5-api wrapper
    const mpdBase = resolvedMpdUrl.substring(0, resolvedMpdUrl.lastIndexOf('/') + 1);

    // Remove BaseURL tags to force dash.js to use absolute proxy paths
    xml = xml.replace(/<BaseURL>[^<]+<\/BaseURL>/g, '');

    // Generate signature for segment action (single signature for mpdBase folder)
    const segToken = generateStreamSignature('segment', mpdBase, signCookie || '', exp);
    // Base64-encode sign cookie for safe transport in URLs (avoids semicolons being misparse)
    const segSignEncoded = signCookie ? Buffer.from(signCookie).toString('base64') : '';

    // Rewrite SegmentTemplate initialization and media attributes to use the local segment proxy
    xml = xml.replace(
      /\b(initialization|media)="([^"]+)"/g,
      (match, attr, tpl) => {
        const absUrl = /^https?:\/\//i.test(tpl) ? tpl : `${mpdBase}${tpl}`;
        const segBase = absUrl.substring(0, absUrl.lastIndexOf('/') + 1);
        const segToken = generateStreamSignature('segment', segBase, signCookie || '', exp);
        let proxyUrl = `${baseUrl}/api/cinephile?action=segment&url=${encodeURIComponent(absUrl)}` +
          (segSignEncoded ? `&sign=${encodeURIComponent(segSignEncoded)}` : '') +
          `&exp=${exp}&token=${segToken}`;

        // Restore dash.js placeholder patterns (like $Number%05d$) and XML escape ampersands
        proxyUrl = proxyUrl
          .replace(/%24/g, '$')
          .replace(/%25/g, '%')
          .replace(/&/g, '&amp;');
        return `${attr}="${proxyUrl}"`;
      }
    );

    console.log('[MPD Proxy] Final XML length:', xml.length);

    res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200);
    if (typeof res.send === 'function') {
      res.send(xml);
    } else {
      res.end(xml);
    }
  } catch (e) {
    console.error('[MPD Proxy] Error:', e);
    res.status(500).json({ ok: false, error: e.message });
  }
}

async function handleHlsProxy(baseUrl, hlsUrl, signCookie, exp, token, res) {
  try {
    const { qs } = parseCloudfrontSignCookie(signCookie);
    let signedHlsUrl = hlsUrl;
    if (qs) {
      const sep = hlsUrl.includes('?') ? '&' : '?';
      signedHlsUrl = `${hlsUrl}${sep}${qs}`;
    }

    console.log('[HLS Proxy] Fetching from upstream:', signedHlsUrl);

    const fetchOpts = {
      headers: {
        'Referer': 'https://movie-box.co/',
        'User-Agent': SUBTITLE_USER_AGENT,
        'Accept': '*/*',
        'Origin': 'https://movie-box.co',
      },
      signal: AbortSignal.timeout(8000),
    };
    if (proxyDispatcher) {
      fetchOpts.dispatcher = proxyDispatcher;
    }

    const upstream = await fetch(signedHlsUrl, fetchOpts);

    if (!upstream.ok) {
      res.status(upstream.status).json({ ok: false, error: `Upstream HLS ${upstream.status}` });
      return;
    }

    let manifest = await upstream.text();
    console.log('[HLS Proxy] Got manifest, length:', manifest.length);

    // Base URL for resolving relative paths
    const hlsBase = hlsUrl.substring(0, hlsUrl.lastIndexOf('/') + 1);

    // Base64-encode sign cookie for safe URL transport
    const hlsSignEncoded = signCookie ? Buffer.from(signCookie).toString('base64') : '';

    // Rewrite relative URLs inside the HLS manifest to absolute signed proxy URLs
    const lines = manifest.split('\n');
    const rewrittenLines = lines.map(line => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return line;

      // Resolve relative URL to absolute
      const absUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `${hlsBase}${trimmed}`;

      const isSubPlaylist = absUrl.toLowerCase().includes('.m3u8');
      if (isSubPlaylist) {
        const subToken = generateStreamSignature('hls', absUrl, signCookie || '', exp);
        return `${baseUrl}/api/cinephile?action=hls&url=${encodeURIComponent(absUrl)}` +
          (hlsSignEncoded ? `&sign=${encodeURIComponent(hlsSignEncoded)}` : '') +
          `&exp=${exp}&token=${subToken}`;
      }

      const segBase = absUrl.substring(0, absUrl.lastIndexOf('/') + 1);
      const segToken = generateStreamSignature('segment', segBase, signCookie || '', exp);
      return `${baseUrl}/api/cinephile?action=segment&url=${encodeURIComponent(absUrl)}` +
        (hlsSignEncoded ? `&sign=${encodeURIComponent(hlsSignEncoded)}` : '') +
        `&exp=${exp}&token=${segToken}`;
    });

    const finalManifest = rewrittenLines.join('\n');

    res.setHeader('Content-Type', 'application/x-mpegURL; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200);
    if (typeof res.send === 'function') {
      res.send(finalManifest);
    } else {
      res.end(finalManifest);
    }
  } catch (e) {
    console.error('[HLS Proxy] Error:', e);
    res.status(500).json({ ok: false, error: e.message });
  }
}

async function handleSegmentProxy(segmentUrl, signCookie, req, res) {
  const controller = new AbortController();
  const abortTimeout = setTimeout(() => controller.abort(), 15000); // 15s timeout for segments
  const cleanup = () => {
    clearTimeout(abortTimeout);
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  req.on('close', cleanup);

  try {
    const { qs } = parseCloudfrontSignCookie(signCookie);
    let signedUrl = segmentUrl;
    if (qs) {
      const sep = segmentUrl.includes('?') ? '&' : '?';
      signedUrl = `${segmentUrl}${sep}${qs}`;
    }

    console.log('[Segment Proxy] Streaming segment:', signedUrl);

    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept': '*/*',
      'Referer': 'https://movie-box.co/',
      'Origin': 'https://movie-box.co',
    };

    const fetchOpts = {
      method: 'GET',
      headers,
      signal: controller.signal,
    };

    // Aoneroom/Hakunaymatata CDN signed URLs are IP-locked to the proxy IP.
    // We MUST use the proxy dispatcher to fetch these segments successfully.
    if (proxyDispatcher) {
      fetchOpts.dispatcher = proxyDispatcher;
    }

    let upstreamRes;
    try {
      upstreamRes = await fetch(signedUrl, fetchOpts);
    } catch (e) {
      // If proxy dispatcher fails, try without it (direct)
      if (fetchOpts.dispatcher) {
        console.log('[Segment Proxy] Proxy fetch failed. Retrying direct...');
        const directOpts = { ...fetchOpts };
        delete directOpts.dispatcher;
        upstreamRes = await fetch(signedUrl, directOpts);
      } else {
        throw e;
      }
    }
    
    if (!upstreamRes.ok) {
      // Last resort: try direct if we used proxy and got error
      if (fetchOpts.dispatcher) {
        console.warn(`[Segment Proxy] Proxy returned ${upstreamRes.status}. Retrying direct...`);
        try {
          const directOpts = { ...fetchOpts };
          delete directOpts.dispatcher;
          const directRes = await fetch(signedUrl, directOpts);
          if (directRes.ok) {
            upstreamRes = directRes;
          } else {
            console.warn(`[Segment Proxy] Direct also returned ${directRes.status} for ${signedUrl}`);
            res.status(directRes.status).end();
            req.off('close', cleanup);
            clearTimeout(abortTimeout);
            return;
          }
        } catch (directErr) {
          console.error(`[Segment Proxy] Direct fallback also failed: ${directErr.message}`);
          res.status(502).end();
          req.off('close', cleanup);
          clearTimeout(abortTimeout);
          return;
        }
      } else {
        console.warn(`[Segment Proxy] Upstream returned status ${upstreamRes.status} for ${signedUrl}`);
        res.status(upstreamRes.status).end();
        req.off('close', cleanup);
        clearTimeout(abortTimeout);
        return;
      }
    }

    // Set segment content headers
    res.writeHead(upstreamRes.status, {
      'Content-Type': upstreamRes.headers.get('content-type') || 'video/MP2T',
      'Content-Length': upstreamRes.headers.get('content-length'),
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=86400', // Cache segments for 1 day
    });

    if (upstreamRes.body) {
      if (typeof upstreamRes.body[Symbol.asyncIterator] === 'function') {
        for await (const chunk of upstreamRes.body) {
          res.write(chunk);
        }
      } else {
        const reader = upstreamRes.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(value);
        }
      }
    }
    res.end();
    req.off('close', cleanup);
    clearTimeout(abortTimeout);
  } catch (e) {
    console.error('[Segment Proxy] Error:', e);
    if (!res.headersSent) {
      res.status(500).end();
    }
    req.off('close', cleanup);
    clearTimeout(abortTimeout);
  }
}

// ─── KissKH stream extractor ─────────────────────────────────────────────────
// kisskh resource URLs look like: https://kisskh.co//3967834-480P
// We need to:
// 1. Hit kisskh.do homepage to get a Cloudflare sid cookie
// 2. Solve the JS challenge redirect
// 3. Hit /api/DramaList/GetEpisodeStream?id=EPISODE_ID&captionType=1
// 4. Parse the JSON to get the HLS/MP4 stream URL

let kisskHSessionCookie = null; // { cookie, expiresAt }

async function resolveKissKHStream(kisskHUrl) {
  // Extract episode ID from: https://kisskh.co//3967834-480P
  const match = kisskHUrl.match(/\/\/?(\/?)([0-9]+)-/);
  const episodeId = match ? match[2] : null;
  if (!episodeId) throw new Error(`Cannot parse KissKH episode ID from: ${kisskHUrl}`);

  const base = 'https://kisskh.do';
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
  const fetchOpts = proxyDispatcher ? { dispatcher: proxyDispatcher } : {};

  // Reuse session cookie if valid (within 60 minutes)
  const now = Date.now();
  if (!kisskHSessionCookie || now > kisskHSessionCookie.expiresAt) {
    console.log('[KissKH] Fetching new session cookie...');
    // Step 1: homepage challenge
    const r1 = await fetch(base + '/', {
      ...fetchOpts,
      headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8' },
      signal: AbortSignal.timeout(15000),
    });
    const html1 = await r1.text();
    let cookieHeader = '';
    const setCookie1 = r1.headers.get('set-cookie');
    if (setCookie1) { const m = setCookie1.match(/sid=[^;]+/); if (m) cookieHeader = m[0]; }

    const jsMatch = html1.match(/window\.location\.replace\('([^']+)'\)/);
    if (jsMatch) {
      // Step 2: solve challenge
      const r2 = await fetch(jsMatch[1], {
        ...fetchOpts,
        headers: { 'User-Agent': UA, 'Referer': base + '/', 'Cookie': cookieHeader, 'Accept': 'text/html,*/*' },
        signal: AbortSignal.timeout(15000),
      });
      const setCookie2 = r2.headers.get('set-cookie');
      if (setCookie2) { const m = setCookie2.match(/sid=[^;]+/); if (m) cookieHeader = m[0]; }
    }
    kisskHSessionCookie = { cookie: cookieHeader, expiresAt: now + 55 * 60 * 1000 };
    console.log('[KissKH] Session cookie obtained:', cookieHeader);
  }

  const { cookie } = kisskHSessionCookie;

  // Step 3: fetch stream API
  const streamApiUrl = `${base}/api/DramaList/GetEpisodeStream?id=${episodeId}&captionType=1`;
  const r3 = await fetch(streamApiUrl, {
    ...fetchOpts,
    headers: {
      'User-Agent': UA,
      'Accept': 'application/json, text/plain, */*',
      'Referer': `${base}/`,
      'Origin': base,
      'Cookie': cookie,
    },
    signal: AbortSignal.timeout(15000),
  });

  const ct = r3.headers.get('content-type') || '';
  const body = await r3.text();

  // If challenge appears again, clear session and retry once
  if (!ct.includes('json') || body.trim().startsWith('<!')) {
    console.warn('[KissKH] Got HTML instead of JSON from stream API. Clearing session and retrying...');
    kisskHSessionCookie = null;
    // Avoid infinite recursion – just throw so caller can handle
    throw new Error('KissKH: stream API returned HTML (Cloudflare challenge). Retry needed.');
  }

  let data;
  try { data = JSON.parse(body); } catch(e) { throw new Error(`KissKH JSON parse error: ${e.message} body=${body.slice(0,200)}`); }

  // Response is: { value: "https://cdn.../video.m3u8", sub: [...] }
  const streamUrl = data?.value || data?.stream || data?.url;
  if (!streamUrl) throw new Error(`KissKH: no stream URL in response: ${JSON.stringify(data).slice(0, 200)}`);

  console.log('[KissKH] Resolved stream URL:', streamUrl.slice(0, 100));
  return { url: streamUrl, isHLS: streamUrl.includes('.m3u8') };
}

// ─── FzMovies stream extractor ────────────────────────────────────────────────
// fzmovies resource URLs look like: https://www.fzmovies.cms/tv-Show_1_1_1080P-.html/season-1/episode-1-r480P-264
// We rewrite .cms → .co, solve the JS challenge on homepage, then on video page

let fzMoviesSession = null; // { cookie, expiresAt }

async function resolveFzMoviesStream(videoUrl) {
  // Rewrite .cms → .co
  let targetUrl = videoUrl.replace('fzmovies.cms', 'fzmovies.co').replace('fzmovies.net', 'fzmovies.co');
  const base = 'https://www.fzmovies.co';
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
  const fetchOpts = proxyDispatcher ? { dispatcher: proxyDispatcher } : {};

  const now = Date.now();
  // Step 1: get homepage session if not cached
  if (!fzMoviesSession || now > fzMoviesSession.expiresAt) {
    console.log('[FzMovies] Fetching new session cookie...');
    const r1 = await fetch(base + '/', {
      ...fetchOpts,
      headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8' },
      signal: AbortSignal.timeout(15000),
    });
    const html1 = await r1.text();
    let cookieHeader = '';
    const sc1 = r1.headers.get('set-cookie');
    if (sc1) { const m = sc1.match(/sid=[^;]+/); if (m) cookieHeader = m[0]; }

    const m1 = html1.match(/window\.location\.replace\('([^']+)'\)/);
    if (m1) {
      const r2 = await fetch(m1[1], {
        ...fetchOpts,
        headers: { 'User-Agent': UA, 'Referer': base + '/', 'Cookie': cookieHeader, 'Accept': 'text/html,*/*' },
        signal: AbortSignal.timeout(15000),
      });
      const sc2 = r2.headers.get('set-cookie');
      if (sc2) { const m = sc2.match(/sid=[^;]+/); if (m) cookieHeader = m[0]; }
    }
    fzMoviesSession = { cookie: cookieHeader, expiresAt: now + 55 * 60 * 1000 };
    console.log('[FzMovies] Session cookie obtained:', cookieHeader);
  }

  let { cookie } = fzMoviesSession;

  // Step 2: fetch video page (may have its own challenge)
  const r3 = await fetch(targetUrl, {
    ...fetchOpts,
    headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*', 'Referer': base + '/', 'Cookie': cookie },
    signal: AbortSignal.timeout(15000),
  });
  let html3 = await r3.text();
  const sc3 = r3.headers.get('set-cookie');
  if (sc3) { const m = sc3.match(/sid=[^;]+/); if (m) cookie = m[0]; }

  const m3 = html3.match(/window\.location\.replace\('([^']+)'\)/);
  if (m3) {
    // Step 3: solve video page challenge
    const r4 = await fetch(m3[1], {
      ...fetchOpts,
      headers: { 'User-Agent': UA, 'Referer': targetUrl, 'Cookie': cookie, 'Accept': 'text/html,*/*' },
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
    const sc4 = r4.headers.get('set-cookie');
    if (sc4) { const m = sc4.match(/sid=[^;]+/); if (m) cookie = m[0]; }

    // r4 may be 302 → advertising redirect, or 200 with real page
    const loc = r4.headers.get('location');
    if (loc && !loc.includes('fzmovies')) {
      // This is an ad redirect — the actual file will be served from the URL itself with correct cookie
      // Try fetching the original targetUrl again but with the updated cookie
      console.log('[FzMovies] Got ad redirect from challenge. Retrying original URL with cookie...');
      const r5 = await fetch(targetUrl, {
        ...fetchOpts,
        headers: { 'User-Agent': UA, 'Accept': '*/*', 'Referer': base + '/', 'Cookie': cookie, 'Range': 'bytes=0-1023' },
        signal: AbortSignal.timeout(15000),
      });
      if (r5.ok || r5.status === 206) {
        const ct5 = r5.headers.get('content-type') || '';
        if (ct5.includes('video') || ct5.includes('octet')) {
          return { url: targetUrl, cookie, isHLS: false };
        }
      }
      // Still not working — fzmovies.co is fully broken for this content
      throw new Error(`FzMovies: video not accessible (status ${r5.status}). Domain may be down.`);
    }

    // r4 was 200 or a fzmovies redirect — let's try fetching targetUrl with the cookie
  }

  // Try direct fetch with cookie
  const rTest = await fetch(targetUrl, {
    ...fetchOpts,
    headers: { 'User-Agent': UA, 'Accept': '*/*', 'Referer': base + '/', 'Cookie': cookie, 'Range': 'bytes=0-1023' },
    signal: AbortSignal.timeout(15000),
  });

  if ((rTest.ok || rTest.status === 206)) {
    const ct = rTest.headers.get('content-type') || '';
    if (ct.includes('video') || ct.includes('octet') || ct.includes('mp4')) {
      console.log('[FzMovies] Direct video fetch successful! Content-Type:', ct);
      return { url: targetUrl, cookie, isHLS: false };
    }
  }

  throw new Error(`FzMovies: unable to resolve video stream for ${targetUrl} (status ${rTest.status}, content-type: ${rTest.headers.get('content-type')})`);
}

// ─── Video proxy ──────────────────────────────────────────────────────────────

async function handleVideoProxy(baseUrl, videoUrl, req, res) {
  const controller = new AbortController();
  const abortTimeout = setTimeout(() => controller.abort(), 600000); // 10m timeout for video chunks
  const cleanup = () => {
    clearTimeout(abortTimeout);
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  req.on('close', cleanup);

  try {
    let targetUrl = videoUrl;
    let extraHeaders = {};
    let resolvedForHLS = false;

    // ── KissKH source ────────────────────────────────────────────────────────
    if (targetUrl.includes('kisskh.co') || targetUrl.includes('kisskh.do')) {
      try {
        const result = await resolveKissKHStream(targetUrl);
        if (result.isHLS) {
          // Return a 302 redirect to an HLS proxy action so the player can handle it
          const exp = Date.now() + 6 * 60 * 60 * 1000;
          const token = generateStreamSignature('hls', result.url, '', exp);
          const hlsProxyUrl = `${baseUrl}/api/cinephile?action=hls&url=${encodeURIComponent(result.url)}&exp=${exp}&token=${token}`;
          res.writeHead(302, { 'Location': hlsProxyUrl, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
          res.end();
          req.removeListener('close', cleanup);
          clearTimeout(abortTimeout);
          return;
        }
        // MP4 direct link
        targetUrl = result.url;
      } catch (e) {
        console.error('[Video Proxy] KissKH resolution failed:', e.message);
        // Fall through to attempt direct fetch anyway
      }
    }

    // ── FzMovies source ──────────────────────────────────────────────────────
    else if (targetUrl.includes('fzmovies.cms') || targetUrl.includes('fzmovies.net') || targetUrl.includes('fzmovies.co')) {
      try {
        const result = await resolveFzMoviesStream(targetUrl);
        targetUrl = result.url;
        if (result.cookie) extraHeaders['Cookie'] = result.cookie;
      } catch (e) {
        console.error('[Video Proxy] FzMovies resolution failed:', e.message);
        // Fall through to attempt direct fetch (likely fail but no harm)
        if (targetUrl.includes('fzmovies.cms')) targetUrl = targetUrl.replace('fzmovies.cms', 'fzmovies.co');
        if (targetUrl.includes('fzmovies.net')) targetUrl = targetUrl.replace('fzmovies.net', 'fzmovies.co');
      }
    }

    console.log('[Video Proxy] Proxying target URL:', targetUrl);

    // Forward the Range header from client if available
    let refererBase = 'https://movie-box.co';
    if (targetUrl.includes('kisskh') || targetUrl.includes('kisskh.do')) {
      refererBase = 'https://kisskh.do';
    } else if (targetUrl.includes('fzmovies.cms') || targetUrl.includes('fzmovies.net') || targetUrl.includes('fzmovies.co')) {
      refererBase = 'https://fzmovies.co';
    }
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept': '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Referer': refererBase + '/',
      'Origin': refererBase,
      ...extraHeaders,
    };

    if (req.headers && req.headers['range']) {
      headers['Range'] = req.headers['range'];
      console.log(`[Video Proxy] Forwarding Range header: ${req.headers['range']}`);
    }

    const fetchOpts = {
      method: 'GET',
      headers,
      signal: controller.signal,
    };

    // For aoneroom/hakunaymatata CDN, the signed URLs are IP-locked to the
    // residential proxy IP that originally fetched the token. So we MUST use
    // the proxy dispatcher to successfully fetch these video segments.
    const isAoneroomOrHakuna = targetUrl.includes('aoneroom.com') || targetUrl.includes('hakunaymatata.com') || targetUrl.includes('hkm2.com');
    const isMp4 = targetUrl.toLowerCase().includes('.mp4');
    if (proxyDispatcher && !isMp4) {
      fetchOpts.dispatcher = proxyDispatcher;
    } else if (!fetchOpts.dispatcher) {
      fetchOpts.dispatcher = directAgent;
    }

    let upstreamRes;
    try {
      upstreamRes = await fetch(targetUrl, fetchOpts);
    } catch (e) {
      // If proxy dispatcher fails, try without it (direct)
      if (fetchOpts.dispatcher) {
        console.log('[Video Proxy] Proxy dispatcher fetch failed. Retrying direct...');
        const directOpts = { ...fetchOpts };
        delete directOpts.dispatcher;
        upstreamRes = await fetch(targetUrl, directOpts);
      } else {
        throw e;
      }
    }
    
    console.log(`[Video Proxy] Upstream responded with status ${upstreamRes.status}`);

    // If upstream returns 403 and we haven't tried direct yet, do 302 redirect as last resort
    if (!upstreamRes.ok && upstreamRes.status !== 206) {
      if (isAoneroomOrHakuna && fetchOpts.dispatcher) {
        // Try direct fetch as last resort for CDN URLs
        console.warn(`[Video Proxy] Proxy fetch returned ${upstreamRes.status}. Trying direct fetch...`);
        try {
          const directOpts = { ...fetchOpts };
          delete directOpts.dispatcher;
          upstreamRes = await fetch(targetUrl, directOpts);
          if (upstreamRes.ok || upstreamRes.status === 206) {
            // direct worked, continue below
          } else {
            throw new Error(`Direct also failed: ${upstreamRes.status}`);
          }
        } catch (directErr) {
          console.warn(`[Video Proxy] Direct fetch also failed: ${directErr.message}. Falling back to 302 redirect.`);
          res.writeHead(302, { 'Location': targetUrl, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
          res.end();
          req.removeListener('close', cleanup);
          clearTimeout(abortTimeout);
          return;
        }
      } else {
        console.warn(`[Video Proxy] Upstream returned error status ${upstreamRes.status}. Falling back to 302 redirect.`);
        res.writeHead(302, { 'Location': targetUrl, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
        res.end();
        req.removeListener('close', cleanup);
        clearTimeout(abortTimeout);
        return;
      }
    }

    // Copy important headers from upstream response
    const copyHeaders = [
      'content-type',
      'content-length',
      'content-range',
      'accept-ranges',
      'cache-control',
      'content-disposition'
    ];

    const responseHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Range',
      'Accept-Ranges': 'bytes',  // Always tell browser this stream supports seeking
    };

    copyHeaders.forEach(h => {
      const val = upstreamRes.headers.get(h);
      if (val) responseHeaders[h] = val;
    });

    res.writeHead(upstreamRes.status, responseHeaders);

    // Stream body — check writableEnded before each chunk so client disconnect
    // (e.g. user seeks, browser abandons old connection) doesn't crash the server
    if (upstreamRes.body) {
      try {
        if (typeof upstreamRes.body[Symbol.asyncIterator] === 'function') {
          for await (const chunk of upstreamRes.body) {
            if (res.writableEnded || controller.signal.aborted) break;
            try { res.write(chunk); } catch { break; }
          }
        } else {
          const reader = upstreamRes.body.getReader();
          while (true) {
            if (res.writableEnded || controller.signal.aborted) { reader.cancel(); break; }
            const { done, value } = await reader.read();
            if (done) break;
            try { res.write(value); } catch { reader.cancel(); break; }
          }
        }
      } catch (streamErr) {
        // Client disconnected or aborted — normal during seeking, not an error
        if (!String(streamErr).includes('AbortError') && !String(streamErr).includes('aborted')) {
          console.error('[Video Proxy] Stream error:', streamErr.message);
        }
      }
    }
    if (!res.writableEnded) res.end();
    req.removeListener('close', cleanup);
    clearTimeout(abortTimeout);
  } catch (e) {
    console.error('[Video Proxy] Error:', e);
    // Fallback to error response only if headers not sent yet
    try {
      if (!res.headersSent && !res.writableEnded) {
        res.status(502).json({ ok: false, error: `Video proxy error: ${e.message}` });
      }
    } catch (_) {}
    req.removeListener('close', cleanup);
    clearTimeout(abortTimeout);
  }
}

async function handleProxyClient(req, res) {
  try {
    // URL and signed headers come in the POST body to avoid browser header pollution
    const body = req.body || {};
    const targetUrl = body.url;
    const signedHeaders = body.headers || {};

    if (!targetUrl) {
      return res.status(400).json({ ok: false, error: 'Missing url in body' });
    }

    // Explicitly set Accept-Encoding so AOneRoom does not 406.
    // Node.js fetch auto-adds it anyway, but Cloudflare Workers respects explicit headers.
    // Both runtimes auto-decompress gzip/brotli, so we strip Content-Encoding from
    // the response to prevent the browser from attempting a second decompression.
    const cleanHeaders = { ...signedHeaders };
    cleanHeaders['Accept-Encoding'] = 'gzip, deflate, br';

    let requestUrl = targetUrl;
    // Only use CF_PROXIES/Cloudflare Workers for video segments and streams, NOT for API endpoints
    const isApi = targetUrl.includes('/wefeed-');
    const activeProxy = isApi ? null : getNextProxy();
    if (activeProxy) {
      const u = new URL(targetUrl);
      requestUrl = `${activeProxy.replace(/\/$/, '')}${u.pathname}${u.search}`;
      cleanHeaders['X-Target-Host'] = u.origin;
    }

    const fetchOpts = {
      method: 'GET',
      headers: cleanHeaders,
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    };
    if (proxyDispatcher && !activeProxy) {
      fetchOpts.dispatcher = proxyDispatcher;
    }

    const response = await fetch(requestUrl, fetchOpts);

    // Pass through redirect status codes
    if (response.status === 301 || response.status === 302 || response.status === 307 || response.status === 308) {
      const location = response.headers.get('Location');
      res.writeHead(response.status, {
        'Location': location,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store'
      });
      res.end();
      return;
    }

    // Strip encoding/hop-by-hop headers — Node fetch already decompresses the body,
    // so forwarding Content-Encoding would cause browser to attempt double-decompress.
    const STRIP_HEADERS = new Set([
      'content-encoding',
      'transfer-encoding',
      'access-control-allow-origin',
      'access-control-allow-methods',
      'access-control-allow-headers',
    ]);

    const resHeaders = {};
    for (const [key, value] of response.headers.entries()) {
      if (!STRIP_HEADERS.has(key.toLowerCase())) {
        resHeaders[key] = value;
      }
    }
    resHeaders['Access-Control-Allow-Origin'] = '*';
    resHeaders['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    resHeaders['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
    resHeaders['Content-Type'] = response.headers.get('content-type') || 'application/json';

    res.writeHead(response.status, resHeaders);

    // response.arrayBuffer() returns already-decompressed bytes (Node fetch handles gzip/brotli)
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    res.end(buffer);
  } catch (e) {
    console.error('[Proxy Client Error]:', e);
    if (!res.headersSent) {
      res.status(502).json({ ok: false, error: e.message });
    }
  }
}

async function handleTranscode(url, req, res) {
  res.status(500).json({ ok: false, error: 'Real-time transcoding is not supported on this platform.' });
}

// ─── Vercel handler ───────────────────────────────────────────────────────────

export default async function handler(req, res) {
  // CORS – allow all origins
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  const host = req.headers['x-forwarded-host'] || req.headers.host || 'cinephile1.vercel.app';
  const isLocal = host.includes('localhost') || host.includes('127.0.0.1');
  const proto = req.headers['x-forwarded-proto'] || (isLocal ? 'http' : 'https');
  const baseUrl = `${proto}://${host}`;

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Ensure body is parsed for POST requests in custom server environments
  if (req.method === 'POST' && !req.body) {
    req.body = await new Promise((resolve) => {
      let bodyData = '';
      req.on('data', chunk => {
        bodyData += chunk;
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(bodyData));
        } catch (_) {
          resolve({});
        }
      });
    });
  }

  // IP-based Rate Limiting
  const getClientIp = (r) => {
    if (r.headers['cf-connecting-ip']) return r.headers['cf-connecting-ip'];
    const forwardedFor = r.headers['x-forwarded-for'];
    if (forwardedFor) {
      const ips = forwardedFor.split(',').map(ipStr => ipStr.trim());
      if (ips[0]) return ips[0];
    }
    return r.socket?.remoteAddress || r.connection?.remoteAddress || 'unknown';
  };
  const ip = getClientIp(req);
  globalThis.currentClientIp = ip;
  if (isRateLimited(ip)) {
    console.warn(`[Security] Rate limit exceeded for IP: ${ip}`);
    return res.status(429).json({ error: 'Too many requests. Please try again later.' });
  }

  // Bot & Web Crawler Protection
  const ua = (req.headers['user-agent'] || '').toLowerCase();
  const isSearchBot = /googlebot|bingbot|duckduckbot|yandex|baiduspider|sogou|exabot/i.test(ua);
  const isGeneralBot = /bot|spider|crawler|scrape|ahrefs|semrush|bytespider|curl|wget|python|node|axios/i.test(ua);

  const action = req.query.action || '';
  const isPublicAction = ['home', 'tabcontent', 'detail', 'search', 'suggest', 'season_info', 'playinfo', 'captions', 'get_token'].includes(action);
  const isProxyAction = ['hls', 'mpd', 'segment', 'video', 'subtitle', 'transcode'].includes(action);

  if (!isPublicAction && (isSearchBot || isGeneralBot)) {
    console.warn(`[Security] Blocking bot request from UA: ${ua} for non-public action: ${action}`);
    return res.status(403).json({ error: 'Access denied: Bots and crawlers are not allowed.' });
  }

  // Security Referrer / Origin Check
  const origin = req.headers.origin || '';
  const referer = req.headers.referer || '';

  const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map(s => s.trim().toLowerCase())
    : [];

  const isAllowedHost = (urlStr, type) => {
    if (!urlStr) return true; // Allow empty headers
    try {
      const urlWithProto = urlStr.startsWith('http') ? urlStr : `https://${urlStr}`;
      const parsed = new URL(urlWithProto);
      const hostname = parsed.hostname;

      // Check custom allowed origins from env
      if (ALLOWED_ORIGINS.some(origin => hostname === origin || hostname.endsWith('.' + origin))) {
        return true;
      }

      const isLocal = (
        hostname === 'localhost' ||
        hostname === '127.0.0.1' ||
        hostname === '::1' ||
        hostname.startsWith('192.168.') ||
        hostname.startsWith('10.') ||
        hostname.startsWith('172.')
      );

      const allowed = (
        isLocal ||
        hostname === 'cinephile1.vercel.app' ||
        hostname.endsWith('.vercel.app') ||
        hostname.endsWith('.pages.dev') ||
        hostname === 'cinephile.live' ||
        hostname.endsWith('.cinephile.live') ||
        hostname === 'cinephile.app' ||
        hostname.endsWith('.cinephile.app') ||
        hostname === 'netfilm.world' ||
        hostname.endsWith('.netfilm.world')
      );
      return allowed;
    } catch (e) {
      console.warn(`[Security] isAllowedHost error parsing ${type}: ${urlStr}`, e);
      return false;
    }
  };

  if (!isPublicAction && !isProxyAction && (!isAllowedHost(origin, 'origin') || !isAllowedHost(referer, 'referer'))) {
    console.warn(`[Security] Blocked unauthorized request. Origin: ${origin}, Referer: ${referer}`);
    return res.status(403).json({ error: 'Access Denied: Unauthorized origin or referrer.' });
  }

  const { q, id, type, se, ep, rid, tabId, slug, subjectId: subjectIdParam, mobile } = req.query;

  try {
    let result;
    switch (action) {
      case 'sign_headers': {
        const { path: reqPath, qs, includePlayMode } = req.query;
        if (!reqPath) return res.status(400).json({ error: 'Missing path' });
        
        const decodedPath = decodeURIComponent(reqPath);
        const decodedQs = qs ? decodeURIComponent(qs) : '';
        const pathAndQuery = decodedQs ? `${decodedPath}?${decodedQs}` : decodedPath;
        
        const targetHost = HOST_POOL[activeHostIndex];
        const url = `${targetHost}${pathAndQuery}`;
        
        const headers = buildSignedHeaders(
          'GET', 
          url, 
          'application/json', 
          'application/json', 
          null, 
          includePlayMode === 'true'
        );
        
        return res.status(200).json({
          ok: true,
          data: {
            url,
            headers
          }
        });
      }

      case 'sign_playinfo': {
        const { raw } = req.body;
        if (!raw) return res.status(400).json({ error: 'Missing raw data' });
        const result = shapePlayInfo(raw, baseUrl);
        return res.status(200).json({ ok: true, data: result });
      }

      case 'sign_resources': {
        const { raw } = req.body;
        if (!raw) return res.status(400).json({ error: 'Missing raw data' });
        const result = shapeResources(raw, baseUrl);
        return res.status(200).json({ ok: true, data: result });
      }
      case 'home':
        res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=1800, stale-while-revalidate=86400');
        result = await handleHome();
        break;

      case 'tabcontent':
        res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=1800, stale-while-revalidate=86400');
        result = await handleTabContent(tabId ?? '0');
        break;

      case 'detail':
        res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
        if (!slug && !subjectIdParam) return res.status(400).json({ error: 'Missing slug or subjectId' });
        result = await handleDetail(slug ?? '', subjectIdParam ?? null);
        break;

      case 'suggest':
        res.setHeader('Cache-Control', 'public, max-age=600, s-maxage=1800, stale-while-revalidate=86400');
        if (!q) return res.status(400).json({ error: 'Missing q' });
        result = await handleSuggest(q);
        break;

      case 'get_token':
        res.setHeader('Cache-Control', 'no-store, no-cache');
        {
          const tokenVal = await getOrFetchMobileToken().catch(() => null);
          return res.json({ ok: true, token: tokenVal });
        }

      case 'yt_stats': {
        res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=86400');
        try {
          const ytRes = await fetch('https://www.youtube.com/@Muntazir-Ali', {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              'Accept-Language': 'en-US,en;q=0.9',
            },
            signal: AbortSignal.timeout(6000),
          });
          const html = await ytRes.text();
          const match = html.match(/"userInteractionCount":\s*"(\d+)"/);
          const count = match ? Number(match[1]) : 4980;
          let formatted = '4.98K subscribers';
          if (count >= 1000000) {
            formatted = `${(count / 1000000).toFixed(2).replace(/\.00$/, '').replace(/(\.[1-9])0$/, '$1')}M subscribers`;
          } else if (count >= 1000) {
            formatted = `${(count / 1000).toFixed(2).replace(/\.00$/, '').replace(/(\.[1-9])0$/, '$1')}K subscribers`;
          } else {
            formatted = `${count} subscribers`;
          }
          return res.status(200).json({ ok: true, count, formatted });
        } catch {
          return res.status(200).json({ ok: true, count: 3260, formatted: '3.26K subscribers' });
        }
      }

      case 'search':
        // No CDN/edge caching for search — results are query-specific and must be fresh.
        // Client-side sessionStorage in cinephileCache.js provides 60-minute deduplication.
        // s-maxage=1800 was causing Cloudflare to cache stale/error responses for 30 min for all users.
        res.setHeader('Cache-Control', 'no-store, no-cache');
        if (!q) return res.status(400).json({ error: 'Missing q' });
        result = await Promise.race([
          handleSearch(q, type ?? 'all'),
          new Promise((resolve) => setTimeout(() => resolve([]), 8000)),
        ]);
        if (Array.isArray(result) && result.length === 0) {
          const edgeSearch = await getSignedSearchRequest(q, type ?? 'all').catch(() => null);
          return res.json({ ok: true, data: [], edgeSearch });
        }
        break;

      case 'resources':
        res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
        if (!id) return res.status(400).json({ error: 'Missing id' });
        result = await handleResources(baseUrl, id, Number(se ?? 0), Number(ep ?? 0));
        break;

      case 'season_info':
        res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
        if (!id) return res.status(400).json({ error: 'Missing id' });
        result = await apiRequest('/wefeed-mobile-bff/subject-api/season-info', { params: { subjectId: id } });
        break;

      case 'playinfo':
        res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=7200');
        if (!id) return res.status(400).json({ error: 'Missing id' });
        result = await handlePlayInfo(baseUrl, id, Number(se ?? 0), Number(ep ?? 0), slug, mobile === 'true');
        break;

      case 'captions':
        if (!id || !rid) return res.status(400).json({ error: 'Missing id or rid' });
        result = await handleCaptions(baseUrl, id, rid);
        break;

      case 'subtitle': {
        const { url: subUrl, exp, token } = req.query;
        if (!subUrl) return res.status(400).json({ error: 'Missing url' });
        if (!verifyStreamSignature('subtitle', decodeURIComponent(subUrl), '', exp, token)) {
          return res.status(403).json({ error: 'Forbidden: Invalid or expired token.' });
        }
        await handleSubtitleProxy(decodeURIComponent(subUrl), res);
        return;
      }

      case 'mpd': {
        const { url: mpdUrl, sign, exp, token } = req.query;
        if (!mpdUrl) return res.status(400).json({ error: 'Missing url' });
        const mpdSign = decodeSignCookie(sign ? decodeURIComponent(sign) : '');
        if (!verifyStreamSignature('mpd', decodeURIComponent(mpdUrl), mpdSign, exp, token)) {
          return res.status(403).json({ error: 'Forbidden: Invalid or expired token.' });
        }
        await handleMpdProxy(baseUrl, decodeURIComponent(mpdUrl), mpdSign, exp, token, res);
        return;
      }

      case 'hls': {
        const { url: hlsUrl, sign, exp, token } = req.query;
        if (!hlsUrl) return res.status(400).json({ error: 'Missing url' });
        const hlsSign = decodeSignCookie(sign ? decodeURIComponent(sign) : '');
        if (!verifyStreamSignature('hls', decodeURIComponent(hlsUrl), hlsSign, exp, token)) {
          return res.status(403).json({ error: 'Forbidden: Invalid or expired token.' });
        }
        await handleHlsProxy(baseUrl, decodeURIComponent(hlsUrl), hlsSign, exp, token, res);
        return;
      }

      case 'segment': {
        const { url: segUrl, sign, exp, token } = req.query;
        if (!segUrl) return res.status(400).json({ error: 'Missing url' });
        const segSign = decodeSignCookie(sign ? decodeURIComponent(sign) : '');
        if (!verifyStreamSignature('segment', decodeURIComponent(segUrl), segSign, exp, token)) {
          return res.status(403).json({ error: 'Forbidden: Invalid or expired token.' });
        }
        await handleSegmentProxy(decodeURIComponent(segUrl), segSign, req, res);
        return;
      }

      case 'video': {
        const { url: videoUrl, exp, token } = req.query;
        if (!videoUrl) return res.status(400).json({ error: 'Missing url' });
        if (!verifyStreamSignature('video', decodeURIComponent(videoUrl), '', exp, token)) {
          return res.status(403).json({ error: 'Forbidden: Invalid or expired token.' });
        }
        await handleVideoProxy(baseUrl, decodeURIComponent(videoUrl), req, res);
        return;
      }

      case 'transcode': {
        const { url: streamUrl, exp, token } = req.query;
        if (!streamUrl) return res.status(400).json({ error: 'Missing url' });
        if (!verifyStreamSignature('transcode', decodeURIComponent(streamUrl), '', exp, token)) {
          return res.status(403).json({ error: 'Forbidden: Invalid or expired token.' });
        }
        await handleTranscode(decodeURIComponent(streamUrl), req, res);
        return;
      }

      case 'proxy_client': {
        await handleProxyClient(req, res);
        return;
      }

      default:
        return res.status(400).json({ error: `Unknown action: ${action}` });
    }

    return res.status(200).json({ ok: true, data: result });
  } catch (err) {
    console.error('[cinephile api]', err);
    return res.status(500).json({ ok: false, error: err.message });
  }
}
