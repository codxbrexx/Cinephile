import { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { FaSearch, FaTimes, FaFire } from 'react-icons/fa';
import { BiMoviePlay, BiTv, BiLoaderAlt } from 'react-icons/bi';
import MovieBoxCard from './MovieBoxHome/MovieBoxCard';
import { useMovieBoxHome } from '../../hooks/useMovieBoxHome';
import SEO from './SEO';

const GRID_CLASSES = 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 gap-3 sm:gap-4 mt-4';

const makeSlug = (title) => {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
};

export default function SearchPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const inputRef = useRef(null);

  const initialQuery = searchParams.get('q') || '';
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [mediaType, setMediaType] = useState('all'); // 'all' | 'movie' | 'tv'

  // Results state
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // Fetch home feed for trending recommendations
  const { data: homeData, loading: homeLoading } = useMovieBoxHome();
  const trendingRecommendations = useMemo(() => {
    const trendingSec = homeData?.sections?.find(s => s.section === '🔥Trending Now' || s.section === 'Trending Now' || s.section === 'Hot');
    return trendingSec?.movies?.slice(0, 14) ?? [];
  }, [homeData]);

  // Debounce search query
  useEffect(() => {
    const id = setTimeout(() => {
      setDebouncedQuery(query);
    }, 350);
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

  // Perform MovieBox Search API calls
  useEffect(() => {
    const q = debouncedQuery.trim();
    if (!q) {
      setResults([]);
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);

    const fetchFromMB = async (type, queryText) => {
      const url = `/api/moviebox?action=search&q=${encodeURIComponent(queryText)}&type=${type}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      return json.ok ? (json.data ?? []) : [];
    };

    const runSearch = async () => {
      try {
        let items = [];
        if (mediaType === 'all') {
          const [movies, tvShows] = await Promise.all([
            fetchFromMB('movie', q),
            fetchFromMB('tv', q)
          ]);
          // Interleave results or merge them
          const movieItems = movies.map(item => ({ ...item, subjectType: 1 }));
          const tvItems = tvShows.map(item => ({ ...item, subjectType: 2 }));
          
          // Merge based on relevance / direct order
          const maxLength = Math.max(movieItems.length, tvItems.length);
          for (let i = 0; i < maxLength; i++) {
            if (movieItems[i]) items.push(movieItems[i]);
            if (tvItems[i]) items.push(tvItems[i]);
          }
        } else {
          const rawItems = await fetchFromMB(mediaType, q);
          items = rawItems.map(item => ({
            ...item,
            subjectType: mediaType === 'tv' ? 2 : 1
          }));
        }

        if (!active) return;

        // Map backend search fields to MovieBoxCard shape
        const normalized = items.map(item => ({
          subjectId: item.subjectId,
          name: item.title,
          poster_url: item.cover,
          imdb: item.imdb,
          year: item.year,
          subjectType: item.subjectType,
          slug: makeSlug(item.title)
        }));

        setResults(normalized);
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
      className="min-h-screen bg-[#070b14] text-white px-4 sm:px-8 pt-6 pb-24"
    >
      <SEO
        title={debouncedQuery ? `"${debouncedQuery}" - Search Results` : 'Search Movies & TV Shows'}
        description={debouncedQuery ? `Search results for "${debouncedQuery}" on Cinephile.` : 'Search movies and TV shows on Cinephile.'}
      />

      <h1 className="text-3xl font-black mb-6 tracking-tight">Search</h1>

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
            <div className="flex items-center gap-2 mb-4">
              <FaFire className="text-red-500" />
              <h2 className="text-lg font-black tracking-tight text-white">Trending Recommendations</h2>
            </div>
            {homeLoading ? (
              <div className={GRID_CLASSES}>
                {Array.from({ length: 7 }).map((_, i) => (
                  <div key={i} className="aspect-[2/3] rounded-xl bg-white/5 animate-pulse" />
                ))}
              </div>
            ) : (
              <div className={GRID_CLASSES}>
                {trendingRecommendations.map((movie, index) => (
                  <motion.div
                    key={movie.subjectId || index}
                    initial={{ opacity: 0, scale: 0.96 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 0.25, delay: index * 0.02 }}
                  >
                    <MovieBoxCard movie={movie} onClick={() => handleMovieClick(movie)} />
                  </motion.div>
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
                  <motion.div
                    key={movie.subjectId || index}
                    initial={{ opacity: 0, scale: 0.96 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 0.25, delay: index * 0.02 }}
                  >
                    <MovieBoxCard movie={movie} onClick={() => handleMovieClick(movie)} />
                  </motion.div>
                ))}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
