import React, { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Ionicons } from '@expo/vector-icons';
import { Controller, useForm } from 'react-hook-form';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { z } from 'zod';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { colors, radius, spacing } from '@/theme/tokens';

const schema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters'),
    confirmPassword: z.string().min(8, 'Please confirm your new password'),
  })
  .refine((d) => d.newPassword !== d.currentPassword, {
    message: 'New password must be different from your current password',
    path: ['newPassword'],
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

type FormValues = z.infer<typeof schema>;

export function ChangePasswordForm({
  currentPasswordLabel = 'Current Password',
  currentPasswordPlaceholder = 'Enter current password',
  submitLabel = 'Update Password',
  onSuccess,
  extraFooter,
}: {
  currentPasswordLabel?: string;
  currentPasswordPlaceholder?: string;
  submitLabel?: string;
  onSuccess: () => Promise<void> | void;
  extraFooter?: React.ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const {
    control,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    },
  });

  const onSubmit = async (values: FormValues) => {
    try {
      setError(null);
      await apiRequest<{ message: string; showOnboardingWelcome?: boolean }>(
        '/api/auth/change-password',
        {
          method: 'POST',
          body: JSON.stringify({
            currentPassword: values.currentPassword,
            newPassword: values.newPassword,
          }),
        }
      );
      reset({ currentPassword: '', newPassword: '', confirmPassword: '' });
      await onSuccess();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to reach server. Please check your connection and try again.');
      }
    }
  };

  return (
    <>
      {error ? (
        <View style={styles.errBox}>
          <Ionicons name="alert-circle" size={16} color={colors.overdue} />
          <Text style={styles.err}>{error}</Text>
        </View>
      ) : null}

      <Controller
        control={control}
        name="currentPassword"
        render={({ field: { onChange, onBlur, value } }) => (
          <FormField
            label={currentPasswordLabel}
            required
            placeholder={currentPasswordPlaceholder}
            secureTextEntry={!showCurrent}
            autoCapitalize="none"
            value={value}
            onChangeText={onChange}
            onBlur={onBlur}
            error={errors.currentPassword?.message}
            rightSlot={
              <Pressable
                onPress={() => setShowCurrent((v) => !v)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={showCurrent ? 'Hide current password' : 'Show current password'}
              >
                <Ionicons
                  name={showCurrent ? 'eye-off-outline' : 'eye-outline'}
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
        name="newPassword"
        render={({ field: { onChange, onBlur, value } }) => (
          <FormField
            label="New Personal Password"
            required
            placeholder="At least 8 characters"
            secureTextEntry={!showNew}
            autoCapitalize="none"
            value={value}
            onChangeText={onChange}
            onBlur={onBlur}
            error={errors.newPassword?.message}
            rightSlot={
              <Pressable
                onPress={() => setShowNew((v) => !v)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={showNew ? 'Hide new password' : 'Show new password'}
              >
                <Ionicons
                  name={showNew ? 'eye-off-outline' : 'eye-outline'}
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
            secureTextEntry={!showConfirm}
            autoCapitalize="none"
            value={value}
            onChangeText={onChange}
            onBlur={onBlur}
            error={errors.confirmPassword?.message}
            rightSlot={
              <Pressable
                onPress={() => setShowConfirm((v) => !v)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={
                  showConfirm ? 'Hide confirm password' : 'Show confirm password'
                }
              >
                <Ionicons
                  name={showConfirm ? 'eye-off-outline' : 'eye-outline'}
                  size={20}
                  color={colors.slateMuted}
                />
              </Pressable>
            }
          />
        )}
      />

      <Button
        title={submitLabel}
        onPress={handleSubmit(onSubmit)}
        loading={isSubmitting}
      />

      {extraFooter}
    </>
  );
}

const styles = StyleSheet.create({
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
