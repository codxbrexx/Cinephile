import React, { useEffect, useRef, useState } from 'react';

export default function VideoJsPlayer({
  url,
  mimeType,
  fallbackUrl,
  qualities = [],
  subtitles = [],
  title = '',
  onReady,
  style = {},
}) {
  const videoRef = useRef(null);
  const containerRef = useRef(null);
  const hlsRef = useRef(null);
  const dashRef = useRef(null);
  const resumeTimeRef = useRef(0);
  const wasPlayingRef = useRef(false);

  // Core Playback State
  const [currentUrl, setCurrentUrl] = useState(url);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  
  // UI Display State
  const [showControls, setShowControls] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showSubtitleMenu, setShowSubtitleMenu] = useState(false);
  const [activeSubtitle, setActiveSubtitle] = useState('off');
  const [centerAnim, setCenterAnim] = useState(null); // 'play' | 'pause'

  // Sync state with parent url prop
  useEffect(() => {
    setCurrentUrl(url);
  }, [url]);

  // Sync default subtitle language on change
  useEffect(() => {
    if (subtitles && subtitles.length > 0) {
      const hasSub = subtitles.some(s => (s.lan || 'en') === activeSubtitle);
      if (!hasSub) {
        setActiveSubtitle(subtitles[0].lan || 'en');
      }
    } else {
      setActiveSubtitle('off');
    }
  }, [subtitles]);

  // Load HLS, DASH, or MP4 streams dynamically
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    // Save playback position and state when source changes
    const prevTime = video.currentTime;
    const wasPlaying = !video.paused;

    // Clean up existing players
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (dashRef.current) {
      if (typeof dashRef.current.reset === 'function') {
        dashRef.current.reset();
      }
      dashRef.current = null;
    }

    if (!currentUrl) return;

    setIsBuffering(true);

    const isDash = mimeType === 'application/dash+xml' || currentUrl.includes('.mpd');
    const isHls = mimeType === 'application/x-mpegURL' || currentUrl.includes('.m3u8');

    if (isDash) {
      import('dashjs').then(({ MediaPlayer }) => {
        const player = MediaPlayer().create();
        player.initialize(video, currentUrl, wasPlaying);
        dashRef.current = player;
      }).catch(err => {
        console.error('Error loading dashjs:', err);
        video.src = currentUrl;
      });
    } else if (isHls) {
      import('hls.js').then(({ default: Hls }) => {
        if (Hls.isSupported()) {
          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: true,
          });
          hls.loadSource(currentUrl);
          hls.attachMedia(video);
          hlsRef.current = hls;

          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (prevTime > 0) video.currentTime = prevTime;
            if (wasPlaying) video.play().catch(() => {});
          });
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = currentUrl;
          if (prevTime > 0) video.currentTime = prevTime;
          if (wasPlaying) video.play().catch(() => {});
        }
      }).catch(err => {
        console.error('Error loading hls.js:', err);
        video.src = currentUrl;
      });
    } else {
      video.src = currentUrl;
      video.load();
      if (prevTime > 0) video.currentTime = prevTime;
      if (wasPlaying) video.play().catch(() => {});
    }

    if (onReady) {
      onReady(video);
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (dashRef.current) {
        if (typeof dashRef.current.reset === 'function') {
          dashRef.current.reset();
        }
        dashRef.current = null;
      }
    };
  }, [currentUrl, mimeType]);

  // Sync subtitle tracks manually when activeSubtitle changes
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      if (activeSubtitle === 'off') {
        tracks[i].mode = 'disabled';
      } else if (tracks[i].language === activeSubtitle) {
        tracks[i].mode = 'showing';
      } else {
        tracks[i].mode = 'disabled';
      }
    }
  }, [activeSubtitle, subtitles]);

  // Auto-hide controls overlay
  useEffect(() => {
    if (!isPlaying) {
      setShowControls(true);
      return;
    }

    const delay = 3000;
    let timeoutId;

    const resetTimer = () => {
      setShowControls(true);
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        if (!showSettings && !showSpeedMenu && !showSubtitleMenu) {
          setShowControls(false);
        }
      }, delay);
    };

    const handleMouseMove = () => resetTimer();
    const handleMouseLeave = () => {
      if (isPlaying && !showSettings && !showSpeedMenu && !showSubtitleMenu) {
        setShowControls(false);
      }
    };

    const container = containerRef.current;
    if (container) {
      container.addEventListener('mousemove', handleMouseMove);
      container.addEventListener('mouseleave', handleMouseLeave);
      resetTimer();
    }

    return () => {
      clearTimeout(timeoutId);
      if (container) {
        container.removeEventListener('mousemove', handleMouseMove);
        container.removeEventListener('mouseleave', handleMouseLeave);
      }
    };
  }, [isPlaying, showSettings, showSpeedMenu, showSubtitleMenu]);

  // Sync fullscreen change events (like Esc key)
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, []);

  // Video Event Handlers
  const handlePlayState = () => setIsPlaying(true);
  const handlePauseState = () => setIsPlaying(false);
  const handleWaiting = () => setIsBuffering(true);
  const handlePlaying = () => setIsBuffering(false);

  const handleTimeUpdate = () => {
    if (videoRef.current) {
      setCurrentTime(videoRef.current.currentTime);
    }
  };

  const handleLoadedMetadata = () => {
    if (videoRef.current) {
      setDuration(videoRef.current.duration);
    }
    // Restore quality change resume parameters
    if (resumeTimeRef.current > 0) {
      videoRef.current.currentTime = resumeTimeRef.current;
      resumeTimeRef.current = 0;
    }
    if (wasPlayingRef.current) {
      videoRef.current.play().catch(() => {});
      wasPlayingRef.current = false;
    }
  };

  // User Actions
  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;

    if (video.paused) {
      video.play().catch(() => {});
      triggerCenterAnim('play');
    } else {
      video.pause();
      triggerCenterAnim('pause');
    }
  };

  const triggerCenterAnim = (type) => {
    setCenterAnim(type);
    setTimeout(() => {
      setCenterAnim(null);
    }, 500);
  };

  const skip = (seconds) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, Math.min(video.currentTime + seconds, duration));
  };

  const handleScrub = (e) => {
    const video = videoRef.current;
    if (!video) return;
    const newTime = parseFloat(e.target.value);
    video.currentTime = newTime;
    setCurrentTime(newTime);
  };

  const handleVolumeChange = (e) => {
    const video = videoRef.current;
    if (!video) return;
    const newVol = parseFloat(e.target.value);
    setVolume(newVol);
    video.volume = newVol;
    setIsMuted(newVol === 0);
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const nextMute = !isMuted;
    setIsMuted(nextMute);
    video.muted = nextMute;
  };

  const handleSpeedChange = (rate) => {
    const video = videoRef.current;
    if (!video) return;
    setPlaybackRate(rate);
    video.playbackRate = rate;
    setShowSpeedMenu(false);
  };

  const handleQualityChange = (qUrl) => {
    const video = videoRef.current;
    if (video) {
      resumeTimeRef.current = video.currentTime;
      wasPlayingRef.current = !video.paused;
    }
    setCurrentUrl(qUrl);
    setShowSettings(false);
  };

  const toggleFullscreen = () => {
    const container = containerRef.current;
    if (!container) return;

    if (!document.fullscreenElement) {
      container.requestFullscreen().then(() => {
        setIsFullscreen(true);
      }).catch((err) => {
        console.error('Error entering fullscreen:', err);
      });
    } else {
      document.exitFullscreen().then(() => {
        setIsFullscreen(false);
      });
    }
  };

  // Double Click / Single Click Handler
  const clickTimeoutRef = useRef(null);
  const handleVideoClick = () => {
    if (clickTimeoutRef.current) {
      clearTimeout(clickTimeoutRef.current);
      clickTimeoutRef.current = null;
      toggleFullscreen();
    } else {
      clickTimeoutRef.current = setTimeout(() => {
        clickTimeoutRef.current = null;
        togglePlay();
      }, 250);
    }
  };

  // Keyboard controls when focused
  const handleKeyDown = (e) => {
    const video = videoRef.current;
    if (!video) return;

    switch (e.key.toLowerCase()) {
      case ' ':
        e.preventDefault();
        togglePlay();
        break;
      case 'arrowleft':
        e.preventDefault();
        skip(-10);
        break;
      case 'arrowright':
        e.preventDefault();
        skip(10);
        break;
      case 'arrowup':
        e.preventDefault();
        const vUp = Math.min(volume + 0.1, 1);
        setVolume(vUp);
        video.volume = vUp;
        setIsMuted(false);
        break;
      case 'arrowdown':
        e.preventDefault();
        const vDown = Math.max(volume - 0.1, 0);
        setVolume(vDown);
        video.volume = vDown;
        setIsMuted(vDown === 0);
        break;
      case 'f':
        e.preventDefault();
        toggleFullscreen();
        break;
      default:
        break;
    }
  };

  // Format Time (e.g. 01:23)
  const formatTime = (timeInSecs) => {
    if (isNaN(timeInSecs)) return '00:00';
    const hrs = Math.floor(timeInSecs / 3600);
    const mins = Math.floor((timeInSecs % 3600) / 60);
    const secs = Math.floor(timeInSecs % 60);

    const pad = (n) => String(n).padStart(2, '0');

    if (hrs > 0) {
      return `${hrs}:${pad(mins)}:${pad(secs)}`;
    }
    return `${pad(mins)}:${pad(secs)}`;
  };

  // Buffer calculation
  const getBufferedPercent = () => {
    const video = videoRef.current;
    if (!video || duration === 0) return 0;
    const buffered = video.buffered;
    if (buffered.length === 0) return 0;
    const lastBufferedEnd = buffered.end(buffered.length - 1);
    return Math.min(100, (lastBufferedEnd / duration) * 100);
  };

  const playedPercent = duration ? (currentTime / duration) * 100 : 0;
  const bufferedPercent = getBufferedPercent();

  return (
    <div
      ref={containerRef}
      onKeyDown={handleKeyDown}
      tabIndex="0"
      className="relative w-full h-full bg-black select-none overflow-hidden outline-none font-sans group text-white rounded-xl"
      style={{ ...style }}
    >
      {/* ── HTML5 Native Video Tag ── */}
      <video
        ref={videoRef}
        onClick={handleVideoClick}
        onTimeUpdate={handleTimeUpdate}
        onDurationChange={handleLoadedMetadata}
        onLoadedMetadata={handleLoadedMetadata}
        onPlay={handlePlayState}
        onPause={handlePauseState}
        onWaiting={handleWaiting}
        onPlaying={handlePlaying}
        onContextMenu={(e) => e.preventDefault()}
        controlsList="nodownload"
        disablePictureInPicture
        crossOrigin="anonymous"
        className="w-full h-full object-contain cursor-pointer"
      >
        {subtitles.map((sub, index) => (
          <track
            key={sub.url}
            kind="captions"
            label={sub.name || sub.lan || 'Unknown'}
            srcLang={sub.lan || 'en'}
            src={`/api/moviebox?action=subtitle&url=${encodeURIComponent(sub.url)}`}
            default={activeSubtitle === (sub.lan || 'en')}
          />
        ))}
      </video>

      {/* ── Buffering Spinner ── */}
      {isBuffering && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/35 pointer-events-none z-10">
          <div className="w-12 h-12 rounded-full border-4 border-red-600/30 border-t-red-600 animate-spin" />
        </div>
      )}

      {/* ── Center Transient Play/Pause Icon Animation ── */}
      {centerAnim && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
          <div className="w-16 h-16 bg-black/60 rounded-full flex items-center justify-center border border-white/10 animate-centerPop">
            {centerAnim === 'play' ? (
              <svg viewBox="0 0 24 24" fill="currentColor" className="w-7 h-7 text-white ml-1"><path d="M8 5v14l11-7z"/></svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="currentColor" className="w-7 h-7 text-white"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
            )}
          </div>
        </div>
      )}

      {/* ── Controls Layout Overlay ── */}
      <div
        className={`absolute inset-0 z-20 flex flex-col justify-between transition-opacity duration-300 pointer-events-none ${
          showControls ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {/* Top bar (Title & Settings) */}
        <div className="w-full bg-gradient-to-b from-black/85 via-black/40 to-transparent p-4 flex items-center justify-between pointer-events-auto">
          {title && (
            <h2 className="text-sm md:text-base font-bold tracking-tight text-white drop-shadow-md pr-4 truncate">
              {title}
            </h2>
          )}

          {/* Quality dropdown */}
          {qualities && qualities.length > 1 && (
            <div className="relative">
              <button
                onClick={() => {
                  setShowSettings(!showSettings);
                  setShowSpeedMenu(false);
                  setShowSubtitleMenu(false);
                }}
                className="w-8 h-8 rounded-full bg-black/30 hover:bg-black/60 border border-white/10 flex items-center justify-center text-white transition-colors"
                title="Video Quality"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`w-4 h-4 transition-transform duration-500 ${showSettings ? 'rotate-90 text-red-500' : ''}`}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
              </button>

              {showSettings && (
                <div className="absolute right-0 mt-2 w-36 rounded-xl bg-black/90 border border-white/10 backdrop-blur-xl p-2 shadow-2xl z-30">
                  <p className="text-[9px] font-black text-gray-500 uppercase tracking-wider mb-1 px-2">Quality</p>
                  <div className="flex flex-col gap-0.5">
                    {qualities.map((q) => {
                      const isActive = currentUrl === q.url;
                      return (
                        <button
                          key={q.url}
                          onClick={() => handleQualityChange(q.url)}
                          className={`w-full text-left px-2 py-1 rounded-lg text-xs font-semibold transition-all ${
                            isActive
                              ? 'bg-red-600 text-white shadow-md'
                              : 'text-gray-300 hover:bg-white/5 hover:text-white'
                          }`}
                        >
                          {q.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom bar (Controls & Progress Scrubber) */}
        <div className="w-full bg-gradient-to-t from-black/95 via-black/50 to-transparent p-4 pt-10 pointer-events-auto flex flex-col">
          {/* Progress Bar (Scrubber) */}
          <div className="relative w-full h-4 flex items-center cursor-pointer group/progress mb-2">
            {/* Custom styled progress bars */}
            <div className="w-full h-1 bg-white/20 group-hover/progress:h-1.5 rounded-full overflow-hidden transition-all relative">
              <div
                className="absolute top-0 bottom-0 left-0 bg-white/35 transition-all duration-100"
                style={{ width: `${bufferedPercent}%` }}
              />
              <div
                className="absolute top-0 bottom-0 left-0 bg-red-600"
                style={{ width: `${playedPercent}%` }}
              />
            </div>
            {/* Circle thumb indicator */}
            <div
              className="absolute w-3.5 h-3.5 bg-red-600 border border-white rounded-full scale-0 group-hover/progress:scale-100 transition-transform -translate-x-1/2 pointer-events-none shadow-md shadow-black/50"
              style={{ left: `${playedPercent}%` }}
            />
            {/* Transparent input range handler */}
            <input
              type="range"
              min="0"
              max={duration || 100}
              step="1"
              value={currentTime}
              onChange={handleScrub}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </div>

          {/* Buttons Row */}
          <div className="flex items-center justify-between mt-1">
            {/* Left controls */}
            <div className="flex items-center gap-3">
              {/* Play / Pause */}
              <button
                onClick={togglePlay}
                className="text-white hover:text-red-500 transition-colors p-1"
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? (
                  <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
                ) : (
                  <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5"><path d="M8 5v14l11-7z"/></svg>
                )}
              </button>

              {/* Skip Back 10s */}
              <button
                onClick={() => skip(-10)}
                className="text-white hover:text-red-500 transition-colors p-1"
                title="Skip back 10s"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><polyline points="3 3 3 8 8 8"/><text x="12" y="15" fontSize="8" fontWeight="bold" textAnchor="middle" fill="currentColor" stroke="none">10</text></svg>
              </button>

              {/* Skip Forward 10s */}
              <button
                onClick={() => skip(10)}
                className="text-white hover:text-red-500 transition-colors p-1"
                title="Skip forward 10s"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5"><path d="M21 12a9 9 0 1 1-9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><polyline points="21 3 21 8 16 8"/><text x="12" y="15" fontSize="8" fontWeight="bold" textAnchor="middle" fill="currentColor" stroke="none">10</text></svg>
              </button>

              {/* Volume Controller */}
              <div className="flex items-center gap-1.5 group/volume">
                <button
                  onClick={toggleMute}
                  className="text-white hover:text-red-500 transition-colors p-1"
                  title={isMuted ? 'Unmute' : 'Mute'}
                >
                  {isMuted || volume === 0 ? (
                    <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.21.05-.42.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>
                  )}
                </button>
                <div className="w-0 overflow-hidden transition-all duration-300 group-hover/volume:w-20 flex items-center">
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={isMuted ? 0 : volume}
                    onChange={handleVolumeChange}
                    className="w-16 h-1 bg-white/20 rounded-full appearance-none cursor-pointer accent-red-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* Time Display */}
              <div className="text-xs font-semibold text-gray-300 font-mono tracking-wider ml-1 select-none">
                {formatTime(currentTime)} <span className="text-gray-500">/</span> {formatTime(duration)}
              </div>
            </div>

            {/* Right controls */}
            <div className="flex items-center gap-3">
              {/* Subtitles Option */}
              {subtitles && subtitles.length > 0 && (
                <div className="relative">
                  <button
                    onClick={() => {
                      setShowSubtitleMenu(!showSubtitleMenu);
                      setShowSpeedMenu(false);
                      setShowSettings(false);
                    }}
                    className={`hover:text-red-500 transition-colors p-1 ${activeSubtitle !== 'off' ? 'text-red-500' : 'text-white'}`}
                    title="Subtitles"
                  >
                    <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5"><path d="M19 4H5c-1.11 0-2 .9-2 2v12c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm-1 11h-4v-2h4v2zm-6 0H8v-2h4v2zm6-4H8V9h10v2z"/></svg>
                  </button>

                  {showSubtitleMenu && (
                    <div className="absolute right-0 bottom-full mb-2 w-32 rounded-xl bg-black/90 border border-white/10 backdrop-blur-xl p-2 shadow-2xl z-30">
                      <p className="text-[9px] font-black text-gray-500 uppercase tracking-wider mb-1 px-2">Subtitles</p>
                      <div className="flex flex-col gap-0.5">
                        <button
                          onClick={() => { setActiveSubtitle('off'); setShowSubtitleMenu(false); }}
                          className={`w-full text-left px-2 py-1 rounded-lg text-xs font-semibold transition-all ${
                            activeSubtitle === 'off'
                              ? 'bg-red-600 text-white shadow-md'
                              : 'text-gray-300 hover:bg-white/5 hover:text-white'
                          }`}
                        >
                          Off
                        </button>
                        {subtitles.map((sub) => {
                          const langCode = sub.lan || 'en';
                          const label = sub.name || sub.lan || 'English';
                          const isSelected = activeSubtitle === langCode;
                          return (
                            <button
                              key={sub.url}
                              onClick={() => { setActiveSubtitle(langCode); setShowSubtitleMenu(false); }}
                              className={`w-full text-left px-2 py-1 rounded-lg text-xs font-semibold transition-all ${
                                isSelected
                                  ? 'bg-red-600 text-white shadow-md'
                                  : 'text-gray-300 hover:bg-white/5 hover:text-white'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Speed rate selection */}
              <div className="relative">
                <button
                  onClick={() => {
                    setShowSpeedMenu(!showSpeedMenu);
                    setShowSubtitleMenu(false);
                    setShowSettings(false);
                  }}
                  className="text-xs font-black text-white hover:text-red-500 bg-white/10 hover:bg-white/20 border border-white/5 px-2 py-0.5 rounded transition-all select-none"
                  title="Playback Speed"
                >
                  {playbackRate === 1 ? 'Speed' : `${playbackRate}x`}
                </button>

                {showSpeedMenu && (
                  <div className="absolute right-0 bottom-full mb-2 w-28 rounded-xl bg-black/90 border border-white/10 backdrop-blur-xl p-2 shadow-2xl z-30">
                    <p className="text-[9px] font-black text-gray-500 uppercase tracking-wider mb-1 px-2">Speed</p>
                    <div className="flex flex-col gap-0.5">
                      {[0.5, 1, 1.25, 1.5, 2].map((rate) => {
                        const isSelected = playbackRate === rate;
                        return (
                          <button
                            key={rate}
                            onClick={() => handleSpeedChange(rate)}
                            className={`w-full text-left px-2 py-1 rounded-lg text-xs font-semibold transition-all ${
                              isSelected
                                ? 'bg-red-600 text-white shadow-md'
                                : 'text-gray-300 hover:bg-white/5 hover:text-white'
                            }`}
                          >
                            {rate === 1 ? 'Normal' : `${rate}x`}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Fullscreen Toggle */}
              <button
                onClick={toggleFullscreen}
                className="text-white hover:text-red-500 transition-colors p-1"
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
              >
                {isFullscreen ? (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5"><path d="M4 14h6v6m10-6h-6v6M4 10h6V4m10 6h-6V4"/></svg>
                ) : (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
