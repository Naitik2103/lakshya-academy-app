import React, { useCallback, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { LakshyaLogo } from '@/components/ui/LakshyaLogo';
import { ErrorState, LoadingState, SectionHeader } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type {
  GatewayTransactionItem,
  ParentDashboardResponse,
  StudentDashboardResponse,
  StudentPortalData,
} from '@/types/api';
import { formatDate, formatINR, formatPaymentMethod } from '@/utils/format';

export function StudentFeePortal({ showBrandingHeader = true }: { showBrandingHeader?: boolean }) {
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const isParent = user?.roleType === 'PARENT';
  const [selectedChildId, setSelectedChildId] = useState<string | undefined>(undefined);

  useFocusEffect(
    useCallback(() => {
      if (user?.roleType === 'STUDENT' || user?.roleType === 'PARENT') {
        void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
        void queryClient.invalidateQueries({ queryKey: ['gateway-transactions'] });
      }
    }, [queryClient, user?.roleType])
  );

  const studentQuery = useQuery({
    queryKey: ['dashboard', 'student'],
    queryFn: () => apiRequest<StudentDashboardResponse>('/api/dashboard/student'),
    enabled: user?.roleType === 'STUDENT',
  });

  const parentQuery = useQuery({
    queryKey: ['dashboard', 'parent', selectedChildId],
    queryFn: () =>
      apiRequest<ParentDashboardResponse>('/api/dashboard/parent', {
        params: selectedChildId ? { studentId: selectedChildId } : undefined,
      }),
    enabled: isParent,
  });

  const activeQuery = isParent ? parentQuery : studentQuery;
  const student: StudentPortalData | null = isParent
    ? parentQuery.data?.activeChild ?? null
    : studentQuery.data?.student ?? null;

  const txQuery = useQuery({
    queryKey: ['gateway-transactions', student?.id],
    queryFn: () =>
      apiRequest<GatewayTransactionItem[]>('/api/payments/transactions', {
        params: student?.id ? { studentId: student.id } : undefined,
      }),
    enabled: Boolean(student?.id),
  });

  if (activeQuery.isLoading && !student) {
    return (
      <View style={styles.screen}>
        <LoadingState message="Loading fee ledger & payment portal…" />
      </View>
    );
  }

  if (activeQuery.isError || !student) {
    return (
      <View style={styles.screen}>
        <ErrorState
          message={activeQuery.error instanceof Error ? activeQuery.error.message : 'Unable to load student fee portal'}
          onRetry={() => void activeQuery.refetch()}
        />
      </View>
    );
  }

  const totalFees = student.feeAssignments.reduce((s, a) => s + Number(a.totalPayable), 0);
  const paidFees = student.feeAssignments.reduce((s, a) => s + Number(a.paidAmount), 0);
  const pendingFees = student.feeAssignments.reduce((s, a) => s + Number(a.remainingAmount), 0);
  const pendingAssignment = student.feeAssignments.find((a) => Number(a.remainingAmount) > 0);
  const unresolvedOrders = (txQuery.data ?? []).filter(
    (t) => t.status === 'PENDING_VERIFICATION' || t.status === 'FAILED'
  );

  return (
    <View style={styles.screen}>
      {showBrandingHeader ? (
        <View style={[styles.topBar, { paddingTop: Math.max(insets.top, 12) + 8 }]}>
          <View style={styles.topRow}>
            <LakshyaLogo size={42} bordered borderRadius={10} padding={2} />
            <View style={{ flex: 1 }}>
              <Text style={styles.academyLabel}>LAKSHYA ACADEMY • FEE PORTAL</Text>
              <Text style={styles.welcomeTitle} numberOfLines={1}>
                {user?.fullName || student.fullName}
              </Text>
            </View>
            <Pressable
              onPress={() => router.push('/(tabs)/more/notifications')}
              style={styles.iconBtn}
            >
              <Ionicons name="notifications-outline" size={20} color={colors.primaryDark} />
            </Pressable>
          </View>
          <View style={styles.metaStrip}>
            <Text style={styles.metaChip}>
              {student.studentCode} • {student.batch.name}
            </Text>
            <Text style={styles.metaYear}>{student.academicYear?.name || '2026-27'}</Text>
          </View>
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={activeQuery.isRefetching || txQuery.isRefetching}
            onRefresh={() => {
              void activeQuery.refetch();
              void txQuery.refetch();
            }}
            tintColor={colors.primary}
          />
        }
      >
        {isParent && (parentQuery.data?.children.length ?? 0) > 1 ? (
          <View style={styles.childSwitcher}>
            {parentQuery.data!.children.map((ch) => {
              const selected = ch.id === student.id;
              return (
                <Pressable
                  key={ch.id}
                  onPress={() => setSelectedChildId(ch.id)}
                  style={[styles.childPill, selected && styles.childPillActive]}
                >
                  <Text style={[styles.childPillText, selected && styles.childPillTextActive]}>
                    {ch.fullName} ({ch.studentCode})
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <EditorialCard accent="primary" style={styles.card}>
          <View style={styles.cardHead}>
            <View style={{ flex: 1 }}>
              <Text style={styles.studentName}>{student.fullName}</Text>
              <Text style={styles.studentMeta}>
                ID: {student.studentCode} • {student.batch.name}
              </Text>
              <Text style={styles.studentMeta}>
                {student.course.name} • AY {student.academicYear?.name || '2026-27'}
              </Text>
            </View>
            <StatusBadge label={pendingFees <= 0 ? 'PAID' : pendingAssignment?.status || 'PENDING'} />
          </View>

          <View style={styles.finGrid}>
            <View style={styles.finBox}>
              <Text style={styles.finLbl}>Total Fees</Text>
              <Text style={[styles.finVal, typography.tabular]}>{formatINR(totalFees)}</Text>
            </View>
            <View style={styles.finBox}>
              <Text style={styles.finLbl}>Paid</Text>
              <Text style={[styles.finVal, typography.tabular, { color: colors.paid }]}>{formatINR(paidFees)}</Text>
            </View>
            <View style={styles.finBox}>
              <Text style={styles.finLbl}>Pending</Text>
              <Text
                style={[
                  styles.finVal,
                  typography.tabular,
                  { color: pendingFees > 0 ? colors.overdue : colors.paid },
                ]}
              >
                {formatINR(pendingFees)}
              </Text>
            </View>
          </View>

          {pendingAssignment ? (
            <Button
              title={`Pay Now (${formatINR(pendingFees)}) via Razorpay`}
              icon={<Ionicons name="card-outline" size={18} color={colors.white} />}
              onPress={() =>
                router.push({
                  pathname: '/(tabs)/fees/collect',
                  params: { studentId: student.id, assignmentId: pendingAssignment.id },
                })
              }
              style={{ marginTop: 14 }}
            />
          ) : (
            <View style={styles.paidAllBox}>
              <Ionicons name="checkmark-circle" size={18} color={colors.paid} />
              <Text style={styles.paidAllText}>All academy fees are paid in full for this term.</Text>
            </View>
          )}
        </EditorialCard>

        {unresolvedOrders.length > 0 ? (
          <EditorialCard accent="accent" style={styles.card}>
            <SectionHeader
              title="Recover Interrupted Checkout"
              subtitle="Verify or retry recent Razorpay orders"
            />
            {unresolvedOrders.slice(0, 3).map((tx) => (
              <Pressable
                key={tx.id}
                onPress={() =>
                  router.push({
                    pathname: '/(tabs)/fees/payment-status',
                    params: {
                      orderId: tx.gatewayOrderId,
                      studentId: tx.studentId,
                      assignmentId: tx.feeAssignmentId || '',
                    },
                  })
                }
                style={styles.listRow}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>{tx.gatewayOrderId}</Text>
                  <Text style={styles.rowSub}>
                    {formatDate(tx.createdAt)} • {tx.failureReason || 'Awaiting confirmation'}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Text style={[styles.rowAmt, typography.tabular]}>{formatINR(tx.amount)}</Text>
                  <StatusBadge label={tx.status} />
                </View>
              </Pressable>
            ))}
          </EditorialCard>
        ) : null}

        <EditorialCard style={styles.card}>
          <SectionHeader title="Fee Breakdown" subtitle="Course & installment status" />
          {student.feeAssignments.map((fa) => (
            <View key={fa.id} style={styles.listRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{fa.title}</Text>
                <Text style={styles.rowSub}>
                  Paid {formatINR(fa.paidAmount)} of {formatINR(fa.totalPayable)} • Due {formatDate(fa.dueDate)}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Text style={[styles.rowAmt, typography.tabular]}>{formatINR(fa.remainingAmount)}</Text>
                <StatusBadge label={fa.status} />
              </View>
            </View>
          ))}
        </EditorialCard>

        <EditorialCard style={styles.card}>
          <SectionHeader title={`Official Receipts (${student.receipts.length})`} subtitle="Verified payments only" />
          {student.receipts.length === 0 ? (
            <Text style={styles.emptyTxt}>No verified receipts issued yet.</Text>
          ) : (
            student.receipts.map((rcp) => (
              <Pressable
                key={rcp.id}
                onPress={() => router.push(`/(tabs)/fees/receipts/${rcp.id}`)}
                style={styles.listRow}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>{rcp.receiptNumber}</Text>
                  <Text style={styles.rowSub}>
                    {formatDate(rcp.paymentDate)} • {formatPaymentMethod(rcp.paymentMethod)}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={[styles.rowAmt, typography.tabular, { color: colors.paid }]}>
                    {formatINR(rcp.amountPaid)}
                  </Text>
                  <Ionicons name="download-outline" size={17} color={colors.primaryDark} />
                </View>
              </Pressable>
            ))
          )}
        </EditorialCard>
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
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
  },
  metaChip: { fontSize: 12, fontWeight: '600', color: colors.slate },
  metaYear: { fontSize: 12, fontWeight: '700', color: colors.primaryDark },
  scrollContent: { padding: spacing.base, paddingBottom: 32 },
  childSwitcher: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.md },
  childPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  childPillActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  childPillText: { fontSize: 12.5, fontWeight: '600', color: colors.slate },
  childPillTextActive: { color: colors.white },
  card: { marginBottom: spacing.base },
  cardHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  studentName: { fontSize: 18, fontWeight: '700', color: colors.ink },
  studentMeta: { fontSize: 12.5, color: colors.slateMuted, marginTop: 2 },
  finGrid: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: 12,
    marginTop: 14,
    gap: 8,
  },
  finBox: { flex: 1 },
  finLbl: { fontSize: 11, fontWeight: '600', color: colors.slateMuted },
  finVal: { fontSize: 16, fontWeight: '700', color: colors.ink, marginTop: 2 },
  paidAllBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.paidBg,
    borderWidth: 1,
    borderColor: colors.paidBorder,
    borderRadius: radius.md,
    padding: 12,
    marginTop: 14,
  },
  paidAllText: { fontSize: 13, fontWeight: '600', color: colors.paid, flex: 1 },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
    gap: 10,
  },
  rowTitle: { fontSize: 13.5, fontWeight: '600', color: colors.ink },
  rowSub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  rowAmt: { fontSize: 14, fontWeight: '700', color: colors.ink },
  emptyTxt: { fontSize: 13, color: colors.slateMuted, paddingVertical: 8 },
});
