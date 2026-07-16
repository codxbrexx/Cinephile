import React from 'react';
import {
  StyleSheet, View, Text, TouchableOpacity, Modal, Pressable, Platform
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { signOut, User } from 'firebase/auth';
import { auth } from '../utils/firebase';

interface ProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
}

export default function ProfileModal({ isOpen, onClose, user }: ProfileModalProps) {
  const router = useRouter();

  if (!user) return null;

  const handleLogout = async () => {
    try {
      if (auth) await signOut(auth);
      onClose();
    } catch (err) {
      console.warn('Logout failed:', err);
    }
  };

  const handleGoToHistory = () => {
    onClose();
    router.push('/history');
  };

  return (
    <Modal
      visible={isOpen}
      transparent={true}
      animationType="fade"
      onRequestClose={onClose}
    >
      <Pressable style={styles.backdrop} onPress={onClose}>
        <View style={styles.menuContainer}>
          {/* LOGGED IN AS Header */}
          <View style={styles.header}>
            <Text style={styles.headerTitle}>LOGGED IN AS</Text>
            <Text style={styles.username} numberOfLines={1}>
              {user.displayName || user.email?.split('@')[0]}
            </Text>
          </View>

          {/* History Row */}
          <TouchableOpacity style={styles.menuItem} onPress={handleGoToHistory}>
            <Ionicons name="time-outline" size={18} color="#fff" style={styles.menuIcon} />
            <Text style={styles.menuItemText}>History</Text>
          </TouchableOpacity>

          <View style={styles.divider} />

          {/* Log Out Row */}
          <TouchableOpacity style={styles.logoutItem} onPress={handleLogout}>
            <Ionicons name="log-out-outline" size={18} color="#f87171" style={styles.menuIcon} />
            <Text style={styles.logoutText}>Log Out</Text>
          </TouchableOpacity>
        </View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    justifyContent: 'flex-start',
    alignItems: 'flex-end',
    paddingTop: Platform.OS === 'ios' ? 100 : 80,
    paddingRight: 16,
  },
  menuContainer: {
    width: 200,
    backgroundColor: '#0a0c12',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    paddingVertical: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
  },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.05)',
    marginBottom: 4,
  },
  headerTitle: {
    color: '#6b7280',
    fontSize: 9,
    fontWeight: 'bold',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  username: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
    marginTop: 2,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  menuIcon: {
    marginRight: 10,
  },
  menuItemText: {
    color: '#d1d5db',
    fontSize: 12,
    fontWeight: '500',
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    marginVertical: 4,
  },
  logoutItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  logoutText: {
    color: '#f87171',
    fontSize: 12,
    fontWeight: '600',
  },
});
