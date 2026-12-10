import React from 'react';
import { router } from 'expo-router';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text } from 'react-native';
import { ChangePasswordForm } from '@/components/auth/ChangePasswordForm';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme/tokens';

export default function AccountChangePasswordScreen() {
  const { user, refreshUser } = useAuthStore();

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScreenHeader title="Change Password" subtitle="Update your account password" showBack />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <EditorialCard>
          <Text style={typography.h2}>Account Security</Text>
          <Text style={styles.sub}>
            Update the password for {user?.email || 'your account'}. Once saved, your previous
            password stops working and other sessions are signed out.
          </Text>

          <ChangePasswordForm
            onSuccess={async () => {
              await refreshUser();
              Alert.alert('Password Updated', 'Your new password is now active.', [
                { text: 'OK', onPress: () => router.back() },
              ]);
            }}
          />
        </EditorialCard>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base },
  sub: { fontSize: 13, color: colors.slateMuted, marginTop: 4, marginBottom: spacing.base, lineHeight: 19 },
});
