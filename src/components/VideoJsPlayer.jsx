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
  languages = [],
  activeLang = 'en',
  onLangChange,
  isLoading = false,
}) {
  const videoRef = useRef(null);
  
  // Detect if mobile/tablet to avoid Web Audio API (CORS & iOS limits)
  const isMobileDevice = typeof navigator !== 'undefined' && 
    (/Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 0));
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
  const [isBlocked, setIsBlocked] = useState(false);
  const [playbackError, setPlaybackError] = useState(null); // null | 'codec' | 'generic'

  const [dynamicQualities, setDynamicQualities] = useState([]);
  const [activeQualityLabel, setActiveQualityLabel] = useState('Auto');
  const displayedQualities = (() => {
    if (dynamicQualities.length > 1) {
      const combined = [...dynamicQualities];
      qualities.forEach(q => {
        const alreadyHas = dynamicQualities.some(dq => dq.label.toLowerCase() === q.label.toLowerCase());
        if (!alreadyHas) {
          combined.push(q);
        }
      });
      return combined.sort((a, b) => {
        if (a.label === 'Auto') return -1;
        if (b.label === 'Auto') return 1;
        const resA = parseInt(a.label, 10) || 0;
        const resB = parseInt(b.label, 10) || 0;
        return resA - resB;
      });
    }
    return qualities;
  })();
  
  const [loadedTracks, setLoadedTracks] = useState([]);
  const hasAutoSelectedRef = useRef(false);
  const [currentCue, setCurrentCue] = useState(''); // custom subtitle overlay text
  const cueChangeHandlerRef = useRef(null);
  const cueChangeTrackRef = useRef(null);
  const isSyncingRef = useRef(false);
  
  // UI Display State
  const [showControls, setShowControls] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [activeMenu, setActiveMenu] = useState('main'); // 'main' | 'quality' | 'audio' | 'speed'
  const [showSubtitleMenu, setShowSubtitleMenu] = useState(false);
  const [showAudioMenu, setShowAudioMenu] = useState(false);
  const [scalingMode, setScalingMode] = useState('contain');
  const [activeSubtitle, setActiveSubtitle] = useState('off');
  const [centerAnim, setCenterAnim] = useState(null); // 'play' | 'pause'
  const [showAudioTip, setShowAudioTip] = useState(false);
  const [voiceBoostActive, setVoiceBoostActive] = useState(false);
  const [audioTipText, setAudioTipText] = useState({ hi: '', en: '' });
  const fcGainNodeRef = useRef(null);

  // Screen Touch Gestures state
  const [brightness, setBrightness] = useState(1.0); // 0.0 to 1.0
  const [hudState, setHudState] = useState({ show: false, type: 'volume', value: 0 });
  const [seekOverlay, setSeekOverlay] = useState({ show: false, direction: 'left' });

  const touchStartX = useRef(0);
  const touchStartY = useRef(0);
  const isDragging = useRef(false);
  const gestureType = useRef(null); // 'volume' | 'brightness'
  const initialVal = useRef(0);
  const lastTapTime = useRef(0);
  const tapTimeout = useRef(null);
  const seekOverlayTimeout = useRef(null);
  const controlsTimeoutRef = useRef(null);
  const controlsWereVisible = useRef(false);
  const hudTimeoutRef = useRef(null);
  const audioCtxRef = useRef(null);
  const gainNodeRef = useRef(null);
  const isAudioConnected = useRef(false);
  // Tracks whether the user intentionally muted via the UI button.
  // Used to distinguish user-mute from browser-forced mute (e.g. hardware volume keys on Android).
  const userMutedRef = useRef(false);
  // Throttle timeupdate to max ~4 updates/sec instead of 60fps
  const lastTimeUpdateRef = useRef(0);
  const bufferedPercentRef = useRef(0);

  const resetControlsTimer = () => {
    if (controlsTimeoutRef.current) {
      clearTimeout(controlsTimeoutRef.current);
    }
    if (isPlaying && !isDragging.current) {
      controlsTimeoutRef.current = setTimeout(() => {
        if (!showSettings && !showSubtitleMenu && !showAudioMenu) {
          setShowControls(false);
        }
      }, 3000);
    }
  };

  /**
   * initMobileAudioFix — Web Audio API center-channel boost for mobile.
   *
   * Problem: On mobile browsers, 5.1 surround audio is downmixed to stereo using
   * the standard formula:  L = FL + 0.707×FC,  R = FR + 0.707×FC
   * The 0.707 reduction makes the center channel (FC = actor dialogue) nearly
   * inaudible compared to BGM (which lives on FL+FR at full gain).
   *
   * Fix: We intercept the audio via Web Audio API and reroute FC at full gain (1.0)
   * into both L and R, making dialogue as loud as the music.
   * A DynamicsCompressor prevents any clipping from the summed signals.
   *
   * This is only active on mobile (isMobileDevice) for DASH/HLS streams
   * (which have crossOrigin="anonymous" and confirmed CDN CORS headers).
   * Any failure (CORS, unsupported API) is caught and audio plays normally.
   */
  const initMobileAudioFix = (force = false) => {
    const video = videoRef.current;
    if (!video) return;

    // Desktop browsers handle 5.1→stereo downmix correctly — only fix on mobile.
    // Allow force override if user manually toggles Voice Boost.
    if (!force) {
      const isMobileDevice = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
      if (!isMobileDevice) return;

      // Only for DASH/HLS by default
      if (mimeType === 'video/mp4') return;
    }

    // If already connected, just resume suspended context
    if (isAudioConnected.current) {
      if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      return;
    }

    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;

      const ctx = new AudioContextClass();
      audioCtxRef.current = ctx;

      // Source node wraps the <video> element
      const source = ctx.createMediaElementSource(video);

      // 6-channel splitter for 5.1 (FL=0, FR=1, FC=2, LFE=3, BL=4, BR=5)
      const splitter = ctx.createChannelSplitter(6);

      // 2-channel merger → stereo output
      const merger = ctx.createChannelMerger(2);

      // Soft limiter to prevent clipping
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -6;
      compressor.knee.value = 6;
      compressor.ratio.value = 3;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.15;

      // Master gain node
      const masterGain = ctx.createGain();
      masterGain.gain.value = video.muted ? 0 : video.volume;
      gainNodeRef.current = masterGain;

      // Center channel dialogue gain node
      const fcGain = ctx.createGain();
      fcGain.gain.value = (force || voiceBoostActive) ? 1.5 : 0.707;
      fcGainNodeRef.current = fcGain;

      // Channel routing:
      source.connect(splitter);
      splitter.connect(merger, 0, 0);  // FL -> Left
      splitter.connect(merger, 1, 1);  // FR -> Right

      // Route FC (channel 2) through fcGain to Left and Right
      splitter.connect(fcGain, 2);
      fcGain.connect(merger, 0, 0);
      fcGain.connect(merger, 0, 1);

      // Skip LFE (3)

      const rearGainL = ctx.createGain(); rearGainL.gain.value = 0.3;
      const rearGainR = ctx.createGain(); rearGainR.gain.value = 0.3;
      splitter.connect(rearGainL, 4); rearGainL.connect(merger, 0, 0);  // BL -> Left
      splitter.connect(rearGainR, 5); rearGainR.connect(merger, 0, 1);  // BR -> Right

      merger.connect(compressor);
      compressor.connect(masterGain);
      masterGain.connect(ctx.destination);

      isAudioConnected.current = true;
      console.log('[VideoJsPlayer] Mobile: Web Audio center-channel boost active');

    } catch (err) {
      console.warn('[VideoJsPlayer] Mobile audio fix unavailable, using browser native audio:', err.message);
      if (audioCtxRef.current) {
        try { audioCtxRef.current.close(); } catch (_) {}
        audioCtxRef.current = null;
      }
      isAudioConnected.current = false;
    }
  };

  const toggleVoiceBoost = () => {
    const nextState = !voiceBoostActive;
    setVoiceBoostActive(nextState);

    if (nextState) {
      initMobileAudioFix(true);
      if (fcGainNodeRef.current) {
        fcGainNodeRef.current.gain.value = 1.5; // Dialogue Boosted to 150%
      }
      setAudioTipText({
        hi: 'वॉयस बूस्ट चालू। अगर आवाज बंद हो जाए, तो इसे ऑफ (Off) कर दें।',
        en: 'Voice Boost active. Turn it off if the audio goes silent (CORS security constraint).'
      });
      setShowAudioTip(true);
      setTimeout(() => setShowAudioTip(false), 6000);
    } else {
      if (fcGainNodeRef.current) {
        fcGainNodeRef.current.gain.value = 0.707; // Revert to standard 5.1 downmix
      }
    }
  };

  const updateVolume = (newVol) => {
    const video = videoRef.current;
    if (!video) return;

    // Clamp volume: limit to 1.0 on all platforms
    const maxLimit = 1.0;
    const finalVol = Math.max(0, Math.min(maxLimit, newVol));
    setVolume(finalVol);
    setIsMuted(finalVol === 0);

    video.volume = finalVol;
    // If the user adjusts volume to a positive level (via gesture or slider),
    // always un-mute so audio actually comes back — even if browser had muted it.
    if (finalVol > 0 && video.muted) {
      video.muted = false;
      userMutedRef.current = false;
    }
    // When Web Audio API is active, route volume through the master gain node.
    // (video.volume still works as a secondary control but gain node takes precedence)
    if (gainNodeRef.current && isAudioConnected.current) {
      gainNodeRef.current.gain.value = finalVol;
    }
  };

  useEffect(() => {
    return () => {
      if (seekOverlayTimeout.current) clearTimeout(seekOverlayTimeout.current);
      if (tapTimeout.current) clearTimeout(tapTimeout.current);
      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
      if (hudTimeoutRef.current) clearTimeout(hudTimeoutRef.current);
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  const triggerSeekOverlay = (direction) => {
    setSeekOverlay({ show: true, direction });
    if (seekOverlayTimeout.current) clearTimeout(seekOverlayTimeout.current);
    seekOverlayTimeout.current = setTimeout(() => {
      setSeekOverlay({ show: false, direction });
    }, 600);
  };

  const handleTouchStart = (e) => {
    // Ignore interactive elements
    if (
      e.target.closest('button') || 
      e.target.closest('input') || 
      e.target.closest('select') || 
      e.target.closest('.pointer-events-auto')
    ) {
      return;
    }
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const container = containerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const x = touch.clientX - rect.left;
    const y = touch.clientY - rect.top;

    touchStartX.current = x;
    touchStartY.current = y;
    isDragging.current = false;
    gestureType.current = null;
    controlsWereVisible.current = showControls;

    // Clear any pending HUD hide timeout on touch start
    if (hudTimeoutRef.current) {
      clearTimeout(hudTimeoutRef.current);
      hudTimeoutRef.current = null;
    }

    // Show controls instantly on touch start (PC mousemove equivalent)
    if (!showControls) {
      setShowControls(true);
    }
    resetControlsTimer();

    const currentTimeMs = new Date().getTime();
    const tapLength = currentTimeMs - lastTapTime.current;

    if (tapLength < 300 && tapLength > 0) {
      // Double tap detected!
      if (tapTimeout.current) {
        clearTimeout(tapTimeout.current);
        tapTimeout.current = null;
      }
      
      const isLeftHalf = x < rect.width / 2;
      isDragging.current = false;

      if (isLeftHalf) {
        skip(-10);
        triggerSeekOverlay('left');
      } else {
        skip(10);
        triggerSeekOverlay('right');
      }
      lastTapTime.current = 0;
    } else {
      lastTapTime.current = currentTimeMs;

      if (tapTimeout.current) clearTimeout(tapTimeout.current);
      tapTimeout.current = setTimeout(() => {
        if (controlsWereVisible.current) {
          // If controls were already visible, hide them on single-tap
          setShowControls(false);
        } else {
          // If they were hidden, they already showed up on touch start, so keep them visible
          setShowControls(true);
        }
        tapTimeout.current = null;
      }, 300);

      // Save initial value for drag gestures.
      // Read volume directly from the video element instead of React state to avoid
      // stale-closure bugs (state lags behind actual volume when hardware keys change it).
      const isLeftHalf = x < rect.width / 2;
      if (isLeftHalf) {
        initialVal.current = brightness; // Left side = Brightness
      } else {
        initialVal.current = videoRef.current ? videoRef.current.volume : volume; // Right side = Volume
      }
    }
  };

  const handleTouchMove = (e) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const container = containerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const x = touch.clientX - rect.left;
    const y = touch.clientY - rect.top;

    const diffX = x - touchStartX.current;
    const diffY = y - touchStartY.current;

    // If they moved by more than 10px, cancel single-tap controls toggle to avoid flickering
    if (Math.abs(diffX) > 10 || Math.abs(diffY) > 10) {
      if (tapTimeout.current) {
        clearTimeout(tapTimeout.current);
        tapTimeout.current = null;
      }
      // Ensure controls remain visible during swiping/dragging
      if (!showControls) {
        setShowControls(true);
      }
      resetControlsTimer();
    }

    // Start vertical drag if vertical delta exceeds 10px and exceeds horizontal delta
    if (!isDragging.current && Math.abs(diffY) > 10 && Math.abs(diffY) > Math.abs(diffX)) {
      isDragging.current = true;
      const isLeftHalf = touchStartX.current < rect.width / 2;
      gestureType.current = isLeftHalf ? 'brightness' : 'volume';
    }

    if (isDragging.current) {
      if (e.cancelable) e.preventDefault();

      // Clear any auto-hide timeout since the user is actively dragging
      if (hudTimeoutRef.current) {
        clearTimeout(hudTimeoutRef.current);
        hudTimeoutRef.current = null;
      }

      // Multiply by 2.0 to make gesture adjustments significantly faster on mobile screens
      const deltaPercent = (-diffY / rect.height) * 2.0;
      let newVal = initialVal.current + deltaPercent;
      const maxVal = 1.0;
      newVal = Math.max(0, Math.min(maxVal, newVal)); // Clamp volume to 1.0, brightness to 1.0

      if (gestureType.current === 'volume') {
        updateVolume(newVal);
        setHudState({ show: true, type: 'volume', value: newVal });
      } else if (gestureType.current === 'brightness') {
        setBrightness(newVal);
        setHudState({ show: true, type: 'brightness', value: newVal });
      }

      // Always keep controls visible when active swipe drag is happening
      if (!showControls) {
        setShowControls(true);
      }
    }
  };

  const handleTouchEnd = () => {
    isDragging.current = false;
    gestureType.current = null;
    if (hudTimeoutRef.current) {
      clearTimeout(hudTimeoutRef.current);
    }
    hudTimeoutRef.current = setTimeout(() => {
      setHudState(prev => ({ ...prev, show: false }));
      hudTimeoutRef.current = null;
    }, 1000);
    resetControlsTimer();
  };

  // Sync state with parent url prop
  useEffect(() => {
    setCurrentUrl(url);
    setDynamicQualities([]);
    setActiveQualityLabel('Auto');
    setPlaybackError(null);
  }, [url]);

  // Reset auto-selected ref when currentUrl changes
  useEffect(() => {
    hasAutoSelectedRef.current = false;
  }, [currentUrl]);

  // Show a dual-language toast tip on mobile device play if multiple qualities exist,
  // pointing out that lower qualities like 720p/480p use stereo AAC instead of Dolby AC-3.
  useEffect(() => {
    const isMobileDevice = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
    if (isMobileDevice && qualities && qualities.length > 1) {
      setAudioTipText({
        hi: 'अगर आवाज़ नहीं आ रही है, तो क्वालिटी बदलकर 720p या 480p चुनें।',
        en: 'If no sound, switch quality to 720p or 480p (Dolby audio is unsupported on some phones).'
      });
      setShowAudioTip(true);
      const timer = setTimeout(() => {
        setShowAudioTip(false);
      }, 10000);
      return () => clearTimeout(timer);
    }
  }, [currentUrl, qualities]);

  // Sync default subtitle selection when subtitles prop is available
  useEffect(() => {
    if (subtitles && subtitles.length > 0) {
      if (!hasAutoSelectedRef.current) {
        // Try to find English subtitle, otherwise default to first available
        const englishIndex = subtitles.findIndex(s => s.lan === 'en' || (s.name || '').toLowerCase().includes('english'));
        const defaultIdx = englishIndex !== -1 ? englishIndex : 0;
        setActiveSubtitle(String(defaultIdx));
        hasAutoSelectedRef.current = true;
      }
    } else {
      setActiveSubtitle('off');
    }
  }, [subtitles]);

  // Handle DevTools Detection to lock player
  useEffect(() => {
    const handleDevToolsToggle = (e) => {
      const open = !!e.detail?.open;
      if (open) {
        const video = videoRef.current;
        if (video) {
          resumeTimeRef.current = video.currentTime;
          wasPlayingRef.current = !video.paused;
          try {
            video.pause();
          } catch (err) {}
        }
      }
      setIsBlocked(open);
    };

    window.addEventListener('devtools-toggle', handleDevToolsToggle);
    return () => {
      window.removeEventListener('devtools-toggle', handleDevToolsToggle);
    };
  }, []);

  // Load HLS, DASH, or MP4 streams dynamically
  useEffect(() => {
    let isMounted = true;
    const video = videoRef.current;
    if (!video) return;

    if (isBlocked) {
      // Clean up existing players
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch (err) {}
        hlsRef.current = null;
      }
      if (dashRef.current) {
        try {
          if (typeof dashRef.current.reset === 'function') {
            dashRef.current.reset();
          }
        } catch (err) {}
        dashRef.current = null;
      }
      // Reset video source state to avoid dual-source clash
      video.removeAttribute('src');
      try {
        video.load();
      } catch (err) {
        console.warn('Error resetting video source:', err);
      }
      return;
    }

    // Save playback position and state when source changes
    const prevTime = video.currentTime > 0 ? video.currentTime : resumeTimeRef.current;
    const wasPlaying = !video.paused || wasPlayingRef.current;
    const shouldPlay = prevTime === 0 || wasPlaying;

    // Clean up existing players
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch (err) {}
      hlsRef.current = null;
    }
    if (dashRef.current) {
      try {
        if (typeof dashRef.current.reset === 'function') {
          dashRef.current.reset();
        }
      } catch (err) {}
      dashRef.current = null;
    }

    // Reset video source state to avoid dual-source clash
    video.removeAttribute('src');
    try {
      video.load();
    } catch (err) {
      console.warn('Error resetting video source:', err);
    }

    if (!currentUrl) return;

    setIsBuffering(true);

    // MIME & URL Format Matcher (robust check supporting proxy URLs and fallbacks)
    const urlLower = currentUrl.toLowerCase();
    const isDash = urlLower.includes('.mpd') || urlLower.includes('action=mpd') || 
                   (mimeType === 'application/dash+xml' && !urlLower.includes('action=hls') && !urlLower.includes('.m3u8') && !urlLower.includes('.mp4') && !urlLower.includes('action=transcode'));
    const isHls = urlLower.includes('.m3u8') || urlLower.includes('action=hls') || 
                  (mimeType === 'application/x-mpegURL' && !urlLower.includes('action=mpd') && !urlLower.includes('.mpd') && !urlLower.includes('.mp4') && !urlLower.includes('action=transcode'));

    const handleFallback = (errorDetails) => {
      if (fallbackUrl && currentUrl !== fallbackUrl) {
        console.warn(`[VideoJsPlayer] Fatal error encountered (${errorDetails}). Falling back to MP4 stream:`, fallbackUrl);
        setCurrentUrl(fallbackUrl);
      }
    };

    if (isDash) {
      import('dashjs').then(({ MediaPlayer }) => {
        if (!isMounted) return;
        const player = MediaPlayer().create();

        player.on(MediaPlayer.events.ERROR, (e) => {
          console.error('dash.js error event:', e);
          if (fallbackUrl && currentUrl !== fallbackUrl) {
            handleFallback('DASH playback error');
          } else {
            setIsBuffering(false);
            const isCodecError = e.error === 'capability' || (e.event && String(e.event.message || '').toLowerCase().includes('codec'));
            setPlaybackError(isCodecError ? 'codec' : 'generic');
          }
        });

        player.on(MediaPlayer.events.STREAM_INITIALIZED, () => {
          try {
            const videoTracks = player.getTracksFor('video');
            if (!videoTracks || videoTracks.length === 0) {
              console.warn('[VideoJsPlayer] No supported video tracks found in DASH stream (codec mismatch).');
              if (fallbackUrl && currentUrl !== fallbackUrl) {
                handleFallback('No supported video tracks');
              } else {
                setIsBuffering(false);
                setPlaybackError('codec');
              }
              return;
            }
            const bitrates = typeof player.getRepresentationsByType === 'function'
              ? player.getRepresentationsByType('video')
              : player.getBitrateInfoListFor('video');
            if (bitrates && bitrates.length > 0) {
              const mapped = bitrates.map((b, idx) => {
                const label = b.height ? `${b.height}p` : `${idx}`;
                return {
                  label,
                  levelIndex: idx,
                  url: currentUrl
                };
              });
              const sorted = [...mapped].sort((a, b) => {
                const hA = parseInt(a.label) || 0;
                const hB = parseInt(b.label) || 0;
                return hA - hB;
              });
              setDynamicQualities([
                { label: 'Auto', levelIndex: -1, url: currentUrl },
                ...sorted
              ]);
            }
          } catch (err) {
            console.warn('[VideoJsPlayer] failed to parse DASH bitrate info:', err);
          }

          // On mobile: switch to the stereo (2-channel) audio track to fix the
          // 5.1 surround → stereo downmix problem where the center channel (dialogue)
          // is mixed in at ~70% and becomes nearly inaudible on phone speakers vs BGM.
          //
          // audioChannelConfiguration in dash.js can be "6", "3/2", "3/2/0.0.0.0", etc.
          // We parse only the first number (front channels count) to determine channel count.
          const parseDashChannels = (track) => {
            try {
              const cfg = track.bitrateList?.[0]?.audioChannelConfiguration || '';
              // Handle formats: "6", "3/2", "3/2/0.0.0.0"
              const firstNum = parseInt(String(cfg).split('/')[0], 10);
              if (!isNaN(firstNum) && firstNum > 0) return firstNum;
              // Also check supplemental properties
              const suppl = track.supplementalProperties || [];
              for (const p of suppl) {
                const val = parseInt(p.value, 10);
                if (!isNaN(val) && val > 0) return val;
              }
            } catch (_) {}
            return 99; // unknown, treat as surround
          };
          const switchDashToStereo = () => {
            if (!isMobileDevice) return;
            try {
              const audioTracks = player.getTracksFor('audio');
              if (audioTracks && audioTracks.length > 1) {
                // Sort tracks by channel count ascending — stereo (2-ch) first
                const sorted = [...audioTracks].sort((a, b) => {
                  return parseDashChannels(a) - parseDashChannels(b);
                });
                const stereoTrack = sorted[0];
                // Only switch if it looks like stereo (≤2 channels) or is significantly fewer channels
                const stereoChCount = parseDashChannels(stereoTrack);
                const currentTrack = player.getCurrentTrackFor('audio');
                const currentChCount = currentTrack ? parseDashChannels(currentTrack) : 99;
                if (stereoTrack && stereoChCount < currentChCount) {
                  player.setCurrentTrack(stereoTrack);
                  console.log('[VideoJsPlayer] Mobile: switched DASH to stereo audio track (ch:', stereoChCount, '):', stereoTrack);
                }
              }
            } catch (err) {
              console.warn('[VideoJsPlayer] Could not switch DASH to stereo audio track:', err);
            }
          };
          switchDashToStereo();
          // Retry after 800ms — tracks may not report channel info until segment is loaded
          setTimeout(switchDashToStereo, 800);
        });

        player.initialize(video, currentUrl, shouldPlay);
        dashRef.current = player;
      }).catch(err => {
        console.error('Error loading dashjs:', err);
        video.src = currentUrl;
      });
    } else if (isHls) {
      import('hls.js').then(({ default: Hls }) => {
        if (!isMounted) return;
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
            if (shouldPlay) video.play().catch(() => {});

            try {
              if (hls.levels && hls.levels.length > 0) {
                const mapped = hls.levels.map((level, idx) => {
                  const label = level.height ? `${level.height}p` : `${idx}`;
                  return {
                    label,
                    levelIndex: idx,
                    url: currentUrl,
                  };
                });
                const sorted = [...mapped].sort((a, b) => {
                  const hA = parseInt(a.label) || 0;
                  const hB = parseInt(b.label) || 0;
                  return hA - hB;
                });
                setDynamicQualities([
                  { label: 'Auto', levelIndex: -1, url: currentUrl },
                  ...sorted
                ]);
              }
            } catch (err) {
              console.warn('[VideoJsPlayer] failed to parse HLS levels info:', err);
            }

            // On mobile: switch to stereo (2-channel) audio track to fix the
            // 5.1 surround → stereo downmix problem where dialogue (center channel)
            // is nearly inaudible on phone speakers compared to BGM (L+R channels).
            //
            // hls.js audioTrack.channels can be "2", "6", or undefined.
            // We also check track name for surround keywords as a fallback.
            const switchHlsToStereo = () => {
              if (!isMobileDevice) return;
              try {
                const audioTracks = hls.audioTracks;
                if (!audioTracks || audioTracks.length <= 1) return;

                // Score each track: lower score = more preferred (stereo)
                const scoreTrack = (t) => {
                  const ch = parseInt(t.channels, 10);
                  if (!isNaN(ch)) return ch; // 2 = best, 6 = surround
                  const name = (t.name || '').toLowerCase();
                  // Explicit stereo markers
                  if (/stereo|2ch|2\.0/.test(name)) return 2;
                  // Explicit surround markers
                  if (/5\.1|6ch|surround|dolby|atmos|dts/.test(name)) return 6;
                  return 4; // unknown — neutral score
                };

                let bestIdx = hls.audioTrack;
                let bestScore = scoreTrack(audioTracks[hls.audioTrack] || {});

                audioTracks.forEach((t, i) => {
                  const score = scoreTrack(t);
                  if (score < bestScore) {
                    bestScore = score;
                    bestIdx = i;
                  }
                });

                if (bestIdx !== hls.audioTrack) {
                  hls.audioTrack = bestIdx;
                  console.log('[VideoJsPlayer] Mobile: switched HLS to stereo audio track index:', bestIdx, '(score:', bestScore, ')');
                }
              } catch (err) {
                console.warn('[VideoJsPlayer] Could not switch HLS stereo audio track:', err);
              }
            };
            switchHlsToStereo();
            // Retry after 500ms — audio tracks may not be fully initialized at MANIFEST_PARSED
            setTimeout(switchHlsToStereo, 500);
          });

          // Fatal HLS Error handling and recovery/fallback
          hls.on(Hls.Events.ERROR, (event, data) => {
            if (data.fatal) {
              switch (data.type) {
                case Hls.ErrorTypes.NETWORK_ERROR:
                  console.warn('Fatal HLS network error. Trying to recover...');
                  hls.startLoad();
                  break;
                case Hls.ErrorTypes.MEDIA_ERROR:
                  console.warn('Fatal HLS media error. Trying to recover...');
                  hls.recoverMediaError();
                  break;
                default:
                  console.error('Unrecoverable fatal HLS error:', data);
                  hls.destroy();
                  hlsRef.current = null;
                  if (fallbackUrl && currentUrl !== fallbackUrl) {
                    handleFallback(`Fatal HLS error: ${data.details || 'unknown'}`);
                  } else {
                    setIsBuffering(false);
                    const isCodecError = data.details && String(data.details).toLowerCase().includes('codec');
                    setPlaybackError(isCodecError ? 'codec' : 'generic');
                  }
                  break;
              }
            }
          });
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = currentUrl;
          if (prevTime > 0) video.currentTime = prevTime;
          if (shouldPlay) video.play().catch(() => {});
        }
      }).catch(err => {
        console.error('Error loading hls.js:', err);
        video.src = currentUrl;
      });
    } else {
      video.src = currentUrl;
      video.load();
      if (prevTime > 0) video.currentTime = prevTime;
      if (shouldPlay) video.play().catch(() => {});
    }

    if (onReady) {
      onReady(video);
    }

    return () => {
      isMounted = false;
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
  }, [currentUrl, mimeType, fallbackUrl, isBlocked]);

  // Fetch and manage local blob URLs for subtitles to solve CORS issues
  useEffect(() => {
    let active = true;
    const blobUrls = [];

    // Reset loaded tracks while fetching
    setLoadedTracks([]);

    const fetchTracks = async () => {
      const list = [];
      for (let index = 0; index < subtitles.length; index++) {
        const sub = subtitles[index];
        try {
          const res = await fetch(sub.url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const vttText = await res.text();
          
          if (!active) return;
          
          const blob = new Blob([vttText], { type: 'text/vtt' });
          const blobUrl = URL.createObjectURL(blob);
          blobUrls.push(blobUrl);
          
          list.push({
            id: String(index),
            label: sub.name || sub.lan || 'Unknown',
            srclang: sub.lan || 'en',
            src: blobUrl
          });
        } catch (err) {
          console.error(`[VideoJsPlayer] Failed to fetch subtitle:`, err);
        }
      }
      if (active) {
        setLoadedTracks(list);
      }
    };

    fetchTracks();

    return () => {
      active = false;
      // Revoke all blob URLs to free memory
      blobUrls.forEach(url => URL.revokeObjectURL(url));
    };
  }, [subtitles, currentUrl]);

  // Sync subtitle tracks — use mode='hidden' so browser never renders natively.
  // Read cues via cuechange and render in our own React overlay.
  // Also listen to addtrack so DASH/HLS stream-embedded tracks are suppressed immediately.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    // Clean up previous cuechange listener before re-syncing
    if (cueChangeTrackRef.current && cueChangeHandlerRef.current) {
      try { cueChangeTrackRef.current.removeEventListener('cuechange', cueChangeHandlerRef.current); } catch (_) {}
      cueChangeTrackRef.current = null;
      cueChangeHandlerRef.current = null;
    }
    setCurrentCue('');

    const syncAllTracks = () => {
      if (isSyncingRef.current) return;
      isSyncingRef.current = true;
      try {
        const tracks = video.textTracks;
        if (!tracks) return;
        for (let i = 0; i < tracks.length; i++) {
          const track = tracks[i];
          if (!track) continue;

          if (activeSubtitle === 'off') {
            if (track.mode !== 'disabled') {
              track.mode = 'disabled';
            }
          } else if (track.id === activeSubtitle) {
            // 'hidden' = cues active + cuechange fires, but browser NEVER renders natively.
            // This is the key fix: no native rendering = no double subtitle layer.
            if (track.mode !== 'hidden') {
              track.mode = 'hidden';
            }

            // Attach cuechange only once per active track
            if (!cueChangeHandlerRef.current) {
              const handleCueChange = () => {
                const activeCues = track.activeCues;
                if (activeCues && activeCues.length > 0) {
                  const cuesText = [];
                  for (let j = 0; j < activeCues.length; j++) {
                    if (activeCues[j] && typeof activeCues[j].text === 'string') {
                      cuesText.push(activeCues[j].text);
                    }
                  }
                  setCurrentCue(cuesText.join('\n').replace(/<[^>]*>/g, ''));
                } else {
                  setCurrentCue('');
                }
              };
              track.addEventListener('cuechange', handleCueChange);
              cueChangeTrackRef.current = track;
              cueChangeHandlerRef.current = handleCueChange;
            }
          } else {
            // Disable ALL other tracks — including any stream-embedded ones from DASH/HLS
            if (track.mode !== 'disabled') {
              track.mode = 'disabled';
            }
          }
        }
      } finally {
        isSyncingRef.current = false;
      }
    };

    syncAllTracks();

    // Catch tracks added AFTER this effect runs (e.g., by dash.js / hls.js stream player)
    // and immediately suppress them so they can't produce a second subtitle layer.
    const trackList = video.textTracks;
    if (trackList) {
      trackList.addEventListener('addtrack', syncAllTracks);
    }

    return () => {
      if (trackList) {
        try { trackList.removeEventListener('addtrack', syncAllTracks); } catch (_) {}
      }
      if (cueChangeTrackRef.current && cueChangeHandlerRef.current) {
        try { cueChangeTrackRef.current.removeEventListener('cuechange', cueChangeHandlerRef.current); } catch (_) {}
      }
    };
  }, [activeSubtitle, subtitles, currentUrl, loadedTracks]);

  // Sync controls timer when state changes
  useEffect(() => {
    if (isPlaying) {
      resetControlsTimer();
    } else {
      setShowControls(true);
      if (controlsTimeoutRef.current) {
        clearTimeout(controlsTimeoutRef.current);
      }
    }
    return () => {
      if (controlsTimeoutRef.current) {
        clearTimeout(controlsTimeoutRef.current);
      }
    };
  }, [isPlaying, showSettings, showSubtitleMenu, showAudioMenu]);

  // Sync fullscreen change events (like Esc key) and lock orientation on mobile
  useEffect(() => {
    const handleFullscreenChange = () => {
      const isFs = !!document.fullscreenElement;
      setIsFullscreen(isFs);
      if (isFs) {
        if (screen.orientation && typeof screen.orientation.lock === 'function') {
          screen.orientation.lock('landscape').catch((err) => {
            console.warn('Orientation lock failed:', err);
          });
        }
      } else {
        if (screen.orientation && typeof screen.orientation.unlock === 'function') {
          try {
            screen.orientation.unlock();
          } catch (err) {}
        }
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, []);

  // Video Event Handlers
  // On first play, try to activate the Web Audio centre-channel boost on mobile.
  // Must be triggered from a user-gesture event (play) to satisfy iOS AudioContext policy.
  const handlePlayState = () => {
    setIsPlaying(true);
    initMobileAudioFix();
  };
  const handlePauseState = () => setIsPlaying(false);
  const handleWaiting = () => setIsBuffering(true);
  const handlePlaying = () => setIsBuffering(false);

  // Sync volume/mute state when hardware volume keys (or browser) change it externally.
  // On Android, pressing hardware volume buttons can change video.volume AND set video.muted=true.
  // If the user didn't intentionally mute (via the mute button), we force-unmute so audio returns.
  const handleVolumeChangeEvent = () => {
    const video = videoRef.current;
    if (!video) return;

    // If browser forced muted=true (e.g. hardware vol hit 0) but user didn't intentionally mute,
    // AND the volume value itself is now positive again (user pressed vol up) → un-mute.
    if (video.muted && video.volume > 0 && !userMutedRef.current) {
      video.muted = false;
      setVolume(video.volume);
      setIsMuted(false);
      return;
    }

    // Normal sync: reflect real video element state into React
    setVolume(video.muted ? 0 : video.volume);
    setIsMuted(video.muted || video.volume === 0);
  };

  const handleTimeUpdate = () => {
    const now = performance.now();
    // Throttle: only update state at most ~4 times per second (250ms)
    // The video itself plays smoothly — this only drives the progress bar UI
    if (now - lastTimeUpdateRef.current < 250) return;
    lastTimeUpdateRef.current = now;
    if (videoRef.current) {
      const video = videoRef.current;
      setCurrentTime(video.currentTime);
      // Update buffered % here while we're already reading the video element
      if (video.duration > 0 && video.buffered.length > 0) {
        const lastEnd = video.buffered.end(video.buffered.length - 1);
        bufferedPercentRef.current = Math.min(100, (lastEnd / video.duration) * 100);
      }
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
    if (isBlocked) return;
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
    const targetDuration = video.duration || duration || 0;
    video.currentTime = Math.max(0, Math.min(video.currentTime + seconds, targetDuration));
  };

  const handleScrub = (e) => {
    const video = videoRef.current;
    if (!video) return;
    const newTime = parseFloat(e.target.value);
    video.currentTime = newTime;
    setCurrentTime(newTime);
  };

  const handleVolumeChange = (e) => {
    const newVol = parseFloat(e.target.value);
    updateVolume(newVol);
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const nextMute = !isMuted;
    // Track intentional mute so handleVolumeChangeEvent doesn't auto-unmute
    userMutedRef.current = nextMute;
    setIsMuted(nextMute);
    video.muted = nextMute;
    // If unmuting but volume is 0 (e.g. hardware volume keys drove it to 0),
    // restore to full volume so audio actually returns.
    if (!nextMute && video.volume === 0) {
      video.volume = 1.0;
      setVolume(1.0);
    }
    // When Web Audio is active, mute/unmute via the master gain node.
    if (gainNodeRef.current && isAudioConnected.current) {
      gainNodeRef.current.gain.value = nextMute ? 0 : (video.volume || 1.0);
    }
  };

  const handleSpeedChange = (rate) => {
    const video = videoRef.current;
    if (!video) return;
    setPlaybackRate(rate);
    video.playbackRate = rate;
    setShowSettings(false);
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

  const handleQualitySelect = (quality) => {
    if (quality.levelIndex !== undefined) {
      if (hlsRef.current) {
        try {
          hlsRef.current.currentLevel = quality.levelIndex;
        } catch (err) {
          console.warn('Failed to switch HLS level:', err);
        }
      } else if (dashRef.current) {
        try {
          dashRef.current.updateSettings({
            streaming: {
              abr: {
                autoSwitchBitrate: {
                  video: quality.levelIndex === -1
                }
              }
            }
          });
          if (quality.levelIndex !== -1) {
            if (typeof dashRef.current.setRepresentationForTypeByIndex === 'function') {
              dashRef.current.setRepresentationForTypeByIndex('video', quality.levelIndex);
            } else {
              dashRef.current.setQualityFor('video', quality.levelIndex);
            }
          }
        } catch (err) {
          console.warn('Failed to switch DASH bitrate:', err);
        }
      }
      setActiveQualityLabel(quality.label);
    } else {
      handleQualityChange(quality.url);
      setActiveQualityLabel(quality.label);
    }
    setShowSettings(false);
  };

  const toggleFullscreen = () => {
    const container = containerRef.current;
    if (!container) return;

    if (!document.fullscreenElement) {
      container.requestFullscreen().then(() => {
        setIsFullscreen(true);
        container.focus();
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
    if (isBlocked) return;

    // Disable double-click fullscreen toggle and single-click play/pause on touch devices 
    // to prevent conflict with touch double-tap seek and single-tap controls toggle.
    const isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
    if (isTouch) return;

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

  // Global Keyboard Controls (F, Space, Arrows)
  useEffect(() => {
    const handleGlobalKeyDown = (e) => {
      if (isBlocked) return;
      if (!currentUrl) return;

      const video = videoRef.current;
      if (!video) return;

      // Ignore if user is typing in a text field or form input
      const activeEl = document.activeElement;
      if (activeEl) {
        const tagName = activeEl.tagName.toUpperCase();
        const isTextInput = 
          (tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'submit'].includes(activeEl.type.toLowerCase())) ||
          tagName === 'TEXTAREA' ||
          tagName === 'SELECT' ||
          activeEl.isContentEditable;

        if (isTextInput) {
          return;
        }
      }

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
        case 'f':
          e.preventDefault();
          toggleFullscreen();
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, [currentUrl, isBlocked, duration]);

  const handleMouseMove = () => {
    if (!showControls) {
      setShowControls(true);
    }
    resetControlsTimer();
  };

  const handleMouseLeave = () => {
    if (isPlaying && !showSettings && !showSubtitleMenu && !showAudioMenu) {
      setShowControls(false);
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
  const bufferedPercent = bufferedPercentRef.current;

  return (
    <div
      ref={containerRef}
      tabIndex="0"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className="relative w-full h-full bg-black select-none overflow-hidden outline-none font-sans group text-white rounded-xl touch-none"
      style={{ ...style }}
    >
      {/* ── HTML5 Native Video Tag ── */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        onClick={handleVideoClick}
        onTimeUpdate={handleTimeUpdate}
        onDurationChange={handleLoadedMetadata}
        onLoadedMetadata={handleLoadedMetadata}
        onPlay={handlePlayState}
        onPause={handlePauseState}
        onVolumeChange={handleVolumeChangeEvent}
        onWaiting={handleWaiting}
        onPlaying={handlePlaying}
        onContextMenu={(e) => e.preventDefault()}
        controlsList="nodownload"
        disablePictureInPicture
        crossOrigin={
          currentUrl && (currentUrl.toLowerCase().includes('.mp4') || currentUrl.toLowerCase().includes('action=video'))
            ? undefined
            : (mimeType === 'video/mp4' ? undefined : 'anonymous')
        }
        className={`w-full h-full cursor-pointer transition-all duration-300 ${
          scalingMode === 'contain' ? 'object-contain' : 'object-cover'
        }`}
        style={{
          filter: brightness > 1.0 ? `brightness(${brightness})` : 'none',
        }}
        onError={(e) => {
          const videoErr = videoRef.current ? videoRef.current.error : null;
          console.error('HTML5 <video> element error:', videoErr, e);
          if (fallbackUrl && currentUrl !== fallbackUrl) {
            console.warn('[VideoJsPlayer] HTML5 video error. Falling back to MP4 stream:', fallbackUrl);
            setCurrentUrl(fallbackUrl);
          } else {
            setIsBuffering(false);
            const isCodecError = videoErr && (videoErr.code === 4 || videoErr.code === 3); // 4 = MEDIA_ERR_SRC_NOT_SUPPORTED, 3 = MEDIA_ERR_DECODE
            setPlaybackError(isCodecError ? 'codec' : 'generic');
          }
        }}
      >
        {loadedTracks.map((track) => (
          <track
            key={track.src}
            id={track.id}
            kind="subtitles"
            label={track.label}
            srcLang={track.srclang}
            src={track.src}
          />
        ))}
      </video>

      {/* ── Buffering Spinner ── */}
      {(isBuffering || isLoading) && !playbackError && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/35 pointer-events-none z-10">
          <div className="w-12 h-12 rounded-full border-4 border-red-600/30 border-t-red-600 animate-spin" />
        </div>
      )}

      {/* ── Playback Error Overlay ── */}
      {playbackError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/95 text-center px-6 z-20 pointer-events-auto">
          <div className="w-16 h-16 rounded-full bg-red-600/10 flex items-center justify-center mb-4 border border-red-500/20">
            <span className="text-red-500 text-3xl font-bold">⚠️</span>
          </div>
          <h3 className="text-white text-lg font-bold mb-2">Playback Error</h3>
          <p className="text-gray-400 text-xs sm:text-sm max-w-md mb-6 leading-relaxed">
            {playbackError === 'codec'
              ? 'Your browser does not support H.265 (HEVC) decoding. Please use a browser that supports HEVC (like Chrome or Safari with hardware acceleration enabled), or try switching to a different language/version.'
              : 'An error occurred while trying to play this video. Please check your internet connection or try switching to a different audio track/version.'}
          </p>
          <div className="flex gap-4">
            <button
              onClick={() => {
                setPlaybackError(null);
                setIsBuffering(true);
                // Force video reload
                const video = videoRef.current;
                if (video) {
                  const currentPos = video.currentTime;
                  setCurrentUrl('');
                  setTimeout(() => {
                    setCurrentUrl(url);
                    resumeTimeRef.current = currentPos;
                  }, 100);
                }
              }}
              className="px-5 py-2.5 bg-red-600 hover:bg-red-700 active:bg-red-800 text-white font-bold rounded-xl transition-all text-xs cursor-pointer shadow-lg shadow-red-900/20"
            >
              Try Again
            </button>
            {languages.length > 1 && (
              <button
                onClick={() => {
                  setActiveMenu('audio');
                  setShowSettings(true);
                }}
                className="px-5 py-2.5 bg-white/10 hover:bg-white/20 text-white font-bold rounded-xl transition-all text-xs cursor-pointer"
              >
                Switch Audio/Dub
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── Custom Subtitle Overlay ──
           Renders cue text ourselves instead of relying on native browser subtitle rendering.
           This is the ONLY subtitle display mechanism — native tracks stay in 'hidden' mode. */}
      {currentCue !== '' && activeSubtitle !== 'off' && (
        <div
          className="absolute left-0 right-0 flex justify-center pointer-events-none px-6"
          style={{ bottom: 'clamp(45px, 9.5%, 110px)', zIndex: 19 }}
        >
          <div
            className="text-white text-[16px] sm:text-[18px] md:text-[21px] font-bold text-center leading-snug max-w-[88%]"
            style={{
              textShadow: '0 0 4px #000, 0 0 4px #000, -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000',
            }}
          >
            {currentCue.split('\n').map((line, idx) => (
              <React.Fragment key={idx}>
                {idx > 0 && <br />}
                {line}
              </React.Fragment>
            ))}
          </div>
        </div>
      )}

      {/* ── Mobile Audio Codec Warning/Tip Toast ── */}
      {showAudioTip && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 bg-black/90 border border-yellow-500/20 px-4 py-3 rounded-2xl flex items-start gap-3 z-30 max-w-[88%] sm:max-w-md shadow-2xl shadow-black/80 animate-fade-in pointer-events-auto backdrop-blur-md">
          <span className="text-yellow-400 text-lg leading-none mt-0.5 select-none">💡</span>
          <div className="flex-1 flex flex-col gap-0.5 select-none">
            <p className="text-white text-xs font-semibold leading-relaxed">
              {audioTipText.hi}
            </p>
            <p className="text-gray-400 text-[10px] sm:text-[11px] leading-relaxed">
              {audioTipText.en}
            </p>
          </div>
          <button 
            onClick={() => setShowAudioTip(false)}
            className="text-gray-400 hover:text-white text-xs cursor-pointer p-1 self-start transition-colors"
          >
            ✕
          </button>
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
        {/* Top bar (Title) */}
        <div className={`w-full bg-gradient-to-b from-black/85 via-black/40 to-transparent p-4 flex items-center justify-between transition-all duration-300 ${showControls ? 'pointer-events-auto' : 'pointer-events-none'}`}>
          {title && (
            <h2 className="text-sm md:text-base font-bold tracking-tight text-white drop-shadow-md pr-4 truncate">
              {title}
            </h2>
          )}
        </div>

        {/* Bottom bar (Controls & Progress Scrubber) */}
        <div className={`w-full bg-gradient-to-t from-black/95 via-black/50 to-transparent p-4 pt-10 flex flex-col transition-all duration-300 ${showControls ? 'pointer-events-auto' : 'pointer-events-none'}`}>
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
            <div className="flex items-center gap-1.5 sm:gap-3">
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
                className="hidden xs:block text-white hover:text-red-500 transition-colors p-1"
                title="Skip back 10s"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><polyline points="3 3 3 8 8 8"/><text x="12" y="15" fontSize="8" fontWeight="bold" textAnchor="middle" fill="currentColor" stroke="none">10</text></svg>
              </button>

              {/* Skip Forward 10s */}
              <button
                onClick={() => skip(10)}
                className="hidden xs:block text-white hover:text-red-500 transition-colors p-1"
                title="Skip forward 10s"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5"><path d="M21 12a9 9 0 1 1-9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><polyline points="21 3 21 8 16 8"/><text x="12" y="15" fontSize="8" fontWeight="bold" textAnchor="middle" fill="currentColor" stroke="none">10</text></svg>
              </button>

              {/* Volume Controller */}
              <div className="hidden sm:flex items-center gap-1.5 group/volume">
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
                    max="1.0"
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
            <div className="flex items-center gap-1.5 sm:gap-3">

              {/* Subtitles Option */}
              {subtitles && subtitles.length > 0 && (
                <div className="relative">
                  <button
                    onClick={() => {
                      setShowSubtitleMenu(!showSubtitleMenu);
                      setShowSettings(false);
                      setShowAudioMenu(false);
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
                        {subtitles.map((sub, index) => {
                          const trackId = String(index);
                          const isSelected = activeSubtitle === trackId;
                          return (
                            <button
                              key={trackId}
                              onClick={() => { setActiveSubtitle(trackId); setShowSubtitleMenu(false); }}
                              className={`w-full text-left px-2 py-1 rounded-lg text-xs font-semibold truncate transition-all ${
                                isSelected
                                  ? 'bg-red-600 text-white shadow-md'
                                  : 'text-gray-300 hover:bg-white/5 hover:text-white'
                              }`}
                            >
                              {sub.name || sub.lan || 'Unknown'}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ── Audio Languages Track Option (Direct Selector) ── */}
              {languages && languages.length > 0 && (
                <div className="relative">
                  <button
                    onClick={() => {
                      setShowAudioMenu(!showAudioMenu);
                      setShowSettings(false);
                      setShowSubtitleMenu(false);
                    }}
                    className={`hover:text-red-500 transition-colors p-1 ${activeLang !== 'en' ? 'text-red-500' : 'text-white'}`}
                    title="Audio Track / Language"
                  >
                    {/* Headphone SVG Icon */}
                    <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
                      <path d="M12 2C6.48 2 2 6.48 2 12v5c0 1.66 1.34 3 3 3h3v-8H5v-2c0-3.87 3.13-7 7-7s7 3.13 7 7v2h-3v8h3c1.66 0 3-1.34 3-3v-5c0-5.52-4.48-10-10-10z"/>
                    </svg>
                  </button>

                  {showAudioMenu && (
                    <div className="absolute right-0 bottom-full mb-2 w-36 rounded-xl bg-black/90 border border-white/10 backdrop-blur-xl p-2 shadow-2xl z-30">
                      <p className="text-[9px] font-black text-gray-500 uppercase tracking-wider mb-1 px-2">Audio Language</p>
                      <div className="flex flex-col gap-0.5">
                        {languages.map((lang) => {
                          const isActive = activeLang === lang.code;
                          return (
                            <button
                              key={lang.code}
                              onClick={() => {
                                onLangChange(lang.code);
                                setShowAudioMenu(false);
                              }}
                              className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                                isActive
                                  ? 'bg-red-600 text-white shadow-md'
                                  : 'text-gray-300 hover:bg-white/5 hover:text-white'
                              }`}
                            >
                              {lang.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ── Settings Gear Button ── */}
              <div className="relative">
                <button
                  onClick={() => {
                    setShowSettings(!showSettings);
                    setActiveMenu('main');
                    setShowSubtitleMenu(false);
                    setShowAudioMenu(false);
                  }}
                  className="text-white hover:text-red-500 transition-colors p-1"
                  title="Settings"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className={`w-5 h-5 transition-transform duration-500 ${showSettings ? 'rotate-45 text-red-500' : ''}`}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
                </button>

                {showSettings && (
                  <div className="absolute right-0 bottom-full mb-2 w-48 rounded-2xl bg-black/95 border border-white/10 backdrop-blur-xl p-3 shadow-2xl z-30">
                    {/* Main Menu */}
                    {activeMenu === 'main' && (
                      <div className="flex flex-col gap-1">
                        <p className="text-[10px] font-black text-gray-500 uppercase tracking-wider mb-1 px-1.5">Settings</p>
                        
                        {/* Quality Option */}
                        {displayedQualities && displayedQualities.length > 0 && (
                          <button
                            onClick={() => setActiveMenu('quality')}
                            className="flex items-center justify-between w-full px-2.5 py-2 rounded-xl text-xs font-semibold text-gray-300 hover:bg-white/5 hover:text-white transition-all"
                          >
                            <span>Quality</span>
                            <span className="flex items-center gap-1 text-[11px] text-gray-400 font-bold">
                              {activeQualityLabel}
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="w-3 h-3"><path d="M9 5l7 7-7 7"/></svg>
                            </span>
                          </button>
                        )}

                        {/* Audio Language Option */}
                        {languages && languages.length > 1 && (
                          <button
                            onClick={() => setActiveMenu('audio')}
                            className="flex items-center justify-between w-full px-2.5 py-2 rounded-xl text-xs font-semibold text-gray-300 hover:bg-white/5 hover:text-white transition-all"
                          >
                            <span>Audio</span>
                            <span className="flex items-center gap-1 text-[11px] text-gray-400 font-bold truncate max-w-[80px]">
                              {languages.find(l => l.code === activeLang)?.label || activeLang}
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="w-3 h-3"><path d="M9 5l7 7-7 7"/></svg>
                            </span>
                          </button>
                        )}

                        {/* Speed Option */}
                        <button
                          onClick={() => setActiveMenu('speed')}
                          className="flex items-center justify-between w-full px-2.5 py-2 rounded-xl text-xs font-semibold text-gray-300 hover:bg-white/5 hover:text-white transition-all"
                        >
                          <span>Speed</span>
                          <span className="flex items-center gap-1 text-[11px] text-gray-400 font-bold">
                            {playbackRate === 1 ? 'Normal' : `${playbackRate}x`}
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="w-3 h-3"><path d="M9 5l7 7-7 7"/></svg>
                          </span>
                        </button>

                        {/* Adjust Option */}
                        <button
                          onClick={() => setActiveMenu('scaling')}
                          className="flex items-center justify-between w-full px-2.5 py-2 rounded-xl text-xs font-semibold text-gray-300 hover:bg-white/5 hover:text-white transition-all"
                        >
                          <span>Adjust</span>
                          <span className="flex items-center gap-1 text-[11px] text-gray-400 font-bold">
                            {scalingMode === 'contain' ? 'Fit' : 'Fill'}
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="w-3 h-3"><path d="M9 5l7 7-7 7"/></svg>
                          </span>
                        </button>

                        {/* Voice Boost Option */}
                        <button
                          onClick={toggleVoiceBoost}
                          className="flex items-center justify-between w-full px-2.5 py-2 rounded-xl text-xs font-semibold text-gray-300 hover:bg-white/5 hover:text-white transition-all"
                        >
                          <span>Voice Boost</span>
                          <span className="flex items-center gap-1 text-[11px] text-gray-400 font-bold">
                            {voiceBoostActive ? 'On' : 'Off'}
                          </span>
                        </button>
                      </div>
                    )}

                    {/* Submenu: Quality */}
                    {activeMenu === 'quality' && (
                      <div className="flex flex-col gap-0.5">
                        <button
                          onClick={() => setActiveMenu('main')}
                          className="flex items-center gap-1.5 text-xs font-bold text-gray-400 hover:text-white mb-2 px-1 py-1 w-full text-left"
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="w-3 h-3"><path d="M15 19l-7-7 7-7"/></svg>
                          <span>Back</span>
                        </button>
                        <p className="text-[9px] font-black text-gray-500 uppercase tracking-wider mb-1 px-1.5">Select Quality</p>
                        {displayedQualities.map((q, idx) => {
                          const isActive = activeQualityLabel.toLowerCase() === q.label.toLowerCase();
                          return (
                            <button
                              key={q.levelIndex !== undefined ? `qd-${idx}-${q.label}` : `qs-${idx}-${q.label}`}
                              onClick={() => handleQualitySelect(q)}
                              className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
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
                    )}

                    {/* Submenu: Audio Language */}
                    {activeMenu === 'audio' && (
                      <div className="flex flex-col gap-0.5 animate-fadeIn">
                        <button
                          onClick={() => setActiveMenu('main')}
                          className="flex items-center gap-1.5 text-xs font-bold text-gray-400 hover:text-white mb-2 px-1 py-1 w-full text-left"
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="w-3 h-3"><path d="M15 19l-7-7 7-7"/></svg>
                          <span>Back</span>
                        </button>
                        <p className="text-[9px] font-black text-gray-500 uppercase tracking-wider mb-1 px-1.5">Select Language</p>
                        {languages.map((lang) => {
                          const isActive = activeLang === lang.code;
                          return (
                            <button
                              key={lang.code}
                              onClick={() => {
                                onLangChange(lang.code);
                                setShowSettings(false);
                              }}
                              className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                                isActive
                                  ? 'bg-red-600 text-white shadow-md'
                                  : 'text-gray-300 hover:bg-white/5 hover:text-white'
                              }`}
                            >
                              {lang.label}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Submenu: Playback Speed */}
                    {activeMenu === 'speed' && (
                      <div className="flex flex-col gap-0.5 animate-fadeIn">
                        <button
                          onClick={() => setActiveMenu('main')}
                          className="flex items-center gap-1.5 text-xs font-bold text-gray-400 hover:text-white mb-2 px-1 py-1 w-full text-left"
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="w-3 h-3"><path d="M15 19l-7-7 7-7"/></svg>
                          <span>Back</span>
                        </button>
                        <p className="text-[9px] font-black text-gray-500 uppercase tracking-wider mb-1 px-1.5">Playback Speed</p>
                        {[0.5, 1, 1.25, 1.5, 2].map((rate) => {
                          const isSelected = playbackRate === rate;
                          return (
                            <button
                              key={rate}
                              onClick={() => handleSpeedChange(rate)}
                              className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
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
                    )}

                    {/* Submenu: Adjust */}
                    {activeMenu === 'scaling' && (
                      <div className="flex flex-col gap-0.5 animate-fadeIn">
                        <button
                          onClick={() => setActiveMenu('main')}
                          className="flex items-center gap-1.5 text-xs font-bold text-gray-400 hover:text-white mb-2 px-1 py-1 w-full text-left"
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="w-3 h-3"><path d="M15 19l-7-7 7-7"/></svg>
                          <span>Back</span>
                        </button>
                        <p className="text-[9px] font-black text-gray-500 uppercase tracking-wider mb-1 px-1.5">Adjust</p>
                        <button
                          onClick={() => { setScalingMode('contain'); setShowSettings(false); }}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                            scalingMode === 'contain'
                              ? 'bg-red-600 text-white shadow-md'
                              : 'text-gray-300 hover:bg-white/5 hover:text-white'
                          }`}
                        >
                          Fit
                        </button>
                        <button
                          onClick={() => { setScalingMode('cover'); setShowSettings(false); }}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                            scalingMode === 'cover'
                              ? 'bg-red-600 text-white shadow-md'
                              : 'text-gray-300 hover:bg-white/5 hover:text-white'
                          }`}
                        >
                          Fill
                        </button>
                      </div>
                    )}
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

      {/* ── Brightness Simulation Overlay ── */}
      <div 
        className="absolute inset-0 bg-black pointer-events-none z-15 transition-opacity duration-75"
        style={{ opacity: Math.max(0, 0.85 * (1 - brightness)) }}
      />

      {/* Premium Horizontal Top-Center HUD Overlay for Gestures */}
      {hudState.show && (
        <div className="absolute top-8 left-1/2 -translate-x-1/2 pointer-events-none z-40">
          <div className="flex items-center gap-3 px-4 py-2.5 bg-black/60 border border-white/10 backdrop-blur-md rounded-full shadow-xl animate-fadeIn">
            {hudState.type === 'volume' ? (
              hudState.value === 0 ? (
                <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 text-white">
                  <path d="M4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/>
                </svg>
              ) : hudState.value < 0.4 ? (
                <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 text-white">
                  <path d="M18.5 12c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM5 9v6h4l5 5V4L9 9H5z"/>
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 text-white">
                  <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>
                </svg>
              )
            ) : (
              <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 text-white">
                <path d="M12 7c-2.76 0-5 2.24-5 5s2.24 5 5 5 5-2.24 5-5-2.24-5-5-5zM2 13h2c.55 0 1-.45 1-1s-.45-1-1-1H2c-.55 0-1 .45-1 1s.45 1 1 1zm18 0h2c.55 0 1-.45 1-1s-.45-1-1-1h-2c-.55 0-1 .45-1 1s.45 1 1 1zM11 2v2c0 .55.45 1 1 1s1-.45 1-1V2c0-.55-.45-1-1-1s-1 .45-1 1zm0 18v2c0 .55.45 1 1 1s1-.45 1-1v-2c0-.55-.45-1-1-1s-1 .45-1 1zM5.99 4.58c-.39-.39-1.03-.39-1.41 0s-.39 1.03 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0s.39-1.03 0-1.41L5.99 4.58zm12.37 12.37c-.39-.39-1.03-.39-1.41 0s-.39 1.03 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0s.39-1.03 0-1.41l-1.06-1.06zm1.06-12.37c-.39-.39-1.03-.39-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06c.39-.38.39-1.02 0-1.41zm-12.37 12.37c-.39-.39-1.03-.39-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06c.39-.38.39-1.02 0-1.41z"/>
              </svg>
            )}
            <div className="w-32 h-2 bg-white/25 rounded-full overflow-hidden relative">
              <div 
                className="h-full rounded-full transition-all duration-75 bg-white"
                style={{
                  width: `${(hudState.value / 1.0) * 100}%`
                }}
              />
            </div>
            <span className="text-white text-[11px] font-bold font-mono min-w-[2.2rem] text-right">
              {Math.round(hudState.value * 100)}%
            </span>
          </div>
        </div>
      )}

      {/* Double Tap Seek Ping Indicator Overlay */}
      {seekOverlay.show && (
        <div className="absolute inset-0 pointer-events-none z-40 flex">
          {seekOverlay.direction === 'left' ? (
            <div className="w-1/2 h-full flex flex-col items-center justify-center bg-gradient-to-r from-white/10 to-transparent animate-pulse">
              <div className="p-3 bg-black/40 rounded-full border border-white/5 flex items-center justify-center mb-1">
                <svg className="w-6 h-6 text-white animate-ping" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M11.5 12l8.5-6v12zM2 12l8.5-6v12z"/>
                </svg>
              </div>
              <span className="text-xs font-black text-white uppercase tracking-widest drop-shadow-md">-10s</span>
            </div>
          ) : (
            <div className="w-1/2 h-full ml-auto flex flex-col items-center justify-center bg-gradient-to-l from-white/10 to-transparent animate-pulse">
              <div className="p-3 bg-black/40 rounded-full border border-white/5 flex items-center justify-center mb-1">
                <svg className="w-6 h-6 text-white animate-ping" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M12.5 12L4 6v12zM22 12l-8.5-6v12z"/>
                </svg>
              </div>
              <span className="text-xs font-black text-white uppercase tracking-widest drop-shadow-md">+10s</span>
            </div>
          )}
        </div>
      )}

      {/* ── DevTools Warning Block Overlay ── */}
      {isBlocked && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-black/95 backdrop-blur-xl animate-fadeIn p-6 text-center select-none pointer-events-auto">
          <div className="w-16 h-16 rounded-full bg-red-950/50 border border-red-500/30 flex items-center justify-center text-red-500 animate-pulse mb-4 shadow-[0_0_20px_rgba(239,68,68,0.2)]">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-8 h-8">
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          </div>
          <h3 className="text-lg md:text-xl font-bold text-white tracking-tight mb-2">
            Developer Inspection Detected
          </h3>
          <p className="text-xs md:text-sm text-gray-400 max-w-md leading-relaxed font-normal">
            For security and copyright protection, video playback is suspended while developer tools are active. Please close DevTools to resume playback.
          </p>
        </div>
      )}
    </div>
  );
}
