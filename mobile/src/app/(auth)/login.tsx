import React, { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Ionicons } from '@expo/vector-icons';
import { type Href, Link, router } from 'expo-router';
import { Controller, useForm } from 'react-hook-form';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { z } from 'zod';
import { API_BASE_URL, ApiError, apiRequest } from '@/api/client';
import { GoogleSignInSection } from '@/components/auth/GoogleSignInButton';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { LakshyaLogo } from '@/components/ui/LakshyaLogo';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing } from '@/theme/tokens';
import type { AuthUser } from '@/types/api';

const loginSchema = z.object({
  identifier: z.string().min(3, 'Enter your authorized email or mobile number'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export default function LoginScreen() {
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const setSession = useAuthStore((s) => s.setSession);
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const isCompactHeight = height < 700;
  const logoSize = isCompactHeight ? 112 : Math.min(138, Math.round(width * 0.34));

  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { identifier: '', password: '' },
  });

  const navigateAfterLogin = (authenticatedUser: AuthUser) => {
    router.replace(
      authenticatedUser.showOnboardingWelcome
        ? ('/(auth)/change-temporary-password' as Href)
        : '/(tabs)'
    );
  };

  const onSubmit = async (values: LoginFormValues) => {
    try {
      setServerError(null);
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          identifier: values.identifier.trim(),
          password: values.password,
          deviceInfo: `${Platform.OS} mobile app`,
        }),
      });
      await setSession(res.token, res.user);
      navigateAfterLogin(res.user);
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError(err.message);
      } else {
        setServerError(`Cannot reach server (${API_BASE_URL}). Verify backend is running.`);
      }
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          {
            paddingTop: Math.max(insets.top, 16) + (isCompactHeight ? 8 : 16),
            paddingBottom: Math.max(insets.bottom, 16) + 12,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.inner}>
          <View style={[styles.surfaceCard, isCompactHeight && styles.surfaceCardCompact]}>
            {/* Top Branding Section */}
            <View style={styles.brandSection}>
              <View style={styles.logoFrame}>
                <LakshyaLogo size={logoSize} borderRadius={12} padding={4} />
              </View>

              <View style={styles.accentDividerRow}>
                <View style={styles.hairline} />
                <View style={styles.accentPill}>
                  <View style={styles.tealDash} />
                  <View style={styles.saffronDot} />
                </View>
                <View style={styles.hairline} />
              </View>
            </View>

            {/* Welcome Section */}
            <View style={styles.welcomeSection}>
              <Text style={styles.welcomeHeading}>Welcome back</Text>
              <Text style={styles.welcomeSub}>Sign in to manage your academy</Text>
            </View>

            {serverError ? (
              <View style={styles.errorBanner} accessibilityLiveRegion="polite">
                <Ionicons name="alert-circle" size={18} color={colors.overdue} />
                <Text style={styles.errorBannerText}>{serverError}</Text>
              </View>
            ) : null}

            {/* Login Form */}
            <Controller
              control={control}
              name="identifier"
              render={({ field: { onChange, onBlur, value } }) => (
                <FormField
                  label="Email or Mobile Number"
                  required
                  placeholder="admin@lakshyaacademy.edu.in"
                  autoCapitalize="none"
                  autoComplete="username"
                  textContentType="username"
                  keyboardType="email-address"
                  returnKeyType="next"
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  error={errors.identifier?.message}
                />
              )}
            />

            <Controller
              control={control}
              name="password"
              render={({ field: { onChange, onBlur, value } }) => (
                <FormField
                  label="Password"
                  required
                  placeholder="Enter your password"
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoComplete="password"
                  textContentType="password"
                  returnKeyType="done"
                  onSubmitEditing={() => void handleSubmit(onSubmit)()}
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  error={errors.password?.message}
                  rightSlot={
                    <Pressable
                      onPress={() => setShowPassword((v) => !v)}
                      hitSlop={10}
                      accessibilityRole="button"
                      accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                    >
                      <Ionicons
                        name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                        size={20}
                        color={colors.slateMuted}
                      />
                    </Pressable>
                  }
                />
              )}
            />

            <View style={styles.forgotRow}>
              <Link href="/(auth)/forgot-password" asChild>
                <Pressable hitSlop={10} accessibilityRole="link">
                  <Text style={styles.forgotLink}>Forgot password?</Text>
                </Pressable>
              </Link>
            </View>

            <Button
              title="Sign In"
              onPress={handleSubmit(onSubmit)}
              loading={isSubmitting}
              style={styles.signInButton}
            />

            <GoogleSignInSection
              onSuccess={async (token, user) => {
                await setSession(token, user);
                navigateAfterLogin(user);
              }}
              onError={(msg) => setServerError(msg || null)}
            />
          </View>

          {/* Restrained Institutional Footer */}
          <View style={styles.footer}>
            <View style={styles.footerBadge}>
              <Ionicons name="shield-checkmark-outline" size={14} color={colors.primaryDark} />
              <Text style={styles.footerTitle}>Authorized access only</Text>
            </View>
            <Text style={styles.footerNote}>
              No public registration. Accounts are created by the academy administrator.
            </Text>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: spacing.base,
    justifyContent: 'center',
  },
  inner: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
  },
  surfaceCard: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl,
    elevation: 1,
    shadowColor: colors.ink,
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  surfaceCardCompact: {
    paddingHorizontal: spacing.base,
    paddingTop: spacing.base,
    paddingBottom: spacing.lg,
  },
  brandSection: {
    alignItems: 'center',
    backgroundColor: colors.white,
  },
  logoFrame: {
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accentDividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    marginTop: spacing.md,
    marginBottom: spacing.base,
    gap: 10,
  },
  hairline: {
    flex: 1,
    height: 1,
    backgroundColor: colors.border,
  },
  accentPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  tealDash: {
    width: 24,
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.primaryBrand,
  },
  saffronDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.accent,
  },
  welcomeSection: {
    marginBottom: spacing.base,
  },
  welcomeHeading: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    color: colors.ink,
    letterSpacing: -0.3,
  },
  welcomeSub: {
    fontSize: 13.5,
    lineHeight: 19,
    color: colors.slateMuted,
    marginTop: 3,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: colors.overdueBg,
    borderWidth: 1,
    borderColor: colors.overdueBorder,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: spacing.md,
  },
  errorBannerText: {
    flex: 1,
    fontSize: 12.5,
    color: colors.overdue,
    lineHeight: 17,
    fontWeight: '500',
  },
  forgotRow: {
    alignItems: 'flex-end',
    marginTop: -2,
    marginBottom: spacing.base,
  },
  forgotLink: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.primaryDark,
  },
  signInButton: {
    minHeight: 50,
  },
  footer: {
    marginTop: spacing.base,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
  },
  footerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 4,
  },
  footerTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.ink,
  },
  footerNote: {
    fontSize: 11.5,
    color: colors.slateMuted,
    textAlign: 'center',
    lineHeight: 16,
  },
});
