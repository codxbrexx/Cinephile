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
import { useCinephileStream } from '../../../hooks/useCinephileStream';
import { Sub2UnlockPlayerLock, useYtUnlockState } from '../../../components/Sub2UnlockModal';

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
const VideoPlayer = ({ tvId, title, year, season = 1, episode = 1, defaultLang = 'en', onPlayerActive }) => {
  const isYtUnlocked = useYtUnlockState();
  const [selectedLang, setSelectedLang] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('cinephile_pref_lang') || defaultLang;
    }
    return defaultLang;
  });

  const { loading, error, streamUrl, streamFormat, fallbackUrl, qualities, subtitles, languages, activeLang } = useCinephileStream({
    title,
    year,
    type:       'tv',
    season:     Number(season),
    episode:    Number(episode),
    targetLang: selectedLang,
    enabled:    Boolean(title) && isYtUnlocked,
  });

  // Sync state if activeLang falls back or gets set by hook.
  // We only sync when loading is finished to prevent circular trigger loops
  // during active language changes.
  useEffect(() => {
    if (!loading && activeLang && activeLang !== selectedLang) {
      setSelectedLang(activeLang);
    }
  }, [activeLang, selectedLang, loading]);

  // Notify parent that player is active when a stream URL resolves
  useEffect(() => {
    if (streamUrl && onPlayerActive) {
      onPlayerActive();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamUrl]);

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
        {!isYtUnlocked ? (
          <Sub2UnlockPlayerLock />
        ) : (
          <>
            {loading && !streamUrl && <PlayerSkeleton />}

            {!loading && error && (
              <PlayerError error={`Error: ${error}`} />
            )}

            {streamUrl && (
              <Suspense fallback={<PlayerSkeleton />}>
                <VideoJsPlayer
                  key={`${tvId}-${season}-${episode}`}
                  url={streamUrl}
                  mimeType={mimeType}
                  fallbackUrl={fallbackUrl}
                  qualities={qualities}
                  subtitles={subtitles}
                  title={`${title} — S${season}E${episode}`}
                  languages={languages}
                  activeLang={activeLang}
                  onLangChange={handleLangChange}
                  isLoading={loading}
                />
              </Suspense>
            )}
          </>
        )}
      </div>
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
  onPlayerActive: PropTypes.func,
};

export default memo(VideoPlayer);
