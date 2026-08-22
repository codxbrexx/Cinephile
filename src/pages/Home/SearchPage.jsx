import { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { FaSearch, FaTimes, FaFire } from 'react-icons/fa';
import { BiMoviePlay, BiTv, BiLoaderAlt } from 'react-icons/bi';
import CinephileCard from './CinephileHome/CinephileCard';
import { useCinephileHome } from '../../hooks/useCinephileHome';
import { fetchWithCache, getApiBase } from '../../utils/cinephileCache';
import SEO from './SEO';

const GRID_CLASSES = 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 gap-3 sm:gap-4 mt-4';

const searchCache = {};

const makeSlug = (title) => {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
};

const clean = (str) => {
  return (str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
};

const getRelevanceScore = (title, query) => {
  const t = (title || '').toLowerCase().trim();
  const q = (query || '').toLowerCase().trim();

  if (!q) return 0;

  // Exact match (after case and trim)
  if (t === q) return 100;

  const cleanT = clean(t);
  const cleanQ = clean(q);

  // Exact match after cleaning special characters
  if (cleanT === cleanQ && cleanT) return 95;

  const superCleanT = cleanT.replace(/\s+/g, '');
  const superCleanQ = cleanQ.replace(/\s+/g, '');

  // Exact match modulo spaces/hyphens
  if (superCleanT === superCleanQ && superCleanT) return 94;

  // Starts with query
  if (t.startsWith(q)) return 90;
  if (cleanT.startsWith(cleanQ) && cleanQ) return 85;
  if (superCleanT.startsWith(superCleanQ) && superCleanQ) return 84;

  if (cleanQ) {
    // Query matches a word boundary (contains as a distinct word/phrase)
    const escapedQ = cleanQ.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
    const wordBoundaryRegex = new RegExp(`\\b${escapedQ}\\b`, 'i');
    if (wordBoundaryRegex.test(cleanT)) {
      const index = cleanT.indexOf(cleanQ);
      return Math.max(50, 80 - index);
    }

    // Substring match anywhere in the string
    if (cleanT.includes(cleanQ)) {
      const index = cleanT.indexOf(cleanQ);
      return Math.max(10, 50 - index);
    }

    // Substring match modulo spaces/hyphens
    if (superCleanT.includes(superCleanQ)) {
      const index = superCleanT.indexOf(superCleanQ);
      return Math.max(10, 45 - index);
    }
  }

  // Partial matches: check if all/some words in the query are present in the title
  const queryWords = cleanQ.split(' ').filter(Boolean);
  if (queryWords.length > 1) {
    const titleWords = cleanT.split(' ').filter(Boolean);
    const allWordsMatched = queryWords.every(qw => titleWords.includes(qw));
    if (allWordsMatched) return 40;

    const matchedCount = queryWords.filter(qw => titleWords.includes(qw)).length;
    if (matchedCount > 0) {
      return 10 + matchedCount;
    }
  }

  return 0;
};

export default function SearchPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const inputRef = useRef(null);

  const initialQuery = searchParams.get('q') || '';
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [mediaType, setMediaType] = useState('all'); // 'all' | 'movie' | 'tv'

  // Keep state synced with URL search parameter changes (e.g. from Header search bar)
  const urlQuery = searchParams.get('q') || '';
  const queryRef = useRef(query);
  queryRef.current = query;

  useEffect(() => {
    if (urlQuery.trim() !== queryRef.current.trim()) {
      setQuery(urlQuery);
    }
  }, [urlQuery]);

  // Results state
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // Fetch home feed for trending recommendations
  const { data: homeData, loading: homeLoading } = useCinephileHome();
  const trendingRecommendations = useMemo(() => {
    const trendingSec = homeData?.sections?.find(s => s.section === '🔥Trending Now' || s.section === 'Trending Now' || s.section === 'Hot');
    return trendingSec?.movies?.slice(0, 14) ?? [];
  }, [homeData]);

  // Debounce search query
  useEffect(() => {
    const id = setTimeout(() => {
      setDebouncedQuery(query);
    }, 200);
    return () => clearTimeout(id);
  }, [query]);

  // Update URL search params
  useEffect(() => {
    const next = debouncedQuery.trim();
    const current = searchParams.get('q') || '';
    if (next === current) return;
    const params = new URLSearchParams(searchParams);
    if (next) params.set('q', next);
    else params.delete('q');
    setSearchParams(params, { replace: true });
  }, [debouncedQuery, searchParams, setSearchParams]);

  // Perform Cinephile Search API calls
  useEffect(() => {
    const q = debouncedQuery.replace(/\s+/g, ' ').trim();
    if (!q) {
      setResults([]);
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);

    const fetchFromMB = async (type, queryText) => {
      const cacheKey = `${type}_${queryText.toLowerCase().trim()}`;
      if (searchCache[cacheKey]) {
        return searchCache[cacheKey];
      }
      const base = getApiBase();
      const url = `${base}?action=search&q=${encodeURIComponent(queryText)}&type=${type}`;
      const json = await fetchWithCache(url, 'session', 60 * 60 * 1000);
      const data = json.ok ? (json.data ?? []) : [];
      searchCache[cacheKey] = data;
      return data;
    };

    const runSearch = async () => {
      try {
        let rawItems = [];

        if (mediaType === 'all') {
          // Fetch both movie and tv in parallel for comprehensive results including Hindi dubs
          const [movieItems, tvItems] = await Promise.all([
            fetchFromMB('movie', q).catch(() => []),
            fetchFromMB('tv', q).catch(() => []),
          ]);
          // Merge and deduplicate by subjectId
          const seen = new Set();
          for (const item of [...movieItems, ...tvItems]) {
            const key = item.subjectId || `${item.title}-${item.year}`;
            if (!seen.has(key)) {
              seen.add(key);
              rawItems.push(item);
            }
          }
        } else {
          rawItems = await fetchFromMB(mediaType, q);
        }

        const items = rawItems.map(item => ({
          ...item,
          subjectType: item.subjectType || (mediaType === 'tv' ? 2 : 1)
        }));

        if (!active) return;

        // Adult/garbage content keywords to filter out
        const BLOCKED_KEYWORDS = ['sex', 'xxx', 'porn', 'nude', 'naked', 'adult', 'erotic', 'hot scene', 'xvideo', 'xnxx', 'bf video'];

        // Map backend search fields to Cinephile Card shape, filtering to only valid content
        const normalized = items
          .filter(item => {
            if (!item.title && !item.name) return false;
            if (!item.slug && !item.subjectId) return false;
            const nameLower = (item.title ?? item.name ?? '').toLowerCase();
            const isMarathi = nameLower.includes('marathi');
            const isDeoolBand = nameLower.includes('deool band') || nameLower.includes('deoolband');
            const isWorldCup = nameLower.includes('world cup') || nameLower.includes('worldcup');
            const isGarbage = BLOCKED_KEYWORDS.some(kw => nameLower.includes(kw));
            return !isMarathi && !isDeoolBand && !isWorldCup && !isGarbage;
          })
          .map(item => ({
            subjectId: item.subjectId,
            name: item.title || item.name,
            poster_url: typeof item.cover === 'string' ? item.cover : (item.cover?.url || item.poster_url || ''),
            imdb: item.imdb || item.imdbRatingValue || null,
            year: item.year || (item.releaseDate ? String(item.releaseDate).slice(0, 4) : null),
            subjectType: item.subjectType,
            slug: item.slug || item.detailPath || makeSlug(item.title || item.name || '')
          }));

        // Sort results by relevance score, year, and rating
        const sorted = normalized.map(item => {
          const score = getRelevanceScore(item.name, q);
          return { ...item, score };
        }).filter(item => item.score > 0) // Only show actually relevant results
          .sort((a, b) => {
          if (b.score !== a.score) {
            return b.score - a.score;
          }
          // Secondary sort: Year (newer first)
          const yearA = parseInt(a.year) || 0;
          const yearB = parseInt(b.year) || 0;
          if (yearB !== yearA) {
            return yearB - yearA;
          }
          // Tertiary sort: IMDb rating (higher first)
          const imdbA = parseFloat(a.imdb) || 0;
          const imdbB = parseFloat(b.imdb) || 0;
          return imdbB - imdbA;
        });

        setResults(sorted);
      } catch (err) {
        if (active) {
          setError('Failed to fetch search results. Please try again.');
          console.error(err);
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    runSearch();

    return () => {
      active = false;
    };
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
                  {results.map((movie, index) => (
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
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
