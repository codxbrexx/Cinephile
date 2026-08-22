/**
 * functions/api/cinephile.js
 *
 * Cloudflare Pages Edge Function — proxies all /api/cinephile requests
 * directly to the Oracle Cloud VM API backend.
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function onRequest(context) {
  const { request } = context;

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

  const targetBase = "https://api.cinephile.live";
  const targetUrl = `${targetBase}${url.pathname}${url.search}`;

  // Build headers — forward original headers
  const headers = new Headers();
  for (const [key, value] of request.headers.entries()) {
    const lower = key.toLowerCase();
    if (!["host", "connection", "transfer-encoding", "te", "upgrade", "proxy-authorization", "proxy-authenticate", "trailer"].includes(lower)) {
      headers.set(key, value);
    }
  }

  // Set correct referer/origin for the target backend
  headers.set("Referer", "https://cinephile.live/");
  headers.set("Origin", "https://cinephile.live");

  try {
    const response = await fetch(targetUrl, {
      method: request.method,
      headers,
      body: request.method !== "GET" && request.method !== "HEAD" ? request.body : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(3000), // 3s timeout for backend
    });

    if (response.ok) {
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
        if (!["access-control-allow-origin", "access-control-allow-methods", "access-control-allow-headers"].includes(lower)) {
          responseHeaders.set(key, value);
        }
      }
      Object.entries(CORS_HEADERS).forEach(([k, v]) => responseHeaders.set(k, v));

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
      });
    }

    throw new Error(`Upstream returned status ${response.status}`);
  } catch (error) {
    console.warn("[CF Pages Proxy Error, trying Edge Fallback]:", error.message);

    // Edge Fallback for search and suggest if backend is down
    const q = url.searchParams.get("q") || url.searchParams.get("keyword") || "";
    if ((action === "search" || action === "suggest") && q) {
      try {
        const tmdbRes = await fetch(
          `https://api.themoviedb.org/3/search/multi?api_key=456824d3007e6cafa81f1eeabd3e6e93&query=${encodeURIComponent(q)}`,
          { signal: AbortSignal.timeout(3500) }
        );

        if (tmdbRes.ok) {
          const tmdbJson = await tmdbRes.json();
          const rawResults = tmdbJson.results || [];
          const items = rawResults
            .filter((r) => r.media_type === 'movie' || r.media_type === 'tv')
            .map((r) => {
              const name = r.title || r.name || q;
              const slugStr = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
              return {
                subjectId: String(r.id),
                title: name,
                slug: `${slugStr}-${r.id}`,
                year: (r.release_date || r.first_air_date || '').slice(0, 4) || null,
                cover: r.poster_path ? `https://image.tmdb.org/t/p/w500${r.poster_path}` : null,
                imdb: r.vote_average ? r.vote_average.toFixed(1) : '7.0',
                hasResource: true,
                subjectType: r.media_type === 'tv' ? 2 : 1,
              };
            });

          return new Response(
            JSON.stringify({ ok: true, data: items }),
            { status: 200, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
          );
        }
      } catch (fallbackErr) {
        console.error("[CF Edge TMDB Search Fallback Error]:", fallbackErr.message);
      }
    }

    return new Response(
      JSON.stringify({
        ok: false,
        error: `Failed to connect to backend: ${error.message}`,
      }),
      { status: 502, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
    );
  }
}
