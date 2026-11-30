import { initializeApp, getApps, getApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyDZp3Y3yO56zXqJ3VLqHNgPpYwVosVMLiw",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "cinephile-1.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "cinephile-1",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "cinephile-1.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "169294085571",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:169294085571:web:0b0f247c1871a7d2479176",
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || "G-RPHQSSZLDJ"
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
    googleProvider.setCustomParameters({ prompt: 'select_account' });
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
