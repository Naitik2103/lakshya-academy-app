
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { Platform, StyleSheet, Text, TurboModuleRegistry, View } from 'react-native';

import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { colors, spacing } from '@/theme/tokens';
import type { AuthUser } from '@/types/api';

type GoogleSigninModule = typeof import('@react-native-google-signin/google-signin');

function loadGoogleSigninModule(): GoogleSigninModule | null {
  if (Platform.OS === 'web') {
    return null;
  }

  // Standard Expo Go binaries do not compile the native RNGoogleSignin module.
  if (Constants.appOwnership === 'expo') {
    return null;
  }

  if (!TurboModuleRegistry.get('RNGoogleSignin')) {
    return null;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('@react-native-google-signin/google-signin') as GoogleSigninModule;
  } catch {
    return null;
  }
}

interface GoogleSignInSectionProps {
  onSuccess: (token: string, user: AuthUser) => Promise<void>;
  onError: (message: string) => void;
}

export function GoogleSignInSection({
  onSuccess,
  onError,
}: GoogleSignInSectionProps) {
  const [loading, setLoading] = useState(false);
  const handledTokenRef = useRef<string | null>(null);
  const googleModule = useMemo(() => loadGoogleSigninModule(), []);

  const webClientId =
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim();

  useEffect(() => {
    if (!googleModule || !webClientId) {
      return;
    }

    googleModule.GoogleSignin.configure({
      webClientId,
      offlineAccess: false,
    });
  }, [googleModule, webClientId]);

  const handlePress = async () => {
    if (!googleModule || !webClientId) {
      onError('Google Sign-In is unavailable in this build.');
      return;
    }

    const { GoogleSignin, isErrorWithCode, statusCodes } = googleModule;

    setLoading(true);
    onError('');

    try {
      await GoogleSignin.hasPlayServices({
        showPlayServicesUpdateDialog: true,
      });

      const result = await GoogleSignin.signIn();

      if (result.type !== 'success') {
        return;
      }

      const tokens = await GoogleSignin.getTokens();
      const idToken = tokens.idToken;

      if (!idToken || handledTokenRef.current === idToken) {
        if (!idToken) {
          onError('Google did not return an ID token. Please try again.');
        }
        return;
      }

      handledTokenRef.current = idToken;

      const response = await apiRequest<{
        token: string;
        user: AuthUser;
      }>('/api/auth/google', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          idToken,
          deviceInfo: `${Platform.OS} mobile app`,
        }),
      });

      await onSuccess(response.token, response.user);
    } catch (error) {
      handledTokenRef.current = null;

      if (isErrorWithCode(error)) {
        if (error.code === statusCodes.SIGN_IN_CANCELLED) {
          return;
        }

        if (error.code === statusCodes.IN_PROGRESS) {
          onError('Google Sign-In is already in progress.');
          return;
        }

        if (error.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
          onError('Google Play Services is unavailable or needs an update.');
          return;
        }
      }

      onError(
        error instanceof ApiError
          ? error.message
          : error instanceof Error
            ? error.message
            : 'Google Sign-In failed. Please try again.',
      );
    } finally {
      setLoading(false);
    }
  };

  if (!googleModule || !webClientId) {
    return null;
  }

  return (
    <View>
      <View style={styles.divider}>
        <View style={styles.line} />
        <Text style={styles.orText}>OR</Text>
        <View style={styles.line} />
      </View>

      <Button
        title="Continue with Google"
        variant="secondary"
        loading={loading}
        disabled={loading}
        onPress={() => void handlePress()}
        style={styles.googleButton}
        icon={
          <Ionicons
            name="logo-google"
            size={18}
            color={colors.ink}
          />
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: spacing.md,
  },
  line: {
    flex: 1,
    height: 1,
    backgroundColor: colors.border,
  },
  orText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: colors.slateLight,
  },
  googleButton: {
    minHeight: 50,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
  },
});
