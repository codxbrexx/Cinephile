import React, { useState, memo, useCallback, useRef } from 'react';
import { FaPlay, FaStar } from 'react-icons/fa';
import { BiTv, BiMovie } from 'react-icons/bi';
import { prefetchCinephileSearch, prefetchCinephileDetail } from '../../../utils/cinephileCache';

const CinephileCard = memo(({ movie, onClick }) => {
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgError, setImgError] = useState(false);

  const {
    name = '',
    poster_url,
    imdb,
    badge,
    year,
    subjectType, // 1 = movie, 2 = TV
    genres = [],
    slug,
    subjectId,
  } = movie;

  const isTV = subjectType === 2;
  const ratingNum = imdb ? Number(imdb).toFixed(1) : null;
  const badgeText = badge || (isTV ? null : null);
  const genreText = genres.slice(0, 2).join(' · ');

  const prefetchTimerRef = useRef(null);

  const handleMouseEnter = useCallback(() => {
    // Debounced prefetch — only fires if hover lasts > 350ms (prevents rapid scroll-past)
    if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current);
    prefetchTimerRef.current = setTimeout(() => {
      if (name) prefetchCinephileSearch(name, isTV ? 'tv' : 'movie');
      if (slug) prefetchCinephileDetail(slug, subjectId);
    }, 350);
  }, [name, isTV, slug, subjectId]);

  const handleMouseLeave = useCallback(() => {
    if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current);
  }, []);

  return (
    <div
      className="group relative w-full cursor-pointer rounded-xl overflow-hidden ring-1 ring-white/5 hover:ring-white/25 shadow-md hover:shadow-2xl hover:shadow-black/60 bg-[#0d1117] transition-all duration-300 ease-out hover:scale-[1.04] hover:-translate-y-1 active:scale-[0.97]"
      onClick={onClick}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      role="button"
      tabIndex={0}
      onKeyPress={(e) => { if (e.key === 'Enter' || e.key === ' ') onClick?.(); }}
      aria-label={name}
    >
      {/* Poster */}
      <div className="relative w-full aspect-[2/3] bg-[#111827] overflow-hidden">
        {/* Skeleton shimmer */}
        {!imgLoaded && !imgError && (
          <div className="absolute inset-0 animate-pulse bg-gradient-to-b from-white/5 to-transparent" />
        )}

        {poster_url && !imgError ? (
          <div className="relative w-full h-full select-none">
            <img
              src={poster_url}
              alt={name}
              loading="lazy"
              draggable="false"
              className={`w-full h-full object-cover transition-all duration-500 ${imgLoaded ? 'opacity-100 scale-100' : 'opacity-0 scale-105'}`}
              onLoad={() => setImgLoaded(true)}
              onError={() => { setImgError(true); setImgLoaded(true); }}
            />
            {/* Transparent protection overlay */}
            <div 
              className="absolute inset-0 z-[2] bg-transparent" 
              onContextMenu={(e) => e.preventDefault()} 
              onDragStart={(e) => e.preventDefault()}
            />
          </div>
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-gray-900">
            {isTV ? <BiTv className="text-4xl text-gray-700" /> : <BiMovie className="text-4xl text-gray-700" />}
          </div>
        )}

        {/* Bottom gradient */}
        <div className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/95 via-black/30 to-transparent pointer-events-none" />

        {/* IMDb badge — top right */}
        {ratingNum && (
          <div className="absolute top-2 right-2 flex items-center gap-1 bg-yellow-500/90 backdrop-blur-sm text-black text-[10px] font-black px-1.5 py-0.5 rounded-md shadow">
            <FaStar className="text-[8px]" />
            <span>{ratingNum}</span>
          </div>
        )}

        {/* Quality badge — top left */}
        {badgeText && (
          <div className="absolute top-2 left-2 bg-red-600 text-white text-[9px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded-sm shadow">
            {badgeText}
          </div>
        )}

        {/* Type badge (TV label) */}
        {isTV && !badgeText && (
          <div className="absolute top-2 left-2 bg-blue-600/90 text-white text-[9px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded-sm shadow">
            SERIES
          </div>
        )}

        {/* Hover play overlay */}
        <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center">
          <div className="w-12 h-12 rounded-full bg-red-600 shadow-lg shadow-red-700/50 flex items-center justify-center transform scale-75 group-hover:scale-100 transition-transform duration-200">
            <FaPlay className="text-white text-sm ml-0.5" />
          </div>
        </div>
      </div>

      {/* Info strip */}
      <div className="px-2.5 pt-2 pb-2.5 bg-[#0d1117]">
        <p className="text-white text-[13px] font-semibold leading-tight line-clamp-1">{name}</p>
        <p className="text-gray-500 text-[11px] mt-0.5 line-clamp-1">
          {year && <span>{year}</span>}
          {year && genreText && <span className="mx-1">·</span>}
          {genreText && <span>{genreText}</span>}
        </p>
      </div>
    </div>
  );
});

CinephileCard.displayName = 'CinephileCard';
export default CinephileCard;
