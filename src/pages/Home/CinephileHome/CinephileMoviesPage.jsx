import React, { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCinephileTab } from '../../../hooks/useCinephileTab';
import CinephileSectionRow from './CinephileSectionRow';
import { FiFilm } from 'react-icons/fi';
import SEO from '../SEO';

const SECTION_TITLE_MAP = {
  '🔥Trending Now': 'Trending Movies',
  'Trending Now': 'Trending Movies',
  'Hot': 'Top 10 Movies This Week',
  '🔥Cinema': 'Now Playing in Theaters',
  'Cinema': 'Now Playing in Theaters',
  'South Indian': 'South Indian Cinema',
  'Bollywood': 'Bollywood Hits',
  'Hollywood': 'Hollywood Hits',
  'Asian': 'Asian Cinema',
  'Action': 'Action Movies',
  'Horror': 'Horror Movies',
};

const filterMovies = (moviesList) => {
  return (moviesList ?? []).filter(m => {
    const nameLower = (m.name ?? '').toLowerCase();
    const badgeLower = (m.badge ?? '').toLowerCase();
    const isMarathi = nameLower.includes('marathi') || badgeLower.includes('marathi');
    const isDeoolBand = nameLower.includes('deool band') || nameLower.includes('deoolband');
    const isWorldCup = nameLower.includes('world cup') || nameLower.includes('worldcup');
    return !isMarathi && !isDeoolBand && !isWorldCup;
  });
};

export default function CinephileMoviesPage() {
  const { data, loading, error } = useCinephileTab('2'); // tabId=2 = Movies
  const navigate = useNavigate();

  const sections = useMemo(() => {
    return (data?.sections?.filter(s => s.type !== 'BANNER') ?? []).map(sec => ({
      ...sec,
      movies: filterMovies(sec.movies)
    }));
  }, [data]);

  const handleMovieClick = useCallback((movie) => {
    if (movie.slug) {
      const params = movie.subjectId ? `?sid=${movie.subjectId}` : '';
      navigate(`/watch/${encodeURIComponent(movie.slug)}${params}`, { state: { movie } });
    }
  }, [navigate]);

  return (
    <div className="min-h-screen bg-[#070b14] pb-12">
      <SEO
        title="Cinephile Movies — Watch Free Movies Online | Cinephile Movie Streaming"
        description="Stream popular and trending movies online for free on Cinephile. Explore a massive library of hollywood, bollywood, and cinephile movies with no registration."
        keywords="cinephile movies, cinephile movie, watch movies online, free movie streaming, cinephile stream, watch movies online free, free movies, stream movies online"
      />
      {/* Atmospheric gradient top — extends behind the transparent header */}
      <div className="relative pt-28 pb-8 px-4 md:px-6">
        <div className="absolute inset-0 bg-gradient-to-b from-red-950/40 via-red-950/10 to-[#070b14] pointer-events-none" />
        <div className="absolute inset-0 bg-gradient-to-r from-red-900/15 via-transparent to-transparent pointer-events-none" />
        {/* Page header */}
        <div className="relative flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-600/20 border border-red-500/10 flex items-center justify-center backdrop-blur-sm">
            <FiFilm className="text-red-500 text-lg" />
          </div>
          <div>
            <h1 className="text-white text-2xl font-black">Movies</h1>
            <p className="text-gray-500 text-[12px]">Explore popular and trending movies</p>
          </div>
        </div>
      </div>

      {loading && (
        <div className="flex flex-col gap-8 px-0">
          {[0, 1, 2, 3].map(i => (
            <div key={i} className="px-4 md:px-6">
              <div className="h-5 w-44 rounded bg-white/8 animate-pulse mb-4" />
              <div className="flex gap-3">
                {[...Array(6)].map((_, j) => (
                  <div key={j} className="shrink-0 rounded-xl bg-white/5 animate-pulse" style={{ width: 148, height: 222 }} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {error && (
        <div className="flex flex-col items-center gap-3 pt-24 text-center px-6">
          <p className="text-3xl">🎬</p>
          <p className="text-white font-semibold">Couldn't load movies</p>
          <p className="text-gray-500 text-sm">{error}</p>
          <button onClick={() => window.location.reload()} className="mt-2 px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-semibold hover:bg-red-700">
            Retry
          </button>
        </div>
      )}

      {!loading && !error && (
        <div className="flex flex-col gap-8">
          {sections.length === 0 ? (
            <p className="text-gray-500 text-center pt-24">No sections found.</p>
          ) : (
            sections.map((sec, idx) => (
              <CinephileSectionRow
                key={sec.section}
                section={SECTION_TITLE_MAP[sec.section] || sec.section}
                movies={sec.movies}
                onMovieClick={handleMovieClick}
                isLazy={idx > 1}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}
