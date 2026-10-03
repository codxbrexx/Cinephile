import React, { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { FaPlay, FaStar, FaChevronLeft, FaChevronRight } from 'react-icons/fa';
import { BiInfoCircle } from 'react-icons/bi';
import { prefetchCinephileDetail } from '../../../utils/cinephileCache';

/**
 * CinephileHero — Full-bleed animated banner carousel.
 * Shows the Banner section movies from the Cinephile home API.
 */
export default function CinephileHero({ movies = [], onWatch, onDetail }) {
  const [current, setCurrent] = useState(0);
  const [direction, setDirection] = useState(1);
  const [paused, setPaused] = useState(false);
  const [imgLoaded, setImgLoaded] = useState({});
  const timerRef = useRef(null);

  const total = movies.length;

  const handlePrefetch = useCallback((m) => {
    if (!m) return;
    const slug = m.slug || (m.name ? m.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : m.subjectId);
    if (slug) {
      prefetchCinephileDetail(slug, m.subjectId);
    }
  }, []);

  const goTo = useCallback((idx, dir = 1) => {
    setDirection(dir);
    setCurrent(idx);
  }, []);

  const prev = useCallback(() => {
    goTo((current - 1 + total) % total, -1);
  }, [current, total, goTo]);

  const next = useCallback(() => {
    goTo((current + 1) % total, 1);
  }, [current, total, goTo]);

  // Autoplay every 6s
  useEffect(() => {
    if (paused || total <= 1) return;
    timerRef.current = setInterval(() => next(), 6000);
    return () => clearInterval(timerRef.current);
  }, [paused, total, next]);

  if (!total) return null;

  const movie = movies[current];
  if (!movie) return null;

  const isTV = movie.subjectType === 2;
  const ratingNum = movie.imdb ? Number(movie.imdb).toFixed(1) : null;
  const genreText = (movie.genres ?? []).slice(0, 3).map(g => typeof g === 'string' ? g : g.name).join(' · ');
  const year = movie.year;

  const slideVariants = {
    enter: (d) => ({ x: d > 0 ? '100%' : '-100%', opacity: 0 }),
    center: { x: 0, opacity: 1 },
    exit: (d) => ({ x: d > 0 ? '-100%' : '100%', opacity: 0 }),
  };

  return (
    <div
      className="relative w-full overflow-hidden bg-black select-none"
      style={{ height: 'clamp(340px, 56vw, 640px)' }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {/* Slides */}
      <AnimatePresence custom={direction} initial={false}>
        <motion.div
          key={current}
          custom={direction}
          variants={slideVariants}
          initial="enter"
          animate="center"
          exit="exit"
          transition={{ duration: 0.55, ease: [0.32, 0, 0.67, 0] }}
          className="absolute inset-0"
        >
          {/* Background image */}
          {movie.poster_url && (
            <>
              <img
                src={movie.poster_url}
                alt=""
                aria-hidden
                fetchpriority="high"
                decoding="async"
                className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-700 ${imgLoaded[current] ? 'opacity-100' : 'opacity-0'}`}
                style={{ objectPosition: 'center 20%' }}
                onLoad={() => setImgLoaded(p => ({ ...p, [current]: true }))}
              />
              {/* Blurred bg for fast render while image loads */}
              <div
                className="absolute inset-0 scale-110"
                style={{
                  backgroundImage: `url(${movie.poster_url})`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center 20%',
                  filter: 'blur(24px)',
                  opacity: imgLoaded[current] ? 0 : 1,
                  transition: 'opacity 0.6s',
                }}
              />
            </>
          )}

          {/* Gradients */}
          <div className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/50 to-transparent" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#070b14] via-transparent to-black/30" />
          <div className="absolute bottom-0 inset-x-0 h-24 bg-gradient-to-t from-[#070b14] to-transparent" />

          {/* Content */}
          <div className="absolute inset-0 flex flex-col justify-end pb-12 px-6 md:px-10 max-w-3xl">
            {/* Badges row */}
            <div className="flex items-center gap-2 mb-3">
              {ratingNum && (
                <span className="flex items-center gap-1 bg-yellow-500 text-black text-[11px] font-black px-2 py-0.5 rounded-md shadow">
                  <FaStar className="text-[9px]" />{ratingNum} IMDb
                </span>
              )}
              {isTV && (
                <span className="bg-blue-600/90 text-white text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-sm">SERIES</span>
              )}
              {movie.badge && (
                <span className="bg-red-600 text-white text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-sm">{movie.badge}</span>
              )}
              {year && <span className="text-gray-400 text-[12px] font-semibold">{year}</span>}
            </div>

            {/* Title */}
            <h1 className="text-white text-3xl md:text-5xl font-black leading-tight mb-2 drop-shadow-2xl line-clamp-2">
              {movie.name}
            </h1>

            {/* Genre */}
            {genreText && (
              <p className="text-gray-300/80 text-sm font-medium mb-5">{genreText}</p>
            )}

            {/* Action buttons */}
            <div className="flex items-center gap-3">
              <button
                onClick={() => onWatch?.(movie)}
                onMouseEnter={() => handlePrefetch(movie)}
                onFocus={() => handlePrefetch(movie)}
                className="flex items-center gap-2.5 bg-red-600 hover:bg-red-700 active:bg-red-800 text-white font-bold px-6 py-3 rounded-xl shadow-lg shadow-red-900/40 transition-all duration-150 text-sm"
              >
                <FaPlay className="text-xs" />
                Watch Now
              </button>
              <button
                onClick={() => onDetail?.(movie)}
                onMouseEnter={() => handlePrefetch(movie)}
                onFocus={() => handlePrefetch(movie)}
                className="flex items-center gap-2.5 bg-white/10 hover:bg-white/20 active:bg-white/30 backdrop-blur-sm text-white font-bold px-6 py-3 rounded-xl border border-white/20 transition-all duration-150 text-sm"
              >
                <BiInfoCircle className="text-base" />
                Details
              </button>
            </div>
          </div>
        </motion.div>
      </AnimatePresence>

      {/* Nav arrows */}
      {total > 1 && (
        <>
          <button
            onClick={prev}
            className="absolute left-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-black/50 hover:bg-black/80 border border-white/15 flex items-center justify-center text-white transition-all"
          >
            <FaChevronLeft className="text-sm" />
          </button>
          <button
            onClick={next}
            className="absolute right-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-black/50 hover:bg-black/80 border border-white/15 flex items-center justify-center text-white transition-all"
          >
            <FaChevronRight className="text-sm" />
          </button>
        </>
      )}

      {/* Dot indicators */}
      {total > 1 && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5">
          {movies.map((_, i) => (
            <button
              key={i}
              onClick={() => goTo(i, i > current ? 1 : -1)}
              className={`rounded-full transition-all duration-300 ${i === current
                ? 'w-6 h-1.5 bg-red-500'
                : 'w-1.5 h-1.5 bg-white/30 hover:bg-white/60'
                }`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
