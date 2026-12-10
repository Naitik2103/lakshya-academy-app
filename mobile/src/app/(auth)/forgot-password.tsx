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
import {
  formatTargetForMsg91,
  Msg91ClientError,
  type OtpChannel,
  retryMsg91Otp,
  sendMsg91Otp,
  verifyMsg91Otp,
} from '@/services/msg91Otp';
import { colors, radius, spacing, typography } from '@/theme/tokens';

const identifierSchema = z.object({
  identifier: z.string().min(3, 'Enter your registered email or mobile number'),
});

const otpSchema = z.object({
  otp: z
    .string()
    .trim()
    .regex(/^\d{4,8}$/, 'Enter the numeric verification code'),
});

interface InitiateResponse {
  message: string;
  channel: OtpChannel;
  cooldownSeconds?: number;
}

interface VerifyOtpBackendResponse {
  resetToken: string;
  expiresAt: string;
  message: string;
}

export default function ForgotPasswordScreen() {
  const [step, setStep] = useState<'identifier' | 'otp'>('identifier');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [activeIdentifier, setActiveIdentifier] = useState('');
  const [displayTarget, setDisplayTarget] = useState('');
  const [reqId, setReqId] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [resending, setResending] = useState(false);

  const identifierForm = useForm<z.infer<typeof identifierSchema>>({
    resolver: zodResolver(identifierSchema),
    defaultValues: { identifier: '' },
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

  const exchangeTokenWithBackend = async (trimmedIdentifier: string, accessToken: string) => {
    const verified = await apiRequest<VerifyOtpBackendResponse>(
      '/api/auth/forgot-password/verify-otp',
      {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          identifier: trimmedIdentifier,
          accessToken,
        }),
      }
    );

    router.push({
      pathname: '/(auth)/reset-password',
      params: {
        identifier: trimmedIdentifier,
        resetToken: verified.resetToken,
      },
    });
  };

  const handleSendOtp = async (values: z.infer<typeof identifierSchema>) => {
    const trimmed = values.identifier.trim();
    try {
      setError(null);
      setInfo(null);

      const formatted = formatTargetForMsg91(trimmed);
      const initiateRes = await apiRequest<InitiateResponse>('/api/auth/forgot-password', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({ identifier: trimmed }),
      });

      const sendRes = await sendMsg91Otp(trimmed);

      if (sendRes.status === 'verified' && sendRes.accessToken) {
        await exchangeTokenWithBackend(trimmed, sendRes.accessToken);
        return;
      }

      if (!sendRes.reqId) {
        setError('Unable to start verification session. Please try again.');
        return;
      }

      setActiveIdentifier(trimmed);
      setDisplayTarget(formatted.displayTarget);
      setReqId(sendRes.reqId);
      setCooldown(initiateRes.cooldownSeconds ?? 30);
      setInfo(initiateRes.message);
      otpForm.reset({ otp: '' });
      setStep('otp');
    } catch (err) {
      if (err instanceof ApiError || err instanceof Msg91ClientError) {
        setError(err.message);
      } else {
        setError('Unable to reach server or OTP service. Check your connection and try again.');
      }
    }
  };

  const handleVerifyOtp = async (values: z.infer<typeof otpSchema>) => {
    try {
      setError(null);
      const { accessToken } = await verifyMsg91Otp(reqId, values.otp);
      await exchangeTokenWithBackend(activeIdentifier, accessToken);
    } catch (err) {
      if (err instanceof ApiError || err instanceof Msg91ClientError) {
        setError(err.message);
      } else {
        setError('Unable to verify OTP right now. Check your network and try again.');
      }
    }
  };

  const handleResendOtp = async () => {
    if (cooldown > 0 || resending || !activeIdentifier) return;

    try {
      setError(null);
      setResending(true);

      const resendRes = await apiRequest<InitiateResponse>('/api/auth/forgot-password/resend', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({ identifier: activeIdentifier }),
      });

      const retryRes = await retryMsg91Otp(reqId);
      setReqId(retryRes.reqId);
      setCooldown(resendRes.cooldownSeconds ?? 30);
      setInfo('A new verification code has been requested.');
    } catch (err) {
      if (err instanceof ApiError || err instanceof Msg91ClientError) {
        setError(err.message);
      } else {
        setError('Unable to resend OTP right now. Please check your connection.');
      }
    } finally {
      setResending(false);
    }
  };

  const handleChangeIdentifier = () => {
    setStep('identifier');
    setReqId('');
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
          step === 'identifier'
            ? 'Verify your registered email or mobile'
            : 'Enter the verification code sent to you'
        }
        showBack
      />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <EditorialCard>
          <Text style={typography.h2}>Account Recovery</Text>
          <Text style={styles.sub}>
            {step === 'identifier'
              ? 'Enter the email or mobile number linked to your Lakshya Academy account.'
              : `Enter the OTP sent to ${displayTarget}.`}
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

          {step === 'identifier' ? (
            <>
              <Controller
                control={identifierForm.control}
                name="identifier"
                render={({ field: { onChange, onBlur, value } }) => (
                  <FormField
                    label="Email or Mobile"
                    required
                    placeholder="admin@lakshyaacademy.edu.in or 98XXXXXXXX"
                    autoCapitalize="none"
                    keyboardType="email-address"
                    value={value}
                    onChangeText={onChange}
                    onBlur={onBlur}
                    error={identifierForm.formState.errors.identifier?.message}
                  />
                )}
              />

              <Button
                title="Send Verification Code"
                onPress={identifierForm.handleSubmit(handleSendOtp)}
                loading={identifierForm.formState.isSubmitting}
              />
            </>
          ) : (
            <>
              <Controller
                control={otpForm.control}
                name="otp"
                render={({ field: { onChange, onBlur, value } }) => (
                  <FormField
                    label="Verification Code (OTP)"
                    required
                    placeholder="Enter OTP"
                    keyboardType="number-pad"
                    maxLength={8}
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
                title="Change Email or Mobile"
                variant="ghost"
                onPress={handleChangeIdentifier}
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
