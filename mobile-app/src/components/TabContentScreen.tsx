/**
 * Reusable tab content screen — used by Movies, TV Shows, Anime
 * Each tab passes a different tabId to fetchTab()
 */
import React, { useEffect, useState, useCallback } from 'react';
import {
  StyleSheet, View, Text, ScrollView, FlatList,
  TouchableOpacity, ActivityIndicator, Dimensions, RefreshControl, Alert, Platform,
} from 'react-native';
import { Image } from 'expo-image';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { fetchTab, getCachedTab, getPersistentTab, setPersistentTab } from '../utils/aoneroom';
import { auth } from '../utils/firebase';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import AuthModal from './AuthModal';
import Logo from './Logo';
import ProfileModal from './ProfileModal';

const { width } = Dimensions.get('window');
const CARD_W = (width - 48) / 3;

type Item = {
  subjectId: string;
  title: string;
  poster_url: string | null;
  cover_url?: string | null;
  slug: string | null;
  detailPath: string | null;
  subjectType: number;
  year: string | null;
  score?: string | number | null;
};

type Row = {
  title: string;
  items: Item[];
};

type TabData = {
  banners: Item[];
  rows: Row[];
};

type Props = {
  tabId: number;
  headerTitle: string;
};

export default function TabContentScreen({ tabId, headerTitle }: Props) {
  const router = useRouter();
  const cached = getCachedTab(tabId);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<TabData>({ banners: [], rows: [] });
  const [user, setUser] = useState<User | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);

  useEffect(() => {
    if (!auth) return;
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
    });
    return () => unsubscribe();
  }, []);

  const handleUserPress = () => {
    setShowProfileModal(true);
  };

  const getInitials = () => {
    if (user?.displayName) return user.displayName[0].toUpperCase();
    if (user?.email) return user.email[0].toUpperCase();
    return '?';
  };

  const load = useCallback(async (isRefresh = false) => {
    try {
      setError(null);
      // 1. Try loading cached data instantly
      const cachedData = await getPersistentTab(tabId);
      if (cachedData && cachedData.banners && cachedData.banners.length > 0) {
        setData(cachedData);
        setLoading(false);
      } else if (!isRefresh) {
        setLoading(true);
      }

      // 2. Fetch fresh data from backend
      const result = await fetchTab(tabId);
      setData(result);
      await setPersistentTab(tabId, result);
    } catch (err: any) {
      console.warn('TabContent load error:', err);
      const currentCache = await getPersistentTab(tabId);
      if (!currentCache || !currentCache.banners || currentCache.banners.length === 0) {
        setError('Failed to load content. Check your internet.');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [tabId]);

  useEffect(() => { load(); }, [load]);

  const handlePlay = (item: Item) => {
    router.push({
      pathname: '/watch',
      params: {
        subjectId: item.subjectId,
        slug: item.detailPath || item.slug || '',
        title: item.title,
        isTV: item.subjectType === 2 ? 'true' : 'false',
        poster: item.poster_url || '',
      },
    });
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#e50914" />
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>{error}</Text>
        <TouchableOpacity style={styles.retryBtn} onPress={() => load()}>
          <Text style={styles.retryBtnText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const hero = data.banners[0];

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginLeft: -8 }}>
          <Logo />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <TouchableOpacity onPress={() => router.push('/search')}>
            <Ionicons name="search" size={22} color="#fff" />
          </TouchableOpacity>
          {user ? (
            <TouchableOpacity onPress={handleUserPress} style={styles.avatarBtn}>
              {user.photoURL ? (
                <Image source={{ uri: user.photoURL }} style={styles.avatarImg} contentFit="cover" transition={150} />
              ) : (
                <Text style={styles.avatarText}>{getInitials()}</Text>
              )}
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={() => setShowAuthModal(true)} style={styles.signInBtn}>
              <Text style={styles.signInBtnText}>Sign In</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { setRefreshing(true); load(true); }}
            tintColor="#e50914"
          />
        }
      >
        {/* Hero Banner */}
        {hero && (
          <TouchableOpacity style={styles.hero} onPress={() => handlePlay(hero)} activeOpacity={0.9}>
            <Image source={{ uri: hero.cover_url || hero.poster_url || '' }} style={styles.heroImg} contentFit="cover" transition={200} />
            <View style={styles.heroGrad} />
            <View style={styles.heroInfo}>
              <Text style={styles.heroTitle} numberOfLines={2}>{hero.title}</Text>
              <View style={styles.playBtn}>
                <Text style={styles.playBtnText}>▶  Watch Now</Text>
              </View>
            </View>
          </TouchableOpacity>
        )}

        {/* Content Rows */}
        {data.rows.map((row, idx) => (
          <View key={idx} style={styles.row}>
            <Text style={styles.rowTitle}>{row.title}</Text>
            <FlatList
              horizontal
              data={row.items}
              keyExtractor={(item) => String(item.subjectId)}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingRight: 16 }}
              initialNumToRender={4}
              maxToRenderPerBatch={4}
              windowSize={3}
              removeClippedSubviews={Platform.OS === 'android'}
              renderItem={({ item }) => (
                <TouchableOpacity style={styles.card} onPress={() => handlePlay(item)}>
                  <Image source={{ uri: item.poster_url || '' }} style={styles.cardImg} contentFit="cover" transition={200} />
                  {item.subjectType === 2 && (
                    <View style={styles.tvBadge}><Text style={styles.tvBadgeText}>TV</Text></View>
                  )}
                  {item.score && (
                    <View style={styles.ratingBadge}>
                      <Text style={styles.ratingText}>⭐ {Number(item.score).toFixed(1)}</Text>
                    </View>
                  )}
                  <Text style={styles.cardTitle} numberOfLines={1}>{item.title}</Text>
                  {item.year && <Text style={styles.cardYear}>{item.year}</Text>}
                </TouchableOpacity>
              )}
            />
          </View>
        ))}
      </ScrollView>
      <AuthModal isOpen={showAuthModal} onClose={() => setShowAuthModal(false)} />
      <ProfileModal isOpen={showProfileModal} onClose={() => setShowProfileModal(false)} user={user} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#070b14' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#070b14', padding: 24 },
  errorText: { color: '#9ca3af', fontSize: 14, textAlign: 'center', marginBottom: 16 },
  retryBtn: { paddingVertical: 10, paddingHorizontal: 28, backgroundColor: '#e50914', borderRadius: 8 },
  retryBtnText: { color: '#fff', fontWeight: 'bold' },
  header: { height: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  logo: {
    color: '#e50914',
    fontSize: 26,
    fontWeight: '900',
    letterSpacing: -0.5,
    fontFamily: Platform.OS === 'android' ? 'sans-serif-condensed' : (Platform.OS === 'ios' ? 'HelveticaNeue-CondensedBold' : 'Impact, Arial Black, sans-serif'),
  },
  tabTitle: { color: '#9ca3af', fontSize: 14, fontWeight: '600' },
  scroll: { paddingBottom: 80, paddingTop: 16 },
  hero: { width, height: width > 500 ? Math.min(width * 0.5625, 350) : Math.min(width * 0.6, 240), position: 'relative', marginBottom: 20 },
  heroImg: { width: '100%', height: '100%' },
  heroGrad: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(7,11,20,0.55)' },
  heroInfo: { position: 'absolute', bottom: 20, left: 16, right: 16 },
  heroTitle: { color: '#fff', fontSize: 20, fontWeight: 'bold', marginBottom: 10, textShadowColor: 'rgba(0,0,0,0.9)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 },
  playBtn: { alignSelf: 'flex-start', paddingVertical: 8, paddingHorizontal: 20, backgroundColor: '#e50914', borderRadius: 20 },
  playBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 13 },
  row: { marginBottom: 24, paddingLeft: 16 },
  rowTitle: { color: '#fff', fontSize: 16, fontWeight: 'bold', marginBottom: 10 },
  card: { width: 120, marginRight: 14, position: 'relative' },
  cardImg: { width: 120, height: 175, borderRadius: 8, backgroundColor: '#1f2937' },
  tvBadge: { position: 'absolute', top: 6, left: 6, backgroundColor: '#3b82f6', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 2 },
  tvBadgeText: { color: '#fff', fontSize: 9, fontWeight: 'bold' },
  ratingBadge: { position: 'absolute', top: 6, right: 6, backgroundColor: 'rgba(0,0,0,0.75)', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 2 },
  ratingText: { color: '#fbbf24', fontSize: 9, fontWeight: 'bold' },
  cardTitle: { color: '#e5e7eb', fontSize: 11, fontWeight: '600', marginTop: 5 },
  cardYear: { color: '#6b7280', fontSize: 10, marginTop: 2 },
  avatarBtn: { width: 28, height: 28, borderRadius: 14, backgroundColor: 'rgba(229, 9, 20, 0.2)', borderWidth: 1, borderColor: 'rgba(229, 9, 20, 0.35)', justifyContent: 'center', alignItems: 'center', overflow: 'hidden' },
  avatarImg: { width: '100%', height: '100%' },
  avatarText: { color: '#e50914', fontSize: 13, fontWeight: 'bold' },
  signInBtn: { backgroundColor: '#e50914', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  signInBtnText: { color: '#fff', fontSize: 11, fontWeight: 'bold' },
});
