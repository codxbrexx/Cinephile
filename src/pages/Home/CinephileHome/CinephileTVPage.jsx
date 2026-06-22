import React, { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCinephileTab } from '../../../hooks/useCinephileTab';
import CinephileSectionRow from './CinephileSectionRow';
import { FiTv } from 'react-icons/fi';
import SEO from '../SEO';

const SECTION_TITLE_MAP = {
  '🔥Trending Now': 'Trending TV Shows',
  'Trending Now': 'Trending TV Shows',
  'TV Series': 'Popular TV Shows',
  '🔥Hot Short TV': 'Popular Mini Series',
  'Hot Short TV': 'Popular Mini Series',
  'Asian': 'Asian TV Shows',
  'Anime': 'Trending Anime Shows',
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

export default function CinephileTVPage() {
  const { data, loading, error } = useCinephileTab('5'); // tabId=5 = TV Series
  const navigate = useNavigate();

  const sections = useMemo(() => {
    return (data?.sections?.filter(s => s.type !== 'BANNER' && s.section !== '🔥Hot Short TV' && s.section !== 'Hot Short TV') ?? [])
      .map(sec => ({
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
        title="Cinephile TV Shows — Stream TV Series Online Free | Cinephile Streaming"
        description="Watch popular and trending TV shows and series online for free on Cinephile. Stream the latest drama, kids, family, action, and reality series with no sign-up."
        keywords="cinephile tv shows, cinephile tv series, stream tv shows online free, watch tv shows online, free tv streaming, cinephile stream, watch series online free, stream series online"
      />
      {/* Atmospheric gradient top — extends behind the transparent header */}
      <div className="relative pt-28 pb-8 px-4 md:px-6">
        <div className="absolute inset-0 bg-gradient-to-b from-blue-950/40 via-blue-950/10 to-[#070b14] pointer-events-none" />
        <div className="absolute inset-0 bg-gradient-to-r from-blue-900/15 via-transparent to-transparent pointer-events-none" />
        {/* Page header */}
        <div className="relative flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-600/20 border border-red-500/10 flex items-center justify-center backdrop-blur-sm">
            <FiTv className="text-red-500 text-lg" />
          </div>
          <div>
            <h1 className="text-white text-2xl font-black">TV Shows</h1>
            <p className="text-gray-500 text-[12px]">Discover the most popular TV shows and series</p>
          </div>
        </div>
      </div>

      {loading && (
        <div className="flex flex-col gap-8">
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
          <p className="text-3xl">📺</p>
          <p className="text-white font-semibold">Couldn't load TV shows</p>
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
