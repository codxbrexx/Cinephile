import React, { useEffect, useState } from 'react';
import {
  StyleSheet, View, Text, FlatList, Image, TouchableOpacity,
  Dimensions, ActivityIndicator
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { getContinueWatching, removeContinueWatching, CWItem } from '../utils/continueWatching';

const { width } = Dimensions.get('window');
const CARD_W = (width - 48) / 3;

export default function HistoryScreen() {
  const router = useRouter();
  const [history, setHistory] = useState<CWItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  const loadHistory = async () => {
    try {
      setLoading(true);
      const items = await getContinueWatching();
      setHistory(items);
    } catch (err) {
      console.warn('Failed to load history:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHistory();
  }, []);

  const handleDeleteItem = async (item: CWItem) => {
    await removeContinueWatching(item.subjectId, item.season, item.episode);
    loadHistory();
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Watch History</Text>
        <View style={{ width: 40 }} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#e50914" />
        </View>
      ) : history.length === 0 ? (
        <View style={styles.center}>
          <Ionicons name="time-outline" size={60} color="#374151" />
          <Text style={styles.emptyText}>Your watch history is empty.</Text>
          <TouchableOpacity style={styles.exploreBtn} onPress={() => router.replace('/')}>
            <Text style={styles.exploreBtnText}>Explore Content</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={history}
          keyExtractor={(item) => item.subjectId}
          numColumns={3}
          contentContainerStyle={styles.list}
          columnWrapperStyle={styles.columnWrapper}
          renderItem={({ item }) => {
            const pct = item.duration > 0 ? Math.min(1, item.progress / item.duration) : 0;
            return (
              <View style={styles.cardContainer}>
                <TouchableOpacity
                  style={styles.card}
                  onPress={() => router.push({
                    pathname: '/watch',
                    params: {
                      subjectId: item.subjectId,
                      slug: item.slug,
                      title: item.title,
                      isTV: item.isTV ? 'true' : 'false',
                      poster: item.poster_url || '',
                    },
                  })}
                >
                  <Image source={{ uri: item.poster_url }} style={styles.cardImg} resizeMode="cover" />
                  
                  {/* Progress bar */}
                  <View style={styles.progressBg}>
                    <View style={[styles.progressFill, { width: `${pct * 100}%` }]} />
                  </View>

                  {/* Delete from history button */}
                  <TouchableOpacity
                    style={styles.deleteBtn}
                    onPress={() => handleDeleteItem(item)}
                  >
                    <Ionicons name="trash-outline" size={14} color="#fff" />
                  </TouchableOpacity>
                </TouchableOpacity>
                <Text style={styles.cardTitle} numberOfLines={1}>{item.title}</Text>
              </View>
            );
          }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#070b14' },
  header: { height: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.05)' },
  backBtn: { width: 40, height: 40, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { color: '#fff', fontSize: 18, fontWeight: 'bold' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  emptyText: { color: '#9ca3af', fontSize: 15, marginTop: 16, marginBottom: 24 },
  exploreBtn: { paddingVertical: 12, paddingHorizontal: 28, backgroundColor: '#e50914', borderRadius: 8 },
  exploreBtnText: { color: '#fff', fontSize: 14, fontWeight: 'bold' },
  list: { padding: 16, gap: 16 },
  columnWrapper: { justifyContent: 'flex-start', gap: 8 },
  cardContainer: { width: CARD_W, marginBottom: 8 },
  card: { width: CARD_W, height: CARD_W * 1.45, borderRadius: 8, overflow: 'hidden', backgroundColor: '#1f2937', position: 'relative' },
  cardImg: { width: '100%', height: '100%' },
  progressBg: { position: 'absolute', bottom: 0, left: 0, right: 0, height: 3, backgroundColor: 'rgba(255,255,255,0.2)' },
  progressFill: { height: '100%', backgroundColor: '#e50914' },
  deleteBtn: { position: 'absolute', top: 6, right: 6, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center' },
  cardTitle: { color: '#fff', fontSize: 11, fontWeight: '600', marginTop: 6 },
  cardSubtitle: { color: '#6b7280', fontSize: 10, marginTop: 1 },
});
