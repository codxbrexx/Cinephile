import { initializeApp, getApps, getApp } from "firebase/app";
import { getAuth } from "firebase/auth";

const firebaseConfig = {
  apiKey: "AIzaSyDZp3Y3yO56zXqJ3VLqHNgPpYwVosVMLiw",
  authDomain: "cinephile-1.firebaseapp.com",
  projectId: "cinephile-1",
  storageBucket: "cinephile-1.firebasestorage.app",
  messagingSenderId: "169294085571",
  appId: "1:169294085571:web:0b0f247c1871a7d2479176",
  measurementId: "G-RPHQSSZLDJ"
};

let app;
let auth: any;

try {
  app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
  auth = getAuth(app);
} catch (error) {
  console.error("Firebase failed to initialize:", error);
  auth = null;
}

export { auth };
