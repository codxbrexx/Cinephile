import { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { FaSearch, FaTimes } from 'react-icons/fa';
import { BiMoviePlay, BiTv, BiLoaderAlt } from 'react-icons/bi';
import CinephileCard from './CinephileHome/CinephileCard';
import { useCinephileHome } from '../../hooks/useCinephileHome';
import { fetchWithCache, getApiBase } from '../../utils/cinephileCache';
import SEO from './SEO';

const GRID_CLASSES = 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 gap-3 sm:gap-4 mt-4';
const TMDB_API_KEY = '456824d3007e6cafa81f1eeabd3e6e93';

const searchCache = {};

const makeSlug = (title) => {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
};

const clean = (str) => (str || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();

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
    const escapedQ = cleanQ.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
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

// Normalize a raw API item into our card shape
const normalizeItem = (item, defaultSubjectType = 1) => ({
  subjectId: item.subjectId || item.id,
  name: item.title || item.name,
  poster_url: typeof item.cover === 'string' ? item.cover : (item.cover?.url || item.poster_url || item.poster || ''),
  imdb: item.imdb || item.imdbRatingValue || item.vote_average || null,
  year: item.year || (item.releaseDate ? String(item.releaseDate).slice(0, 4) : null) || (item.release_date ? item.release_date.slice(0, 4) : null) || (item.first_air_date ? item.first_air_date.slice(0, 4) : null),
  subjectType: item.subjectType || defaultSubjectType,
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

  // ── Core search: Aoneroom (has Hindi dubs) + TMDB (has English originals) ──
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
      const json = await fetchWithCache(url, 'session', 60 * 60 * 1000);
      const data = (json.ok ? (json.data ?? []) : [])
        .filter(item => !isAdultContent(item.title || item.name))
        .map(item => normalizeItem({ ...item, source: 'aoneroom' }, type === 'tv' ? 2 : 1));
      searchCache[cacheKey] = data;
      return data;
    };

    const fetchTmdb = async (queryText, type) => {
      const cacheKey = `tmdb_${type}_${queryText.toLowerCase().trim()}`;
      if (searchCache[cacheKey]) return searchCache[cacheKey];
      try {
        const endpoint = type === 'movie'
          ? `https://api.themoviedb.org/3/search/movie?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(queryText)}&page=1`
          : type === 'tv'
            ? `https://api.themoviedb.org/3/search/tv?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(queryText)}&page=1`
            : `https://api.themoviedb.org/3/search/multi?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(queryText)}&page=1`;
        const res = await fetch(endpoint);
        if (!res.ok) return [];
        const json = await res.json();
        const data = (json.results || [])
          .filter(r => (r.media_type !== 'person') && !isAdultContent(r.title || r.name))
          .slice(0, 10)
          .map(r => {
            const isTv = r.media_type === 'tv' || type === 'tv';
            const title = r.title || r.name || '';
            const slugStr = makeSlug(title) + '-' + r.id;
            return normalizeItem({
              subjectId: String(r.id),
              title,
              source: 'tmdb',
              cover: r.poster_path ? `https://image.tmdb.org/t/p/w342${r.poster_path}` : null,
              imdb: r.vote_average ? r.vote_average.toFixed(1) : null,
              year: (r.release_date || r.first_air_date || '').slice(0, 4),
              subjectType: isTv ? 2 : 1,
              slug: slugStr,
            }, isTv ? 2 : 1);
          });
        searchCache[cacheKey] = data;
        return data;
      } catch { return []; }
    };

    const runSearch = async () => {
      try {
        const langInQuery = extractLangFromQuery(q);
        // Base query without language suffix for broader search
        const baseQ = langInQuery ? q.replace(new RegExp(langInQuery, 'gi'), '').trim() : q;

        // Fire both Aoneroom and TMDB fetches concurrently for instant response
        const aoPromise = (async () => {
          if (mediaType === 'all') {
            const [aoMovies, aoTv] = await Promise.all([
              fetchAoneroom('movie', q).catch(() => []),
              fetchAoneroom('tv', q).catch(() => []),
            ]);
            let items = [...aoMovies, ...aoTv];
            if (langInQuery && baseQ && baseQ !== q) {
              const [aoMoviesBase, aoTvBase] = await Promise.all([
                fetchAoneroom('movie', baseQ).catch(() => []),
                fetchAoneroom('tv', baseQ).catch(() => []),
              ]);
              items = [...items, ...aoMoviesBase, ...aoTvBase];
            }
            return items;
          } else {
            const [ao, aoBase] = await Promise.all([
              fetchAoneroom(mediaType, q).catch(() => []),
              langInQuery && baseQ && baseQ !== q ? fetchAoneroom(mediaType, baseQ).catch(() => []) : Promise.resolve([]),
            ]);
            return [...ao, ...aoBase];
          }
        })();

        const tmdbPromise = fetchTmdb(baseQ || q, mediaType).catch(() => []);

        // Instant rendering: If TMDB resolves first (~100ms), display initial results immediately!
        tmdbPromise.then((tmdbItems) => {
          if (!active || !tmdbItems || tmdbItems.length === 0) return;
          setResults((prev) => {
            if (prev.length > 0) return prev;
            return tmdbItems
              .map(item => ({ ...item, score: getRelevanceScore(item.name, q) }))
              .filter(item => item.score > 0)
              .sort((a, b) => b.score - a.score);
          });
        });

        const [aoItems, tmdbItems] = await Promise.all([aoPromise, tmdbPromise]);

        if (!active) return;

        // Merge: Aoneroom (has Hindi dubs) takes priority; TMDB fills in English originals
        const seen = new Set();
        const merged = [];

        // Add Aoneroom items first (they have Hindi dubs)
        for (const item of aoItems) {
          const sidKey = item.subjectId ? `sid_${item.subjectId}` : null;
          const titleKey = `title_${clean(item.name)}_${item.year || ''}`;
          const key = sidKey || titleKey;
          if (!seen.has(key) && item.name) {
            seen.add(key);
            if (sidKey) seen.add(titleKey);
            merged.push(item);
          }
        }

        // Add TMDB items only if no Aoneroom equivalent exists (by title match)
        for (const item of tmdbItems) {
          const cleanName = clean(stripLang(item.name));
          const isDup = merged.some(m => {
            const mClean = clean(stripLang(m.name));
            return mClean === cleanName || String(m.subjectId) === String(item.subjectId);
          });
          if (!isDup && item.name) {
            seen.add(String(item.subjectId));
            merged.push(item);
          }
        }

        // Score and sort
        const scored = merged
          .map(item => ({ ...item, score: getRelevanceScore(item.name, q) }))
          .filter(item => item.score > 0)
          .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            // Aoneroom items (with Hindi dubs) come before TMDB for same score
            if (a.source !== b.source) return a.source === 'aoneroom' ? -1 : 1;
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

  // Focus input on mount (only on desktop screen width)
  useEffect(() => {
    if (window.matchMedia('(min-width: 768px)').matches) {
      inputRef.current?.focus();
    }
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
                  Search Results for <span className="text-red-500">"{debouncedQuery}"</span>
                </h2>
              </div>

              {loading && results.length === 0 ? (
                <div className={GRID_CLASSES}>
                  {Array.from({ length: 7 }).map((_, i) => (
                    <div key={i} className="aspect-[2/3] rounded-xl bg-white/5 animate-pulse" />
                  ))}
                </div>
              ) : results.length === 0 ? (
                <p className="text-gray-500 text-sm mt-8">No movies or TV shows found matching "{debouncedQuery}".</p>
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
                      {/* Language pill badge on dubbed cards */}
                      {!movie.isMain && movie.langLabel && (
                        <div className="absolute top-2 left-2 z-10 bg-orange-500 text-white text-[9px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded-sm shadow">
                          {movie.langLabel}
                        </div>
                      )}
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
