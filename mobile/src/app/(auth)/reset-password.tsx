import React, { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { Controller, useForm } from 'react-hook-form';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { z } from 'zod';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { FormField } from '@/components/ui/FormField';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { colors, radius, spacing, typography } from '@/theme/tokens';

const schema = z
  .object({
    newPassword: z.string().min(8, 'New password must be at least 8 characters'),
    confirmPassword: z.string().min(8, 'Please confirm your new password'),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export default function ResetPasswordScreen() {
  const params = useLocalSearchParams<{ email?: string; identifier?: string; resetToken?: string }>();
  const rawEmail = typeof params.email === 'string' ? params.email : params.identifier;
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  const resetToken = typeof params.resetToken === 'string' ? params.resetToken.trim() : '';
  const hasVerifiedAuthorization = email.includes('@') && resetToken.length >= 32;

  const [error, setError] = useState<string | null>(null);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      newPassword: '',
      confirmPassword: '',
    },
  });

  const onSubmit = async (values: z.infer<typeof schema>) => {
    if (!hasVerifiedAuthorization) {
      setError('Email OTP verification is required before resetting your password.');
      return;
    }

    try {
      setError(null);
      const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          email,
          resetToken,
          newPassword: values.newPassword,
        }),
      });
      Alert.alert('Password Updated', res.message, [
        { text: 'Sign In', onPress: () => router.replace('/(auth)/login') },
      ]);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to reach server. Please check your connection and try again.');
      }
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScreenHeader title="Confirm Password Reset" showBack />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <EditorialCard>
          {!hasVerifiedAuthorization ? (
            <>
              <Text style={typography.h2}>Email OTP Verification Required</Text>
              <Text style={styles.sub}>
                Complete email OTP verification before setting a new password for your account.
              </Text>
              <Button
                title="Verify Email via OTP"
                onPress={() => router.replace('/(auth)/forgot-password')}
              />
            </>
          ) : (
            <>
              <View style={styles.verifiedBanner}>
                <Ionicons name="checkmark-circle" size={18} color={colors.primaryDark} />
                <Text style={styles.verifiedText}>
                  Email OTP verified for <Text style={styles.verifiedId}>{email}</Text>
                </Text>
              </View>

              {error ? (
                <View style={styles.errBox}>
                  <Ionicons name="alert-circle" size={16} color={colors.overdue} />
                  <Text style={styles.err}>{error}</Text>
                </View>
              ) : null}

              <Controller
                control={control}
                name="newPassword"
                render={({ field: { onChange, onBlur, value } }) => (
                  <FormField
                    label="New Password"
                    required
                    placeholder="At least 8 characters"
                    secureTextEntry={!showNewPassword}
                    autoCapitalize="none"
                    value={value}
                    onChangeText={onChange}
                    onBlur={onBlur}
                    error={errors.newPassword?.message}
                    rightSlot={
                      <Pressable
                        onPress={() => setShowNewPassword((v) => !v)}
                        hitSlop={10}
                        accessibilityRole="button"
                        accessibilityLabel={showNewPassword ? 'Hide password' : 'Show password'}
                      >
                        <Ionicons
                          name={showNewPassword ? 'eye-off-outline' : 'eye-outline'}
                          size={20}
                          color={colors.slateMuted}
                        />
                      </Pressable>
                    }
                  />
                )}
              />

              <Controller
                control={control}
                name="confirmPassword"
                render={({ field: { onChange, onBlur, value } }) => (
                  <FormField
                    label="Confirm New Password"
                    required
                    placeholder="Re-enter new password"
                    secureTextEntry={!showConfirmPassword}
                    autoCapitalize="none"
                    value={value}
                    onChangeText={onChange}
                    onBlur={onBlur}
                    error={errors.confirmPassword?.message}
                    rightSlot={
                      <Pressable
                        onPress={() => setShowConfirmPassword((v) => !v)}
                        hitSlop={10}
                        accessibilityRole="button"
                        accessibilityLabel={
                          showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                        }
                      >
                        <Ionicons
                          name={showConfirmPassword ? 'eye-off-outline' : 'eye-outline'}
                          size={20}
                          color={colors.slateMuted}
                        />
                      </Pressable>
                    }
                  />
                )}
              />

              <Button
                title="Update Password"
                onPress={handleSubmit(onSubmit)}
                loading={isSubmitting}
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
  sub: { fontSize: 13, color: colors.slateMuted, marginTop: 4, marginBottom: spacing.base, lineHeight: 19 },
  verifiedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.infoBg,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    borderRadius: radius.md,
    padding: 10,
    marginBottom: spacing.md,
  },
  verifiedText: { flex: 1, fontSize: 12.5, color: colors.ink, lineHeight: 18 },
  verifiedId: { fontWeight: '700' },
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
