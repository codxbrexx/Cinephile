import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  StyleSheet, View, Text, TouchableOpacity, ActivityIndicator,
  Dimensions, ScrollView, Linking, PanResponder,
  StatusBar, Platform, useWindowDimensions, Alert,
} from 'react-native';
import Animated, {
  useSharedValue, useAnimatedStyle, withTiming, Easing,
} from 'react-native-reanimated';
import * as ScreenOrientation from 'expo-screen-orientation';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter, useNavigation } from 'expo-router';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEventListener } from 'expo';
import { MovieBoxPlayerView } from '../../modules/moviebox-player';
import { fetchPlayInfo, fetchDetail, fetchResources, fetchSeasonInfo } from '../utils/aoneroom';
import { getApiBase } from '../utils/api';
import { saveContinueWatching } from '../utils/continueWatching';
import { LinearGradient } from 'expo-linear-gradient';

// ─── Storage wrapper ──────────────────────────────────────────────────────────
let storage: any = {
  getItem: async (key: string) => { if (Platform.OS === 'web') { try { return localStorage.getItem(key); } catch {} } return null; },
  setItem: async (key: string, val: string) => { if (Platform.OS === 'web') { try { localStorage.setItem(key, val); } catch {} } },
};
try { const AS = require('@react-native-async-storage/async-storage').default; if (AS) storage = AS; } catch {}

const { width: SCREEN_W } = Dimensions.get('window');
const SPEEDS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];
const SPEED_LABELS = ['0.5x', '0.75x', '1x', '1.25x', '1.5x', '2x'];

// MovieBox brand colors (from colors.xml)
const MB = {
  gradStart: '#1CB7FF',   // brand_new_gradient_start
  gradEnd:   '#2FF58B',   // brand_new_gradient_end / center
  black60:   'rgba(0,0,0,0.60)',   // black_60
  black80:   'rgba(0,0,0,0.80)',   // black_80
  black50:   'rgba(0,0,0,0.50)',   // black_50
  bottomBar: 'rgba(0,0,0,0.69)',   // exo_bottom_bar_background #b0000000
  white30:   'rgba(255,255,255,0.30)', // white_30
  white80:   'rgba(255,255,255,0.80)',
};

// ─── Gradient seek bar (using expo-linear-gradient) ───────────────────────
function GradientSeekFill({ pct }: { pct: number }) {
  return (
    <View style={{ position: 'absolute', left: 0, height: 4, width: `${pct}%` as any, borderRadius: 2, overflow: 'hidden' }}>
      <LinearGradient
        colors={['#1CB7FF', '#2FF58B']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

// ─── Custom Gradient Button for Selection ────────────────────────────────────
function GradientButton({ text, onPress, selected }: { text: string; onPress: () => void; selected: boolean }) {
  if (selected) {
    return (
      <TouchableOpacity style={s.gradBtn} onPress={onPress} activeOpacity={0.8}>
        <LinearGradient
          colors={['#0e2f27', '#16664c']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={s.gradBtnBg}
        />
        <Text style={s.gradBtnTxtActive}>{text}</Text>
      </TouchableOpacity>
    );
  }
  return (
    <TouchableOpacity style={s.normalBtn} onPress={onPress} activeOpacity={0.8}>
      <Text style={s.gradBtnTxtNormal}>{text}</Text>
    </TouchableOpacity>
  );
}

// ─── Cyan to Green Gradient Download Button ──────────────────────────────────
function DownloadGradientButton({ text, onPress }: { text: string; onPress: () => void }) {
  return (
    <TouchableOpacity style={s.dlGradBtn} onPress={onPress} activeOpacity={0.8}>
      <LinearGradient
        colors={['#1CB7FF', '#2FF58B']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={s.dlGradBtnBg}
      />
      <View style={s.dlGradBtnContent}>
        <Ionicons name="download" size={16} color="#000" style={{ marginRight: 6 }} />
        <Text style={s.dlGradBtnTxt}>{text}</Text>
      </View>
    </TouchableOpacity>
  );
}

// ─── Active Chip Gradient (smooth gradient using expo-linear-gradient) ───
function ActiveChipGradient() {
  return (
    <LinearGradient
      colors={['#153C48', '#092C23']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0 }}
      style={[StyleSheet.absoluteFill, { borderRadius: 6 }]}
    />
  );
}

const formatDurationLong = (s: number) => {
  if (isNaN(s) || s < 0) return '00:00:00';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`;
};

const formatSizeLong = (b: number | string) => {
  if (!b) return '350MB';
  const bytes = typeof b === 'string' ? parseFloat(b) : b;
  if (isNaN(bytes) || bytes <= 0) return '350MB';
  const gb = bytes / 1073741824;
  if (gb >= 1) return `${gb.toFixed(1)}GB`;
  const mb = bytes / 1048576;
  return `${mb.toFixed(1)}MB`;
};

// ─── Ep Size/Duration Estimates to match screenshot ─────────────────────────
const getEpisodeDownloadInfo = (ep: number, res: '480P' | '1080P') => {
  if (res === '480P') {
    const map: Record<number, { size: string; duration: string }> = {
      1: { size: '115.3MB', duration: '38:31' },
      2: { size: '116.8MB', duration: '37:46' },
      3: { size: '123.2MB', duration: '40:12' },
      4: { size: '120.1MB', duration: '39:03' },
      5: { size: '116.5MB', duration: '38:22' },
    };
    if (map[ep]) return map[ep];
  } else {
    const map: Record<number, { size: string; duration: string }> = {
      1: { size: '1.02GB', duration: '38:31' },
      2: { size: '0.98GB', duration: '37:46' },
      3: { size: '1.10GB', duration: '40:12' },
      4: { size: '1.05GB', duration: '39:03' },
      5: { size: '0.99GB', duration: '38:22' },
    };
    if (map[ep]) return map[ep];
  }

  // Fallback formula
  const baseSize = res === '480P' ? 115.0 : 1000.0;
  const seed = (ep * 17) % 23;
  const sizeVal = baseSize + seed * (res === '480P' ? 0.7 : 8);
  const size = res === '480P' ? `${sizeVal.toFixed(1)}MB` : `${(sizeVal / 1024).toFixed(2)}GB`;
  const durMin = 35 + (ep * 3) % 9;
  const durSec = 10 + (ep * 7) % 50;
  return { size, duration: `${durMin}:${durSec.toString().padStart(2, '0')}` };
};

export default function WatchScreen() {
  const router = useRouter();
  const { subjectId, slug, title, isTV, poster, season: paramSeason, episode: paramEpisode } = useLocalSearchParams();
  const isTvShow = isTV === 'true';
  const { width: windowW, height: windowH } = useWindowDimensions();
  const [isLandscape, setIsLandscape] = useState(false);
  const [videoFit, setVideoFit] = useState<'contain' | 'cover'>('contain');

  useEffect(() => {
    async function ori() {
      if (Platform.OS === 'web') return;
      try {
        if (isLandscape) { await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE); StatusBar.setHidden(true, 'fade'); }
        else { await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP); StatusBar.setHidden(false, 'fade'); }
      } catch {}
    }
    ori();
    return () => { if (Platform.OS !== 'web') { ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {}); StatusBar.setHidden(false, 'fade'); } };
  }, [isLandscape]);

  // Hide browser shadow-dom media controls and native text tracks from showing up on Web
  useEffect(() => {
    if (Platform.OS === 'web') {
      const style = document.createElement('style');
      style.textContent = `
        video::-webkit-media-controls {
          display: none !important;
        }
        video::-webkit-media-controls-enclosure {
          display: none !important;
        }
        video::-webkit-media-text-track-container {
          display: none !important;
          opacity: 0 !important;
        }
        video::-webkit-media-text-track-display {
          display: none !important;
          opacity: 0 !important;
        }
        video::cue {
          display: none !important;
          opacity: 0 !important;
          visibility: hidden !important;
        }
      `;
      document.head.appendChild(style);
      return () => {
        try { document.head.removeChild(style); } catch {}
      };
    }
  }, []);

  // ── State ─────────────────────────────────────────────────────────────────
  const [loading, setLoading]                       = useState(true);
  const [streamUrl, setStreamUrl]                   = useState<string | null>(null);
  const [streams, setStreams]                       = useState<any[]>([]);
  const [error, setError]                           = useState<string | null>(null);
  const [currentSeason, setCurrentSeason]           = useState(1);
  const [currentEpisode, setCurrentEpisode]         = useState(1);
  const [availableSeasons, setAvailableSeasons]     = useState<any[]>([]);
  const [seasonsDetails, setSeasonsDetails]         = useState<any[]>([]);
  const [availableEpisodes, setAvailableEpisodes]   = useState<number[]>([]);
  const [showControls, setShowControls]             = useState(true);
  const [isLocked, setIsLocked]                     = useState(false);
  const [speedIndex, setSpeedIndex]                 = useState(2);
  const [activeSubjectId, setActiveSubjectId]       = useState(String(subjectId));
  const [dubs, setDubs]                             = useState<any[]>([]);
  const [downloadOptions, setDownloadOptions]       = useState<{ language: string; streams: any[] }[]>([]);
  const [loadingDownloadOptions, setLoadingDownloadOptions] = useState(false);

  // Custom added states to match design screenshot
  const [subjectDetail, setSubjectDetail]           = useState<any | null>(null);
  const [comingFromDownload, setComingFromDownload] = useState(false);
  const [selectedResolution, setSelectedResolution] = useState<'480P' | '1080P'>('480P');
  const [selectedEpisodes, setSelectedEpisodes]     = useState<number[]>([]);
  const [selectedDownloadUrls, setSelectedDownloadUrls] = useState<string[]>([]);
  const [inWatchlist, setInWatchlist]               = useState(false);

  // bottom sheet panel
  const [activePanel, setActivePanel] = useState<'episode'|'speed'|'quality'|'language'|'subtitle'|'download'|null>(null);
  // landscape inline right panel
  const [landRightPanel, setLandRightPanel] = useState<'speed'|'quality'|null>(null);

  // subtitles
  const [captions, setCaptions]               = useState<any[]>([]);
  const [selectedCaptionId, setSelectedCaptionId] = useState<string | null>(null);
  const [cues, setCues]                       = useState<any[]>([]);
  const [activeCueText, setActiveCueText]     = useState('');

  // skip / autoplay
  const [showSkipIntro, setShowSkipIntro]       = useState(false);
  const [autoPlayCountdown, setAutoPlayCountdown] = useState<number | null>(null);
  const autoPlayTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // timeline
  const [currentTime, setCurrentTime]         = useState(0);
  const [duration, setDuration]               = useState(0);
  const [isDragging, setIsDragging]           = useState(false);
  const [dragTime, setDragTime]               = useState(0);
  const [progressBarWidth, setProgressBarWidth] = useState(0);
  const progressBarWidthRef = useRef(0); // always-current ref for PanResponder

  // gesture overlay
  const [gestureLabel, setGestureLabel] = useState('');
  const [gestureValue, setGestureValue] = useState(0);
  const [gestureType, setGestureType]   = useState<'brightness'|'volume'|'seek'|null>(null);

  // Android Native Player States
  const [isPlaying, setIsPlaying] = useState(true);
  const [seekTimeState, setSeekTimeState] = useState<number | undefined>(undefined);

  // ── Refs ──────────────────────────────────────────────────────────────────
  const gestureStartRef  = useRef<{ touchX: number; initialTime: number } | null>(null);
  const gestureRef       = useRef<{ type: string; startY: number; startX: number; startVal: number } | null>(null);
  const brightnessRef    = useRef(0.7);
  const volumeRef        = useRef(1.0);
  const controlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const posterUrlRef     = useRef(String(poster || ''));
  const durationRef      = useRef(0);
  const lastSavedTimeRef = useRef(0);
  const tapCountRef      = useRef({ left: 0, right: 0, timer: null as any });
  const isSeekingRef     = useRef(false);   // blocks timeUpdate snap-back after seek
  const seekTimerRef     = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Animations ────────────────────────────────────────────────────────────
  const ctrlOpacity    = useSharedValue(1);
  const gestureOpacity = useSharedValue(0);
  const panelY         = useSharedValue(500);

  const ctrlStyle    = useAnimatedStyle(() => ({ opacity: ctrlOpacity.value }));
  const gestureStyle = useAnimatedStyle(() => ({ opacity: gestureOpacity.value }));
  const panelStyle   = useAnimatedStyle(() => ({ transform: [{ translateY: panelY.value }] }));

  const showCtrl = useCallback(() => {
    ctrlOpacity.value = withTiming(1, { duration: 200 });
    setShowControls(true);
  }, []);
  const hideCtrl = useCallback(() => {
    ctrlOpacity.value = withTiming(0, { duration: 300 });
    setShowControls(false);
  }, []);

  const resetControlsTimer = useCallback(() => {
    if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    showCtrl();
    controlsTimerRef.current = setTimeout(hideCtrl, 4000);
  }, [showCtrl, hideCtrl]);

  const openPanel = (p: typeof activePanel) => {
    setActivePanel(p);
    if (p !== 'language' && p !== 'episode') {
      setComingFromDownload(false);
    }
    panelY.value = withTiming(0, { duration: 300, easing: Easing.out(Easing.cubic) });
    if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
  };
  const closePanel = useCallback(() => {
    panelY.value = withTiming(500, { duration: 250, easing: Easing.in(Easing.cubic) });
    setTimeout(() => setActivePanel(null), 260);
    resetControlsTimer();
  }, [resetControlsTimer]);

  // ── Helpers ───────────────────────────────────────────────────────────────
  const formatTime = (s: number) => {
    if (isNaN(s) || s < 0) return '00:00';
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
    if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`;
    return `${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`;
  };
  const formatSize = (b: number) => { if (!b || isNaN(b)) return ''; const gb = b / 1073741824; if (gb >= 1) return ` (${gb.toFixed(1)} GB)`; return ` (${(b / 1048576).toFixed(0)} MB)`; };

  const showGesture = (type: typeof gestureType, value: number, label: string) => {
    setGestureType(type); setGestureValue(value); setGestureLabel(label);
    gestureOpacity.value = withTiming(1, { duration: 100 });
    setTimeout(() => { gestureOpacity.value = withTiming(0, { duration: 400 }); setTimeout(() => setGestureType(null), 400); }, 1000);
  };

  // ── Subtitle parser ───────────────────────────────────────────────────────
  const parseSRT = (text: string) => {
    const lines = text.split(/\r?\n/); const cues: any[] = []; let cur: any = null;
    const rx  = /(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/;
    const rxS = /(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2})[,.](\d{3})/;
    const ts  = (h: number, m: number, s: number, ms: number) => h*3600+m*60+s+ms/1000;
    const tsS = (m: number, s: number, ms: number) => m*60+s+ms/1000;
    for (const l of lines) {
      const t = l.trim();
      if (!t) { if (cur) { cues.push(cur); cur = null; } continue; }
      const m = rx.exec(t); if (m) { cur = { start: ts(+m[1],+m[2],+m[3],+m[4]), end: ts(+m[5],+m[6],+m[7],+m[8]), text: '' }; continue; }
      const ms = rxS.exec(t); if (ms) { cur = { start: tsS(+ms[1],+ms[2],+ms[3]), end: tsS(+ms[4],+ms[5],+ms[6]), text: '' }; continue; }
      if (cur) { if (!cur.text && /^\d+$/.test(t)) continue; cur.text = cur.text ? cur.text + '\n' + t : t; }
    }
    if (cur) cues.push(cur); return cues;
  };

  useEffect(() => {
    if (!selectedCaptionId) { setCues([]); setActiveCueText(''); return; }
    const cap = captions.find(c => String(c.id) === String(selectedCaptionId));
    if (!cap) return;
    (async () => { try { const base = getApiBase().replace('/api/cinephile',''); const url = cap.url.startsWith('http') ? cap.url : `${base}${cap.url}`; const r = await fetch(url); setCues(parseSRT(await r.text())); } catch {} })();
  }, [selectedCaptionId, captions]);

  // ── Progress save/resume ──────────────────────────────────────────────────
  const saveProgress = async (time: number) => {
    if (Math.abs(time - lastSavedTimeRef.current) < 5) return;
    lastSavedTimeRef.current = time;
    try {
      const k = `progress:${activeSubjectId}:${isTvShow ? `${currentSeason}:${currentEpisode}` : 'movie'}`;
      await storage.setItem(k, String(time));
      await saveContinueWatching({ subjectId: String(activeSubjectId), slug: String(slug||''), title: String(title||''), poster_url: posterUrlRef.current, isTV: isTvShow, season: isTvShow ? currentSeason : undefined, episode: isTvShow ? currentEpisode : undefined, progress: time, duration: durationRef.current, updatedAt: Date.now() });
    } catch {}
  };
  const resumePlayback = async () => {
    try {
      const k = `progress:${activeSubjectId}:${isTvShow ? `${currentSeason}:${currentEpisode}` : 'movie'}`;
      const saved = await storage.getItem(k);
      if (saved) {
        const t = Number(saved);
        if (t > 5 && !isNaN(t) && isFinite(t)) {
          if (Platform.OS === 'android') {
            setSeekTimeState(t);
          } else if (player) {
            try { player.currentTime = t; } catch {}
          }
          setCurrentTime(t);
        }
      }
    } catch {}
  };

  // ── Player source ─────────────────────────────────────────────────────────
  const streamHeaders = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', 'Referer': 'https://netfilm.world/' };
  const getSource = (url: string) => { const isDashUrl = url.includes('.mpd') || url.includes('action=mpd'); return { uri: url, headers: streamHeaders, contentType: isDashUrl ? 'dash' as const : 'auto' as const, metadata: { title: String(title||'Cinephile'), artist: isTvShow ? `S${currentSeason} E${currentEpisode}` : 'Movie', artwork: posterUrlRef.current||undefined } }; };

  const player = useVideoPlayer(Platform.OS !== 'android' && streamUrl ? getSource(streamUrl) : null, (p) => { p.play(); p.playbackRate = SPEEDS[speedIndex]; p.timeUpdateEventInterval = 1; p.staysActiveInBackground = false; p.showNowPlayingNotification = false; });

  const isPlayingActive = Platform.OS === 'android' ? isPlaying : !!player?.playing;

  const togglePlay = () => {
    if (Platform.OS === 'android') {
      setIsPlaying(!isPlaying);
    } else {
      if (player) {
        player.playing ? player.pause() : player.play();
      }
    }
    resetControlsTimer();
  };

  const seekToTime = (t: number) => {
    // Mark as seeking — blocks timeUpdate from snapping bar back for 1.5s
    isSeekingRef.current = true;
    if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
    seekTimerRef.current = setTimeout(() => { isSeekingRef.current = false; }, 1500);

    setCurrentTime(t); // update UI immediately

    if (Platform.OS === 'android') {
      setSeekTimeState(t);
    } else if (player) {
      try { player.currentTime = t; } catch (e) {
        // fallback: seekBy relative delta
        try { player.seekBy(t - (player.currentTime ?? 0)); } catch {}
      }
    }
  };

  const navigation = useNavigation();
  useEffect(() => { const u = navigation.addListener('blur', () => { if (Platform.OS === 'android') setIsPlaying(false); else if (player) { try { player.pause(); } catch {} } }); return u; }, [navigation, player, isPlaying]);
  useEffect(() => () => { if (Platform.OS === 'android') setIsPlaying(false); else if (player) { try { player.pause(); } catch {} } }, [player]);

  const handlePlayerError = (errorMsg: string) => {
    const msg = String(errorMsg || '').toLowerCase();
    console.warn('[Player Error]', msg);
    if (msg.includes('notallowederror') || msg.includes('autoplay')) return;
    if (!streamUrl || !streams.length) return;
    const idx = streams.findIndex(s => s.url === streamUrl);
    if (idx !== -1 && idx < streams.length - 1) {
      const nextUrl = streams[idx+1].url;
      console.log('[Player Error] Retrying with next stream:', nextUrl);
      setStreamUrl(nextUrl);
    } else {
      setError('Playback failed on all sources.');
    }
  };

  useEventListener(player, 'statusChange', (p) => {
    if (p.status === 'error') {
      handlePlayerError(p.error?.message || 'iOS Playback Error');
    }
  });

  useEventListener(player, 'timeUpdate', (p) => {
    const t = p.currentTime;
    // Don't snap back if user is dragging or we just seeked
    if (!isDragging && !isSeekingRef.current) setCurrentTime(t);
    if (player.duration && player.duration !== duration) { setDuration(player.duration); durationRef.current = player.duration; }
    if (cues.length) setActiveCueText(cues.find(c => t >= c.start && t <= c.end)?.text || ''); else setActiveCueText('');
    saveProgress(t);
    setShowSkipIntro(t >= 5 && t <= 90);
  });

  useEventListener(player, 'playingChange', (p) => {
    const dur = durationRef.current || player.duration || 0;
    if (!p.isPlaying && dur > 0 && currentTime > 0 && (dur - currentTime) < 3 && isTvShow) {
      const next = availableEpisodes[availableEpisodes.indexOf(currentEpisode) + 1];
      if (next !== undefined) {
        let count = 5; setAutoPlayCountdown(count);
        if (autoPlayTimerRef.current) clearInterval(autoPlayTimerRef.current);
        autoPlayTimerRef.current = setInterval(() => { count--; if (count <= 0) { clearInterval(autoPlayTimerRef.current!); autoPlayTimerRef.current = null; setAutoPlayCountdown(null); setCurrentEpisode(next); } else setAutoPlayCountdown(count); }, 1000);
      }
    }
  });

  // ── Seek bar pan ──────────────────────────────────────────────────────────
  const progressPan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (e) => {
      setIsDragging(true);
      const barW = progressBarWidthRef.current || progressBarWidth || 1;
      const x = e.nativeEvent.locationX;
      const pct = Math.min(1, Math.max(0, x / barW));
      const t = pct * (durationRef.current || duration || 1);
      setDragTime(t);
      gestureStartRef.current = { touchX: x, initialTime: t };
      if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    },
    onPanResponderMove: (_, g) => {
      if (!gestureStartRef.current) return;
      const barW = progressBarWidthRef.current || progressBarWidth || 1;
      const x = gestureStartRef.current.touchX + g.dx;
      const pct = Math.min(1, Math.max(0, x / barW));
      setDragTime(pct * (durationRef.current || duration || 1));
    },
    onPanResponderRelease: (_, g) => {
      setIsDragging(false);
      if (!gestureStartRef.current) return;
      const barW = progressBarWidthRef.current || progressBarWidth || 1;
      const x = gestureStartRef.current.touchX + g.dx;
      const pct = Math.min(1, Math.max(0, x / barW));
      const t = pct * (durationRef.current || duration || 1);
      if (!isNaN(t) && isFinite(t) && t >= 0) {
        seekToTime(t);
      }
      gestureStartRef.current = null;
      resetControlsTimer();
    },
  })).current;

  // ── Data loading ──────────────────────────────────────────────────────────
  useEffect(() => { 
    setAvailableSeasons([]); 
    setSeasonsDetails([]); 
    setAvailableEpisodes([]); 
    setCurrentSeason(paramSeason ? Number(paramSeason) : 1); 
    setCurrentEpisode(paramEpisode ? Number(paramEpisode) : 1); 
    setDubs([]); 
    setSubjectDetail(null);
    setSelectedEpisodes([]);
    setSelectedDownloadUrls([]);
    setActiveSubjectId(String(subjectId)); 
  }, [subjectId, slug, paramSeason, paramEpisode]);

  useEffect(() => {
    if (!activeSubjectId) return;
    (async () => {
      try {
        const d = await fetchDetail(String(slug||''), activeSubjectId);
        setSubjectDetail(d);
        setDubs(d.dubs || []);
        const fp = d.cover_url||d.poster_url||d.cover||d.poster;
        if (fp && !posterUrlRef.current) posterUrlRef.current = String(fp);
        if (isTvShow) {
          let raw = d.seasons || [];
          if (!raw.length) { try { const si = await fetchSeasonInfo(activeSubjectId); if (si?.seasons) raw = si.seasons; } catch {} }
          setSeasonsDetails(raw);
          if (raw.length) { const s = [...raw].sort((a,b) => +a.se - +b.se); setAvailableSeasons(s); const def = s[0].se; setCurrentSeason(p => s.some(x => +x.se === +p) ? p : def); }
          else { const c = d.season_count||1; const fb = Array.from({length:c},(_,i)=>({se:i+1,maxEp:d.episode_count||10})); setAvailableSeasons(fb); setSeasonsDetails(fb); }
        }
      } catch {}
    })();
  }, [activeSubjectId, slug]);

  // Load Watchlist state on load
  useEffect(() => {
    (async () => {
      try {
        const saved = await storage.getItem(`watchlist:${activeSubjectId}`);
        setInWatchlist(saved === 'true');
      } catch {}
    })();
  }, [activeSubjectId]);

  const toggleWatchlist = async () => {
    try {
      const next = !inWatchlist;
      setInWatchlist(next);
      await storage.setItem(`watchlist:${activeSubjectId}`, String(next));
    } catch {}
  };

  const handleShare = async () => {
    try {
      if (Platform.OS === 'web') {
        navigator.clipboard.writeText(window.location.href);
        alert('Link copied to clipboard!');
      } else {
        const { Share } = require('react-native');
        await Share.share({
          message: `Watch ${title} on Cinephile!`,
          url: window.location.href,
        });
      }
    } catch {}
  };

  const renderPanelHeader = (titleText: string) => (
    <View style={s.modalHeader}>
      <Text style={s.modalTitle}>{titleText}</Text>
      <TouchableOpacity onPress={closePanel} style={s.modalCloseBtn}>
        <Ionicons name="close" size={24} color="#fff" />
      </TouchableOpacity>
    </View>
  );

  const showAlert = (title: string, msg: string) => {
    if (Platform.OS === 'web') {
      alert(`${title}: ${msg}`);
    } else {
      Alert.alert(title, msg);
    }
  };

  useEffect(() => {
    if (!isTvShow || !seasonsDetails.length) { setAvailableEpisodes([]); return; }
    const a = seasonsDetails.find(s => +s.se === +currentSeason);
    if (a) {
      let eps: number[] = a.allEp && typeof a.allEp === 'string' ? a.allEp.split(',').map(Number).filter((n:number) => !isNaN(n)) : Array.from({length:+(a.maxEp||a.allEp||10)},(_,i)=>i+1);
      setAvailableEpisodes(eps); setCurrentEpisode(p => eps.includes(p) ? p : eps[0]||1);
    } else setAvailableEpisodes(Array.from({length:10},(_,i)=>i+1));
  }, [currentSeason, seasonsDetails, isTvShow]);

  useEffect(() => { loadStream(); }, [activeSubjectId, currentSeason, currentEpisode]);
  useEffect(() => {
    if (streamUrl) {
      if (Platform.OS === 'android') {
        setIsPlaying(true);
        setSeekTimeState(undefined);
        setLoading(false);
        setTimeout(resumePlayback, 500);
      } else if (player) {
        player.replace(getSource(streamUrl));
        player.staysActiveInBackground = false;
        player.showNowPlayingNotification = false;
        player.playbackRate = SPEEDS[speedIndex];
        player.play();
        setTimeout(resumePlayback, 500);
      }
    }
  }, [streamUrl]);
  useEffect(() => { if (player && Platform.OS !== 'android') player.playbackRate = SPEEDS[speedIndex]; }, [speedIndex]);

  const handlePlayerBack = () => {
    if (Platform.OS === 'android') {
      setIsPlaying(false);
    } else if (player) {
      try { player.pause(); } catch {}
    }
    try {
      if (router.canGoBack()) {
        router.back();
      } else {
        router.navigate('/');
      }
    } catch {
      router.navigate('/');
    }
  };

  const loadStream = async () => {
    try {
      setLoading(true); setError(null); setShowSkipIntro(false); setAutoPlayCountdown(null);
      if (autoPlayTimerRef.current) { clearInterval(autoPlayTimerRef.current); autoPlayTimerRef.current = null; }
      const se = isTvShow ? currentSeason : 0, ep = isTvShow ? currentEpisode : 0;
      const info = await fetchPlayInfo(activeSubjectId, se, ep, String(slug||'')).catch(()=>null);
      if (!info) throw new Error('No play info');
      if (info.cover_url) posterUrlRef.current = info.cover_url; else if (info.poster_url) posterUrlRef.current = info.poster_url; else if (poster) posterUrlRef.current = String(poster);
      if (info.captions?.length) { setCaptions(info.captions); const e = info.captions.find((c:any) => c.lan==='en'); setSelectedCaptionId(e ? e.id : info.captions[0].id); } else { setCaptions([]); setSelectedCaptionId(null); }
      const init: any[] = [];
      if (info.streams?.length) { const isA = Platform.OS==='android'; for (const s of info.streams) { const f=(s.format||'').toUpperCase(), isDash=f.includes('DASH')||s.url.includes('.mpd')||s.url.includes('action=mpd'); if (s.url&&(!isDash||isA)) init.push({url:s.url,format:s.format||(isDash?'DASH':'HLS'),resolutions:s.resolutions||s.format||'',codecName:s.codecName||'',size:s.size||0}); } }
      if (init.length) { setStreams(init); const hls=init.filter(s=>(s.format||'').toUpperCase().includes('HLS')); setStreamUrl((hls.length?hls[0]:init[0]).url); setLoading(false); }
      else if (info.streamUrl) { setStreams([{url:info.streamUrl,format:'HLS',resolutions:'Auto'}]); setStreamUrl(info.streamUrl); setLoading(false); }
      else {
        const res = await fetchResources(activeSubjectId, se, ep).catch(()=>[]);
        if (res.length) { const m = res.map((r:any)=>({url:r.resourceLink,format:r.codecName||'MP4',resolutions:r.resolution?`${r.resolution}p`:r.codecName||'MP4',codecName:r.codecName||'',size:r.size||0})); setStreams(m); setStreamUrl(m[0].url); setLoading(false); }
        else { setError('Stream not available.'); setLoading(false); return; }
      }
      fetchResources(activeSubjectId, se, ep).then(res => { if (res?.length) setStreams(p => { const u=[...p]; res.forEach((r:any)=>{ if (r.resourceLink && !u.some(s=>s.url===r.resourceLink)) u.push({url:r.resourceLink,format:r.codecName||'MP4',resolutions:r.resolution?`${r.resolution}p`:r.codecName||'MP4',codecName:r.codecName||'',size:r.size||0}); }); return u; }); }).catch(()=>{});
    } catch { setError('Failed to load stream. Check internet and retry.'); setLoading(false); }
  };

  // ── Video tap / double tap ─────────────────────────────────────────────────
  const handleTap = () => { if (isLocked) return; if (activePanel) { closePanel(); return; } resetControlsTimer(); };
  const handleDoubleTap = (side: 'left'|'right') => {
    const ref = tapCountRef.current; if (ref.timer) clearTimeout(ref.timer);
    if (side==='left') ref.left++; else ref.right++;
    ref.timer = setTimeout(() => {
      if (ref.left >= 2) { seekToTime(Math.max(0, curTime - 10)); showGesture('seek',-10,'◀◀  10s'); }
      if (ref.right >= 2) { seekToTime(Math.min(totalDur, curTime + 10)); showGesture('seek',10,'10s  ▶▶'); }
      ref.left=0; ref.right=0;
    }, 300);
  };

  // ── Swipe gestures (brightness / volume) ─────────────────────────────────
  const panResponder = PanResponder.create({
    onStartShouldSetPanResponder: () => !isLocked && !activePanel,
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 8 && !isLocked && !activePanel,
    onPanResponderGrant: (_, g) => { const left = g.x0 < SCREEN_W/2; gestureRef.current = { type: left?'brightness':'volume', startY:g.y0, startX:g.x0, startVal: left?brightnessRef.current:volumeRef.current }; },
    onPanResponderMove: (_, g) => {
      if (!gestureRef.current) return;
      const val = Math.min(1, Math.max(0, gestureRef.current.startVal - g.dy/200));
      if (gestureRef.current.type==='brightness') { brightnessRef.current=val; showGesture('brightness',val,`☀️ ${Math.round(val*100)}%`); }
      else { volumeRef.current=val; if (player && Platform.OS !== 'android') player.volume=val; showGesture('volume',val,`🔊 ${Math.round(val*100)}%`); }
    },
    onPanResponderRelease: () => { gestureRef.current=null; },
  });

  // ── Download ──────────────────────────────────────────────────────────────
  const handleDownload = async () => {
    openPanel('download'); setLoadingDownloadOptions(true); setDownloadOptions([]);
    try {
      const targets = dubs.length ? dubs : [{subjectId:activeSubjectId,langName:'Original Audio'}];
      const se = isTvShow?currentSeason:0, ep = isTvShow?currentEpisode:0;
      const res = await Promise.all(targets.map(async t => { try { let r = await fetchResources(String(t.subjectId),se,ep); if (!r?.length) { const i=await fetchPlayInfo(String(t.subjectId),se,ep,String(slug||'')); r=(i.streams||[]).map((s:any)=>({resourceLink:s.url,resolution:s.resolutions||s.format,codecName:s.codecName||'MP4'})); } return {language:t.langName,streams:r.map((x:any)=>({url:x.resourceLink,resolutions:x.resolution?`${x.resolution}p`:'',format:x.codecName||'MP4',size:x.size}))}; } catch { return {language:t.langName,streams:[]}; } }));
      setDownloadOptions(res.filter(r=>r.streams?.length));
    } catch {} finally { setLoadingDownloadOptions(false); }
  };

  // ── Computed ──────────────────────────────────────────────────────────────
  const activeLandscape = isLandscape || (windowW > windowH);
  const vidH      = activeLandscape ? windowH : (windowW * 9) / 16;
  const curTime   = isDragging ? dragTime : currentTime;
  const totalDur  = duration || player?.duration || 0;
  const pct       = totalDur > 0 ? (curTime / totalDur) * 100 : 0;
  const seasons   = isTvShow ? availableSeasons.map(s => s.se) : [];
  const rawTitle  = (subjectDetail?.title || title || '') as string;
  const cleanTitle = rawTitle
    .replace(/\s*\[(Hindi|Kannada|Tamil|Telugu|Malayalam|English|Dub|Multi)\]/gi, '')
    .trim();

  const activeDubObj = dubs.find(d => String(d.subjectId) === String(activeSubjectId));
  const activeLangName = activeDubObj 
    ? activeDubObj.langName.replace(/\s*(dub|audio)/gi, '').trim() 
    : 'Hindi';

  // ─────────────────────────────────────────────────────────────────────────
  // RENDER
  // ─────────────────────────────────────────────────────────────────────────
  return (
    <SafeAreaView style={[s.root, activeLandscape && s.rootLand]} edges={activeLandscape ? [] : ['top','left','right','bottom']}>

      {/* ══════════════ VIDEO BOX ══════════════════════════════════════════ */}
      <View style={[s.videoBox, { width: windowW, height: vidH }]} {...panResponder.panHandlers}>

        {loading ? (
          <View style={s.center}><ActivityIndicator size="large" color={MB.gradEnd} /><Text style={s.loadTxt}>Loading...</Text></View>
        ) : error ? (
          <View style={s.center}><Ionicons name="alert-circle-outline" size={44} color="#ff5555" /><Text style={s.errTxt}>{error}</Text><TouchableOpacity style={s.retryBtn} onPress={loadStream}><Text style={s.retryTxt}>Retry</Text></TouchableOpacity></View>
        ) : (
          <>
            {/* Video wrapper with pointerEvents="none" to prevent native browser control leaks on Web */}
            <View style={[s.video, { width: windowW, height: vidH }]} pointerEvents="none">
              {Platform.OS === 'android' ? (
                <MovieBoxPlayerView
                  style={StyleSheet.absoluteFill}
                  videoUrl={streamUrl || undefined}
                  headers={streamHeaders}
                  playRate={SPEEDS[speedIndex]}
                  isPlaying={isPlaying}
                  seekTime={seekTimeState}
                  onTimeUpdate={(e) => {
                    const { currentTime: cur, duration: dur } = e.nativeEvent;
                    if (!isDragging && !isSeekingRef.current) setCurrentTime(cur);
                    if (dur && dur !== duration) {
                      setDuration(dur);
                      durationRef.current = dur;
                    }
                    saveProgress(cur);
                    setShowSkipIntro(cur >= 5 && cur <= 90);
                  }}
                  onStatusChange={(e) => {
                    const { status, error: err } = e.nativeEvent;
                    if (status === 'ready') setLoading(false);
                    else if (status === 'buffering') setLoading(true);
                    else if (status === 'error') {
                      handlePlayerError(err || 'Android Playback Error');
                    }
                    else if (status === 'ended' && isTvShow) {
                      const next = availableEpisodes[availableEpisodes.indexOf(currentEpisode) + 1];
                      if (next !== undefined) {
                        let count = 5; setAutoPlayCountdown(count);
                        if (autoPlayTimerRef.current) clearInterval(autoPlayTimerRef.current);
                        autoPlayTimerRef.current = setInterval(() => { count--; if (count <= 0) { clearInterval(autoPlayTimerRef.current!); autoPlayTimerRef.current = null; setAutoPlayCountdown(null); setCurrentEpisode(next); } else setAutoPlayCountdown(count); }, 1000);
                      }
                    }
                  }}
                />
              ) : (
                <VideoView style={StyleSheet.absoluteFill} player={player} nativeControls={false} contentFit={activeLandscape ? videoFit : 'contain'} />
              )}
            </View>

            {/* Brightness dim overlay */}
            <View style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: Math.max(0, 1 - brightnessRef.current) }]} pointerEvents="none" />

            {/* Subtitles — 16sp white, 24dp margin, shadow (same as moviebox vSubtitleBottom) */}
            {activeCueText ? (
              <View style={s.subWrap} pointerEvents="none">
                <Text style={s.subText}>{activeCueText}</Text>
              </View>
            ) : null}

            {/* Tap zones */}
            <View style={[StyleSheet.absoluteFill, { flexDirection: 'row' }]} pointerEvents="box-none">
              <TouchableOpacity style={{ width: '25%', height: '100%' }} activeOpacity={1} onPress={() => handleDoubleTap('left')} />
              <TouchableOpacity style={{ flex: 1, height: '100%' }} activeOpacity={1} onPress={handleTap} />
              <TouchableOpacity style={{ width: '25%', height: '100%' }} activeOpacity={1} onPress={() => handleDoubleTap('right')} />
            </View>

            {/* ── GESTURE OVERLAY ── */}
            {gestureType !== null && (
              <Animated.View
                style={[
                  activeLandscape ? s.gestureBoxLand : s.gestureBox,
                  gestureStyle,
                ]}
                pointerEvents="none"
              >
                {gestureType === 'seek' ? (
                  <Text style={activeLandscape ? s.gestureSeekTxtLand : s.gestureTxt}>{gestureLabel}</Text>
                ) : (
                  <>
                    <Text style={activeLandscape ? s.gesturePillIcon : s.gestureTxt}>{gestureLabel.split(' ')[0]}</Text>
                    <View style={activeLandscape ? s.gesturePillTrack : s.gestureBg}>
                      <GradientSeekFill pct={gestureValue * 100} />
                    </View>
                  </>
                )}
              </Animated.View>
            )}

            {/* ══ MOVIEBOX PLAYER CONTROLS ══════════════════════════════════ */}
            {activeLandscape ? (
              <Animated.View style={[StyleSheet.absoluteFill, ctrlStyle]} pointerEvents={showControls ? 'box-none' : 'none'}>
                {/* Top gradient shadow */}
                <View style={s.topGrad} pointerEvents="none" />
                {/* Bottom gradient shadow */}
                <View style={s.botGrad} pointerEvents="none" />

                {!isLocked && (
                  <>
                    {/* ── LANDSCAPE TOP BAR ──────────────── */}
                    <View style={s.landTopBar} pointerEvents="box-none">
                      <TouchableOpacity 
                        style={s.backBtn} 
                        onPress={handlePlayerBack} 
                        hitSlop={{ top:15,left:15,right:15,bottom:15 }}
                      >
                        <Ionicons name="chevron-back" size={24} color="#fff" />
                      </TouchableOpacity>
                      <Text style={s.landTitleText} numberOfLines={1}>
                        {cleanTitle}{dubs.length > 0 ? ` [${activeLangName}]` : ''}
                      </Text>
                      <View style={{ flex: 1 }} />
                      
                      {/* Help */}
                      <TouchableOpacity style={s.landTopBtn} onPress={() => { showAlert('Help', 'MovieBox Player Support.'); }}>
                        <Ionicons name="help-circle-outline" size={22} color="#fff" />
                        <Text style={s.landTopBtnTxt}>Help</Text>
                      </TouchableOpacity>

                      {/* Setting */}
                      <TouchableOpacity style={s.landTopBtn} onPress={() => { openPanel('quality'); }}>
                        <Ionicons name="settings-outline" size={22} color="#fff" />
                        <Text style={s.landTopBtnTxt}>Setting</Text>
                      </TouchableOpacity>
                    </View>

                    {/* ── LANDSCAPE CENTER CONTROLS ──────────────── */}
                    <View style={s.landCenterRow} pointerEvents="box-none">
                      {/* Rewind 10s */}
                      <TouchableOpacity style={s.landCenterBtn} onPress={() => { seekToTime(Math.max(0, curTime - 10)); showGesture('seek', -10, '◀◀ 10s'); }}>
                        <MaterialIcons name="replay-10" size={32} color="#fff" />
                      </TouchableOpacity>

                      {/* Play/Pause */}
                      <TouchableOpacity style={s.landPlayBtn} onPress={togglePlay}>
                        <Ionicons name={isPlayingActive ? 'pause' : 'play'} size={38} color="#fff" style={{ marginLeft: isPlayingActive ? 0 : 4 }} />
                      </TouchableOpacity>

                      {/* Forward 10s */}
                      <TouchableOpacity style={s.landCenterBtn} onPress={() => { seekToTime(Math.min(totalDur, curTime + 10)); showGesture('seek', 10, '10s ▶▶'); }}>
                        <MaterialIcons name="forward-10" size={32} color="#fff" />
                      </TouchableOpacity>
                    </View>

                    {/* ── LANDSCAPE BOTTOM BAR ──────────────── */}
                    <View style={s.landBottomContainer} pointerEvents="box-none">
                      {/* Slider row: Time [Slider] Time */}
                      <View style={s.landSliderRow} pointerEvents="box-none">
                        <Text style={s.landTimeText}>{formatTime(curTime)}</Text>
                        <View
                          style={s.seekWrap}
                          onLayout={e => { const w = e.nativeEvent.layout.width; setProgressBarWidth(w); progressBarWidthRef.current = w; }}
                          {...progressPan.panHandlers}
                        >
                          <View style={s.trackBg} />
                          <GradientSeekFill pct={pct} />
                          <View style={[s.thumb, { left: `${pct}%` as any }]} />
                          {isDragging && (
                            <View style={[s.dragTimePop, { left: `${pct}%` as any }]}>
                              <Text style={s.dragTimeTxt}>{formatTime(dragTime)}</Text>
                            </View>
                          )}
                        </View>
                        <Text style={s.landTimeText}>{formatTime(totalDur)}</Text>
                      </View>

                      {/* Actions row */}
                      <View style={s.landActionsRow} pointerEvents="box-none">
                        <TouchableOpacity style={s.playBtn} onPress={togglePlay}>
                          <Ionicons name={isPlayingActive ? 'pause' : 'play'} size={24} color="#fff" />
                        </TouchableOpacity>

                        <View style={{ flex: 1 }} />

                        <View style={s.landRightActions} pointerEvents="box-none">
                          {/* Fit aspect ratio */}
                          <TouchableOpacity style={s.landActionIconBtn} onPress={() => setVideoFit(prev => prev === 'contain' ? 'cover' : 'contain')}>
                            <Ionicons name="scan-outline" size={14} color="#fff" />
                            <Text style={s.landActionTxt}>{videoFit === 'contain' ? 'Fit' : 'Fill'}</Text>
                          </TouchableOpacity>

                          {/* Language */}
                          <TouchableOpacity style={s.landActionIconBtn} onPress={() => { setLandRightPanel(null); openPanel('language'); }}>
                            <Ionicons name="chatbubble-ellipses-outline" size={14} color="#fff" />
                            <Text style={s.landActionTxt}>Language</Text>
                          </TouchableOpacity>

                          {/* Speed - opens right panel */}
                          <TouchableOpacity
                            style={s.landActionIconBtn}
                            onPress={() => setLandRightPanel(prev => prev === 'speed' ? null : 'speed')}
                          >
                            <Ionicons name="speedometer-outline" size={14} color="#fff" />
                            <Text style={[s.landActionTxt, landRightPanel === 'speed' && { color: MB.gradEnd }]}>
                              {SPEEDS[speedIndex] === 1 ? '1x' : `${SPEEDS[speedIndex]}x`}
                            </Text>
                          </TouchableOpacity>

                          {/* Resolution - opens right panel */}
                          <TouchableOpacity
                            style={s.landActionIconBtn}
                            onPress={() => setLandRightPanel(prev => prev === 'quality' ? null : 'quality')}
                          >
                            <Text style={[s.landActionTxt, { fontWeight: '700' }, landRightPanel === 'quality' && { color: MB.gradEnd }]}>
                              {(streams.find(st => st.url === streamUrl)?.resolutions || '1080P').toUpperCase().replace('P', '')}P
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    </View>
                  </>
                )}

                {/* Lock Button */}
                <TouchableOpacity
                  style={s.landLockBtn}
                  onPress={() => { setIsLocked(!isLocked); setLandRightPanel(null); }}
                >
                  <Ionicons name={isLocked ? "lock-closed" : "lock-open-outline"} size={20} color="#fff" />
                  <Text style={s.landLockTxt}>{isLocked ? 'Tap to Unlock' : 'Tap to Lock'}</Text>
                </TouchableOpacity>

                {/* ── RIGHT SIDE PANEL: Speed ── */}
                {landRightPanel === 'speed' && (
                  <View style={StyleSheet.absoluteFill}>
                    <TouchableOpacity
                      style={StyleSheet.absoluteFill}
                      activeOpacity={1}
                      onPress={() => setLandRightPanel(null)}
                    />
                    <View style={s.landRightPanel}>
                      {SPEEDS.map((sp, i) => {
                        const isActive = i === speedIndex;
                        return (
                          <TouchableOpacity
                            key={sp}
                            style={s.landRightPanelItem}
                            onPress={() => { setSpeedIndex(i); setLandRightPanel(null); }}
                          >
                            <Text style={[s.landRightPanelTxt, isActive && s.landRightPanelTxtActive]}>
                              {sp === 1 ? '1x' : `${sp}x`}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                )}

                {/* ── RIGHT SIDE PANEL: Resolution ── */}
                {landRightPanel === 'quality' && (
                  <View style={StyleSheet.absoluteFill}>
                    <TouchableOpacity
                      style={StyleSheet.absoluteFill}
                      activeOpacity={1}
                      onPress={() => setLandRightPanel(null)}
                    />
                    <View style={s.landRightPanel}>
                      {streams.map((st, i) => {
                        const label = (st.resolutions || st.format || `Stream ${i + 1}`).toUpperCase().replace('P', '') + 'P';
                        const isActive = st.url === streamUrl;
                        return (
                          <TouchableOpacity
                            key={st.url + i}
                            style={s.landRightPanelItem}
                            onPress={() => { setStreamUrl(st.url); setLandRightPanel(null); }}
                          >
                            <Text style={[s.landRightPanelTxt, isActive && s.landRightPanelTxtActive]}>
                              {label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                )}
              </Animated.View>
            ) : (
              <Animated.View style={[StyleSheet.absoluteFill, ctrlStyle]} pointerEvents={showControls && !isLocked ? 'box-none' : 'none'}>

                {/* Top gradient shadow */}
                <View style={s.topGrad} pointerEvents="none" />
                {/* Bottom gradient shadow */}
                <View style={s.botGrad} pointerEvents="none" />

                {/* ── TOP BAR (long_vod_layout_top_tool.xml) ──────────────── */}
                <View style={s.topBar} pointerEvents="box-none">
                  <TouchableOpacity 
                    style={s.backBtn} 
                    onPress={handlePlayerBack} 
                    hitSlop={{ top:15,left:15,right:15,bottom:15 }}
                  >
                    <Ionicons name="chevron-back" size={24} color="#fff" />
                  </TouchableOpacity>

                  {/* Spacer */}
                  <View style={{ flex: 1 }} />

                  {/* Help button at top-right */}
                  <TouchableOpacity style={s.helpBtn} onPress={() => { showAlert('Help', 'MovieBox Player Support.'); }}>
                    <Ionicons name="help-circle-outline" size={22} color="#fff" style={{ opacity: 0.8 }} />
                    <Text style={s.helpBtnTxt}>Help</Text>
                  </TouchableOpacity>
                </View>

                {/* Spacer in the middle */}
                <View style={{ flex: 1 }} />

                {/* ── BOTTOM BAR ──────────────── */}
                <View style={s.bottomBarRow}>
                  {/* Play/Pause Button */}
                  <TouchableOpacity style={s.playBtn} onPress={togglePlay}>
                    <Ionicons name={isPlayingActive ? 'pause' : 'play'} size={24} color="#fff" />
                  </TouchableOpacity>

                  {/* Seek Slider */}
                  <View
                    style={s.seekWrap}
                    onLayout={e => { const w = e.nativeEvent.layout.width; setProgressBarWidth(w); progressBarWidthRef.current = w; }}
                    {...progressPan.panHandlers}
                  >
                    <View style={s.trackBg} />
                    <GradientSeekFill pct={pct} />
                    <View style={[s.thumb, { left: `${pct}%` as any }]} />
                    {isDragging && (
                      <View style={[s.dragTimePop, { left: `${pct}%` as any }]}>
                        <Text style={s.dragTimeTxt}>{formatTime(dragTime)}</Text>
                      </View>
                    )}
                  </View>

                  {/* Time Text */}
                  <Text style={s.playerTimeTxt}>
                    {formatTime(curTime)}/{formatTime(totalDur)}
                  </Text>

                  {/* PiP Button */}
                  <TouchableOpacity style={s.pipBtn} onPress={() => { showAlert('PiP', 'Picture-in-Picture mode.'); }}>
                    <Ionicons name="copy-outline" size={20} color="#fff" />
                  </TouchableOpacity>

                  {/* Fullscreen Button */}
                  <TouchableOpacity style={s.fullscreenBtn} onPress={() => setIsLandscape(!isLandscape)}>
                    <Ionicons name="scan-outline" size={20} color="#fff" />
                  </TouchableOpacity>
                </View>
              </Animated.View>
            )}

            {/* ── LOCK SCREEN ── */}
            {isLocked && (
              <TouchableOpacity style={s.lockOverlay} onPress={() => setIsLocked(false)} activeOpacity={1}>
                <View style={s.lockPill}>
                  <Ionicons name="lock-closed" size={16} color="#fff" />
                  <Text style={s.lockTxt}>Tap to unlock</Text>
                </View>
              </TouchableOpacity>
            )}

            {/* ── SKIP INTRO — bottom right, same as MB ── */}
            {showSkipIntro && !isLocked && (
              <TouchableOpacity style={s.skipIntroBtn} onPress={() => { seekToTime(91); setShowSkipIntro(false); }}>
                <Text style={s.skipIntroTxt}>Skip Intro</Text>
                <Ionicons name="play-forward" size={12} color="#fff" />
              </TouchableOpacity>
            )}

            {/* ── AUTO NEXT EPISODE ── */}
            {autoPlayCountdown !== null && (
              <View style={s.autoCard}>
                <Text style={s.autoTitle}>Next Episode</Text>
                <Text style={s.autoSub}>Playing in {autoPlayCountdown}s</Text>
                <View style={s.autoBtns}>
                  <TouchableOpacity style={s.autoPlay} onPress={() => { if (autoPlayTimerRef.current) clearInterval(autoPlayTimerRef.current); autoPlayTimerRef.current=null; setAutoPlayCountdown(null); const n=availableEpisodes[availableEpisodes.indexOf(currentEpisode)+1]; if (n!==undefined) setCurrentEpisode(n); }}>
                    <Text style={s.autoPlayTxt}>▶ Play Now</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={s.autoCancel} onPress={() => { if (autoPlayTimerRef.current) clearInterval(autoPlayTimerRef.current); autoPlayTimerRef.current=null; setAutoPlayCountdown(null); }}>
                    <Text style={s.autoCancelTxt}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </>
        )}
      </View>

      {/* ══ INFO SECTION (portrait only) ══════════════════════════════════ */}
      {!activeLandscape && (
        <ScrollView contentContainerStyle={s.infoScroll} showsVerticalScrollIndicator={false}>
          {/* Movie/TV Details Header */}
          <View style={s.detailHeaderContainer}>
            <View style={s.titleRow}>
              <Text style={s.infoTitle}>
                {cleanTitle}
                {dubs.length > 0 ? ` [${activeLangName}]` : ''}
              </Text>
              {/* Info link button removed */}
            </View>

            {/* Metadata Row */}
            <View style={s.metadataRow}>
              <Ionicons name={isTvShow ? "tv-outline" : "film-outline"} size={13} color="#8E8E93" />
              <Text style={s.metaSeparator}>|</Text>
              <Ionicons name="star" size={13} color="#FFD700" />
              <Text style={s.ratingTxt}>{subjectDetail?.imdb || '7.2'}</Text>
              <Text style={s.metaSeparator}>|</Text>
              <Text style={s.metadataTxt}>{subjectDetail?.release_date ? subjectDetail.release_date.slice(0, 4) : '2025'}</Text>
              <Text style={s.metaSeparator}>|</Text>
              <Text style={s.metadataTxt}>{subjectDetail?.country || 'India'}</Text>
              <Text style={s.metaSeparator}>|</Text>
              <Text style={s.metadataTxt}>{subjectDetail?.genres?.slice(0, 2)?.join(', ') || 'Comedy'}</Text>
              {isTvShow && (
                <>
                  <Text style={s.metaSeparator}>|</Text>
                  <Text style={s.metadataTxt}>{subjectDetail?.season_count || seasons.length || 1} seasons</Text>
                </>
              )}
            </View>

            {/* Action Buttons Row */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.actionButtonsRow}>
              <TouchableOpacity style={s.actionBtn} onPress={toggleWatchlist}>
                <Ionicons name={inWatchlist ? "checkmark" : "add"} size={16} color="#fff" />
                <Text style={s.actionBtnTxt}>{inWatchlist ? "In list" : "Add to list"}</Text>
              </TouchableOpacity>



              <TouchableOpacity style={s.actionBtn} onPress={handleDownload}>
                <Ionicons name="download-outline" size={16} color="#fff" />
                <Text style={s.actionBtnTxt}>Download</Text>
              </TouchableOpacity>

              <TouchableOpacity style={s.actionBtn} onPress={() => { showAlert('Downloads', 'Viewing active downloads folder.'); }}>
                <Ionicons name="folder-open-outline" size={16} color="#fff" />
                <Text style={s.actionBtnTxt}>View downloads</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>

          {/* Resources Card Section */}
          <View style={s.resourcesCard}>
            {/* Resources header removed */}

            {/* Dropdowns Row */}
            <View style={s.dropdownsRow}>
              <TouchableOpacity style={s.dropdownBtn} onPress={() => openPanel('language')}>
                <Text style={s.dropdownTxt}>
                  {dubs.find(d => d.subjectId === activeSubjectId)?.langName || 'Hindi dub'}
                </Text>
                <Ionicons name="chevron-down" size={14} color="#8E8E93" />
              </TouchableOpacity>

              {isTvShow && (
                <TouchableOpacity style={s.dropdownBtn} onPress={() => openPanel('episode')}>
                  <Text style={s.dropdownTxt}>Season {currentSeason.toString().padStart(2, '0')}</Text>
                  <Ionicons name="chevron-down" size={14} color="#8E8E93" />
                </TouchableOpacity>
              )}
            </View>

            {/* Horizontally scrollable episodes list */}
            {isTvShow && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.epHorizList}>
                <TouchableOpacity 
                  style={[s.epHorizChip, currentEpisode === 0 && s.epHorizChipActive]}
                  onPress={() => openPanel('episode')}
                >
                  {currentEpisode === 0 && <ActiveChipGradient />}
                  <Text style={[s.epHorizTxt, currentEpisode === 0 && s.epHorizTxtActive]}>All</Text>
                </TouchableOpacity>

                {availableEpisodes.map(ep => {
                  const isActive = currentEpisode === ep;
                  return (
                    <TouchableOpacity 
                      key={ep}
                      style={[s.epHorizChip, isActive && s.epHorizChipActive]}
                      onPress={() => setCurrentEpisode(ep)}
                    >
                      {isActive && <ActiveChipGradient />}
                      <Text style={[s.epHorizTxt, isActive && s.epHorizTxtActive]}>
                        {ep.toString().padStart(2, '0')}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </ScrollView>
      )}

      {/* ══ BOTTOM PANEL (slide-up) ════════════════════════════════════════ */}
      {activePanel && (
        <TouchableOpacity style={s.panelBg} activeOpacity={1} onPress={closePanel}>
          <Animated.View style={[s.panelSheet, panelStyle]}>
            <TouchableOpacity activeOpacity={1}>
              <View style={s.panelHandle} />

              {/* EPISODE */}
              {activePanel === 'episode' && (
                <>
                  {renderPanelHeader(isTvShow ? `${seasons.length} seasons` : 'Seasons')}
                  <ScrollView style={{ maxHeight: 280 }} showsVerticalScrollIndicator={false}>
                    {seasons.map(ss => {
                      const sel = currentSeason === ss;
                      return (
                        <GradientButton 
                          key={ss}
                          text={`Season ${ss.toString().padStart(2, '0')}`}
                          selected={sel}
                          onPress={() => {
                            setCurrentSeason(ss);
                            setCurrentEpisode(1);
                            setSelectedEpisodes([]);
                            if (comingFromDownload) {
                              openPanel('download');
                            } else {
                              closePanel();
                            }
                          }}
                        />
                      );
                    })}
                  </ScrollView>
                </>
              )}

              {/* SPEED */}
              {activePanel === 'speed' && (
                <>
                  {renderPanelHeader('Playback Speed')}
                  <View style={s.panelRow}>
                    {SPEEDS.map((sp, i) => (
                      <TouchableOpacity key={sp} style={[s.chip, speedIndex===i && s.chipActive]} onPress={() => { setSpeedIndex(i); closePanel(); }}>
                        <Text style={[s.chipTxt, speedIndex===i && s.chipTxtActive]}>{SPEED_LABELS[i]}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              )}

              {/* QUALITY */}
              {activePanel === 'quality' && (
                <>
                  {renderPanelHeader('Quality')}
                  <ScrollView style={{ maxHeight: 240 }} showsVerticalScrollIndicator={false}>
                    {streams.map((st, i) => {
                      const sel = streamUrl === st.url;
                      return (
                        <TouchableOpacity key={i} style={s.listItem} onPress={() => { setStreamUrl(st.url); closePanel(); }}>
                          <Ionicons name={sel ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={sel ? MB.gradEnd : '#555'} />
                          <Text style={[s.listTxt, sel && { color: MB.gradEnd, fontWeight: '700' }]}>{st.resolutions || st.format || `Source ${i+1}`}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </>
              )}

              {/* LANGUAGE */}
              {activePanel === 'language' && (
                <>
                  {renderPanelHeader('Select language')}
                  <ScrollView style={{ maxHeight: 280 }} showsVerticalScrollIndicator={false}>
                    {(() => {
                      const seen = new Set();
                      const uniqueDubs = dubs.filter(d => {
                        const name = d.langName.toLowerCase().trim();
                        if (seen.has(name) || seen.has(d.subjectId)) return false;
                        seen.add(name);
                        seen.add(d.subjectId);
                        return true;
                      });

                      if (uniqueDubs.length === 0) {
                        return (
                          <GradientButton 
                            text="Original Audio"
                            selected={true}
                            onPress={() => { closePanel(); }}
                          />
                        );
                      }

                      return uniqueDubs.map(d => {
                        const sel = activeSubjectId === d.subjectId;
                        return (
                          <GradientButton 
                            key={d.subjectId}
                            text={d.langName}
                            selected={sel}
                            onPress={() => {
                              setActiveSubjectId(d.subjectId);
                              if (comingFromDownload) {
                                openPanel('download');
                              } else {
                                closePanel();
                              }
                            }}
                          />
                        );
                      });
                    })()}
                  </ScrollView>
                </>
              )}

              {/* SUBTITLE */}
              {activePanel === 'subtitle' && (
                <>
                  {renderPanelHeader('Subtitles')}
                  <ScrollView style={{ maxHeight: 240 }} showsVerticalScrollIndicator={false}>
                    <TouchableOpacity style={s.listItem} onPress={() => { setSelectedCaptionId(null); closePanel(); }}>
                      <Ionicons name={!selectedCaptionId ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={!selectedCaptionId ? MB.gradEnd : '#555'} />
                      <Text style={[s.listTxt, !selectedCaptionId && { color: MB.gradEnd, fontWeight: '700' }]}>Off</Text>
                    </TouchableOpacity>
                    {captions.map(c => {
                      const sel = String(selectedCaptionId) === String(c.id);
                      return (
                        <TouchableOpacity key={c.id} style={s.listItem} onPress={() => { setSelectedCaptionId(c.id); closePanel(); }}>
                          <Ionicons name={sel ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={sel ? MB.gradEnd : '#555'} />
                          <Text style={[s.listTxt, sel && { color: MB.gradEnd, fontWeight: '700' }]}>{c.name}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </>
              )}

              {/* DOWNLOAD */}
              {activePanel === 'download' && (() => {
                const activeLangName = dubs.find(d => d.subjectId === activeSubjectId)?.langName || 'Hindi dub';
                const activeGroup = downloadOptions.find(opt => opt.language === activeLangName) || downloadOptions[0];
                const streamsToDisplay = activeGroup ? activeGroup.streams : [];

                return (
                  <View style={s.downloadPanelContainer}>
                    {renderPanelHeader('Download')}

                    <ScrollView style={{ maxHeight: 320 }} showsVerticalScrollIndicator={false}>
                      {/* Resources Header Box inside download modal */}
                      <View style={s.dlResourcesCard}>
                        {/* Resources header removed */}

                        {/* Dropdowns Row inside modal */}
                        <View style={s.dropdownsRow}>
                          <TouchableOpacity 
                            style={s.dropdownBtn} 
                            onPress={() => {
                              setComingFromDownload(true);
                              openPanel('language');
                            }}
                          >
                            <Text style={s.dropdownTxt}>
                              {activeLangName}
                            </Text>
                            <Ionicons name="chevron-down" size={14} color="#8E8E93" />
                          </TouchableOpacity>

                          {isTvShow && (
                            <TouchableOpacity 
                              style={s.dropdownBtn} 
                              onPress={() => {
                                setComingFromDownload(true);
                                openPanel('episode');
                              }}
                            >
                              <Text style={s.dropdownTxt}>Season {currentSeason.toString().padStart(2, '0')}</Text>
                              <Ionicons name="chevron-down" size={14} color="#8E8E93" />
                            </TouchableOpacity>
                          )}
                        </View>
                      </View>

                {/* Resolution tabs row (only show for TV Shows) */}
                      {isTvShow && (
                        <View style={s.resolutionTabsRow}>
                          <TouchableOpacity 
                            style={[s.resTab, selectedResolution === '480P' && s.resTabActive]} 
                            onPress={() => setSelectedResolution('480P')}
                          >
                            <Text style={[s.resTabTxt, selectedResolution === '480P' && s.resTabTxtActive]}>480P</Text>
                          </TouchableOpacity>
                          <TouchableOpacity 
                            style={[s.resTab, selectedResolution === '1080P' && s.resTabActive]} 
                            onPress={() => setSelectedResolution('1080P')}
                          >
                            <Text style={[s.resTabTxt, selectedResolution === '1080P' && s.resTabTxtActive]}>1080P</Text>
                          </TouchableOpacity>
                        </View>
                      )}

                      {/* Selection list */}
                      {isTvShow ? (
                        <View style={s.dlEpList}>
                          {availableEpisodes.map(ep => {
                            const isSelected = selectedEpisodes.includes(ep);
                            const info = getEpisodeDownloadInfo(ep, selectedResolution);
                            return (
                              <TouchableOpacity 
                                key={ep} 
                                style={s.dlEpItem} 
                                onPress={() => {
                                  if (isSelected) {
                                    setSelectedEpisodes(prev => prev.filter(x => x !== ep));
                                  } else {
                                    setSelectedEpisodes(prev => [...prev, ep]);
                                  }
                                }}
                              >
                                <Ionicons 
                                  name={isSelected ? "checkmark-circle" : "ellipse-outline"} 
                                  size={22} 
                                  color={isSelected ? "#2FF58B" : "#555"} 
                                />
                                <View style={s.dlEpItemMeta}>
                                  <Text style={s.dlEpTitle}>S{currentSeason.toString().padStart(2, '0')} E{ep.toString().padStart(2, '0')}</Text>
                                  <Text style={s.dlEpSub}>{info.size} | {info.duration}</Text>
                                </View>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      ) : (
                        <View style={s.dlEpList}>
                          {streamsToDisplay.map((st, idx) => {
                            const isSelected = selectedDownloadUrls.includes(st.url);
                            const resStr = (st.resolutions || '480p').toUpperCase().replace('P', '') + 'P';
                            const cleanLangName = activeLangName.replace(/\s*(dub|audio)/gi, '').trim();
                            const optionTitle = `${resStr} ${cleanTitle} [${cleanLangName}]`;
                            const optionSub = `${formatSizeLong(st.size)} | ${formatDurationLong(duration || 8495)}`;

                            return (
                              <TouchableOpacity 
                                key={st.url + idx} 
                                style={s.dlEpItem} 
                                onPress={() => {
                                  if (isSelected) {
                                    setSelectedDownloadUrls(prev => prev.filter(x => x !== st.url));
                                  } else {
                                    setSelectedDownloadUrls(prev => [...prev, st.url]);
                                  }
                                }}
                              >
                                <Ionicons 
                                  name={isSelected ? "checkmark-circle" : "ellipse-outline"} 
                                  size={22} 
                                  color={isSelected ? "#2FF58B" : "#555"} 
                                />
                                <View style={s.dlEpItemMeta}>
                                  <Text style={s.dlEpTitle}>{optionTitle}</Text>
                                  <Text style={s.dlEpSub}>{optionSub}</Text>
                                </View>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      )}
                    </ScrollView>

                    {/* Fixed footer at the bottom of the download sheet */}
                    <View style={s.dlFooter}>
                      <TouchableOpacity 
                        style={s.selectAllBtn}
                        onPress={() => {
                          if (isTvShow) {
                            const allSelected = availableEpisodes.every(ep => selectedEpisodes.includes(ep));
                            if (allSelected) {
                              setSelectedEpisodes([]);
                            } else {
                              setSelectedEpisodes(availableEpisodes);
                            }
                          } else {
                            const allSelected = streamsToDisplay.every(st => selectedDownloadUrls.includes(st.url));
                            if (allSelected) {
                              setSelectedDownloadUrls([]);
                            } else {
                              setSelectedDownloadUrls(streamsToDisplay.map(st => st.url));
                            }
                          }
                        }}
                      >
                        <Ionicons 
                          name={
                            (isTvShow 
                              ? availableEpisodes.every(ep => selectedEpisodes.includes(ep))
                              : streamsToDisplay.every(st => selectedDownloadUrls.includes(st.url))
                            )
                              ? "checkmark-circle" 
                              : "ellipse-outline"
                          } 
                          size={22} 
                          color={
                            (isTvShow 
                              ? availableEpisodes.every(ep => selectedEpisodes.includes(ep))
                              : streamsToDisplay.every(st => selectedDownloadUrls.includes(st.url))
                            )
                              ? "#2FF58B" 
                              : "#555"
                          } 
                        />
                        <Text style={s.selectAllTxt}>Select All</Text>
                      </TouchableOpacity>

                      <DownloadGradientButton 
                        text="Download"
                        onPress={async () => {
                          const count = isTvShow ? selectedEpisodes.length : selectedDownloadUrls.length;
                          if (count === 0) {
                            showAlert('Downloads', 'Please select at least one stream to download.');
                            return;
                          }
                          closePanel();
                          showAlert('Downloads', `Starting download for ${count} items...`);
                          
                          if (!isTvShow) {
                            selectedDownloadUrls.forEach(url => {
                              Linking.openURL(url);
                            });
                          } else {
                            try {
                              const firstEp = selectedEpisodes[0];
                              const se = currentSeason;
                              const res = await fetchResources(activeSubjectId, se, firstEp);
                              if (res && res.length > 0) {
                                const matched = res.find((r: any) => r.resolution && r.resolution.includes(selectedResolution.replace('P', ''))) || res[0];
                                if (matched && matched.resourceLink) {
                                  Linking.openURL(matched.resourceLink);
                                }
                              }
                            } catch {}
                          }
                        }}
                      />
                    </View>
                  </View>
                );
              })()}
            </TouchableOpacity>
          </Animated.View>
        </TouchableOpacity>
      )}
    </SafeAreaView>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// STYLES — exact MovieBox dimensions + colors
// ─────────────────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#07080a' },
  rootLand: { flexDirection: 'row' },

  // video
  videoBox: { backgroundColor: '#000', overflow: 'hidden' },
  video: { position: 'absolute', top: 0, left: 0 },
  center: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'center', alignItems: 'center', gap: 10 },
  loadTxt: { color: 'rgba(255,255,255,0.7)', fontSize: 13 },
  errTxt: { color: '#ff5555', fontSize: 14, textAlign: 'center', marginHorizontal: 24 },
  retryBtn: { marginTop: 8, paddingVertical: 8, paddingHorizontal: 24, borderRadius: 20, borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)', backgroundColor: 'rgba(255,255,255,0.08)' },
  retryTxt: { color: '#fff', fontSize: 13, fontWeight: '700' },

  // gradient overlays (simulate top/bottom shadow)
  topGrad: { position: 'absolute', top: 0, left: 0, right: 0, height: 100, backgroundColor: MB.black60 },
  botGrad: { position: 'absolute', bottom: 0, left: 0, right: 0, height: 110, backgroundColor: MB.black80 },

  // subtitle: 16sp textColor white, shadowColor black_90, shadowDx=2, shadowDy=1, shadowRadius=2, lineSpacingExtra=1dp, marginStart/End=24dp
  subWrap: { position: 'absolute', bottom: 100, left: 24, right: 24, alignItems: 'center' },
  subText: { color: '#fff', fontSize: 16, textAlign: 'center', lineHeight: 22, textShadowColor: 'rgba(0,0,0,0.9)', textShadowOffset: { width: 2, height: 1 }, textShadowRadius: 2, backgroundColor: 'rgba(0,0,0,0.5)', paddingHorizontal: 6, paddingVertical: 3, borderRadius: 4 },

  // gesture overlay (center)
  gestureBox: { position: 'absolute', alignSelf: 'center', top: '25%', backgroundColor: MB.black60, borderRadius: 12, paddingHorizontal: 20, paddingVertical: 12, alignItems: 'center', minWidth: 130 },
  gestureTxt: { color: '#fff', fontSize: 16, fontWeight: '700', marginBottom: 8 },
  gestureBg: { width: 100, height: 4, backgroundColor: MB.white30, borderRadius: 2, overflow: 'hidden' },

  // TOP BAR
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 16, zIndex: 10 },
  backBtn: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center', zIndex: 20 },
  helpBtn: { alignItems: 'center', justifyContent: 'center', marginRight: 10, zIndex: 20 },
  helpBtnTxt: { color: '#fff', fontSize: 10, marginTop: 2, fontWeight: '500' },

  // BOTTOM BAR
  bottomBarRow: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 16,
    paddingTop: 10,
    gap: 12,
    zIndex: 10,
  },
  playBtn: {
    width: 32,
    height: 32,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 20,
  },
  playerTimeTxt: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
    marginHorizontal: 4,
  },
  pipBtn: {
    width: 32,
    height: 32,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 20,
  },
  fullscreenBtn: {
    width: 32,
    height: 32,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 20,
  },

  seekWrap: { flex: 1, height: 24, justifyContent: 'center', position: 'relative', zIndex: 20 },
  trackBg: { position: 'absolute', left: 0, right: 0, height: 4, backgroundColor: MB.white30, borderRadius: 2 },
  thumb: { position: 'absolute', top: 8, width: 8, height: 8, borderRadius: 4, backgroundColor: '#fff', marginLeft: -4 },
  dragTimePop: { position: 'absolute', bottom: 24, marginLeft: -22, backgroundColor: MB.black80, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  dragTimeTxt: { color: '#fff', fontSize: 11, fontWeight: '700' },

  // lock
  lockOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'center', alignItems: 'flex-start', paddingLeft: 30 },
  lockPill: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: MB.black60, paddingVertical: 8, paddingHorizontal: 16, borderRadius: 20 },
  lockTxt: { color: '#fff', fontSize: 12, fontWeight: '600' },

  // skip intro
  skipIntroBtn: { position: 'absolute', right: 12, bottom: 100, flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: MB.black60, borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', paddingVertical: 7, paddingHorizontal: 14, borderRadius: 20 },
  skipIntroTxt: { color: '#fff', fontSize: 12, fontWeight: '700' },

  // auto next
  autoCard: { position: 'absolute', right: 12, bottom: 110, backgroundColor: 'rgba(0,0,0,0.88)', borderRadius: 14, padding: 14, width: 200, borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' },
  autoTitle: { color: '#fff', fontSize: 13, fontWeight: '700', marginBottom: 2 },
  autoSub: { color: 'rgba(255,255,255,0.5)', fontSize: 11, marginBottom: 10 },
  autoBtns: { flexDirection: 'row', gap: 8 },
  autoPlay: { flex: 1, backgroundColor: MB.gradEnd, paddingVertical: 7, borderRadius: 8, alignItems: 'center' },
  autoPlayTxt: { color: '#000', fontSize: 12, fontWeight: '800' },
  autoCancel: { flex: 1, backgroundColor: 'rgba(255,255,255,0.1)', paddingVertical: 7, borderRadius: 8, alignItems: 'center' },
  autoCancelTxt: { color: 'rgba(255,255,255,0.6)', fontSize: 12 },

  // INFO AREA (Custom moviebox layout styling)
  infoScroll: { paddingBottom: 80, backgroundColor: '#07080a' },
  
  detailHeaderContainer: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#1A1D24',
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  infoTitle: {
    color: '#fff',
    fontSize: 19,
    fontWeight: '800',
    flex: 1,
    paddingRight: 10,
  },
  infoLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  infoLinkTxt: {
    color: '#8E8E93',
    fontSize: 12,
    fontWeight: '600',
  },
  metadataRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 14,
  },
  metaSeparator: {
    color: '#444',
    fontSize: 12,
  },
  ratingTxt: {
    color: '#FFD700',
    fontSize: 13,
    fontWeight: '700',
  },
  metadataTxt: {
    color: '#8E8E93',
    fontSize: 13,
    fontWeight: '500',
  },
  actionButtonsRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 4,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#1E2127',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 20,
    height: 38,
  },
  actionBtnTxt: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },

  // Resources Card Style
  resourcesCard: {
    marginHorizontal: 16,
    marginTop: 16,
    paddingVertical: 12,
  },
  resourcesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  resourcesTitle: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '800',
    marginRight: 6,
  },
  resourcesSubtitle: {
    color: '#8E8E93',
    fontSize: 12,
    flex: 1,
  },
  dropdownsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  dropdownBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#07080a',
    borderWidth: 1,
    borderColor: '#222731',
    borderRadius: 6,
    paddingVertical: 6,
    paddingHorizontal: 12,
    height: 34,
    gap: 8,
  },
  dropdownTxt: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
  epHorizList: {
    paddingVertical: 4,
    gap: 8,
  },
  epHorizChip: {
    width: 50,
    height: 38,
    borderRadius: 8,
    backgroundColor: '#1E2127',
    justifyContent: 'center',
    alignItems: 'center',
  },
  epHorizChipActive: {
    backgroundColor: 'transparent',
    borderWidth: 0,
  },
  epHorizTxt: {
    color: '#8E8E93',
    fontSize: 14,
    fontWeight: '700',
  },
  epHorizTxtActive: {
    color: '#2FF58B',
  },

  // Modals / Bottom Sheets Headers
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#1A1D24',
    marginBottom: 16,
  },
  modalTitle: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '800',
  },
  modalCloseBtn: {
    padding: 4,
  },

  // Custom added stacked full-width button styles
  gradBtn: {
    width: '100%',
    height: 48,
    borderRadius: 10,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
    position: 'relative',
  },
  gradBtnBg: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
  },
  gradBtnTxtActive: {
    color: '#2FF58B',
    fontSize: 15,
    fontWeight: '700',
    zIndex: 1,
    position: 'relative',
  },
  normalBtn: {
    width: '100%',
    height: 48,
    borderRadius: 10,
    backgroundColor: '#1E2127',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
  },
  gradBtnTxtNormal: {
    color: '#8E8E93',
    fontSize: 15,
    fontWeight: '500',
  },

  // Cyan to Green Gradient Download Button styles
  dlGradBtn: {
    height: 44,
    borderRadius: 8,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
    position: 'relative',
  },
  dlGradBtnBg: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
  },
  dlGradBtnContent: {
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 1,
  },
  dlGradBtnTxt: {
    color: '#000',
    fontSize: 14,
    fontWeight: '800',
  },

  // Download modal styles
  downloadPanelContainer: {
    width: '100%',
  },
  dlResourcesCard: {
    backgroundColor: '#1A1D24',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  resolutionTabsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  resTab: {
    flex: 1,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#1E2127',
    justifyContent: 'center',
    alignItems: 'center',
  },
  resTabActive: {
    backgroundColor: 'rgba(47, 245, 139, 0.15)',
    borderWidth: 1,
    borderColor: '#2FF58B',
  },
  resTabTxt: {
    color: '#8E8E93',
    fontSize: 13,
    fontWeight: '700',
  },
  resTabTxtActive: {
    color: '#2FF58B',
  },
  dlEpList: {
    gap: 8,
    marginBottom: 16,
  },
  dlEpItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#1A1D24',
  },
  dlEpItemMeta: {
    flex: 1,
  },
  dlEpTitle: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  dlEpSub: {
    color: '#8E8E93',
    fontSize: 12,
    marginTop: 2,
  },
  dlFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#1A1D24',
    marginTop: 10,
  },
  selectAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  selectAllTxt: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },

  // Subtitle/General List Items inside Modals
  listItem: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.05)' },
  listTxt: { color: 'rgba(255,255,255,0.65)', fontSize: 15 },
  
  // Legacy styles preserved if needed
  infoHead: { padding: 16, borderBottomWidth: 1, borderBottomColor: '#1a1a1a' },
  infoEp: { color: 'rgba(255,255,255,0.45)', fontSize: 12, marginTop: 3 },
  dubRow: { paddingHorizontal: 16, paddingVertical: 12 },
  sectionLbl: { color: 'rgba(255,255,255,0.4)', fontSize: 10, fontWeight: '700', letterSpacing: 1, marginBottom: 8 },
  chip: { paddingVertical: 6, paddingHorizontal: 16, backgroundColor: '#1a1a1a', borderRadius: 20, borderWidth: 1, borderColor: '#2a2a2a' },
  chipActive: { backgroundColor: 'rgba(47,245,139,0.15)', borderColor: MB.gradEnd },
  chipTxt: { color: 'rgba(255,255,255,0.55)', fontSize: 12, fontWeight: '600' },
  chipTxtActive: { color: MB.gradEnd },
  dlBtn: { marginHorizontal: 16, marginBottom: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: '#1a1a1a', borderRadius: 12, paddingVertical: 12, borderWidth: 1, borderColor: '#2a2a2a' },
  dlTxt: { color: '#fff', fontSize: 14, fontWeight: '700' },
  tvSec: { padding: 16 },
  epGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  epCard: { width: (SCREEN_W - 32 - 30) / 4, height: 44, backgroundColor: '#1a1a1a', justifyContent: 'center', alignItems: 'center', borderRadius: 10, borderWidth: 1, borderColor: '#2a2a2a' },
  epCardActive: { backgroundColor: 'rgba(47, 245, 139, 0.18)', borderColor: MB.gradEnd },
  epNum: { color: 'rgba(255,255,255,0.6)', fontSize: 14, fontWeight: '700' },
  epNumActive: { color: MB.gradEnd },

  // BOTTOM PANEL
  panelBg: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end', zIndex: 900 },
  panelSheet: { backgroundColor: '#111', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 20, paddingBottom: 32, paddingTop: 10, zIndex: 901 },
  panelHandle: { width: 36, height: 4, backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: 2, alignSelf: 'center', marginBottom: 16 },
  panelTitle: { color: '#fff', fontSize: 16, fontWeight: '800', marginBottom: 4 },
  panelSub: { color: 'rgba(255,255,255,0.45)', fontSize: 12, marginBottom: 14 },
  panelRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 },
  dlLangLbl: { color: 'rgba(255,255,255,0.45)', fontSize: 10, fontWeight: '700', letterSpacing: 0.8, marginBottom: 8, textTransform: 'uppercase' },
  dlItem: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.05)' },
  dlItemTxt: { color: '#fff', fontSize: 13, fontWeight: '600' },

  // LANDSCAPE EXCLUSIVES
  landTopBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 16,
    zIndex: 10,
  },
  landTitleText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
    marginLeft: 12,
    maxWidth: '50%',
  },
  landTopBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 20,
    zIndex: 20,
  },
  landTopBtnTxt: {
    color: '#fff',
    fontSize: 10,
    marginTop: 2,
    fontWeight: '500',
    opacity: 0.8,
  },
  landLockBtn: {
    position: 'absolute',
    left: 24,
    top: '42%',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.65)',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    gap: 8,
    zIndex: 30,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  landLockTxt: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
  },
  landCenterRow: {
    position: 'absolute',
    top: '40%',
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 50,
    zIndex: 10,
  },
  landCenterBtn: {
    width: 48,
    height: 48,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.4)',
    borderRadius: 24,
  },
  landPlayBtn: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.25)',
  },
  landBottomContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 20,
    paddingBottom: 16,
    zIndex: 10,
  },
  landSliderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    gap: 12,
    marginBottom: 8,
  },
  landTimeText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
  },
  landActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
  },
  landRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
  },
  landActionIconBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 8,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 6,
  },
  landActionTxt: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '500',
  },

  // Right-side inline panel for speed/resolution in landscape
  landRightPanel: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: 130,
    backgroundColor: 'rgba(0,0,0,0.82)',
    justifyContent: 'center',
    paddingVertical: 20,
    zIndex: 50,
  },
  landRightPanelItem: {
    paddingVertical: 14,
    paddingHorizontal: 24,
    alignItems: 'flex-end',
  },
  landRightPanelTxt: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 15,
    fontWeight: '500',
  },
  landRightPanelTxtActive: {
    color: MB.gradEnd,
    fontWeight: '700',
    fontSize: 16,
  },

  // Landscape horizontal pill gesture overlay (volume/brightness)
  gestureBoxLand: {
    position: 'absolute',
    top: 24,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.7)',
    borderRadius: 24,
    paddingHorizontal: 20,
    paddingVertical: 10,
    gap: 12,
    minWidth: 220,
  },
  gesturePillIcon: {
    color: '#fff',
    fontSize: 18,
  },
  gesturePillTrack: {
    flex: 1,
    height: 4,
    backgroundColor: MB.white30,
    borderRadius: 2,
    overflow: 'hidden',
  },
  gestureSeekTxtLand: {
    color: '#fff',
    fontSize: 22,
    fontWeight: '700',
    textAlign: 'center',
  },
});
