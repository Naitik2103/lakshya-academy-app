import React, { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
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
  ArchiveListResponse,
  ArchiveSource,
  ArchivedBatchRecord,
  ArchivedBranchRecord,
  ArchivedStudentRecord,
  RestoreBatchResponse,
  RestoreBranchResponse,
  RestoreStudentResponse,
} from '@/types/api';
import { invalidateArchiveLifecycleQueries } from '@/utils/batchActions';
import { formatDate, formatINR } from '@/utils/format';

type ArchiveTab = 'branches' | 'students' | 'batches';
type SourceFilter = 'ALL' | ArchiveSource;

function formatArchiveSourceLabel(source?: ArchiveSource | null): string {
  switch (source) {
    case 'BRANCH_CASCADE':
      return 'Branch Archived';
    case 'BATCH_CASCADE':
      return 'Batch Archived/Deleted';
    case 'MANUAL':
    default:
      return 'Individually Archived';
  }
}

export default function ArchiveScreen() {
  const queryClient = useQueryClient();
  const { user, isAdmin } = useAuthStore();
  const isSuperAdmin = user?.roleType === 'SUPER_ADMIN';
  const adminAllowed = isAdmin();

  const [tab, setTab] = useState<ArchiveTab>(isSuperAdmin ? 'branches' : 'students');
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('ALL');
  const [restoringKey, setRestoringKey] = useState<string | null>(null);

  const archiveQuery = useQuery({
    queryKey: ['archive', 'list'],
    queryFn: () => apiRequest<ArchiveListResponse>('/api/archive'),
    enabled: adminAllowed,
  });

  const restoreBranchMutation = useMutation({
    mutationFn: (branchId: string) =>
      apiRequest<RestoreBranchResponse>(`/api/archive/branches/${branchId}/restore`, {
        method: 'POST',
      }),
    onMutate: (id) => setRestoringKey(`branch:${id}`),
    onSettled: () => setRestoringKey(null),
    onSuccess: async (res) => {
      await invalidateArchiveLifecycleQueries(queryClient);
      Alert.alert(
        'Branch Restored',
        `${res.branch?.name ?? 'Branch'} is active again. Restored ${res.restoredBatchCount} batch(es) and ${res.restoredStudentCount} branch-archived student(s). Individually archived students remain in Archive.`
      );
    },
    onError: (err) => {
      Alert.alert(
        'Restore Failed',
        err instanceof ApiError ? err.message : 'Unable to restore branch right now.'
      );
    },
  });

  const restoreStudentMutation = useMutation({
    mutationFn: (payload: { studentId: string; enrollmentId?: string }) =>
      apiRequest<RestoreStudentResponse>(`/api/archive/students/${payload.studentId}/restore`, {
        method: 'POST',
        body: JSON.stringify(payload.enrollmentId ? { enrollmentId: payload.enrollmentId } : {}),
      }),
    onMutate: (payload) => setRestoringKey(`student:${payload.enrollmentId || payload.studentId}`),
    onSettled: () => setRestoringKey(null),
    onSuccess: async (res) => {
      await invalidateArchiveLifecycleQueries(queryClient, {
        studentId: res.student?.id,
      });
      Alert.alert(
        'Student Restored',
        `${res.student?.fullName ?? 'Student'} (${res.studentReference}) has been restored to active status.`
      );
    },
    onError: (err) => {
      Alert.alert(
        'Cannot Restore Student',
        err instanceof ApiError ? err.message : 'Unable to restore student right now.'
      );
    },
  });

  const restoreBatchMutation = useMutation({
    mutationFn: (batchId: string) =>
      apiRequest<RestoreBatchResponse>(`/api/archive/batches/${batchId}/restore`, {
        method: 'POST',
      }),
    onMutate: (id) => setRestoringKey(`batch:${id}`),
    onSettled: () => setRestoringKey(null),
    onSuccess: async (res) => {
      await invalidateArchiveLifecycleQueries(queryClient, { batchId: res.id });
      const countText =
        typeof res.restoredStudentCount === 'number'
          ? ` Restored ${res.restoredStudentCount} batch-archived student(s); individually archived students stay archived.`
          : '';
      Alert.alert('Batch Restored', `${res.name} (${res.code}) is active again.${countText}`);
    },
    onError: (err) => {
      Alert.alert(
        'Cannot Restore Batch',
        err instanceof ApiError ? err.message : 'Unable to restore batch right now.'
      );
    },
  });

  const data = archiveQuery.data;
  const queryTerm = search.trim().toLowerCase();

  const visibleBranches = useMemo(() => {
    const list = data?.archivedBranches ?? [];
    if (!queryTerm) return list;
    return list.filter(
      (b) =>
        b.name.toLowerCase().includes(queryTerm) ||
        b.code.toLowerCase().includes(queryTerm) ||
        b.city.toLowerCase().includes(queryTerm) ||
        (b.archiveReason || '').toLowerCase().includes(queryTerm)
    );
  }, [data?.archivedBranches, queryTerm]);

  const visibleStudents = useMemo(() => {
    let list = data?.archivedStudents ?? [];
    if (sourceFilter !== 'ALL') {
      list = list.filter((st) => st.archiveSource === sourceFilter);
    }
    if (!queryTerm) return list;
    return list.filter(
      (st) =>
        st.fullName.toLowerCase().includes(queryTerm) ||
        st.studentReference.toLowerCase().includes(queryTerm) ||
        (st.rollNumber || '').toLowerCase().includes(queryTerm) ||
        st.mobile.includes(queryTerm) ||
        st.branch.name.toLowerCase().includes(queryTerm) ||
        st.batch.name.toLowerCase().includes(queryTerm) ||
        (st.archiveReason || '').toLowerCase().includes(queryTerm)
    );
  }, [data?.archivedStudents, sourceFilter, queryTerm]);

  const visibleBatches = useMemo(() => {
    const list = data?.archivedBatches ?? [];
    if (!queryTerm) return list;
    return list.filter(
      (b) =>
        b.name.toLowerCase().includes(queryTerm) ||
        b.code.toLowerCase().includes(queryTerm) ||
        b.branch.name.toLowerCase().includes(queryTerm) ||
        (b.archiveReason || '').toLowerCase().includes(queryTerm)
    );
  }, [data?.archivedBatches, queryTerm]);

  if (!adminAllowed) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Archive" showBack />
        <EmptyState
          icon="lock-closed-outline"
          title="Administrator Access Required"
          description="Only authorized administrators can view and restore archived records."
        />
      </View>
    );
  }

  const tabs: { key: ArchiveTab; label: string }[] = isSuperAdmin
    ? [
        { key: 'branches', label: `Branches (${data?.counts.branches ?? 0})` },
        { key: 'students', label: `Students (${data?.counts.students ?? 0})` },
        { key: 'batches', label: `Batches (${data?.counts.batches ?? 0})` },
      ]
    : [
        { key: 'students', label: `Students (${data?.counts.students ?? 0})` },
        { key: 'batches', label: `Batches (${data?.counts.batches ?? 0})` },
      ];

  const activeTab = tabs.some((t) => t.key === tab) ? tab : tabs[0].key;

  const confirmRestoreBranch = (branch: ArchivedBranchRecord) => {
    Alert.alert(
      'Restore Branch?',
      `Restore "${branch.name}" (${branch.code})?\n\nThis reactivates the branch and automatically restores students archived due to this branch archival. Students archived individually will remain archived.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Restore Branch', onPress: () => restoreBranchMutation.mutate(branch.id) },
      ]
    );
  };

  const confirmRestoreStudent = (st: ArchivedStudentRecord) => {
    if (!st.canRestoreDirectly && st.restoreBlocker) {
      Alert.alert('Restore Prerequisite Needed', st.restoreBlocker);
      return;
    }
    Alert.alert(
      'Restore Student?',
      `Restore "${st.fullName}" (${st.studentReference}) to active enrollment?\n\nExisting payment history and official receipts stay intact without duplication.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore Student',
          onPress: () =>
            restoreStudentMutation.mutate({
              studentId: st.id,
              enrollmentId: st.enrollmentId,
            }),
        },
      ]
    );
  };

  const confirmRestoreBatch = (batch: ArchivedBatchRecord) => {
    if (!batch.canRestoreDirectly && batch.restoreBlocker) {
      Alert.alert('Restore Prerequisite Needed', batch.restoreBlocker);
      return;
    }
    Alert.alert(
      'Restore Batch?',
      `Restore "${batch.name}" (${batch.code})?\n\nStudents archived due to this batch archival will become active again. Individually archived students remain archived.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Restore Batch', onPress: () => restoreBatchMutation.mutate(batch.id) },
      ]
    );
  };

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Archive"
        subtitle={
          isSuperAdmin
            ? 'Archived branches, students & batches'
            : 'Branch-scoped archived students & batches'
        }
        showBack
      />

      <View style={styles.segmentWrap}>
        {tabs.map((t) => {
          const active = activeTab === t.key;
          return (
            <Pressable
              key={t.key}
              onPress={() => setTab(t.key)}
              style={[styles.segBtn, active && styles.segActive]}
            >
              <Text style={[styles.segText, active && styles.segTextActive]}>{t.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.searchWrap}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={colors.slateMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder={`Search archived ${activeTab}…`}
            placeholderTextColor={colors.slateLight}
            style={styles.searchInput}
          />
          {search ? (
            <Pressable onPress={() => setSearch('')} hitSlop={8}>
              <Ionicons name="close-circle" size={18} color={colors.slateLight} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {activeTab === 'students' ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterChipsRow}
        >
          {(
            [
              { label: 'All Origins', value: 'ALL' },
              { label: 'Individual', value: 'MANUAL' },
              { label: 'Branch Archived', value: 'BRANCH_CASCADE' },
              { label: 'Batch Archived', value: 'BATCH_CASCADE' },
            ] as { label: string; value: SourceFilter }[]
          ).map((f) => {
            const active = sourceFilter === f.value;
            return (
              <Pressable
                key={f.value}
                onPress={() => setSourceFilter(f.value)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{f.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {archiveQuery.isLoading ? (
        <LoadingState message="Loading archive records…" />
      ) : archiveQuery.isError ? (
        <ErrorState
          message={archiveQuery.error instanceof Error ? archiveQuery.error.message : undefined}
          onRetry={() => void archiveQuery.refetch()}
        />
      ) : (
        <ScrollView
          contentContainerStyle={styles.body}
          refreshControl={
            <RefreshControl
              refreshing={archiveQuery.isRefetching}
              onRefresh={() => void archiveQuery.refetch()}
              tintColor={colors.primary}
            />
          }
        >
          {activeTab === 'branches' ? (
            visibleBranches.length === 0 ? (
              <EmptyState
                icon="business-outline"
                title="No archived branches"
                description="Archived branches appear here with their cascade counts and safe restore control."
              />
            ) : (
              visibleBranches.map((b) => (
                <EditorialCard key={b.id} accent="accent" style={styles.card}>
                  <View style={styles.rowTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.code}>{b.code}</Text>
                      <Text style={styles.title}>{b.name}</Text>
                      <Text style={styles.sub}>
                        {b.city}, {b.state}
                      </Text>
                    </View>
                    <StatusBadge label="ARCHIVED" />
                  </View>

                  <View style={styles.metaBox}>
                    <Text style={styles.metaLine}>
                      Archived on {b.archivedAt ? formatDate(b.archivedAt) : '—'}
                    </Text>
                    <Text style={styles.metaLine}>
                      Associated archived students: {b.archivedStudentCount} • Batches: {b.archivedBatchCount}
                    </Text>
                    <Text style={styles.reasonText}>
                      Reason: {b.archiveReason || 'Archived by administrator'}
                    </Text>
                  </View>

                  <Button
                    title="Restore Branch"
                    compact
                    icon={<Ionicons name="refresh-outline" size={16} color={colors.white} />}
                    loading={restoringKey === `branch:${b.id}`}
                    disabled={Boolean(restoringKey)}
                    onPress={() => confirmRestoreBranch(b)}
                    style={{ marginTop: 12 }}
                  />
                </EditorialCard>
              ))
            )
          ) : null}

          {activeTab === 'students' ? (
            visibleStudents.length === 0 ? (
              <EmptyState
                icon="people-outline"
                title="No archived students"
                description="Archived students stay preserved with full fee ledgers, receipts, and payment history."
              />
            ) : (
              visibleStudents.map((st) => (
                <EditorialCard key={st.enrollmentId || st.id} accent="accent" style={styles.card}>
                  <View style={styles.rowTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.code}>{st.studentReference}</Text>
                      <Text style={styles.title}>{st.fullName}</Text>
                      <Text style={styles.sub}>
                        {st.branch.name} • {st.batch.name}
                      </Text>
                    </View>
                    <StatusBadge
                      label={formatArchiveSourceLabel(st.archiveSource)}
                      tone="refunded"
                    />
                  </View>

                  <View style={styles.metaBox}>
                    <Text style={styles.metaLine}>
                      Archived on {st.archivedAt ? formatDate(st.archivedAt) : '—'}
                    </Text>
                    <Text style={styles.reasonText}>
                      Reason: {st.archiveReason || 'Archived by administrator'}
                    </Text>
                    <Text style={[styles.metaLine, typography.tabular]}>
                      Preserved Paid: {formatINR(st.feeSummary.paidAmount)} • Archived Unpaid Balance:{' '}
                      {formatINR(st.feeSummary.remainingAmount)}
                    </Text>
                  </View>

                  {st.restoreBlocker ? (
                    <View style={styles.blockerBanner}>
                      <Ionicons name="alert-circle-outline" size={16} color={colors.partial} />
                      <Text style={styles.blockerText}>{st.restoreBlocker}</Text>
                    </View>
                  ) : null}

                  <View style={styles.cardActions}>
                    <Button
                      title="View History"
                      variant="secondary"
                      compact
                      onPress={() => router.push(`/(tabs)/students/${st.id}`)}
                      style={{ flex: 1 }}
                    />
                    <Button
                      title="Restore"
                      compact
                      icon={<Ionicons name="refresh-outline" size={15} color={colors.white} />}
                      loading={restoringKey === `student:${st.enrollmentId || st.id}`}
                      disabled={Boolean(restoringKey)}
                      onPress={() => confirmRestoreStudent(st)}
                      style={{ flex: 1 }}
                    />
                  </View>
                </EditorialCard>
              ))
            )
          ) : null}

          {activeTab === 'batches' ? (
            visibleBatches.length === 0 ? (
              <EmptyState
                icon="layers-outline"
                title="No archived batches"
                description="Archived or soft-deleted batches appear here and can be restored anytime."
              />
            ) : (
              visibleBatches.map((bat) => (
                <EditorialCard key={bat.id} accent="accent" style={styles.card}>
                  <View style={styles.rowTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.code}>{bat.code}</Text>
                      <Text style={styles.title}>{bat.name}</Text>
                      <Text style={styles.sub}>
                        {bat.branch.name} • {bat.timing}
                      </Text>
                    </View>
                    <StatusBadge
                      label={bat.deletedAt ? 'DELETED BATCH' : 'ARCHIVED'}
                      tone="refunded"
                    />
                  </View>

                  <View style={styles.metaBox}>
                    <Text style={styles.metaLine}>
                      Archived on {bat.archivedAt ? formatDate(bat.archivedAt) : '—'}
                    </Text>
                    <Text style={styles.metaLine}>
                      Archived students in batch: {bat.archivedStudentCount}
                    </Text>
                    <Text style={styles.reasonText}>
                      Reason: {bat.archiveReason || 'Archived by administrator'}
                    </Text>
                  </View>

                  {bat.restoreBlocker ? (
                    <View style={styles.blockerBanner}>
                      <Ionicons name="alert-circle-outline" size={16} color={colors.partial} />
                      <Text style={styles.blockerText}>{bat.restoreBlocker}</Text>
                    </View>
                  ) : null}

                  <Button
                    title="Restore Batch"
                    compact
                    icon={<Ionicons name="refresh-outline" size={16} color={colors.white} />}
                    loading={restoringKey === `batch:${bat.id}`}
                    disabled={Boolean(restoringKey)}
                    onPress={() => confirmRestoreBatch(bat)}
                    style={{ marginTop: 12 }}
                  />
                </EditorialCard>
              ))
            )
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  segmentWrap: {
    flexDirection: 'row',
    marginHorizontal: spacing.base,
    marginTop: spacing.sm,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: 4,
    gap: 4,
  },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: radius.sm, alignItems: 'center' },
  segActive: { backgroundColor: colors.surface },
  segText: { fontSize: 12, fontWeight: '600', color: colors.slateMuted },
  segTextActive: { color: colors.primaryDark, fontWeight: '700' },
  searchWrap: { paddingHorizontal: spacing.base, paddingTop: spacing.sm },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    minHeight: 42,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 13.5, color: colors.ink },
  filterChipsRow: { paddingHorizontal: spacing.base, paddingTop: 10, paddingBottom: 2, gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12, fontWeight: '600', color: colors.slate },
  chipTextActive: { color: colors.white },
  body: { padding: spacing.base, paddingBottom: 32, flexGrow: 1 },
  card: { marginBottom: spacing.md },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
  code: { fontSize: 11, fontWeight: '700', color: colors.accentDark },
  title: { fontSize: 15, fontWeight: '700', color: colors.ink, marginTop: 1 },
  sub: { fontSize: 12.5, color: colors.slateMuted, marginTop: 2 },
  metaBox: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
    gap: 4,
  },
  metaLine: { fontSize: 12, color: colors.slate, fontWeight: '500' },
  reasonText: { fontSize: 12, color: colors.ink, fontWeight: '600' },
  blockerBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    padding: 8,
    borderRadius: radius.sm,
    backgroundColor: colors.partialBg,
    borderWidth: 1,
    borderColor: colors.partialBorder,
  },
  blockerText: { flex: 1, fontSize: 12, color: colors.partial, fontWeight: '600' },
  cardActions: { flexDirection: 'row', gap: 8, marginTop: 12 },
});
