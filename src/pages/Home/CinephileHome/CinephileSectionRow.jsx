import React, { useRef } from 'react';
import CinephileCard from './CinephileCard';

/**
 * CinephileSectionRow — A labelled horizontal scroll row of CinephileCard items.
 */
export default function CinephileSectionRow({ section, movies = [], onMovieClick, icon, isLazy }) {
  const scrollRef = useRef(null);

  if (!movies.length) return null;

  return (
    <section
      className="relative w-full"
      style={isLazy ? {
        contentVisibility: 'auto',
        containIntrinsicSize: 'auto 290px'
      } : {}}
    >
      {/* Section header */}
      <div className="flex items-center justify-between px-4 md:px-6 mb-3">
        <div className="flex items-center">
          <div className={`w-[4px] h-[20px] md:h-[24px] rounded-full shrink-0 -ml-3 mr-2 md:-ml-4 md:mr-3 ${(() => {
            const name = (section ?? '').toLowerCase();
            if (name.includes('trending movies') || name.includes('top 10') || name.includes('trending now') || name.includes('hot')) {
              return 'bg-red-500';
            }
            if (name.includes('theater') || name.includes('cinema') || name.includes('now playing')) {
              return 'bg-amber-500';
            }
            if (name.includes('asian tv') || name.includes('anime') || name.includes('series') || name.includes('tv shows')) {
              if (name.includes('trending tv') || name.includes('popular tv')) {
                return 'bg-purple-500';
              }
              return 'bg-orange-500';
            }
            if (name.includes('bollywood') || name.includes('indian')) {
              return 'bg-green-500';
            }
            if (name.includes('hollywood') || name.includes('action') || name.includes('horror') || name.includes('movies')) {
              return 'bg-blue-500';
            }
            return 'bg-red-500'; // Default red
          })()}`} />
          <h2 className="text-white text-[17px] md:text-[19px] font-extrabold tracking-tight">
            {section}
          </h2>
        </div>

      </div>

      {/* Scrollable cards */}
      <div
        ref={scrollRef}
        className="flex gap-3 overflow-x-auto px-4 md:px-6 pb-3 hide-scrollbar scroll-smooth"
        style={{ scrollSnapType: 'x mandatory' }}
      >
        {movies.map((movie, i) => (
          <div
            key={movie.subjectId ?? `${section}-${i}`}
            className="shrink-0 animate-fadeInUp"
            style={{
              width: 'clamp(130px, 16vw, 168px)',
              scrollSnapAlign: 'start',
              animationDelay: `${Math.min(i, 6) * 60}ms`,
              animationFillMode: 'both',
            }}
          >
            <CinephileCard movie={movie} onClick={() => onMovieClick?.(movie)} />
          </div>
        ))}
      </div>
    </section>
  );
}
