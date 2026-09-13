/**
 * functions/api/cinephile.js
 *
 * Cloudflare Pages Edge Function — Proxies Cinephile API requests cleanly to
 * https://api.cinephile.live/api/cinephile with CORS headers.
 * 
 * Features Edge Search Fallback: If Oracle Cloud VM IP is blocked by MovieBox WAF
 * for search queries, Cloudflare Edge seamlessly executes the pre-signed MovieBox
 * search request directly from Cloudflare's unblocked edge network IPs!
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
      signal: AbortSignal.timeout(6000),
    });

    const isSearchAction = url.searchParams.get("action") === "search";

    if (isSearchAction && backendResponse.ok) {
      const text = await backendResponse.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch (_) {}

      // If backend returned empty data [] and provided pre-signed edgeSearch request:
      if (json && json.ok && Array.isArray(json.data) && json.data.length === 0 && json.edgeSearch && json.edgeSearch.url) {
        try {
          const edgeHeaders = new Headers();
          Object.entries(json.edgeSearch.headers || {}).forEach(([k, v]) => {
            const lowerK = k.toLowerCase();
            if (lowerK !== "connection" && lowerK !== "host" && lowerK !== "content-length") {
              edgeHeaders.set(k, v);
            }
          });

          const edgeRes = await fetch(json.edgeSearch.url, {
            method: "POST",
            headers: edgeHeaders,
            body: json.edgeSearch.body,
            signal: AbortSignal.timeout(5000),
          });

          if (edgeRes.ok) {
            const edgeJson = await edgeRes.json();
            const rawItems = edgeJson?.data?.searchResults || edgeJson?.data?.items || edgeJson?.items || [];
            if (Array.isArray(rawItems) && rawItems.length > 0) {
              const formattedItems = rawItems
                .map(item => ({
                  subjectId: String(item.subjectId || item.id),
                  title: item.title || item.name,
                  slug: item.detailPath || (item.title ? item.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') : null),
                  year: item.releaseDate ? String(item.releaseDate).slice(0, 4) : (item.year ? String(item.year) : null),
                  cover: typeof item.cover === 'string' ? item.cover : (item.cover?.url || null),
                  imdb: item.imdbRatingValue || item.imdb || null,
                  hasResource: item.hasResource ?? true,
                  subjectType: item.subjectType ?? 1,
                  source: 'aoneroom',
                }))
                .filter(i => i.subjectId && i.title);

              return new Response(JSON.stringify({ ok: true, data: formattedItems }), {
                status: 200,
                headers: { "Content-Type": "application/json", ...CORS_HEADERS }
              });
            }
          } else {
            console.warn(`[Cloudflare Edge] Edge MovieBox returned HTTP ${edgeRes.status}`);
          }
        } catch (edgeErr) {
          console.warn("[Cloudflare Edge] Edge MovieBox search error:", edgeErr.message);
        }
      }

      const responseHeaders = new Headers(backendResponse.headers);
      Object.entries(CORS_HEADERS).forEach(([key, val]) => responseHeaders.set(key, val));
      return new Response(text, { status: backendResponse.status, headers: responseHeaders });
    }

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