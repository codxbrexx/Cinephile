/**
 * functions/api/cinephile.js
 *
 * Cloudflare Pages Edge Function — Proxies Cinephile API requests cleanly to
 * https://api.cinephile.live/api/cinephile with CORS headers.
 * 
 * Features Edge Proxy Client: Serves as high-speed Cloudflare Edge proxy
 * for bypassing datacenter IP bans on MovieBox Search API requests.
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

  // 1. Edge Proxy Client endpoint (used by Oracle Cloud VM to bypass datacenter WAF IP blocks)
  if (url.searchParams.get("action") === "proxy_client" && request.method === "POST") {
    try {
      const bodyJson = await request.json();
      const targetUrl = bodyJson.url;
      const targetHeaders = new Headers();
      Object.entries(bodyJson.headers || {}).forEach(([k, v]) => {
        const lower = k.toLowerCase();
        if (lower !== "connection" && lower !== "host" && lower !== "content-length") {
          targetHeaders.set(k, v);
        }
      });

      const proxyRes = await fetch(targetUrl, {
        method: "POST",
        headers: targetHeaders,
        body: typeof bodyJson.body === "string" ? bodyJson.body : JSON.stringify(bodyJson.body || {}),
        signal: AbortSignal.timeout(6000),
      });

      const proxyText = await proxyRes.text();
      return new Response(proxyText, {
        status: proxyRes.status,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS }
      });
    } catch (err) {
      return new Response(JSON.stringify({ ok: false, error: err.message }), {
        status: 500,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS }
      });
    }
  }

  // 2. Real-time YouTube Channel Stats (cached at Cloudflare Edge)
  if (url.searchParams.get("action") === "yt_stats") {
    try {
      const ytRes = await fetch("https://www.youtube.com/@Muntazir-Ali", {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9",
        },
        signal: AbortSignal.timeout(5000),
      });

      let count = 4980;
      if (ytRes.ok) {
        const html = await ytRes.text();
        const match = html.match(/"userInteractionCount":\s*"(\d+)"/);
        if (match && match[1]) {
          count = Number(match[1]);
        }
      }

      let formatted = `${count} subscribers`;
      if (count >= 1000000) {
        formatted = `${(count / 1000000).toFixed(2).replace(/\.00$/, "").replace(/(\.[1-9])0$/, "$1")}M subscribers`;
      } else if (count >= 1000) {
        formatted = `${(count / 1000).toFixed(2).replace(/\.00$/, "").replace(/(\.[1-9])0$/, "$1")}K subscribers`;
      }

      return new Response(
        JSON.stringify({ ok: true, count, formatted }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=180, s-maxage=300, stale-while-revalidate=86400",
            ...CORS_HEADERS,
          },
        }
      );
    } catch {
      return new Response(
        JSON.stringify({ ok: true, count: 4980, formatted: "4.98K subscribers", fallback: true }),
        {
          status: 200,
          headers: { "Content-Type": "application/json", ...CORS_HEADERS },
        }
      );
    }
  }

  // 3. Normal Proxy to Oracle Cloud VM Backend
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
      signal: AbortSignal.timeout(12000),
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