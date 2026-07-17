import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  StyleSheet,
  View,
  Text,
  ScrollView,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  Dimensions,
  Alert,
  Platform,
} from 'react-native';
import { Image } from 'expo-image';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useNavigation } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { fetchHome, getCachedHome, getPersistentHome, setPersistentHome } from '../utils/aoneroom';
import { auth } from '../utils/firebase';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import AuthModal from '../components/AuthModal';
import Logo from '../components/Logo';
import { getContinueWatching, CWItem } from '../utils/continueWatching';
import ProfileModal from '../components/ProfileModal';

const { width } = Dimensions.get('window');

export default function HomeScreen() {
  const router = useRouter();
  const cached = getCachedHome();
  const [loading, setLoading] = useState<boolean>(!cached);
  const [error, setError] = useState<string | null>(null);
  const [banners, setBanners] = useState<any[]>(cached?.banners || []);
  const [rows, setRows] = useState<any[]>(cached?.rows || []);
  const [retryKey, setRetryKey] = useState<number>(0);
  const [user, setUser] = useState<User | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [continueWatching, setContinueWatching] = useState<CWItem[]>([]);
  const [activeBannerIndex, setActiveBannerIndex] = useState<number>(0);
  const flatListRef = useRef<FlatList>(null);

  useEffect(() => {
    if (banners.length <= 1) return;
    const interval = setInterval(() => {
      const nextIndex = (activeBannerIndex + 1) % Math.min(banners.length, 7);
      flatListRef.current?.scrollToIndex({
        index: nextIndex,
        animated: true,
      });
    }, 5000);
    return () => clearInterval(interval);
  }, [banners, activeBannerIndex]);

  const onMomentumScrollEnd = useCallback((event: any) => {
    const slideSize = event.nativeEvent.layoutMeasurement.width;
    if (!slideSize) return;
    const index = Math.round(event.nativeEvent.contentOffset.x / slideSize);
    if (index !== activeBannerIndex && index >= 0 && index < Math.min(banners.length, 7)) {
      setActiveBannerIndex(index);
    }
  }, [activeBannerIndex, banners.length]);


  useEffect(() => {
    if (!auth) return;
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
    });
    return () => unsubscribe();
  }, []);

  // Load continue watching list on focus
  const navigation = useNavigation();
  useEffect(() => {
    const load = async () => {
      const cw = await getContinueWatching();
      setContinueWatching(cw);
    };
    load();
    const unsubscribe = navigation.addListener('focus', load);
    return unsubscribe;
  }, [navigation]);

  const handleUserPress = () => {
    setShowProfileModal(true);
  };

  const getInitials = () => {
    if (user?.displayName) return user.displayName[0].toUpperCase();
    if (user?.email) return user.email[0].toUpperCase();
    return '?';
  };

  useEffect(() => {
    const load = async () => {
      try {
        // 1. Try loading cached data instantly
        const cachedData = await getPersistentHome();
        if (cachedData && cachedData.banners && cachedData.banners.length > 0) {
          setBanners(cachedData.banners);
          setRows(cachedData.rows || []);
          setLoading(false); // Hide loading spinner instantly
        } else if (!banners || banners.length === 0) {
          setLoading(true);
        }
        
        setError(null);

        // 2. Fetch fresh data from backend
        const data = await fetchHome();
        setBanners(data.banners || []);
        setRows(data.rows || []);
        await setPersistentHome(data);
      } catch (err) {
        console.warn('HomeScreen error:', err);
        // Only show error screen if we don't have any banners displayed
        if (!banners || banners.length === 0) {
          setError('Failed to load content. Check your internet connection.');
        }
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [retryKey]);

  const handlePlay = (item: any) => {
    router.push({
      pathname: '/watch',
      params: {
        subjectId: item.subjectId,
        slug: item.detailPath || item.slug || '',
        title: item.title || item.name || 'Unknown',
        isTV: item.subjectType === 2 ? 'true' : 'false',
        poster: item.poster_url || '',
      },
    });
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#e50914" />
        <Text style={styles.loadingText}>Loading Cinephile...</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.center}>
        <Ionicons name="alert-circle" size={50} color="#e50914" />
        <Text style={styles.errorText}>{error}</Text>
        <TouchableOpacity style={styles.retryBtn} onPress={() => setRetryKey(k => k + 1)}>
          <Text style={styles.retryBtnText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const hero = banners[0];

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View style={{ marginLeft: -8 }}>
          <Logo />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <TouchableOpacity onPress={() => router.push('/search')}>
            <Ionicons name="search" size={24} color="#fff" />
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

      <ScrollView contentContainerStyle={styles.scroll}>



        {/* Continue Watching Section */}
        {continueWatching.length > 0 && (
          <View style={styles.cwRow}>
            <Text style={styles.rowTitle}>Continue Watching</Text>
            <FlatList
              horizontal
              data={continueWatching}
              keyExtractor={(item) => String(item.subjectId)}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingRight: 16 }}
              renderItem={({ item }) => {
                const progressPct = item.duration > 0 ? (item.progress / item.duration) * 100 : 0;
                return (
                  <TouchableOpacity
                    style={styles.cwCard}
                    onPress={() => {
                      router.push({
                        pathname: '/watch',
                        params: {
                          subjectId: item.subjectId,
                          slug: item.slug,
                          title: item.title,
                          isTV: item.isTV ? 'true' : 'false',
                          poster: item.poster_url,
                          season: item.season ? String(item.season) : undefined,
                          episode: item.episode ? String(item.episode) : undefined,
                        },
                      });
                    }}
                  >
                    <View style={styles.cwCardImgContainer}>
                      <Image source={{ uri: item.poster_url }} style={styles.cwCardImg} contentFit="cover" transition={200} />
                      <View style={styles.cwPlayOverlay}>
                        <Ionicons name="play-circle-outline" size={32} color="rgba(255, 255, 255, 0.85)" />
                      </View>
                      {/* Progress Bar */}
                      <View style={styles.cwProgressBarBg}>
                        <View style={[styles.cwProgressBarFill, { width: `${progressPct}%` }]} />
                      </View>
                    </View>
                    <Text style={styles.cwCardTitle} numberOfLines={1}>{item.title}</Text>
                    {item.isTV && item.season && item.episode ? (
                      <Text style={styles.cwCardSub}>S{item.season} E{item.episode}</Text>
                    ) : (
                      <Text style={styles.cwCardSub}>Movie</Text>
                    )}
                  </TouchableOpacity>
                );
              }}
            />
          </View>
        )}


        {rows.map((row, idx) => (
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
                  <Image source={{ uri: item.poster_url }} style={styles.cardImg} contentFit="cover" transition={200} />
                  {item.score && (
                    <View style={styles.ratingBadge}>
                      <Text style={styles.ratingText}>⭐ {Number(item.score).toFixed(1)}</Text>
                    </View>
                  )}
                  <Text style={styles.cardTitle} numberOfLines={1}>{item.title || item.name}</Text>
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
  loadingText: { color: '#9ca3af', fontSize: 15, marginTop: 12, fontWeight: '600' },
  errorText: { color: '#9ca3af', fontSize: 14, textAlign: 'center', marginTop: 12, marginBottom: 20, lineHeight: 22 },
  retryBtn: { paddingVertical: 10, paddingHorizontal: 28, backgroundColor: '#e50914', borderRadius: 8 },
  retryBtnText: { color: '#fff', fontSize: 14, fontWeight: 'bold' },
  header: { height: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, backgroundColor: '#070b14' },
  logo: {
    color: '#e50914',
    fontSize: 26,
    fontWeight: '900',
    letterSpacing: -0.5,
    fontFamily: Platform.OS === 'android' ? 'sans-serif-condensed' : (Platform.OS === 'ios' ? 'HelveticaNeue-CondensedBold' : 'Impact, Arial Black, sans-serif'),
  },
  scroll: { paddingBottom: 40, paddingTop: 16 },
  heroContainer: { width, position: 'relative', marginBottom: 24 },
  heroItem: { position: 'relative' },
  heroImg: { width: '100%', height: '100%' },
  heroGrad: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(7,11,20,0.5)' },
  heroInfo: { position: 'absolute', bottom: 28, left: 20, right: 20, alignItems: 'center' },
  heroTitle: { color: '#fff', fontSize: 24, fontWeight: 'bold', textAlign: 'center', marginBottom: 16, textShadowColor: 'rgba(0,0,0,0.8)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 8 },
  playBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', paddingVertical: 12, paddingHorizontal: 32, borderRadius: 30, elevation: 5 },
  playBtnText: { color: '#000', fontSize: 15, fontWeight: 'bold', marginLeft: 8 },
  indicators: { position: 'absolute', bottom: 12, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 },
  indicatorDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255, 255, 255, 0.4)' },
  indicatorDotActive: { width: 18, height: 6, borderRadius: 3, backgroundColor: '#e50914' },

  row: { marginBottom: 24, paddingLeft: 16 },
  rowTitle: { color: '#fff', fontSize: 17, fontWeight: 'bold', marginBottom: 12 },
  card: { width: 110, marginRight: 14, position: 'relative' },
  cardImg: { width: 110, height: 160, borderRadius: 8, backgroundColor: '#1f2937' },
  cardTitle: { color: '#fff', fontSize: 12, fontWeight: '600', marginTop: 6 },
  cardYear: { color: '#6b7280', fontSize: 11, marginTop: 2 },
  ratingBadge: { position: 'absolute', top: 6, right: 6, backgroundColor: 'rgba(0,0,0,0.75)', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 2 },
  ratingText: { color: '#fbbf24', fontSize: 9, fontWeight: 'bold' },
  cwRow: { marginBottom: 24, paddingLeft: 16 },
  cwCard: { width: 110, marginRight: 14 },
  cwCardImgContainer: { width: 110, height: 160, borderRadius: 8, overflow: 'hidden', backgroundColor: '#1f2937', position: 'relative' },
  cwCardImg: { width: '100%', height: '100%' },
  cwPlayOverlay: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.3)', justifyContent: 'center', alignItems: 'center' },
  cwProgressBarBg: { position: 'absolute', bottom: 0, left: 0, right: 0, height: 4, backgroundColor: 'rgba(255,255,255,0.3)' },
  cwProgressBarFill: { height: '100%', backgroundColor: '#2FF58B' }, // Movie Box neon green
  cwCardTitle: { color: '#fff', fontSize: 12, fontWeight: '600', marginTop: 6 },
  cwCardSub: { color: '#6b7280', fontSize: 11, marginTop: 1 },
  avatarBtn: { width: 28, height: 28, borderRadius: 14, backgroundColor: 'rgba(229, 9, 20, 0.2)', borderWidth: 1, borderColor: 'rgba(229, 9, 20, 0.35)', justifyContent: 'center', alignItems: 'center', overflow: 'hidden' },
  avatarImg: { width: '100%', height: '100%' },
  avatarText: { color: '#e50914', fontSize: 13, fontWeight: 'bold' },
  signInBtn: { backgroundColor: '#e50914', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  signInBtnText: { color: '#fff', fontSize: 11, fontWeight: 'bold' },
});
