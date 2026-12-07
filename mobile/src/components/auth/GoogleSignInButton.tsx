import React, { useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import * as Google from 'expo-auth-session/providers/google';
import * as WebBrowser from 'expo-web-browser';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { colors, spacing } from '@/theme/tokens';
import type { AuthUser } from '@/types/api';

WebBrowser.maybeCompleteAuthSession();

interface ConfiguredGoogleButtonProps {
  androidClientId?: string;
  iosClientId?: string;
  webClientId?: string;
  onSuccess: (token: string, user: AuthUser) => Promise<void>;
  onError: (message: string) => void;
}

function ConfiguredGoogleButton({
  androidClientId,
  iosClientId,
  webClientId,
  onSuccess,
  onError,
}: ConfiguredGoogleButtonProps) {
  const [loading, setLoading] = useState(false);
  const handledTokenRef = useRef<string | null>(null);

  const [request, response, promptAsync] = Google.useIdTokenAuthRequest({
    androidClientId,
    iosClientId,
    webClientId,
  });

  useEffect(() => {
    if (!response) return;

    if (response.type === 'dismiss' || response.type === 'cancel') {
      void Promise.resolve().then(() => setLoading(false));
      return;
    }

    if (response.type === 'error') {
      const msg = response.error?.message || 'Google Sign-In failed.';
      void Promise.resolve().then(() => {
        setLoading(false);
        onError(msg);
      });
      return;
    }

    if (response.type === 'success') {
      const idToken = response.authentication?.idToken || response.params?.id_token;
      if (!idToken || handledTokenRef.current === idToken) {
        return;
      }
      handledTokenRef.current = idToken;

      void (async () => {
        try {
          const result = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/google', {
            method: 'POST',
            skipAuth: true,
            body: JSON.stringify({
              idToken,
              deviceInfo: `${Platform.OS} mobile app`,
            }),
          });
          await onSuccess(result.token, result.user);
        } catch (err) {
          handledTokenRef.current = null;
          onError(err instanceof ApiError ? err.message : 'Google Sign-In verification failed.');
        } finally {
          setLoading(false);
        }
      })();
    }
  }, [response, onSuccess, onError]);

  const handlePress = async () => {
    onError('');
    setLoading(true);
    try {
      const res = await promptAsync();
      if (res.type === 'dismiss' || res.type === 'cancel') {
        setLoading(false);
      }
    } catch {
      setLoading(false);
      onError('Unable to launch Google Sign-In.');
    }
  };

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
        disabled={!request}
        loading={loading}
        onPress={() => void handlePress()}
        style={styles.googleButton}
        icon={<Ionicons name="logo-google" size={18} color={colors.ink} />}
      />
    </View>
  );
}

interface GoogleSignInSectionProps {
  onSuccess: (token: string, user: AuthUser) => Promise<void>;
  onError: (message: string) => void;
}

export function GoogleSignInSection({ onSuccess, onError }: GoogleSignInSectionProps) {
  const androidClientId = process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID?.trim() || undefined;
  const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() || undefined;
  const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() || undefined;

  const isConfiguredForPlatform = Platform.select({
    android: Boolean(androidClientId && webClientId),
    ios: Boolean(iosClientId && webClientId),
    default: Boolean(webClientId),
  });

  if (!isConfiguredForPlatform) {
    return null;
  }

  return (
    <ConfiguredGoogleButton
      androidClientId={androidClientId}
      iosClientId={iosClientId}
      webClientId={webClientId}
      onSuccess={onSuccess}
      onError={onError}
    />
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
