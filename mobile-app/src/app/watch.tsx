import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  StyleSheet, View, Text, TouchableOpacity, ActivityIndicator,
  Dimensions, ScrollView, Linking, PanResponder,
  Animated, StatusBar, Platform, useWindowDimensions,
} from 'react-native';
import * as ScreenOrientation from 'expo-screen-orientation';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter, useNavigation } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEventListener } from 'expo';
import { fetchPlayInfo, fetchDetail, fetchResources, fetchSeasonInfo } from '../utils/aoneroom';
import { getApiBase } from '../utils/api';
import { saveContinueWatching } from '../utils/continueWatching';

// Defensive storage wrapper handling both local Web and AsyncStorage
let storage: any = {
  getItem: async (key: string) => {
    if (Platform.OS === 'web') {
      try {
        return localStorage.getItem(key);
      } catch {}
    }
    return null;
  },
  setItem: async (key: string, val: string) => {
    if (Platform.OS === 'web') {
      try {
        localStorage.setItem(key, val);
      } catch {}
    }
  }
};

try {
  const AsyncStorage = require('@react-native-async-storage/async-storage').default;
  if (AsyncStorage) {
    storage = AsyncStorage;
  }
} catch {}

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');

const SPEEDS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];
const SPEED_LABELS = ['0.5×', '0.75×', '1×', '1.25×', '1.5×', '2×'];

export default function WatchScreen() {
  const router = useRouter();
  const { subjectId, slug, title, isTV, poster } = useLocalSearchParams();
  const isTvShow = isTV === 'true';
  const { width: windowW, height: windowH } = useWindowDimensions();
  const [isLandscape, setIsLandscape] = useState<boolean>(false);

  // Handle auto screen rotation to landscape
  useEffect(() => {
    async function changeOrientation() {
      if (Platform.OS === 'web') return;
      try {
        if (isLandscape) {
          await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
          StatusBar.setHidden(true, 'fade');
        } else {
          await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
          StatusBar.setHidden(false, 'fade');
        }
      } catch (err) {
        console.warn('Failed to change screen orientation:', err);
      }
    }
    changeOrientation();

    return () => {
      if (Platform.OS !== 'web') {
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
        StatusBar.setHidden(false, 'fade');
      }
    };
  }, [isLandscape]);

  // Stream state
  const [loading, setLoading] = useState<boolean>(true);
  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  const [streams, setStreams] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);

  // TV state
  const [currentSeason, setCurrentSeason] = useState<number>(1);
  const [currentEpisode, setCurrentEpisode] = useState<number>(1);
  const [availableSeasons, setAvailableSeasons] = useState<any[]>([]);
  const [seasonsDetails, setSeasonsDetails] = useState<any[]>([]);
  const [availableEpisodes, setAvailableEpisodes] = useState<number[]>([]);

  // Player UI state
  const [showControls, setShowControls] = useState<boolean>(true);
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [speedIndex, setSpeedIndex] = useState<number>(2); // default 1.0x
  const [showSpeedMenu, setShowSpeedMenu] = useState<boolean>(false);
  const [showEpisodePanel, setShowEpisodePanel] = useState<boolean>(false);
  const [showSourceMenu, setShowSourceMenu] = useState<boolean>(false);
  const [showDownloadMenu, setShowDownloadMenu] = useState<boolean>(false);
  const [activeSubjectId, setActiveSubjectId] = useState<string>(String(subjectId));
  const [dubs, setDubs] = useState<any[]>([]);
  const [downloadOptions, setDownloadOptions] = useState<{ language: string; streams: any[] }[]>([]);
  const [loadingDownloadOptions, setLoadingDownloadOptions] = useState<boolean>(false);
  const [showLanguageMenu, setShowLanguageMenu] = useState<boolean>(false);

  // Subtitles / Captions states
  const [captions, setCaptions] = useState<any[]>([]);
  const [selectedCaptionId, setSelectedCaptionId] = useState<string | null>(null);
  const [showCaptionMenu, setShowCaptionMenu] = useState<boolean>(false);
  const [cues, setCues] = useState<any[]>([]);
  const [activeCueText, setActiveCueText] = useState<string>('');

  // Skip Intro
  const [showSkipIntro, setShowSkipIntro] = useState<boolean>(false);

  // Auto-play next episode
  const [autoPlayCountdown, setAutoPlayCountdown] = useState<number | null>(null);
  const autoPlayTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Screen brightness state
  const [brightness, setBrightness] = useState<number>(0.7);

  // Poster / metadata for Continue Watching
  const posterUrlRef = useRef<string>(String(poster || ''));
  const durationRef = useRef<number>(0);

  useEffect(() => {
    // Reset all TV and show-specific states when switching subjects to avoid leaking data
    setAvailableSeasons([]);
    setSeasonsDetails([]);
    setAvailableEpisodes([]);
    setCurrentSeason(1);
    setCurrentEpisode(1);
    setDubs([]);
    setActiveSubjectId(String(subjectId));
  }, [subjectId, slug]);

  useEffect(() => {
    const loadDetail = async () => {
      try {
        const detail = await fetchDetail(String(slug || ''), activeSubjectId);
        setDubs(detail.dubs || []);
        if (detail) {
          const fetchedPoster = detail.cover_url || detail.poster_url || detail.cover || detail.poster;
          if (fetchedPoster && !posterUrlRef.current) {
            posterUrlRef.current = String(fetchedPoster);
          }
        }
        
        if (isTvShow) {
          let rawSeasons = detail.seasons || [];
          
          if (rawSeasons.length === 0) {
            try {
              const seasonInfo = await fetchSeasonInfo(activeSubjectId);
              if (seasonInfo && seasonInfo.seasons) {
                rawSeasons = seasonInfo.seasons;
              }
            } catch (err) {
              console.warn('Failed to load season info directly:', err);
            }
          }
          
          setSeasonsDetails(rawSeasons);
          
          if (rawSeasons.length > 0) {
            const sorted = [...rawSeasons].sort((a, b) => Number(a.se) - Number(b.se));
            setAvailableSeasons(sorted);
            const defaultSeason = sorted[0].se;
            setCurrentSeason(prev => {
              const exists = sorted.some(s => Number(s.se) === Number(prev));
              return exists ? prev : defaultSeason;
            });
          } else {
            const count = detail.season_count || 1;
            const fallbackSeasons = Array.from({ length: count }, (_, i) => ({ se: i + 1, maxEp: detail.episode_count || 10 }));
            setAvailableSeasons(fallbackSeasons);
            setSeasonsDetails(fallbackSeasons);
          }
        }
      } catch (err) {
        console.warn('Failed to load detail:', err);
      }
    };
    if (activeSubjectId) {
      loadDetail();
    }
  }, [activeSubjectId, slug]);

  // Compute episodes list whenever currentSeason or seasonsDetails changes
  useEffect(() => {
    if (!isTvShow || seasonsDetails.length === 0) {
      setAvailableEpisodes([]);
      return;
    }
    const activeSeasonData = seasonsDetails.find(s => Number(s.se) === Number(currentSeason));
    if (activeSeasonData) {
      let eps: number[] = [];
      if (activeSeasonData.allEp && typeof activeSeasonData.allEp === 'string') {
        eps = activeSeasonData.allEp.split(',').map(Number).filter((n: number) => !isNaN(n));
      } else {
        const max = Number(activeSeasonData.maxEp || activeSeasonData.allEp || 10);
        eps = Array.from({ length: max }, (_, i) => i + 1);
      }
      setAvailableEpisodes(eps);
      setCurrentEpisode(prev => {
        if (eps.includes(prev)) return prev;
        return eps[0] || 1;
      });
    } else {
      const eps = Array.from({ length: 10 }, (_, i) => i + 1);
      setAvailableEpisodes(eps);
    }
  }, [currentSeason, seasonsDetails, isTvShow]);

  // Interactive Custom Progress Timeline states
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [dragTime, setDragTime] = useState<number>(0);
  const [progressBarWidth, setProgressBarWidth] = useState<number>(0);

  const gestureStartRef = useRef<{ touchX: number; initialTime: number } | null>(null);

  // Format time helper (MM:SS or H:MM:SS)
  const formatTime = (secs: number) => {
    if (isNaN(secs) || secs < 0) return '00:00';
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = Math.floor(secs % 60);
    if (h > 0) {
      return `${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
    }
    return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const formatSize = (bytes: number) => {
    if (!bytes || isNaN(bytes)) return '';
    const gb = bytes / (1024 * 1024 * 1024);
    if (gb >= 1) return ` (${gb.toFixed(1)} GB)`;
    const mb = bytes / (1024 * 1024);
    return ` (${mb.toFixed(0)} MB)`;
  };

  // Parse SRT/VTT file contents into timing cues
  const parseSRTorVTT = (text: string) => {
    const lines = text.split(/\r?\n/);
    const parsedCues: { start: number; end: number; text: string }[] = [];
    
    let currentCue: any = null;
    const timeRegex = /(\d{2}):(\d{2}):(\d{2})[,\.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,\.](\d{3})/;
    const timeRegexShort = /(\d{2}):(\d{2})[,\.](\d{3})\s*-->\s*(\d{2}):(\d{2})[,\.](\d{3})/;
    
    const toSeconds = (h: number, m: number, s: number, ms: number) => {
      return h * 3600 + m * 60 + s + ms / 1000;
    };
    
    const toSecondsShort = (m: number, s: number, ms: number) => {
      return m * 60 + s + ms / 1000;
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) {
        if (currentCue) {
          parsedCues.push(currentCue);
          currentCue = null;
        }
        continue;
      }
      
      const match = timeRegex.exec(line);
      if (match) {
        currentCue = {
          start: toSeconds(Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])),
          end: toSeconds(Number(match[5]), Number(match[6]), Number(match[7]), Number(match[8])),
          text: ''
        };
        continue;
      }
      
      const matchShort = timeRegexShort.exec(line);
      if (matchShort) {
        currentCue = {
          start: toSecondsShort(Number(matchShort[1]), Number(matchShort[2]), Number(matchShort[3])),
          end: toSecondsShort(Number(matchShort[4]), Number(matchShort[5]), Number(matchShort[6])),
          text: ''
        };
        continue;
      }
      
      if (currentCue) {
        if (currentCue.text === '' && /^\d+$/.test(line)) {
          continue;
        }
        currentCue.text = currentCue.text ? currentCue.text + '\n' + line : line;
      }
    }
    
    if (currentCue) {
      parsedCues.push(currentCue);
    }
    
    return parsedCues;
  };

  // Load and parse subtitle tracks when selectedCaptionId changes
  useEffect(() => {
    if (!selectedCaptionId) {
      setCues([]);
      setActiveCueText('');
      return;
    }
    const caption = captions.find(c => String(c.id) === String(selectedCaptionId));
    if (!caption) return;
    
    const loadSubtitles = async () => {
      try {
        const baseUrl = getApiBase().replace('/api/cinephile', '');
        const subUrl = caption.url.startsWith('http') ? caption.url : `${baseUrl}${caption.url}`;
        const res = await fetch(subUrl);
        const text = await res.text();
        const parsed = parseSRTorVTT(text);
        setCues(parsed);
      } catch (err) {
        console.warn('Failed to load subtitles:', err);
      }
    };
    loadSubtitles();
  }, [selectedCaptionId, captions]);

  const lastSavedTimeRef = useRef<number>(0);
  
  const saveProgress = async (time: number) => {
    if (Math.abs(time - lastSavedTimeRef.current) < 5) return;
    lastSavedTimeRef.current = time;
    try {
      const key = `progress:${activeSubjectId}:${isTvShow ? `${currentSeason}:${currentEpisode}` : 'movie'}`;
      await storage.setItem(key, String(time));
      // Also save full Continue Watching metadata
      await saveContinueWatching({
        subjectId: String(activeSubjectId),
        slug: String(slug || ''),
        title: String(title || ''),
        poster_url: posterUrlRef.current,
        isTV: isTvShow,
        season: isTvShow ? currentSeason : undefined,
        episode: isTvShow ? currentEpisode : undefined,
        progress: time,
        duration: durationRef.current,
        updatedAt: Date.now(),
      });
    } catch (err) {
      console.warn('Failed to save playback progress:', err);
    }
  };

  const resumePlayback = async () => {
    try {
      const key = `progress:${activeSubjectId}:${isTvShow ? `${currentSeason}:${currentEpisode}` : 'movie'}`;
      const saved = await storage.getItem(key);
      if (saved && player) {
        const time = Number(saved);
        if (time > 5 && !isNaN(time) && isFinite(time)) {
          try {
            player.currentTime = time;
          } catch (e) {
            console.warn('[Playback] Failed to resume currentTime:', e);
          }
          setCurrentTime(time);
        }
      }
    } catch (err) {
      console.warn('Failed to resume playback:', err);
    }
  };

  // Gesture overlay state
  const [gestureOverlay, setGestureOverlay] = useState<{ type: 'brightness' | 'volume' | 'seek' | null; value: number; label: string }>({ type: null, value: 0, label: '' });

  // Internal gesture tracking
  const gestureRef = useRef<{ type: string; startY: number; startX: number; startVal: number } | null>(null);
  const brightnessRef = useRef<number>(0.7);
  const volumeRef = useRef<number>(1.0);
  const controlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Headers for stream requests
  const streamHeaders: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Referer': 'https://netfilm.world/',
  };

  const getPlayerSource = (url: string) => {
    const isDash = url.includes('.mpd') || url.includes('action=mpd');
    return {
      uri: url,
      headers: streamHeaders,
      contentType: isDash ? 'dash' as const : 'auto' as const,
      metadata: {
        title: String(title || 'Cinephile'),
        artist: isTvShow ? `Season ${currentSeason} Episode ${currentEpisode}` : 'Movie',
        artwork: posterUrlRef.current || undefined,
      }
    };
  };

  const player = useVideoPlayer(
    streamUrl ? getPlayerSource(streamUrl) : null,
    (p) => {
      p.play();
      p.playbackRate = SPEEDS[speedIndex];
      p.timeUpdateEventInterval = 1; // Emit timeUpdate event every 1 second
      p.staysActiveInBackground = false;
      p.showNowPlayingNotification = false;
    }
  );

  const navigation = useNavigation();

  // Pause playback when screen loses focus (navigating back, tab switch, etc.)
  useEffect(() => {
    const unsubscribe = navigation.addListener('blur', () => {
      if (player) {
        try {
          player.pause();
          console.log('[Playback] Paused on blur');
        } catch (e) {
          console.warn('Failed to pause player on blur:', e);
        }
      }
    });
    return unsubscribe;
  }, [navigation, player]);

  // Pause playback when component unmounts (navigating back)
  useEffect(() => {
    return () => {
      if (player) {
        try {
          player.pause();
        } catch (e) {
          console.warn('Failed to pause player on cleanup:', e);
        }
      }
    };
  }, [player]);

  // Fallback to next server / stream if current one fails
  useEventListener(player, 'statusChange', (payload) => {
    console.log('[Player Status Change]', JSON.stringify(payload));
    if (payload.status === 'error') {
      const errMsg = String(payload.error?.message || '').toLowerCase();
      if (errMsg.includes('notallowederror') || errMsg.includes('interact') || errMsg.includes('autoplay')) {
        console.log('[Playback] Autoplay block detected. Skipping fallback.');
        return;
      }
      if (!streamUrl || streams.length === 0) {
        return;
      }
      const currentIndex = streams.findIndex(s => s.url === streamUrl);
      if (currentIndex !== -1 && currentIndex < streams.length - 1) {
        const nextStream = streams[currentIndex + 1];
        console.log(`[Fallback Server] Playback failed. Switching to stream: ${nextStream.resolutions || nextStream.format || nextStream.url}`);
        setStreamUrl(nextStream.url);
      } else {
        setError('Playback failed on all available server sources.');
      }
    }
  });

  // Listen to time updates and duration changes from player
  useEventListener(player, 'timeUpdate', (payload) => {
    const time = payload.currentTime;
    if (!isDragging) {
      setCurrentTime(time);
    }
    if (player.duration && player.duration !== duration) {
      setDuration(player.duration);
      durationRef.current = player.duration;
    }
    if (cues.length > 0) {
      const activeCue = cues.find(c => time >= c.start && time <= c.end);
      setActiveCueText(activeCue ? activeCue.text : '');
    } else {
      setActiveCueText('');
    }
    saveProgress(time);
    // Skip Intro: show between 5s and 90s
    setShowSkipIntro(time >= 5 && time <= 90);
  });

  // Auto-play next episode when video ends
  useEventListener(player, 'playingChange', (payload) => {
    const activeDur = durationRef.current || player.duration || 0;
    if (!payload.isPlaying && activeDur > 0 && currentTime > 0 && (activeDur - currentTime) < 3) {
      // Video finished — start auto-play countdown if TV show
      if (isTvShow) {
        const nextEp = availableEpisodes[availableEpisodes.indexOf(currentEpisode) + 1];
        if (nextEp !== undefined) {
          let count = 5;
          setAutoPlayCountdown(count);
          if (autoPlayTimerRef.current) clearInterval(autoPlayTimerRef.current);
          autoPlayTimerRef.current = setInterval(() => {
            count -= 1;
            if (count <= 0) {
              if (autoPlayTimerRef.current) clearInterval(autoPlayTimerRef.current);
              autoPlayTimerRef.current = null;
              setAutoPlayCountdown(null);
              setCurrentEpisode(nextEp);
            } else {
              setAutoPlayCountdown(count);
            }
          }, 1000);
        }
      }
    }
  });

  const progressPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        setIsDragging(true);
        const touchX = evt.nativeEvent.locationX;
        const pct = Math.min(1, Math.max(0, touchX / progressBarWidth));
        const activeDuration = duration || player.duration || 1;
        const initialTime = pct * activeDuration;
        setDragTime(initialTime);
        gestureStartRef.current = { touchX, initialTime };
        if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
      },
      onPanResponderMove: (evt, gestureState) => {
        if (!gestureStartRef.current) return;
        const touchX = gestureStartRef.current.touchX + gestureState.dx;
        const pct = Math.min(1, Math.max(0, touchX / progressBarWidth));
        const activeDuration = duration || player.duration || 1;
        setDragTime(pct * activeDuration);
      },
      onPanResponderRelease: (evt, gestureState) => {
        setIsDragging(false);
        if (!gestureStartRef.current) return;
        const touchX = gestureStartRef.current.touchX + gestureState.dx;
        const pct = Math.min(1, Math.max(0, touchX / progressBarWidth));
        const activeDuration = duration || player.duration || 1;
        const targetTime = pct * activeDuration;
        if (player && !isNaN(targetTime) && isFinite(targetTime)) {
          try {
            player.currentTime = targetTime;
          } catch (e) {
            console.warn('[Seeker] Failed to seek player:', e);
          }
          setCurrentTime(targetTime);
        }
        gestureStartRef.current = null;
        resetControlsTimer();
      },
    })
  ).current;

  useEffect(() => { loadStream(); }, [activeSubjectId, currentSeason, currentEpisode]);

  useEffect(() => {
    if (streamUrl && player) {
      console.log('[Player Load] Loading stream URL:', streamUrl);
      player.replace(getPlayerSource(streamUrl));
      player.staysActiveInBackground = false;
      player.showNowPlayingNotification = false;
      player.playbackRate = SPEEDS[speedIndex];
      player.play();
      setTimeout(() => {
        resumePlayback();
      }, 500);
    }
  }, [streamUrl]);

  useEffect(() => {
    if (player) {
      player.playbackRate = SPEEDS[speedIndex];
    }
  }, [speedIndex]);

  const loadStream = async () => {
    try {
      setLoading(true);
      setError(null);
      setShowSkipIntro(false);
      setAutoPlayCountdown(null);
      if (autoPlayTimerRef.current) { clearInterval(autoPlayTimerRef.current); autoPlayTimerRef.current = null; }

      const se = isTvShow ? currentSeason : 0;
      const ep = isTvShow ? currentEpisode : 0;

      // 1. Fetch main playInfo first (Fast HLS streams)
      const playInfoData = await fetchPlayInfo(activeSubjectId, se, ep, String(slug || '')).catch(() => null);

      if (!playInfoData) {
        throw new Error('Play info not found');
      }

      // Save poster
      if (playInfoData.cover_url) {
        posterUrlRef.current = playInfoData.cover_url;
      } else if (playInfoData.poster_url) {
        posterUrlRef.current = playInfoData.poster_url;
      } else if (poster) {
        posterUrlRef.current = String(poster);
      }

      // Captions
      if (playInfoData.captions?.length > 0) {
        setCaptions(playInfoData.captions);
        const engSub = playInfoData.captions.find((c: any) => c.lan === 'en');
        setSelectedCaptionId(engSub ? engSub.id : playInfoData.captions[0].id);
      } else {
        setCaptions([]);
        setSelectedCaptionId(null);
      }

      const initialStreams: any[] = [];

      // 1. HLS/DASH streams from playInfoData — HLS works on all platforms; DASH works on Android natively
      if (playInfoData.streams?.length > 0) {
        const isAndroid = Platform.OS === 'android';
        for (const s of playInfoData.streams) {
          const fmt = (s.format || '').toUpperCase();
          const isDash = fmt.includes('DASH') || s.url.includes('.mpd');
          if (s.url && (!isDash || isAndroid)) {
            initialStreams.push({
              url: s.url,
              format: s.format || (isDash ? 'DASH' : 'HLS'),
              resolutions: s.resolutions || s.format || '',
              codecName: s.codecName || '',
              size: s.size || 0,
            });
          }
        }
      }

      if (initialStreams.length > 0) {
        setStreams(initialStreams);
        const hlsStreams = initialStreams.filter(s => (s.format || '').toUpperCase().includes('HLS'));
        const bestStream = hlsStreams.length > 0 ? hlsStreams[0] : initialStreams[0];
        setStreamUrl(bestStream.url);
        setLoading(false); // Stop loading indicator immediately to start playback!
      } else if (playInfoData.streamUrl) {
        const fallbackList = [{ url: playInfoData.streamUrl, format: 'HLS', resolutions: 'Auto' }];
        setStreams(fallbackList);
        setStreamUrl(playInfoData.streamUrl);
        setLoading(false); // Stop loading indicator immediately to start playback!
      } else {
        // Fallback: if no HLS streams, wait for resources to load
        const resList = await fetchResources(activeSubjectId, se, ep).catch(() => []);
        if (resList.length > 0) {
          const mapped = resList.map((r: any) => ({
            url: r.resourceLink,
            format: r.codecName || 'MP4',
            resolutions: r.resolution ? `${r.resolution}p` : (r.codecName || 'MP4'),
            codecName: r.codecName || '',
            size: r.size || 0,
          }));
          setStreams(mapped);
          setStreamUrl(mapped[0].url);
          setLoading(false);
        } else {
          setError('Stream not available for this title.');
          setLoading(false);
          return;
        }
      }

      // 2. Load alternative resources (MP4 direct files) in the background asynchronously
      fetchResources(activeSubjectId, se, ep)
        .then((resList) => {
          if (resList && resList.length > 0) {
            setStreams(prevStreams => {
              const updated = [...prevStreams];
              resList.forEach((r: any) => {
                if (r.resourceLink && !updated.some(s => s.url === r.resourceLink)) {
                  updated.push({
                    url: r.resourceLink,
                    format: r.codecName || 'MP4',
                    resolutions: r.resolution ? `${r.resolution}p` : (r.codecName || 'MP4'),
                    codecName: r.codecName || '',
                    size: r.size || 0,
                  });
                }
              });
              return updated;
            });
          }
        })
        .catch((err) => console.warn('Background resources load failed:', err));

    } catch (err: any) {
      setError('Failed to load stream. Check your internet and retry.');
      setLoading(false);
    }
  };


  const resetControlsTimer = useCallback(() => {
    if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    setShowControls(true);
    controlsTimerRef.current = setTimeout(() => setShowControls(false), 4000);
  }, []);

  const handleVideoTap = () => {
    if (isLocked) return;
    resetControlsTimer();
  };

  // Double-tap seek logic
  const tapCountRef = useRef<{ left: number; right: number; timer: any }>({ left: 0, right: 0, timer: null });

  const handleDoubleTap = (side: 'left' | 'right') => {
    const ref = tapCountRef.current;
    if (ref.timer) clearTimeout(ref.timer);
    if (side === 'left') ref.left += 1; else ref.right += 1;
    ref.timer = setTimeout(() => {
      if (ref.left >= 2 && player) {
        try {
          const target = Math.max(0, player.currentTime - 10);
          if (!isNaN(target) && isFinite(target)) {
            player.currentTime = target;
          }
        } catch (e) {
          console.warn('[DoubleTap] Failed to seek back:', e);
        }
        setGestureOverlay({ type: 'seek', value: -10, label: '⏪ -10s' });
        setTimeout(() => setGestureOverlay({ type: null, value: 0, label: '' }), 800);
      }
      if (ref.right >= 2 && player) {
        try {
          const activeDuration = duration || player.duration || 0;
          const target = Math.min(activeDuration, player.currentTime + 10);
          if (!isNaN(target) && isFinite(target)) {
            player.currentTime = target;
          }
        } catch (e) {
          console.warn('[DoubleTap] Failed to seek forward:', e);
        }
        setGestureOverlay({ type: 'seek', value: 10, label: '⏩ +10s' });
        setTimeout(() => setGestureOverlay({ type: null, value: 0, label: '' }), 800);
      }
      ref.left = 0;
      ref.right = 0;
    }, 300);
  };

  // Gesture pan responder for brightness/volume swipe
  const panResponder = PanResponder.create({
    onStartShouldSetPanResponder: () => !isLocked,
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 8 && !isLocked,
    onPanResponderGrant: (_, g) => {
      const isLeftSide = g.x0 < SCREEN_W / 2;
      gestureRef.current = {
        type: isLeftSide ? 'brightness' : 'volume',
        startY: g.y0,
        startX: g.x0,
        startVal: isLeftSide ? brightnessRef.current : volumeRef.current,
      };
    },
    onPanResponderMove: (_, g) => {
      if (!gestureRef.current) return;
      const delta = -(g.dy / 200); // swipe up = increase
      const newVal = Math.min(1, Math.max(0, gestureRef.current.startVal + delta));
      if (gestureRef.current.type === 'brightness') {
        brightnessRef.current = newVal;
        setBrightness(newVal);
        const pct = Math.round(newVal * 100);
        setGestureOverlay({ type: 'brightness', value: newVal, label: `☀️ ${pct}%` });
      } else {
        volumeRef.current = newVal;
        if (player) player.volume = newVal;
        const pct = Math.round(newVal * 100);
        setGestureOverlay({ type: 'volume', value: newVal, label: `🔊 ${pct}%` });
      }
    },
    onPanResponderRelease: () => {
      gestureRef.current = null;
      setTimeout(() => setGestureOverlay({ type: null, value: 0, label: '' }), 1200);
    },
  });

  const handleDownloadClick = async () => {
    try {
      setShowDownloadMenu(true);
      setLoadingDownloadOptions(true);
      setDownloadOptions([]); // Clear previous options
      
      const targets = dubs.length > 0 ? dubs : [{ subjectId: activeSubjectId, langName: 'Original Audio' }];
      const se = isTvShow ? currentSeason : 0;
      const ep = isTvShow ? currentEpisode : 0;
      
      const promises = targets.map(async (target) => {
        try {
          let resList = await fetchResources(String(target.subjectId), se, ep);
          if (!resList || resList.length === 0) {
            const info = await fetchPlayInfo(String(target.subjectId), se, ep, String(slug || ''));
            resList = (info.streams || []).map((s: any) => ({
              resourceLink: s.url,
              resolution: s.resolutions || s.format,
              codecName: s.codecName || 'MP4'
            }));
          }
          return {
            language: target.langName,
            streams: resList.map((r: any) => ({
              url: r.resourceLink,
              resolutions: r.resolution ? `${r.resolution}p` : '',
              format: r.codecName || 'MP4',
              size: r.size
            }))
          };
        } catch {
           return { language: target.langName, streams: [] };
        }
      });
      
      const results = await Promise.all(promises);
      setDownloadOptions(results.filter(r => r.streams && r.streams.length > 0));
    } catch (err) {
      console.warn('Error fetching download options:', err);
    } finally {
      setLoadingDownloadOptions(false);
    }
  };

  const videoHeight = isLandscape ? windowH : (windowW * 9) / 16;
  const videoWidth = windowW;

  const episodes = availableEpisodes;
  const seasons = isTvShow ? availableSeasons.map(s => s.se) : [];

  return (
    <SafeAreaView 
      style={[styles.container, isLandscape && styles.containerLand]}
      edges={isLandscape ? [] : ['top', 'left', 'right', 'bottom']}
    >
      {/* Video area */}
      <View
        style={[styles.videoBox, { width: videoWidth, height: videoHeight }]}
        {...panResponder.panHandlers}
      >
        {loading ? (
          <View style={styles.videoPlaceholder}>
            <ActivityIndicator size="large" color="#e50914" />
            <Text style={styles.placeholderText}>Fetching stream...</Text>
          </View>
        ) : error ? (
          <View style={styles.videoPlaceholder}>
            <Ionicons name="alert-circle" size={40} color="#e50914" />
            <Text style={styles.errorText}>{error}</Text>
            <TouchableOpacity style={styles.retryBtn} onPress={loadStream}>
              <Text style={styles.retryBtnText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <VideoView
              style={[styles.video, { width: videoWidth, height: videoHeight }]}
              player={player}
              nativeControls={false}
              contentFit={isLandscape ? 'cover' : 'contain'}
            />

            {/* Visual Brightness overlay */}
            <View
              style={[
                styles.brightnessOverlay,
                { opacity: Math.max(0, 1 - brightness), width: videoWidth, height: videoHeight }
              ]}
              pointerEvents="none"
            />

            {activeCueText ? (
              <View style={styles.subtitleContainer} pointerEvents="none">
                <Text style={styles.subtitleText}>{activeCueText}</Text>
              </View>
            ) : null}

            {/* Tap zones for double-tap */}
            <View style={styles.tapZones} pointerEvents="box-none">
              <TouchableOpacity
                style={styles.tapLeft}
                activeOpacity={1}
                onPress={() => handleDoubleTap('left')}
              />
              <TouchableOpacity
                style={styles.tapCenter}
                activeOpacity={1}
                onPress={handleVideoTap}
              />
              <TouchableOpacity
                style={styles.tapRight}
                activeOpacity={1}
                onPress={() => handleDoubleTap('right')}
              />
            </View>

            {/* Gesture overlay */}
            {gestureOverlay.type && (
              <View style={styles.gestureOverlay}>
                <Text style={styles.gestureText}>{gestureOverlay.label}</Text>
                <View style={styles.gestureBar}>
                  <View style={[styles.gestureBarFill, { width: `${gestureOverlay.value * 100}%` }]} />
                </View>
              </View>
            )}

            {/* Player controls overlay */}
            {showControls && !isLocked && (
              <View style={styles.controlsOverlay}>
                {/* Top bar */}
                <View style={styles.topBar}>
                  <TouchableOpacity 
                    onPress={() => {
                      if (player) {
                        try { player.pause(); } catch (e) {}
                      }
                      router.back();
                    }} 
                    style={styles.backBtn}
                  >
                    <Ionicons name="arrow-back" size={22} color="#fff" />
                  </TouchableOpacity>
                  <Text style={styles.controlTitle} numberOfLines={1}>{title}</Text>
                  <View style={styles.topBarRight}>
                    {dubs.length > 1 && (
                      <TouchableOpacity onPress={() => setShowLanguageMenu(!showLanguageMenu)} style={styles.iconBtn}>
                        <Ionicons name="globe-outline" size={20} color="#fff" />
                      </TouchableOpacity>
                    )}
                    {captions.length > 0 && (
                      <TouchableOpacity onPress={() => setShowCaptionMenu(!showCaptionMenu)} style={styles.iconBtn}>
                        <Ionicons name="chatbubble-ellipses-outline" size={20} color={selectedCaptionId ? '#e50914' : '#fff'} />
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity onPress={() => setShowSourceMenu(!showSourceMenu)} style={styles.iconBtn}>
                      <Ionicons name="settings-outline" size={20} color="#fff" />
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => setShowSpeedMenu(!showSpeedMenu)} style={styles.iconBtn}>
                      <Ionicons name="speedometer-outline" size={20} color="#fff" />
                    </TouchableOpacity>
                    {isTvShow && (
                      <TouchableOpacity onPress={() => setShowEpisodePanel(!showEpisodePanel)} style={styles.iconBtn}>
                        <Ionicons name="list-outline" size={20} color="#fff" />
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity onPress={() => setIsLandscape(!isLandscape)} style={styles.iconBtn}>
                      <Ionicons name={isLandscape ? 'contract-outline' : 'expand-outline'} size={20} color="#fff" />
                    </TouchableOpacity>
                  </View>
                </View>

                {/* Center controls: Skip 10s back, Play/Pause, Skip 10s forward */}
                <View style={styles.centerControlsRow}>
                  <TouchableOpacity
                    style={styles.skipBtn}
                    onPress={() => {
                      if (player) {
                        try {
                          const target = Math.max(0, player.currentTime - 10);
                          if (!isNaN(target) && isFinite(target)) {
                            player.currentTime = target;
                          }
                        } catch (e) {
                          console.warn('[SkipBack] Failed to seek back:', e);
                        }
                        resetControlsTimer();
                      }
                    }}
                  >
                    <Ionicons name="play-back" size={24} color="#fff" />
                    <Text style={styles.skipText}>10s</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => {
                      if (player) {
                        player.playing ? player.pause() : player.play();
                        resetControlsTimer();
                      }
                    }}
                    style={styles.playPauseBtn}
                  >
                    <Ionicons name={player?.playing ? 'pause' : 'play'} size={36} color="#fff" />
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.skipBtn}
                    onPress={() => {
                      if (player) {
                        try {
                          const activeDuration = duration || player.duration || 0;
                          const target = Math.min(activeDuration, player.currentTime + 10);
                          if (!isNaN(target) && isFinite(target)) {
                            player.currentTime = target;
                          }
                        } catch (e) {
                          console.warn('[SkipForward] Failed to seek forward:', e);
                        }
                        resetControlsTimer();
                      }
                    }}
                  >
                    <Ionicons name="play-forward" size={24} color="#fff" />
                    <Text style={styles.skipText}>10s</Text>
                  </TouchableOpacity>
                </View>

                {/* Bottom Controls: Seek Timeline, Time Labels, Lock Screen */}
                <View style={styles.bottomControlsContainer}>
                  {/* Timeline progress bar wrapper */}
                  <View style={styles.progressBarWrapper}>
                    <Text style={styles.timeLabel}>{formatTime(isDragging ? dragTime : currentTime)}</Text>
                    
                    <View
                      style={styles.progressBarContainer}
                      onLayout={(e) => setProgressBarWidth(e.nativeEvent.layout.width)}
                      {...progressPanResponder.panHandlers}
                    >
                      <View style={styles.progressBarBg} pointerEvents="none" />
                      <View 
                        pointerEvents="none"
                        style={[
                          styles.progressBarFill, 
                          { width: `${(duration || player.duration || 1) > 0 ? ((isDragging ? dragTime : currentTime) / (duration || player.duration || 1)) * 100 : 0}%` }
                        ]} 
                      />
                      <View 
                        pointerEvents="none"
                        style={[
                          styles.progressBarThumb, 
                          { left: `${(duration || player.duration || 1) > 0 ? ((isDragging ? dragTime : currentTime) / (duration || player.duration || 1)) * 100 : 0}%` }
                        ]} 
                      />
                    </View>

                    <Text style={styles.timeLabel}>
                      {formatTime(duration || player.duration || 0)}
                    </Text>
                  </View>

                  <View style={styles.bottomBar}>
                    <TouchableOpacity onPress={() => setIsLocked(true)} style={styles.lockBtn}>
                      <Ionicons name="lock-closed-outline" size={18} color="#fff" />
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            )}

            {/* Skip Intro Button */}
            {showSkipIntro && !isLocked && (
              <TouchableOpacity
                style={styles.skipIntroBtn}
                onPress={() => {
                  if (player) {
                    try {
                      player.currentTime = 91;
                    } catch (e) {
                      console.warn('[SkipIntro] Failed to seek intro:', e);
                    }
                    setShowSkipIntro(false);
                  }
                }}
              >
                <Text style={styles.skipIntroText}>Skip Intro  ⏭</Text>
              </TouchableOpacity>
            )}

            {/* Auto-play next episode countdown */}
            {autoPlayCountdown !== null && (
              <View style={styles.autoPlayOverlay}>
                <Text style={styles.autoPlayTitle}>Next Episode</Text>
                <Text style={styles.autoPlaySub}>Playing in {autoPlayCountdown}s...</Text>
                <View style={styles.autoPlayBtns}>
                  <TouchableOpacity
                    style={styles.autoPlayPlayBtn}
                    onPress={() => {
                      if (autoPlayTimerRef.current) clearInterval(autoPlayTimerRef.current);
                      autoPlayTimerRef.current = null;
                      setAutoPlayCountdown(null);
                      const nextEp = availableEpisodes[availableEpisodes.indexOf(currentEpisode) + 1];
                      if (nextEp !== undefined) setCurrentEpisode(nextEp);
                    }}
                  >
                    <Text style={styles.autoPlayPlayBtnText}>▶ Play Now</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.autoPlayCancelBtn}
                    onPress={() => {
                      if (autoPlayTimerRef.current) clearInterval(autoPlayTimerRef.current);
                      autoPlayTimerRef.current = null;
                      setAutoPlayCountdown(null);
                    }}
                  >
                    <Text style={styles.autoPlayCancelText}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* Lock screen */}
            {isLocked && (
              <TouchableOpacity style={styles.lockOverlay} onPress={() => setIsLocked(false)}>
                <Ionicons name="lock-closed" size={28} color="#fff" />
                <Text style={styles.lockText}>Tap to unlock</Text>
              </TouchableOpacity>
            )}

            {/* Speed menu */}
            {showSpeedMenu && (
              <View style={styles.speedMenu}>
                <Text style={styles.menuTitle}>Playback Speed</Text>
                {SPEEDS.map((s, i) => (
                  <TouchableOpacity
                    key={s}
                    style={[styles.menuItem, speedIndex === i && styles.menuItemActive]}
                    onPress={() => { setSpeedIndex(i); setShowSpeedMenu(false); }}
                  >
                    <Text style={[styles.menuItemText, speedIndex === i && styles.menuItemTextActive]}>
                      {SPEED_LABELS[i]}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {/* Quality/Source Menu */}
            {showSourceMenu && (
              <View style={styles.sourceMenu}>
                <Text style={styles.menuTitle}>Select Quality</Text>
                <ScrollView style={{ maxHeight: 150 }} showsVerticalScrollIndicator={true}>
                  {streams.map((stream, idx) => {
                    const isSelected = streamUrl === stream.url;
                    const label = stream.resolutions || stream.format || `Source ${idx + 1}`;
                    return (
                      <TouchableOpacity
                        key={idx}
                        style={[styles.menuItem, isSelected && styles.menuItemActive]}
                        onPress={() => {
                          setStreamUrl(stream.url);
                          setShowSourceMenu(false);
                        }}
                      >
                        <Text style={[styles.menuItemText, isSelected && styles.menuItemTextActive]}>
                          {label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
                <TouchableOpacity onPress={() => setShowSourceMenu(false)} style={styles.closeMenuBtn}>
                  <Text style={styles.closeMenuText}>Cancel</Text>
                </TouchableOpacity>
              </View>
            )}
            {/* Language Menu */}
            {showLanguageMenu && (
              <View style={styles.languageMenu}>
                <Text style={styles.menuTitle}>Audio Language</Text>
                <ScrollView style={{ maxHeight: 150 }} showsVerticalScrollIndicator={true}>
                  {dubs.map((dub) => {
                    const isSelected = activeSubjectId === dub.subjectId;
                    return (
                      <TouchableOpacity
                        key={dub.subjectId}
                        style={[styles.menuItem, isSelected && styles.menuItemActive]}
                        onPress={() => {
                          setActiveSubjectId(dub.subjectId);
                          setShowLanguageMenu(false);
                        }}
                      >
                        <Text style={[styles.menuItemText, isSelected && styles.menuItemTextActive]}>
                          {dub.langName}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
                <TouchableOpacity onPress={() => setShowLanguageMenu(false)} style={styles.closeMenuBtn}>
                  <Text style={styles.closeMenuText}>Cancel</Text>
                </TouchableOpacity>
              </View>
            )}
            {/* Subtitle Caption Menu */}
            {showCaptionMenu && (
              <View style={styles.languageMenu}>
                <Text style={styles.menuTitle}>Subtitles (CC)</Text>
                <ScrollView style={{ maxHeight: 150 }} showsVerticalScrollIndicator={true}>
                  <TouchableOpacity
                    style={[styles.menuItem, !selectedCaptionId && styles.menuItemActive]}
                    onPress={() => {
                      setSelectedCaptionId(null);
                      setShowCaptionMenu(false);
                    }}
                  >
                    <Text style={[styles.menuItemText, !selectedCaptionId && styles.menuItemTextActive]}>
                      Off
                    </Text>
                  </TouchableOpacity>
                  {captions.map((caption) => {
                    const isSelected = String(selectedCaptionId) === String(caption.id);
                    return (
                      <TouchableOpacity
                        key={caption.id}
                        style={[styles.menuItem, isSelected && styles.menuItemActive]}
                        onPress={() => {
                          setSelectedCaptionId(caption.id);
                          setShowCaptionMenu(false);
                        }}
                      >
                        <Text style={[styles.menuItemText, isSelected && styles.menuItemTextActive]}>
                          {caption.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
                <TouchableOpacity onPress={() => setShowCaptionMenu(false)} style={styles.closeMenuBtn}>
                  <Text style={styles.closeMenuText}>Cancel</Text>
                </TouchableOpacity>
              </View>
            )}
          </>
        )}
      </View>

      {/* Episode panel */}
      {showEpisodePanel && isTvShow && (
        <View style={styles.episodePanel}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
            {seasons.map(s => (
              <TouchableOpacity
                key={s}
                style={[styles.seasonTab, currentSeason === s && styles.seasonTabActive]}
                onPress={() => { setCurrentSeason(s); setCurrentEpisode(1); }}
              >
                <Text style={[styles.seasonTabText, currentSeason === s && styles.seasonTabTextActive]}>S{s}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {episodes.map(ep => (
              <TouchableOpacity
                key={ep}
                style={[styles.epChip, currentEpisode === ep && styles.epChipActive]}
                onPress={() => { setCurrentEpisode(ep); setShowEpisodePanel(false); }}
              >
                <Text style={[styles.epChipText, currentEpisode === ep && styles.epChipTextActive]}>Ep {ep}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Info area (portrait only) */}
      {!isLandscape && (
        <ScrollView contentContainerStyle={styles.scroll}>
          <View style={styles.details}>
            <Text style={styles.titleText}>{title}</Text>


            {dubs.length > 1 && (
              <View style={styles.dubsRow}>
                <Text style={styles.dubsLabel}>Audio Language:</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.dubsScroll} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
                  {dubs.map((dub) => {
                    const isSelected = activeSubjectId === dub.subjectId;
                    return (
                      <TouchableOpacity
                        key={dub.subjectId}
                        style={[styles.dubTab, isSelected && styles.dubTabActive]}
                        onPress={() => setActiveSubjectId(dub.subjectId)}
                      >
                        <Text style={[styles.dubTabText, isSelected && styles.dubTabTextActive]}>
                          {dub.langName}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            )}
            <TouchableOpacity style={styles.dlBtn} onPress={handleDownloadClick}>
              <Ionicons name="download-outline" size={18} color="#e50914" style={{ marginRight: 8 }} />
              <Text style={styles.dlBtnText}>Download</Text>
            </TouchableOpacity>
          </View>

          {/* TV Episode grid */}
          {isTvShow && (
            <View style={styles.tvSection}>
              <Text style={styles.sectionTitle}>Season</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {seasons.map(s => (
                  <TouchableOpacity
                    key={s}
                    style={[styles.seasonTab, currentSeason === s && styles.seasonTabActive]}
                    onPress={() => { setCurrentSeason(s); setCurrentEpisode(1); }}
                  >
                    <Text style={[styles.seasonTabText, currentSeason === s && styles.seasonTabTextActive]}>S{s}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              <Text style={[styles.sectionTitle, { marginTop: 16 }]}>Episodes</Text>
              <View style={styles.epGrid}>
                {episodes.map(ep => (
                  <TouchableOpacity
                    key={ep}
                    style={[styles.epCard, currentEpisode === ep && styles.epCardActive]}
                    onPress={() => setCurrentEpisode(ep)}
                  >
                    <Text style={[styles.epText, currentEpisode === ep && styles.epTextActive]}>{ep}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}
        </ScrollView>
      )}

      {/* Download Quality Menu */}
      {showDownloadMenu && (
        <View style={styles.downloadModalBackdrop}>
          <View style={styles.downloadModalContainer}>
            <Text style={styles.downloadModalTitle}>Download Options</Text>
            <Text style={styles.downloadModalSubtitle}>{title}</Text>
            
            {loadingDownloadOptions ? (
              <View style={{ paddingVertical: 30, alignItems: 'center' }}>
                <ActivityIndicator size="small" color="#e50914" />
                <Text style={{ color: '#9ca3af', fontSize: 13, marginTop: 10 }}>Fetching dubbed qualities...</Text>
              </View>
            ) : downloadOptions.length === 0 ? (
              <View style={{ paddingVertical: 20, alignItems: 'center' }}>
                <Text style={{ color: '#ef4444', fontSize: 13 }}>No download streams found.</Text>
              </View>
            ) : (
              <ScrollView style={{ maxHeight: 250 }} showsVerticalScrollIndicator={true}>
                {downloadOptions.map((opt, groupIdx) => (
                  <View key={groupIdx} style={{ marginBottom: 16 }}>
                    <Text style={styles.downloadLangHeader}>{opt.language}</Text>
                    {opt.streams.map((stream, idx) => {
                      const label = (stream.resolutions || stream.format || `Quality ${idx + 1}`) + formatSize(stream.size);
                      return (
                        <TouchableOpacity
                          key={idx}
                          style={styles.downloadItem}
                          onPress={() => {
                            setShowDownloadMenu(false);
                            Linking.openURL(stream.url);
                          }}
                        >
                          <View style={styles.downloadItemLeft}>
                            <Ionicons name="film-outline" size={16} color="#9ca3af" style={{ marginRight: 8 }} />
                            <Text style={styles.downloadItemText}>{label}</Text>
                          </View>
                          <Ionicons name="download" size={16} color="#e50914" />
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                ))}
              </ScrollView>
            )}
            
            <TouchableOpacity 
              style={styles.downloadCloseBtn}
              onPress={() => setShowDownloadMenu(false)}
            >
              <Text style={styles.downloadCloseText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#070b14' },
  containerLand: { flexDirection: 'row' },
  videoBox: { width: SCREEN_W, backgroundColor: '#000', position: 'relative' },
  video: { position: 'absolute', top: 0, left: 0 },
  videoPlaceholder: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  placeholderText: { color: '#9ca3af', fontSize: 13, marginTop: 10 },
  errorText: { color: '#ef4444', fontSize: 13, textAlign: 'center', marginTop: 10, marginBottom: 12 },
  retryBtn: { paddingVertical: 8, paddingHorizontal: 20, backgroundColor: '#e50914', borderRadius: 8 },
  retryBtnText: { color: '#fff', fontWeight: 'bold' },

  // Tap zones
  tapZones: { ...StyleSheet.absoluteFill, flexDirection: 'row' },
  tapLeft: { flex: 1 },
  tapCenter: { flex: 1 },
  tapRight: { flex: 1 },

  // Gesture overlay
  gestureOverlay: { position: 'absolute', alignSelf: 'center', top: '30%', backgroundColor: 'rgba(0,0,0,0.75)', borderRadius: 12, padding: 16, alignItems: 'center', minWidth: 140 },
  gestureText: { color: '#fff', fontSize: 18, fontWeight: 'bold', marginBottom: 8 },
  gestureBar: { width: 120, height: 4, backgroundColor: '#374151', borderRadius: 2, overflow: 'hidden' },
  gestureBarFill: { height: '100%', backgroundColor: '#e50914', borderRadius: 2 },

  // Controls overlay
  controlsOverlay: { ...StyleSheet.absoluteFill, justifyContent: 'space-between' },
  topBar: { flexDirection: 'row', alignItems: 'center', padding: 12, backgroundColor: 'rgba(0,0,0,0.5)' },
  backBtn: { marginRight: 10, padding: 4 },
  controlTitle: { flex: 1, color: '#fff', fontSize: 14, fontWeight: '600' },
  topBarRight: { flexDirection: 'row', gap: 8 },
  iconBtn: { padding: 6 },
  centerControls: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  centerControlsRow: { flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 32 },
  playPauseBtn: { width: 56, height: 56, backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 28, justifyContent: 'center', alignItems: 'center' },
  skipBtn: { alignItems: 'center', justifyContent: 'center', width: 48, height: 48 },
  skipText: { color: '#fff', fontSize: 9, fontWeight: 'bold', marginTop: 2 },
  bottomControlsContainer: { backgroundColor: 'rgba(0,0,0,0.6)', paddingBottom: 6 },
  progressBarWrapper: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8, gap: 10 },
  progressBarContainer: { flex: 1, height: 20, justifyContent: 'center', position: 'relative' },
  progressBarBg: { height: 4, backgroundColor: 'rgba(255,255,255,0.3)', borderRadius: 2 },
  progressBarFill: { height: 4, backgroundColor: '#e50914', borderRadius: 2, position: 'absolute', left: 0 },
  progressBarThumb: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#e50914', position: 'absolute', top: 4, marginLeft: -6 },
  timeLabel: { color: '#fff', fontSize: 11, minWidth: 40, textAlign: 'center', fontWeight: '600' },
  bottomBar: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 16, paddingBottom: 6 },
  lockBtn: { padding: 4 },

  // Lock screen
  lockOverlay: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center', gap: 8, backgroundColor: 'rgba(0,0,0,0.8)' },
  lockText: { color: '#9ca3af', fontSize: 12 },

  // Skip Intro
  skipIntroBtn: {
    position: 'absolute',
    bottom: 90,
    right: 16,
    backgroundColor: 'rgba(0,0,0,0.75)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.7)',
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 5,
    zIndex: 100,
  },
  skipIntroText: { color: '#fff', fontSize: 11, fontWeight: '700', letterSpacing: 0.3 },

  // Auto-play next episode
  autoPlayOverlay: {
    position: 'absolute',
    bottom: 90,
    right: 16,
    backgroundColor: 'rgba(7,11,20,0.93)',
    borderRadius: 12,
    padding: 16,
    width: 200,
    borderWidth: 1,
    borderColor: 'rgba(229,9,20,0.4)',
    zIndex: 100,
  },
  autoPlayTitle: { color: '#fff', fontSize: 14, fontWeight: 'bold', marginBottom: 2 },
  autoPlaySub: { color: '#9ca3af', fontSize: 12, marginBottom: 12 },
  autoPlayBtns: { flexDirection: 'row', gap: 8 },
  autoPlayPlayBtn: { flex: 1, backgroundColor: '#e50914', paddingVertical: 8, borderRadius: 6, alignItems: 'center' },
  autoPlayPlayBtnText: { color: '#fff', fontSize: 12, fontWeight: 'bold' },
  autoPlayCancelBtn: { flex: 1, backgroundColor: 'rgba(255,255,255,0.1)', paddingVertical: 8, borderRadius: 6, alignItems: 'center' },
  autoPlayCancelText: { color: '#9ca3af', fontSize: 12 },


  // Subtitles styling
  subtitleContainer: {
    position: 'absolute',
    bottom: 50,
    left: 20,
    right: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtitleText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: 'bold',
    textAlign: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    textShadowColor: 'rgba(0, 0, 0, 0.9)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 3,
  },

  // Speed, Source, and Language menus
  speedMenu: { position: 'absolute', top: 50, right: 8, backgroundColor: '#151926', borderRadius: 10, padding: 8, zIndex: 100, minWidth: 130, borderWidth: 1, borderColor: '#1f2937' },
  sourceMenu: { position: 'absolute', top: 50, right: 8, backgroundColor: '#151926', borderRadius: 10, padding: 8, zIndex: 100, minWidth: 160, borderWidth: 1, borderColor: '#1f2937' },
  languageMenu: { position: 'absolute', top: 50, right: 8, backgroundColor: '#151926', borderRadius: 10, padding: 8, zIndex: 100, minWidth: 150, borderWidth: 1, borderColor: '#1f2937' },
  closeMenuBtn: { borderTopWidth: 1, borderTopColor: '#1f2937', marginTop: 6, paddingTop: 8, paddingBottom: 2 },
  closeMenuText: { color: '#e50914', fontSize: 13, fontWeight: 'bold', textAlign: 'center' },
  menuTitle: { color: '#9ca3af', fontSize: 11, fontWeight: '600', marginBottom: 6, paddingHorizontal: 8 },
  menuItem: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 6 },
  menuItemActive: { backgroundColor: '#e50914' },
  menuItemText: { color: '#e5e7eb', fontSize: 14, textAlign: 'center' },
  menuItemTextActive: { color: '#fff', fontWeight: 'bold' },

  // Episode panel (in-player)
  episodePanel: { backgroundColor: '#0d1117', padding: 12, borderTopWidth: 1, borderTopColor: '#1f2937' },

  // Info scroll
  scroll: { paddingBottom: 60 },
  details: { padding: 20, borderBottomWidth: 1, borderBottomColor: '#1f2937' },
  titleText: { color: '#fff', fontSize: 20, fontWeight: 'bold', marginBottom: 4 },
  episodeLabel: { color: '#9ca3af', fontSize: 13, marginBottom: 4 },
  speedLabel: { color: '#6b7280', fontSize: 12, marginBottom: 14 },
  dubsRow: { marginVertical: 10 },
  dubsLabel: { color: '#fff', fontSize: 13, fontWeight: 'bold', marginBottom: 6 },
  dubsScroll: { flexGrow: 0 },
  dubTab: { paddingVertical: 6, paddingHorizontal: 12, backgroundColor: '#151926', borderRadius: 6, borderWidth: 1, borderColor: '#1f2937' },
  dubTabActive: { backgroundColor: '#e50914', borderColor: '#e50914' },
  dubTabText: { color: '#9ca3af', fontSize: 12, fontWeight: '600' },
  dubTabTextActive: { color: '#fff' },
  dlBtn: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    justifyContent: 'center', 
    backgroundColor: 'rgba(229, 9, 20, 0.12)', 
    paddingVertical: 12, 
    borderRadius: 24, 
    marginTop: 16, 
    borderWidth: 1.2, 
    borderColor: '#e50914',
    shadowColor: '#e50914',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    elevation: 2
  },
  dlBtnText: { color: '#fff', fontSize: 13, fontWeight: '700', letterSpacing: 0.5 },

  // TV
  tvSection: { padding: 20 },
  sectionTitle: { color: '#fff', fontSize: 15, fontWeight: 'bold', marginBottom: 10 },
  seasonTab: { paddingVertical: 7, paddingHorizontal: 16, backgroundColor: '#151926', borderRadius: 20, marginRight: 10, borderWidth: 1, borderColor: '#1f2937' },
  seasonTabActive: { backgroundColor: '#e50914', borderColor: '#e50914' },
  seasonTabText: { color: '#9ca3af', fontSize: 13, fontWeight: '600' },
  seasonTabTextActive: { color: '#fff' },
  epGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  epCard: { width: (SCREEN_W - 40 - 30) / 4, height: 44, backgroundColor: '#151926', justifyContent: 'center', alignItems: 'center', borderRadius: 8, borderWidth: 1, borderColor: '#1f2937' },
  epCardActive: { backgroundColor: '#e50914', borderColor: '#e50914' },
  epText: { color: '#9ca3af', fontSize: 14, fontWeight: 'bold' },
  epTextActive: { color: '#fff' },
  epChip: { paddingVertical: 6, paddingHorizontal: 14, backgroundColor: '#1f2937', borderRadius: 20, marginRight: 8, borderWidth: 1, borderColor: '#374151' },
  epChipActive: { backgroundColor: '#e50914', borderColor: '#e50914' },
  epChipText: { color: '#9ca3af', fontSize: 13 },
  epChipTextActive: { color: '#fff', fontWeight: 'bold' },

  // Download Modal Styles
  downloadModalBackdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.85)', justifyContent: 'center', alignItems: 'center', zIndex: 1000 },
  downloadModalContainer: { width: '85%', maxWidth: 360, backgroundColor: '#151926', borderRadius: 14, padding: 20, borderWidth: 1, borderColor: '#1f2937' },
  downloadModalTitle: { color: '#fff', fontSize: 18, fontWeight: 'bold', textAlign: 'center', marginBottom: 4 },
  downloadModalSubtitle: { color: '#9ca3af', fontSize: 13, textAlign: 'center', marginBottom: 18 },
  downloadLangHeader: { color: '#e50914', fontSize: 13, fontWeight: 'bold', marginBottom: 8, marginTop: 4 },
  downloadItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 16, backgroundColor: '#0d1117', borderRadius: 8, marginBottom: 8, borderWidth: 1, borderColor: '#1f2937' },
  downloadItemLeft: { flexDirection: 'row', alignItems: 'center' },
  downloadItemText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  downloadCloseBtn: { alignSelf: 'stretch', paddingVertical: 12, backgroundColor: '#e50914', borderRadius: 8, marginTop: 12 },
  downloadCloseText: { color: '#fff', fontSize: 14, fontWeight: 'bold', textAlign: 'center' },

  // Brightness overlay style
  brightnessOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    backgroundColor: '#000000',
    zIndex: 5,
  },
});
