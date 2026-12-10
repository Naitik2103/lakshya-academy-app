import React, { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ApiError, apiRequest } from '@/api/client';
import { ChangePasswordForm } from '@/components/auth/ChangePasswordForm';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { LakshyaLogo } from '@/components/ui/LakshyaLogo';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';

export default function FirstLoginWelcomeScreen() {
  const { user, refreshUser, signOut } = useAuthStore();
  const [mode, setMode] = useState<'choice' | 'change'>('choice');
  const [continuing, setContinuing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleContinueToDashboard = async () => {
    if (continuing) return;
    try {
      setError(null);
      setContinuing(true);
      await apiRequest<{ showOnboardingWelcome: boolean }>('/api/auth/onboarding/continue', {
        method: 'POST',
      });
      await refreshUser();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to reach server. Please check your connection and try again.'
      );
    } finally {
      setContinuing(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScreenHeader
        title={mode === 'choice' ? 'Welcome to Lakshya Academy' : 'Change Password'}
        subtitle={
          mode === 'choice'
            ? 'Your student portal account is ready'
            : 'Set your personal portal password'
        }
      />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <EditorialCard>
          {mode === 'choice' ? (
            <>
              <View style={styles.logoWrap}>
                <LakshyaLogo size={88} borderRadius={12} padding={4} />
              </View>

              <Text style={[typography.h1, styles.centeredTitle]}>
                Welcome, {user?.fullName || 'Student'}
              </Text>
              <Text style={styles.centeredSub}>
                Signed in as <Text style={styles.noticeBold}>{user?.email}</Text>
              </Text>

              <View style={styles.noticeBanner}>
                <Ionicons name="shield-checkmark-outline" size={18} color={colors.primaryDark} />
                <Text style={styles.noticeText}>
                  You signed in with your onboarding password. You can set a personal password now
                  or continue straight to your dashboard and update it anytime later under{' '}
                  <Text style={styles.noticeBold}>More → Change Password</Text>.
                </Text>
              </View>

              {error ? (
                <View style={styles.errBox}>
                  <Ionicons name="alert-circle" size={16} color={colors.overdue} />
                  <Text style={styles.err}>{error}</Text>
                </View>
              ) : null}

              <Button
                title="Change Password"
                onPress={() => {
                  setError(null);
                  setMode('change');
                }}
                disabled={continuing}
              />

              <Button
                title="Continue to Dashboard"
                variant="secondary"
                onPress={() => void handleContinueToDashboard()}
                loading={continuing}
                style={{ marginTop: 10 }}
              />

              <Button
                title="Sign Out"
                variant="ghost"
                onPress={() => void signOut().then(() => router.replace('/(auth)/login'))}
                disabled={continuing}
                style={{ marginTop: 6 }}
              />
            </>
          ) : (
            <>
              <Text style={typography.h2}>Create Personal Password</Text>
              <Text style={styles.sub}>
                Choose a strong password of at least 8 characters. Once updated, your previous
                temporary password will no longer work.
              </Text>

              <ChangePasswordForm
                currentPasswordLabel="Current Temporary Password"
                currentPasswordPlaceholder="Enter emailed temporary password"
                submitLabel="Update Password & Continue"
                onSuccess={async () => {
                  await refreshUser();
                  Alert.alert('Password Updated', 'Your personal password is now active.');
                }}
                extraFooter={
                  <Button
                    title="Back"
                    variant="ghost"
                    onPress={() => setMode('choice')}
                    style={{ marginTop: 8 }}
                  />
                }
              />
            </>
          )}
        </EditorialCard>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base },
  logoWrap: { alignItems: 'center', marginBottom: spacing.sm },
  centeredTitle: { textAlign: 'center', marginTop: 4 },
  centeredSub: {
    fontSize: 13,
    color: colors.slateMuted,
    textAlign: 'center',
    marginTop: 4,
    marginBottom: spacing.base,
  },
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: spacing.base,
  },
  noticeText: { flex: 1, fontSize: 13, color: colors.ink, lineHeight: 19 },
  noticeBold: { fontWeight: '700', color: colors.primaryDark },
  sub: { fontSize: 13, color: colors.slateMuted, marginTop: 4, marginBottom: spacing.base, lineHeight: 19 },
  errBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.overdueBg,
    borderWidth: 1,
    borderColor: colors.overdueBorder,
    borderRadius: radius.md,
    padding: 10,
    marginBottom: spacing.md,
  },
  err: { flex: 1, color: colors.overdue, fontSize: 13, fontWeight: '500', lineHeight: 18 },
});
