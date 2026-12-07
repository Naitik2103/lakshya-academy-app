import React, { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { router } from 'expo-router';
import { Controller, useForm } from 'react-hook-form';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { z } from 'zod';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { FormField } from '@/components/ui/FormField';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { colors, radius, spacing, typography } from '@/theme/tokens';

const schema = z.object({
  identifier: z.string().min(3, 'Enter your registered email or mobile number'),
});

export default function ForgotPasswordScreen() {
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);

  const {
    control,
    handleSubmit,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { identifier: '' },
  });

  const onSubmit = async (values: z.infer<typeof schema>) => {
    try {
      setError(null);
      const res = await apiRequest<{ message: string; previewResetCode?: string }>(
        '/api/auth/forgot-password',
        {
          method: 'POST',
          skipAuth: true,
          body: JSON.stringify({ identifier: values.identifier.trim() }),
        }
      );
      setInfo(res.message);
      setDevCode(res.previewResetCode ?? null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to process request');
    }
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader title="Reset Password" subtitle="Request a 6-digit verification code" showBack />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <EditorialCard>
          <Text style={typography.h2}>Account Recovery</Text>
          <Text style={styles.sub}>
            Enter the email or mobile number linked to your Lakshya Academy account.
          </Text>

          {error ? <Text style={styles.err}>{error}</Text> : null}
          {info ? (
            <View style={styles.infoBox}>
              <Text style={styles.infoText}>{info}</Text>
              {devCode ? (
                <Text style={styles.devHint}>Development Reset Code: {devCode}</Text>
              ) : null}
            </View>
          ) : null}

          <Controller
            control={control}
            name="identifier"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormField
                label="Email or Mobile"
                required
                placeholder="staff@lakshyaacademy.edu.in"
                autoCapitalize="none"
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
                error={errors.identifier?.message}
              />
            )}
          />

          <Button title="Send Reset Code" onPress={handleSubmit(onSubmit)} loading={isSubmitting} />

          <Button
            title="Already have a code? Enter Reset Code"
            variant="secondary"
            onPress={() =>
              router.push({
                pathname: '/(auth)/reset-password',
                params: { identifier: getValues('identifier').trim(), code: devCode ?? '' },
              })
            }
            style={{ marginTop: 10 }}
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
  err: { color: colors.overdue, fontSize: 13, marginBottom: 10, fontWeight: '500' },
  infoBox: {
    backgroundColor: colors.infoBg,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: spacing.md,
  },
  infoText: { fontSize: 12.5, color: colors.ink, lineHeight: 18 },
  devHint: { fontSize: 13, fontWeight: '700', color: colors.primaryDark, marginTop: 6 },
});
