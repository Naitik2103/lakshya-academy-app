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
  const [submitting, setSubmitting] = useState(false);

  const isVeryShortHeight = height < 540;
  const isCompactHeight = height < 700;
  const isNarrowWidth = width < 360;
  const logoSize = isVeryShortHeight
    ? 86
    : isCompactHeight
    ? 108
    : Math.min(132, Math.round(width * 0.32));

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
    if (submitting) return;
    setSubmitting(true);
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
    } finally {
      setSubmitting(false);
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
          isNarrowWidth && styles.scrollNarrow,
          {
            paddingTop: Math.max(insets.top, 16) + (isCompactHeight ? 8 : 20),
            paddingBottom: Math.max(insets.bottom, 16) + 16,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.inner}>
          <View
            style={[
              styles.surfaceCard,
              isCompactHeight && styles.surfaceCardCompact,
              isNarrowWidth && styles.surfaceCardNarrow,
            ]}
          >
            {/* Top Branding Section — Official Lakshya Academy Logo */}
            <View style={styles.brandSection}>
              <View style={styles.logoFrame}>
                <LakshyaLogo size={logoSize} borderRadius={12} padding={4} />
              </View>

              <View
                style={[
                  styles.accentDividerRow,
                  isCompactHeight && styles.accentDividerRowCompact,
                ]}
              >
                <View style={styles.hairline} />
                <View style={styles.accentPill}>
                  <View style={styles.tealDash} />
                  <View style={styles.saffronDot} />
                </View>
                <View style={styles.hairline} />
              </View>
            </View>

            {/* Centered Welcome Section */}
            <View
              style={[
                styles.welcomeSection,
                isCompactHeight && styles.welcomeSectionCompact,
              ]}
            >
              <Text style={styles.welcomeHeading}>Welcome Back</Text>
              <Text style={styles.welcomeSub}>Sign in to Lakshya Academy</Text>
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
                  placeholder="Enter your email or mobile number"
                  autoCapitalize="none"
                  autoComplete="username"
                  textContentType="username"
                  keyboardType="email-address"
                  returnKeyType="next"
                  editable={!isSubmitting}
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
                  editable={!isSubmitting}
                  onSubmitEditing={() => void handleSubmit(onSubmit)()}
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  error={errors.password?.message}
                  rightSlot={
                    <Pressable
                      onPress={() => setShowPassword((v) => !v)}
                      hitSlop={10}
                      disabled={isSubmitting}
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
                <Pressable
                  hitSlop={10}
                  accessibilityRole="link"
                  accessibilityLabel="Forgot Password"
                  style={styles.forgotPressable}
                >
                  <Text style={styles.forgotLink}>Forgot Password?</Text>
                </Pressable>
              </Link>
            </View>

            <Button
              title="Sign In"
              onPress={() => void handleSubmit(onSubmit)()}
              loading={isSubmitting || submitting}
              disabled={isSubmitting || submitting}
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

          {/* Authorized Access Message */}
          <View style={[styles.footer, isCompactHeight && styles.footerCompact]}>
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
  scrollNarrow: {
    paddingHorizontal: spacing.md,
  },
  inner: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
  },
  surfaceCard: {
    backgroundColor: colors.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl,
    paddingBottom: spacing.xl,
    elevation: 2,
    shadowColor: colors.ink,
    shadowOpacity: 0.05,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  surfaceCardCompact: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.base,
    paddingBottom: spacing.lg,
  },
  surfaceCardNarrow: {
    paddingHorizontal: spacing.base,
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
    marginBottom: spacing.md,
    gap: 10,
  },
  accentDividerRowCompact: {
    marginTop: spacing.sm,
    marginBottom: spacing.sm,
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
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  welcomeSectionCompact: {
    marginBottom: spacing.base,
  },
  welcomeHeading: {
    fontSize: 23,
    lineHeight: 29,
    fontWeight: '700',
    color: colors.ink,
    letterSpacing: -0.35,
    textAlign: 'center',
  },
  welcomeSub: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.slateMuted,
    marginTop: 4,
    textAlign: 'center',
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
    marginTop: -4,
    marginBottom: spacing.md,
  },
  forgotPressable: {
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  forgotLink: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.primaryDark,
  },
  signInButton: {
    minHeight: 52,
    borderRadius: radius.lg,
  },
  footer: {
    marginTop: spacing.lg,
    paddingHorizontal: spacing.base,
    alignItems: 'center',
    alignSelf: 'center',
    maxWidth: 320,
  },
  footerCompact: {
    marginTop: spacing.base,
  },
  footerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  footerTitle: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.ink,
  },
  footerNote: {
    fontSize: 12,
    color: colors.slateMuted,
    textAlign: 'center',
    lineHeight: 17,
  },
});
