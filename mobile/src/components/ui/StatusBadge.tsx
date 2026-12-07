import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, radius } from '@/theme/tokens';

type Tone = 'paid' | 'partial' | 'pending' | 'overdue' | 'refunded' | 'primary' | 'neutral';

const TONE_MAP: Record<Tone, { bg: string; border: string; text: string }> = {
  paid: { bg: colors.paidBg, border: colors.paidBorder, text: colors.paid },
  partial: { bg: colors.partialBg, border: colors.partialBorder, text: colors.partial },
  pending: { bg: colors.infoBg, border: colors.infoBorder, text: colors.info },
  overdue: { bg: colors.overdueBg, border: colors.overdueBorder, text: colors.overdue },
  refunded: { bg: colors.accentSoft, border: colors.accentBorder, text: colors.accentDark },
  primary: { bg: colors.primarySoft, border: colors.primaryBorder, text: colors.primaryDark },
  neutral: { bg: colors.surfaceAlt, border: colors.border, text: colors.slate },
};

function inferTone(status: string): Tone {
  const upper = status.toUpperCase();
  if (upper === 'PAID' || upper === 'VERIFIED' || upper === 'ACTIVE') return 'paid';
  if (upper === 'PARTIAL' || upper === 'PENDING_VERIFICATION' || upper === 'COMPLETED') return 'partial';
  if (upper === 'OVERDUE' || upper === 'FAILED' || upper === 'LEFT' || upper === 'INACTIVE') return 'overdue';
  if (upper === 'REFUNDED' || upper === 'REVERSED' || upper === 'ARCHIVED') return 'refunded';
  if (upper === 'PENDING') return 'pending';
  return 'neutral';
}

interface StatusBadgeProps {
  label: string;
  tone?: Tone;
}

export function StatusBadge({ label, tone }: StatusBadgeProps) {
  const palette = TONE_MAP[tone ?? inferTone(label)];
  return (
    <View style={[styles.badge, { backgroundColor: palette.bg, borderColor: palette.border }]}>
      <Text style={[styles.text, { color: palette.text }]}>{label.replace(/_/g, ' ')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.sm,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  text: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
});
