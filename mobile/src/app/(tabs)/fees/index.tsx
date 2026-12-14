import React, { useCallback, useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import {
  Alert,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ApiError, apiRequest } from '@/api/client';
import {
  countActiveFeesFilters,
  EMPTY_FEES_FILTERS,
  FeesFilterModal,
  type FeesFilterState,
} from '@/components/fees/FeesFilterModal';
import { StudentFeePortal } from '@/components/fees/StudentFeePortal';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { FormField } from '@/components/ui/FormField';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type {
  AcademicYearItem,
  BatchItem,
  BranchItem,
  ClassItem,
  FeeAssignmentItem,
  PaymentItem,
  ReceiptItem,
  StudentListItem,
} from '@/types/api';
import { formatDate, formatINR, formatPaymentMethod, formatStudentType } from '@/utils/format';
import { getStudentDisplayReference } from '@/utils/studentReference';

type FeeTab = 'dues' | 'payments' | 'receipts';

export default function FeesScreen() {
  const queryClient = useQueryClient();
  const { user, hasPermission, isAdmin } = useAuthStore();
  const isStudentOrParent = user?.roleType === 'STUDENT' || user?.roleType === 'PARENT';
  const [activeTab, setActiveTab] = useState<FeeTab>('dues');

  useFocusEffect(
    useCallback(() => {
      if (user && !isStudentOrParent) {
        void queryClient.invalidateQueries({ queryKey: ['fee-assignments'] });
        void queryClient.invalidateQueries({ queryKey: ['payments'] });
        void queryClient.invalidateQueries({ queryKey: ['receipts'] });
      }
    }, [queryClient, user, isStudentOrParent])
  );
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const lockedBranchId =
    user && user.roleType !== 'SUPER_ADMIN' && user.branch?.id ? user.branch.id : null;
  const [filters, setFilters] = useState<FeesFilterState>({
    ...EMPTY_FEES_FILTERS,
    branchId: lockedBranchId || 'ALL',
  });
  const [filterModalOpen, setFilterModalOpen] = useState(false);

  const [refundTarget, setRefundTarget] = useState<PaymentItem | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');

  const branchesQuery = useQuery({
    queryKey: ['branches', 'fees-filter'],
    queryFn: () => apiRequest<BranchItem[]>('/api/branches'),
    enabled: !isStudentOrParent,
  });

  const academicYearsQuery = useQuery({
    queryKey: ['academic-years', 'fees-filter'],
    queryFn: () => apiRequest<AcademicYearItem[]>('/api/academics/academic-years'),
    enabled: !isStudentOrParent,
  });

  const classesQuery = useQuery({
    queryKey: ['classes', 'fees-filter'],
    queryFn: () => apiRequest<ClassItem[]>('/api/academics/classes'),
    enabled: !isStudentOrParent,
  });

  const batchesQuery = useQuery({
    queryKey: ['batches', 'fees-filter'],
    queryFn: () => apiRequest<BatchItem[]>('/api/academics/batches'),
    enabled: !isStudentOrParent,
  });

  const studentsPickerQuery = useQuery({
    queryKey: ['students', 'fees-filter-picker'],
    queryFn: () =>
      apiRequest<{ data: StudentListItem[] }>('/api/students', {
        params: { limit: 100 },
      }),
    enabled: !isStudentOrParent && hasPermission('canViewStudents'),
  });

  const effectiveStatusFilter =
    filters.status !== 'ALL' ? filters.status : statusFilter;

  const activeFilterCount = useMemo(
    () => countActiveFeesFilters(filters),
    [filters]
  );

  const sharedFilterParams = useMemo(
    () => ({
      branchId: filters.branchId !== 'ALL' ? filters.branchId : undefined,
      academicYearId: filters.academicYearId !== 'ALL' ? filters.academicYearId : undefined,
      classId: filters.classId !== 'ALL' ? filters.classId : undefined,
      batchId: filters.batchId !== 'ALL' ? filters.batchId : undefined,
      studentId: filters.studentId !== 'ALL' ? filters.studentId : undefined,
      studentType: filters.studentType !== 'ALL' ? filters.studentType : undefined,
      paymentMethod: filters.paymentMode !== 'ALL' ? filters.paymentMode : undefined,
    }),
    [filters]
  );

  const assignmentsQuery = useQuery({
    queryKey: ['fee-assignments', { search, effectiveStatusFilter, sharedFilterParams }],
    queryFn: () =>
      apiRequest<FeeAssignmentItem[]>('/api/fees/assignments', {
        params: {
          search: search.trim() || undefined,
          status: effectiveStatusFilter,
          ...sharedFilterParams,
        },
      }),
    enabled: !isStudentOrParent && activeTab === 'dues' && hasPermission('canCollectFees'),
  });

  const paymentsQuery = useQuery({
    queryKey: ['payments', { search, sharedFilterParams, status: filters.status }],
    queryFn: () =>
      apiRequest<PaymentItem[]>('/api/payments', {
        params: {
          search: search.trim() || undefined,
          ...sharedFilterParams,
          ...(filters.paymentMode !== 'ALL' ? { method: filters.paymentMode } : {}),
        },
      }),
    enabled: activeTab === 'payments',
  });

  const receiptsQuery = useQuery({
    queryKey: ['receipts', { search, sharedFilterParams, status: filters.status }],
    queryFn: () =>
      apiRequest<ReceiptItem[]>('/api/receipts', {
        params: {
          search: search.trim() || undefined,
          ...sharedFilterParams,
          ...(filters.status !== 'ALL' ? { status: filters.status } : {}),
        },
      }),
    enabled: activeTab === 'receipts',
  });

  const refundMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/payments/refund', {
        method: 'POST',
        body: JSON.stringify({
          originalPaymentId: refundTarget!.id,
          refundAmount: Number(refundAmount),
          reason: refundReason.trim(),
        }),
      }),
    onSuccess: () => {
      setRefundTarget(null);
      setRefundAmount('');
      setRefundReason('');
      void queryClient.invalidateQueries({ queryKey: ['payments'] });
      void queryClient.invalidateQueries({ queryKey: ['fee-assignments'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      Alert.alert('Refund Recorded', 'Auditable refund entry created and fee ledger updated.');
    },
    onError: (err) => {
      Alert.alert('Refund Failed', err instanceof ApiError ? err.message : 'Unable to process refund');
    },
  });

  const activeDataCount = useMemo(() => {
    if (activeTab === 'dues') return assignmentsQuery.data?.length ?? 0;
    if (activeTab === 'payments') return paymentsQuery.data?.length ?? 0;
    return receiptsQuery.data?.length ?? 0;
  }, [activeTab, assignmentsQuery.data, paymentsQuery.data, receiptsQuery.data]);

  const activeChips = useMemo(() => {
    const chips: { key: keyof FeesFilterState; label: string }[] = [];
    if (filters.branchId !== 'ALL' && !lockedBranchId) {
      const b = branchesQuery.data?.find((x) => x.id === filters.branchId);
      chips.push({ key: 'branchId', label: `Branch: ${b?.name || 'Selected'}` });
    }
    if (filters.academicYearId !== 'ALL') {
      const ay = academicYearsQuery.data?.find((x) => x.id === filters.academicYearId);
      chips.push({ key: 'academicYearId', label: `Year: ${ay?.name || 'Selected'}` });
    }
    if (filters.classId !== 'ALL') {
      const cl = classesQuery.data?.find((x) => x.id === filters.classId);
      chips.push({ key: 'classId', label: `Class: ${cl?.name || 'Selected'}` });
    }
    if (filters.batchId !== 'ALL') {
      const bt = batchesQuery.data?.find((x) => x.id === filters.batchId);
      chips.push({ key: 'batchId', label: `Batch: ${bt?.name || 'Selected'}` });
    }
    if (filters.studentId !== 'ALL') {
      const st = studentsPickerQuery.data?.data?.find((x) => x.id === filters.studentId);
      chips.push({ key: 'studentId', label: `Student: ${st?.fullName || 'Selected'}` });
    }
    if (filters.studentType !== 'ALL') {
      chips.push({
        key: 'studentType',
        label: filters.studentType === 'HOSTELLER' ? 'Hosteller' : 'Travelling',
      });
    }
    if (filters.status !== 'ALL') {
      chips.push({ key: 'status', label: `Status: ${filters.status}` });
    }
    if (filters.paymentMode !== 'ALL') {
      chips.push({
        key: 'paymentMode',
        label: filters.paymentMode === 'CASH' ? 'Mode: Cash' : 'Mode: Online',
      });
    }
    return chips;
  }, [
    filters,
    lockedBranchId,
    branchesQuery.data,
    academicYearsQuery.data,
    classesQuery.data,
    batchesQuery.data,
    studentsPickerQuery.data,
  ]);

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Fees & Payments"
        subtitle={`${activeDataCount} records`}
        rightSlot={
          hasPermission('canCollectFees') ? (
            <Button
              title="Collect"
              compact
              icon={<Ionicons name="add" size={16} color={colors.white} />}
              onPress={() => router.push('/(tabs)/fees/collect')}
            />
          ) : null
        }
      />

      {/* Segmented Switch */}
      <View style={styles.segmentWrap}>
        {(
          [
            { key: 'dues', label: 'Dues' },
            { key: 'payments', label: 'Payments' },
            { key: 'receipts', label: 'Receipts' },
          ] as { key: FeeTab; label: string }[]
        ).map((tab) => {
          const active = tab.key === activeTab;
          return (
            <Pressable
              key={tab.key}
              onPress={() => setActiveTab(tab.key)}
              style={[styles.segmentBtn, active && styles.segmentActive]}
            >
              <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Search + Filter Button */}
      <View style={styles.searchWrap}>
        <View style={[styles.searchBox, { flex: 1 }]}>
          <Ionicons name="search-outline" size={18} color={colors.slateMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search student, ID, receipt, batch…"
            placeholderTextColor={colors.slateLight}
            style={styles.searchInput}
          />
          {search ? (
            <Pressable onPress={() => setSearch('')} hitSlop={8}>
              <Ionicons name="close-circle" size={18} color={colors.slateLight} />
            </Pressable>
          ) : null}
        </View>
        {!isStudentOrParent ? (
          <Pressable
            onPress={() => setFilterModalOpen(true)}
            style={[
              styles.filterBtn,
              activeFilterCount > 0 && styles.filterBtnActive,
            ]}
          >
            <Ionicons
              name="options-outline"
              size={18}
              color={activeFilterCount > 0 ? colors.white : colors.primary}
            />
            <Text
              style={[
                styles.filterBtnText,
                activeFilterCount > 0 && styles.filterBtnTextActive,
              ]}
            >
              Filter{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {!isStudentOrParent && activeChips.length > 0 ? (
        <View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.activeChipsRow}
          >
            {activeChips.map((chip) => (
              <Pressable
                key={chip.key}
                onPress={() =>
                  setFilters((prev) => ({
                    ...prev,
                    [chip.key]: chip.key === 'branchId' && lockedBranchId ? lockedBranchId : 'ALL',
                  }))
                }
                style={styles.activeChip}
              >
                <Text style={styles.activeChipText}>{chip.label}</Text>
                <Ionicons name="close" size={13} color={colors.primaryDark} />
              </Pressable>
            ))}
            <Pressable
              onPress={() => {
                setFilters({ ...EMPTY_FEES_FILTERS, branchId: lockedBranchId || 'ALL' });
                setStatusFilter('ALL');
              }}
              style={styles.clearAllChip}
            >
              <Text style={styles.clearAllText}>Clear All</Text>
            </Pressable>
          </ScrollView>
        </View>
      ) : null}

      {activeTab === 'dues' ? (
        isStudentOrParent ? (
          <StudentFeePortal showBrandingHeader={false} />
        ) : (
        <View style={{ flex: 1 }}>
          <View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipsRow}
            >
              {['ALL', 'OVERDUE', 'PARTIAL', 'PENDING', 'PAID', 'REFUNDED'].map((st) => {
                const active = st === effectiveStatusFilter;
                return (
                  <Pressable
                    key={st}
                    onPress={() => {
                      setStatusFilter(st);
                      setFilters((prev) => ({
                        ...prev,
                        status:
                          st === 'PAID' || st === 'PARTIAL' || st === 'PENDING' || st === 'OVERDUE'
                            ? st
                            : 'ALL',
                      }));
                    }}
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>{st}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          {!hasPermission('canCollectFees') ? (
            <EmptyState
              icon="lock-closed-outline"
              title="Fee Collection Restricted"
              description="Ask an administrator to grant Fee Collection permission."
            />
          ) : assignmentsQuery.isLoading ? (
            <LoadingState message="Loading fee ledgers…" />
          ) : assignmentsQuery.isError ? (
            <ErrorState onRetry={() => void assignmentsQuery.refetch()} />
          ) : (
            <FlatList
              data={assignmentsQuery.data ?? []}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.list}
              refreshControl={
                <RefreshControl
                  refreshing={assignmentsQuery.isRefetching}
                  onRefresh={() => void assignmentsQuery.refetch()}
                  tintColor={colors.primary}
                />
              }
              renderItem={({ item }) => (
                <EditorialCard style={styles.itemCard}>
                  <View style={styles.rowTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.code}>
                        {item.student ? getStudentDisplayReference(item.student) : ''}
                        {item.student?.studentType
                          ? ` • ${formatStudentType(item.student.studentType)}`
                          : ''}
                      </Text>
                      <Text style={styles.name}>{item.student?.fullName}</Text>
                      <Text style={styles.sub}>
                        {item.title} • {item.student?.batch?.name}
                      </Text>
                    </View>
                    <StatusBadge label={item.status} />
                  </View>

                  <View style={styles.finRow}>
                    <View>
                      <Text style={styles.finLabel}>Payable</Text>
                      <Text style={[styles.finVal, typography.tabular]}>
                        {formatINR(item.totalPayable)}
                      </Text>
                    </View>
                    <View>
                      <Text style={styles.finLabel}>Paid</Text>
                      <Text style={[styles.finVal, typography.tabular, { color: colors.paid }]}>
                        {formatINR(item.paidAmount)}
                      </Text>
                    </View>
                    <View>
                      <Text style={styles.finLabel}>Due ({formatDate(item.dueDate)})</Text>
                      <Text
                        style={[
                          styles.finVal,
                          typography.tabular,
                          { color: Number(item.remainingAmount) > 0 ? colors.overdue : colors.paid },
                        ]}
                      >
                        {formatINR(item.remainingAmount)}
                      </Text>
                    </View>
                  </View>

                  {Number(item.remainingAmount) > 0 ? (
                    <View style={styles.cardActions}>
                      <Button
                        title="Student"
                        variant="secondary"
                        compact
                        onPress={() => router.push(`/(tabs)/students/${item.studentId}`)}
                        style={{ flex: 1 }}
                      />
                      <Button
                        title="Collect Fee"
                        compact
                        onPress={() =>
                          router.push({
                            pathname: '/(tabs)/fees/collect',
                            params: { studentId: item.studentId, assignmentId: item.id },
                          })
                        }
                        style={{ flex: 1 }}
                      />
                    </View>
                  ) : null}
                </EditorialCard>
              )}
              ListEmptyComponent={
                <EmptyState icon="wallet-outline" title="No fee ledgers match your filter" />
              }
            />
          )}
        </View>
        )
      ) : null}

      {activeTab === 'payments' ? (
        paymentsQuery.isLoading ? (
          <LoadingState message="Loading payment history…" />
        ) : paymentsQuery.isError ? (
          <ErrorState onRetry={() => void paymentsQuery.refetch()} />
        ) : (
          <FlatList
            data={paymentsQuery.data ?? []}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.list}
            refreshControl={
              <RefreshControl
                refreshing={paymentsQuery.isRefetching}
                onRefresh={() => void paymentsQuery.refetch()}
                tintColor={colors.primary}
              />
            }
            renderItem={({ item }) => (
              <EditorialCard style={styles.itemCard}>
                <View style={styles.rowTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>{item.student?.fullName || 'Student'}</Text>
                    <Text style={styles.sub}>
                      {item.student
                        ? getStudentDisplayReference({ ...item.student, branch: item.branch })
                        : ''}{' '}
                      • {formatPaymentMethod(item.paymentMethod)}
                      {item.student?.studentType
                        ? ` • ${formatStudentType(item.student.studentType)}`
                        : ''}
                    </Text>
                    <Text style={styles.sub}>
                      {formatDate(item.paymentDate)} • Ref: {item.referenceNumber || '—'}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <Text
                      style={[
                        styles.payAmt,
                        typography.tabular,
                        { color: Number(item.amount) < 0 ? colors.overdue : colors.paid },
                      ]}
                    >
                      {formatINR(item.amount)}
                    </Text>
                    <StatusBadge label={item.isRefund ? 'REFUNDED' : item.status} />
                  </View>
                </View>

                <View style={styles.cardActions}>
                  {item.receipt ? (
                    <Button
                      title={`Receipt ${item.receipt.receiptNumber}`}
                      variant="secondary"
                      compact
                      onPress={() => router.push(`/(tabs)/fees/receipts/${item.receipt!.id}`)}
                      style={{ flex: 1 }}
                    />
                  ) : null}
                  {isAdmin() &&
                  !item.isRefund &&
                  !item.isCorrection &&
                  item.status === 'VERIFIED' &&
                  Number(item.amount) > 0 ? (
                    <Button
                      title="Refund"
                      variant="danger"
                      compact
                      onPress={() => {
                        setRefundTarget(item);
                        setRefundAmount(String(item.amount));
                        setRefundReason('');
                      }}
                    />
                  ) : null}
                </View>
              </EditorialCard>
            )}
            ListEmptyComponent={<EmptyState icon="receipt-outline" title="No payments found" />}
          />
        )
      ) : null}

      {activeTab === 'receipts' ? (
        receiptsQuery.isLoading ? (
          <LoadingState message="Loading receipts…" />
        ) : receiptsQuery.isError ? (
          <ErrorState onRetry={() => void receiptsQuery.refetch()} />
        ) : (
          <FlatList
            data={receiptsQuery.data ?? []}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.list}
            refreshControl={
              <RefreshControl
                refreshing={receiptsQuery.isRefetching}
                onRefresh={() => void receiptsQuery.refetch()}
                tintColor={colors.primary}
              />
            }
            renderItem={({ item }) => (
              <Pressable onPress={() => router.push(`/(tabs)/fees/receipts/${item.id}`)}>
                <EditorialCard style={styles.itemCard}>
                  <View style={styles.rowTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.code}>{item.receiptNumber}</Text>
                      <Text style={styles.name}>{item.studentName}</Text>
                      <Text style={styles.sub}>
                        {item.studentReference ||
                          getStudentDisplayReference(
                            item.student
                              ? { ...item.student, studentCode: item.studentCode, branch: item.branch }
                              : { studentCode: item.studentCode, branch: item.branch }
                          )}{' '}
                        • {formatDate(item.paymentDate)} • {formatPaymentMethod(item.paymentMethod)}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 4 }}>
                      <Text style={[styles.payAmt, typography.tabular, { color: colors.paid }]}>
                        {formatINR(item.amountPaid)}
                      </Text>
                      <Text style={styles.sub}>Bal: {formatINR(item.remainingBalance)}</Text>
                    </View>
                  </View>
                </EditorialCard>
              </Pressable>
            )}
            ListEmptyComponent={<EmptyState icon="document-text-outline" title="No receipts issued yet" />}
          />
        )
      ) : null}

      {/* Auditable Refund Modal */}
      <Modal visible={Boolean(refundTarget)} transparent animationType="fade" onRequestClose={() => setRefundTarget(null)}>
        <Pressable style={styles.backdrop} onPress={() => setRefundTarget(null)}>
          <Pressable style={styles.modalCard} onPress={() => undefined}>
            <Text style={typography.h2}>Issue Auditable Refund</Text>
            <Text style={styles.sub}>
              Creates a signed reversal entry against {refundTarget?.referenceNumber || refundTarget?.id} without altering history.
            </Text>
            <View style={{ marginTop: 12 }}>
              <FormField label="Refund Amount (INR)" required keyboardType="numeric" value={refundAmount} onChangeText={setRefundAmount} />
              <FormField label="Reason for Refund" required value={refundReason} onChangeText={setRefundReason} placeholder="Course withdrawal / duplicate payment" />
            </View>
            <View style={styles.cardActions}>
              <Button title="Cancel" variant="secondary" compact onPress={() => setRefundTarget(null)} style={{ flex: 1 }} />
              <Button
                title="Confirm Refund"
                variant="danger"
                compact
                loading={refundMutation.isPending}
                onPress={() => {
                  if (!refundReason.trim() || Number(refundAmount) <= 0) {
                    Alert.alert('Validation', 'Enter a valid refund amount and reason.');
                    return;
                  }
                  refundMutation.mutate();
                }}
                style={{ flex: 1 }}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      <FeesFilterModal
        visible={filterModalOpen}
        onClose={() => setFilterModalOpen(false)}
        value={filters}
        onApply={(next) => {
          setFilters(next);
          setStatusFilter(next.status);
          setFilterModalOpen(false);
        }}
        onClear={() => {
          setFilters({ ...EMPTY_FEES_FILTERS, branchId: lockedBranchId || 'ALL' });
          setStatusFilter('ALL');
          setFilterModalOpen(false);
        }}
        branches={branchesQuery.data ?? []}
        academicYears={academicYearsQuery.data ?? []}
        classes={classesQuery.data ?? []}
        batches={batchesQuery.data ?? []}
        students={studentsPickerQuery.data?.data ?? []}
        lockedBranchId={lockedBranchId}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  segmentWrap: {
    flexDirection: 'row',
    marginHorizontal: spacing.base,
    marginTop: spacing.md,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: 4,
    gap: 4,
  },
  segmentBtn: { flex: 1, paddingVertical: 8, borderRadius: radius.sm, alignItems: 'center' },
  segmentActive: { backgroundColor: colors.surface },
  segmentText: { fontSize: 13, fontWeight: '600', color: colors.slateMuted },
  segmentTextActive: { color: colors.primary, fontWeight: '700' },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.md,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    minHeight: 44,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 13.5, color: colors.ink },
  filterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    backgroundColor: colors.surface,
  },
  filterBtnActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  filterBtnText: { fontSize: 13, fontWeight: '700', color: colors.primary },
  filterBtnTextActive: { color: colors.white },
  activeChipsRow: {
    paddingHorizontal: spacing.base,
    paddingTop: 8,
    gap: 6,
  },
  activeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.sm,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
  },
  activeChipText: { fontSize: 11.5, fontWeight: '600', color: colors.primaryDark },
  clearAllChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.sm,
    backgroundColor: colors.overdueBg,
    borderWidth: 1,
    borderColor: colors.overdueBorder,
  },
  clearAllText: { fontSize: 11.5, fontWeight: '700', color: colors.overdue },
  chipsRow: { paddingHorizontal: spacing.base, paddingVertical: 10, gap: 8 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 11.5, fontWeight: '600', color: colors.slate },
  chipTextActive: { color: colors.white },
  list: { padding: spacing.base, gap: 10, flexGrow: 1 },
  itemCard: { padding: 14 },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  code: { fontSize: 11.5, fontWeight: '700', color: colors.accentDark },
  name: { fontSize: 15, fontWeight: '700', color: colors.ink, marginTop: 2 },
  sub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  finRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
  },
  finLabel: { fontSize: 11, color: colors.slateMuted },
  finVal: { fontSize: 13.5, fontWeight: '700', color: colors.ink, marginTop: 2 },
  payAmt: { fontSize: 15, fontWeight: '700' },
  cardActions: { flexDirection: 'row', gap: 8, marginTop: 12 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.45)',
    justifyContent: 'center',
    padding: spacing.base,
  },
  modalCard: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg },
});
