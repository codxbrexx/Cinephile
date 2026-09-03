/**
 * functions/api/cinephile.js
 *
 * Cloudflare Pages Edge Function — Proxies all /api/cinephile requests directly to
 * the Oracle Cloud high-performance cached backend (140.245.14.109).
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
};

export async function onRequest(context) {
  const { request } = context;

  // Handle CORS preflight
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const targetUrl = `http://140.245.14.109/api/cinephile${url.search}`;

  try {
    const forwardHeaders = new Headers(request.headers);
    forwardHeaders.set("Host", "140.245.14.109");

    // Prevent IP spoofing: always override x-forwarded-for with Cloudflare's
    // verified client IP so Oracle's rate limiter sees the real user IP,
    // not a browser-supplied (attacker-controlled) value.
    const cfIp = request.headers.get("cf-connecting-ip");
    if (cfIp) {
      forwardHeaders.set("x-forwarded-for", cfIp);
      forwardHeaders.set("cf-connecting-ip", cfIp);
    }

    const fetchOpts = {
      method: request.method,
      headers: forwardHeaders,
    };

    if (request.method !== "GET" && request.method !== "HEAD") {
      fetchOpts.body = await request.arrayBuffer();
    }

    const res = await fetch(targetUrl, fetchOpts);

    const responseHeaders = new Headers(res.headers);
    Object.entries(CORS_HEADERS).forEach(([k, v]) => responseHeaders.set(k, v));

    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: responseHeaders,
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: `Oracle Edge Proxy Error: ${err.message}` }),
      { status: 502, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
    );
  }
}