import React, { useCallback } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type Href, router, useFocusEffect } from 'expo-router';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { apiRequest } from '@/api/client';
import {
  BatchComparisonChart,
  MonthlyCollectionChart,
  PaidPendingDistribution,
} from '@/components/charts/FinancialCharts';
import { TeacherDashboard } from '@/components/dashboard/TeacherDashboard';
import { StudentFeePortal } from '@/components/fees/StudentFeePortal';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { LakshyaLogo } from '@/components/ui/LakshyaLogo';
import { ErrorState, LoadingState, SectionHeader } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { AdminDashboardResponse } from '@/types/api';
import { formatDate, formatINR, formatPaymentMethod, formatShortINR } from '@/utils/format';
import { getStudentDisplayReference } from '@/utils/studentReference';

export default function DashboardScreen() {
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const isStudentOrParent = user?.roleType === 'STUDENT' || user?.roleType === 'PARENT';
  const isTeacher = user?.roleType === 'TEACHER';

  useFocusEffect(
    useCallback(() => {
      if (user) {
        void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      }
    }, [queryClient, user])
  );

  const { data, isLoading, isError, error, refetch, isRefetching } = useQuery({
    queryKey: ['dashboard', 'admin'],
    queryFn: () => apiRequest<AdminDashboardResponse>('/api/dashboard/admin'),
    enabled: Boolean(user) && !isStudentOrParent && !isTeacher,
  });

  if (isStudentOrParent) {
    return <StudentFeePortal />;
  }

  if (isTeacher) {
    return <TeacherDashboard />;
  }

  if (isLoading && !data) {
    return (
      <View style={styles.screen}>
        <LoadingState message="Loading academy overview…" />
      </View>
    );
  }

  if (isError || !data) {
    return (
      <View style={styles.screen}>
        <ErrorState
          message={error instanceof Error ? error.message : 'Unable to load dashboard'}
          onRetry={() => void refetch()}
        />
      </View>
    );
  }

  const kpis = data.kpis;
  const summaryCards = [
    {
      label: 'Total Fees Expected',
      value: formatShortINR(kpis.totalFeesExpected),
      sub: 'Net billed after discounts',
      accent: 'primary' as const,
      valueColor: colors.primaryDark,
    },
    {
      label: 'Total Collected',
      value: formatShortINR(kpis.totalFeeCollection),
      sub: 'Verified cash fee receipts',
      accent: 'none' as const,
      valueColor: colors.paid,
    },
    {
      label: 'Total Pending',
      value: formatShortINR(kpis.totalPendingFees),
      sub: 'Outstanding dues across batches',
      accent: 'none' as const,
      valueColor: colors.partial,
    },
    {
      label: 'Collection This Month',
      value: formatShortINR(kpis.monthlyCollection),
      sub: `Since ${formatDate(data.dateRange.monthStart)}`,
      accent: 'accent' as const,
      valueColor: colors.ink,
    },
    {
      label: 'Collection Today',
      value: formatShortINR(kpis.collectionToday),
      sub: 'Actual cash received today',
      accent: 'none' as const,
      valueColor: colors.ink,
    },
    {
      label: 'Overdue Fees',
      value: formatShortINR(kpis.overdueFees),
      sub: `${data.charts.feeStatusBreakdown.overdue} overdue ledgers`,
      accent: 'overdue' as const,
      valueColor: colors.overdue,
    },
  ];

  const quickActions: {
    label: string;
    subtitle: string;
    icon: keyof typeof Ionicons.glyphMap;
    onPress: () => void;
  }[] = [
    {
      label: 'Batch Summary',
      subtitle: 'Batch-wise student list and fee summary',
      icon: 'layers-outline',
      onPress: () => router.push('/(tabs)/batches/summary' as Href),
    },
    {
      label: 'Collect Fee',
      subtitle: 'Quick payment collection',
      icon: 'cash-outline',
      onPress: () => router.push('/(tabs)/fees/collect'),
    },
    {
      label: 'Reports',
      subtitle: 'Financial and collection reports',
      icon: 'bar-chart-outline',
      onPress: () => router.push('/(tabs)/more/reports'),
    },
  ];

  return (
    <View style={styles.screen}>
      {/* Editorial Top Header */}
      <View style={[styles.topBar, { paddingTop: Math.max(insets.top, 12) + 8 }]}>
        <View style={styles.topRow}>
          <LakshyaLogo size={44} bordered borderRadius={10} padding={2} />
          <View style={{ flex: 1 }}>
            <Text style={styles.academyLabel}>LAKSHYA ACADEMY</Text>
            <Text style={styles.welcomeTitle} numberOfLines={1}>
              {user?.fullName || 'Administrator'}
            </Text>
          </View>
          <Pressable
            onPress={() => router.push('/(tabs)/more/notifications')}
            style={styles.iconBtn}
            accessibilityLabel="Notifications"
          >
            <Ionicons name="notifications-outline" size={20} color={colors.primaryDark} />
          </Pressable>
        </View>
        <View style={styles.metaStrip}>
          <Text style={styles.metaChip}>
            {user?.roleType.replace(/_/g, ' ')} {user?.branch ? `• ${user.branch.name}` : '• All Branches'}
          </Text>
          <Text style={styles.metaCount}>{kpis.totalStudents} Active Students</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor={colors.primary} />
        }
      >
        {/* Financial Summary Cards */}
        <SectionHeader
          title="Financial Summary"
          subtitle="Live database ledger figures (INR)"
        />
        <View style={styles.kpiGrid}>
          {summaryCards.map((card) => (
            <EditorialCard key={card.label} accent={card.accent} style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>{card.label}</Text>
              <Text style={[styles.kpiValue, typography.tabular, { color: card.valueColor }]}>
                {card.value}
              </Text>
              <Text style={styles.kpiSub} numberOfLines={2}>
                {card.sub}
              </Text>
            </EditorialCard>
          ))}
        </View>

        {/* Quick Actions */}
        <View style={styles.section}>
          <SectionHeader title="Quick Actions" />
          <View style={styles.actionsStack}>
            {quickActions.map((act) => (
              <Pressable
                key={act.label}
                onPress={act.onPress}
                style={({ pressed }) => [styles.actionCard, pressed && styles.actionCardPressed]}
                accessibilityRole="button"
                accessibilityLabel={act.label}
              >
                <View style={styles.actionIconBox}>
                  <Ionicons name={act.icon} size={20} color={colors.primary} />
                </View>
                <View style={styles.actionBody}>
                  <Text style={styles.actionTitle}>{act.label}</Text>
                  <Text style={styles.actionSubtitle}>{act.subtitle}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.slateLight} />
              </Pressable>
            ))}
          </View>
        </View>

        {/* Paid vs Pending Distribution */}
        <View style={styles.section}>
          <EditorialCard>
            <SectionHeader
              title="Paid vs Pending Distribution"
              subtitle="Verified collections against outstanding student dues"
            />
            <PaidPendingDistribution
              collected={kpis.totalFeeCollection}
              pending={kpis.totalPendingFees}
            />
          </EditorialCard>
        </View>

        {/* Monthly Fee Collection Chart */}
        <View style={styles.section}>
          <EditorialCard>
            <SectionHeader
              title="Monthly Fee Collection"
              subtitle="Verified payments received over recent months"
            />
            <MonthlyCollectionChart data={data.charts.monthlyRevenue} />
          </EditorialCard>
        </View>

        {/* Batch-wise Fee Comparison */}
        <View style={styles.section}>
          <EditorialCard>
            <SectionHeader
              title="Batch-Wise Collection"
              subtitle="Collected vs expected fee ratio by active batch"
              rightSlot={
                <Pressable onPress={() => router.push('/(tabs)/batches')}>
                  <Text style={styles.viewAll}>All Batches</Text>
                </Pressable>
              }
            />
            <BatchComparisonChart batches={data.charts.batchCollection} />
          </EditorialCard>
        </View>

        {/* Overdue Students */}
        <View style={styles.section}>
          <EditorialCard accent={data.recent.overdueStudents.length > 0 ? 'overdue' : 'none'}>
            <SectionHeader
              title="Overdue Payments"
              subtitle="Students past installment due date"
              rightSlot={
                <Pressable onPress={() => router.push('/(tabs)/fees')}>
                  <Text style={styles.viewAll}>Manage</Text>
                </Pressable>
              }
            />
            {data.recent.overdueStudents.length === 0 ? (
              <Text style={styles.emptyInline}>No overdue student accounts right now.</Text>
            ) : (
              data.recent.overdueStudents.slice(0, 4).map((item) => (
                <Pressable
                  key={item.assignmentId}
                  onPress={() => router.push(`/(tabs)/students/${item.student.id}`)}
                  style={styles.listRow}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{item.student.fullName}</Text>
                    <Text style={styles.rowSub}>
                      {getStudentDisplayReference(item.student)} • {item.student.batch.name} • Due{' '}
                      {formatDate(item.dueDate)}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <Text style={[styles.rowAmount, typography.tabular, { color: colors.overdue }]}>
                      {formatINR(item.remainingAmount)}
                    </Text>
                    <StatusBadge label="OVERDUE" />
                  </View>
                </Pressable>
              ))
            )}
          </EditorialCard>
        </View>

        {/* Upcoming Installments */}
        <View style={styles.section}>
          <EditorialCard>
            <SectionHeader
              title="Upcoming Due Dates (15 Days)"
              subtitle="Installments approaching due date"
            />
            {data.recent.upcomingInstallments.length === 0 ? (
              <Text style={styles.emptyInline}>No upcoming installments in the next 15 days.</Text>
            ) : (
              data.recent.upcomingInstallments.slice(0, 4).map((item) => (
                <Pressable
                  key={item.assignmentId}
                  onPress={() => router.push(`/(tabs)/students/${item.student.id}`)}
                  style={styles.listRow}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{item.student.fullName}</Text>
                    <Text style={styles.rowSub}>
                      {item.title} • Due {formatDate(item.dueDate)}
                    </Text>
                  </View>
                  <Text style={[styles.rowAmount, typography.tabular]}>
                    {formatINR(item.remainingAmount)}
                  </Text>
                </Pressable>
              ))
            )}
          </EditorialCard>
        </View>

        {/* Recent Payment Activity */}
        <View style={styles.section}>
          <EditorialCard>
            <SectionHeader
              title="Recent Payment Activity"
              rightSlot={
                <Pressable onPress={() => router.push('/(tabs)/fees')}>
                  <Text style={styles.viewAll}>Ledger</Text>
                </Pressable>
              }
            />
            {data.recent.payments.length === 0 ? (
              <Text style={styles.emptyInline}>No recent verified payments recorded.</Text>
            ) : (
              data.recent.payments.slice(0, 5).map((p) => (
                <Pressable
                  key={p.id}
                  onPress={() =>
                    p.receipt?.id
                      ? router.push(`/(tabs)/fees/receipts/${p.receipt.id}`)
                      : router.push(`/(tabs)/students/${p.studentId}`)
                  }
                  style={styles.listRow}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{p.student?.fullName || 'Student'}</Text>
                    <Text style={styles.rowSub}>
                      {formatPaymentMethod(p.paymentMethod)} • {formatDate(p.paymentDate)}
                      {p.receipt?.receiptNumber ? ` • ${p.receipt.receiptNumber}` : ''}
                    </Text>
                  </View>
                  <Text style={[styles.rowAmount, typography.tabular, { color: colors.paid }]}>
                    +{formatINR(p.amount)}
                  </Text>
                </Pressable>
              ))
            )}
          </EditorialCard>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  topBar: {
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingHorizontal: spacing.base,
    paddingBottom: spacing.md,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  academyLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 1, color: colors.primaryDark },
  welcomeTitle: { fontSize: 18, fontWeight: '700', color: colors.ink },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metaStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
  },
  metaChip: { fontSize: 12, fontWeight: '600', color: colors.slate },
  metaCount: { fontSize: 12, fontWeight: '700', color: colors.primaryDark },
  scrollContent: { padding: spacing.base, paddingBottom: 32 },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  kpiCard: { width: '48.4%', padding: 13 },
  kpiLabel: { fontSize: 11.5, fontWeight: '600', color: colors.slateMuted },
  kpiValue: { fontSize: 20, fontWeight: '700', marginTop: 4 },
  kpiSub: { fontSize: 11, color: colors.slateMuted, marginTop: 3, lineHeight: 15 },
  section: { marginTop: spacing.lg },
  actionsStack: { gap: 10 },
  actionCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
  },
  actionCardPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  actionIconBox: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBody: { flex: 1, gap: 2 },
  actionTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  actionSubtitle: { fontSize: 12, color: colors.slateMuted },
  viewAll: { fontSize: 12.5, fontWeight: '700', color: colors.primaryDark },
  emptyInline: { fontSize: 13, color: colors.slateMuted, paddingVertical: 8 },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
    gap: 10,
  },
  rowTitle: { fontSize: 14, fontWeight: '600', color: colors.ink },
  rowSub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  rowAmount: { fontSize: 14, fontWeight: '700', color: colors.ink },
});
