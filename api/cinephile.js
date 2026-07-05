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

// ─── Security Signature & Rate Limiting constants/helpers ─────────────────────
const STREAM_SIGN_SECRET = process.env.STREAM_SIGN_SECRET || 'cinephile_default_secure_stream_signature_secret_key_12345';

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

// ─── Constants (sourced from cinephile_api v3/constants.py + v3/urls.py) ──────

const HOST_POOL = [
  'https://api3.aoneroom.com',
  'https://api6.aoneroom.com',
  'https://api.in' + 'movie' + 'box.com',
  'https://api5.aoneroom.com',
  'https://api4.aoneroom.com',
  'https://api.aoneroom.com',
];

let activeHostIndex = 0;
let isServerIpBlocked = false;

// Outgoing request proxies (for bypassing Cloud VM IP blocking on TV/Anime content)
const CF_PROXIES = process.env.CF_PROXIES
  ? process.env.CF_PROXIES.split(',').map(p => p.trim()).filter(Boolean)
  : (process.env.CF_PROXY ? [process.env.CF_PROXY.trim()] : []);

const hasProxy = CF_PROXIES.length > 0;

let currentProxyIndex = CF_PROXIES.length > 0 ? Math.floor(Math.random() * CF_PROXIES.length) : 0;
function getNextProxy() {
  if (CF_PROXIES.length === 0) return null;
  const proxy = CF_PROXIES[currentProxyIndex];
  currentProxyIndex = (currentProxyIndex + 1) % CF_PROXIES.length;
  return proxy;
}

const PROXY_URL = process.env.PROXY_URL;
let proxyDispatcher = undefined;

if (PROXY_URL) {
  try {
    const { ProxyAgent } = await import('undici');
    proxyDispatcher = new ProxyAgent(PROXY_URL);
    console.log(`[Cinephile Backend] Configured outgoing HTTP proxy agent: ${PROXY_URL}`);
  } catch (err) {
    console.error(`[Cinephile Backend] Failed to initialize ProxyAgent: ${err.message}`);
  }
}
if (CF_PROXIES.length > 0) {
  console.log(`[Cinephile Backend] Configured ${CF_PROXIES.length} Cloudflare/Vercel Worker API proxies:`, CF_PROXIES);
}


// Base64-encoded HMAC-MD5 secret keys (from library source)
const SECRET_KEY_DEFAULT = '76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O';
const SECRET_KEY_ALT = 'Xqn2nnO41/L92o1iuXhSLHTbXvY4Z5ZZ62m8mSLA';

const SEARCH_PATH = '/wefeed-mobile-bff/subject-api/search';
const RESOURCE_PATH = '/wefeed-mobile-bff/subject-api/resource';
const PLAY_INFO_PATH = '/wefeed-mobile-bff/subject-api/play-info';
const EXT_CAPTIONS_PATH = '/wefeed-mobile-bff/subject-api/get-ext-captions';
const TAB_OPERATING_PATH = '/wefeed-mobile-bff/tab-operating';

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

// ─── Client-info / UA generator ──────────────────────────────────────────────

function randomChoice(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function randomHex(len) { return [...Array(len)].map(() => Math.floor(Math.random() * 16).toString(16)).join(''); }

// Stable cached values to avoid device ID / IP geolocation mismatch rate limits on upstream API
let cachedClientInfo = null;
let cachedMobileClientInfo = null;

function generateClientInfo() {
  if (cachedClientInfo) return cachedClientInfo;

  const timezone = 'Asia/Kolkata';
  const deviceId = 'f1e2d3c4b5a69788d9c0e1f2a3b4c5d6';

  // Web client info (for streaming endpoints)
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
    region: 'IN', // Stabilize to Indian region to avoid geoblocks on Indian content
    timezone,
    sp_code: '40401',
  });

  cachedClientInfo = { userAgent, clientInfo };
  return cachedClientInfo;
}

function generateMobileClientInfo() {
  if (cachedMobileClientInfo) return cachedMobileClientInfo;

  // Android mobile client info (required for tab-operating API)
  const timezone = 'Asia/Kolkata';
  const deviceId = 'a1b2c3d4e5f67890a1b2c3d4e5f67890';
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
    region: 'IN', // Stabilize to Indian region
    timezone,
    sp_code: '40401',
  });
  
  cachedMobileClientInfo = { userAgent, clientInfo };
  return cachedMobileClientInfo;
}

const SUBTITLE_USER_AGENT = 'com.community.oneroom/50020045 (Linux; U; Android 13; en_US; 22101316G; Build/TQ2A.230405.003; Cronet/135.0.7012.3)';

// ─── Signed header builder ────────────────────────────────────────────────────

function buildSignedHeaders(method, url, accept = 'application/json', contentType = 'application/json', body = null, includePlayMode = false, authToken = null, isMobile = false) {
  const ts = Date.now();
  const { userAgent, clientInfo } = isMobile ? generateMobileClientInfo() : generateClientInfo();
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

// ─── Host-pool HTTP helper ────────────────────────────────────────────────────

async function apiRequest(path, { method = 'GET', params = {}, json = null, includePlayMode = false, timeout = 8000 } = {}) {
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

      const tryFetch = async (useProxy = false) => {
        const activeProxy = useProxy ? getNextProxy() : null;
        if (activeProxy) {
          const isVercelProxy = activeProxy.includes('vercel.app');
          if (isVercelProxy) {
            const proxyEndpoint = `${activeProxy.replace(/\/$/, '')}/api/cinephile?action=proxy_client`;
            const requestHeaders = buildSignedHeaders(method, originalUrl, 'application/json', contentType, body, includePlayMode, token, true);
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), timeout);
            try {
              const res = await fetch(proxyEndpoint, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
                },
                body: JSON.stringify({
                  url: originalUrl,
                  headers: requestHeaders
                }),
                signal: controller.signal
              });
              clearTimeout(timeoutId);
              if (res.ok) {
                const text = await res.text();
                let data;
                try {
                  data = JSON.parse(text);
                } catch (jsonErr) {
                  throw new Error(`Vercel Proxy HTTP ${res.status} JSON parse failed: ${jsonErr.message}`);
                }
                if (data.code === 440 || data.code === 406 || data.code === 403) {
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
              throw new Error(`Vercel Proxy returned HTTP ${res.status}`);
            } catch (e) {
              clearTimeout(timeoutId);
              throw e;
            }
          } else {
            const requestUrl = `${activeProxy.replace(/\/$/, '')}${pathAndQuery}`;
            const headers = buildSignedHeaders(method, originalUrl, 'application/json', contentType, body, includePlayMode, token, true);
            headers['X-Target-Host'] = base;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), timeout);
            try {
              const fetchOpts = {
                method,
                headers,
                body: body ?? undefined,
                signal: controller.signal,
              };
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
              const errText = await res.text().catch(() => '');
              throw new Error(`HTTP ${res.status} from ${base}. Content: ${errText.slice(0, 200)}`);
            } catch (e) {
              clearTimeout(timeoutId);
              throw e;
            }
          }
        } else {
          const requestUrl = originalUrl;
          const headers = buildSignedHeaders(method, originalUrl, 'application/json', contentType, body, includePlayMode, token, true);
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), Math.min(3000, timeout));
          try {
            const fetchOpts = {
              method,
              headers,
              body: body ?? undefined,
              signal: controller.signal,
            };
            if (proxyDispatcher) {
              fetchOpts.dispatcher = proxyDispatcher;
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
            const errText = await res.text().catch(() => '');
            throw new Error(`HTTP ${res.status} from ${base}. Content: ${errText.slice(0, 200)}`);
          } catch (e) {
            clearTimeout(timeoutId);
            throw e;
          }
        }
      };

      try {
        if (isServerIpBlocked && hasProxy) {
          throw new Error('IP is known to be blocked');
        }
        // First try direct request
        return await tryFetch(false);
      } catch (directErr) {
        if (directErr.message === 'MOBILE_TOKEN_EXPIRED') {
          throw directErr;
        }
        if (hasProxy) {
          isServerIpBlocked = true;
          console.warn(`[apiRequest] Direct request failed (${directErr.message}). Bypassing direct requests globally for speed.`);
        }
        console.warn(`[apiRequest] Direct request to ${base} failed: ${directErr.message}. Trying via proxy...`);

        // Strategy 2: Fallback to Cloudflare Worker proxies (if configured)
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
          lastErr = lastErr ?? directErr;
        }

        // If we skipped direct fetch initially because we thought it was blocked, but all proxies failed, try direct fetch now!
        if (directErr.message === 'IP is known to be blocked') {
          console.warn(`[apiRequest] All proxies failed. Attempting direct request to ${base} as last resort...`);
          try {
            return await tryFetch(false);
          } catch (retryDirectErr) {
            lastErr = retryDirectErr;
          }
        }
      }
    }
    throw lastErr ?? new Error('All hosts exhausted');
  };

  const token = await getOrFetchMobileToken();
  try {
    return await makeRequest(token);
  } catch (err) {
    if (err.message === 'MOBILE_TOKEN_EXPIRED') {
      console.warn('[apiRequest] Mobile token expired/invalid, refetching...');
      reportMobileTokenFailure(token);
      const newToken = await getOrFetchMobileToken();
      return await makeRequest(newToken);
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

  // Try direct request first unless forceProxy is true or IP is blocked
  if (!forceProxy && !(isServerIpBlocked && hasProxy)) {
    try {
      const fetchOpts = { ...options };
      if (proxyDispatcher) {
        fetchOpts.dispatcher = proxyDispatcher;
      }
      const res = await fetch(originalUrl, fetchOpts);
      // HTTP 406 is returned by Aoneroom H5 API when it blocks search requests on VM IPs
      if (res.ok && res.status !== 406) {
        return res;
      }
      if (res.status === 429 && token) {
        reportTokenFailure(token);
      }
      if (hasProxy && (res.status === 406 || res.status === 403)) {
        isServerIpBlocked = true;
        console.warn('[h5Fetch] Detected 406/403 IP block. Direct requests will be bypassed globally.');
      }
      console.warn(`[h5Fetch] Direct request to ${originalUrl} returned status ${res.status}. Falling back to proxy...`);
    } catch (err) {
      if (hasProxy && (err.message.includes('406') || err.message.includes('403'))) {
        isServerIpBlocked = true;
        console.warn('[h5Fetch] Detected 406/403 IP block. Direct requests will be bypassed globally.');
      }
      console.warn(`[h5Fetch] Direct request to ${originalUrl} failed: ${err.message}. Falling back to proxy...`);
    }
  }

  // Fallback to proxy rotation with retries (tries up to 3 proxies)
  if (CF_PROXIES.length > 0) {
    const maxTries = Math.min(3, CF_PROXIES.length);
    for (let attempt = 0; attempt < maxTries; attempt++) {
      const activeProxy = getNextProxy();
      if (!activeProxy) break;

      const requestUrl = `${activeProxy.replace(/\/$/, '')}${path}`;
      const headers = { ...(options.headers || {}) };
      headers['X-Target-Host'] = H5_BASE;

      const fetchOpts = {
        ...options,
        headers,
      };
      delete fetchOpts.forceProxy;

      try {
        const res = await fetch(requestUrl, fetchOpts);
        if (res.ok && res.status !== 406 && res.status !== 429) {
          return res;
        }
        if (res.status === 429 && token) {
          reportTokenFailure(token);
        }
        console.warn(`[h5Fetch] Proxy ${activeProxy} returned status ${res.status}. Retrying with next proxy...`);
      } catch (err) {
        console.warn(`[h5Fetch] Proxy ${activeProxy} failed: ${err.message}. Retrying with next proxy...`);
      }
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

async function getOrFetchMobileToken() {
  const now = Date.now();

  // Clean up expired tokens (older than 20 minutes)
  for (let i = mobileTokenPool.length - 1; i >= 0; i--) {
    if (now - mobileTokenPool[i].createdAt > 20 * 60 * 1000) {
      mobileTokenPool.splice(i, 1);
    }
  }

  // If we have a token, return a random one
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
        
        const tryFetch = async (useProxy = false) => {
          const activeProxy = useProxy ? getNextProxy() : null;
          const ts = Date.now();
          const { userAgent, clientInfo } = generateMobileClientInfo();
          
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
            const isVercelProxy = activeProxy.includes('vercel.app');
            if (isVercelProxy) {
              const proxyEndpoint = `${activeProxy.replace(/\/$/, '')}/api/cinephile?action=proxy_client`;
              const controller = new AbortController();
              const timeoutId = setTimeout(() => controller.abort(), 8000);
              try {
                const res = await fetch(proxyEndpoint, {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
                  },
                  body: JSON.stringify({
                    url: originalUrl,
                    headers: headers
                  }),
                  signal: controller.signal
                });
                clearTimeout(timeoutId);
                if (res.ok) {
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
                  return userData.token;
                }
                throw new Error(`HTTP ${res.status}`);
              } catch (e) {
                clearTimeout(timeoutId);
                throw e;
              }
            } else {
              const requestUrl = `${activeProxy.replace(/\/$/, '')}${pathAndQuery}`;
              headers['X-Target-Host'] = base;
              const controller = new AbortController();
              const timeoutId = setTimeout(() => controller.abort(), 8000);
              try {
                const res = await fetch(requestUrl, {
                  method: 'GET',
                  headers,
                  signal: controller.signal
                });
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
                  return userData.token;
                }
                throw new Error(`HTTP ${res.status}`);
              } catch (e) {
                clearTimeout(timeoutId);
                throw e;
              }
            }
          } else {
            const requestUrl = originalUrl;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 3000);
            try {
              const res = await fetch(requestUrl, {
                method: 'GET',
                headers,
                signal: controller.signal
              });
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
                return userData.token;
              }
              throw new Error(`HTTP ${res.status}`);
            } catch (e) {
              clearTimeout(timeoutId);
              throw e;
            }
          }
        };

        try {
          return await tryFetch(false);
        } catch (directErr) {
          if (hasProxy) {
            isServerIpBlocked = true;
            console.warn(`[getOrFetchMobileToken] Direct request failed (${directErr.message}). Switching to proxy bypass globally for speed.`);
          }
          console.warn(`[getOrFetchMobileToken] Direct request to ${base} failed: ${directErr.message}. Trying via proxy...`);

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
    mobileTokenPool.push({ token, createdAt: Date.now() });
    console.log(`[Cinephile API] Successfully fetched and added mobile guest token to pool. Size: ${mobileTokenPool.length}`);
  }
  return token;
}

function reportMobileTokenFailure(token) {
  const idx = mobileTokenPool.findIndex(t => t.token === token);
  if (idx !== -1) {
    console.warn(`[Cinephile API] Removing failed mobile token from pool: ${token.slice(0, 15)}...`);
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
      const url = `${H5_BASE}${H5_SUGGEST_PATH}`;
      const res = await fetch(url, {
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

async function h5Search(q, page, perPage, subjectType) {
  const token = await getOrFetchH5Token();
  const path = '/wefeed-h5api-bff/subject/search';
  const bodyObj = { keyword: q, page, perPage, subjectType };

  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'Authorization': `Bearer ${token}`,
  };

  const makeRequest = async () => {
    const res = await h5Fetch(path, {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyObj),
      signal: AbortSignal.timeout(8000),
      forceProxy: true, // Always force proxy for search to bypass 406 block on VM IP
    });

    if (res.status === 429 || res.status === 406) {
      reportTokenFailure(token);
      throw new Error('H5_TOKEN_EXPIRED');
    }

    if (res.status === 400 || res.status === 401) {
      const text = await res.text();
      let isTokenErr = false;
      try {
        const json = JSON.parse(text);
        if (json.message === 'invalid token' || json.reason === 'PARAMS_ERROR') {
          isTokenErr = true;
        }
      } catch {}
      if (isTokenErr) {
        reportTokenFailure(token);
        throw new Error('H5_TOKEN_EXPIRED');
      }
      throw new Error(`H5 Search HTTP ${res.status}: ${text}`);
    }

    if (!res.ok) {
      throw new Error(`H5 Search HTTP ${res.status}`);
    }

    const json = await res.json();
    if (json.code !== 0) {
      throw new Error(`H5 Search API code ${json.code}: ${json.message}`);
    }

    return json.data?.items ?? [];
  };

  try {
    return await makeRequest();
  } catch (err) {
    if (err.message === 'H5_TOKEN_EXPIRED') {
      console.warn('[Cinephile API] H5 token expired/invalid/rate-limited, refetching...');
      const newToken = await getOrFetchH5Token();
      headers['Authorization'] = `Bearer ${newToken}`;
      return await makeRequest();
    }
    throw err;
  }
}

async function handleSearch(q, type) {
  const cacheKey = `${q}_${type}`;
  const now = Date.now();
  if (serverCache.searches[cacheKey] && (now - serverCache.searches[cacheKey].time < CACHE_TTL_SEARCH)) {
    return serverCache.searches[cacheKey].data;
  }

  // type: 'movie' → subjectType 1, 'tv' → 2
  const subjectType = type === 'tv' ? 2 : 1;

  // Generate alternative query if there are acronyms or bracketed metadata
  const queries = [q];
  const cleanQ = q.replace(/\[[^\]]*\]/g, '').replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  if (cleanQ && cleanQ.toLowerCase() !== q.toLowerCase()) {
    queries.push(cleanQ);
  }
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

  // Fetch page 1 sequentially for all query variations and catch errors to avoid rate limiting
  const results = [];
  for (const queryText of queries) {
    try {
      const items = await h5Search(queryText, 1, 20, subjectType);
      results.push(items);
    } catch (err) {
      console.error(`[handleSearch] H5 search failed for query "${queryText}" page 1:`, err);
    }
  }

  // Merge and de-duplicate by subjectId
  const seenIds = new Set();
  const mergedItems = [];

  for (const items of results) {
    if (!items) continue;
    for (const item of items) {
      if (item && item.subjectId && !seenIds.has(item.subjectId)) {
        const titleLower = (item.title ?? '').toLowerCase();
        const isMarathi = titleLower.includes('marathi');
        const isDeoolBand = titleLower.includes('deool band') || titleLower.includes('deoolband');
        const isWorldCup = titleLower.includes('world cup') || titleLower.includes('worldcup');
        if (isMarathi || isDeoolBand || isWorldCup) continue;

        seenIds.add(item.subjectId);
        mergedItems.push({
          subjectId: item.subjectId,
          title: item.title,
          slug: item.detailPath ?? null,
          year: item.releaseDate?.slice(0, 4),
          cover: item.cover?.url,
          imdb: item.imdbRatingValue,
          hasResource: item.hasResource,
          directUrl: null,
          resourceId: null,
        });
      }
    }
  }

  serverCache.searches[cacheKey] = { data: mergedItems, time: now };
  return mergedItems;
}

function flattenResources(list, detailTitle = '') {
  const flattened = [];
  if (!Array.isArray(list)) return flattened;

  const mapCaptions = (caps) => (Array.isArray(caps) ? caps : []).map(c => ({
    lan: c.lan,
    lanName: c.lanName || c.name || c.lan,
    url: c.url,
  }));

  for (const r of list) {
    if (!r) continue;
    if (r.resolutionList && Array.isArray(r.resolutionList) && r.resolutionList.length > 0) {
      for (const sub of r.resolutionList) {
        if (!sub) continue;
        flattened.push({
          resourceId: sub.resourceId || r.resourceId || `res_${Math.random().toString(36).substring(2, 9)}`,
          resourceLink: sub.resourceLink || sub.downloadUrl || r.downloadUrl,
          resolution: sub.resolution,
          codecName: sub.codecName || r.codecName,
          size: sub.size || r.size || r.totalSize || '',
          se: sub.se ?? r.se ?? 0,
          ep: sub.ep ?? r.ep ?? 0,
          episode: sub.episode ?? r.episode ?? 0,
          title: sub.title || r.title || detailTitle || '',
          extCaptions: mapCaptions(sub.extCaptions || sub.subtitles || r.extCaptions || r.subtitles),
        });
      }
    } else {
      flattened.push({
        resourceId: r.resourceId || r.id || `res_${Math.random().toString(36).substring(2, 9)}`,
        resourceLink: r.resourceLink || r.downloadUrl,
        resolution: r.resolution,
        codecName: r.codecName,
        size: r.size || r.totalSize || '',
        se: r.se ?? 0,
        ep: r.ep ?? 0,
        episode: r.episode ?? 0,
        title: r.title || detailTitle || '',
        extCaptions: mapCaptions(r.extCaptions || r.subtitles),
      });
    }
  }
  return flattened;
}

async function handleResources(baseUrl, subjectId, se = 0, ep = 0) {
  const cacheKey = `${subjectId}_${se}_${ep}`;
  const now = Date.now();
  if (serverCache.resources[cacheKey] && (now - serverCache.resources[cacheKey].time < 60 * 60 * 1000)) {
    return serverCache.resources[cacheKey].data;
  }

  let allItems = [];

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

  // Fallback to subject-api/get details (which contains resourceDetectors) if RESOURCE_PATH returns nothing for a movie
  if (allItems.length === 0 && se === 0 && ep === 0) {
    try {
      console.log(`[handleResources] RESOURCE_PATH returned empty for movie subjectId=${subjectId}. Falling back to detail SUBJECT_GET_PATH...`);
      const detail = await apiRequest(SUBJECT_GET_PATH, { params: { subjectId } });
      if (detail && detail.resourceDetectors && detail.resourceDetectors.length > 0) {
        allItems = flattenResources(detail.resourceDetectors, detail.title);
      }
    } catch (err) {
      console.error('[handleResources] fallback to detail/get resourceDetectors failed:', err);
    }
  } else {
    // Flatten main allItems if they came from RESOURCE_PATH
    allItems = flattenResources(allItems);
  }

  const seenIds = new Set();
  const uniqueItems = [];
  for (const r of allItems) {
    if (r && r.resourceId && !seenIds.has(r.resourceId)) {
      seenIds.add(r.resourceId);
      uniqueItems.push(r);
    }
  }

  const list = uniqueItems.map(r => {
    const exp = Date.now() + 24 * 60 * 60 * 1000;
    const isHevc = (r.codecName || '').toLowerCase().includes('hevc') ||
      (r.codecName || '').toLowerCase().includes('h265') ||
      (r.resourceLink || '').toLowerCase().includes('/h265/');

    const actionName = 'video';
    const token = generateStreamSignature(actionName, r.resourceLink || '', '', exp);
    const proxyUrl = `/api/cinephile?action=${actionName}&url=${encodeURIComponent(r.resourceLink || '')}&exp=${exp}&token=${token}`;

    return {
      resourceId: r.resourceId,
      resourceLink: proxyUrl, // Pre-proxied & signed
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
        const subProxyUrl = `/api/cinephile?action=subtitle&url=${encodeURIComponent(c.url || '')}&exp=${subExp}&token=${subToken}`;
        return {
          lan: c.lan,
          name: c.lanName || c.lan,
          url: subProxyUrl,
        };
      }),
    };
  });

  serverCache.resources[cacheKey] = { data: list, time: now };
  return list;
}

async function extendPlayInfoStreams(rawStreams, baseUrl) {
  const streams = [];
  const exp = Date.now() + 24 * 60 * 60 * 1000;

  for (const s of rawStreams) {
    if (!s) continue;
    const format = s.format?.toUpperCase();
    const actionName = format === 'DASH' ? 'mpd' : format === 'HLS' ? 'hls' : 'video';
    const token = generateStreamSignature(actionName, s.url || '', s.signCookie ?? '', exp);
    const proxyUrl = `${baseUrl}/api/cinephile?action=${actionName}&url=${encodeURIComponent(s.url || '')}` +
      (s.signCookie ? `&sign=${encodeURIComponent(s.signCookie)}` : '') +
      `&exp=${exp}&token=${token}`;

    streams.push({
      id: s.id,
      format: s.format,
      url: proxyUrl,
      resolutions: s.resolutions,
      signCookie: '',
      codecName: s.codecName,
      duration: s.duration,
    });

    // If HLS master stream, try to parse its sub-playlists and add them as individual streams!
    if (format === 'HLS' && s.url && (!s.resolutions || s.resolutions.includes(',') || parseInt(s.resolutions, 10) === 0)) {
      try {
        const { qs } = parseCloudfrontSignCookie(s.signCookie);
        let signedUrl = s.url;
        if (qs) {
          const sep = s.url.includes('?') ? '&' : '?';
          signedUrl = `${s.url}${sep}${qs}`;
        }
        
        const manifestRes = await fetch(signedUrl, {
          headers: {
            'Referer': 'https://movie-box.co/',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': '*/*',
            'Origin': 'https://movie-box.co',
          },
          signal: AbortSignal.timeout(4000),
        });
        
        if (manifestRes.ok) {
          const manifestText = await manifestRes.text();
          const lines = manifestText.split('\n');
          const hlsBase = s.url.substring(0, s.url.lastIndexOf('/') + 1);
          
          let currentRes = '';
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            if (line.startsWith('#EXT-X-STREAM-INF:')) {
              const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
              if (resMatch && resMatch[2]) {
                currentRes = resMatch[2]; // height, e.g. "720"
              }
            } else if (line && !line.startsWith('#')) {
              if (currentRes) {
                const absUrl = /^https?:\/\//i.test(line) ? line : `${hlsBase}${line}`;
                const subActionName = 'hls';
                const subToken = generateStreamSignature(subActionName, absUrl, s.signCookie ?? '', exp);
                const subProxyUrl = `${baseUrl}/api/cinephile?action=${subActionName}&url=${encodeURIComponent(absUrl)}` +
                  (s.signCookie ? `&sign=${encodeURIComponent(s.signCookie)}` : '') +
                  `&exp=${exp}&token=${subToken}`;
                
                streams.push({
                  id: `${s.id}_hls_${currentRes}`,
                  format: 'HLS',
                  url: subProxyUrl,
                  resolutions: currentRes,
                  signCookie: '',
                  codecName: s.codecName,
                  duration: s.duration,
                });
                currentRes = ''; // Reset
              }
            }
          }
        }
      } catch (err) {
        console.warn(`[extendPlayInfoStreams] Failed to parse sub-playlists for HLS stream ${s.id}:`, err.message);
      }
    }
  }
  return streams;
}

async function shapePlayInfo(data, baseUrl) {
  const streams = await extendPlayInfoStreams(data.streams ?? [], baseUrl);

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

function shapeResources(list, baseUrl) {
  const items = Array.isArray(list) ? list : (list?.list ?? []);
  const flattened = flattenResources(items);
  const seenIds = new Set();
  const uniqueItems = [];
  for (const r of flattened) {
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
}

async function handlePlayInfo(baseUrl, subjectId, se = 0, ep = 0) {
  const cacheKey = `${subjectId}_${se}_${ep}`;
  const now = Date.now();
  if (serverCache.playinfo[cacheKey] && (now - serverCache.playinfo[cacheKey].time < 60 * 60 * 1000)) {
    return serverCache.playinfo[cacheKey].data;
  }

  const data = await apiRequest(PLAY_INFO_PATH, {
    params: { subjectId, se, ep },
    includePlayMode: true,
  });

  const streams = await extendPlayInfoStreams(data.streams ?? [], '');

  const captions = (data.captions ?? data.extCaptions ?? []).map(c => {
    const subExp = Date.now() + 24 * 60 * 60 * 1000;
    const subToken = generateStreamSignature('subtitle', c.url || '', '', subExp);
    const subProxyUrl = `/api/cinephile?action=subtitle&url=${encodeURIComponent(c.url || '')}&exp=${subExp}&token=${subToken}`;
    return {
      id: c.id,
      lan: c.lan,
      name: c.name || c.lanName || c.lan,
      url: subProxyUrl,
    };
  });

  const result = { streams, captions, title: data.title };
  serverCache.playinfo[cacheKey] = { data: result, time: now };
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

function processOperatingItem(op) {
  if (op.banner) {
    // Banner section
    const items = (op.banner.items ?? []).filter(i => i.title && !i.title.includes('Communities')).map(item => ({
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
  searches: {},
  playinfo: {},
  resources: {},
};
const CACHE_TTL_HOME = 60 * 60 * 1000;     // 60 minutes (was 15)
const CACHE_TTL_TAB = 60 * 60 * 1000;      // 60 minutes (was 15)
const CACHE_TTL_DETAIL = 48 * 60 * 60 * 1000; // 48 hours (was 24)
const CACHE_TTL_SEARCH = 60 * 60 * 1000;   // 60 minutes (was 15)

async function handleHome() {
  const now = Date.now();
  if (serverCache.home && (now - serverCache.homeTime < CACHE_TTL_HOME)) {
    return serverCache.home;
  }
  const data = await h5Get(H5_HOME_PATH, { host: 'movie' + 'box.ph' });
  const ops = data.operatingList ?? [];
  const sections = ops.map(processOperatingItem).filter(Boolean);
  const result = { total_sections: sections.length, sections };
  serverCache.home = result;
  serverCache.homeTime = now;
  return result;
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
  const now = Date.now();
  const cacheKey = String(resolved);
  if (serverCache.tabs[cacheKey] && (now - serverCache.tabs[cacheKey].time < CACHE_TTL_TAB)) {
    return serverCache.tabs[cacheKey].data;
  }

  // tab-operating requires Android mobile client headers
  const qs = new URLSearchParams({ page: 1, tabId: resolved }).toString();
  const pathAndQuery = `${TAB_OPERATING_PATH}?${qs}`;
  const body = null;
  const contentType = 'application/json';
  const accept = 'application/json';

  // BUG #2 FIX: Call getNextProxy() ONCE for the entire request, not once per host.
  // Previously getNextProxy() was called inside the for-loop, consuming 1 proxy slot
  // per host (up to 6 slots per request). Now all host fallbacks share the same proxy.
  const activeProxy = getNextProxy();

  let lastErr = null;
  for (const base of HOST_POOL) {
    const originalUrl = `${base}${pathAndQuery}`;
    const requestUrl = activeProxy ? `${activeProxy.replace(/\/$/, '')}${pathAndQuery}` : originalUrl;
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
    if (activeProxy) {
      headers['X-Target-Host'] = base;
    }
    try {
      const fetchOpts = {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(8000)
      };
      if (proxyDispatcher && !activeProxy) {
        fetchOpts.dispatcher = proxyDispatcher;
      }
      const res = await fetch(requestUrl, fetchOpts);
      if (!RETRY_STATUS_CODES.has(res.status)) {
        const json = await res.json();
        if (json.code !== 0 && json.code !== undefined) throw new Error(`Tab API code ${json.code}: ${json.message}`);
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
            name: sub.title ?? '',
            poster_url: sub.cover?.url ?? null,
            slug: sub.detailUrl ? sub.detailUrl.toString().split('/detail/')?.pop() : null,
            subjectId: sub.subjectId ?? null,
            badge: sub.corner ?? null,
            imdb: sub.imdbRatingValue ?? null,
            year: sub.releaseDate ? String(sub.releaseDate).slice(0, 4) : null,
            subjectType: sub.subjectType ?? 1,
            genres: Array.isArray(sub.genre) ? sub.genre : (sub.genre ?? '').split(',').map(g => g.trim()).filter(Boolean),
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
    const timeout = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36'
      },
      signal: controller.signal
    });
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

async function handleDetail(slug, subjectIdParam) {
  const cacheKey = `${slug || ''}_${subjectIdParam || ''}`;
  const now = Date.now();
  if (serverCache.details[cacheKey] && (now - serverCache.details[cacheKey].time < CACHE_TTL_DETAIL)) {
    return serverCache.details[cacheKey].data;
  }

  let rawDetail;
  // Strategy 1: If subjectId is provided directly, use mobile subject-api/get
  if (subjectIdParam) {
    try {
      rawDetail = await apiRequest(SUBJECT_GET_PATH, { params: { subjectId: subjectIdParam } });
    } catch (e) {
      // fall through to slug-based lookup
    }
  }

  // Strategy 2: Try H5 with host param (some slugs work with it)
  if (!rawDetail) {
    try {
      rawDetail = await h5Get(H5_DETAIL_PATH, { detailPath: slug, host: 'movie' + 'box.ph' });
    } catch (_) { }
  }

  // Strategy 3: Search by the human-readable part of the slug (strip trailing ID)
  if (!rawDetail) {
    try {
      const titlePart = slug.replace(/-[a-zA-Z0-9]{8,}$/, '').replace(/-/g, ' ');
      const results = await handleSearch(titlePart, 'movie');
      const match = results.find(r => r.subjectId) ?? results[0];
      if (match?.subjectId) {
        rawDetail = await apiRequest(SUBJECT_GET_PATH, { params: { subjectId: match.subjectId } });
      }
    } catch (_) { }
  }

  if (!rawDetail) {
    throw new Error(`Could not load details for '${slug}'. Please go back and try again.`);
  }

  // Fetch season-info and H5 dubs in parallel if applicable
  const detailPromises = [];

  if (rawDetail.subjectType === 2 && rawDetail.subjectId) {
    detailPromises.push(
      apiRequest('/wefeed-mobile-bff/subject-api/season-info', { params: { subjectId: rawDetail.subjectId } })
        .then(seasonInfo => {
          if (seasonInfo && seasonInfo.seasons) {
            rawDetail.seasons = seasonInfo.seasons;
          }
        })
        .catch(e => {
          console.error('[handleDetail] Failed to fetch season-info:', e);
        })
    );
  }

  if (rawDetail.detailUrl) {
    detailPromises.push(
      fetchConsolidatedDubs(rawDetail.detailUrl)
        .then(consolidated => {
          if (consolidated && consolidated.length > 0) {
            rawDetail.dubs = consolidated;
          }
        })
        .catch(e => {
          console.error('[handleDetail] Failed to fetch consolidated dubs:', e);
        })
    );
  }

  if (detailPromises.length > 0) {
    await Promise.all(detailPromises);
  }

  // BUG #1 FIX: Cache and return the partial result IMMEDIATELY without waiting for
  // dub consolidation. Previously `await consolidateSubjectDubs(rawDetail)` would fire
  // an extra handleSearch() call (1-2 upstream requests) on every cold detail load,
  // turning 1 detail request into 3-4 upstream hits on the first proxy.
  // Now we fire consolidation as a non-blocking background task. The cache gets updated
  // once it completes. Subsequent requests within the 48h TTL will already see warm cache.
  const result = shapeSubjectDetail(slug, rawDetail);
  serverCache.details[cacheKey] = { data: result, time: now };

  if (!result.dubsConsolidated) {
    // Fire-and-forget: consolidate dubs in the background without blocking the response
    consolidateSubjectDubs(rawDetail).then(() => {
      rawDetail.dubsConsolidated = true;
      const updatedResult = shapeSubjectDetail(slug, rawDetail);
      serverCache.details[cacheKey] = { data: updatedResult, time: now };
      console.log(`[handleDetail] Background dub consolidation complete for '${slug}'`);
    }).catch(err => {
      console.warn(`[handleDetail] Background dub consolidation failed for '${slug}':`, err.message);
    });
  }

  return result;
}

function shapeSubjectDetail(slug, data) {
  return {
    slug,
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

      const uniqueMap = new Map();
      for (const d of mapped) {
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
  try {
    const data = await h5Post(H5_SUGGEST_PATH, { keyword: q, perPage: 10 });
    const items = data.items ?? [];
    return items.map(i => i.word).filter(Boolean);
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

async function handleMpdProxy(mpdUrl, signCookie, exp, token, res) {
  try {
    const { qs } = parseCloudfrontSignCookie(signCookie);

    // Fetch the MPD with signed params appended as query string
    let signedMpdUrl = mpdUrl;
    if (qs) {
      const sep = mpdUrl.includes('?') ? '&' : '?';
      signedMpdUrl = `${mpdUrl}${sep}${qs}`;
    }

    console.log('[MPD Proxy] Fetching from upstream:', signedMpdUrl);

    const upstream = await fetch(signedMpdUrl, {
      headers: {
        'Referer': 'https://movie-box.co/',
        'User-Agent': SUBTITLE_USER_AGENT,
        'Accept': '*/*',
        'Origin': 'https://movie-box.co',
      },
      signal: AbortSignal.timeout(8000),
    });

    console.log('[MPD Proxy] Upstream status:', upstream.status);

    if (!upstream.ok) {
      res.status(upstream.status).json({ ok: false, error: `Upstream MPD ${upstream.status}` });
      return;
    }

    let xml = await upstream.text();
    console.log('[MPD Proxy] Got XML, length:', xml.length);

    // Base URL for resolving relative paths
    const mpdBase = mpdUrl.substring(0, mpdUrl.lastIndexOf('/') + 1);

    // Remove BaseURL tags to force dash.js to use absolute proxy paths
    xml = xml.replace(/<BaseURL>[^<]+<\/BaseURL>/g, '');

    // Generate signature for segment action (single signature for mpdBase folder)
    const segToken = generateStreamSignature('segment', mpdBase, signCookie || '', exp);

    // Rewrite SegmentTemplate initialization and media attributes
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
        // Restore dash.js placeholder patterns and XML escape ampersands
        signedUrl = signedUrl
          .replace(/%24Number%24/g, '$Number$')
          .replace(/%24RepresentationID%24/g, '$RepresentationID$')
          .replace(/%24Time%24/g, '$Time$')
          .replace(/%24Bandwidth%24/g, '$Bandwidth$')
          .replace(/&/g, '&amp;');
        return `${attr}="${signedUrl}"`;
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

    const upstream = await fetch(signedHlsUrl, {
      headers: {
        'Referer': 'https://movie-box.co/',
        'User-Agent': SUBTITLE_USER_AGENT,
        'Accept': '*/*',
        'Origin': 'https://movie-box.co',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!upstream.ok) {
      res.status(upstream.status).json({ ok: false, error: `Upstream HLS ${upstream.status}` });
      return;
    }

    let manifest = await upstream.text();
    console.log('[HLS Proxy] Got manifest, length:', manifest.length);

    // Base URL for resolving relative paths
    const hlsBase = hlsUrl.substring(0, hlsUrl.lastIndexOf('/') + 1);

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
        return `/api/cinephile?action=hls&url=${encodeURIComponent(absUrl)}` +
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

async function handleSegmentProxy(segmentUrl, signCookie, res) {
  try {
    const { qs } = parseCloudfrontSignCookie(signCookie);
    let signedUrl = segmentUrl;
    if (qs) {
      const sep = segmentUrl.includes('?') ? '&' : '?';
      signedUrl = `${segmentUrl}${sep}${qs}`;
    }

    res.writeHead(302, {
      'Location': signedUrl,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store'
    });
    res.end();
  } catch (e) {
    console.error('[Segment Proxy] Error:', e);
    res.status(500).end();
  }
}

async function handleVideoProxy(videoUrl, res) {
  try {
    res.writeHead(302, {
      'Location': videoUrl,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store'
    });
    res.end();
  } catch (e) {
    console.error('[Video Proxy] Error:', e);
    if (!res.headersSent) {
      res.status(500).end();
    }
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
  if (isRateLimited(ip)) {
    console.warn(`[Security] Rate limit exceeded for IP: ${ip}`);
    return res.status(429).json({ error: 'Too many requests. Please try again later.' });
  }

  // Bot & Web Crawler Protection
  const ua = (req.headers['user-agent'] || '').toLowerCase();
  const isSearchBot = /googlebot|bingbot|duckduckbot|yandex|baiduspider|sogou|exabot/i.test(ua);
  const isGeneralBot = /bot|spider|crawler|scrape|ahrefs|semrush|bytespider|curl|wget|python|node|axios/i.test(ua);

  if (isSearchBot || isGeneralBot) {
    const isPublicAction = ['home', 'tabcontent', 'detail', 'search', 'suggest'].includes(req.query.action);
    if (isSearchBot && isPublicAction) {
      console.log(`[Security] Allowing search bot (${ua}) for public action: ${req.query.action}`);
    } else {
      console.warn(`[Security] Blocking bot request from UA: ${ua} for action: ${req.query.action}`);
      return res.status(403).json({ error: 'Access denied: Bots and crawlers are not allowed.' });
    }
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
        hostname.startsWith('172.16.') ||
        hostname.startsWith('172.17.') ||
        hostname.startsWith('172.18.') ||
        hostname.startsWith('172.19.') ||
        hostname.startsWith('172.20.') ||
        hostname.startsWith('172.21.') ||
        hostname.startsWith('172.22.') ||
        hostname.startsWith('172.23.') ||
        hostname.startsWith('172.24.') ||
        hostname.startsWith('172.25.') ||
        hostname.startsWith('172.26.') ||
        hostname.startsWith('172.27.') ||
        hostname.startsWith('172.28.') ||
        hostname.startsWith('172.29.') ||
        hostname.startsWith('172.30.') ||
        hostname.startsWith('172.31.')
      );

      const allowed = (
        isLocal ||
        hostname === 'cinephile1.vercel.app' ||
        hostname.endsWith('.vercel.app') ||
        hostname.endsWith('.pages.dev') ||
        hostname === 'cinephile.live' ||
        hostname.endsWith('.cinephile.live') ||
        hostname === 'cinephile.app' ||
        hostname.endsWith('.cinephile.app')
      );
      return allowed;
    } catch (e) {
      console.warn(`[Security] isAllowedHost error parsing ${type}: ${urlStr}`, e);
      return false;
    }
  };

  if (!isAllowedHost(origin, 'origin') || !isAllowedHost(referer, 'referer')) {
    console.warn(`[Security] Blocked unauthorized request. Origin: ${origin}, Referer: ${referer}`);
    return res.status(403).json({ error: 'Access Denied: Unauthorized origin or referrer.' });
  }

  const { action, q, id, type, se, ep, rid, tabId, slug, subjectId: subjectIdParam } = req.query;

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
        const result = await shapePlayInfo(raw, baseUrl);
        return res.status(200).json({ ok: true, data: result });
      }

      case 'sign_resources': {
        const { raw } = req.body;
        if (!raw) return res.status(400).json({ error: 'Missing raw data' });
        const result = shapeResources(raw, baseUrl);
        return res.status(200).json({ ok: true, data: result });
      }
      case 'home':
        res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600');
        result = await handleHome();
        break;

      case 'tabcontent':
        res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600');
        result = await handleTabContent(tabId ?? '0');
        break;

      case 'detail':
        res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
        if (!slug && !subjectIdParam) return res.status(400).json({ error: 'Missing slug or subjectId' });
        result = await handleDetail(slug ?? '', subjectIdParam ?? null);
        break;

      case 'suggest':
        res.setHeader('Cache-Control', 'public, max-age=600, s-maxage=1800');
        if (!q) return res.status(400).json({ error: 'Missing q' });
        result = await handleSuggest(q);
        break;

      case 'search':
        res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=1800');
        if (!q) return res.status(400).json({ error: 'Missing q' });
        result = await handleSearch(q, type ?? 'movie');
        break;

      case 'resources':
        res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=7200');
        if (!id) return res.status(400).json({ error: 'Missing id' });
        result = await handleResources(baseUrl, id, Number(se ?? 0), Number(ep ?? 0));
        break;

      case 'playinfo':
        res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=7200');
        if (!id) return res.status(400).json({ error: 'Missing id' });
        result = await handlePlayInfo(baseUrl, id, Number(se ?? 0), Number(ep ?? 0));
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
        if (!verifyStreamSignature('mpd', decodeURIComponent(mpdUrl), sign ? decodeURIComponent(sign) : '', exp, token)) {
          return res.status(403).json({ error: 'Forbidden: Invalid or expired token.' });
        }
        await handleMpdProxy(decodeURIComponent(mpdUrl), sign ? decodeURIComponent(sign) : '', exp, token, res);
        return;
      }

      case 'hls': {
        const { url: hlsUrl, sign, exp, token } = req.query;
        if (!hlsUrl) return res.status(400).json({ error: 'Missing url' });
        if (!verifyStreamSignature('hls', decodeURIComponent(hlsUrl), sign ? decodeURIComponent(sign) : '', exp, token)) {
          return res.status(403).json({ error: 'Forbidden: Invalid or expired token.' });
        }
        await handleHlsProxy(baseUrl, decodeURIComponent(hlsUrl), sign ? decodeURIComponent(sign) : '', exp, token, res);
        return;
      }

      case 'segment': {
        const { url: segUrl, sign, exp, token } = req.query;
        if (!segUrl) return res.status(400).json({ error: 'Missing url' });
        if (!verifyStreamSignature('segment', decodeURIComponent(segUrl), sign ? decodeURIComponent(sign) : '', exp, token)) {
          return res.status(403).json({ error: 'Forbidden: Invalid or expired token.' });
        }
        await handleSegmentProxy(decodeURIComponent(segUrl), sign ? decodeURIComponent(sign) : '', res);
        return;
      }

      case 'video': {
        const { url: videoUrl, exp, token } = req.query;
        if (!videoUrl) return res.status(400).json({ error: 'Missing url' });
        if (!verifyStreamSignature('video', decodeURIComponent(videoUrl), '', exp, token)) {
          return res.status(403).json({ error: 'Forbidden: Invalid or expired token.' });
        }
        await handleVideoProxy(decodeURIComponent(videoUrl), res);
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
