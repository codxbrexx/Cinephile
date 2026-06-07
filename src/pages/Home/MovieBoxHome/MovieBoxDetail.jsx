import React, { useState, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { FaPlay, FaStar, FaChevronLeft, FaSpinner } from 'react-icons/fa';
import { BiCalendar, BiTime, BiGlobe } from 'react-icons/bi';
import { MdHighQuality } from 'react-icons/md';
import { useMovieBoxDetail } from '../../../hooks/useMovieBoxDetail';
import { useMovieBoxStream } from '../../../hooks/useMovieBoxStream';
import SEO from '../SEO';

// ── Inline VideoPlayer (reuses the logic from existing player) ────────────────
function EmbeddedPlayer({ streamUrl, streamFormat, qualities = [], subtitles = [], title }) {
  const [selectedQuality, setSelectedQuality] = useState(null);
  const [selectedSub, setSelectedSub] = useState(null);

  const activeUrl = selectedQuality?.url ?? streamUrl;
  const isDash = streamFormat === 'dash';
  const isHls  = streamFormat === 'hls';

  if (!activeUrl) return null;

  return (
    <div className="w-full rounded-2xl overflow-hidden bg-black shadow-2xl ring-1 ring-white/10">
      {/* Main video */}
      <div className="relative w-full" style={{ paddingBottom: '56.25%' }}>
        <video
          key={activeUrl}
          src={(!isDash && !isHls) ? activeUrl : undefined}
          controls
          autoPlay
          playsInline
          className="absolute inset-0 w-full h-full bg-black"
          style={{ outline: 'none' }}
        >
          {(!isDash && !isHls) && selectedSub && (
            <track kind="subtitles" src={`/api/moviebox?action=subtitle&url=${encodeURIComponent(selectedSub.url)}`} default />
          )}
        </video>
      </div>

      {/* Controls bar */}
      {(qualities.length > 1 || subtitles.length > 0) && (
        <div className="bg-[#0d1117] border-t border-white/8 px-4 py-3 flex flex-wrap items-center gap-3">
          {/* Quality picker */}
          {qualities.length > 1 && (
            <div className="flex items-center gap-2">
              <MdHighQuality className="text-gray-400 text-base shrink-0" />
              <div className="flex gap-1.5 flex-wrap">
                {qualities.map((q, i) => (
                  <button
                    key={q.url + i}
                    onClick={() => setSelectedQuality(q)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                      (selectedQuality?.url ?? qualities.find(q2 => q2.default)?.url ?? qualities[0]?.url) === q.url
                        ? 'bg-red-600 text-white'
                        : 'bg-white/10 text-gray-300 hover:bg-white/15'
                    }`}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Subtitle picker */}
          {subtitles.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-gray-400 text-[11px] font-semibold">CC</span>
              <div className="flex gap-1.5 flex-wrap">
                <button
                  onClick={() => setSelectedSub(null)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${!selectedSub ? 'bg-red-600 text-white' : 'bg-white/10 text-gray-300 hover:bg-white/15'}`}
                >
                  Off
                </button>
                {subtitles.map((s, i) => (
                  <button
                    key={s.url + i}
                    onClick={() => setSelectedSub(s)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${selectedSub?.url === s.url ? 'bg-red-600 text-white' : 'bg-white/10 text-gray-300 hover:bg-white/15'}`}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Main Detail + Stream Page ─────────────────────────────────────────────────
export default function MovieBoxDetail() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const subjectIdFromUrl = searchParams.get('sid');
  const [playing, setPlaying] = useState(false);
  const [season, setSeason] = useState(1);
  const [episode, setEpisode] = useState(1);

  // Optimistically retrieve movie details from navigation state
  const stateMovie = location.state?.movie;

  const decodedSlug = slug ? decodeURIComponent(slug) : null;
  const { data: detailApi, loading: detailLoading, error: detailError } = useMovieBoxDetail(decodedSlug, subjectIdFromUrl);

  const detail = detailApi || (stateMovie ? {
    title: stateMovie.name,
    release_date: stateMovie.year ? `${stateMovie.year}-01-01` : null,
    imdb: stateMovie.imdb,
    genres: stateMovie.genres ?? [],
    poster_url: stateMovie.poster_url,
    subjectType: stateMovie.subjectType,
    subjectId: stateMovie.subjectId,
    badge: stateMovie.badge,
  } : null);

  const isTV = detail?.subjectType === 2;
  const seasonCount = detail?.season_count ?? 1;
  const type = isTV ? 'tv' : 'movie';

  // Stream — starts when user hits Play
  const {
    loading: streamLoading,
    error: streamError,
    streamUrl,
    streamFormat,
    qualities,
    subtitles,
    subjectId,
  } = useMovieBoxStream({
    title: detail?.title ?? '',
    year: detail?.release_date ? String(detail.release_date).slice(0, 4) : '',
    type,
    season,
    episode,
    subjectId: detail?.subjectId ?? null,
    enabled: playing && !!detail,
  });

  const handlePlay = useCallback(() => setPlaying(true), []);

  const hasDetail = !!detail;

  // ── Loading state ──────────────────────────────────────────────────────────
  if (detailLoading && !hasDetail) {
    return (
      <div className="min-h-screen bg-[#070b14] flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <FaSpinner className="text-red-500 text-3xl animate-spin" />
          <p className="text-gray-400 text-sm">Loading details...</p>
        </div>
      </div>
    );
  }

  // ── Error state ────────────────────────────────────────────────────────────
  if (detailError || (!detailLoading && !hasDetail)) {
    return (
      <div className="min-h-screen bg-[#070b14] flex items-center justify-center">
        <div className="text-center space-y-3">
          <p className="text-3xl">😞</p>
          <p className="text-white font-semibold">Couldn't load this title</p>
          <p className="text-gray-500 text-sm">{detailError}</p>
          <button
            onClick={() => navigate('/')}
            className="mt-2 px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-semibold hover:bg-red-700"
          >
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  const title = detail.title ?? 'Unknown Title';
  const year = detail.release_date ? String(detail.release_date).slice(0, 4) : null;
  const ratingNum = detail.imdb ? Number(detail.imdb).toFixed(1) : null;
  const genres = detail.genres ?? [];
  const durationMin = detail.duration ? Math.floor(detail.duration / 60) : null;

  return (
    <div className="min-h-screen bg-[#070b14]">
      <SEO title={`${title} — Watch on Cinephile`} description={detail.description || `Watch ${title} on Cinephile, powered by MovieBox.`} />

      {/* Backdrop hero */}
      <div className="relative w-full overflow-hidden" style={{ height: 'clamp(260px, 44vw, 500px)' }}>
        {detail.poster_url && (
          <>
            <img
              src={detail.poster_url}
              alt=""
              aria-hidden
              className="absolute inset-0 w-full h-full object-cover"
              style={{ objectPosition: 'center 20%' }}
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#070b14] via-[#070b14]/70 to-transparent" />
          </>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#070b14] via-transparent to-black/20" />

        {/* Back button */}
        <button
          onClick={() => navigate(-1)}
          className="absolute top-4 left-4 z-10 flex items-center gap-2 bg-black/50 hover:bg-black/70 backdrop-blur-sm text-white text-sm font-semibold px-3 py-2 rounded-xl border border-white/15 transition-all"
        >
          <FaChevronLeft className="text-xs" /> Back
        </button>

        {/* Hero content on left */}
        <div className="absolute bottom-8 left-4 md:left-8 max-w-lg z-10">
          {/* Badges */}
          <div className="flex flex-wrap items-center gap-2 mb-2">
            {ratingNum && (
              <span className="flex items-center gap-1 bg-yellow-500 text-black text-[11px] font-black px-2 py-0.5 rounded-md">
                <FaStar className="text-[9px]" />{ratingNum} IMDb
              </span>
            )}
            {isTV && <span className="bg-blue-600/90 text-white text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-sm">SERIES</span>}
            {detail.badge && <span className="bg-red-600 text-white text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-sm">{detail.badge}</span>}
          </div>

          <h1 className="text-white text-3xl md:text-4xl font-black leading-tight mb-1 drop-shadow-2xl">{title}</h1>

          {/* Meta row */}
          <div className="flex flex-wrap items-center gap-3 text-gray-400 text-[12px] font-medium mb-4">
            {year && <span className="flex items-center gap-1"><BiCalendar className="text-sm" />{year}</span>}
            {durationMin && !isTV && <span className="flex items-center gap-1"><BiTime className="text-sm" />{durationMin}m</span>}
            {detail.country && <span className="flex items-center gap-1"><BiGlobe className="text-sm" />{detail.country}</span>}
            {genres.slice(0, 3).map(g => (
              <span key={g} className="bg-white/10 border border-white/10 px-2 py-0.5 rounded-full text-[11px] text-gray-300">{g}</span>
            ))}
          </div>

          {/* Play button */}
          {!playing && (
            <button
              onClick={handlePlay}
              className="flex items-center gap-2.5 bg-red-600 hover:bg-red-700 active:bg-red-800 text-white font-bold px-6 py-3 rounded-xl shadow-lg shadow-red-900/40 transition-all duration-150 text-sm"
            >
              <FaPlay className="text-xs" />
              Play Now
            </button>
          )}
        </div>
      </div>

      {/* Main content */}
      <div className="max-w-4xl mx-auto px-4 md:px-8 pb-16 -mt-2">

        {/* TV Season/Episode picker */}
        {isTV && (
          <div className="flex items-center gap-4 mb-5">
            <div className="flex items-center gap-2">
              <label className="text-gray-400 text-sm font-semibold">Season</label>
              {detailLoading && !detailApi ? (
                <div className="h-8 w-24 rounded bg-white/5 animate-pulse" />
              ) : (
                <select
                  value={season}
                  onChange={e => { setSeason(Number(e.target.value)); setEpisode(1); setPlaying(false); }}
                  className="bg-[#1a1f2e] border border-white/15 text-white text-sm rounded-lg px-3 py-1.5 focus:outline-none focus:border-red-500"
                >
                  {Array.from({ length: seasonCount || 1 }, (_, i) => i + 1).map(s => (
                    <option key={s} value={s}>Season {s}</option>
                  ))}
                </select>
              )}
            </div>
            <div className="flex items-center gap-2">
              <label className="text-gray-400 text-sm font-semibold">Episode</label>
              {detailLoading && !detailApi ? (
                <div className="h-8 w-24 rounded bg-white/5 animate-pulse" />
              ) : (
                <select
                  value={episode}
                  onChange={e => { setEpisode(Number(e.target.value)); setPlaying(false); }}
                  className="bg-[#1a1f2e] border border-white/15 text-white text-sm rounded-lg px-3 py-1.5 focus:outline-none focus:border-red-500"
                >
                  {Array.from({ length: 50 }, (_, i) => i + 1).map(ep => (
                    <option key={ep} value={ep}>Episode {ep}</option>
                  ))}
                </select>
              )}
            </div>
          </div>
        )}

        {/* Video Player area */}
        {playing && (
          <div className="mb-8">
            {streamLoading && (
              <div className="w-full aspect-video rounded-2xl bg-[#0d1117] flex items-center justify-center ring-1 ring-white/8">
                <div className="flex flex-col items-center gap-3">
                  <FaSpinner className="text-red-500 text-3xl animate-spin" />
                  <p className="text-gray-400 text-sm">Finding stream…</p>
                </div>
              </div>
            )}
            {streamError && (
              <div className="w-full aspect-video rounded-2xl bg-[#0d1117] flex items-center justify-center ring-1 ring-red-900/30">
                <div className="text-center space-y-2">
                  <p className="text-red-400 font-semibold">Stream not available</p>
                  <p className="text-gray-500 text-sm">{streamError}</p>
                  <button onClick={() => setPlaying(false)} className="text-sm text-gray-400 underline">Cancel</button>
                </div>
              </div>
            )}
            {!streamLoading && !streamError && streamUrl && (
              <EmbeddedPlayer
                streamUrl={streamUrl}
                streamFormat={streamFormat}
                qualities={qualities}
                subtitles={subtitles}
                title={title}
              />
            )}
          </div>
        )}

        {/* Description */}
        <div className="mb-8">
          <h2 className="text-white text-[15px] font-bold mb-2">Overview</h2>
          {detail.description ? (
            <p className="text-gray-400 text-[14px] leading-relaxed">{detail.description}</p>
          ) : detailLoading ? (
            <div className="space-y-2.5 animate-pulse mt-3">
              <div className="h-4 w-full rounded bg-white/5" />
              <div className="h-4 w-11/12 rounded bg-white/5" />
              <div className="h-4 w-4/5 rounded bg-white/5" />
            </div>
          ) : (
            <p className="text-gray-500 text-[14px] italic">No description available.</p>
          )}
        </div>

        {/* Dubs / Language versions */}
        {detail.dubs?.length > 1 && (
          <div className="mb-8">
            <h2 className="text-white text-[15px] font-bold mb-2">Available Languages</h2>
            <div className="flex flex-wrap gap-2">
              {detail.dubs.map(d => (
                <span
                  key={d.subjectId ?? d.langCode}
                  className="px-3 py-1 rounded-full bg-white/10 border border-white/10 text-gray-300 text-[12px] font-medium"
                >
                  {d.langName}{d.original ? ' ✦' : ''}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
