import React from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';
import { colors, radius, spacing } from '@/theme/tokens';

interface EditorialCardProps extends ViewProps {
  accent?: 'none' | 'primary' | 'accent' | 'overdue';
  padded?: boolean;
}

export function EditorialCard({
  children,
  accent = 'none',
  padded = true,
  style,
  ...rest
}: EditorialCardProps) {
  return (
    <View
      style={[
        styles.card,
        padded && styles.padded,
        accent === 'primary' && styles.accentPrimary,
        accent === 'accent' && styles.accentSaffron,
        accent === 'overdue' && styles.accentOverdue,
        style,
      ]}
      {...rest}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  padded: {
    padding: spacing.base,
  },
  accentPrimary: {
    borderLeftWidth: 3,
    borderLeftColor: colors.primaryBrand,
  },
  accentSaffron: {
    borderLeftWidth: 3,
    borderLeftColor: colors.accent,
  },
  accentOverdue: {
    borderLeftWidth: 3,
    borderLeftColor: colors.overdue,
  },
});
