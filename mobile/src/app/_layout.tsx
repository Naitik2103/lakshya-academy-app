import React, { useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type Href, Slot, router, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { apiRequest } from '@/api/client';
import { BatchUndoSnackbar } from '@/components/ui/BatchUndoSnackbar';
import { LoadingState } from '@/components/ui/StateViews';
import { useAuthStore } from '@/store/authStore';
import { colors } from '@/theme/tokens';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30 * 1000,
    },
  },
});

async function registerDevicePushTokenIfSupported() {
  if (Platform.OS === 'web') return;
  try {
    const Notifications = await import('expo-notifications');
    const perms = await Notifications.getPermissionsAsync();
    let finalStatus = perms.status;
    if (finalStatus !== 'granted') {
      const req = await Notifications.requestPermissionsAsync();
      finalStatus = req.status;
    }
    if (finalStatus !== 'granted') return;

    const tokenData = await Notifications.getExpoPushTokenAsync();
    if (tokenData?.data) {
      await apiRequest('/api/notifications/push-token', {
        method: 'POST',
        body: JSON.stringify({
          expoPushToken: tokenData.data,
          platform: Platform.OS === 'ios' ? 'ios' : 'android',
        }),
      });
    }
  } catch {
    // Gracefully skip push token registration if running in emulator/Expo Go without FCM
  }
}

function AuthGate() {
  const segments = useSegments();
  const { isHydrated, token, user, hydrate } = useAuthStore();

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!isHydrated) return;
    const inAuthGroup = segments[0] === '(auth)';
    const authSegment = segments[1] as string | undefined;
    const isWelcomeScreen = inAuthGroup && authSegment === 'change-temporary-password';

    if (!token || !user) {
      if (!inAuthGroup || isWelcomeScreen) {
        router.replace('/(auth)/login');
      }
      return;
    }

    if (user.showOnboardingWelcome) {
      if (!isWelcomeScreen) {
        router.replace('/(auth)/change-temporary-password' as Href);
      }
      return;
    }

    if (inAuthGroup) {
      router.replace('/(tabs)');
    }
    void registerDevicePushTokenIfSupported();
  }, [isHydrated, token, user, segments]);

  if (!isHydrated) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <LoadingState message="Restoring Lakshya Academy session…" />
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <Slot />
      <BatchUndoSnackbar />
    </View>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <StatusBar style="dark" />
        <AuthGate />
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
