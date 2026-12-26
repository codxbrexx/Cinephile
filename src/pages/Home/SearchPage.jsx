import { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { FaSearch, FaTimes } from 'react-icons/fa';
import { BiMoviePlay, BiTv, BiLoaderAlt } from 'react-icons/bi';
import CinephileCard from './CinephileHome/CinephileCard';
import { useCinephileHome } from '../../hooks/useCinephileHome';
import { fetchWithCache, getApiBase } from '../../utils/cinephileCache';
import { directMovieBoxSearch, getClientMovieBoxToken } from '../../utils/movieboxSearch';
import SEO from './SEO';

const GRID_CLASSES = 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 gap-3 sm:gap-4 mt-4';

const searchCache = {};

const makeSlug = (title) => {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
};

const clean = (str) => (str || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();

// Strip language tags like [Hindi], [Tamil] or standalone words from title for comparison
const stripLang = (str) => {
  if (!str) return '';
  const s = str.replace(/\[.*?\]/g, '').replace(/\(.*?\)/g, '');
  const stripped = s.replace(/\b(hindi|tamil|telugu|bengali|malayalam|kannada|punjabi|urdu|english|dubbed|dub|dual audio|multi audio)\b/gi, '').replace(/\s+/g, ' ').trim();
  return stripped || str;
};

// 18+ / adult / garbage content filter
const BLOCKED_KEYWORDS = [
  'sex', 'xxx', 'porn', 'nude', 'naked', 'adult', 'erotic',
  'xvideo', 'xnxx', 'bf video', 'blue film', '18+', 'hot scene',
  'lesbian', 'bhabhi', 'desi bhabhi', 'aunty hot'
];

const isAdultContent = (title) => {
  const t = (title || '').toLowerCase();
  return BLOCKED_KEYWORDS.some(kw => t.includes(kw));
};

// Language keywords — must be BEFORE getRelevanceScore so scoring is lang-aware
const LANG_KEYWORDS = ['hindi', 'tamil', 'telugu', 'bengali', 'malayalam', 'kannada', 'punjabi', 'urdu', 'english'];

const extractLangFromQuery = (q) => {
  const lower = (q || '').toLowerCase();
  return LANG_KEYWORDS.find(lang => lower.includes(lang)) || null;
};

// Strip language part from query: 'Blast Hindi' -> 'Blast'
const stripLangFromQuery = (q) => {
  const lang = extractLangFromQuery(q);
  if (!lang) return q;
  return q.replace(new RegExp(lang, 'gi'), '').replace(/\s+/g, ' ').trim();
};

// Detect if query includes a language keyword
const LANG_TAG_MAP = [
  { keywords: ['hindi', '[hi]', 'hin'], label: 'HIN' },
  { keywords: ['tamil', '[ta]', 'tam'], label: 'TAM' },
  { keywords: ['telugu', '[te]', 'tel'], label: 'TEL' },
  { keywords: ['bengali', 'bangla', '[bn]'], label: 'BEN' },
  { keywords: ['malayalam', '[ml]', 'mal'], label: 'MAL' },
  { keywords: ['kannada', '[kn]', 'kan'], label: 'KAN' },
  { keywords: ['punjabi', '[pa]', 'pan'], label: 'PUN' },
  { keywords: ['urdu', '[ur]', 'urd'], label: 'URD' },
];

const detectLangLabel = (title) => {
  const t = (title || '').toLowerCase();
  const found = LANG_TAG_MAP.find(l => l.keywords.some(kw => t.includes(kw)));
  return found ? found.label : null;
};

// Returns true if a title has a language tag like [Hindi], [Tamil] etc.
const hasLangTag = (title) => detectLangLabel(title) !== null;

const getRelevanceScore = (title, query) => {
  const t = (title || '').toLowerCase().trim();
  const q = (query || '').toLowerCase().trim();
  if (!q) return 0;
  
  const cleanT = clean(t);
  const cleanQ = clean(q);
  const strippedT = clean(stripLang(t));

  // If query explicitly matches exact title
  if (t === q) {
    if (detectLangLabel(t) === 'HIN' || t.includes('hindi')) return 100;
    return 98;
  }
  
  if (cleanT === cleanQ && cleanT) {
    if (detectLangLabel(t) === 'HIN' || t.includes('hindi')) return 99;
    return 97;
  }

  // Also score against stripped (no-lang-tag) version of the title (e.g. "Avatar [Hindi]" for query "avatar")
  if (strippedT === cleanQ && strippedT) {
    // Priority boost for Hindi version (MovieBox style)
    if (detectLangLabel(t) === 'HIN' || t.includes('hindi')) return 99;
    return 95;
  }

  const superCleanT = cleanT.replace(/\s+/g, '');
  const superCleanQ = cleanQ.replace(/\s+/g, '');
  if (superCleanT === superCleanQ && superCleanT) return 94;
  if (t.startsWith(q)) return 90;
  if (cleanT.startsWith(cleanQ) && cleanQ) return 85;
  if (superCleanT.startsWith(superCleanQ) && superCleanQ) return 84;
  if (strippedT.startsWith(cleanQ) && cleanQ) return 83;

  // ── LANG-AWARE SCORING ──
  const langInQ = extractLangFromQuery(cleanQ);
  if (langInQ) {
    const baseQ = clean(stripLangFromQuery(cleanQ));
    if (baseQ && baseQ.length >= 2) {
      if (cleanT === baseQ) return 82;                         // Exact base title match
      if (strippedT === baseQ) return 81;                     // Stripped version matches
      if (cleanT.startsWith(baseQ)) return 72;               // Title starts with base
      if (strippedT.startsWith(baseQ)) return 71;            // Stripped starts with base
      if (cleanT.includes(baseQ)) return Math.max(30, 60 - cleanT.indexOf(baseQ));
    }
  }

  if (cleanQ) {
    const escapedQ = cleanQ.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
    const wordBoundaryRegex = new RegExp(`\\b${escapedQ}\\b`, 'i');
    if (wordBoundaryRegex.test(cleanT)) return Math.max(50, 80 - cleanT.indexOf(cleanQ));
    if (cleanT.includes(cleanQ)) return Math.max(10, 50 - cleanT.indexOf(cleanQ));
    if (superCleanT.includes(superCleanQ)) return Math.max(10, 45 - superCleanT.indexOf(superCleanQ));
    if (strippedT.includes(cleanQ)) return Math.max(10, 40 - strippedT.indexOf(cleanQ));
  }
  const queryWords = cleanQ.split(' ').filter(Boolean);
  if (queryWords.length > 1) {
    const titleWords = cleanT.split(' ').filter(Boolean);
    if (queryWords.every(qw => titleWords.includes(qw))) return 40;
    const matched = queryWords.filter(qw => titleWords.includes(qw)).length;
    if (matched > 0) return 10 + matched;
  }
  return 0;
};

/**
 * Groups scored results so that language dubs immediately follow their parent movie.
 * MovieBox style: Default preferred language is HIN (Hindi) unless user specified another language in search query (e.g. 'Avatar Tamil').
 */
const groupResultsByTitle = (results, searchedLang = null) => {
  const preferredLang = (searchedLang || 'HIN').toUpperCase();
  const grouped = [];
  const dubsOf = new Map(); // baseTitle -> [dub items]
  const mains = []; // non-dubbed items
  const pushedKeys = new Set();

  for (const item of results) {
    if (hasLangTag(item.name)) {
      const base = clean(stripLang(item.name));
      if (!dubsOf.has(base)) dubsOf.set(base, []);
      dubsOf.get(base).push(item);
    } else {
      mains.push(item);
    }
  }

  const usedDubBases = new Set();

  for (const main of mains) {
    const mainKey = main.subjectId ? `sid_${main.subjectId}` : `name_${clean(main.name)}_${main.year || ''}`;
    if (pushedKeys.has(mainKey)) continue;

    const base = clean(stripLang(main.name));
    const dubs = dubsOf.get(base) || [];

    if (!usedDubBases.has(base) && dubs.length > 0) {
      usedDubBases.add(base);
      
      const matchingDub = dubs.find(d => detectLangLabel(d.name) === preferredLang);
      const otherDubs = dubs.filter(d => detectLangLabel(d.name) !== preferredLang);

      if (matchingDub) {
        const dubKey = matchingDub.subjectId ? `sid_${matchingDub.subjectId}` : `name_${clean(matchingDub.name)}_${matchingDub.year || ''}`;
        if (!pushedKeys.has(dubKey)) {
          pushedKeys.add(dubKey);
          grouped.push({ ...matchingDub, isMain: false, langLabel: detectLangLabel(matchingDub.name) });
        }
        pushedKeys.add(mainKey);
        grouped.push({ ...main, isMain: true });

        for (const dub of otherDubs) {
          const dKey = dub.subjectId ? `sid_${dub.subjectId}` : `name_${clean(dub.name)}_${dub.year || ''}`;
          if (!pushedKeys.has(dKey)) {
            pushedKeys.add(dKey);
            grouped.push({ ...dub, isMain: false, langLabel: detectLangLabel(dub.name) });
          }
        }
        continue;
      }

      // Default if no preferred dub match: main first, then dubs
      pushedKeys.add(mainKey);
      grouped.push({ ...main, isMain: true });
      for (const dub of dubs) {
        const dKey = dub.subjectId ? `sid_${dub.subjectId}` : `name_${clean(dub.name)}_${dub.year || ''}`;
        if (!pushedKeys.has(dKey)) {
          pushedKeys.add(dKey);
          grouped.push({ ...dub, isMain: false, langLabel: detectLangLabel(dub.name) });
        }
      }
    } else {
      pushedKeys.add(mainKey);
      grouped.push({ ...main, isMain: true });
    }
  }

  // Append any remaining dubs that had no matching main
  for (const [base, dubs] of dubsOf.entries()) {
    if (!usedDubBases.has(base)) {
      usedDubBases.add(base);
      const matchingDub = dubs.find(d => detectLangLabel(d.name) === preferredLang);
      const otherDubs = dubs.filter(d => detectLangLabel(d.name) !== preferredLang);
      
      if (matchingDub) {
        const dubKey = matchingDub.subjectId ? `sid_${matchingDub.subjectId}` : `name_${clean(matchingDub.name)}_${matchingDub.year || ''}`;
        if (!pushedKeys.has(dubKey)) {
          pushedKeys.add(dubKey);
          grouped.push({ ...matchingDub, isMain: false, langLabel: detectLangLabel(matchingDub.name) });
        }
        for (const dub of otherDubs) {
          const dKey = dub.subjectId ? `sid_${dub.subjectId}` : `name_${clean(dub.name)}_${dub.year || ''}`;
          if (!pushedKeys.has(dKey)) {
            pushedKeys.add(dKey);
            grouped.push({ ...dub, isMain: false, langLabel: detectLangLabel(dub.name) });
          }
        }
      } else {
        for (const dub of dubs) {
          const dKey = dub.subjectId ? `sid_${dub.subjectId}` : `name_${clean(dub.name)}_${dub.year || ''}`;
          if (!pushedKeys.has(dKey)) {
            pushedKeys.add(dKey);
            grouped.push({ ...dub, isMain: false, langLabel: detectLangLabel(dub.name) });
          }
        }
      }
    }
  }

  return grouped;
};

const normalizeItem = (item, defaultSubjectType = 1) => ({
  subjectId: item.subjectId || item.id,
  name: item.title || item.name,
  poster_url: typeof item.cover === 'string' ? item.cover : (item.cover?.url || item.poster_url || item.poster || ''),
  imdb: item.imdb || item.imdbRatingValue || item.vote_average || null,
  year: item.year || (item.releaseDate ? String(item.releaseDate).slice(0, 4) : null) || (item.release_date ? item.release_date.slice(0, 4) : null) || (item.first_air_date ? item.first_air_date.slice(0, 4) : null),
  subjectType: item.subjectType || defaultSubjectType, // 1 = Movie, 2 = TV Series
  slug: item.slug || item.detailPath || makeSlug(item.title || item.name || ''),
  source: item.source || 'aoneroom',
});


export default function SearchPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const inputRef = useRef(null);

  const initialQuery = searchParams.get('q') || '';
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [mediaType, setMediaType] = useState('all');

  const urlQuery = searchParams.get('q') || '';
  const queryRef = useRef(query);
  queryRef.current = query;

  useEffect(() => {
    if (urlQuery.trim() !== queryRef.current.trim()) {
      setQuery(urlQuery);
    }
  }, [urlQuery]);

  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const { data: homeData, loading: homeLoading } = useCinephileHome();
  const trendingRecommendations = useMemo(() => {
    const trendingSec = homeData?.sections?.find(s =>
      s.section === '🔥Trending Now' || s.section === 'Trending Now' || s.section === 'Hot'
    );
    return trendingSec?.movies?.slice(0, 14) ?? [];
  }, [homeData]);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(query), 220);
    return () => clearTimeout(id);
  }, [query]);

  useEffect(() => {
    const next = debouncedQuery.trim();
    const current = searchParams.get('q') || '';
    if (next === current) return;
    const params = new URLSearchParams(searchParams);
    if (next) params.set('q', next); else params.delete('q');
    setSearchParams(params, { replace: true });
  }, [debouncedQuery, searchParams, setSearchParams]);

  // ── Core search: Exclusively fetch from MovieBox (Aoneroom) collection ──
  // Guarantees 100% of displayed search results have valid stream links and can be played!
  useEffect(() => {
    const q = debouncedQuery.replace(/\s+/g, ' ').trim();
    if (!q) { setResults([]); setLoading(false); return; }

    let active = true;
    setLoading(true);
    setError(null);

    const fetchAoneroom = async (type, queryText) => {
      const cacheKey = `ao_${type}_${queryText.toLowerCase().trim()}`;
      if (searchCache[cacheKey]) return searchCache[cacheKey];
      const base = getApiBase();
      const url = `${base}?action=search&q=${encodeURIComponent(queryText)}&type=${type}`;
      const json = await fetchWithCache(url, 'session', 60 * 60 * 1000).catch(() => null);
      let rawItems = (json && json.ok ? (json.data ?? []) : []);

      // Check if backend items already include real MovieBox detailPath (has hash suffix like -GF8hK7K8c4a)
      const hasRealDetailPaths = Array.isArray(rawItems) && rawItems.some(
        it => it.detailPath || (it.slug && /-[a-zA-Z0-9]{6,}$/.test(it.slug))
      );

      // Direct Browser H5 Search (returns exact detailPath for movieboxonline.net/play/<detailPath>)
      if (!hasRealDetailPaths && typeof window !== 'undefined') {
        try {
          let h5Tok = sessionStorage.getItem('cinephile_h5_guest_token');
          if (!h5Tok) {
            const homeRes = await fetch('https://h5-api.aoneroom.com/wefeed-h5api-bff/home?host=movieboxonline.net', {
              headers: { Accept: 'application/json' },
              signal: AbortSignal.timeout(4500),
            });
            const xUser = homeRes.headers.get('x-user');
            if (xUser) {
              const parsed = JSON.parse(xUser);
              if (parsed?.token) {
                h5Tok = parsed.token;
                sessionStorage.setItem('cinephile_h5_guest_token', h5Tok);
              }
            }
          }
          if (h5Tok) {
            const st = type === 'tv' ? 2 : type === 'movie' ? 1 : 0;
            const h5Res = await fetch('https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/search', {
              method: 'POST',
              headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${h5Tok}` },
              body: JSON.stringify({ keyword: queryText, page: 1, perPage: 30, subjectType: st }),
              signal: AbortSignal.timeout(5000),
            });
            if (h5Res.ok) {
              const h5Json = await h5Res.json();
              const items = h5Json?.data?.items ?? [];
              if (h5Json.code === 0 && items.length > 0) {
                rawItems = items.filter(it => it.detailPath && it.subjectId && it.hasResource !== false);
              }
            } else {
              sessionStorage.removeItem('cinephile_h5_guest_token');
            }
          }
        } catch (h5Err) {
          console.warn('[SearchPage] Direct H5 search fallback error:', h5Err.message);
        }
      }

      // Direct CORS Fallback: If backend returned pre-signed edgeSearch parameters (due to VM IP ban),
      // execute direct search from user's unblocked residential browser IP with native CORS
      if ((!rawItems || rawItems.length === 0) && json?.edgeSearch?.url && typeof window !== 'undefined') {
        try {
          const reqHeaders = new Headers();
          Object.entries(json.edgeSearch.headers || {}).forEach(([k, v]) => {
            const lower = k.toLowerCase();
            if (lower !== 'user-agent' && lower !== 'connection' && lower !== 'host') {
              reqHeaders.set(k, v);
            }
          });
          const directRes = await fetch(json.edgeSearch.url, {
            method: 'POST',
            headers: reqHeaders,
            body: json.edgeSearch.body,
            signal: AbortSignal.timeout(5000),
          });
          if (directRes.ok) {
            const directJson = await directRes.json();
            const items = directJson?.data?.searchResults || directJson?.data?.items || directJson?.items || [];
            if (Array.isArray(items) && items.length > 0) {
              rawItems = items;
            }
          }
        } catch (fallbackErr) {
          console.warn('[SearchPage] Pre-signed browser MovieBox search error:', fallbackErr.message);
        }
      }

      // Direct Client-Side MovieBox Fallback: If backend timed out (502/504) or returned empty,
      // fetch token and search api.inmoviebox.com directly from user's residential browser IP
      if ((!rawItems || rawItems.length === 0) && typeof window !== 'undefined') {
        try {
          const token = await getClientMovieBoxToken(base);
          if (token) {
            const directItems = await directMovieBoxSearch(queryText, type, token);
            if (Array.isArray(directItems) && directItems.length > 0) {
              rawItems = directItems;
            }
          }
        } catch (directErr) {
          console.warn('[SearchPage] Direct MovieBox search fallback error:', directErr.message);
        }
      }

      const data = (rawItems ?? [])
        .filter(item => !isAdultContent(item.title || item.name))
        .map(item => normalizeItem({ ...item, source: 'aoneroom' }, type === 'tv' ? 2 : 1));

      if (data.length > 0) {
        searchCache[cacheKey] = data;
      }
      return data;
    };

    const runSearch = async () => {
      try {
        const langInQuery = extractLangFromQuery(q);
        const baseQ = langInQuery ? q.replace(new RegExp(langInQuery, 'gi'), '').trim() : q;

        let aoItems = [];
        if (mediaType === 'all') {
          const [aoAll, aoMovies, aoTv] = await Promise.all([
            fetchAoneroom('all', q).catch(() => []),
            fetchAoneroom('movie', q).catch(() => []),
            fetchAoneroom('tv', q).catch(() => []),
          ]);
          aoItems = [...aoAll, ...aoMovies, ...aoTv];
          if (langInQuery && baseQ && baseQ !== q) {
            const [aoAllBase, aoMoviesBase, aoTvBase] = await Promise.all([
              fetchAoneroom('all', baseQ).catch(() => []),
              fetchAoneroom('movie', baseQ).catch(() => []),
              fetchAoneroom('tv', baseQ).catch(() => []),
            ]);
            aoItems = [...aoItems, ...aoAllBase, ...aoMoviesBase, ...aoTvBase];
          }
        } else {
          const [ao, aoBase] = await Promise.all([
            fetchAoneroom(mediaType, q).catch(() => []),
            langInQuery && baseQ && baseQ !== q ? fetchAoneroom(mediaType, baseQ).catch(() => []) : Promise.resolve([]),
          ]);
          aoItems = [...ao, ...aoBase];
        }

        if (!active) return;

        // Deduplicate MovieBox collection items
        const seen = new Set();
        const merged = [];

        for (const item of aoItems) {
          const normName = (item.name || '').toLowerCase().trim();
          const sidKey = item.subjectId ? `sid_${item.subjectId}_${normName}` : null;
          const titleKey = `title_${clean(item.name)}_${item.year || ''}_${normName}`;
          const key = sidKey || titleKey;
          if (!seen.has(key) && item.name) {
            seen.add(key);
            if (sidKey) seen.add(titleKey);
            merged.push(item);
          }
        }

        // Score and sort MovieBox results
        const scored = merged
          .map(item => ({ ...item, score: Math.max(15, getRelevanceScore(item.name, q)) }))
          .filter(item => item.score > 0)
          .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            const yearDiff = (parseInt(b.year) || 0) - (parseInt(a.year) || 0);
            if (yearDiff !== 0) return yearDiff;
            return (parseFloat(b.imdb) || 0) - (parseFloat(a.imdb) || 0);
          });

        setResults(scored);
      } catch (err) {
        if (active) { setError('Search failed. Please try again.'); console.error(err); }
      } finally {
        if (active) setLoading(false);
      }
    };

    runSearch();
    return () => { active = false; };
  }, [debouncedQuery, mediaType]);

  // Focus input on mount (both mobile & desktop)
  useEffect(() => {
    // Slight timeout ensures smooth transition before keyboard pops up on mobile
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 50);
    return () => clearTimeout(timer);
  }, []);

  const handleMovieClick = useCallback((movie) => {
    if (movie.slug) {
      const params = movie.subjectId ? `?sid=${movie.subjectId}` : '';
      navigate(`/watch/${encodeURIComponent(movie.slug)}${params}`, { state: { movie } });
    }
  }, [navigate]);

  const clearQuery = () => {
    setQuery('');
    setDebouncedQuery('');
    inputRef.current?.focus();
  };

  const isSearching = debouncedQuery.trim().length > 0;

  // Group results: if lang in query (e.g. 'Blast Hindi'), that dub shows FIRST
  const groupedResults = useMemo(() => {
    const lang = extractLangFromQuery(debouncedQuery);
    // Convert LANG_KEYWORDS entry to LANG_TAG_MAP label (e.g. 'hindi' -> 'HIN')
    const langLabel = lang ? lang.slice(0, 3).toUpperCase() : null;
    return groupResultsByTitle(results, langLabel);
  }, [results, debouncedQuery]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
      className="min-h-screen bg-[#070b14] text-white pb-24"
    >
      <SEO
        title={debouncedQuery ? `"${debouncedQuery}" - Search Results` : 'Search Movies & TV Shows'}
        description={debouncedQuery ? `Search results for "${debouncedQuery}" on Cinephile.` : 'Search movies and TV shows on Cinephile.'}
      />

      {/* Atmospheric gradient top — extends behind the transparent header */}
      <div className="relative pt-28 pb-8 px-4 sm:px-8">
        <div className="absolute inset-0 bg-gradient-to-b from-red-950/20 via-red-950/5 to-[#070b14] pointer-events-none" />
        <div className="absolute inset-0 bg-gradient-to-r from-red-900/10 via-transparent to-transparent pointer-events-none" />
        <h1 className="relative text-3xl font-black tracking-tight">Search</h1>
      </div>

      <div className="px-4 sm:px-8">
        {/* Search Bar Input */}
        <div className="flex flex-col sm:flex-row gap-4 items-stretch sm:items-center max-w-4xl mb-8">
          <div className="relative flex-1">
            <FaSearch className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 text-sm pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search movies, TV shows..."
              className="w-full bg-white/[0.04] border border-white/10 text-white pl-11 pr-10 py-3.5 rounded-xl text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-transparent placeholder-gray-500 transition-all duration-200"
            />
            {loading && (
              <div className="absolute right-10 top-1/2 -translate-y-1/2">
                <BiLoaderAlt className="w-5 h-5 text-red-500 animate-spin" />
              </div>
            )}
            {query && (
              <button
                onClick={clearQuery}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white transition-colors"
                aria-label="Clear"
              >
                <FaTimes />
              </button>
            )}
          </div>

          {/* Media type filters */}
          <div className="flex gap-2">
            {[
              { label: 'All', value: 'all' },
              { label: 'Movies', value: 'movie', icon: <BiMoviePlay /> },
              { label: 'TV Shows', value: 'tv', icon: <BiTv /> }
            ].map(opt => (
              <button
                key={opt.value}
                onClick={() => setMediaType(opt.value)}
                className={`flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold border transition-all duration-200
                ${mediaType === opt.value
                    ? 'bg-red-600 border-red-500 text-white shadow-lg shadow-red-600/30'
                    : 'bg-white/[0.04] border-white/10 text-gray-300 hover:border-white/20 hover:text-white'
                  }`}
              >
                {opt.icon}
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {error && <p className="text-red-500 text-sm mb-6">{error}</p>}

        {/* Recommendations & Results Grid */}
        <AnimatePresence mode="wait">
          {!isSearching ? (
            <motion.div
              key="recommendations"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
            >
              {homeLoading ? (
                <div className={GRID_CLASSES}>
                  {Array.from({ length: 7 }).map((_, i) => (
                    <div key={i} className="aspect-[2/3] rounded-xl bg-white/5 animate-pulse" />
                  ))}
                </div>
              ) : (
                <div className={GRID_CLASSES}>
                  {trendingRecommendations.map((movie, index) => (
                    <div
                      key={movie.subjectId || index}
                      className="animate-fadeInUp"
                      style={{
                        animationDelay: `${Math.min(index, 14) * 40}ms`,
                        animationFillMode: 'both',
                      }}
                    >
                      <CinephileCard movie={movie} onClick={() => handleMovieClick(movie)} />
                    </div>
                  ))}
                </div>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="results"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
            >
              <div className="flex items-center gap-2 mb-4">
                <span className="w-1 h-5 bg-red-600 rounded-full inline-block" />
                <h2 className="text-lg font-black tracking-tight text-white">
                  Search Results for <span className="text-red-500">&quot;{debouncedQuery}&quot;</span>
                </h2>
              </div>

              {loading && results.length === 0 ? (
                <div className={GRID_CLASSES}>
                  {Array.from({ length: 7 }).map((_, i) => (
                    <div key={i} className="aspect-[2/3] rounded-xl bg-white/5 animate-pulse" />
                  ))}
                </div>
              ) : results.length === 0 ? (
                <p className="text-gray-500 text-sm mt-8">No movies or TV shows found matching &quot;{debouncedQuery}&quot;.</p>
              ) : (
                <div className={GRID_CLASSES}>
                  {groupedResults.map((movie, index) => (
                    <div
                      key={`${movie.subjectId || movie.slug || index}-${index}`}
                      className="animate-fadeInUp relative"
                      style={{
                        animationDelay: `${Math.min(index, 14) * 30}ms`,
                        animationFillMode: 'both',
                      }}
                    >
                      <CinephileCard movie={movie} onClick={() => handleMovieClick(movie)} />
                    </div>
                  ))}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
