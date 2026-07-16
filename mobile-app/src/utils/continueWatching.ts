import { Platform } from 'react-native';

// Defensive storage wrapper (same pattern as watch.tsx)
let storage: any = {
  getItem: async (key: string) => {
    if (Platform.OS === 'web') {
      try { return localStorage.getItem(key); } catch {}
    }
    return null;
  },
  setItem: async (key: string, val: string) => {
    if (Platform.OS === 'web') {
      try { localStorage.setItem(key, val); } catch {}
    }
  },
  removeItem: async (key: string) => {
    if (Platform.OS === 'web') {
      try { localStorage.removeItem(key); } catch {}
    }
  },
};

try {
  const AsyncStorage = require('@react-native-async-storage/async-storage').default;
  if (AsyncStorage) storage = AsyncStorage;
} catch {}

const CW_KEY = 'cinephile:continueWatching';
const MAX_CW_ITEMS = 20;

export type CWItem = {
  subjectId: string;
  slug: string;
  title: string;
  poster_url: string;
  isTV: boolean;
  season?: number;
  episode?: number;
  progress: number;   // seconds watched
  duration: number;   // total seconds (0 if unknown)
  updatedAt: number;  // timestamp ms
};

export async function getContinueWatching(): Promise<CWItem[]> {
  try {
    const raw = await storage.getItem(CW_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as CWItem[];
  } catch {
    return [];
  }
}

export async function saveContinueWatching(item: CWItem): Promise<void> {
  try {
    // Don't save if less than 5 seconds or basically at the start
    if (item.progress < 5) return;
    
    const list = await getContinueWatching();
    // Filter out any existing item with the same subjectId (deduplicate)
    const filtered = list.filter((i) => i.subjectId !== item.subjectId);
    // Add new item to front
    filtered.unshift({ ...item, updatedAt: Date.now() });
    // Keep only last MAX_CW_ITEMS
    const trimmed = filtered.slice(0, MAX_CW_ITEMS);
    await storage.setItem(CW_KEY, JSON.stringify(trimmed));
  } catch (err) {
    console.warn('[ContinueWatching] Failed to save:', err);
  }
}

export async function removeContinueWatching(
  subjectId: string,
  season?: number,
  episode?: number
): Promise<void> {
  try {
    const list = await getContinueWatching();
    const filtered = list.filter((i) => i.subjectId !== subjectId);
    await storage.setItem(CW_KEY, JSON.stringify(filtered));
  } catch {}
}
