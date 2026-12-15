import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type Href, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type {
  BatchItem,
  BatchStudentItem,
  BatchStudentsPageResponse,
  WithdrawStudentResponse,
} from '@/types/api';
import { formatDate, formatINR, formatStudentType } from '@/utils/format';
import { formatStudentReference } from '@/utils/studentReference';

interface BatchDetailResponse extends BatchItem {
  students: BatchStudentItem[];
}

function normalizeSearchInput(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

export default function BatchDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const isAdmin = useAuthStore((s) => s.isAdmin);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [menuStudent, setMenuStudent] = useState<BatchStudentItem | null>(null);
  const [withdrawTarget, setWithdrawTarget] = useState<BatchStudentItem | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');
  const [withdrawError, setWithdrawError] = useState<string | null>(null);

  const normalizedSearch = useMemo(() => normalizeSearchInput(searchInput), [searchInput]);

  useEffect(() => {
    if (!normalizedSearch) return;
    const timer = setTimeout(() => {
      setDebouncedSearch(normalizedSearch);
    }, 280);
    return () => clearTimeout(timer);
  }, [normalizedSearch]);

  const handleSearchChange = (text: string) => {
    setSearchInput(text);
    if (!normalizeSearchInput(text)) {
      setDebouncedSearch('');
    }
  };

  const detailQuery = useQuery({
    queryKey: ['batch', id],
    queryFn: () =>
      apiRequest<BatchDetailResponse>(`/api/academics/batches/${id}`, {
        params: { includeStudents: 'false' },
      }),
    enabled: Boolean(id),
  });

  const studentsQuery = useInfiniteQuery({
    queryKey: ['batch', id, 'students', debouncedSearch],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      apiRequest<BatchStudentsPageResponse>(`/api/academics/batches/${id}/students`, {
        params: {
          search: debouncedSearch || undefined,
          page: pageParam,
          limit: 20,
        },
      }),
    getNextPageParam: (lastPage) =>
      lastPage.pagination.page < lastPage.pagination.totalPages
        ? lastPage.pagination.page + 1
        : undefined,
    enabled: Boolean(id) && Boolean(detailQuery.data),
  });

  useFocusEffect(
    useCallback(() => {
      if (id) {
        void queryClient.invalidateQueries({ queryKey: ['batch', id] });
        void queryClient.invalidateQueries({ queryKey: ['batch', id, 'students'] });
      }
    }, [id, queryClient])
  );

  const archiveMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/academics/batches/${id}/archive`, {
        method: 'PATCH',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['batch', id] });
      void queryClient.invalidateQueries({ queryKey: ['batches'] });
      Alert.alert('Updated', 'Batch archival status updated safely.');
    },
    onError: (err) => {
      Alert.alert('Action Failed', err instanceof ApiError ? err.message : 'Unable to archive batch');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ deleted: boolean }>(`/api/academics/batches/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      const deletedName = detailQuery.data?.name || 'Batch';
      void queryClient.invalidateQueries({ queryKey: ['batches'] });
      void queryClient.invalidateQueries({ queryKey: ['branches'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.removeQueries({ queryKey: ['batch', id] });
      Alert.alert('Batch Deleted', `"${deletedName}" has been permanently deleted.`, [
        { text: 'OK', onPress: () => router.back() },
      ]);
    },
    onError: (err) => {
      const message =
        err instanceof ApiError
          ? err.message
          : 'Unable to delete batch. Please deactivate or archive it instead.';
      const archived = Boolean(detailQuery.data?.isArchived);
      Alert.alert(
        'Cannot Delete Batch',
        message,
        archived
          ? [{ text: 'OK' }]
          : [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Archive Batch Instead', onPress: () => archiveMutation.mutate() },
            ]
      );
    },
  });

  const withdrawMutation = useMutation({
    mutationFn: (student: BatchStudentItem) =>
      apiRequest<WithdrawStudentResponse>(
        `/api/academics/batches/${id}/students/${student.id}/withdraw`,
        {
          method: 'POST',
          body: JSON.stringify({
            reason: withdrawReason.trim() || undefined,
          }),
        }
      ),
    onSuccess: async (res) => {
      const targetId = res.student.id;
      setWithdrawTarget(null);
      setWithdrawReason('');
      setWithdrawError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['batch', id] }),
        queryClient.invalidateQueries({ queryKey: ['batch', id, 'students'] }),
        queryClient.invalidateQueries({ queryKey: ['batches'] }),
        queryClient.invalidateQueries({ queryKey: ['batch-summary'] }),
        queryClient.invalidateQueries({ queryKey: ['students'] }),
        queryClient.invalidateQueries({ queryKey: ['student', targetId] }),
        queryClient.invalidateQueries({ queryKey: ['fee-assignments'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
        queryClient.invalidateQueries({ queryKey: ['branches'] }),
      ]);
      const cancelledText =
        res.financialSummary.cancelledUnpaidAmount > 0
          ? ` Unpaid dues of ${formatINR(res.financialSummary.cancelledUnpaidAmount)} were excluded from active totals.`
          : '';
      const paidText =
        res.financialSummary.preservedPaidAmount > 0
          ? ` Paid amount ${formatINR(res.financialSummary.preservedPaidAmount)} and ${res.financialSummary.preservedReceiptCount} receipt(s) remain preserved.`
          : ' Historical payment & receipt records remain preserved.';
      Alert.alert(
        'Student Withdrawn',
        `${res.student.fullName} has been removed from ${res.batch.name}.${cancelledText}${paidText}`
      );
    },
    onError: (err) => {
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Unable to withdraw student right now. Please try again.';
      setWithdrawError(msg);
      Alert.alert('Withdrawal Failed', msg);
    },
  });

  const students = useMemo(() => {
    const rows = studentsQuery.data?.pages.flatMap((page) => page.data) ?? [];
    const seen = new Set<string>();
    const unique: BatchStudentItem[] = [];
    for (const row of rows) {
      if (!seen.has(row.id)) {
        seen.add(row.id);
        unique.push(row);
      }
    }
    return unique;
  }, [studentsQuery.data]);

  const totalMatchingStudents =
    studentsQuery.data?.pages[0]?.pagination.total ?? detailQuery.data?.financials?.activeStudentCount ?? 0;

  if (detailQuery.isLoading) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Batch Details" showBack />
        <LoadingState />
      </View>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Batch Details" showBack />
        <ErrorState
          message={detailQuery.error instanceof Error ? detailQuery.error.message : undefined}
          onRetry={() => void detailQuery.refetch()}
        />
      </View>
    );
  }

  const b = detailQuery.data;
  const activeCount = b.financials?.activeStudentCount ?? b.financials?.studentCount ?? 0;
  const canWithdrawInBatch =
    isAdmin() &&
    (user?.roleType === 'SUPER_ADMIN' || !user?.branch?.id || user.branch.id === b.branchId);
  const isSearchingPending =
    normalizedSearch !== debouncedSearch ||
    (studentsQuery.isFetching && !studentsQuery.isFetchingNextPage && students.length === 0);

  const confirmArchive = () => {
    Alert.alert(
      b.isArchived ? 'Restore Batch?' : 'Archive Batch?',
      b.isArchived
        ? 'Restoring makes this batch active for new admissions.'
        : 'Historical student and financial records are preserved safely.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: b.isArchived ? 'Restore' : 'Archive', onPress: () => archiveMutation.mutate() },
      ]
    );
  };

  const confirmDelete = () => {
    Alert.alert(
      'Delete Batch?',
      `Are you sure you want to permanently delete "${b.name}"?\n\nOnly empty batches with no students, fee assignments, payments, or receipts can be deleted.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => deleteMutation.mutate() },
      ]
    );
  };

  const openWithdrawConfirmation = (st: BatchStudentItem) => {
    setMenuStudent(null);
    setWithdrawError(null);
    setWithdrawReason('');
    setWithdrawTarget(st);
  };

  const handleRefresh = () => {
    void detailQuery.refetch();
    void studentsQuery.refetch();
  };

  const getStudentRefText = (st: BatchStudentItem) =>
    st.studentReference ||
    formatStudentReference({
      batchCode: b.code,
      batchName: b.name,
      branchName: b.branch?.name,
      rollNumber: st.rollNumber,
      studentCode: st.studentCode,
    });

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={b.name}
        subtitle={`${b.code} • ${b.branch.name}`}
        showBack
        rightSlot={
          hasPermission('canManageBatches') ? (
            <Pressable
              onPress={() =>
                router.push({ pathname: '/(tabs)/batches/new', params: { editId: b.id } })
              }
              style={styles.iconBtn}
            >
              <Ionicons name="create-outline" size={18} color={colors.primary} />
            </Pressable>
          ) : null
        }
      />

      <FlatList
        data={studentsQuery.isError ? [] : students}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        removeClippedSubviews={false}
        refreshControl={
          <RefreshControl
            refreshing={
              (detailQuery.isRefetching || studentsQuery.isRefetching) &&
              !studentsQuery.isFetchingNextPage
            }
            onRefresh={handleRefresh}
            tintColor={colors.primary}
          />
        }
        onEndReached={() => {
          if (
            normalizedSearch === debouncedSearch &&
            studentsQuery.hasNextPage &&
            !studentsQuery.isFetchingNextPage
          ) {
            void studentsQuery.fetchNextPage();
          }
        }}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          <View>
            <EditorialCard accent="primary" style={styles.card}>
              <View style={styles.topRow}>
                <StatusBadge label={b.isArchived ? 'ARCHIVED' : 'ACTIVE'} />
                <Text style={styles.yearText}>{b.branch.name}</Text>
              </View>

              <View style={styles.finGrid}>
                <View style={styles.finCell}>
                  <Text style={styles.finLabel}>Total Payable</Text>
                  <Text style={[styles.finVal, typography.tabular]}>
                    {formatINR(b.financials?.totalPayable ?? 0)}
                  </Text>
                </View>
                <View style={styles.finCell}>
                  <Text style={styles.finLabel}>Collected</Text>
                  <Text style={[styles.finVal, typography.tabular, { color: colors.paid }]}>
                    {formatINR(b.financials?.totalCollected ?? 0)}
                  </Text>
                </View>
                <View style={styles.finCell}>
                  <Text style={styles.finLabel}>Pending</Text>
                  <Text style={[styles.finVal, typography.tabular, { color: colors.overdue }]}>
                    {formatINR(b.financials?.totalPending ?? 0)}
                  </Text>
                </View>
              </View>

              <View style={styles.infoList}>
                <Text style={styles.infoLine}>Timing: {b.timing}</Text>
                <Text style={styles.infoLine}>
                  Enrollment: {activeCount} / {b.capacity} active • Default Fee: {formatINR(b.defaultFee)}
                </Text>
                {b.startDate || b.endDate ? (
                  <Text style={styles.infoLine}>
                    Duration: {formatDate(b.startDate)} – {formatDate(b.endDate)}
                  </Text>
                ) : null}
              </View>

              <View style={styles.actionsStack}>
                {hasPermission('canImportExcel') && !b.isArchived ? (
                  <Button
                    title="Import Students from Excel / CSV"
                    icon={<Ionicons name="cloud-upload-outline" size={18} color={colors.white} />}
                    onPress={() =>
                      router.push({
                        pathname: '/(tabs)/batches/import',
                        params: { batchId: b.id },
                      } as unknown as Href)
                    }
                  />
                ) : null}
                {hasPermission('canManageBatches') ? (
                  <Button
                    title={b.isArchived ? 'Restore Batch' : 'Archive Batch Safely'}
                    variant="secondary"
                    compact
                    loading={archiveMutation.isPending}
                    onPress={confirmArchive}
                  />
                ) : null}
                {isAdmin() ? (
                  <Button
                    title="Delete Batch"
                    variant="danger"
                    compact
                    loading={deleteMutation.isPending}
                    icon={<Ionicons name="trash-outline" size={16} color={colors.white} />}
                    onPress={confirmDelete}
                  />
                ) : null}
              </View>
            </EditorialCard>

            {/* Assigned Staff */}
            <EditorialCard style={styles.card}>
              <Text style={styles.sectionTitle}>Assigned Staff ({b.assignedStaff?.length ?? 0})</Text>
              {!b.assignedStaff?.length ? (
                <Text style={styles.muted}>No faculty assigned to this batch yet.</Text>
              ) : (
                b.assignedStaff.map((st) => (
                  <View key={st.teacherId} style={styles.staffRow}>
                    <Text style={styles.rowTitle}>{st.fullName}</Text>
                    <Text style={styles.rowSub}>{st.subject || 'Faculty'}</Text>
                  </View>
                ))
              )}
            </EditorialCard>

            {/* Enrolled Students Header + Search Bar */}
            <EditorialCard style={styles.studentsHeaderCard}>
              <View style={styles.studentsHeaderTop}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.sectionTitleNoMargin}>
                    Enrolled Students ({totalMatchingStudents})
                  </Text>
                  <Text style={styles.studentsSub}>
                    Active batch register • Search name, roll no, reference, or mobile
                  </Text>
                </View>
              </View>

              <View style={styles.searchBox}>
                <Ionicons name="search-outline" size={18} color={colors.slateMuted} />
                <TextInput
                  value={searchInput}
                  onChangeText={handleSearchChange}
                  placeholder="Search name, roll no, Student Ref, mobile…"
                  placeholderTextColor={colors.slateLight}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="search"
                  style={styles.searchInput}
                />
                {searchInput.length > 0 ? (
                  <Pressable
                    onPress={() => {
                      setSearchInput('');
                      setDebouncedSearch('');
                    }}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Clear student search"
                  >
                    <Ionicons name="close-circle" size={19} color={colors.slateLight} />
                  </Pressable>
                ) : null}
              </View>

              {debouncedSearch ? (
                <Text style={styles.searchMeta}>
                  {students.length > 0
                    ? `Showing ${students.length} of ${totalMatchingStudents} matching student(s)`
                    : isSearchingPending
                    ? 'Searching batch students…'
                    : 'No matching students found in this batch'}
                </Text>
              ) : students.length > 0 ? (
                <Text style={styles.searchMeta}>
                  Showing {students.length} of {totalMatchingStudents} active enrolled student(s)
                </Text>
              ) : null}
            </EditorialCard>
          </View>
        }
        renderItem={({ item: st }) => (
          <View style={styles.studentCardRow}>
            <Pressable
              onPress={() => router.push(`/(tabs)/students/${st.id}`)}
              style={styles.studentRowMain}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.rollCode}>
                  {st.rollNumber ? `Roll No: ${st.rollNumber} • ` : ''}
                  {formatStudentType(st.studentType)}
                </Text>
                <Text style={styles.rowTitle}>{st.fullName}</Text>
                <Text style={styles.rowSub}>
                  {getStudentRefText(st)} • {st.mobile}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Text
                  style={[
                    styles.dueAmt,
                    typography.tabular,
                    { color: st.feeSummary.remainingAmount > 0 ? colors.overdue : colors.paid },
                  ]}
                >
                  {st.feeSummary.remainingAmount > 0
                    ? `Due ${formatINR(st.feeSummary.remainingAmount)}`
                    : 'Paid'}
                </Text>
                <StatusBadge label={st.feeSummary.status} />
              </View>
            </Pressable>

            {canWithdrawInBatch ? (
              <Pressable
                onPress={() => setMenuStudent(st)}
                hitSlop={8}
                style={styles.rowMenuBtn}
                accessibilityRole="button"
                accessibilityLabel={`Actions for ${st.fullName}`}
              >
                <Ionicons name="ellipsis-vertical" size={18} color={colors.slate} />
              </Pressable>
            ) : null}
          </View>
        )}
        ListEmptyComponent={
          studentsQuery.isError ? (
            <EditorialCard style={styles.stateCard}>
              <ErrorState
                message={
                  studentsQuery.error instanceof Error
                    ? studentsQuery.error.message
                    : 'Unable to load enrolled students.'
                }
                onRetry={() => void studentsQuery.refetch()}
              />
            </EditorialCard>
          ) : studentsQuery.isLoading || isSearchingPending ? (
            <EditorialCard style={styles.stateCard}>
              <View style={styles.inlineLoading}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={styles.inlineLoadingText}>Searching batch students…</Text>
              </View>
            </EditorialCard>
          ) : (
            <EditorialCard style={styles.stateCard}>
              <EmptyState
                icon="people-outline"
                title={normalizedSearch ? 'No matching students' : 'No enrolled students'}
                description={
                  normalizedSearch
                    ? `No active student in ${b.name} matched "${normalizedSearch}".`
                    : 'No active students are currently enrolled in this batch.'
                }
                actionLabel={normalizedSearch ? 'Clear Search' : undefined}
                onAction={
                  normalizedSearch
                    ? () => {
                        setSearchInput('');
                        setDebouncedSearch('');
                      }
                    : undefined
                }
              />
            </EditorialCard>
          )
        }
        ListFooterComponent={
          studentsQuery.isFetchingNextPage ? (
            <View style={styles.footerLoader}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={styles.footerLoaderText}>Loading more students…</Text>
            </View>
          ) : studentsQuery.hasNextPage ? (
            <Button
              title="Load More Students"
              variant="secondary"
              compact
              onPress={() => void studentsQuery.fetchNextPage()}
              style={{ marginTop: 10 }}
            />
          ) : undefined
        }
      />

      {/* Row Action Menu Modal (Admin) */}
      <Modal
        visible={Boolean(menuStudent)}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuStudent(null)}
      >
        <Pressable style={styles.backdrop} onPress={() => setMenuStudent(null)}>
          <Pressable style={styles.menuSheet} onPress={() => undefined}>
            {menuStudent ? (
              <>
                <View style={styles.menuHeader}>
                  <Text style={styles.menuTitle}>{menuStudent.fullName}</Text>
                  <Text style={styles.menuSub}>
                    {menuStudent.rollNumber ? `Roll ${menuStudent.rollNumber} • ` : ''}
                    {getStudentRefText(menuStudent)}
                  </Text>
                </View>

                <Pressable
                  onPress={() => {
                    const targetId = menuStudent.id;
                    setMenuStudent(null);
                    router.push(`/(tabs)/students/${targetId}`);
                  }}
                  style={styles.menuAction}
                >
                  <Ionicons name="person-outline" size={18} color={colors.primaryDark} />
                  <Text style={styles.menuActionText}>View Profile & Payment Receipts</Text>
                </Pressable>

                <Pressable
                  onPress={() => openWithdrawConfirmation(menuStudent)}
                  style={[styles.menuAction, styles.menuActionDanger]}
                >
                  <Ionicons name="person-remove-outline" size={18} color={colors.overdue} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.menuDangerText}>Remove / Withdraw Student</Text>
                    <Text style={styles.menuDangerSub}>
                      Withdraw from active batch & close unpaid dues
                    </Text>
                  </View>
                </Pressable>

                <Button
                  title="Cancel"
                  variant="secondary"
                  compact
                  onPress={() => setMenuStudent(null)}
                  style={{ marginTop: 6 }}
                />
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Safe Withdrawal Confirmation Dialog */}
      <Modal
        visible={Boolean(withdrawTarget)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!withdrawMutation.isPending) setWithdrawTarget(null);
        }}
      >
        <KeyboardAvoidingView
          style={styles.modalRoot}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <Pressable
            style={styles.backdrop}
            onPress={() => {
              if (!withdrawMutation.isPending) setWithdrawTarget(null);
            }}
          >
            <Pressable style={styles.confirmCard} onPress={() => undefined}>
              {withdrawTarget ? (
                <>
                  <View style={styles.confirmHeader}>
                    <View style={styles.confirmIconWrap}>
                      <Ionicons name="warning-outline" size={22} color={colors.overdue} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.confirmTitle}>Withdraw Student from Batch?</Text>
                      <Text style={styles.confirmSubtitle}>
                        Safe soft-withdrawal with full receipt preservation
                      </Text>
                    </View>
                  </View>

                  <View style={styles.confirmMetaBox}>
                    <View style={styles.confirmMetaRow}>
                      <Text style={styles.confirmMetaLabel}>Student Name</Text>
                      <Text style={styles.confirmMetaVal}>{withdrawTarget.fullName}</Text>
                    </View>
                    <View style={styles.confirmMetaRow}>
                      <Text style={styles.confirmMetaLabel}>Roll Number</Text>
                      <Text style={styles.confirmMetaVal}>
                        {withdrawTarget.rollNumber || 'Not Assigned'}
                      </Text>
                    </View>
                    <View style={styles.confirmMetaRow}>
                      <Text style={styles.confirmMetaLabel}>Student Ref</Text>
                      <Text style={styles.confirmMetaVal}>{getStudentRefText(withdrawTarget)}</Text>
                    </View>
                    <View style={styles.confirmMetaRow}>
                      <Text style={styles.confirmMetaLabel}>Batch</Text>
                      <Text style={styles.confirmMetaVal}>{b.name}</Text>
                    </View>
                    <View style={styles.confirmMetaRow}>
                      <Text style={styles.confirmMetaLabel}>Paid (Preserved)</Text>
                      <Text style={[styles.confirmMetaVal, { color: colors.paid }]}>
                        {formatINR(withdrawTarget.feeSummary.paidAmount)}
                      </Text>
                    </View>
                    <View style={styles.confirmMetaRow}>
                      <Text style={styles.confirmMetaLabel}>Unpaid Dues</Text>
                      <Text style={[styles.confirmMetaVal, { color: colors.overdue }]}>
                        {formatINR(withdrawTarget.feeSummary.remainingAmount)}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.confirmNoticeBox}>
                    <Text style={styles.confirmNoticeText}>
                      Withdrawing will remove {withdrawTarget.fullName} from the active batch
                      register and exclude remaining unpaid dues from active collection totals.
                      Existing payments, receipt numbers, and payment dates remain permanently
                      preserved.
                    </Text>
                  </View>

                  <Text style={styles.reasonLabel}>Withdrawal Reason (Optional)</Text>
                  <TextInput
                    value={withdrawReason}
                    onChangeText={setWithdrawReason}
                    placeholder="e.g. Discontinued coaching / Relocated"
                    placeholderTextColor={colors.slateLight}
                    multiline
                    maxLength={500}
                    editable={!withdrawMutation.isPending}
                    style={styles.reasonInput}
                  />

                  {withdrawError ? (
                    <View style={styles.withdrawErrBox}>
                      <Text style={styles.withdrawErrText}>{withdrawError}</Text>
                    </View>
                  ) : null}

                  <View style={styles.confirmBtns}>
                    <Button
                      title="Cancel"
                      variant="secondary"
                      compact
                      disabled={withdrawMutation.isPending}
                      onPress={() => setWithdrawTarget(null)}
                      style={{ flex: 1 }}
                    />
                    <Button
                      title="Remove Student"
                      variant="danger"
                      compact
                      loading={withdrawMutation.isPending}
                      onPress={() => {
                        setWithdrawError(null);
                        withdrawMutation.mutate(withdrawTarget);
                      }}
                      style={{ flex: 1 }}
                    />
                  </View>
                </>
              ) : null}
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 36 },
  card: { marginBottom: spacing.base },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  yearText: { fontSize: 12, fontWeight: '600', color: colors.slate },
  finGrid: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  finCell: { flex: 1 },
  finLabel: { fontSize: 11.5, color: colors.slateMuted },
  finVal: { fontSize: 15.5, fontWeight: '700', color: colors.ink, marginTop: 2 },
  infoList: { marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.surfaceAlt, gap: 4 },
  infoLine: { fontSize: 12.5, color: colors.slate },
  actionsStack: { marginTop: 14, gap: 10 },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.primary, marginBottom: 8 },
  sectionTitleNoMargin: { fontSize: 15, fontWeight: '700', color: colors.primary },
  studentsSub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  muted: { fontSize: 13, color: colors.slateMuted },
  staffRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
    gap: 10,
  },
  studentsHeaderCard: { marginBottom: 10, gap: 10 },
  studentsHeaderTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingHorizontal: 11,
    minHeight: 42,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 13.5, color: colors.ink, paddingVertical: 6 },
  searchMeta: { fontSize: 12, color: colors.slateMuted, fontWeight: '500' },
  studentCardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 11,
    marginBottom: 8,
    gap: 8,
  },
  studentRowMain: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  rowMenuBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rollCode: { fontSize: 11.5, fontWeight: '700', color: colors.accentDark, marginBottom: 2 },
  rowTitle: { fontSize: 14, fontWeight: '600', color: colors.ink },
  rowSub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  dueAmt: { fontSize: 13.5, fontWeight: '700' },
  stateCard: { marginTop: 2 },
  inlineLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 16,
  },
  inlineLoadingText: { fontSize: 13, color: colors.slateMuted, fontWeight: '500' },
  footerLoader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
  },
  footerLoaderText: { fontSize: 12.5, color: colors.slateMuted },
  modalRoot: { flex: 1 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    padding: spacing.base,
  },
  menuSheet: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.base,
    gap: 8,
  },
  menuHeader: {
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceAlt,
  },
  menuTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  menuSub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  menuAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceAlt,
  },
  menuActionDanger: {
    backgroundColor: colors.overdueBg,
    borderWidth: 1,
    borderColor: colors.overdueBorder,
  },
  menuActionText: { fontSize: 13.5, fontWeight: '600', color: colors.primaryDark },
  menuDangerText: { fontSize: 13.5, fontWeight: '700', color: colors.overdue },
  menuDangerSub: { fontSize: 11.5, color: colors.slateMuted, marginTop: 1 },
  confirmCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: 12,
  },
  confirmHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  confirmIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: colors.overdueBg,
    borderWidth: 1,
    borderColor: colors.overdueBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmTitle: { fontSize: 16, fontWeight: '700', color: colors.ink },
  confirmSubtitle: { fontSize: 12, color: colors.slateMuted, marginTop: 1 },
  confirmMetaBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: 12,
    gap: 6,
  },
  confirmMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
  },
  confirmMetaLabel: { fontSize: 12, color: colors.slateMuted },
  confirmMetaVal: { fontSize: 12.5, fontWeight: '700', color: colors.ink, flex: 1, textAlign: 'right' },
  confirmNoticeBox: {
    backgroundColor: colors.overdueBg,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.overdueBorder,
    padding: 10,
  },
  confirmNoticeText: { fontSize: 12, color: colors.ink, lineHeight: 17 },
  reasonLabel: { fontSize: 12.5, fontWeight: '600', color: colors.slate },
  reasonInput: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bg,
    borderRadius: radius.md,
    paddingHorizontal: 11,
    paddingVertical: 8,
    minHeight: 58,
    fontSize: 13,
    color: colors.ink,
    textAlignVertical: 'top',
  },
  withdrawErrBox: {
    backgroundColor: colors.overdueBg,
    borderColor: colors.overdueBorder,
    borderWidth: 1,
    borderRadius: radius.sm,
    padding: 9,
  },
  withdrawErrText: { fontSize: 12, color: colors.overdue, fontWeight: '600' },
  confirmBtns: { flexDirection: 'row', gap: 10, marginTop: 2 },
});
