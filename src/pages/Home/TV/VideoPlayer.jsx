/**
 * TV VideoPlayer  –  WeFlix
 *
 * Priority:
 *   1. MovieBox / aoneroom.com  →  native ArtPlayer (DASH or MP4)
 */
import { memo, lazy, Suspense } from 'react';
import PropTypes from 'prop-types';
import { FaExclamationTriangle } from 'react-icons/fa';
import { HiSparkles } from 'react-icons/hi2';
import { useMovieBoxStream } from '../../../hooks/useMovieBoxStream';

const ArtPlayerComponent = lazy(() => import('../../../components/ArtPlayerComponent'));

// ─── Loading skeleton ─────────────────────────────────────────────────────────
function PlayerSkeleton({ message = 'Finding stream…' }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/95 gap-4 z-10">
      <div className="relative">
        <div className="w-12 h-12 rounded-full border-2 border-red-600/30 border-t-red-500 animate-spin" />
        <div className="absolute inset-0 flex items-center justify-center">
          <HiSparkles className="text-red-500 text-sm animate-pulse" />
        </div>
      </div>
      <p className="text-gray-400 text-sm font-medium tracking-wide">{message}</p>
    </div>
  );
}

PlayerSkeleton.propTypes = {
  message: PropTypes.string,
};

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
  const targetLang = defaultLang === 'hi' ? 'hi' : 'en';

  const { loading, error, streamUrl, streamFormat, qualities, subtitles } = useMovieBoxStream({
    title,
    year,
    type:       'tv',
    season:     Number(season),
    episode:    Number(episode),
    targetLang,
    enabled:    Boolean(title),
  });

  return (
    <div className="w-full flex flex-col gap-3">
      {/* ── Player Container ── */}
      <div className="relative w-full aspect-video bg-black rounded-xl overflow-hidden ring-1 ring-white/10 shadow-[0_0_40px_rgba(0,0,0,0.5)]">
        {loading && <PlayerSkeleton message={`Resolving S${season}E${episode} stream from MovieBox…`} />}

        {!loading && error && (
          <PlayerError error={`MovieBox: ${error}`} />
        )}

        {!loading && !error && streamUrl && (
          <Suspense fallback={<PlayerSkeleton message="Loading player…" />}>
            <ArtPlayerComponent
              key={`${streamUrl}-${season}-${episode}`}
              url={streamUrl}
              mimeType={streamFormat === 'dash' ? 'application/dash+xml' : 'video/mp4'}
              qualities={qualities}
              subtitles={subtitles}
            />
          </Suspense>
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
};

export default memo(VideoPlayer);
