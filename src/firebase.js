import { initializeApp, getApps, getApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID
};

let app = null;
let auth = null;
let googleProvider = null;
let db = null;

if (firebaseConfig.apiKey && firebaseConfig.apiKey.trim() !== '') {
  try {
    app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    auth = getAuth(app);
    googleProvider = new GoogleAuthProvider();
    db = getFirestore(app);
  } catch (error) {
    console.error("Firebase failed to initialize:", error);
  }
}

// Fallback auth object to prevent component crashes when auth is missing or uninitialized
const fallbackAuth = {
  onAuthStateChanged: (cb) => {
    try { cb(null); } catch (_) {}
    return () => {};
  },
  signOut: async () => {},
  currentUser: null,
};

const activeAuth = auth || fallbackAuth;
const activeDb = db || {};
const activeGoogleProvider = googleProvider || {};

export { app, activeAuth as auth, activeGoogleProvider as googleProvider, activeDb as db };
