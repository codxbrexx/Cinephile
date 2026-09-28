import React, { useState, useMemo, useEffect } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../../../firebase';
import { useLeaderboard } from '../../../hooks/useLeaderboard';
import SEO from '../SEO';
import { FaTrophy, FaCrown, FaMedal } from 'react-icons/fa';
import { BiTime, BiTrendingUp } from 'react-icons/bi';
import { HiSparkles } from 'react-icons/hi';

// ── Format minutes ────────────────────────────────────────────────────────────
function formatTime(totalMinutes) {
  if (!totalMinutes || totalMinutes <= 0) return '0m';
  const hours = Math.floor(totalMinutes / 60);
  const mins = Math.round(totalMinutes % 60);
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

// ── Avatar: shows real Google photo or gradient initials fallback ─────────────
function UserAvatar({ name, photoURL, size, ringColor }) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [photoURL]);

  const sizeStyle = {
    xl:  { width: 80, height: 80, fontSize: 28 },
    lg:  { width: 56, height: 56, fontSize: 20 },
    md:  { width: 44, height: 44, fontSize: 16 },
    sm:  { width: 32, height: 32, fontSize: 12 },
  }[size || 'md'];

  const COLORS = [
    ['#dc2626', '#9f1239'],
    ['#7c3aed', '#4338ca'],
    ['#0284c7', '#0e7490'],
    ['#059669', '#0d9488'],
    ['#d97706', '#c2410c'],
    ['#db2777', '#a21caf'],
  ];
  const colorIdx = (name || '').charCodeAt(0) % COLORS.length;
  const [c1, c2] = COLORS[colorIdx];

  const initials = (name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  const showPhoto = photoURL && !imgError;

  return (
    <div
      style={{
        width: sizeStyle.width,
        height: sizeStyle.height,
        borderRadius: '50%',
        overflow: 'hidden',
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: showPhoto ? 'transparent' : `linear-gradient(135deg, ${c1}, ${c2})`,
        boxShadow: `0 0 0 2px ${ringColor || 'rgba(255,255,255,0.15)'}`,
        fontSize: sizeStyle.fontSize,
        fontWeight: 900,
        color: '#fff',
      }}
    >
      {showPhoto ? (
        <img
          src={photoURL}
          alt={name || 'User'}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          onError={() => setImgError(true)}
          referrerPolicy="no-referrer"
        />
      ) : (
        initials
      )}
    </div>
  );
}

// ── Podium Card ───────────────────────────────────────────────────────────────
function PodiumCard({ user, position, currentUid }) {
  if (!user) return <div style={{ flex: 1, maxWidth: 180 }} />;

  const isYou = user.uid === currentUid;

  const cfg = {
    1: {
      icon: <FaCrown style={{ color: '#facc15', fontSize: 28, filter: 'drop-shadow(0 0 10px rgba(250,204,21,0.8))' }} />,
      ringColor: 'rgba(250,204,21,0.7)',
      pedestalBg: 'linear-gradient(to bottom, rgba(234,179,8,0.25), rgba(161,98,7,0.1), rgba(7,11,20,0.6))',
      pedestalBorder: 'rgba(234,179,8,0.3)',
      height: 200,
      label: '1ST',
      labelColor: 'rgba(234,179,8,0.25)',
      size: 'xl',
    },
    2: {
      icon: <FaMedal style={{ color: '#cbd5e1', fontSize: 22, filter: 'drop-shadow(0 0 8px rgba(203,213,225,0.6))' }} />,
      ringColor: 'rgba(203,213,225,0.5)',
      pedestalBg: 'linear-gradient(to bottom, rgba(148,163,184,0.2), rgba(100,116,139,0.05), rgba(7,11,20,0.6))',
      pedestalBorder: 'rgba(148,163,184,0.25)',
      height: 160,
      label: '2ND',
      labelColor: 'rgba(148,163,184,0.2)',
      size: 'lg',
    },
    3: {
      icon: <FaMedal style={{ color: '#d97706', fontSize: 22, filter: 'drop-shadow(0 0 8px rgba(217,119,6,0.6))' }} />,
      ringColor: 'rgba(217,119,6,0.5)',
      pedestalBg: 'linear-gradient(to bottom, rgba(180,83,9,0.2), rgba(120,53,15,0.05), rgba(7,11,20,0.6))',
      pedestalBorder: 'rgba(180,83,9,0.25)',
      height: 128,
      label: '3RD',
      labelColor: 'rgba(180,83,9,0.2)',
      size: 'lg',
    },
  }[position];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, flex: 1, maxWidth: 180 }}>
      {/* Crown/medal */}
      <div style={{ height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {cfg.icon}
      </div>

      {/* Avatar */}
      <UserAvatar
        name={user.displayName}
        photoURL={user.photoURL}
        size={cfg.size}
        ringColor={isYou ? 'rgba(239,68,68,0.8)' : cfg.ringColor}
      />

      {/* Name & time */}
      <div style={{ textAlign: 'center', padding: '0 4px' }}>
        <p style={{
          color: '#fff',
          fontWeight: 900,
          fontSize: position === 1 ? 15 : 13,
          lineHeight: 1.2,
          maxWidth: 130,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          marginBottom: 2,
        }}>
          {user.displayName}
          {isYou && <span style={{ marginLeft: 4, fontSize: 9, color: '#f87171', background: 'rgba(239,68,68,0.15)', padding: '1px 5px', borderRadius: 99, fontWeight: 900 }}>You</span>}
        </p>
        <span style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 3,
          color: '#9ca3af',
          fontSize: 11,
          fontWeight: 700,
          background: 'rgba(255,255,255,0.04)',
          border: '1px solid rgba(255,255,255,0.08)',
          padding: '2px 8px',
          borderRadius: 99,
        }}>
          <BiTime style={{ color: '#ef4444', fontSize: 13 }} />
          {formatTime(user.totalMinutes)}
        </span>
      </div>

      {/* Pedestal */}
      <div style={{
        width: '100%',
        height: cfg.height,
        borderRadius: '16px 16px 0 0',
        background: cfg.pedestalBg,
        border: `1px solid ${cfg.pedestalBorder}`,
        borderBottom: 'none',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        paddingTop: 12,
        position: 'relative',
        overflow: 'hidden',
      }}>
        <div style={{
          position: 'absolute',
          inset: 0,
          background: 'radial-gradient(ellipse at top center, rgba(255,255,255,0.06) 0%, transparent 65%)',
          pointerEvents: 'none',
        }} />
        <span style={{ color: cfg.labelColor, fontWeight: 900, fontSize: 40, letterSpacing: 4, userSelect: 'none' }}>
          {cfg.label}
        </span>
      </div>
    </div>
  );
}

// ── Progress bar ──────────────────────────────────────────────────────────────
function WatchBar({ minutes, maxMinutes }) {
  const pct = maxMinutes > 0 ? Math.min((minutes / maxMinutes) * 100, 100) : 0;
  return (
    <div style={{
      flex: 1,
      height: 6,
      borderRadius: 99,
      background: 'rgba(255,255,255,0.07)',
      overflow: 'hidden',
      margin: '0 12px',
      display: 'none',
    }}
      className="hidden sm:block"
    >
      <div style={{
        width: `${Math.max(pct, 3)}%`,
        height: '100%',
        borderRadius: 99,
        background: 'linear-gradient(90deg, #dc2626, #f87171)',
        boxShadow: '0 0 8px rgba(220,38,38,0.5)',
        transition: 'width 0.8s ease',
      }} />
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────
export default function LeaderboardPage() {
  const [currentUser, setCurrentUser] = useState(undefined);
  const { users, loading, error } = useLeaderboard(50);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => setCurrentUser(u));
    return () => unsub();
  }, []);

  const maxMinutes = users[0]?.totalMinutes || 1;

  const myRank = useMemo(() => {
    if (!currentUser) return null;
    const idx = users.findIndex((u) => u.uid === currentUser.uid);
    return idx >= 0 ? idx + 1 : null;
  }, [users, currentUser]);

  const top3 = users.slice(0, 3);
  const rest = users.slice(3);

  return (
    <div style={{ minHeight: '100vh', background: 'radial-gradient(ellipse 90% 45% at 50% 0%, rgba(88,28,135,0.25) 0%, #070b14 55%)', paddingBottom: 80 }}>
      <SEO
        title="Leaderboard — Top Cinephile Viewers"
        description="See who's watching the most on Cinephile. All-time watch time rankings for every logged-in user."
      />

      {/* Header spacer */}
      <div style={{ paddingTop: 96 }} />

      {/* Page header */}
      <div style={{ maxWidth: 720, margin: '0 auto', padding: '0 16px 36px', textAlign: 'center' }}>
        <h1 style={{
          color: '#fff',
          fontSize: 'clamp(32px, 5vw, 52px)',
          fontWeight: 900,
          letterSpacing: '-1px',
          margin: 0,
          lineHeight: 1.1,
        }}>
          Cinephile{' '}
          <span style={{
            backgroundImage: 'linear-gradient(135deg, #f59e0b, #ef4444)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
          }}>
            Leaderboard
          </span>
        </h1>
      </div>

      {/* Loading */}
      {loading && (
        <div style={{ maxWidth: 720, margin: '0 auto', padding: '0 16px' }}>
          {[...Array(8)].map((_, i) => (
            <div key={i} style={{
              height: 56,
              borderRadius: 16,
              background: 'rgba(255,255,255,0.03)',
              marginBottom: 8,
              animation: 'pulse 1.5s ease infinite',
            }} />
          ))}
        </div>
      )}

      {/* Error */}
      {error && !loading && (
        <div style={{ textAlign: 'center', padding: '60px 16px' }}>
          <p style={{ fontSize: 48, margin: '0 0 12px' }}>😞</p>
          <p style={{ color: '#fff', fontWeight: 700 }}>Couldn't load leaderboard</p>
          <p style={{ color: '#6b7280', fontSize: 12, marginTop: 4 }}>{error}</p>
        </div>
      )}

      {/* Empty */}
      {!loading && !error && users.length === 0 && (
        <div style={{ textAlign: 'center', padding: '60px 16px' }}>
          <p style={{ fontSize: 56, margin: '0 0 16px' }}>🎬</p>
          <p style={{ color: '#fff', fontWeight: 900, fontSize: 18 }}>No one's on the board yet!</p>
          <p style={{ color: '#6b7280', fontSize: 13, marginTop: 8 }}>Be the first to watch content and claim the top spot.</p>
        </div>
      )}

      {/* Content */}
      {!loading && !error && users.length > 0 && (() => {
        const getPhoto = (u) => u?.photoURL || (u?.uid === currentUser?.uid ? currentUser?.photoURL : null);

        return (
          <>
            {/* Podium */}
            <div style={{ maxWidth: 720, margin: '0 auto', padding: '0 16px', marginBottom: 40 }}>
              <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'center', gap: 12 }}>
                <PodiumCard user={top3[1] ? { ...top3[1], photoURL: getPhoto(top3[1]) } : null} position={2} currentUid={currentUser?.uid} />
                <PodiumCard user={top3[0] ? { ...top3[0], photoURL: getPhoto(top3[0]) } : null} position={1} currentUid={currentUser?.uid} />
                <PodiumCard user={top3[2] ? { ...top3[2], photoURL: getPhoto(top3[2]) } : null} position={3} currentUid={currentUser?.uid} />
              </div>
            </div>

            {/* Rest of list */}
            {rest.length > 0 && (
              <div style={{ maxWidth: 720, margin: '0 auto', padding: '0 16px' }}>
                {/* Divider */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
                  <div style={{ flex: 1, height: 1, background: 'linear-gradient(to right, transparent, rgba(255,255,255,0.08), transparent)' }} />
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#4b5563', fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 2 }}>
                    <FaTrophy style={{ color: 'rgba(234,179,8,0.4)', fontSize: 10 }} />
                    Rankings
                  </span>
                  <div style={{ flex: 1, height: 1, background: 'linear-gradient(to right, rgba(255,255,255,0.08), transparent)' }} />
                </div>

                {rest.map((u, idx) => {
                  const rank = idx + 4;
                  const isYou = u.uid === currentUser?.uid;
                  return (
                    <div
                      key={u.uid}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        padding: '12px 16px',
                        borderRadius: 16,
                        marginBottom: 8,
                        background: isYou
                          ? 'linear-gradient(90deg, rgba(220,38,38,0.12), rgba(220,38,38,0.04))'
                          : 'rgba(255,255,255,0.025)',
                        border: isYou
                          ? '1px solid rgba(239,68,68,0.3)'
                          : '1px solid rgba(255,255,255,0.05)',
                        transition: 'all 0.2s ease',
                      }}
                    >
                      {/* Rank */}
                      <span style={{
                        width: 28,
                        textAlign: 'center',
                        fontWeight: 900,
                        fontSize: 13,
                        flexShrink: 0,
                        color: isYou ? '#f87171' : '#4b5563',
                      }}>
                        #{rank}
                      </span>

                      {/* Avatar */}
                      <UserAvatar
                        name={u.displayName}
                        photoURL={getPhoto(u)}
                        size="sm"
                        ringColor={isYou ? 'rgba(239,68,68,0.5)' : 'rgba(255,255,255,0.08)'}
                      />

                    {/* Name */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{
                        color: isYou ? '#fff' : '#e5e7eb',
                        fontWeight: 700,
                        fontSize: 13,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        margin: 0,
                      }}>
                        {u.displayName}
                        {isYou && (
                          <span style={{
                            marginLeft: 8,
                            fontSize: 9,
                            color: '#f87171',
                            background: 'rgba(239,68,68,0.15)',
                            padding: '2px 6px',
                            borderRadius: 99,
                            fontWeight: 900,
                          }}>
                            You
                          </span>
                        )}
                      </p>
                    </div>

                    {/* Progress bar (visible on desktop) */}
                    <div className="hidden sm:block" style={{ flex: 1, height: 6, borderRadius: 99, background: 'rgba(255,255,255,0.07)', overflow: 'hidden', margin: '0 8px' }}>
                      <div style={{
                        width: `${Math.max((u.totalMinutes / maxMinutes) * 100, 3)}%`,
                        height: '100%',
                        borderRadius: 99,
                        background: 'linear-gradient(90deg, #dc2626, #f87171)',
                        transition: 'width 0.8s ease',
                      }} />
                    </div>

                    {/* Time */}
                    <span style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      fontSize: 12,
                      fontWeight: 800,
                      flexShrink: 0,
                      color: isYou ? '#f87171' : '#6b7280',
                    }}>
                      <BiTime style={{ fontSize: 14 }} />
                      {formatTime(u.totalMinutes)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </>
      );
    })()}
    </div>
  );
}
