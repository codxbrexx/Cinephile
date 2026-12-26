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
const H5_BASE = "https://h5-api.aoneroom.com";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
};

function stripEmojis(str) {
  if (typeof str !== "string") return str;
  return str.replace(/[\uD83C-\uDBFF][\uDC00-\uDFFF]|\uD83C[\uDDE6-\uDDFF]|[\u2600-\u27BF]/g, "").trim();
}

function isBlockedItem(name, badge) {
  const n = (name ?? "").toLowerCase();
  const b = (badge ?? "").toLowerCase();
  return (
    n.includes("marathi") || b.includes("marathi") ||
    n.includes("deool band") || n.includes("deoolband") ||
    n.includes("world cup") || n.includes("worldcup")
  );
}

function processOperatingItem(op) {
  if (op.banner) {
    const items = (op.banner.items ?? [])
      .filter((i) => i.title && !i.title.includes("Communities"))
      .map((item) => ({
        name: item.title,
        poster_url: item.image?.url ?? item.subject?.cover?.url ?? null,
        url: null,
        slug: item.detailPath ?? null,
        subjectId: item.subjectId ?? item.subject?.subjectId ?? null,
        badge: item.subject?.corner ?? null,
        subjectType: item.subjectType ?? item.subject?.subjectType ?? 1,
        year: item.subject?.releaseDate ? String(item.subject.releaseDate).slice(0, 4) : null,
        genres: item.subject?.genre
          ? Array.isArray(item.subject.genre)
            ? item.subject.genre
            : item.subject.genre.split(",").map((g) => g.trim())
          : [],
        imdb: item.subject?.imdbRatingValue ?? null,
        hasResource: item.subject?.hasResource !== false,
      }))
      .filter((m) => m.slug && m.subjectId && String(m.subjectId) !== "0" && m.hasResource !== false && !isBlockedItem(m.name, m.badge));
    return { section: "Banner", count: items.length, movies: items, more_url: null, type: "BANNER" };
  }

  const subs = op.subjects ?? [];
  const title = stripEmojis(op.title ?? "");
  if (!subs.length || !title) return null;

  const titleLower = title.toLowerCase();
  if (titleLower.includes("short tv") || titleLower.includes("hot short")) return null;

  const movies = subs
    .map((sub) => ({
      name: sub.title ?? sub.name ?? "",
      poster_url: sub.cover?.url ?? sub.thumbnail ?? null,
      url: null,
      slug: sub.detailPath ?? null,
      subjectId: sub.subjectId ?? null,
      badge: sub.corner ?? null,
      imdb: sub.imdbRatingValue ?? null,
      year: sub.releaseDate ? String(sub.releaseDate).slice(0, 4) : null,
      subjectType: sub.subjectType ?? 1,
      genres: sub.genre
        ? Array.isArray(sub.genre)
          ? sub.genre
          : sub.genre.split(",").map((g) => g.trim())
        : [],
      hasResource: sub.hasResource !== false,
    }))
    .filter((m) => m.slug && m.subjectId && String(m.subjectId) !== "0" && m.hasResource !== false && !isBlockedItem(m.name, m.badge));

  return { section: title, count: movies.length, movies, more_url: null, type: op.type ?? "SUBJECTS_MOVIE" };
}

async function fetchH5HomeFallback(tabId = null) {
  if (tabId) {
    const t = String(tabId).toLowerCase();
    const channelMap = {
      "movie": 1, "movies": 1, "2": 1,
      "tv": 2, "tvseries": 2, "series": 2, "5": 2,
      "animation": 1006, "anime": 1006, "8": 1006,
    };
    if (channelMap[t]) {
      const channelId = channelMap[t];
      const sortTitles = channelId === 1
        ? [
            { sort: "Hottest", title: "Trending Movies" },
            { sort: "ForYou", title: "Popular Movies" },
            { sort: "Latest", title: "Latest Releases" },
            { sort: "Rating", title: "Top Rated Movies" },
          ]
        : channelId === 2
        ? [
            { sort: "Hottest", title: "Trending TV Shows" },
            { sort: "ForYou", title: "Popular TV Shows" },
            { sort: "Latest", title: "Latest Series" },
            { sort: "Rating", title: "Top Rated TV Shows" },
          ]
        : [
            { sort: "Hottest", title: "Trending Anime" },
            { sort: "ForYou", title: "Popular Anime" },
            { sort: "Latest", title: "New Releases" },
            { sort: "Rating", title: "Top Rated Anime" },
          ];

      const results = await Promise.allSettled(
        sortTitles.map(async ({ sort, title }) => {
          const r = await fetch(`${H5_BASE}/wefeed-h5api-bff/subject/filter`, {
            method: "POST",
            headers: {
              "Accept": "application/json",
              "Content-Type": "application/json",
              "Origin": "https://movieboxonline.net",
              "Referer": "https://movieboxonline.net/",
            },
            body: JSON.stringify({ page: 1, perPage: 24, channelId, sort }),
            signal: AbortSignal.timeout(6000),
          });
          if (!r.ok) return null;
          const j = await r.json();
          if (j.code !== 0) return null;
          const movies = (j.data?.items ?? [])
            .map((sub) => ({
              name: sub.title ?? sub.name ?? "",
              poster_url: sub.cover?.url ?? sub.thumbnail ?? null,
              url: null,
              slug: sub.detailPath ?? null,
              subjectId: sub.subjectId ?? null,
              badge: sub.corner ?? null,
              imdb: sub.imdbRatingValue ?? null,
              year: sub.releaseDate ? String(sub.releaseDate).slice(0, 4) : null,
              subjectType: sub.subjectType ?? (channelId === 2 ? 2 : 1),
              genres: sub.genre
                ? Array.isArray(sub.genre)
                  ? sub.genre
                  : sub.genre.split(",").map((g) => g.trim())
                : [],
              hasResource: sub.hasResource !== false,
            }))
            .filter((m) => m.slug && m.subjectId && String(m.subjectId) !== "0" && m.hasResource !== false && !isBlockedItem(m.name, m.badge));
          return movies.length ? { section: title, count: movies.length, movies, more_url: null, type: "SUBJECTS_MOVIE" } : null;
        })
      );
      const tabSections = results.filter((r) => r.status === "fulfilled" && r.value).map((r) => r.value);
      if (tabSections.length > 0) {
        return { total_sections: tabSections.length, sections: tabSections };
      }
    }
  }

  const res = await fetch(`${H5_BASE}/wefeed-h5api-bff/home?host=movieboxonline.net`, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36",
      "Accept": "application/json",
    },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error(`H5 home HTTP ${res.status}`);
  const json = await res.json();
  if (json.code !== 0) throw new Error(`H5 home code ${json.code}`);
  const ops = json.data?.operatingList ?? [];
  let sections = ops.map(processOperatingItem).filter(Boolean);

  if (tabId) {
    const t = String(tabId).toLowerCase();
    if (t === "movie" || t === "movies" || t === "2") {
      sections = sections
        .map((s) => {
          const filtered = (s.movies || []).filter((m) => m.subjectType === 1);
          return filtered.length ? { ...s, count: filtered.length, movies: filtered } : null;
        })
        .filter(Boolean);
    } else if (t === "tv" || t === "tvseries" || t === "series" || t === "5") {
      sections = sections
        .map((s) => {
          const filtered = (s.movies || []).filter((m) => m.subjectType === 2);
          return filtered.length ? { ...s, count: filtered.length, movies: filtered } : null;
        })
        .filter(Boolean);
    } else if (t === "animation" || t === "anime" || t === "8") {
      sections = sections
        .map((s) => {
          const filtered = (s.movies || []).filter((m) =>
            (m.genres || []).some((g) => g.toLowerCase().includes("anime") || g.toLowerCase().includes("animation"))
          );
          return filtered.length ? { ...s, count: filtered.length, movies: filtered } : null;
        })
        .filter(Boolean);
    }
  }

  return { total_sections: sections.length, sections };
}

let _cfH5GuestToken = null;
let _cfH5GuestTokenTime = 0;

async function getCfH5GuestToken() {
  if (_cfH5GuestToken && Date.now() - _cfH5GuestTokenTime < 12 * 60 * 60 * 1000) {
    return _cfH5GuestToken;
  }
  try {
    const res = await fetch(`${H5_BASE}/wefeed-h5api-bff/home?host=movieboxonline.net`, {
      headers: { "Accept": "application/json" },
      signal: AbortSignal.timeout(4500),
    });
    const xUser = res.headers.get("x-user");
    if (xUser) {
      const parsed = JSON.parse(xUser);
      if (parsed?.token) {
        _cfH5GuestToken = parsed.token;
        _cfH5GuestTokenTime = Date.now();
        return _cfH5GuestToken;
      }
    }
  } catch (_) {}
  return null;
}

async function fetchH5SearchFallback(q, type) {
  const targetType = type === "tv" ? 2 : type === "movie" ? 1 : null;
  try {
    const tok = await getCfH5GuestToken();
    if (tok) {
      const h5Res = await fetch(`${H5_BASE}/wefeed-h5api-bff/subject/search`, {
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Content-Type": "application/json",
          "Authorization": `Bearer ${tok}`,
          "Origin": "https://movieboxonline.net",
          "Referer": "https://movieboxonline.net/",
        },
        body: JSON.stringify({ keyword: q, page: 1, perPage: 20, subjectType: targetType || 0 }),
        signal: AbortSignal.timeout(5000),
      });
      if (h5Res.ok) {
        const h5Json = await h5Res.json();
        const h5Items = h5Json?.data?.items ?? [];
        if (h5Json.code === 0 && h5Items.length > 0) {
          return h5Items
            .filter((s) => s.subjectId && s.detailPath && s.hasResource !== false && (!targetType || s.subjectType === targetType))
            .map((s) => ({
              subjectId: String(s.subjectId),
              title: s.title ?? s.name ?? q,
              slug: s.detailPath,
              detailPath: s.detailPath,
              year: s.releaseDate ? String(s.releaseDate).slice(0, 4) : null,
              cover: typeof s.cover === "string" ? s.cover : s.cover?.url ?? null,
              imdb: s.imdbRatingValue ?? null,
              hasResource: s.hasResource !== false,
              subjectType: s.subjectType ?? targetType ?? 1,
            }));
        }
      }
    }
  } catch (_) {}

  const res = await fetch(`${H5_BASE}/wefeed-h5api-bff/subject/search-suggest`, {
    method: "POST",
    headers: {
      "User-Agent": "Mozilla/5.0",
      "Content-Type": "application/json",
      "Accept": "application/json",
    },
    body: JSON.stringify({ keyword: q, perPage: 30 }),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return [];
  const json = await res.json();
  const items = json?.data?.items ?? [];
  const results = [];
  const seen = new Set();

  for (const i of items) {
    const s = i?.subject;
    if (!s || !s.subjectId || seen.has(String(s.subjectId))) continue;
    if (targetType && s.subjectType && s.subjectType !== targetType) continue;
    seen.add(String(s.subjectId));
    const titleStr = s.title || i.word || q;
    results.push({
      subjectId: String(s.subjectId),
      title: titleStr,
      slug: s.detailPath || titleStr.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""),
      year: s.releaseDate ? String(s.releaseDate).slice(0, 4) : null,
      cover: typeof s.cover === "string" ? s.cover : s.cover?.url || null,
      imdb: s.imdbRatingValue || null,
      hasResource: true,
      subjectType: s.subjectType ?? (targetType || 1),
    });
  }
  return results;
}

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

  // 3. Normal Proxy to Oracle Cloud VM Backend (with Edge fallback for home/tabcontent/search)
  const action = url.searchParams.get("action") || "";
  const isFeedOrSearch = action === "home" || action === "tabcontent" || action === "search";
  const vmTimeoutMs = isFeedOrSearch ? 4500 : 12000;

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
      signal: AbortSignal.timeout(vmTimeoutMs),
    });

    if (backendResponse.ok || !isFeedOrSearch) {
      const responseHeaders = new Headers(backendResponse.headers);
      Object.entries(CORS_HEADERS).forEach(([key, val]) => responseHeaders.set(key, val));

      return new Response(backendResponse.body, {
        status: backendResponse.status,
        headers: responseHeaders,
      });
    }
    throw new Error(`Backend HTTP ${backendResponse.status}`);
  } catch (err) {
    // Fallback directly at Cloudflare Edge if Oracle VM is down / timed out
    if (action === "home" || action === "tabcontent") {
      try {
        const tabId = action === "tabcontent" ? url.searchParams.get("tabId") : null;
        const data = await fetchH5HomeFallback(tabId);
        if (data && data.sections && data.sections.length > 0) {
          return new Response(JSON.stringify({ ok: true, data, edgeFallback: true }), {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "Cache-Control": "public, max-age=300, s-maxage=900, stale-while-revalidate=86400",
              ...CORS_HEADERS,
            },
          });
        }
      } catch (_) {}
    } else if (action === "search") {
      try {
        const q = url.searchParams.get("q") || "";
        const type = url.searchParams.get("type") || "all";
        if (q) {
          const results = await fetchH5SearchFallback(q, type);
          return new Response(JSON.stringify({ ok: true, data: results, edgeFallback: true }), {
            status: 200,
            headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS_HEADERS },
          });
        }
      } catch (_) {}
    }

    return new Response(
      JSON.stringify({ ok: false, error: `Cloudflare Edge Proxy Error: ${err.message}` }),
      { status: 502, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
    );
  }
}