/**
 * src/utils/movieboxSearch.js
 * 
 * Direct Client-Side MovieBox Search Utility.
 * 
 * Bypasses backend cloud datacenter IP blocks (Oracle VM / AWS / GCP) by performing
 * direct CORS-enabled requests from the user's unblocked residential/mobile browser IP
 * to `https://api.inmoviebox.com/wefeed-mobile-bff/subject-api/search`.
 */

// HMAC-MD5 Secret Key for MovieBox mobile API signature
const SECRET_KEY_DEFAULT = '76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O';

// --- Pure JS MD5 & HMAC-MD5 implementation ---
function md5cycle(x, k) {
  var a = x[0], b = x[1], c = x[2], d = x[3];
  a = ff(a, b, c, d, k[0], 7, -680876936);
  d = ff(d, a, b, c, k[1], 12, -389564586);
  c = ff(c, d, a, b, k[2], 17, 606105819);
  b = ff(b, c, d, a, k[3], 22, -1044525330);
  a = ff(a, b, c, d, k[4], 7, -176418897);
  d = ff(d, a, b, c, k[5], 12, 1200080426);
  c = ff(c, d, a, b, k[6], 17, -1473231341);
  b = ff(b, c, d, a, k[7], 22, -45705983);
  a = ff(a, b, c, d, k[8], 7, 1770035416);
  d = ff(d, a, b, c, k[9], 12, -1958414417);
  c = ff(c, d, a, b, k[10], 17, -42063);
  b = ff(b, c, d, a, k[11], 22, -1990404162);
  a = ff(a, b, c, d, k[12], 7, 1804603682);
  d = ff(d, a, b, c, k[13], 12, -40341101);
  c = ff(c, d, a, b, k[14], 17, -1502002290);
  b = ff(b, c, d, a, k[15], 22, 1236535329);

  a = gg(a, b, c, d, k[1], 5, -165796510);
  d = gg(d, a, b, c, k[6], 9, -1069501632);
  c = gg(c, d, a, b, k[11], 14, 643717713);
  b = gg(b, c, d, a, k[0], 20, -373897302);
  a = gg(a, b, c, d, k[5], 5, -701558691);
  d = gg(d, a, b, c, k[10], 9, 38016083);
  c = gg(c, d, a, b, k[15], 14, -660478335);
  b = gg(b, c, d, a, k[4], 20, -405537848);
  a = gg(a, b, c, d, k[9], 5, 568446438);
  d = gg(d, a, b, c, k[14], 9, -1019803690);
  c = gg(c, d, a, b, k[3], 14, -187363961);
  b = gg(b, c, d, a, k[8], 20, 1163531501);
  a = gg(a, b, c, d, k[13], 5, -1444681467);
  d = gg(d, a, b, c, k[2], 9, -51403784);
  c = gg(c, d, a, b, k[7], 14, 1735328473);
  b = gg(b, c, d, a, k[12], 20, -1926607734);

  a = hh(a, b, c, d, k[5], 4, -378558);
  d = hh(d, a, b, c, k[8], 11, -2022574463);
  c = hh(c, d, a, b, k[11], 16, 1839030562);
  b = hh(b, c, d, a, k[14], 23, -35309556);
  a = hh(a, b, c, d, k[1], 4, -1530992060);
  d = hh(d, a, b, c, k[4], 11, 1272893353);
  c = hh(c, d, a, b, k[7], 16, -1554976322);
  b = hh(b, c, d, a, k[10], 23, -1094730640);
  a = hh(a, b, c, d, k[13], 4, 681279174);
  d = hh(d, a, b, c, k[0], 11, -358537222);
  c = hh(c, d, a, b, k[3], 16, -722521979);
  b = hh(b, c, d, a, k[2], 23, 76029189);
  a = hh(a, b, c, d, k[9], 4, -640364409);
  d = hh(d, a, b, c, k[12], 11, -375361820);
  c = hh(c, d, a, b, k[15], 16, 955359744);
  b = hh(b, c, d, a, k[8], 23, -40144604);

  a = ii(a, b, c, d, k[0], 6, -198630844);
  d = ii(d, a, b, c, k[7], 10, 1126891415);
  c = ii(c, d, a, b, k[14], 15, -1416354905);
  b = ii(b, c, d, a, k[5], 21, -57434055);
  a = ii(a, b, c, d, k[12], 6, 1700485571);
  d = ii(d, a, b, c, k[3], 10, -1894980646);
  c = ii(c, d, a, b, k[10], 15, -1051523);
  b = ii(b, c, d, a, k[1], 21, -2054922799);
  a = ii(a, b, c, d, k[8], 6, 1873313359);
  d = ii(d, a, b, c, k[15], 10, -30611744);
  c = ii(c, d, a, b, k[6], 15, -1560198380);
  b = ii(b, c, d, a, k[13], 21, 1309151649);
  a = ii(a, b, c, d, k[4], 6, -145523070);
  d = ii(d, a, b, c, k[11], 10, -1120210379);
  c = ii(c, d, a, b, k[2], 15, 718787259);
  b = ii(b, c, d, a, k[9], 21, -343485551);

  x[0] = add32(a, x[0]);
  x[1] = add32(b, x[1]);
  x[2] = add32(c, x[2]);
  x[3] = add32(d, x[3]);
}

function cmn(q, a, b, x, s, t) {
  a = add32(add32(a, q), add32(x, t));
  return add32((a << s) | (a >>> (32 - s)), b);
}
function ff(a, b, c, d, x, s, t) { return cmn((b & c) | ((~b) & d), a, b, x, s, t); }
function gg(a, b, c, d, x, s, t) { return cmn((b & d) | (c & (~d)), a, b, x, s, t); }
function hh(a, b, c, d, x, s, t) { return cmn(b ^ c ^ d, a, b, x, s, t); }
function ii(a, b, c, d, x, s, t) { return cmn(c ^ (b | (~d)), a, b, x, s, t); }

function md51(s) {
  var txt = '';
  var n = s.length, state = [1732584193, -271733879, -1732584194, 271733878], i;
  for (i = 64; i <= s.length; i += 64) {
    md5cycle(state, md5blk(s.substring(i - 64, i)));
  }
  s = s.substring(i - 64);
  var tail = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (i = 0; i < s.length; i++) tail[i >> 2] |= s.charCodeAt(i) << ((i % 4) << 3);
  tail[i >> 2] |= 0x80 << ((i % 4) << 3);
  if (i > 55) {
    md5cycle(state, tail);
    for (i = 0; i < 16; i++) tail[i] = 0;
  }
  tail[14] = n * 8;
  md5cycle(state, tail);
  return state;
}

function md5blk(s) {
  var md5blks = [], i;
  for (i = 0; i < 64; i += 4) {
    md5blks[i >> 2] = s.charCodeAt(i) + (s.charCodeAt(i + 1) << 8) + (s.charCodeAt(i + 2) << 16) + (s.charCodeAt(i + 3) << 24);
  }
  return md5blks;
}

var hex_chr = '0123456789abcdef'.split('');

function rhex(n) {
  var s = '', j;
  for (j = 0; j < 4; j++) s += hex_chr[(n >> (j * 8 + 4)) & 0x0F] + hex_chr[(n >> (j * 8)) & 0x0F];
  return s;
}

function hex(x) {
  for (var i = 0; i < x.length; i++) x[i] = rhex(x[i]);
  return x.join('');
}

function md5(s) {
  return hex(md51(s));
}

function add32(a, b) {
  return (a + b) & 0xFFFFFFFF;
}

// Convert string to Uint8Array
function strToBytes(str) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i) & 0xff;
  return bytes;
}

// Base64 decode string to Uint8Array
function b64ToBytes(b64) {
  const padding = '='.repeat((4 - (b64.length % 4)) % 4);
  const base64 = (b64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

// Base64 encode Uint8Array to string
function bytesToB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

// HMAC-MD5 implementation
function hmacMd5Bytes(keyBytes, textBytes) {
  let k = new Uint8Array(64);
  if (keyBytes.length > 64) {
    const keyHex = md5(String.fromCharCode.apply(null, keyBytes));
    const hashedKey = new Uint8Array(16);
    for (let i = 0; i < 16; i++) hashedKey[i] = parseInt(keyHex.substr(i * 2, 2), 16);
    k.set(hashedKey);
  } else {
    k.set(keyBytes);
  }

  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    ipad[i] = k[i] ^ 0x36;
    opad[i] = k[i] ^ 0x5c;
  }

  let ipadStr = '';
  for (let i = 0; i < ipad.length; i++) ipadStr += String.fromCharCode(ipad[i]);
  let textStr = '';
  for (let i = 0; i < textBytes.length; i++) textStr += String.fromCharCode(textBytes[i]);

  const innerHex = md5(ipadStr + textStr);
  const innerBytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) innerBytes[i] = parseInt(innerHex.substr(i * 2, 2), 16);

  let opadStr = '';
  for (let i = 0; i < opad.length; i++) opadStr += String.fromCharCode(opad[i]);
  let innerStr = '';
  for (let i = 0; i < innerBytes.length; i++) innerStr += String.fromCharCode(innerBytes[i]);

  const outerHex = md5(opadStr + innerStr);
  const outerBytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) outerBytes[i] = parseInt(outerHex.substr(i * 2, 2), 16);

  return outerBytes;
}

function sortedQueryString(urlStr) {
  try {
    const u = new URL(urlStr, 'https://placeholder.invalid');
    const params = Array.from(u.searchParams.entries());
    if (params.length === 0) return '';
    params.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
    return params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  } catch (_) {
    return '';
  }
}

function buildCanonicalString(method, accept, contentType, url, body, tsMs) {
  let path = '';
  try {
    const u = new URL(url, 'https://placeholder.invalid');
    path = u.pathname || '';
  } catch (_) {}

  const query = sortedQueryString(url);
  const canonical = query ? `${path}?${query}` : path;

  let bodyHash = '';
  let bodyLength = '';
  if (body != null) {
    const bytes = strToBytes(body);
    const trunc = bytes.subarray(0, 102400);
    let truncStr = '';
    for (let i = 0; i < trunc.length; i++) truncStr += String.fromCharCode(trunc[i]);
    bodyHash = md5(truncStr);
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

export function generateXTrSignature(method, accept, contentType, url, body = null, tsMs = Date.now()) {
  const canonical = buildCanonicalString(method, accept, contentType, url, body, tsMs);
  const secretBytes = b64ToBytes(SECRET_KEY_DEFAULT);
  const canonicalBytes = strToBytes(canonical);
  const macBytes = hmacMd5Bytes(secretBytes, canonicalBytes);
  return `${tsMs}|2|${bytesToB64(macBytes)}`;
}

let cachedToken = null;
let tokenExpiresAt = 0;

export async function getClientMovieBoxToken(apiBase) {
  if (cachedToken && Date.now() < tokenExpiresAt) {
    return cachedToken;
  }
  try {
    const res = await fetch(`${apiBase}?action=get_token`, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const json = await res.json();
      if (json.token) {
        cachedToken = json.token;
        tokenExpiresAt = Date.now() + 15 * 60 * 1000; // 15 mins cache
        return cachedToken;
      }
    }
  } catch (e) {
    console.warn('[movieboxSearch] Failed to fetch token from backend:', e.message);
  }
  return cachedToken;
}

/**
 * Executes a direct browser CORS request to MovieBox Search API.
 * Bypasses cloud VM IP bans by using the user's unblocked residential/mobile IP.
 */
export async function directMovieBoxSearch(queryText, mediaType, token) {
  if (!queryText || !token) return [];
  const url = 'https://api.inmoviebox.com/wefeed-mobile-bff/subject-api/search';
  const targetSubjectType = mediaType === 'tv' ? 2 : mediaType === 'movie' ? 1 : undefined;

  const payload = { keyword: queryText, page: 1, perPage: 25 };
  if (targetSubjectType) payload.subjectType = targetSubjectType;

  const bodyStr = JSON.stringify(payload);
  const ts = Date.now();
  const sig = generateXTrSignature('POST', 'application/json', 'application/json', url, bodyStr, ts);

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
      'User-Agent': 'MovieBoxPro/5.2.4 (iPhone; iOS 17.4.1; Scale/3.00)',
      'x-tr-signature': sig,
    },
    body: bodyStr,
    signal: AbortSignal.timeout(5000),
  });

  if (!res.ok) {
    throw new Error(`MovieBox direct HTTP ${res.status}`);
  }

  const json = await res.json();
  const items = json?.data?.searchResults || json?.data?.items || json?.items || [];
  return items;
}
