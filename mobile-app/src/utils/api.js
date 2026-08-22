/* global __DEV__, process */
import Constants from 'expo-constants';
import { Platform } from 'react-native';

export const getApiBase = () => {
  // 1. Check for explicit environment variable if provided
  if (process.env.EXPO_PUBLIC_API_URL) {
    console.log('[API] Using EXPO_PUBLIC_API_URL:', process.env.EXPO_PUBLIC_API_URL);
    return process.env.EXPO_PUBLIC_API_URL;
  }

  // 2. If it's a production release build, use active online Cloudflare Pages API
  if (!__DEV__) {
    const url = 'https://cinephilee.pages.dev/api/cinephile';
    console.log('[API] Production Mode - Using Live Backend URL:', url);
    return url;
  }

  // If running on Web, use the browser's current hostname (localhost or local IP)
  if (Platform.OS === 'web') {
    const hostname = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
    const url = `http://${hostname}:3000/api/cinephile`;
    console.log('[API] Web Mode - Generated Backend URL:', url);
    return url;
  }

  // 3. Auto-detect host IP for local development
  // hostUri typically looks like "10.54.93.249:8081" (Local)
  // or "mxoiwbu-muntazirali-8081.exp.direct" (Tunnel)
  const hostUri = Constants.expoConfig?.hostUri || Constants.manifest2?.extra?.expoGo?.developer?.manifest?.debuggerHost || '';
  let hostIP = hostUri.split(':')[0];

  if (!hostIP) {
    const url = 'https://cinephilee.pages.dev/api/cinephile';
    console.log('[API] Standalone Mode (No Metro Host) - Using Live Backend URL:', url);
    return url;
  }

  // If we are in tunnel mode, hostIP will contain ".direct".
  // In that case, we MUST use the current local network IP.
  if (hostIP.includes('direct')) {
    // Current local network IP fallback
    hostIP = '10.54.93.249';
  }

  if (Platform.OS === 'android' && hostIP === 'localhost') {
    hostIP = '10.0.2.2';
  }
  
  const url = `http://${hostIP}:3000/api/cinephile`;
  console.log('[API] Generated Backend URL:', url);
  return url;
};

