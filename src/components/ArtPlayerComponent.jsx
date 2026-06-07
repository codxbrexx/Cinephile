/**
 * ArtPlayerComponent.jsx
 *
 * React wrapper around ArtPlayer with:
 * - Direct MP4 playback
 * - Native quality switcher (360p / 480p / 720p / 1080p)
 * - DASH adaptive streaming via dashjs (optional)
 * - HLS streaming via hls.js (optional)
 * - Subtitle tracks proxied through /api/moviebox for CORS
 * - Fullscreen, PiP, playback rate, seek bar, etc.
 * - Automatic self-healing fallback to direct MP4 link if DASH/HLS fails
 */
import { useEffect, useRef, useState } from 'react';
import Artplayer from 'artplayer';
import PropTypes from 'prop-types';

// ── Helpers ───────────────────────────────────────────────────────────────────

function getMimeType(url, mimeType) {
  if (mimeType) return mimeType;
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
  const handler = async (video, url) => {
    const dashjs = await import('dashjs');
    const dash   = dashjs.MediaPlayer().create();
    dash.initialize(video, url, false);
    dash.updateSettings({
      streaming: {
        abr: { autoSwitchBitrate: { video: true, audio: true } },
        buffer: { bufferTimeAtTopQuality: 30, bufferTimeAtTopQualityLongForm: 60 },
        fastSwitchEnabled: true,
      },
    });
    video._dashPlayer = dash;
  };
  return {
    mpd: handler,
    'application/dash+xml': handler,
  };
}

/** Build hls.js customType handler */
function buildHlsTypeHandler() {
  const handler = async (video, url) => {
    const { default: Hls } = await import('hls.js');
    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 90,
      });
      hls.loadSource(url);
      hls.attachMedia(video);
      video._hlsPlayer = hls;
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      // Native HLS (Safari)
      video.src = url;
    }
  };
  return {
    m3u8: handler,
    'application/x-mpegURL': handler,
    'application/vnd.apple.mpegurl': handler,
  };
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function ArtPlayerComponent({
  url,
  mimeType,
  fallbackUrl,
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

    const effectiveMime = getMimeType(url, mimeType);
    const isDash = effectiveMime === 'application/dash+xml' || url.includes('.mpd');
    const isHls  = effectiveMime === 'application/x-mpegURL' || url.includes('.m3u8');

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

    // ArtPlayer quality array – only if multiple options AND (mp4 or HLS) format
    const artQualities = ((!isDash && !isHls && qualities.length > 1) || (isHls && qualities.length > 1))
      ? qualities.map(q => ({ default: q.default, html: q.label, url: q.url }))
      : [];

    if (destroyed) return;

    // Build customType based on stream format
    let customType = undefined;
    if (isDash) {
      customType = buildDashTypeHandler();
    } else if (isHls) {
      customType = buildHlsTypeHandler();
    }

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
      autoSize:        false,
      autoMini:        false,
      loop:            false,
      flip:            true,
      rotate:          false,

      // ── Show resolution label if only 1 quality (MP4 only) ──────────────
      ...(artQualities.length === 0 && qualities.length === 1 && !isDash && !isHls && {
        controls: [{
          position: 'right',
          html: qualities[0].label,
          tooltip: 'Quality',
          style: { cursor: 'default', padding: '0 10px', fontSize: '12px', color: '#fff' },
        }],
      }),

      // ── Quality switcher (built-in, only for MP4) ──────────────────────
      ...(artQualities.length > 0 && { quality: artQualities }),

      // ── Custom stream type handler ─────────────────────────────────────
      ...(customType && { customType }),

      // ── Default subtitle track ─────────────────────────────────────────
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

      // ── Subtitle language picker in Settings ───────────────────────────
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
      
      art.on('error', err => {
        console.error('[ArtPlayer Error]', err);
        
        // Auto-switch to fallback direct MP4 stream if DASH/HLS fails
        if (fallbackUrl && art.url !== fallbackUrl) {
          console.warn('[ArtPlayer] Playback failed, switching to MP4 fallback:', fallbackUrl);
          art.notice.show = 'Switching to alternative stream...';
          
          // Clear active DASH/HLS player instances on the video element
          const vid = art.video;
          if (vid) {
            if (vid._dashPlayer) {
              try { vid._dashPlayer.destroy(); } catch (_) {}
              vid._dashPlayer = null;
            }
            if (vid._hlsPlayer) {
              try { vid._hlsPlayer.destroy(); } catch (_) {}
              vid._hlsPlayer = null;
            }
          }
          
          setTimeout(() => {
            if (destroyed) return;
            art.switch(fallbackUrl, { type: 'video/mp4' });
          }, 1000);
        }
      });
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
          if (vid?._hlsPlayer)  { vid._hlsPlayer.destroy();  vid._hlsPlayer = null; }
        } catch { /* ignore */ }
        artRef.current.destroy(true);
        artRef.current = null;
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, mimeType, fallbackUrl, JSON.stringify(qualities)]);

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
  url:         PropTypes.string.isRequired,
  mimeType:    PropTypes.string,
  fallbackUrl: PropTypes.string,
  qualities:   PropTypes.arrayOf(PropTypes.shape({
    label:     PropTypes.string,
    url:     PropTypes.string,
    default:   PropTypes.bool,
  })),
  subtitles:   PropTypes.arrayOf(PropTypes.shape({
    lan:       PropTypes.string,
    name:      PropTypes.string,
    url:       PropTypes.string,
  })),
  onReady:     PropTypes.func,
  style:       PropTypes.object,
};
