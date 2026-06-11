import React, { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiTrendingUp, FiFilm, FiTv } from 'react-icons/fi';
import { BiStar } from 'react-icons/bi';
import { MdMovieFilter } from 'react-icons/md';
import { useMovieBoxHome } from '../../../hooks/useMovieBoxHome';
import MovieBoxHero from './MovieBoxHero';
import MovieBoxSectionRow from './MovieBoxSectionRow';
import SEO from '../SEO';

const SECTION_ICONS = {
  '🔥Trending Now': <FiTrendingUp />,
  'Trending Now': <FiTrendingUp />,
  'Hot': <BiStar />,
  '🔥Cinema': <MdMovieFilter />,
  'Cinema': <MdMovieFilter />,
  'TV Series': <FiTv />,
  '🔥Hot Short TV': <FiTv />,
  'Action': <FiFilm />,
};

const SECTION_TITLE_MAP = {
  '🔥Trending Now': 'Trending Movies & TV Shows',
  'Trending Now': 'Trending Movies & TV Shows',
  'Hot': 'Top 10 Movies & Shows This Week',
  '🔥Cinema': 'Now Playing in Theaters',
  'Cinema': 'Now Playing in Theaters',
  'TV Series': 'Trending TV Shows',
  '🔥Hot Short TV': 'Popular Mini Series',
  'Hot Short TV': 'Popular Mini Series',
  'South Indian': 'South Indian Cinema',
  'Bollywood': 'Bollywood Hits',
  'Hollywood': 'Hollywood Hits',
  'Asian': 'Asian Hits',
  'Anime': 'Trending Anime Series',
  'Action': 'Action Hits',
  'Top Series This Week🔝': 'Top Series This Week',
  'Top Anime': 'Trending Anime Series',
  'Upcoming Calendar in Hindi Dub': 'Upcoming in Hindi Dub',
};

export default function MovieBoxHomePage() {
  const { data, loading, error } = useMovieBoxHome();
  const navigate = useNavigate();

  const sections = data?.sections ?? [];

  const filterMovies = (moviesList) => {
    return (moviesList ?? []).filter(m => {
      const nameLower = (m.name ?? '').toLowerCase();
      const badgeLower = (m.badge ?? '').toLowerCase();
      const isMarathi = nameLower.includes('marathi') || badgeLower.includes('marathi');
      const isDeoolBand = nameLower.includes('deool band') || nameLower.includes('deoolband');
      return !isMarathi && !isDeoolBand;
    });
  };

  const bannerSection = sections.find(s => s.type === 'BANNER');
  const bannerMovies = bannerSection ? filterMovies(bannerSection.movies) : [];

  // Filter out banners and "Popular Mini Series"
  const filteredSections = sections
    .filter(s => s.type !== 'BANNER' && s.section !== '🔥Hot Short TV' && s.section !== 'Hot Short TV')
    .map(sec => ({
      ...sec,
      movies: filterMovies(sec.movies)
    }));

  // Backfill Trending section to exactly 20 items if filtering dropped the count below 20
  const trendingIdx = filteredSections.findIndex(s => s.section === '🔥Trending Now' || s.section === 'Trending Now');
  if (trendingIdx !== -1) {
    const trendingSection = filteredSections[trendingIdx];
    const trendingMovies = trendingSection.movies ?? [];
    if (trendingMovies.length < 20) {
      const trendingIds = new Set(trendingMovies.map(m => m.subjectId).filter(Boolean));
      const candidates = [];
      for (const sec of filteredSections) {
        if (sec.section === '🔥Trending Now' || sec.section === 'Trending Now') continue;
        for (const m of (sec.movies ?? [])) {
          const nameLower = (m.name ?? '').toLowerCase();
          const badgeLower = (m.badge ?? '').toLowerCase();
          const isHindi = nameLower.includes('hindi') || badgeLower.includes('hindi');
          if (isHindi && m.subjectId && !trendingIds.has(m.subjectId)) {
            candidates.push(m);
            trendingIds.add(m.subjectId);
          }
        }
      }
      const needed = 20 - trendingMovies.length;
      if (needed > 0 && candidates.length > 0) {
        trendingSection.movies = [...trendingMovies, ...candidates.slice(0, needed)];
      }
    }
  }

  const contentSections = filteredSections;

  const handleWatch = useCallback((movie) => {
    if (movie.slug) {
      const params = movie.subjectId ? `?sid=${movie.subjectId}` : '';
      navigate(`/watch/${encodeURIComponent(movie.slug)}${params}`, { state: { movie } });
    }
  }, [navigate]);

  const handleDetail = useCallback((movie) => {
    if (movie.slug) {
      const params = movie.subjectId ? `?sid=${movie.subjectId}` : '';
      navigate(`/watch/${encodeURIComponent(movie.slug)}${params}`, { state: { movie } });
    }
  }, [navigate]);

  const handleMovieClick = useCallback((movie) => {
    if (movie.slug) {
      const params = movie.subjectId ? `?sid=${movie.subjectId}` : '';
      navigate(`/watch/${encodeURIComponent(movie.slug)}${params}`, { state: { movie } });
    }
  }, [navigate]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#070b14] flex flex-col">
        {/* Hero skeleton */}
        <div className="w-full animate-pulse bg-gradient-to-b from-gray-800/60 to-transparent" style={{ height: 'clamp(340px, 56vw, 640px)' }} />
        {/* Section skeletons */}
        {[0, 1, 2].map(i => (
          <div key={i} className="px-4 md:px-6 mt-8">
            <div className="h-5 w-40 rounded bg-white/8 animate-pulse mb-4" />
            <div className="flex gap-3">
              {[0, 1, 2, 3, 4, 5].map(j => (
                <div key={j} className="shrink-0 rounded-xl bg-white/5 animate-pulse" style={{ width: 148, height: 222 }} />
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-[#070b14] flex items-center justify-center">
        <div className="text-center space-y-3">
          <p className="text-2xl">😞</p>
          <p className="text-white font-semibold">Couldn't load MovieBox content</p>
          <p className="text-gray-500 text-sm">{error}</p>
          <button
            onClick={() => window.location.reload()}
            className="mt-2 px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-semibold hover:bg-red-700 transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#070b14]">
      <SEO
        title="Cinephile — Stream Movies & TV Shows"
        description="Watch trending movies and TV shows for free. Browse by genre, discover new releases, and stream instantly on Cinephile — powered by TMDB."
        noSuffix
      />
      {/* Hero Banner */}
      {bannerMovies.length > 0 && (
        <MovieBoxHero
          movies={bannerMovies}
          onWatch={handleWatch}
          onDetail={handleDetail}
        />
      )}

      {/* Content Sections */}
      <div className="flex flex-col gap-8 py-8">
        {contentSections.map((sec) => (
          <MovieBoxSectionRow
            key={sec.section}
            section={SECTION_TITLE_MAP[sec.section] || sec.section}
            movies={sec.movies}
            onMovieClick={handleMovieClick}
            icon={SECTION_ICONS[sec.section] ?? null}
          />
        ))}
      </div>

      {/* Footer */}
      <footer className="bg-[#0a0c12] mt-4">
        <div className="h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />
        <div className="max-w-[1440px] mx-auto px-4 sm:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-gray-600">
          <div className="flex items-center gap-3">
            <a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }} className="flex items-center">
              <img src="/logo.svg" alt="Cinephile" className="h-5 w-auto pointer-events-none" draggable="false" />
            </a>
            <span>·</span>
            <span>Developed by <span className="text-gray-400 font-semibold">Muntazir Ali</span></span>
          </div>
          <div className="flex items-center gap-3">
            <a href="/terms" onClick={(e) => { e.preventDefault(); navigate('/terms'); }} className="hover:text-gray-400 transition-colors font-medium">Terms</a>
            <span>·</span>
            <a href="/dmca" onClick={(e) => { e.preventDefault(); navigate('/dmca'); }} className="hover:text-gray-400 transition-colors font-medium">DMCA</a>
            <span>·</span>
            <span>© {new Date().getFullYear()} Cinephile</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
