/**
 * TV VideoPlayer  –  Cinephile
 *
 * Priority:
 *   1. playinfo API → DASH/HLS adaptive streams (fast)
 *   2. resources API → MP4 direct links (fallback)
 */
import { memo, lazy, Suspense, useState, useEffect } from 'react';
import PropTypes from 'prop-types';
import { FaExclamationTriangle } from 'react-icons/fa';
import { HiSparkles } from 'react-icons/hi2';
import { useMovieBoxStream } from '../../../hooks/useMovieBoxStream';

const VideoJsPlayer = lazy(() => import('../../../components/VideoJsPlayer'));

// ─── Loading skeleton ─────────────────────────────────────────────────────────
function PlayerSkeleton() {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/95 gap-4 z-10">
      <div className="relative">
        <div className="w-12 h-12 rounded-full border-2 border-red-600/30 border-t-red-500 animate-spin" />
        <div className="absolute inset-0 flex items-center justify-center">
          <HiSparkles className="text-red-500 text-sm animate-pulse" />
        </div>
      </div>
      <p className="text-gray-400 text-xs animate-pulse">Loading stream…</p>
    </div>
  );
}

// ─── Error state ──────────────────────────────────────────────────────────────
function PlayerError({ error }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/95 gap-4 z-10 p-6 text-center">
      <FaExclamationTriangle className="text-yellow-500 text-3xl" />
      <p className="text-gray-300 text-sm max-w-sm">{error}</p>
    </div>
  );
}

PlayerError.propTypes = {
  error: PropTypes.string.isRequired,
};

// ─── Main VideoPlayer ─────────────────────────────────────────────────────────
const VideoPlayer = ({ tvId, title, year, season = 1, episode = 1, defaultLang = 'en' }) => {
  const [selectedLang, setSelectedLang] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('cinephile_pref_lang') || defaultLang;
    }
    return defaultLang;
  });

  const { loading, error, streamUrl, streamFormat, fallbackUrl, qualities, subtitles, languages, activeLang } = useMovieBoxStream({
    title,
    year,
    type:       'tv',
    season:     Number(season),
    episode:    Number(episode),
    targetLang: selectedLang,
    enabled:    Boolean(title),
  });

  // Sync state if activeLang falls back or gets set by hook
  useEffect(() => {
    if (activeLang && activeLang !== selectedLang) {
      setSelectedLang(activeLang);
    }
  }, [activeLang, selectedLang]);

  const handleLangChange = (langCode) => {
    setSelectedLang(langCode);
    if (typeof window !== 'undefined') {
      localStorage.setItem('cinephile_pref_lang', langCode);
    }
  };

  // Determine MIME type from streamFormat returned by hook
  const mimeType = streamFormat === 'dash'
    ? 'application/dash+xml'
    : streamFormat === 'hls'
      ? 'application/x-mpegURL'
      : 'video/mp4';

  return (
    <div className="w-full flex flex-col gap-3">
      {/* ── Player Container ── */}
      <div className="relative w-full aspect-video bg-black rounded-xl overflow-hidden ring-1 ring-white/10 shadow-[0_0_40px_rgba(0,0,0,0.5)]">
        {loading && <PlayerSkeleton />}

        {!loading && error && (
          <PlayerError error={`Error: ${error}`} />
        )}

        {!loading && !error && streamUrl && (
          <Suspense fallback={<PlayerSkeleton />}>
            <VideoJsPlayer
              key={`${streamUrl}-${season}-${episode}-${selectedLang}`}
              url={streamUrl}
              mimeType={mimeType}
              fallbackUrl={fallbackUrl}
              qualities={qualities}
              subtitles={subtitles}
              title={`${title} — S${season}E${episode}`}
            />
          </Suspense>
        )}
      </div>

      {/* ── Audio Tracks Selector ── */}
      {!loading && !error && languages && languages.length > 1 && (
        <div className="flex flex-col gap-2 p-4 bg-white/[0.02] border border-white/5 rounded-2xl">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-gray-400">
            <span className="w-1.5 h-3 bg-red-600 rounded-full"></span>
            <span>Available Audio Tracks / Languages</span>
          </div>
          <div className="flex flex-wrap gap-2 mt-1">
            {languages.map((lang) => {
              const isActive = activeLang === lang.code;
              return (
                <button
                  key={lang.code}
                  onClick={() => handleLangChange(lang.code)}
                  className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-all duration-300 ${
                    isActive
                      ? 'bg-red-600 border-red-500 text-white shadow-lg shadow-red-600/30'
                      : 'bg-white/[0.04] border-white/5 text-gray-400 hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  <span className="text-sm">🔊</span>
                  <span>{lang.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

VideoPlayer.propTypes = {
  tvId:    PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
  title:   PropTypes.string,
  year:    PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  season:  PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  episode: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  defaultLang: PropTypes.string,
};

export default memo(VideoPlayer);
