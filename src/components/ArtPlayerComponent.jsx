/**
 * ArtPlayerComponent.jsx
 *
 * React wrapper around ArtPlayer with:
 * - Direct MP4 playback
 * - Native quality switcher (360p / 480p / 720p / 1080p)
 * - DASH adaptive streaming via dashjs (optional)
 * - Subtitle tracks proxied through /api/moviebox for CORS
 * - Fullscreen, PiP, playback rate, seek bar, etc.
 */
import { useEffect, useRef, useState } from 'react';
import Artplayer from 'artplayer';
import PropTypes from 'prop-types';

// ── Helpers ───────────────────────────────────────────────────────────────────

function getMimeType(url) {
  if (!url) return 'video/mp4';
  if (url.includes('.mpd')) return 'application/dash+xml';
  if (url.includes('.m3u8')) return 'application/x-mpegURL';
  return 'video/mp4';
}

/** Route subtitle URL through our proxy to avoid CORS blocks */
function proxySubtitleUrl(rawUrl) {
  return `/api/moviebox?action=subtitle&url=${encodeURIComponent(rawUrl)}`;
}

/** Build dashjs customType handler (lazy-loaded) */
function buildDashTypeHandler() {
  return {
    mpd: async (video, url) => {
      const dashjs = await import('dashjs');
      const dash   = dashjs.MediaPlayer().create();
      dash.initialize(video, url, false);
      dash.updateSettings({
        streaming: { abr: { autoSwitchBitrate: { video: true, audio: true } } },
      });
      video._dashPlayer = dash;
    },
  };
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function ArtPlayerComponent({
  url,
  mimeType,
  qualities   = [],
  subtitles   = [],
  onReady,
  style       = {},
}) {
  const containerRef = useRef(null);
  const artRef       = useRef(null);
  const [initError, setInitError] = useState(null);

  useEffect(() => {
    if (!containerRef.current || !url) return;

    let destroyed = false;
    setInitError(null);
    const effectiveMime = mimeType ?? getMimeType(url);
    const isDash        = effectiveMime === 'application/dash+xml';

    // Build proxied subtitle tracks
    const subTracks = (subtitles ?? [])
      .filter(s => s.url)
      .map((s, i) => ({
        default: s.lan === 'en' && i === 0,
        url:     proxySubtitleUrl(s.url),
        name:    s.name ?? s.lan ?? 'Unknown',
        type:    'vtt',
        escape:  false,
      }));

    // ArtPlayer quality array
    // ArtPlayer crashes if `quality` array has only 1 item.
    // So we only use the native quality switcher if there are multiple options.
    const artQualities = qualities.length > 1 
      ? qualities.map(q => ({ default: q.default, html: q.label, url: q.url }))
      : [];

    if (destroyed) return;

    const options = {
      container:       containerRef.current,
      url,
      type:            effectiveMime,
      autoplay:        true,
      volume:          0.8,
      pip:             true,
      setting:         true,
      fullscreen:      true,
      fullscreenWeb:   true,
      playbackRate:    true,
      miniProgressBar: true,
      mutex:           true,
      playsInline:     true,
      airplay:         true,
      theme:           '#e11d48',
      lang:            'en',

      // ── Show resolution label if only 1 quality is available ───────────────
      ...(qualities.length === 1 && {
        controls: [{
          position: 'right',
          html: qualities[0].label,
          tooltip: 'Quality',
          style: { cursor: 'default', padding: '0 10px' },
        }],
      }),

      // ── Quality switcher (built-in ArtPlayer feature) ──────────────────────
      ...(artQualities.length > 0 && { quality: artQualities }),

      // ── DASH handler ───────────────────────────────────────────────────────
      ...(isDash && { customType: buildDashTypeHandler() }),

      // ── Default subtitle track ─────────────────────────────────────────────
      ...(subTracks.length > 0 && {
        subtitle: {
          url:      subTracks[0].url,
          type:     'vtt',
          style:    {
            color:      '#ffffff',
            fontSize:   '18px',
            textShadow: '0 1px 4px rgba(0,0,0,0.95)',
          },
          encoding: 'utf-8',
        },
      }),

      // ── Subtitle language picker in Settings ───────────────────────────────
      ...(subTracks.length > 1 && {
        settings: [{
          html:     'Subtitles',
          width:    200,
          tooltip:  subTracks[0].name,
          selector: [
            { html: 'Off' },
            ...subTracks.map((t, i) => ({ html: t.name, default: i === 0 })),
          ],
          onSelect(item) {
            const art = artRef.current;
            if (!art) return item.html;
            if (item.html === 'Off') {
              art.subtitle.show = false;
            } else {
              const track = subTracks.find(t => t.name === item.html);
              if (track) art.subtitle.switch(track.url, { name: track.name });
              art.subtitle.show = true;
            }
            return item.html;
          },
        }],
      }),
    };

    try {
      const art = new Artplayer(options);
      artRef.current = art;

      art.on('ready', () => onReady?.(art));
      art.on('error', err => console.error('[ArtPlayer Error Event]', err));
    } catch (err) {
      console.error('[ArtPlayer Init Error]', err);
      setInitError(err.message);
    }

    return () => {
      destroyed = true;
      if (artRef.current) {
        try {
          const vid = artRef.current.video;
          if (vid?._dashPlayer) { vid._dashPlayer.destroy(); vid._dashPlayer = null; }
        } catch { /* ignore */ }
        artRef.current.destroy(true);
        artRef.current = null;
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, mimeType, JSON.stringify(qualities)]);

  return (
    <div
      ref={containerRef}
      style={{
        width:      '100%',
        height:     '100%',
        position:   'absolute',
        inset:      0,
        background: '#000',
        ...style,
      }}
    >
      {initError && (
        <div className="absolute inset-0 flex items-center justify-center text-red-500 font-mono text-xs z-50 p-4 text-center">
          ArtPlayer failed to initialize: {initError}
        </div>
      )}
    </div>
  );
}

ArtPlayerComponent.propTypes = {
  url:       PropTypes.string.isRequired,
  mimeType:  PropTypes.string,
  qualities: PropTypes.arrayOf(PropTypes.shape({
    label:   PropTypes.string,
    url:     PropTypes.string,
    default: PropTypes.bool,
  })),
  subtitles: PropTypes.arrayOf(PropTypes.shape({
    lan:  PropTypes.string,
    name: PropTypes.string,
    url:  PropTypes.string,
  })),
  onReady: PropTypes.func,
  style:   PropTypes.object,
};
