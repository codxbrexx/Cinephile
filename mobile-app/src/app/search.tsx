import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  Dimensions,
  Keyboard,
} from 'react-native';
import { Image } from 'expo-image';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { fetchSearch, fetchSuggestions } from '../utils/aoneroom';

const { width } = Dimensions.get('window');
const numColumns = 3;
const cardWidth = (width - 32 - 24) / 3;
const cardHeight = cardWidth * 1.45;

export default function SearchScreen() {
  const router = useRouter();
  const [query, setQuery] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [results, setResults] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showSuggestions, setShowSuggestions] = useState<boolean>(false);
  const inputRef = useRef<TextInput>(null);
  const isSearchingRef = useRef<boolean>(false); // Track if user submitted a search
  const activeQueryRef = useRef<string>('');

  // Debounce suggestions: Fetch suggestions quickly (150ms) as the user types
  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      setSuggestions([]);
      setShowSuggestions(false);
      setError(null);
      return;
    }
    const t = setTimeout(() => {
      fetchSugs(query);
    }, 150);
    return () => clearTimeout(t);
  }, [query]);

  const doSearch = async (q: string) => {
    try {
      setLoading(true);
      setError(null);
      isSearchingRef.current = true; // Mark as searching
      setShowSuggestions(false); // Hide suggestions when executing full search
      const data = await fetchSearch(q);
      setResults(data);
    } catch (err) {
      setError('Search failed. Check your internet connection.');
    } finally {
      setLoading(false);
    }
  };

  const fetchSugs = async (text: string) => {
    activeQueryRef.current = text;
    try {
      const data = await fetchSuggestions(text);
      
      // If query changed or search was submitted while loading, ignore this stale result
      if (activeQueryRef.current !== text || isSearchingRef.current) {
        return;
      }

      if (data && data.length > 0) {
        // Safe search suggestion filter
        const blockedKeywords = ['sex', 'xxx', 'porn', 'adult', 'nude', 'erotic', 'nsfw', 'x-rated', 'fuck'];
        const cleanSugs = data.filter((item: string) => {
          const lowerItem = item.toLowerCase();
          return !blockedKeywords.some(keyword => lowerItem.includes(keyword));
        });

        if (cleanSugs.length > 0 && !isSearchingRef.current) {
          setSuggestions(cleanSugs.slice(0, 8)); // Max 8 suggestions (Movie Box style)
          setShowSuggestions(true);
        } else {
          setSuggestions([]);
          setShowSuggestions(false);
        }
      } else {
        setSuggestions([]);
        setShowSuggestions(false);
      }
    } catch (err) {
      console.warn('fetchSugs error:', err);
      if (activeQueryRef.current === text) {
        setSuggestions([]);
        setShowSuggestions(false);
      }
    }
  };

  const handleQueryChange = (text: string) => {
    setQuery(text);
    isSearchingRef.current = false; // Reset search status on new keystroke
    if (!text.trim()) {
      setSuggestions([]);
      setShowSuggestions(false);
      setResults([]);
      setError(null);
    } else {
      setResults([]); // Clear old results immediately when user starts editing
      setShowSuggestions(true); // Open suggestions box
    }
  };

  const handleSelectSuggestion = (word: string) => {
    setQuery(word);
    isSearchingRef.current = true;
    setShowSuggestions(false);
    Keyboard.dismiss();
    doSearch(word);
  };

  const handleSubmitSearch = () => {
    if (query.trim()) {
      setShowSuggestions(false);
      Keyboard.dismiss();
      doSearch(query);
    }
  };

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

  return (
    <SafeAreaView style={styles.container}>
      {/* ── Search Header ── */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color="#fff" />
        </TouchableOpacity>
        <View style={styles.inputWrap}>
          <Ionicons name="search" size={18} color="#6b7280" style={{ marginRight: 8 }} />
          <TextInput
            ref={inputRef}
            style={styles.input}
            placeholder="Search movies, shows, anime..."
            placeholderTextColor="#4b5563"
            value={query}
            onChangeText={handleQueryChange}
            onSubmitEditing={handleSubmitSearch}
            returnKeyType="search"
            autoFocus
          />
          {query.length > 0 && (
            <TouchableOpacity onPress={() => handleQueryChange('')} style={{ padding: 2 }}>
              <Ionicons name="close-circle" size={18} color="#6b7280" />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* ── Suggestions dropdown (compact, max 5 items) ── */}
      {showSuggestions && suggestions.length > 0 && (
        <View style={styles.suggestionsDropdown}>
          {suggestions.map((item, index) => (
            <TouchableOpacity
              key={index}
              style={[
                styles.suggestionItem,
                index === suggestions.length - 1 && { borderBottomWidth: 0 },
              ]}
              onPress={() => handleSelectSuggestion(item)}
            >
              <Ionicons name="search-outline" size={15} color="#6b7280" style={{ marginRight: 10 }} />
              <Text style={styles.suggestionText} numberOfLines={1}>{item}</Text>
              <Ionicons name="arrow-up-outline" size={14} color="#374151" style={{ marginLeft: 'auto', transform: [{ rotate: '45deg' }] }} />
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* ── Content Area ── */}
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#e50914" />
          <Text style={styles.loadingText}>Searching...</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Ionicons name="wifi-outline" size={44} color="#374151" />
          <Text style={styles.msgText}>{error}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={() => doSearch(query)}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : results.length > 0 ? (
        <FlatList
          key={numColumns}
          data={results}
          numColumns={numColumns}
          columnWrapperStyle={{ justifyContent: 'flex-start', gap: 12 }}
          contentContainerStyle={styles.list}
          keyExtractor={(item) => String(item.subjectId)}
          keyboardShouldPersistTaps="handled"
          onScrollBeginDrag={() => setShowSuggestions(false)}
          renderItem={({ item }) => (
            <TouchableOpacity style={styles.card} onPress={() => handlePlay(item)}>
              <Image
                source={{ uri: item.poster_url }}
                style={styles.cardImg}
                contentFit="cover"
                transition={200}
              />
              {item.subjectType === 2 && (
                <View style={styles.tvBadge}>
                  <Text style={styles.tvBadgeText}>TV</Text>
                </View>
              )}
              <Text style={styles.cardTitle} numberOfLines={1}>
                {item.title || item.name}
              </Text>
              {item.year && <Text style={styles.cardYear}>{item.year}</Text>}
            </TouchableOpacity>
          )}
        />
      ) : query.trim() && !loading ? (
        <View style={styles.center}>
          <Ionicons name="search-outline" size={52} color="#1f2937" />
          <Text style={styles.msgText}>No results for "{query}"</Text>
          <Text style={styles.msgSubText}>Try a different keyword</Text>
        </View>
      ) : !query.trim() ? (
        <View style={styles.center}>
          <Ionicons name="film-outline" size={52} color="#1f2937" />
          <Text style={styles.msgText}>Search for movies, shows & anime</Text>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#070b14',
  },
  header: {
    height: 62,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#1a2030',
    gap: 10,
  },
  backBtn: {
    width: 36,
    height: 36,
    justifyContent: 'center',
    alignItems: 'center',
  },
  inputWrap: {
    flex: 1,
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#111827',
    borderRadius: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#1f2937',
  },
  input: {
    flex: 1,
    color: '#fff',
    fontSize: 14,
    height: '100%',
    padding: 0,
  },

  // ── Suggestions dropdown ──
  suggestionsDropdown: {
    backgroundColor: '#0d1220',
    borderBottomWidth: 1,
    borderBottomColor: '#1a2030',
    zIndex: 50,
  },
  suggestionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#111827',
  },
  suggestionText: {
    color: '#d1d5db',
    fontSize: 14,
    flex: 1,
  },

  // ── Content ──
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
    gap: 12,
  },
  loadingText: {
    color: '#6b7280',
    fontSize: 14,
    marginTop: 8,
  },
  msgText: {
    color: '#9ca3af',
    fontSize: 15,
    textAlign: 'center',
    fontWeight: '500',
  },
  msgSubText: {
    color: '#4b5563',
    fontSize: 13,
    textAlign: 'center',
  },
  retryBtn: {
    marginTop: 4,
    paddingVertical: 10,
    paddingHorizontal: 28,
    backgroundColor: '#e50914',
    borderRadius: 8,
  },
  retryText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 13,
  },

  // ── Results grid ──
  list: {
    padding: 16,
    gap: 16,
  },
  card: {
    width: cardWidth,
    marginBottom: 4,
  },
  cardImg: {
    width: cardWidth,
    height: cardHeight,
    borderRadius: 8,
    backgroundColor: '#1f2937',
  },
  tvBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    backgroundColor: '#3b82f6',
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  tvBadgeText: {
    color: '#fff',
    fontSize: 9,
    fontWeight: 'bold',
  },
  cardTitle: {
    color: '#e5e7eb',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 6,
  },
  cardYear: {
    color: '#6b7280',
    fontSize: 11,
    marginTop: 2,
  },
});
