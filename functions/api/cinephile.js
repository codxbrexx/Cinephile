/**
 * functions/api/cinephile.js
 *
 * Cloudflare Pages Edge Function — proxies all /api/cinephile requests
 * to the HuggingFace Space backend securely.
 *
 * Environment Variables (set in Cloudflare Pages dashboard):
 *   HF_SPACE_URL  — e.g. https://iammuntazirali-test.hf.space
 *   HF_TOKEN      — HuggingFace read token (hf_...)
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function onRequest(context) {
  const { request, env } = context;

  // Handle CORS preflight
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const action = url.searchParams.get("action");

  if (action === "proxy_client") {
    // URL and signed headers come in the POST body to avoid browser header pollution
    let body = {};
    try {
      body = await request.json();
    } catch (_) {}

    const targetUrl = body.url;
    const signedHeaders = body.headers || {};

    if (!targetUrl) {
      return new Response(
        JSON.stringify({ ok: false, error: "Missing url in body" }),
        { status: 400, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
      );
    }

    // Explicitly set Accept-Encoding so AOneRoom does not 406.
    // Node.js fetch auto-adds it anyway, but Cloudflare Workers respects explicit headers.
    // Both runtimes auto-decompress gzip/brotli, so we strip Content-Encoding from
    // the response to prevent the browser from attempting a second decompression.
    const cleanHeaders = { ...signedHeaders };
    cleanHeaders["Accept-Encoding"] = "gzip, deflate, br";

    try {
      const response = await fetch(targetUrl, {
        method: "GET",
        headers: cleanHeaders,
        redirect: "manual",
      });

      // Pass through redirects (302s)
      if (response.status === 301 || response.status === 302 || response.status === 307 || response.status === 308) {
        const location = response.headers.get("Location");
        return new Response(null, {
          status: response.status,
          headers: {
            "Location": location,
            "Cache-Control": "no-store",
            ...CORS_HEADERS,
          },
        });
      }

      // Strip encoding/hop-by-hop headers — CF Workers already decompress,
      // forwarding Content-Encoding would cause browser to double-decompress.
      const STRIP_HEADERS = new Set([
        "content-encoding",
        "transfer-encoding",
        "access-control-allow-origin",
        "access-control-allow-methods",
        "access-control-allow-headers",
      ]);

      const responseHeaders = new Headers();
      for (const [key, value] of response.headers.entries()) {
        if (!STRIP_HEADERS.has(key.toLowerCase())) {
          responseHeaders.set(key, value);
        }
      }
      Object.entries(CORS_HEADERS).forEach(([k, v]) => responseHeaders.set(k, v));
      responseHeaders.set("Content-Type", response.headers.get("content-type") || "application/json");

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
      });

    } catch (error) {
      console.error("[CF Pages Client Proxy Error]:", error);
      return new Response(
        JSON.stringify({
          ok: false,
          error: `Proxy failed: ${error.message}`,
        }),
        { status: 502, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
      );
    }
  }

  const targetBase = (env.HF_SPACE_URL || "http://140.245.14.109").replace(/\/$/, "");
  const token = env.HF_TOKEN;

  if (!targetBase) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: "HF_SPACE_URL environment variable is not configured.",
      }),
      { status: 500, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
    );
  }

  const targetUrl = `${targetBase}${url.pathname}${url.search}`;

  // Build headers — forward original headers, inject auth
  const headers = new Headers();
  // Forward safe headers from the original request
  for (const [key, value] of request.headers.entries()) {
    const lower = key.toLowerCase();
    // Don't forward hop-by-hop headers
    if (!["host", "connection", "transfer-encoding", "te", "upgrade", "proxy-authorization", "proxy-authenticate", "trailer"].includes(lower)) {
      headers.set(key, value);
    }
  }

  // Add HF token auth if available
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  // Set correct referer so HF Space's origin check passes
  headers.set("Referer", "https://cinephile.live/");
  headers.set("Origin", "https://cinephile.live");

  try {
    const response = await fetch(targetUrl, {
      method: request.method,
      headers,
      body: request.method !== "GET" && request.method !== "HEAD" ? request.body : undefined,
      redirect: "manual", // Don't auto-follow — pass 302s through for video redirects
    });

    // Pass through redirects (302s for video/segment streaming)
    if (response.status === 301 || response.status === 302 || response.status === 307 || response.status === 308) {
      const location = response.headers.get("Location");
      return new Response(null, {
        status: response.status,
        headers: {
          "Location": location,
          "Cache-Control": "no-store",
          ...CORS_HEADERS,
        },
      });
    }

    // Build response headers — forward upstream + add CORS
    const responseHeaders = new Headers();
    for (const [key, value] of response.headers.entries()) {
      const lower = key.toLowerCase();
      // Skip headers that conflict with our CORS setup
      if (!["access-control-allow-origin", "access-control-allow-methods", "access-control-allow-headers"].includes(lower)) {
        responseHeaders.set(key, value);
      }
    }
    // Add CORS headers
    Object.entries(CORS_HEADERS).forEach(([k, v]) => responseHeaders.set(k, v));

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    });

  } catch (error) {
    console.error("[CF Pages Proxy Error]:", error);
    return new Response(
      JSON.stringify({
        ok: false,
        error: `Failed to connect to backend: ${error.message}`,
      }),
      { status: 502, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
    );
  }
}
