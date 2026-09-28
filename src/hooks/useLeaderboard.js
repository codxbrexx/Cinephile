import { useState, useEffect } from 'react';
import { collection, query, orderBy, limit, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';

/**
 * useLeaderboard
 *
 * Real-time listener on the public `leaderboard` collection.
 * Returns top N users sorted by totalMinutes descending.
 *
 * @param {number} maxUsers - How many top users to fetch (default 50)
 * @returns {{ users: Array, loading: boolean, error: string|null }}
 */
export function useLeaderboard(maxUsers = 50) {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!db || !db.app) {
      setError('Firestore not initialized');
      setLoading(false);
      return;
    }

    const q = query(
      collection(db, 'leaderboard'),
      orderBy('totalMinutes', 'desc'),
      limit(maxUsers)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const data = snapshot.docs.map((doc, idx) => ({
          rank: idx + 1,
          ...doc.data(),
        }));
        setUsers(data);
        setLoading(false);
        setError(null);
      },
      (err) => {
        console.error('[Leaderboard] Firestore error:', err);
        setError('Failed to load leaderboard');
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [maxUsers]);

  return { users, loading, error };
}
