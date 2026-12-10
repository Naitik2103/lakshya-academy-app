import React, { useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Ionicons } from '@expo/vector-icons';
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

const emailSchema = z.object({
  email: z.string().trim().email('Enter a valid registered email address'),
});

const otpSchema = z.object({
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit email verification code'),
});

interface InitiateResponse {
  message: string;
  cooldownSeconds?: number;
  expiryMinutes?: number;
}

interface VerifyOtpBackendResponse {
  resetToken: string;
  expiresAt: string;
  message: string;
}

export default function ForgotPasswordScreen() {
  const [step, setStep] = useState<'email' | 'otp'>('email');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [activeEmail, setActiveEmail] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [resending, setResending] = useState(false);

  const emailForm = useForm<z.infer<typeof emailSchema>>({
    resolver: zodResolver(emailSchema),
    defaultValues: { email: '' },
  });

  const otpForm = useForm<z.infer<typeof otpSchema>>({
    resolver: zodResolver(otpSchema),
    defaultValues: { otp: '' },
  });

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleSendOtp = async (values: z.infer<typeof emailSchema>) => {
    const normalizedEmail = values.email.trim().toLowerCase();
    try {
      setError(null);
      setInfo(null);

      const initiateRes = await apiRequest<InitiateResponse>('/api/auth/forgot-password', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({ email: normalizedEmail }),
      });

      setActiveEmail(normalizedEmail);
      setCooldown(initiateRes.cooldownSeconds ?? 60);
      setInfo(initiateRes.message);
      otpForm.reset({ otp: '' });
      setStep('otp');
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to reach server. Check your connection and try again.');
      }
    }
  };

  const handleVerifyOtp = async (values: z.infer<typeof otpSchema>) => {
    if (!activeEmail) return;
    try {
      setError(null);
      const verified = await apiRequest<VerifyOtpBackendResponse>(
        '/api/auth/forgot-password/verify-otp',
        {
          method: 'POST',
          skipAuth: true,
          body: JSON.stringify({
            email: activeEmail,
            otp: values.otp.trim(),
          }),
        }
      );

      router.push({
        pathname: '/(auth)/reset-password',
        params: {
          email: activeEmail,
          resetToken: verified.resetToken,
        },
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to verify OTP right now. Check your network and try again.');
      }
    }
  };

  const handleResendOtp = async () => {
    if (cooldown > 0 || resending || !activeEmail) return;

    try {
      setError(null);
      setResending(true);

      const resendRes = await apiRequest<InitiateResponse>('/api/auth/forgot-password/resend', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({ email: activeEmail }),
      });

      setCooldown(resendRes.cooldownSeconds ?? 60);
      setInfo(resendRes.message);
      otpForm.reset({ otp: '' });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to resend OTP right now. Please check your connection.');
      }
    } finally {
      setResending(false);
    }
  };

  const handleChangeEmail = () => {
    setStep('email');
    setCooldown(0);
    setError(null);
    setInfo(null);
    otpForm.reset({ otp: '' });
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScreenHeader
        title="Reset Password"
        subtitle={
          step === 'email'
            ? 'Verify your registered email address'
            : 'Enter the 6-digit code sent to your email'
        }
        showBack
      />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <EditorialCard>
          <Text style={typography.h2}>Account Recovery</Text>
          <Text style={styles.sub}>
            {step === 'email'
              ? 'Enter the email address linked to your Lakshya Academy account to receive a 6-digit OTP.'
              : `Enter the 6-digit verification code sent to ${activeEmail}.`}
          </Text>

          {error ? (
            <View style={styles.errBox}>
              <Ionicons name="alert-circle" size={16} color={colors.overdue} />
              <Text style={styles.err}>{error}</Text>
            </View>
          ) : null}

          {info ? (
            <View style={styles.infoBox}>
              <Text style={styles.infoText}>{info}</Text>
            </View>
          ) : null}

          {step === 'email' ? (
            <>
              <Controller
                control={emailForm.control}
                name="email"
                render={({ field: { onChange, onBlur, value } }) => (
                  <FormField
                    label="Registered Email"
                    required
                    placeholder="name@lakshyaacademy.edu.in"
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="email-address"
                    value={value}
                    onChangeText={onChange}
                    onBlur={onBlur}
                    error={emailForm.formState.errors.email?.message}
                  />
                )}
              />

              <Button
                title="Send OTP"
                onPress={emailForm.handleSubmit(handleSendOtp)}
                loading={emailForm.formState.isSubmitting}
              />
            </>
          ) : (
            <>
              <Controller
                control={otpForm.control}
                name="otp"
                render={({ field: { onChange, onBlur, value } }) => (
                  <FormField
                    label="6-Digit Email OTP"
                    required
                    placeholder="Enter 6-digit code"
                    keyboardType="number-pad"
                    maxLength={6}
                    value={value}
                    onChangeText={onChange}
                    onBlur={onBlur}
                    error={otpForm.formState.errors.otp?.message}
                  />
                )}
              />

              <Button
                title="Verify OTP & Continue"
                onPress={otpForm.handleSubmit(handleVerifyOtp)}
                loading={otpForm.formState.isSubmitting}
              />

              <Button
                title={cooldown > 0 ? `Resend OTP in ${cooldown}s` : 'Resend OTP'}
                variant="secondary"
                onPress={handleResendOtp}
                loading={resending}
                disabled={cooldown > 0 || otpForm.formState.isSubmitting}
                style={{ marginTop: 10 }}
              />

              <Button
                title="Change Email Address"
                variant="ghost"
                onPress={handleChangeEmail}
                disabled={otpForm.formState.isSubmitting || resending}
                style={{ marginTop: 6 }}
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
  infoBox: {
    backgroundColor: colors.infoBg,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: spacing.md,
  },
  infoText: { fontSize: 12.5, color: colors.ink, lineHeight: 18 },
});
