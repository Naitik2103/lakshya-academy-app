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
import {
  BranchFormModal,
  invalidateAcademicQueries,
} from '@/components/academics/AcademicSetupModals';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing } from '@/theme/tokens';
import type { BatchItem, BranchItem } from '@/types/api';
import { formatINR } from '@/utils/format';

type SetupTab = 'branches' | 'batches';

const TABS: { key: SetupTab; label: string }[] = [
  { key: 'branches', label: 'Branches' },
  { key: 'batches', label: 'Batches' },
];

export default function AcademicSetupScreen() {
  const queryClient = useQueryClient();
  const { user, isAdmin, hasPermission } = useAuthStore();
  const isSuperAdmin = user?.roleType === 'SUPER_ADMIN';
  const adminAllowed = isAdmin();

  const [tab, setTab] = useState<SetupTab>('branches');
  const [search, setSearch] = useState('');

  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState<BranchItem | null>(null);

  const branchesQuery = useQuery({
    queryKey: ['branches', 'setup'],
    queryFn: () => apiRequest<BranchItem[]>('/api/branches'),
    enabled: adminAllowed,
  });

  const batchesQuery = useQuery({
    queryKey: ['batches', 'setup', { includeArchived: true }],
    queryFn: () => apiRequest<BatchItem[]>('/api/academics/batches', { params: { includeArchived: true } }),
    enabled: adminAllowed,
  });

  const toggleBranchMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/branches/${id}/toggle-status`, { method: 'PATCH' }),
    onSuccess: () => invalidateAcademicQueries(queryClient),
    onError: (err) => {
      Alert.alert('Action Failed', err instanceof ApiError ? err.message : 'Unable to update branch status');
    },
  });

  const toggleBatchMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/academics/batches/${id}/toggle-status`, { method: 'PATCH' }),
    onSuccess: () => invalidateAcademicQueries(queryClient),
    onError: (err) => {
      Alert.alert('Action Failed', err instanceof ApiError ? err.message : 'Unable to update batch status');
    },
  });

  const branches = useMemo(() => branchesQuery.data ?? [], [branchesQuery.data]);
  const batches = useMemo(() => batchesQuery.data ?? [], [batchesQuery.data]);

  const queryTerm = search.trim().toLowerCase();

  const filteredBranches = useMemo(
    () =>
      !queryTerm
        ? branches
        : branches.filter(
            (b) =>
              b.name.toLowerCase().includes(queryTerm) ||
              b.code.toLowerCase().includes(queryTerm) ||
              b.city.toLowerCase().includes(queryTerm)
          ),
    [branches, queryTerm]
  );

  const filteredBatches = useMemo(
    () =>
      !queryTerm
        ? batches
        : batches.filter(
            (b) =>
              b.name.toLowerCase().includes(queryTerm) ||
              b.code.toLowerCase().includes(queryTerm) ||
              b.branch.name.toLowerCase().includes(queryTerm)
          ),
    [batches, queryTerm]
  );

  if (!adminAllowed) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Academic Setup" showBack />
        <EmptyState
          icon="lock-closed-outline"
          title="Administrator Access Required"
          description="Only Super Admin or Branch Admin can configure branches and batches."
        />
      </View>
    );
  }

  const canCreateCurrentTab =
    tab === 'branches'
      ? isSuperAdmin
      : hasPermission('canManageBatches');

  const openAddForCurrentTab = () => {
    if (tab === 'branches') {
      setEditingBranch(null);
      setBranchModalOpen(true);
    } else {
      if (branches.filter((b) => b.isActive).length === 0) {
        Alert.alert(
          'Prerequisites Needed',
          'Create at least one active Branch before creating a Batch.'
        );
        return;
      }
      router.push('/(tabs)/batches/new');
    }
  };

  const confirmToggle = (params: {
    entityLabel: string;
    name: string;
    isActive: boolean;
    linkedHint?: string;
    onConfirm: () => void;
  }) => {
    const actionWord = params.isActive ? 'Deactivate' : 'Activate';
    const warnLine =
      params.isActive && params.linkedHint
        ? `\n\n${params.linkedHint} Existing student and financial records stay preserved.`
        : '\n\nYou can reactivate it anytime without losing historical data.';
    Alert.alert(
      `${actionWord} ${params.entityLabel}?`,
      `${actionWord} "${params.name}"?${warnLine}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: actionWord,
          style: params.isActive ? 'destructive' : 'default',
          onPress: params.onConfirm,
        },
      ]
    );
  };

  const activeQuery =
    tab === 'branches' ? branchesQuery : batchesQuery;

  const activeCounts = {
    branches: branches.filter((b) => b.isActive).length,
    batches: batches.filter((b) => b.isActive && !b.isArchived).length,
  };

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Academic Setup"
        subtitle="Manage Branches → Batches"
        showBack
        rightSlot={
          canCreateCurrentTab ? (
            <Button
              title="Add"
              compact
              icon={<Ionicons name="add" size={16} color={colors.white} />}
              onPress={openAddForCurrentTab}
            />
          ) : null
        }
      />

      {/* Setup Progression Summary */}
      <View style={styles.progressBar}>
        <Text style={styles.progressText}>
          Active: {activeCounts.branches} Branches → {activeCounts.batches} Batches
        </Text>
      </View>

      {/* Segmented Tabs */}
      <View style={styles.segmentWrap}>
        {TABS.map((t) => {
          const active = tab === t.key;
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

      {/* Search */}
      <View style={styles.searchWrap}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={colors.slateMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder={`Search ${tab}…`}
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

      {activeQuery.isLoading ? (
        <LoadingState message={`Loading ${tab}…`} />
      ) : activeQuery.isError ? (
        <ErrorState
          message={activeQuery.error instanceof Error ? activeQuery.error.message : undefined}
          onRetry={() => void activeQuery.refetch()}
        />
      ) : (
        <ScrollView
          contentContainerStyle={styles.body}
          refreshControl={
            <RefreshControl
              refreshing={activeQuery.isRefetching}
              onRefresh={() => void activeQuery.refetch()}
              tintColor={colors.primary}
            />
          }
        >
          {tab === 'branches' ? (
            filteredBranches.length === 0 ? (
              <EmptyState
                icon="business-outline"
                title="No branches configured"
                description="Start by creating your first academy branch (e.g., Unai, Vansda, or Vyara)."
                actionLabel={isSuperAdmin ? 'Create Branch' : undefined}
                onAction={isSuperAdmin ? openAddForCurrentTab : undefined}
              />
            ) : (
              filteredBranches.map((b) => {
                const linkedCount = (b._count?.batches ?? 0) + (b._count?.students ?? 0);
                return (
                  <EditorialCard key={b.id} accent={b.isActive ? 'primary' : 'none'} style={styles.card}>
                    <View style={styles.rowTop}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.code}>{b.code}</Text>
                        <Text style={styles.title}>{b.name}</Text>
                        <Text style={styles.sub}>
                          {b.city}, {b.state} - {b.pincode}
                        </Text>
                        <Text style={styles.sub}>{b.phone} • {b.email}</Text>
                        <Text style={styles.metaLine}>
                          Batches: {b._count?.batches ?? 0} • Students: {b._count?.students ?? 0}
                        </Text>
                      </View>
                      <StatusBadge label={b.isActive ? 'ACTIVE' : 'INACTIVE'} />
                    </View>
                    {isSuperAdmin ? (
                      <View style={styles.actions}>
                        <Button
                          title="Edit"
                          variant="secondary"
                          compact
                          onPress={() => {
                            setEditingBranch(b);
                            setBranchModalOpen(true);
                          }}
                          style={{ flex: 1 }}
                        />
                        <Button
                          title={b.isActive ? 'Deactivate' : 'Activate'}
                          variant={b.isActive ? 'danger' : 'primary'}
                          compact
                          loading={toggleBranchMutation.isPending}
                          onPress={() =>
                            confirmToggle({
                              entityLabel: 'Branch',
                              name: b.name,
                              isActive: b.isActive,
                              linkedHint:
                                linkedCount > 0
                                  ? `Linked records: ${b._count?.batches ?? 0} batches, ${b._count?.students ?? 0} students.`
                                  : undefined,
                              onConfirm: () => toggleBranchMutation.mutate(b.id),
                            })
                          }
                          style={{ flex: 1 }}
                        />
                      </View>
                    ) : null}
                  </EditorialCard>
                );
              })
            )
          ) : null}

          {tab === 'batches' ? (
            filteredBatches.length === 0 ? (
              <EmptyState
                icon="layers-outline"
                title="No batches configured"
                description="Create a batch linked directly to an active Branch."
                actionLabel={hasPermission('canManageBatches') ? 'Create Batch' : undefined}
                onAction={hasPermission('canManageBatches') ? openAddForCurrentTab : undefined}
              />
            ) : (
              filteredBatches.map((b) => {
                const studentCount = b._count?.students ?? 0;
                const badgeLabel = b.isArchived ? 'ARCHIVED' : b.isActive ? 'ACTIVE' : 'INACTIVE';
                return (
                  <EditorialCard key={b.id} accent={b.isActive && !b.isArchived ? 'primary' : 'accent'} style={styles.card}>
                    <Pressable onPress={() => router.push(`/(tabs)/batches/${b.id}`)}>
                      <View style={styles.rowTop}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.code}>{b.code}</Text>
                          <Text style={styles.title}>{b.name}</Text>
                          <Text style={styles.sub}>{b.branch.name}</Text>
                          <Text style={styles.metaLine}>
                            {b.timing} • Students: {studentCount}/{b.capacity} • Fee {formatINR(b.defaultFee)}
                          </Text>
                        </View>
                        <StatusBadge label={badgeLabel} />
                      </View>
                    </Pressable>
                    {hasPermission('canManageBatches') ? (
                      <View style={styles.actions}>
                        <Button
                          title="Edit"
                          variant="secondary"
                          compact
                          onPress={() =>
                            router.push({ pathname: '/(tabs)/batches/new', params: { editId: b.id } })
                          }
                          style={{ flex: 1 }}
                        />
                        <Button
                          title={b.isActive ? 'Deactivate' : 'Activate'}
                          variant={b.isActive ? 'danger' : 'primary'}
                          compact
                          loading={toggleBatchMutation.isPending}
                          onPress={() =>
                            confirmToggle({
                              entityLabel: 'Batch',
                              name: b.name,
                              isActive: b.isActive,
                              linkedHint:
                                studentCount > 0
                                  ? `${studentCount} enrolled student(s) remain linked safely.`
                                  : undefined,
                              onConfirm: () => toggleBatchMutation.mutate(b.id),
                            })
                          }
                          style={{ flex: 1 }}
                        />
                      </View>
                    ) : null}
                  </EditorialCard>
                );
              })
            )
          ) : null}
        </ScrollView>
      )}

      {branchModalOpen ? (
        <BranchFormModal
          key={`branch-${editingBranch?.id ?? 'new'}`}
          visible
          editing={editingBranch}
          onClose={() => setBranchModalOpen(false)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  progressBar: {
    marginHorizontal: spacing.base,
    marginTop: spacing.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.primarySoft,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
  },
  progressText: { fontSize: 12, fontWeight: '600', color: colors.primaryDark, textAlign: 'center' },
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
  body: { padding: spacing.base, paddingBottom: 32, flexGrow: 1 },
  card: { marginBottom: spacing.md },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
  code: { fontSize: 11, fontWeight: '700', color: colors.primary },
  title: { fontSize: 15, fontWeight: '700', color: colors.ink, marginTop: 1 },
  sub: { fontSize: 12.5, color: colors.slateMuted, marginTop: 2 },
  metaLine: { fontSize: 12, color: colors.slate, fontWeight: '500', marginTop: 6 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 12 },
});
