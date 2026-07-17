/* global __DEV__, process */
import Constants from 'expo-constants';
import { Platform } from 'react-native';

export const getApiBase = () => {
  // 1. Check for explicit environment variable if provided
  if (process.env.EXPO_PUBLIC_API_URL) {
    console.log('[API] Using EXPO_PUBLIC_API_URL:', process.env.EXPO_PUBLIC_API_URL);
    return process.env.EXPO_PUBLIC_API_URL;
  }

  // 2. If it's a production release build, always use the live online API
  if (!__DEV__) {
    const url = 'https://api.cinephile.live/api/cinephile';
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
  // hostUri typically looks like "192.168.1.5:8081" (Local)
  // or "mxoiwbu-muntazirali-8081.exp.direct" (Tunnel)
  const hostUri = Constants.expoConfig?.hostUri || '';
  let hostIP = hostUri.split(':')[0];

  if (!hostIP) {
    const url = 'https://api.cinephile.live/api/cinephile';
    console.log('[API] Standalone Mode (No Metro Host) - Using Live Backend URL:', url);
    return url;
  }

  // If we are in tunnel mode, hostIP will contain ".direct".
  // In that case, we can't use port 3000 on that same hostname.
  // We MUST use the local network IP.
  if (hostIP.includes('direct')) {
    // Hardcoded local IP as fallback (from your system check)
    // Bhai, agar ye IP change ho jaye to yahan update karna padega.
    hostIP = '192.168.29.67';
  }

  if (Platform.OS === 'android' && hostIP === 'localhost') {
    hostIP = '10.0.2.2';
  }
  
  const url = `http://${hostIP}:3000/api/cinephile`;
  console.log('[API] Generated Backend URL:', url);
  return url;
};

