import { useEffect, useRef } from 'react';
import { doc, setDoc, increment, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';

/**
 * useWatchTimeTracker
 *
 * Tracks how long a logged-in user watches content on Cinephile.
 * - Updates Firestore every 15 seconds while `isPlaying` is true.
 * - Flushes any remaining elapsed time when paused or unmounted.
 * - Writes to:
 *     users/{uid}/watchStats/daily/{YYYY-MM-DD}  → { totalMinutes }
 *     leaderboard/{uid}                          → { uid, displayName, totalMinutes, lastActive }
 *
 * @param {object|null} user - Firebase Auth user object (or null if not logged in)
 * @param {boolean} isPlaying - Whether the player is currently active
 */
export function useWatchTimeTracker(user, isPlaying) {
  const FLUSH_INTERVAL_MS = 15_000; // Flush every 15 seconds while playing
  const MIN_FLUSH_MINUTES = 0.08;   // Minimum 5 seconds (0.08 min) to count

  const startTimeRef = useRef(null);
  const intervalRef = useRef(null);
  const userRef = useRef(user);

  // Keep userRef in sync so flush always reads the latest user
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // Store flush in a ref so setInterval always calls the latest version (avoids stale closure)
  const flushRef = useRef(null);
  flushRef.current = async (minutes) => {
    const currentUser = userRef.current;
    if (!currentUser || minutes < MIN_FLUSH_MINUTES) return;

    // Check Firestore is initialized
    if (!db || !db.app) {
      console.warn('[WatchTracker] Firestore not initialized, skipping write');
      return;
    }

    const todayKey = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    const uid = currentUser.uid;
    const displayName =
      currentUser.displayName ||
      currentUser.email?.split('@')[0] ||
      'Cinephile User';

    const roundedMins = Number(minutes.toFixed(2));
    console.log(`[WatchTracker] ⏱️ Flushing ${roundedMins} min for ${displayName}`);

    try {
      // 1. Private daily stats (4 path segments: users/uid/watchStats/todayKey)
      await setDoc(
        doc(db, 'users', uid, 'watchStats', todayKey),
        { totalMinutes: increment(roundedMins) },
        { merge: true }
      );

      // 2. Public leaderboard (2 path segments: leaderboard/uid)
      await setDoc(
        doc(db, 'leaderboard', uid),
        {
          uid,
          displayName,
          photoURL: currentUser.photoURL || null,
          totalMinutes: increment(roundedMins),
          lastActive: serverTimestamp(),
        },
        { merge: true }
      );

      console.log(`[WatchTracker] ✅ Successfully updated leaderboard for ${displayName} (+${roundedMins}m)`);
    } catch (err) {
      console.error('[WatchTracker] ❌ Firestore write failed:', err?.code, err?.message, err);
    }
  };

  useEffect(() => {
    // If not logged in or not playing, flush any remaining elapsed watch time and stop interval
    if (!user || !isPlaying) {
      if (startTimeRef.current) {
        const elapsedMs = Date.now() - startTimeRef.current;
        const elapsedMins = elapsedMs / 60000;
        startTimeRef.current = null;
        flushRef.current(elapsedMins);
      }
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      return;
    }

    // Start tracking session
    startTimeRef.current = Date.now();

    intervalRef.current = setInterval(() => {
      if (!startTimeRef.current || !userRef.current) return;
      const now = Date.now();
      const elapsedMs = now - startTimeRef.current;
      const elapsedMins = elapsedMs / 60000;

      if (elapsedMins >= 0.25) { // At least 15 seconds elapsed
        startTimeRef.current = now; // Reset timer baseline to now
        flushRef.current(elapsedMins);
      }
    }, FLUSH_INTERVAL_MS);

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      if (startTimeRef.current) {
        const elapsedMs = Date.now() - startTimeRef.current;
        const elapsedMins = elapsedMs / 60000;
        startTimeRef.current = null;
        flushRef.current(elapsedMins);
      }
    };
  }, [user, isPlaying]);
}

