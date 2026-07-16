import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  Image,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  Dimensions,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { fetchSearch, fetchSuggestions } from '../utils/aoneroom';

const { width } = Dimensions.get('window');
const numColumns = 3;
const cardWidth = (width - 32 - 24) / 3; // (width - 16*2 container padding - 12*2 column gaps)
const cardHeight = cardWidth * 1.45;

export default function SearchScreen() {
  const router = useRouter();
  const [query, setQuery] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [results, setResults] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showSuggestions, setShowSuggestions] = useState<boolean>(false);

  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      setSuggestions([]);
      setShowSuggestions(false);
      return;
    }
    const t = setTimeout(() => {
      doSearch(query);
    }, 350);
    return () => clearTimeout(t);
  }, [query]);

  const doSearch = async (q: string) => {
    try {
      setLoading(true);
      setError(null);
      const data = await fetchSearch(q);
      setResults(data);
    } catch (err) {
      setError('Search failed. Check your internet connection.');
    } finally {
      setLoading(false);
    }
  };

  const handleQueryChange = (text: string) => {
    setQuery(text);
    if (!text.trim()) {
      setSuggestions([]);
      setShowSuggestions(false);
      setResults([]);
    } else {
      setShowSuggestions(true);
      fetchSugs(text);
    }
  };

  const fetchSugs = async (text: string) => {
    try {
      const data = await fetchSuggestions(text);
      setSuggestions(data);
    } catch {
      setSuggestions([]);
    }
  };

  const handleSelectSuggestion = (word: string) => {
    setQuery(word);
    setShowSuggestions(false);
    doSearch(word);
  };

  const handlePlay = (item: any) => {
    router.push({
      pathname: '/watch',
      params: {
        subjectId: item.subjectId,
        slug: item.detailPath || item.slug || '',
        title: item.title || item.name || 'Unknown',
        isTV: item.subjectType === 2 ? 'true' : 'false',
      },
    });
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color="#fff" />
        </TouchableOpacity>
        <View style={styles.inputWrap}>
          <Ionicons name="search" size={18} color="#6b7280" style={{ marginRight: 8 }} />
          <TextInput
            style={styles.input}
            placeholder="Search movies, shows..."
            placeholderTextColor="#6b7280"
            value={query}
            onChangeText={handleQueryChange}
            onSubmitEditing={() => {
              if (query.trim()) {
                setShowSuggestions(false);
                doSearch(query);
              }
            }}
            autoFocus
          />
          {query.length > 0 && (
            <TouchableOpacity onPress={() => handleQueryChange('')}>
              <Ionicons name="close-circle" size={18} color="#9ca3af" />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#e50914" />
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={styles.msgText}>{error}</Text>
        </View>
      ) : results.length === 0 ? (
        query.trim() ? (
          <View style={styles.center}>
            <Ionicons name="search-outline" size={44} color="#1f2937" />
            <Text style={styles.msgText}>No results found</Text>
          </View>
        ) : null
      ) : (
        <FlatList
          key={numColumns}
          data={results}
          numColumns={numColumns}
          columnWrapperStyle={numColumns > 1 ? { justifyContent: 'flex-start', gap: 12 } : null}
          contentContainerStyle={styles.list}
          keyExtractor={(item) => String(item.subjectId)}
          renderItem={({ item }) => (
            <TouchableOpacity style={styles.card} onPress={() => handlePlay(item)}>
              <Image source={{ uri: item.poster_url }} style={styles.cardImg} resizeMode="cover" />
              <Text style={styles.cardTitle} numberOfLines={1}>{item.title || item.name}</Text>
              {item.year && <Text style={styles.cardYear}>{item.year}</Text>}
            </TouchableOpacity>
          )}
        />
      )}
      {showSuggestions && suggestions.length > 0 && (
        <View style={styles.suggestionsContainer}>
          <ScrollView keyboardShouldPersistTaps="handled">
            {suggestions.map((item, index) => (
              <TouchableOpacity
                key={index}
                style={styles.suggestionItem}
                onPress={() => handleSelectSuggestion(item)}
              >
                <Ionicons name="search" size={16} color="#6b7280" style={{ marginRight: 12 }} />
                <Text style={styles.suggestionText}>{item}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#070b14' },
  header: { height: 60, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: '#1f2937' },
  backBtn: { marginRight: 12, padding: 4 },
  inputWrap: { flex: 1, height: 40, flexDirection: 'row', alignItems: 'center', backgroundColor: '#151926', borderRadius: 20, paddingHorizontal: 12, borderWidth: 1, borderColor: '#1f2937' },
  input: { flex: 1, color: '#fff', fontSize: 14, height: '100%', padding: 0 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  msgText: { color: '#9ca3af', fontSize: 14, marginTop: 12, textAlign: 'center' },
  list: { padding: 16, gap: 16 },
  card: { width: cardWidth, marginBottom: 8 },
  cardImg: { width: cardWidth, height: cardHeight, borderRadius: 8, backgroundColor: '#1f2937' },
  cardTitle: { color: '#fff', fontSize: 12, fontWeight: '600', marginTop: 6 },
  cardYear: { color: '#6b7280', fontSize: 11, marginTop: 2 },
  suggestionsContainer: { position: 'absolute', top: 60, left: 0, right: 0, bottom: 0, backgroundColor: '#070b14', zIndex: 100, paddingHorizontal: 16, paddingTop: 10 },
  suggestionItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#151926' },
  suggestionText: { color: '#e5e7eb', fontSize: 14, fontWeight: '500' },
});
