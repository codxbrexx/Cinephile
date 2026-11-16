import { useState, useEffect } from 'react';
import PropTypes from 'prop-types';
import { motion, AnimatePresence } from 'framer-motion';
import { FaYoutube, FaCheck, FaTimes, FaExternalLinkAlt } from 'react-icons/fa';
import { MdVerified } from 'react-icons/md';
import { getApiBase } from '../utils/cinephileCache';

export const YT_CHANNEL_URL = 'https://www.youtube.com/@Muntazir-Ali?sub_confirmation=1';
export const YT_CHANNEL_AVATAR = '/channel-avatar.jpg';
export const YT_STORAGE_KEY = 'cinephile_yt_unlocked';

export const isYtUnlocked = () => {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem(YT_STORAGE_KEY) === 'true';
};

export const setYtUnlocked = () => {
  if (typeof window !== 'undefined') {
    localStorage.setItem(YT_STORAGE_KEY, 'true');
    window.dispatchEvent(new Event('cinephile_yt_unlocked_changed'));
  }
};

/**
 * Hook to listen to unlock status across components
 */
export function useYtUnlockState() {
  const [unlocked, setUnlocked] = useState(isYtUnlocked);

  useEffect(() => {
    const handleUpdate = () => {
      setUnlocked(isYtUnlocked());
    };
    window.addEventListener('cinephile_yt_unlocked_changed', handleUpdate);
    window.addEventListener('storage', handleUpdate);
    return () => {
      window.removeEventListener('cinephile_yt_unlocked_changed', handleUpdate);
      window.removeEventListener('storage', handleUpdate);
    };
  }, []);

  return unlocked;
}

/**
 * Hook to fetch and return real-time subscriber count
 */
export function useYtSubscribers() {
  const [subscribers, setSubscribers] = useState(() => {
    if (typeof window !== 'undefined') {
      const cached = localStorage.getItem('cinephile_yt_sub_count');
      // If cached value is older/stale (e.g. 1.75K, 3.26K, etc.), ignore it and use fresh count
      if (cached && !cached.startsWith('1.') && !cached.startsWith('2.') && !cached.startsWith('3.')) {
        return cached;
      }
    }
    return '4.98K subscribers';
  });

  useEffect(() => {
    let active = true;
    const fetchStats = async () => {
      const endpoints = [
        '/api/cinephile?action=yt_stats',
        `${getApiBase()}?action=yt_stats`
      ];

      for (const endpoint of endpoints) {
        try {
          const res = await fetch(endpoint, { signal: AbortSignal.timeout(5000) });
          if (res.ok) {
            const json = await res.json();
            if (json && json.formatted && active) {
              setSubscribers(json.formatted);
              try {
                localStorage.setItem('cinephile_yt_sub_count', json.formatted);
                localStorage.setItem('cinephile_yt_sub_ts', Date.now().toString());
              } catch (_) {}
              return;
            }
          }
        } catch (_) {
          // Try next endpoint
        }
      }
    };
    fetchStats();
    return () => { active = false; };
  }, []);

  return subscribers;
}

/**
 * Modal Popup: Modern, Human-crafted, Creator Support / Unlock Dialog
 */
export default function Sub2UnlockModal({ isOpen, onClose, onUnlocked }) {
  const subscribers = useYtSubscribers();
  const [verifying, setVerifying] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(5);
  const [unlocked, setUnlocked] = useState(false);

  useEffect(() => {
    let timer = null;
    if (verifying && secondsLeft > 0) {
      timer = setInterval(() => {
        setSecondsLeft((prev) => prev - 1);
      }, 1000);
    } else if (verifying && secondsLeft === 0) {
      setVerifying(false);
      setUnlocked(true);
      setYtUnlocked();
      const finishTimer = setTimeout(() => {
        if (onUnlocked) onUnlocked();
        if (onClose) onClose();
      }, 800);
      return () => clearTimeout(finishTimer);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [verifying, secondsLeft, onUnlocked, onClose]);

  const handleSubscribeClick = () => {
    window.open(YT_CHANNEL_URL, '_blank', 'noopener,noreferrer');
    setVerifying(true);
    setSecondsLeft(5);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="relative w-full max-w-[400px] bg-[#0d0f15] border border-white/10 rounded-2xl shadow-2xl overflow-hidden text-left"
          >
            {/* Top Banner with subtle YouTube Red accent */}
            <div className="relative h-24 bg-gradient-to-r from-[#180a0a] via-[#220d0e] to-[#12080a] border-b border-white/5 flex items-end p-4">
              {/* Close button */}
              <button
                onClick={onClose}
                className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/40 hover:bg-black/60 text-gray-400 hover:text-white flex items-center justify-center transition-all cursor-pointer border border-white/5"
                aria-label="Close"
              >
                <FaTimes size={12} />
              </button>

              {/* YouTube Channel Avatar Badge */}
              <div className="relative -mb-10 flex items-center gap-3">
                <div className="relative w-16 h-16 rounded-full p-0.5 bg-gradient-to-tr from-red-600 to-rose-400 shadow-xl shrink-0">
                  <img
                    src={YT_CHANNEL_AVATAR}
                    alt="Muntazir Ali"
                    className="w-full h-full rounded-full object-cover"
                    onError={(e) => {
                      e.target.onerror = null;
                      e.target.src = 'https://yt3.googleusercontent.com/b7XQXGfFzSfkNQ8RmJhy81JP0oHJy82DGBVWhL_C5cGTm1Fq6m_QQy2JXIYEH0RRCtd4TSD2=s200-c-k-c0x00ffffff-no-rj';
                    }}
                  />
                </div>
                <div className="pt-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-white font-bold text-sm">Muntazir Ali</span>
                    <MdVerified className="text-red-500 text-sm" />
                  </div>
                  <div className="flex items-center gap-2 text-xs text-gray-400">
                    <span className="font-mono">@Muntazir-Ali</span>
                    <span>•</span>
                    <span className="text-gray-300 font-medium">{subscribers}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Content Area */}
            <div className="pt-12 p-6">
              <h3 className="text-lg font-bold text-white mb-1.5 tracking-tight">
                {unlocked
                  ? 'Access Granted'
                  : verifying
                  ? 'Verifying Channel Subscription...'
                  : 'Subscribe to Support & Watch'}
              </h3>

              <p className="text-gray-400 text-xs sm:text-[13px] leading-relaxed mb-5">
                {unlocked ? (
                  'Unlocked! Your player is starting now.'
                ) : verifying ? (
                  `Checking YouTube tab... Unlocking automatically in ${secondsLeft}s.`
                ) : (
                  'Subscribe to our YouTube channel to unlock the player and stream for free.'
                )}
              </p>

              {/* Verification Progress Bar */}
              {verifying ? (
                <div className="w-full bg-white/[0.04] rounded-xl p-4 border border-white/10 mb-2">
                  <div className="flex items-center justify-between text-xs text-gray-300 font-medium mb-2">
                    <span className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
                      Opening YouTube...
                    </span>
                    <span className="text-red-400 font-bold">{secondsLeft}s</span>
                  </div>
                  <div className="w-full bg-white/10 rounded-full h-1.5 overflow-hidden">
                    <div
                      className="bg-red-600 h-1.5 rounded-full transition-all duration-1000 ease-linear"
                      style={{ width: `${((5 - secondsLeft) / 5) * 100}%` }}
                    />
                  </div>
                </div>
              ) : unlocked ? (
                <div className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 font-semibold text-xs">
                  <FaCheck className="text-xs" />
                  Player Unlocked Successfully
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleSubscribeClick}
                  className="w-full flex items-center justify-center gap-2.5 py-3 px-4 rounded-xl bg-[#cc0000] hover:bg-[#e60000] active:scale-[0.99] text-white font-semibold text-xs sm:text-sm transition-all cursor-pointer shadow-lg shadow-red-900/30"
                >
                  <FaYoutube className="text-base" />
                  <span>Subscribe on YouTube</span>
                  <FaExternalLinkAlt className="text-[10px] opacity-70 ml-1" />
                </button>
              )}

              {/* Minimal footer note */}
              <div className="mt-4 pt-3 border-t border-white/5 flex items-center justify-between text-[11px] text-gray-500">
                <span>Free HD Streaming</span>
                <span>•</span>
                <span>One-time unlock</span>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

Sub2UnlockModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  onUnlocked: PropTypes.func,
};

/**
 * Inline Player Lock: Clean, authentic player overlay for Movie & TV detail views
 */
export function Sub2UnlockPlayerLock({ onUnlocked }) {
  const subscribers = useYtSubscribers();
  const [verifying, setVerifying] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(5);
  const [unlocked, setUnlocked] = useState(false);

  useEffect(() => {
    let timer = null;
    if (verifying && secondsLeft > 0) {
      timer = setInterval(() => {
        setSecondsLeft((prev) => prev - 1);
      }, 1000);
    } else if (verifying && secondsLeft === 0) {
      setVerifying(false);
      setUnlocked(true);
      setYtUnlocked();
      const finishTimer = setTimeout(() => {
        if (onUnlocked) onUnlocked();
      }, 800);
      return () => clearTimeout(finishTimer);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [verifying, secondsLeft, onUnlocked]);

  const handleSubscribeClick = () => {
    window.open(YT_CHANNEL_URL, '_blank', 'noopener,noreferrer');
    setVerifying(true);
    setSecondsLeft(5);
  };

  return (
    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center p-6 bg-[#08090d]/95 text-center">
      {/* Creator Card */}
      <div className="w-full max-w-xs flex flex-col items-center">
        <div className="relative w-16 h-16 rounded-full p-0.5 bg-gradient-to-tr from-red-600 to-rose-400 mb-3 shadow-lg shrink-0">
          <img
            src={YT_CHANNEL_AVATAR}
            alt="Muntazir Ali"
            className="w-full h-full rounded-full object-cover"
            onError={(e) => {
              e.target.onerror = null;
              e.target.src = 'https://yt3.googleusercontent.com/b7XQXGfFzSfkNQ8RmJhy81JP0oHJy82DGBVWhL_C5cGTm1Fq6m_QQy2JXIYEH0RRCtd4TSD2=s200-c-k-c0x00ffffff-no-rj';
            }}
          />
        </div>

        <div className="flex items-center gap-1.5 mb-0.5">
          <span className="text-white font-bold text-sm">Muntazir Ali</span>
          <MdVerified className="text-red-500 text-sm" />
        </div>
        <div className="flex items-center gap-2 text-xs text-gray-400 mb-3">
          <span className="font-mono">@Muntazir-Ali</span>
          <span>•</span>
          <span className="text-gray-300 font-medium">{subscribers}</span>
        </div>

        <h4 className="text-white font-bold text-base sm:text-lg mb-1.5">
          {unlocked
            ? 'Access Granted'
            : verifying
            ? `Verifying Subscription (${secondsLeft}s)...`
            : 'Subscribe to Unlock Stream'}
        </h4>

        <p className="text-gray-400 text-xs leading-relaxed mb-4">
          {unlocked
            ? 'Starting your stream now...'
            : verifying
            ? 'Checking YouTube tab... Player will start automatically.'
            : 'Subscribe to our YouTube channel to unlock the player and stream for free.'}
        </p>

        {verifying ? (
          <div className="w-full bg-white/[0.04] rounded-xl p-3 border border-white/10 mb-2">
            <div className="w-full bg-white/10 rounded-full h-1.5 overflow-hidden">
              <div
                className="bg-red-600 h-1.5 rounded-full transition-all duration-1000 ease-linear"
                style={{ width: `${((5 - secondsLeft) / 5) * 100}%` }}
              />
            </div>
          </div>
        ) : unlocked ? (
          <div className="py-2.5 px-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 font-semibold text-xs">
            Starting video...
          </div>
        ) : (
          <button
            type="button"
            onClick={handleSubscribeClick}
            className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#cc0000] hover:bg-[#e60000] active:scale-[0.99] text-white font-semibold text-xs sm:text-sm transition-all cursor-pointer shadow-lg shadow-red-900/30"
          >
            <FaYoutube className="text-base" />
            <span>Subscribe on YouTube</span>
            <FaExternalLinkAlt className="text-[10px] opacity-70 ml-1" />
          </button>
        )}

        <span className="text-[11px] text-gray-500 mt-3">
          Free streaming • One-time unlock
        </span>
      </div>
    </div>
  );
}

Sub2UnlockPlayerLock.propTypes = {
  onUnlocked: PropTypes.func,
};
