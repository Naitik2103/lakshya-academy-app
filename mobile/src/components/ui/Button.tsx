import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, type ViewStyle } from 'react-native';
import { colors, radius } from '@/theme/tokens';

type ButtonVariant = 'primary' | 'secondary' | 'accent' | 'danger' | 'ghost';

interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  loading?: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
  style?: ViewStyle;
  compact?: boolean;
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
  icon,
  style,
  compact = false,
}: ButtonProps) {
  const isDisabled = disabled || loading;

  const variantStyle =
    variant === 'primary'
      ? styles.primary
      : variant === 'accent'
      ? styles.accent
      : variant === 'danger'
      ? styles.danger
      : variant === 'ghost'
      ? styles.ghost
      : styles.secondary;

  const textStyle =
    variant === 'secondary' || variant === 'ghost' ? styles.darkText : styles.lightText;

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.base,
        compact && styles.compact,
        variantStyle,
        pressed && !isDisabled && styles.pressed,
        isDisabled && styles.disabled,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator
          size="small"
          color={variant === 'secondary' || variant === 'ghost' ? colors.primaryDark : colors.white}
        />
      ) : (
        <>
          {icon}
          <Text style={[styles.textBase, textStyle]}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 48,
    borderRadius: radius.md,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  compact: {
    minHeight: 40,
    paddingHorizontal: 12,
  },
  primary: {
    backgroundColor: colors.primary,
  },
  accent: {
    backgroundColor: colors.accentDark,
  },
  danger: {
    backgroundColor: colors.overdue,
  },
  secondary: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  ghost: {
    backgroundColor: 'transparent',
  },
  textBase: {
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: 0.1,
  },
  lightText: {
    color: colors.white,
  },
  darkText: {
    color: colors.ink,
  },
  pressed: {
    opacity: 0.88,
  },
  disabled: {
    opacity: 0.52,
  },
});
