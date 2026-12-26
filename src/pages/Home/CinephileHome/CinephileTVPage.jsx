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
    if (!m.slug || !m.subjectId || String(m.subjectId) === '0' || m.hasResource === false) return false;
    const nameLower = (m.name ?? '').toLowerCase();
    const badgeLower = (m.badge ?? '').toLowerCase();
    const isMarathi = nameLower.includes('marathi') || badgeLower.includes('marathi');
    const isDeoolBand = nameLower.includes('deool band') || nameLower.includes('deoolband');
    const isWorldCup = nameLower.includes('world cup') || nameLower.includes('worldcup');
    const isAvengersDoomsday = nameLower.includes('avengers: doomsday') || nameLower.includes('avengers doomsday');
    return !isMarathi && !isDeoolBand && !isWorldCup && !isAvengersDoomsday;
  });
};

export default function CinephileTVPage() {
  const { data, loading, error } = useCinephileTab('5'); // tabId=5 = TV Series
  const navigate = useNavigate();

  const sections = useMemo(() => {
    const seenTitles = new Set();
    return (data?.sections?.filter(s => {
      if (s.type === 'BANNER' || s.section === '🔥Hot Short TV' || s.section === 'Hot Short TV' || s.section?.toLowerCase().includes('coming soon')) return false;
      const displayTitle = (SECTION_TITLE_MAP[s.section] || s.section || '').trim().toLowerCase();
      if (!displayTitle || seenTitles.has(displayTitle)) return false;
      seenTitles.add(displayTitle);
      return true;
    }) ?? [])
      .map(sec => ({
        ...sec,
        movies: filterMovies(sec.movies)
      }));
  }, [data]);

  const handleMovieClick = useCallback((movie) => {
    if (!movie) return;
    const slug = movie.slug || (movie.name ? movie.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : movie.subjectId);
    if (slug) {
      const params = movie.subjectId ? `?sid=${movie.subjectId}` : '';
      navigate(`/watch/${encodeURIComponent(slug)}${params}`, { state: { movie } });
    }
  }, [navigate]);

  return (
    <div className="min-h-screen bg-[#070b14] pb-12">
      <SEO
        title="Cinephile TV Shows — Stream TV Series Online Free | Cinephile Streaming"
        description="Watch popular and trending TV shows and series online for free on Cinephile. Stream the latest drama, kids, family, action, and reality series with no sign-up."
        keywords="cinephile tv shows, cinephile tv series, stream tv shows online free, watch tv shows online, free tv streaming, cinephile stream, watch series online free, stream series online"
      />
      <div className="pt-24 md:pt-28" />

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
