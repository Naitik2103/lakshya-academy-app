import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Line, Rect, Text as SvgText } from 'react-native-svg';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import { formatINR, formatShortINR } from '@/utils/format';

export function MonthlyCollectionChart({
  data,
}: {
  data: { month: string; collected: number; admissions: number }[];
}) {
  if (!data.length) {
    return <Text style={styles.emptyText}>No monthly collection records yet.</Text>;
  }

  const maxVal = Math.max(...data.map((d) => d.collected), 1);
  const chartHeight = 148;
  const chartWidth = 310;
  const barAreaHeight = 112;
  const topPad = 14;
  const barWidth = Math.min(28, Math.floor((chartWidth - 24) / data.length) - 10);
  const gap = (chartWidth - 16 - barWidth * data.length) / Math.max(1, data.length);

  return (
    <View>
      <Svg width="100%" height={chartHeight} viewBox={`0 0 ${chartWidth} ${chartHeight}`}>
        {[0, 0.5, 1].map((ratio) => {
          const y = topPad + barAreaHeight * (1 - ratio);
          return (
            <Line
              key={ratio}
              x1="4"
              y1={y}
              x2={chartWidth - 4}
              y2={y}
              stroke={colors.border}
              strokeDasharray={ratio === 0 ? undefined : '3,3'}
              strokeWidth="1"
            />
          );
        })}

        {data.map((item, idx) => {
          const x = 12 + idx * (barWidth + gap);
          const height = Math.max(4, (item.collected / maxVal) * barAreaHeight);
          const y = topPad + (barAreaHeight - height);
          const isLatest = idx === data.length - 1;

          return (
            <React.Fragment key={item.month}>
              <Rect
                x={x}
                y={y}
                width={barWidth}
                height={height}
                rx="3"
                fill={isLatest ? colors.primary : '#89D3BE'}
              />
              {isLatest ? (
                <Rect x={x} y={y} width={barWidth} height={3} rx="1" fill={colors.accent} />
              ) : null}
              <SvgText
                x={x + barWidth / 2}
                y={chartHeight - 4}
                fontSize="10"
                fontWeight="600"
                fill={colors.slateMuted}
                textAnchor="middle"
              >
                {item.month}
              </SvgText>
            </React.Fragment>
          );
        })}
      </Svg>

      <View style={styles.legendRow}>
        <View style={styles.legendItem}>
          <View style={[styles.dot, { backgroundColor: colors.primary }]} />
          <Text style={styles.legendLabel}>Current Month</Text>
        </View>
        <Text style={styles.peakText}>Peak: {formatShortINR(maxVal)}</Text>
      </View>
    </View>
  );
}

export function PaidPendingDistribution({
  collected,
  pending,
}: {
  collected: number;
  pending: number;
}) {
  const total = collected + pending;
  const paidPct = total > 0 ? Math.round((collected / total) * 100) : 0;
  const pendingPct = total > 0 ? 100 - paidPct : 0;

  return (
    <View>
      <View style={styles.progressTrack}>
        <View style={[styles.progressPaid, { flex: Math.max(paidPct, total > 0 ? 2 : 0) }]} />
        <View style={[styles.progressPending, { flex: Math.max(pendingPct, total > 0 ? 2 : 1) }]} />
      </View>

      <View style={styles.distStats}>
        <View style={styles.distItem}>
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: colors.paid }]} />
            <Text style={styles.legendLabel}>Collected ({paidPct}%)</Text>
          </View>
          <Text style={[styles.distValue, typography.tabular]}>{formatINR(collected)}</Text>
        </View>

        <View style={[styles.distItem, { alignItems: 'flex-end' }]}>
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: colors.partial }]} />
            <Text style={styles.legendLabel}>Pending ({pendingPct}%)</Text>
          </View>
          <Text style={[styles.distValue, typography.tabular]}>{formatINR(pending)}</Text>
        </View>
      </View>
    </View>
  );
}

export function BatchComparisonChart({
  batches,
}: {
  batches: { batchId: string; batchName: string; collected: number; pending: number }[];
}) {
  if (!batches.length) {
    return <Text style={styles.emptyText}>No active batch fee data available.</Text>;
  }

  return (
    <View style={{ gap: 12 }}>
      {batches.slice(0, 5).map((b) => {
        const total = Math.max(b.collected + b.pending, 1);
        const pct = Math.round((b.collected / total) * 100);
        return (
          <View key={b.batchId}>
            <View style={styles.batchHeader}>
              <Text style={styles.batchName} numberOfLines={1}>
                {b.batchName}
              </Text>
              <Text style={[styles.batchAmount, typography.tabular]}>
                {formatShortINR(b.collected)} / {formatShortINR(b.collected + b.pending)}
              </Text>
            </View>
            <View style={styles.batchTrack}>
              <View style={[styles.batchFill, { width: `${pct}%` }]} />
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  emptyText: {
    fontSize: 13,
    color: colors.slateMuted,
    paddingVertical: spacing.base,
  },
  legendRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 2,
  },
  legendLabel: {
    fontSize: 12,
    color: colors.slateMuted,
    fontWeight: '500',
  },
  peakText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primaryDark,
  },
  progressTrack: {
    height: 12,
    borderRadius: radius.sm,
    overflow: 'hidden',
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    gap: 2,
  },
  progressPaid: {
    backgroundColor: colors.paid,
  },
  progressPending: {
    backgroundColor: colors.partial,
  },
  distStats: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  distItem: {
    gap: 3,
  },
  distValue: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.ink,
  },
  batchHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 5,
    gap: 8,
  },
  batchName: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  batchAmount: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.slate,
  },
  batchTrack: {
    height: 8,
    backgroundColor: colors.surfaceAlt,
    borderRadius: 4,
    overflow: 'hidden',
  },
  batchFill: {
    height: '100%',
    backgroundColor: colors.primary,
    borderRadius: 4,
  },
});
