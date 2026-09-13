/**
 * functions/api/cinephile.js
 *
 * Cloudflare Pages Edge Function — Proxies Cinephile API requests cleanly to
 * https://api.cinephile.live/api/cinephile with CORS headers.
 */

const BACKEND_URL = "https://api.cinephile.live/api/cinephile";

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
  const targetUrl = `${BACKEND_URL}${url.search}`;

  const forwardHeaders = new Headers();
  forwardHeaders.set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36");
  forwardHeaders.set("Accept", "application/json, text/plain, */*");
  if (request.headers.has("content-type")) {
    forwardHeaders.set("Content-Type", request.headers.get("content-type"));
  }

  try {
    const backendResponse = await fetch(targetUrl, {
      method: request.method,
      headers: forwardHeaders,
      body: request.method !== "GET" && request.method !== "HEAD" ? request.body : null,
      signal: AbortSignal.timeout(4000),
    });

    const responseHeaders = new Headers(backendResponse.headers);
    Object.entries(CORS_HEADERS).forEach(([key, val]) => responseHeaders.set(key, val));

    return new Response(backendResponse.body, {
      status: backendResponse.status,
      headers: responseHeaders,
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: `Cloudflare Edge Proxy Error: ${err.message}` }),
      { status: 502, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
    );
  }
}