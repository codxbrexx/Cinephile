import { initializeApp } from "firebase/app";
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

let app, auth, googleProvider, db;

if (firebaseConfig.apiKey && firebaseConfig.apiKey.trim() !== '') {
  try {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    googleProvider = new GoogleAuthProvider();
    db = getFirestore(app);
  } catch (error) {
    console.error("Firebase failed to initialize:", error);
  }
} else {
  console.warn("Firebase credentials missing. Authentication and Watchlist features will be disabled.");
  // Mock Firebase to prevent import crashes
  auth = {
    onAuthStateChanged: (cb) => {
      cb(null);
      return () => {};
    },
    signOut: async () => {}
  };
  googleProvider = {};
  db = {};
}

export { auth, googleProvider, db };
