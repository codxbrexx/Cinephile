import React, { useState } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  Pressable,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { auth } from '../utils/firebase';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  sendPasswordResetEmail,
  GoogleAuthProvider,
  signInWithPopup,
} from 'firebase/auth';
import Logo from './Logo';

const FIREBASE_ERRORS: Record<string, string> = {
  'auth/invalid-email': 'That email address doesn\'t look right.',
  'auth/user-not-found': 'No account found with that email.',
  'auth/wrong-password': 'Incorrect password. Please try again.',
  'auth/invalid-credential': 'Email or password is incorrect.',
  'auth/email-already-in-use': 'An account with this email already exists.',
  'auth/weak-password': 'Password must be at least 6 characters.',
  'auth/too-many-requests': 'Too many attempts. Please try again later.',
  'auth/network-request-failed': 'Network error. Please check your connection.',
};

const getFirebaseError = (err: any) => {
  const code = err?.code || '';
  return FIREBASE_ERRORS[code] || 'Something went wrong. Please try again.';
};

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function AuthModal({ isOpen, onClose }: AuthModalProps) {
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showReset, setShowReset] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetSent, setResetSent] = useState(false);

  const handleSwitchTab = (toLogin: boolean) => {
    setIsLogin(toLogin);
    setError('');
    setShowReset(false);
    setResetSent(false);
  };

  const handleForgotPassword = async () => {
    if (!resetEmail.trim()) return;
    setLoading(true);
    setError('');
    try {
      if (!auth) throw new Error('Auth not initialized');
      await sendPasswordResetEmail(auth, resetEmail.trim());
      setResetSent(true);
    } catch (err: any) {
      setError(getFirebaseError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async () => {
    setError('');
    setLoading(true);

    try {
      if (!auth) throw new Error('Auth not initialized');
      if (isLogin) {
        // Sign in
        await signInWithEmailAndPassword(auth, email.trim(), password);
      } else {
        // Sign up
        const userCredential = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await updateProfile(userCredential.user, { displayName: name });
      }
      onClose();
    } catch (err: any) {
      setError(getFirebaseError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setLoading(true);
    try {
      if (!auth) throw new Error('Auth not initialized');
      const googleProvider = new GoogleAuthProvider();
      if (Platform.OS === 'web') {
        await signInWithPopup(auth, googleProvider);
        onClose();
      } else {
        const { GoogleSignin } = require('@react-native-google-signin/google-signin');
        const { signInWithCredential } = require('firebase/auth');
        
        // Configure using the Web Client ID from your Firebase Console.
        // Go to Firebase -> Authentication -> Sign-in Method -> Google -> Web SDK configuration.
        GoogleSignin.configure({
          webClientId: '169294085571-4sndrg23gm0fbdgeohrpr4jo6h1o7n6a.apps.googleusercontent.com',
        });

        await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
        const response = await GoogleSignin.signIn();
        
        if (response.type === 'success') {
          const idToken = response.data.idToken;
          if (!idToken) {
            throw new Error('Google Sign-In succeeded but no ID token was returned.');
          }
          const credential = GoogleAuthProvider.credential(idToken);
          await signInWithCredential(auth, credential);
          onClose();
        } else {
          // Sign in was cancelled by the user
          setLoading(false);
        }
      }
    } catch (err: any) {
      console.warn('Google Sign-In Error:', err);
      if (err.message?.includes('DEVELOPER_ERROR') || String(err).includes('10')) {
        setError('Google Sign-In configuration mismatch (EAS SHA-1 fingerprint not registered in Firebase or incorrect Web Client ID).');
      } else {
        setError(err.message || 'Google sign-in failed');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      visible={isOpen}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.modalContainer}>
          {/* Header */}
          <View style={styles.header}>
            <Logo width={120} height={31} />
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color="#9ca3af" />
            </TouchableOpacity>
          </View>

          {/* Switch Tabs */}
          {!showReset && (
            <View style={styles.tabs}>
              <TouchableOpacity
                onPress={() => handleSwitchTab(true)}
                style={[styles.tab, isLogin && styles.tabActive]}
              >
                <Text style={[styles.tabText, isLogin && styles.tabTextActive]}>Log In</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => handleSwitchTab(false)}
                style={[styles.tab, !isLogin && styles.tabActive]}
              >
                <Text style={[styles.tabText, !isLogin && styles.tabTextActive]}>Sign Up</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Sub-text / Hints */}
          {error ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={16} color="#ef4444" style={{ marginRight: 6 }} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : (
            <Text style={styles.hintText}>
              {showReset
                ? 'Send a password reset link to your email.'
                : isLogin
                ? 'Welcome back! Sign in to sync your progress.'
                : 'Create an account to save watchlist.'}
            </Text>
          )}

          {/* Form */}
          {showReset ? (
            <View style={styles.form}>
              {resetSent ? (
                <View style={styles.successBox}>
                  <Ionicons name="checkmark-circle" size={32} color="#10b981" />
                  <Text style={styles.successTitle}>Reset link sent!</Text>
                  <Text style={styles.successSub}>Check your email inbox.</Text>
                  <TouchableOpacity
                    onPress={() => { setShowReset(false); setResetSent(false); setError(''); }}
                    style={styles.backBtn}
                  >
                    <Text style={styles.backBtnText}>Back to Log In</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  <View style={styles.inputWrap}>
                    <Ionicons name="mail" size={16} color="#6b7280" style={{ marginRight: 8 }} />
                    <TextInput
                      style={styles.input}
                      placeholder="Email Address"
                      placeholderTextColor="#4b5563"
                      value={resetEmail}
                      onChangeText={setResetEmail}
                      autoCapitalize="none"
                      keyboardType="email-address"
                    />
                  </View>
                  <TouchableOpacity
                    style={styles.submitBtn}
                    onPress={handleForgotPassword}
                    disabled={loading}
                  >
                    {loading ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <Text style={styles.submitBtnText}>Send Reset Link</Text>
                    )}
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => { setShowReset(false); setError(''); }}
                    style={{ alignSelf: 'center', marginTop: 12 }}
                  >
                    <Text style={styles.forgotBtnText}>Back to Log In</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          ) : (
            <View style={styles.form}>
              {!isLogin && (
                <View style={styles.inputWrap}>
                  <Ionicons name="person" size={16} color="#6b7280" style={{ marginRight: 8 }} />
                  <TextInput
                    style={styles.input}
                    placeholder="Full Name"
                    placeholderTextColor="#4b5563"
                    value={name}
                    onChangeText={setName}
                  />
                </View>
              )}

              <View style={styles.inputWrap}>
                <Ionicons name="mail" size={16} color="#6b7280" style={{ marginRight: 8 }} />
                <TextInput
                  style={styles.input}
                  placeholder="Email Address"
                  placeholderTextColor="#4b5563"
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                />
              </View>

              <View style={styles.inputWrap}>
                <Ionicons name="lock-closed" size={16} color="#6b7280" style={{ marginRight: 8 }} />
                <TextInput
                  style={styles.input}
                  placeholder="Password"
                  placeholderTextColor="#4b5563"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  autoCapitalize="none"
                />
              </View>

              {isLogin && (
                <TouchableOpacity
                  onPress={() => { setShowReset(true); setResetEmail(email); setError(''); }}
                  style={{ alignSelf: 'flex-end', marginVertical: 4 }}
                >
                  <Text style={styles.forgotBtnText}>Forgot password?</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={styles.submitBtn}
                onPress={handleSubmit}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={styles.submitBtnText}>
                    {isLogin ? 'Continue' : 'Create Account'}
                  </Text>
                )}
              </TouchableOpacity>

              <View style={styles.divider}>
                <View style={styles.dividerLine} />
                <Text style={styles.dividerText}>Or</Text>
                <View style={styles.dividerLine} />
              </View>

              <TouchableOpacity
                style={styles.googleBtn}
                onPress={handleGoogleSignIn}
                disabled={loading}
              >
                <Ionicons name="logo-google" size={16} color="#e50914" style={{ marginRight: 8 }} />
                <Text style={styles.googleBtnText}>Continue with Google</Text>
              </TouchableOpacity>
            </View>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContainer: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: '#0c101c',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#1f2937',
    padding: 20,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  logo: {
    fontSize: 20,
    fontWeight: '900',
    color: '#e50914',
    letterSpacing: -0.5,
    fontFamily: Platform.OS === 'android' ? 'sans-serif-condensed' : (Platform.OS === 'ios' ? 'HelveticaNeue-CondensedBold' : 'Impact, Arial Black, sans-serif'),
  },
  closeBtn: {
    padding: 4,
  },
  tabs: {
    flexDirection: 'row',
    backgroundColor: '#151926',
    borderRadius: 8,
    padding: 3,
    marginBottom: 16,
  },
  tab: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 6,
  },
  tabActive: {
    backgroundColor: '#e50914',
  },
  tabText: {
    color: '#9ca3af',
    fontSize: 12,
    fontWeight: 'bold',
  },
  tabTextActive: {
    color: '#fff',
  },
  hintText: {
    color: '#9ca3af',
    fontSize: 12,
    textAlign: 'center',
    marginBottom: 16,
  },
  errorBox: {
    flexDirection: 'row',
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.25)',
    borderRadius: 8,
    padding: 10,
    alignItems: 'center',
    marginBottom: 16,
  },
  errorText: {
    color: '#fca5a5',
    fontSize: 11,
    flex: 1,
  },
  form: {
    gap: 12,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#151926',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#1f2937',
    paddingHorizontal: 12,
    height: 44,
  },
  input: {
    flex: 1,
    color: '#fff',
    fontSize: 13,
    height: '100%',
    padding: 0,
  },
  forgotBtnText: {
    color: '#9ca3af',
    fontSize: 11,
    textDecorationLine: 'underline',
  },
  submitBtn: {
    backgroundColor: '#e50914',
    borderRadius: 8,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 8,
  },
  submitBtnText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: 'bold',
  },
  successBox: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  successTitle: {
    color: '#10b981',
    fontSize: 15,
    fontWeight: 'bold',
    marginTop: 10,
  },
  successSub: {
    color: '#9ca3af',
    fontSize: 12,
    marginTop: 4,
    marginBottom: 16,
  },
  backBtn: {
    width: '100%',
    height: 40,
    backgroundColor: '#1f2937',
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  backBtnText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: 'bold',
  },
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 12,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#1f2937',
  },
  dividerText: {
    color: '#4b5563',
    fontSize: 10,
    fontWeight: 'bold',
    textTransform: 'uppercase',
    marginHorizontal: 10,
  },
  googleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#151926',
    borderWidth: 1,
    borderColor: '#1f2937',
    borderRadius: 8,
    height: 44,
  },
  googleBtnText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: 'bold',
  },
});
