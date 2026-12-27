import React, { useState, useCallback, useEffect, useRef, lazy, Suspense } from 'react';
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { FaPlay, FaStar, FaChevronLeft, FaSpinner } from 'react-icons/fa';
import { BiCalendar, BiTime, BiGlobe } from 'react-icons/bi';
import { MdHighQuality } from 'react-icons/md';
import { useCinephileDetail } from '../../../hooks/useCinephileDetail';
import { useCinephileStream } from '../../../hooks/useCinephileStream';
import { fetchWithCache, getApiBase } from '../../../utils/cinephileCache';
import SEO from '../SEO';
import DetailPageSkeleton from '../reused/DetailPageSkeleton';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../../../firebase';
import { useWatchTimeTracker } from '../../../hooks/useWatchTimeTracker';
import Sub2UnlockModal, { isYtUnlocked } from '../../../components/Sub2UnlockModal';

const VideoJsPlayer = lazy(() => import('../../../components/VideoJsPlayer'));

// ── Inline VideoPlayer (reuses the logic from existing player) ────────────────
function EmbeddedPlayer({ streamUrl, streamFormat, fallbackUrl, qualities = [], subtitles = [], title, languages = [], activeLang, onLangChange, isLoading }) {
  const isDash = streamFormat === 'dash';
  const isHls = streamFormat === 'hls';

  const mimeType = isDash
    ? 'application/dash+xml'
    : isHls
      ? 'application/x-mpegURL'
      : 'video/mp4';

  if (!streamUrl) return null;

  return (
    <div className="w-full aspect-video bg-black rounded-2xl overflow-hidden ring-1 ring-white/10 shadow-2xl relative">
      <Suspense fallback={
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/95 gap-3 z-10">
          <div className="w-10 h-10 rounded-full border-2 border-red-600/30 border-t-red-500 animate-spin" />
          <p className="text-gray-400 text-xs animate-pulse">Loading player…</p>
        </div>
      }>
        <VideoJsPlayer
          url={streamUrl}
          mimeType={mimeType}
          fallbackUrl={fallbackUrl}
          qualities={qualities}
          subtitles={subtitles}
          title={title}
          languages={languages}
          activeLang={activeLang}
          onLangChange={onLangChange}
          isLoading={isLoading}
        />
      </Suspense>
    </div>
  );
}

// ── MovieBoxOnline Iframe Player ───────────────────────────────────────────────
function NetfilmIframePlayer({ slug, subjectId, season = 1, episode = 1, isTV = false, isPhone = false }) {
  const [iframeLoading, setIframeLoading] = useState(true);
  const [containerWidth, setContainerWidth] = useState(1028);
  const containerRef = useRef(null);

  // Track actual container width for proportional scaling (prevents empty right strips)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setContainerWidth(el.getBoundingClientRect().width || el.clientWidth || window.innerWidth);
    const observer = new ResizeObserver((entries) => {
      for (let entry of entries) {
        if (entry.contentRect.width > 0) {
          const fsEl = document.fullscreenElement ||
            document.webkitFullscreenElement ||
            document.mozFullScreenElement ||
            document.msFullscreenElement;
          if (fsEl === el || cssFsRef.current) {
            if (entry.contentRect.height > 0) {
              setViewport({
                w: entry.contentRect.width,
                h: entry.contentRect.height,
              });
            }
          } else {
            setContainerWidth(entry.contentRect.width);
          }
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const [isMobileOrTablet, setIsMobileOrTablet] = useState(false);

  useEffect(() => {
    const checkDevice = () => {
      const ua = navigator.userAgent || navigator.vendor || window.opera;
      const isMobileUA = /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini|mobile|tablet/i.test(ua);
      const isIPadOS = (navigator.maxTouchPoints && navigator.maxTouchPoints > 2 && /Macintosh/.test(ua));
      setIsMobileOrTablet(isMobileUA || isIPadOS);
    };
    checkDevice();
  }, []);

  const [isFs, setIsFs] = useState(false);
  const [viewport, setViewport] = useState(() => ({
    w: Math.min(window.innerWidth, document.documentElement.clientWidth || window.innerWidth),
    h: window.innerHeight,
  }));

  useEffect(() => {
    const syncViewport = () => {
      const fsEl = document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement;
      if (containerRef.current && (fsEl === containerRef.current || cssFsRef.current)) {
        const rect = containerRef.current.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          setViewport({
            w: rect.width,
            h: rect.height,
          });
          return;
        }
      }
      setViewport({
        w: Math.min(window.innerWidth, document.documentElement.clientWidth || window.innerWidth),
        h: window.innerHeight,
      });
    };

    const handleFsChange = () => {
      const fsEl = document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement;
      setIsFs(!!fsEl);
      if (!fsEl) {
        setOrientationLockFailed(false);
        try { window.screen?.orientation?.unlock?.(); } catch { /* ignore */ }
      }
      syncViewport();
      requestAnimationFrame(syncViewport);
    };

    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    document.addEventListener('mozfullscreenchange', handleFsChange);
    document.addEventListener('MSFullscreenChange', handleFsChange);
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);

    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
      document.removeEventListener('mozfullscreenchange', handleFsChange);
      document.removeEventListener('MSFullscreenChange', handleFsChange);
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
    };
  }, []);

  const [cssFs, setCssFs] = useState(false);
  const [orientationLockFailed, setOrientationLockFailed] = useState(false);
  const effectiveFs = isFs || cssFs;
  const cssFsRef = useRef(false);
  cssFsRef.current = cssFs;

  useEffect(() => {
    if (!effectiveFs || viewport.w >= viewport.h) {
      setOrientationLockFailed(false);
      return;
    }
    if (!isMobileOrTablet || orientationLockFailed) return;
    // Fallback if native orientation.lock('landscape') resolves without rotating within 450ms
    const timer = setTimeout(() => {
      setOrientationLockFailed(true);
    }, 450);
    return () => clearTimeout(timer);
  }, [effectiveFs, isMobileOrTablet, orientationLockFailed, viewport.w, viewport.h]);

  useEffect(() => {
    if (!cssFs) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setCssFs(false);
        setOrientationLockFailed(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cssFs]);

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;

    if (effectiveFs) {
      const fsEl = document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement;
      if (fsEl) {
        const exitFs = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen || document.msExitFullscreen;
        if (exitFs) {
          try { await exitFs.call(document); } catch { /* ignore */ }
        }
      }
      setCssFs(false);
      setOrientationLockFailed(false);
      try { window.screen?.orientation?.unlock?.(); } catch { /* ignore */ }
      return;
    }

    const reqFs = el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen || el.msRequestFullscreen;
    if (reqFs) {
      try {
        await reqFs.call(el);
        if (window.screen?.orientation?.lock) {
          try {
            await window.screen.orientation.lock('landscape');
          } catch {
            setOrientationLockFailed(true);
          }
        } else {
          setOrientationLockFailed(true);
        }
        return;
      } catch { /* fallback to CSS fullscreen */ }
    }

    // Fallback CSS fullscreen if native Fullscreen API is unavailable or blocked
    setOrientationLockFailed(true);
    setCssFs(true);
  }, [effectiveFs]);

  // Detect mobile layout (Normal Phone Mode vs Desktop / Desktop Site Mode).
  // When user turns ON "Desktop site" on phone, navigator.userAgent becomes desktop
  // and containerWidth becomes >= 900px, so it automatically uses the Desktop 1544x642 crop.
  const isMobileLayout = !effectiveFs && (isMobileOrTablet || containerWidth < 900);

  const idParam = subjectId ? `id=${encodeURIComponent(subjectId)}&` : '';
  const tvParams = isTV
    ? `detailSe=${season}&detailEp=${episode}&type=/tv/detail`
    : 'type=/movie/detail';
  const iframeSrc = `https://movieboxonline.net/play/${encodeURIComponent(slug)}?${idParam}${tvParams}`;

  useEffect(() => {
    setIframeLoading(true);
    const timer = setTimeout(() => {
      setIframeLoading(false);
    }, 2500);
    return () => clearTimeout(timer);
  }, [iframeSrc]);

  // Unified pure 16:9 video-only crop across ALL devices (PC, Laptop, Tablet, Mobile).
  // Removes top title bar, bottom description/metadata row, and right sidebar so only
  // the clean video player and its built-in controls are visible:
  // x=[28..1186] (1158px), y=[120..766] (646px)
  const CROP_LEFT = 28;
  const CROP_RIGHT = 414;
  const CROP_TOP = 120;
  const CROP_BOTTOM = 1110;
  const CROP_WIDTH = 1600 - CROP_LEFT - CROP_RIGHT;
  const CROP_HEIGHT = 1876 - CROP_TOP - CROP_BOTTOM;
  const CLIP_RIGHT = CROP_RIGHT;

  const shouldRotateLandscape = effectiveFs && isMobileOrTablet && orientationLockFailed && viewport.h > viewport.w;
  const activeWidth = shouldRotateLandscape
    ? viewport.h
    : (effectiveFs ? viewport.w : Math.max(200, containerWidth));
  const activeHeight = shouldRotateLandscape
    ? viewport.w
    : (effectiveFs ? viewport.h : (activeWidth * (CROP_HEIGHT / CROP_WIDTH)));

  // In fullscreen, fit inside both width and height so nothing overflows vertically
  const scale = effectiveFs
    ? Math.min(activeWidth / CROP_WIDTH, activeHeight / CROP_HEIGHT)
    : activeWidth / CROP_WIDTH;
  const leftOffset = effectiveFs
    ? (activeWidth / 2 - (CROP_LEFT + CROP_WIDTH / 2) * scale)
    : -CROP_LEFT * scale;

  // Center vertically when in fullscreen mode, otherwise align CROP_TOP to top=0
  const topOffset = effectiveFs
    ? (activeHeight / 2 - (CROP_TOP + CROP_HEIGHT / 2) * scale)
    : -CROP_TOP * scale;

  // Exact cropped video frame rectangle inside containerRef (identical algebra for inline & fullscreen)
  const videoLeft = leftOffset + CROP_LEFT * scale;
  const videoTop = topOffset + CROP_TOP * scale;
  const videoWidth = CROP_WIDTH * scale;
  const videoHeight = CROP_HEIGHT * scale;

  // Transparent hitbox over the iframe player's bottom-right `[ ]` fullscreen icon (in 1158x646 space)
  // Desktop (`!isCompactTouch`): `[ ]` sits around right 24..41 (center ~33), bottom 8.5..25.7 (center ~17)
  // Mobile (`isCompactTouch`): `[ ]` sits around right 12.1..29.1 (center ~20.6), bottom 6.6..22.0 (center ~14.3)
  const FS_OVERLAY_RIGHT = 22;
  const FS_OVERLAY_BOTTOM = 6;
  const FS_OVERLAY_WIDTH = 22;
  const FS_OVERLAY_HEIGHT = 22;

  const isCompactTouch = isMobileOrTablet || activeWidth < 768;
  const fsCenterRight = isCompactTouch ? 20.6 : (FS_OVERLAY_RIGHT + FS_OVERLAY_WIDTH / 2);
  const fsCenterBottom = isCompactTouch ? 14.3 : (FS_OVERLAY_BOTTOM + FS_OVERLAY_HEIGHT / 2);
  const fsOverlayWidth = isCompactTouch
    ? Math.max(effectiveFs ? 24 : 15, FS_OVERLAY_WIDTH * scale)
    : FS_OVERLAY_WIDTH * scale;
  const fsOverlayHeight = isCompactTouch
    ? Math.max(effectiveFs ? 22 : 14, FS_OVERLAY_HEIGHT * scale)
    : FS_OVERLAY_HEIGHT * scale;
  const fsOverlayRight = isCompactTouch
    ? Math.max(0, fsCenterRight * scale - fsOverlayWidth / 2)
    : FS_OVERLAY_RIGHT * scale;
  const fsOverlayBottom = isCompactTouch
    ? Math.max(0, fsCenterBottom * scale - fsOverlayHeight / 2)
    : FS_OVERLAY_BOTTOM * scale;

  return (
    <>
      <div
        ref={containerRef}
        style={effectiveFs ? undefined : { aspectRatio: `${CROP_WIDTH} / ${CROP_HEIGHT}` }}
        className={
          cssFs
            ? 'fixed inset-0 z-[99999] bg-black overflow-hidden'
            : isFs
              ? 'relative w-screen h-screen bg-black overflow-hidden z-10'
              : `relative w-full overflow-hidden bg-[#070b14] ${isPhone ? 'rounded-none' : 'rounded-none md:rounded-xl md:shadow-2xl'} z-10`
        }
      >
        {iframeLoading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#070b14]/90 backdrop-blur-sm z-20 text-white gap-4 pointer-events-none">
            <FaSpinner className="animate-spin text-red-600 text-3xl md:text-4xl" />
            <p className="text-gray-400 text-xs md:text-sm font-medium animate-pulse">Establishing secure connection to streaming server...</p>
          </div>
        )}

        <div
          style={
            shouldRotateLandscape
              ? {
                  width: `${viewport.h}px`,
                  height: `${viewport.w}px`,
                  left: '50%',
                  top: '50%',
                  transform: 'translate(-50%, -50%) rotate(90deg)',
                  transformOrigin: 'center center',
                }
              : undefined
          }
          className={
            shouldRotateLandscape
              ? 'absolute overflow-hidden bg-black'
              : effectiveFs
                ? 'absolute inset-0 overflow-hidden bg-black'
                : `absolute inset-0 overflow-hidden bg-[#070b14] ${isPhone ? 'rounded-none' : 'rounded-none md:rounded-xl'} isolate`
          }
        >
          <iframe
            key={iframeSrc}
            src={iframeSrc}
            referrerPolicy="no-referrer"
            onLoad={() => setIframeLoading(false)}
            style={{
              width: '1600px',
              minWidth: '1600px',
              maxWidth: 'none',
              height: '1876px',
              minHeight: '1876px',
              maxHeight: 'none',
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
              left: `${leftOffset}px`,
              top: `${topOffset}px`,
              '--iframe-scale': scale,
              '--iframe-left': `${leftOffset}px`,
              '--iframe-top': `${topOffset}px`,
              clipPath: `inset(${CROP_TOP}px ${CLIP_RIGHT}px ${CROP_BOTTOM}px ${Math.max(0, CROP_LEFT)}px)`,
              WebkitClipPath: `inset(${CROP_TOP}px ${CLIP_RIGHT}px ${CROP_BOTTOM}px ${Math.max(0, CROP_LEFT)}px)`,
            }}
            className="absolute border-none z-10"
            scrolling="no"
            allow="autoplay; encrypted-media; fullscreen 'none'"
          />
          {!effectiveFs && (
            <div className={`pointer-events-none absolute inset-0 ${isPhone ? 'rounded-none' : 'rounded-none md:rounded-xl'} ring-1 ring-inset ring-white/10 z-20`} />
          )}

          {!iframeLoading && (
            <div
              className="pointer-events-none absolute z-30"
              style={{
                left: `${videoLeft}px`,
                top: `${videoTop}px`,
                width: `${videoWidth}px`,
                height: `${videoHeight}px`,
              }}
            >
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  e.currentTarget.blur();
                  toggleFullscreen();
                }}
                title={effectiveFs ? 'Exit Fullscreen' : 'Fullscreen'}
                aria-label={effectiveFs ? 'Exit Fullscreen' : 'Fullscreen'}
                style={{
                  right: `${fsOverlayRight}px`,
                  bottom: `${fsOverlayBottom}px`,
                  width: `${fsOverlayWidth}px`,
                  height: `${fsOverlayHeight}px`,
                  borderRadius: `${4 * scale}px`,
                  WebkitTapHighlightColor: 'transparent',
                }}
                className="pointer-events-auto absolute bg-transparent md:hover:bg-white/15 active:bg-white/20 outline-none focus:outline-none touch-manipulation select-none transition-colors cursor-pointer"
              />
            </div>
          )}
        </div>
      </div>
    </>
  );
}

// ── Main Detail + Stream Page ─────────────────────────────────────────────────
export default function CinephileDetail() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const subjectIdFromUrl = searchParams.get('sid');
  const [playing, setPlaying] = useState(false);
  const [user, setUser] = useState(undefined); // undefined = loading, null = not logged in
  const [isSubUnlockOpen, setIsSubUnlockOpen] = useState(false);

  // Track Firebase auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
    });
    return () => unsubscribe();
  }, []);

  const [useNetfilmPlayer, setUseNetfilmPlayer] = useState(false);
  const [season, setSeason] = useState(() => {
    const s = Number(searchParams.get('se') || searchParams.get('season'));
    return s > 0 ? s : 1;
  });
  const [episode, setEpisode] = useState(() => {
    const e = Number(searchParams.get('ep') || searchParams.get('episode'));
    return e > 0 ? e : 1;
  });
  const [selectedLang, setSelectedLang] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('cinephile_pref_lang') || 'en';
    }
    return 'en';
  });
  const [format, setFormat] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('cinephile_pref_format') || 'dash';
    }
    return 'dash';
  });

  // BUG #4 FIX: Ref guard to break the circular URL sync loop.
  // Effect 1 (state→URL) and Effect 2 (URL→state) were triggering each other:
  // state changes → navigate updates searchParams → Effect 2 reads new searchParams
  // → setSeason/setEpisode → Effect 1 fires again. This ref prevents Effect 2 from
  // reacting to URL changes that Effect 1 itself just wrote.
  const isSyncingUrlRef = useRef(false);

  // Optimistically retrieve movie details from navigation state
  const stateMovie = location.state?.movie;

  const decodedSlug = slug ? decodeURIComponent(slug) : null;
  const { data: detailApi, loading: detailLoading, error: detailError } = useCinephileDetail(decodedSlug, subjectIdFromUrl);

  const fallbackFromSlug = React.useMemo(() => {
    if (!decodedSlug) return null;
    const rawClean = decodedSlug
      .replace(/-(?:[a-zA-Z0-9]{5,}|\d+)$/, '')
      .replace(/-(hindi|dubbed|english|sub|season-\d+|s\d+|e\d+)$/i, '')
      .replace(/-/g, ' ')
      .trim();
    const formattedTitle = (rawClean || 'Movie').replace(/\b\w/g, l => l.toUpperCase());
    const isTv = decodedSlug.toLowerCase().includes('season') || decodedSlug.toLowerCase().includes('series');
    return {
      title: formattedTitle,
      subjectType: isTv ? 2 : 1,
      subjectId: subjectIdFromUrl || (decodedSlug.match(/\d+$/)?.[0] || '1'),
      detailPath: decodedSlug,
    };
  }, [decodedSlug, subjectIdFromUrl]);

  const detail = detailApi || (stateMovie ? {
    title: stateMovie.name,
    release_date: stateMovie.year ? `${stateMovie.year}-01-01` : null,
    imdb: stateMovie.imdb,
    genres: stateMovie.genres ?? [],
    poster_url: stateMovie.poster_url,
    subjectType: stateMovie.subjectType,
    subjectId: stateMovie.subjectId,
    badge: stateMovie.badge,
    detailPath: stateMovie.slug || decodedSlug,
  } : fallbackFromSlug);



  const isTV = detail?.subjectType === 2;

  const [seasonsList, setSeasonsList] = useState([]);
  const [loadingSeasons, setLoadingSeasons] = useState(false);

  useEffect(() => {
    if (!detail?.subjectId || !isTV) return;

    if (detail.seasons && Array.isArray(detail.seasons) && detail.seasons.length > 0) {
      setSeasonsList(detail.seasons);
      return;
    }

    setLoadingSeasons(true);
    const base = getApiBase();
    fetchWithCache(`${base}?action=season_info&id=${detail.subjectId}`, 'session', 24 * 60 * 60 * 1000)
      .then(json => {
        if (json && json.ok && json.data && json.data.seasons) {
          setSeasonsList(json.data.seasons);
        }
      })
      .catch(err => console.error('Error fetching season info:', err))
      .finally(() => setLoadingSeasons(false));
  }, [detail?.subjectId, detail?.seasons, isTV]);

  const filteredDubs = React.useMemo(() => {
    if (!detail?.dubs) return [];

    // 1. Filter out non-original sub tracks
    const rawFiltered = detail.dubs.filter(d =>
      d.langName && typeof d.langName === 'string' &&
      (!d.langName.toLowerCase().includes('sub') || d.original === true)
    );

    // 2. Deduplicate by langCode (e.g. en vs en-sub)
    const codeMap = new Map();
    for (const d of rawFiltered) {
      const code = d.langCode || 'en';
      if (!codeMap.has(code)) {
        codeMap.set(code, d);
      } else {
        const existing = codeMap.get(code);
        if (!existing.original && d.original) {
          codeMap.set(code, d);
        }
      }
    }

    // 3. Deduplicate by langName to prevent duplicate display options (like multiple Original Audio entries)
    const nameMap = new Map();
    for (const d of codeMap.values()) {
      const name = d.langName.trim();
      if (!nameMap.has(name)) {
        nameMap.set(name, d);
      }
    }

    return Array.from(nameMap.values());
  }, [detail?.dubs]);


  const activeSubjectId = detail?.subjectId || subjectIdFromUrl || null;


  // Sync selectedLang with the active dub language when details load
  useEffect(() => {
    if (filteredDubs.length > 0 && activeSubjectId) {
      const activeDub = filteredDubs.find(d => String(d.subjectId) === String(activeSubjectId));
      if (activeDub && activeDub.langCode && activeDub.langCode !== selectedLang) {
        setSelectedLang(activeDub.langCode);
      }
    }
  }, [filteredDubs, activeSubjectId, selectedLang]);

  // Moviebox link builder — uses Aoneroom's original detailPath for movieboxonline.net
  const getMovieboxLink = useCallback(() => {
    const targetSubjectId = activeSubjectId || detail?.subjectId;
    const netfilmSlug = detail?.detailPath || slug;
    return isTV
      ? `https://movieboxonline.net/play/${netfilmSlug}?id=${targetSubjectId}&detailSe=${season}&detailEp=${episode}&lang=en&type=/tv/detail`
      : `https://movieboxonline.net/play/${netfilmSlug}?id=${targetSubjectId}&lang=en&type=/movie/detail`;
  }, [slug, detail?.detailPath, activeSubjectId, detail?.subjectId, isTV, season, episode]);

  // Derive real season count: prefer seasonsList length, then seasons array length, then API season_count, then 1
  const seasonCount = React.useMemo(() => {
    if (seasonsList && Array.isArray(seasonsList) && seasonsList.length > 0) {
      return seasonsList.length;
    }
    if (detail?.seasons && Array.isArray(detail.seasons) && detail.seasons.length > 0) {
      return detail.seasons.length;
    }
    return detail?.season_count ?? 1;
  }, [seasonsList, detail?.seasons, detail?.season_count]);

  const type = isTV ? 'tv' : 'movie';

  const [maxEpisodes, setMaxEpisodes] = useState(50);
  const [loadingEpisodes, setLoadingEpisodes] = useState(() => {
    return isTV && (!detail?.seasons || detail.seasons.length === 0);
  });

  useEffect(() => {
    if (!detail?.subjectId || !isTV) {
      setLoadingEpisodes(false);
      return;
    }

    if (loadingSeasons) {
      setLoadingEpisodes(true);
      return;
    }

    const currentSeasons = seasonsList.length > 0 ? seasonsList : (detail?.seasons ?? []);

    if (currentSeasons && Array.isArray(currentSeasons) && currentSeasons.length > 0) {
      const seasonObj = currentSeasons.find(s => Number(s.se) === Number(season));
      if (seasonObj) {
        let maxEp = 0;
        if (seasonObj.maxEp && Number(seasonObj.maxEp) > 0) {
          maxEp = Number(seasonObj.maxEp);
        } else if (seasonObj.allEp) {
          // allEp can be a string like "1,2,3,..." or a number
          if (typeof seasonObj.allEp === 'string') {
            const parsed = seasonObj.allEp.split(',').map(Number).filter(n => !isNaN(n) && n > 0);
            maxEp = parsed.length;
          } else if (typeof seasonObj.allEp === 'number') {
            maxEp = seasonObj.allEp;
          }
        }
        if (maxEp > 0) {
          setMaxEpisodes(maxEp);
          setLoadingEpisodes(false);
          // Don't reset episode here — caller already sets episode=1 when changing season
          return;
        }
      }
    }

    // Fallback: fetch all resources for this season to determine episode count
    let active = true;
    setLoadingEpisodes(true);
    const base = getApiBase();

    // Safety timeout: 8 seconds maximum for episode loading fallback
    const timeoutId = setTimeout(() => {
      if (active) {
        console.warn('Episode loading timed out, resetting loading state.');
        setMaxEpisodes(50);
        setLoadingEpisodes(false);
      }
    }, 8000);

    fetchWithCache(`${base}?action=resources&id=${detail.subjectId}&se=${season}&ep=0`, 'session', 10 * 60 * 1000)
      .then(json => {
        if (!active) return;
        clearTimeout(timeoutId);
        if (json && json.ok && Array.isArray(json.data) && json.data.length > 0) {
          // Filter to current season only, then find max episode number
          const seasonResources = json.data.filter(r => {
            const rSe = Number(r.se ?? 0);
            return rSe === 0 || rSe === season; // include se=0 (unknown) as fallback
          });
          const source = seasonResources.length > 0 ? seasonResources : json.data;
          const eps = source
            .map(r => Number(r.ep ?? r.episode ?? 0))
            .filter(n => !isNaN(n) && n > 0);
          const maxEp = eps.length > 0 ? Math.max(...eps) : 50;
          setMaxEpisodes(maxEp);
        } else {
          setMaxEpisodes(50);
        }
      })
      .catch(err => {
        console.error('Error fetching episodes:', err);
        if (active) {
          clearTimeout(timeoutId);
          setMaxEpisodes(50);
        }
      })
      .finally(() => {
        if (active) {
          clearTimeout(timeoutId);
          setLoadingEpisodes(false);
        }
      });

    return () => {
      active = false;
      clearTimeout(timeoutId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.subjectId, detail?.seasons, seasonsList, loadingSeasons, season, isTV]);

  // Sync state to URL params when state changes
  useEffect(() => {
    if (!isTV) return;
    const urlSe = Number(searchParams.get('se') || searchParams.get('season'));
    const urlEp = Number(searchParams.get('ep') || searchParams.get('episode'));
    if (urlSe !== season || urlEp !== episode) {
      // Mark that we are about to update the URL so Effect 2 doesn't react to our own write
      isSyncingUrlRef.current = true;
      const params = new URLSearchParams(window.location.search);
      params.set('se', String(season));
      params.set('ep', String(episode));
      navigate({ search: `?${params.toString()}` }, { replace: true, state: location.state });
      // Clear the guard after React flushes the navigation
      setTimeout(() => { isSyncingUrlRef.current = false; }, 0);
    }
  }, [season, episode, isTV, searchParams, navigate]);

  // Sync URL params back to state when URL changes (handles browser Back/Forward navigation)
  useEffect(() => {
    if (!isTV) return;
    // BUG #4 FIX: Skip if Effect 1 (state→URL) just wrote this URL change.
    // Without this guard the two effects triggered each other in a loop.
    if (isSyncingUrlRef.current) return;
    const urlSe = Number(searchParams.get('se') || searchParams.get('season')) || 1;
    const urlEp = Number(searchParams.get('ep') || searchParams.get('episode')) || 1;
    if (urlSe !== season) {
      setSeason(urlSe);
    }
    if (urlEp !== episode) {
      setEpisode(urlEp);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, isTV]);

  // Stream — starts when user hits Play. We use this hook to resolve the correct
  // season-specific subjectId when season or language changes.
  const {
    loading: streamLoading,
    error: streamError,
    streamUrl,
    streamFormat,
    fallbackUrl,
    qualities,
    subtitles,
    subjectId: streamSubjectId,
  } = useCinephileStream({
    title: detail?.title ?? '',
    year: detail?.release_date ? String(detail.release_date).slice(0, 4) : '',
    type,
    season,
    episode,
    subjectId: activeSubjectId || detail?.subjectId || null,
    targetLang: selectedLang,
    enabled: false,
    dubs: detail?.dubs || null,
    slug,
  });

  const languages = React.useMemo(() => {
    return filteredDubs.map(d => ({
      code: d.langCode,
      label: d.langName
    }));
  }, [filteredDubs]);

  const activeLang = filteredDubs.find(d => String(d.subjectId) === String(activeSubjectId || detail?.subjectId))?.langCode || selectedLang;

  const handleLangChange = useCallback((langCode) => {
    setSelectedLang(langCode);
    if (typeof window !== 'undefined') {
      localStorage.setItem('cinephile_pref_lang', langCode);
    }
    const dub = filteredDubs.find(d => d.langCode === langCode);
    if (dub && dub.subjectId) {
      // Update URL search params
      const params = new URLSearchParams(window.location.search);
      params.set('sid', dub.subjectId);
      navigate({ search: `?${params.toString()}` }, { replace: true, state: location.state });
    }
  }, [filteredDubs, navigate]);

  const handlePlay = useCallback(() => {
    if (!isYtUnlocked()) {
      setIsSubUnlockOpen(true);
      return;
    }
    setPlaying(true);
  }, []);

  // ── Watch-time tracking ───────────────────────────────────────────────────
  // Track time only when the user is logged in AND the player is active
  useWatchTimeTracker(user, playing);

  const hasDetail = !!detail;

  // ── Loading state ──────────────────────────────────────────────────────────
  if (detailLoading && !hasDetail) {
    const isTvLoadingFallback = !detail && (
      searchParams.has('se') ||
      searchParams.has('season') ||
      searchParams.has('ep') ||
      searchParams.has('episode') ||
      (decodedSlug && (decodedSlug.toLowerCase().includes('season') || decodedSlug.toLowerCase().includes('episode')))
    );
    const skeletonType = (isTV || isTvLoadingFallback) ? 'tv' : 'movie';
    return <DetailPageSkeleton type={skeletonType} />;
  }

  // ── Error state (Only show error if we have NO detail at all, loading is complete, AND no fallback title exists) ──────
  if (!detailLoading && !hasDetail) {
    return (
      <div className="min-h-screen bg-[#070b14] flex items-center justify-center">
        <div className="text-center space-y-3">
          <p className="text-3xl">😞</p>
          <p className="text-white font-semibold">Couldn't load this title</p>
          <p className="text-gray-500 text-sm">{detailError || 'Title details could not be found.'}</p>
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
  const isPhoneDevice = typeof window !== 'undefined' &&
    /android|webos|iphone|ipod|blackberry|iemobile|opera mini|mobile/i.test(navigator.userAgent || '') &&
    Math.min(window.screen?.width || 999, window.screen?.height || 999) < 768;

  return (
    <div className="min-h-screen bg-[#070b14] overflow-x-hidden">
      <SEO title={`${title} — Watch on Cinephile`} description={detail.description || `Watch ${title} on Cinephile.`} />

      {/* Backdrop hero */}
      <div className="relative w-full overflow-hidden bg-[#070b14]" style={{ height: 'clamp(280px, 45vw, 500px)' }}>
        {detail.poster_url && (
          <>
            <img
              src={detail.poster_url}
              alt=""
              aria-hidden
              fetchpriority="high"
              className="absolute inset-x-0 top-0 w-full object-cover"
              style={{ height: 'calc(100% - 4px)', objectPosition: 'center 20%' }}
            />
            <div className="pointer-events-none absolute inset-x-0 top-0 bottom-1 bg-gradient-to-r from-[#070b14] via-[#070b14]/70 to-transparent" />
          </>
        )}
        <div className="pointer-events-none absolute inset-x-0 top-0 bottom-1 bg-gradient-to-t from-[#070b14] via-transparent to-black/20" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-3 bg-[#070b14]" />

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
              className="flex items-center gap-2.5 bg-red-600 hover:bg-red-700 active:bg-red-800 text-white font-bold px-6 py-3 rounded-xl shadow-lg shadow-red-900/40 transition-all duration-150 text-sm group"
            >
              <FaPlay className="text-xs" />
              Play Now
            </button>
          )}
        </div>
      </div>
      <div className="pointer-events-none relative z-20 -mt-2 h-3 bg-[#070b14]" />

      {/* Video Player area (Full-width edge-to-edge on mobile, compact centered player on desktop) */}
      {playing && (
        <div className="w-full bg-[#070b14] pb-8 mt-4 sm:mt-6 md:mt-8 lg:mt-8">
          <div className={
            isPhoneDevice
              ? 'w-full mx-auto px-0 relative bg-[#070b14]'
              : 'w-full md:max-w-[800px] lg:max-w-[960px] xl:max-w-[1060px] mx-auto px-0 md:px-4 relative bg-[#070b14]'
          }>
            {isTV && (
              <div className={`flex flex-wrap items-center gap-3 mb-3 px-3 sm:px-4 ${isPhoneDevice ? '' : 'md:px-0'}`}>
                <div className="flex items-center gap-2">
                  <label className="text-gray-400 text-xs font-semibold">Season</label>
                  <select
                    value={season}
                    onChange={e => { setSeason(Number(e.target.value)); setEpisode(1); }}
                    className="bg-[#151926] border border-white/15 text-white text-xs rounded-lg px-3 py-1.5 focus:outline-none focus:border-red-500 font-medium"
                  >
                    {Array.from({ length: seasonCount || 1 }, (_, i) => i + 1).map(s => (
                      <option key={s} value={s}>Season {s}</option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <label className="text-gray-400 text-xs font-semibold">Episode</label>
                  {loadingEpisodes || loadingSeasons ? (
                    <div className="h-7 w-24 rounded-lg bg-white/5 animate-pulse flex items-center justify-center text-[10px] text-gray-500 font-bold">
                      Loading...
                    </div>
                  ) : (
                    <select
                      value={episode}
                      onChange={e => { setEpisode(Number(e.target.value)); }}
                      className="bg-[#151926] border border-white/15 text-white text-xs rounded-lg px-3 py-1.5 focus:outline-none focus:border-red-500 font-medium"
                    >
                      {Array.from({ length: maxEpisodes }, (_, i) => i + 1).map(ep => (
                        <option key={ep} value={ep}>Episode {ep}</option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            )}

            <NetfilmIframePlayer
              slug={detail?.detailPath || slug}
              subjectId={activeSubjectId || detail?.subjectId}
              season={season}
              episode={episode}
              isTV={isTV}
              isPhone={isPhoneDevice}
            />
          </div>
        </div>
      )}

      {/* Main content */}
      <div className={`max-w-7xl mx-auto px-4 md:px-8 pb-16 ${playing ? 'mt-8' : 'mt-8 md:mt-12'}`}>

        {/* Controls Row (Commented Out per User Request) */}
        {/*
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6 mt-4 md:mt-6">
          {isTV ? (
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2.5">
                <label className="text-gray-400 text-sm font-semibold">Season</label>
                {!detail ? (
                  <div className="h-9 w-28 rounded-xl bg-white/5 animate-pulse" />
                ) : (
                  <select
                    value={season}
                    onChange={e => { setSeason(Number(e.target.value)); setEpisode(1); }}
                    className="bg-[#151926] border border-white/10 text-white text-sm rounded-xl px-4 py-2 focus:outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500/35 transition-all cursor-pointer font-medium hover:bg-[#1a1f30] hover:border-white/20"
                  >
                    {Array.from({ length: seasonCount || 1 }, (_, i) => i + 1).map(s => (
                      <option key={s} value={s}>Season {s}</option>
                    ))}
                  </select>
                )}
              </div>
              <div className="flex items-center gap-2.5">
                <label className="text-gray-400 text-sm font-semibold">Episode</label>
                {(!detail) || loadingEpisodes || loadingSeasons ? (
                  <div className="h-9 w-28 rounded-xl bg-white/5 animate-pulse flex items-center justify-center text-[10px] text-gray-500 font-bold">
                    Loading...
                  </div>
                ) : (
                  <select
                    value={episode}
                    onChange={e => { setEpisode(Number(e.target.value)); }}
                    className="bg-[#151926] border border-white/10 text-white text-sm rounded-xl px-4 py-2 focus:outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500/35 transition-all cursor-pointer font-medium hover:bg-[#1a1f30] hover:border-white/20"
                  >
                    {Array.from({ length: maxEpisodes }, (_, i) => i + 1).map(ep => (
                      <option key={ep} value={ep}>Episode {ep}</option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          ) : <div />}
        </div>
        */}

        {/* Video Player rendered above */}

        {/* Description (Commented out per user request)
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
        */}

      </div>

      <Sub2UnlockModal
        isOpen={isSubUnlockOpen}
        onClose={() => setIsSubUnlockOpen(false)}
        onUnlocked={() => {
          setIsSubUnlockOpen(false);
          setPlaying(true);
        }}
      />
    </div>
  );
}
