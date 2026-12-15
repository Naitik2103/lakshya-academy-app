import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { apiRequest, registerApiAuthHooks } from '@/api/client';
import { useBatchUndoStore } from '@/store/batchUndoStore';
import type { AuthUser, StaffPermissions } from '@/types/api';

const TOKEN_STORAGE_KEY = 'lakshya_academy_jwt';

async function getStoredToken(): Promise<string | null> {
  if (Platform.OS === 'web') {
    return typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(TOKEN_STORAGE_KEY) : null;
  }
  return SecureStore.getItemAsync(TOKEN_STORAGE_KEY);
}

async function saveStoredToken(token: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    return;
  }
  await SecureStore.setItemAsync(TOKEN_STORAGE_KEY, token);
}

async function deleteStoredToken(): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    return;
  }
  await SecureStore.deleteItemAsync(TOKEN_STORAGE_KEY);
}

interface AuthState {
  token: string | null;
  user: AuthUser | null;
  isHydrated: boolean;
  isAuthenticating: boolean;
  hydrate: () => Promise<void>;
  setSession: (token: string, user: AuthUser) => Promise<void>;
  updateUser: (user: AuthUser) => void;
  refreshUser: () => Promise<void>;
  signOut: () => Promise<void>;
  hasPermission: (key: keyof StaffPermissions) => boolean;
  isAdmin: () => boolean;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  token: null,
  user: null,
  isHydrated: false,
  isAuthenticating: false,

  hydrate: async () => {
    try {
      const savedToken = await getStoredToken();
      if (!savedToken) {
        set({ token: null, user: null, isHydrated: true });
        return;
      }
      set({ token: savedToken });
      const me = await apiRequest<AuthUser>('/api/auth/me');
      set({ user: me, isHydrated: true });
    } catch {
      await deleteStoredToken().catch(() => undefined);
      set({ token: null, user: null, isHydrated: true });
    }
  },

  setSession: async (token, user) => {
    await saveStoredToken(token);
    set({ token, user, isHydrated: true });
  },

  updateUser: (user) => {
    set({ user });
  },

  refreshUser: async () => {
    if (!get().token) return;
    const me = await apiRequest<AuthUser>('/api/auth/me');
    set({ user: me });
  },

  signOut: async () => {
    const currentToken = get().token;
    if (currentToken) {
      await apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    }
    useBatchUndoStore.getState().clearToast();
    await deleteStoredToken().catch(() => undefined);
    set({ token: null, user: null, isHydrated: true });
  },

  hasPermission: (key) => {
    const user = get().user;
    if (!user) return false;
    if (user.roleType === 'SUPER_ADMIN' || user.roleType === 'BRANCH_ADMIN') return true;
    return Boolean(user.permissions?.[key]);
  },

  isAdmin: () => {
    const role = get().user?.roleType;
    return role === 'SUPER_ADMIN' || role === 'BRANCH_ADMIN';
  },
}));

registerApiAuthHooks(
  () => useAuthStore.getState().token,
  () => {
    void deleteStoredToken().catch(() => undefined);
    useAuthStore.setState({ token: null, user: null });
  }
);
