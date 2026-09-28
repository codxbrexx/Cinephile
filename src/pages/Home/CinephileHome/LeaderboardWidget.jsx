import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../../../firebase';
import { useLeaderboard } from '../../../hooks/useLeaderboard';
import { FaTrophy, FaCrown, FaMedal } from 'react-icons/fa';
import { BiTime, BiChevronRight } from 'react-icons/bi';

// ── Format minutes ────────────────────────────────────────────────────────────
function formatTime(totalMinutes) {
  if (!totalMinutes || totalMinutes <= 0) return '0m';
  const hours = Math.floor(totalMinutes / 60);
  const mins = Math.round(totalMinutes % 60);
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

// ── Avatar with PhotoURL Support ──────────────────────────────────────────────
function MiniAvatar({ name, photoURL, isYou }) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [photoURL]);

  const COLORS = [
    'from-red-600 to-rose-800',
    'from-purple-600 to-indigo-800',
    'from-blue-600 to-cyan-800',
    'from-emerald-600 to-teal-800',
    'from-amber-600 to-orange-800',
  ];
  const idx = (name || '').charCodeAt(0) % COLORS.length;
  const initials = (name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  if (photoURL && !imgError) {
    return (
      <img
        src={photoURL}
        alt={name}
        onError={() => setImgError(true)}
        className={`w-7 h-7 rounded-full object-cover shrink-0 ring-1 ${
          isYou ? 'ring-red-500' : 'ring-white/20'
        }`}
      />
    );
  }

  return (
    <div
      className={`w-7 h-7 rounded-full bg-gradient-to-br ${COLORS[idx]} flex items-center justify-center text-[10px] font-black text-white shrink-0 ring-1 ${
        isYou ? 'ring-red-500' : 'ring-white/20'
      }`}
    >
      {initials}
    </div>
  );
}

// ── Rank badge ────────────────────────────────────────────────────────────────
function RankBadge({ rank }) {
  if (rank === 1) return <FaCrown className="text-yellow-400 text-xs shrink-0 drop-shadow-[0_0_8px_rgba(234,179,8,0.8)]" />;
  if (rank === 2) return <FaMedal className="text-slate-300 text-xs shrink-0" />;
  if (rank === 3) return <FaMedal className="text-amber-600 text-xs shrink-0" />;
  return <span className="text-[10px] font-black text-gray-500 shrink-0 w-3 text-center">#{rank}</span>;
}

// ── Main Widget ───────────────────────────────────────────────────────────────
export default function LeaderboardWidget() {
  const navigate = useNavigate();
  const { users, loading } = useLeaderboard(5);
  const [currentUser, setCurrentUser] = useState(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => setCurrentUser(u));
    return () => unsub();
  }, []);

  return (
    <div className="rounded-2xl bg-[#0a0f1d]/80 border border-white/10 backdrop-blur-2xl overflow-hidden shadow-2xl">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-gradient-to-r from-yellow-500/15 via-red-500/5 to-transparent">
        <div className="flex items-center gap-2">
          <FaTrophy className="text-yellow-400 text-sm drop-shadow-[0_0_8px_rgba(234,179,8,0.6)]" />
          <span className="text-white font-black text-xs sm:text-sm tracking-tight">Top Viewers</span>
        </div>
        <button
          onClick={() => navigate('/leaderboard')}
          className="flex items-center gap-0.5 text-gray-400 hover:text-white text-[11px] font-bold transition-colors group"
          aria-label="View full leaderboard"
        >
          All <BiChevronRight className="text-base group-hover:translate-x-0.5 transition-transform" />
        </button>
      </div>

      {/* User list */}
      <div className="p-2 space-y-1">
        {loading &&
          [...Array(5)].map((_, i) => (
            <div key={i} className="h-9 rounded-xl bg-white/[0.04] animate-pulse" />
          ))}

        {!loading && users.length === 0 && (
          <p className="text-gray-500 text-xs text-center py-4 font-semibold">No rankings yet — start watching!</p>
        )}

        {!loading &&
          users.map((u, idx) => {
            const rank = idx + 1;
            const isYou = u.uid === currentUser?.uid;
            return (
              <div
                key={u.uid}
                onClick={() => navigate('/leaderboard')}
                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl cursor-pointer transition-all duration-200 ${
                  isYou
                    ? 'bg-red-600/15 border border-red-500/30 shadow-md shadow-red-950/20'
                    : 'hover:bg-white/[0.06]'
                }`}
              >
                <RankBadge rank={rank} />
                <MiniAvatar name={u.displayName} photoURL={u.photoURL || (isYou ? currentUser?.photoURL : null)} isYou={isYou} />
                <span
                  className={`flex-1 text-xs font-bold truncate ${
                    isYou ? 'text-white' : 'text-gray-200'
                  }`}
                >
                  {u.displayName}
                  {isYou && (
                    <span className="ml-1 text-[9px] text-red-400 font-black">(You)</span>
                  )}
                </span>
                <span className="text-[10px] font-bold text-gray-400 shrink-0 flex items-center gap-0.5 bg-white/5 border border-white/10 px-2 py-0.5 rounded-full">
                  <BiTime className="text-red-400 text-xs" />
                  {formatTime(u.totalMinutes)}
                </span>
              </div>
            );
          })}
      </div>

      {/* Footer CTA */}
      <div className="px-3 pb-3 pt-1">
        <button
          onClick={() => navigate('/leaderboard')}
          className="w-full py-2 text-xs font-bold text-gray-300 hover:text-white bg-white/5 hover:bg-white/10 rounded-xl transition-all border border-white/10 active:scale-[0.98]"
        >
          View Full Leaderboard →
        </button>
      </div>
    </div>
  );
}
