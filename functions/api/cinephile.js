/**
 * functions/api/cinephile.js
 *
 * Cloudflare Pages Edge Function — proxies all /api/cinephile requests
 * directly to the Oracle Cloud VM API backend with automatic Edge fallback
 * to AOneroom H5 API & TMDB if the primary server is unreachable.
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function stripEmojis(str) {
  if (typeof str !== 'string') return str;
  return str.replace(/[\uD83C-\uDBFF][\uDC00-\uDFFF]|\uD83C[\uDDE6-\uDDFF]|[\u2600-\u27BF]/g, '').trim();
}

function processOperatingItem(op) {
  if (op.banner) {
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
      return !nameLower.includes('marathi') && !badgeLower.includes('marathi');
    });
    return { section: 'Banner', count: filteredItems.length, movies: filteredItems, more_url: null, type: 'BANNER' };
  }

  const subs = op.subjects ?? [];
  const title = stripEmojis(op.title ?? '');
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
    return !nameLower.includes('marathi') && !badgeLower.includes('marathi');
  });

  return { section: title, count: filteredMovies.length, movies: filteredMovies, more_url: null, type: op.type ?? 'SUBJECTS_MOVIE' };
}

export async function onRequest(context) {
  const { request } = context;

  // Handle CORS preflight
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "home";

  if (action === "proxy_client") {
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

    const cleanHeaders = { ...signedHeaders };
    cleanHeaders["Accept-Encoding"] = "gzip, deflate, br";

    try {
      const response = await fetch(targetUrl, {
        method: "GET",
        headers: cleanHeaders,
        redirect: "manual",
      });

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
      return new Response(
        JSON.stringify({ ok: false, error: `Proxy failed: ${error.message}` }),
        { status: 502, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
      );
    }
  }

  // 1. Try Primary Cloud Server (1.2s timeout so Cloudflare does not wait/hang)
  const targetBase = "https://api.cinephile.live";
  const targetUrl = `${targetBase}${url.pathname}${url.search}`;

  const headers = new Headers();
  for (const [key, value] of request.headers.entries()) {
    const lower = key.toLowerCase();
    if (!["host", "connection", "transfer-encoding", "te", "upgrade", "proxy-authorization", "proxy-authenticate", "trailer"].includes(lower)) {
      headers.set(key, value);
    }
  }

  headers.set("Referer", "https://cinephile.live/");
  headers.set("Origin", "https://cinephile.live");

  try {
    const response = await fetch(targetUrl, {
      method: request.method,
      headers,
      body: request.method !== "GET" && request.method !== "HEAD" ? request.body : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(1200), // 1.2s timeout for primary backend
    });

    if (response.ok) {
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
    console.warn("[CF Pages Backend Proxy Error, activating Edge Direct Fallback]:", error.message);

    // 2. Direct H5 API Fallback for Home & Tab Content
    if (action === "home" || action === "tabcontent") {
      try {
        const h5Res = await fetch("https://h5-api.aoneroom.com/wefeed-h5api-bff/home", {
          headers: {
            "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4_1 like Mac OS X)",
            "Accept": "application/json"
          },
          signal: AbortSignal.timeout(4000)
        });

        if (h5Res.ok) {
          const h5Json = await h5Res.json();
          const ops = h5Json.data?.operatingList ?? [];
          const sections = ops.map(processOperatingItem).filter(Boolean);
          const result = { ok: true, data: { total_sections: sections.length, sections } };

          return new Response(
            JSON.stringify(result),
            { status: 200, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
          );
        }
      } catch (h5Err) {
        console.error("[CF Edge H5 Home Fallback Error]:", h5Err.message);
      }
    }

    // 3. Edge Fallback for Search & Suggest via TMDB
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
