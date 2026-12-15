import React, { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import {
  Alert,
  FlatList,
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
import type { BatchItem } from '@/types/api';
import { formatINR } from '@/utils/format';

export default function BatchesScreen() {
  const queryClient = useQueryClient();
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [search, setSearch] = useState('');
  const [deletingBatchId, setDeletingBatchId] = useState<string | null>(null);

  const batchesQuery = useQuery({
    queryKey: ['batches', { includeArchived }],
    queryFn: () =>
      apiRequest<BatchItem[]>('/api/academics/batches', {
        params: { includeArchived },
      }),
  });

  const archiveMutation = useMutation({
    mutationFn: (batchId: string) =>
      apiRequest(`/api/academics/batches/${batchId}/archive`, { method: 'PATCH' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['batches'] });
      void queryClient.invalidateQueries({ queryKey: ['branches'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      Alert.alert('Batch Archived', 'Historical student and financial records remain preserved.');
    },
    onError: (err) => {
      Alert.alert('Archive Failed', err instanceof ApiError ? err.message : 'Unable to archive batch');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (batch: BatchItem) =>
      apiRequest<{ deleted: boolean }>(`/api/academics/batches/${batch.id}`, {
        method: 'DELETE',
      }),
    onMutate: (batch) => {
      setDeletingBatchId(batch.id);
    },
    onSettled: () => {
      setDeletingBatchId(null);
    },
    onSuccess: (_res, batch) => {
      void queryClient.invalidateQueries({ queryKey: ['batches'] });
      void queryClient.invalidateQueries({ queryKey: ['branches'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      Alert.alert('Batch Deleted', `"${batch.name}" has been permanently deleted.`);
    },
    onError: (err, batch) => {
      const message =
        err instanceof ApiError
          ? err.message
          : 'Unable to delete batch. Please archive or deactivate it instead.';
      Alert.alert(
        'Cannot Delete Batch',
        message,
        batch.isArchived
          ? [{ text: 'OK' }]
          : [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Archive Batch Instead',
                onPress: () => archiveMutation.mutate(batch.id),
              },
            ]
      );
    },
  });

  const confirmDeleteBatch = (batch: BatchItem) => {
    Alert.alert(
      'Delete Batch?',
      `Are you sure you want to permanently delete "${batch.name}"?\n\nOnly empty batches with no students, fee assignments, payments, or receipts can be deleted.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => deleteMutation.mutate(batch),
        },
      ]
    );
  };

  const filtered = useMemo(() => {
    const list = batchesQuery.data ?? [];
    if (!search.trim()) return list;
    const q = search.trim().toLowerCase();
    return list.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.code.toLowerCase().includes(q) ||
        b.branch.name.toLowerCase().includes(q)
    );
  }, [batchesQuery.data, search]);

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Batches"
        subtitle={`${filtered.length} ${includeArchived ? 'total' : 'active'} batches`}
        rightSlot={
          hasPermission('canManageBatches') ? (
            <Button
              title="New"
              compact
              icon={<Ionicons name="add" size={16} color={colors.white} />}
              onPress={() => router.push('/(tabs)/batches/new')}
            />
          ) : null
        }
      />

      <View style={styles.toolbar}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={colors.slateMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search batch name, code, or branch…"
            placeholderTextColor={colors.slateLight}
            style={styles.searchInput}
          />
        </View>
        <Pressable
          onPress={() => setIncludeArchived((v) => !v)}
          style={[styles.archiveToggle, includeArchived && styles.archiveToggleActive]}
        >
          <Text style={[styles.archiveText, includeArchived && styles.archiveTextActive]}>
            {includeArchived ? 'Showing Archived' : 'Show Archived'}
          </Text>
        </Pressable>
      </View>

      {batchesQuery.isLoading ? (
        <LoadingState message="Loading batches…" />
      ) : batchesQuery.isError ? (
        <ErrorState
          message={batchesQuery.error instanceof Error ? batchesQuery.error.message : undefined}
          onRetry={() => void batchesQuery.refetch()}
        />
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={batchesQuery.isRefetching}
              onRefresh={() => void batchesQuery.refetch()}
              tintColor={colors.primary}
            />
          }
          renderItem={({ item }) => (
            <Pressable onPress={() => router.push(`/(tabs)/batches/${item.id}`)}>
              <EditorialCard accent={item.isArchived ? 'accent' : 'primary'}>
                <View style={styles.cardHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.code}>{item.code}</Text>
                    <Text style={styles.name}>{item.name}</Text>
                    <Text style={styles.sub}>
                      {item.branch.name} • {item.timing}
                    </Text>
                  </View>
                  <StatusBadge label={item.isArchived ? 'ARCHIVED' : 'ACTIVE'} />
                </View>

                <View style={styles.metaRow}>
                  <Text style={styles.metaText}>
                    Students: {item.financials?.activeStudentCount ?? item.financials?.studentCount ?? item._count?.students ?? 0}/{item.capacity}
                  </Text>
                  <Text style={styles.metaText}>
                    Default Fee: {formatINR(item.defaultFee)}
                  </Text>
                </View>

                <View style={styles.finBar}>
                  <View style={styles.finItem}>
                    <Text style={styles.finLabel}>Payable</Text>
                    <Text style={[styles.finVal, typography.tabular]}>
                      {formatINR(item.financials?.totalPayable ?? 0)}
                    </Text>
                  </View>
                  <View style={styles.finItem}>
                    <Text style={styles.finLabel}>Collected</Text>
                    <Text style={[styles.finVal, typography.tabular, { color: colors.paid }]}>
                      {formatINR(item.financials?.totalCollected ?? 0)}
                    </Text>
                  </View>
                  <View style={[styles.finItem, { alignItems: 'flex-end' }]}>
                    <Text style={styles.finLabel}>Pending</Text>
                    <Text style={[styles.finVal, typography.tabular, { color: colors.overdue }]}>
                      {formatINR(item.financials?.totalPending ?? 0)}
                    </Text>
                  </View>
                </View>

                {isAdmin() ? (
                  <View style={styles.cardFooter}>
                    <Button
                      title="Edit"
                      variant="secondary"
                      compact
                      icon={<Ionicons name="create-outline" size={15} color={colors.primaryDark} />}
                      onPress={() =>
                        router.push({ pathname: '/(tabs)/batches/new', params: { editId: item.id } })
                      }
                      style={{ flex: 1 }}
                    />
                    <Button
                      title="Delete Batch"
                      variant="danger"
                      compact
                      loading={deletingBatchId === item.id}
                      icon={<Ionicons name="trash-outline" size={15} color={colors.white} />}
                      onPress={() => confirmDeleteBatch(item)}
                      style={{ flex: 1 }}
                    />
                  </View>
                ) : null}
              </EditorialCard>
            </Pressable>
          )}
          ListEmptyComponent={
            <EmptyState
              icon="layers-outline"
              title="No batches found"
              description="Create a batch to organize timings, capacity, and student admissions."
              actionLabel={hasPermission('canManageBatches') ? 'Create Batch' : undefined}
              onAction={
                hasPermission('canManageBatches')
                  ? () => router.push('/(tabs)/batches/new')
                  : undefined
              }
            />
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  toolbar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    minHeight: 42,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 13.5, color: colors.ink },
  archiveToggle: {
    paddingHorizontal: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  archiveToggleActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  archiveText: { fontSize: 11.5, fontWeight: '600', color: colors.slate },
  archiveTextActive: { color: colors.white },
  list: { padding: spacing.base, gap: 10, flexGrow: 1 },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  code: { fontSize: 11.5, fontWeight: '700', color: colors.accentDark },
  name: { fontSize: 15.5, fontWeight: '700', color: colors.ink, marginTop: 2 },
  sub: { fontSize: 12.5, color: colors.slateMuted, marginTop: 2 },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
  },
  metaText: { fontSize: 12, color: colors.slate, fontWeight: '500' },
  finBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 10,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    padding: 10,
  },
  finItem: { flex: 1 },
  finLabel: { fontSize: 11, color: colors.slateMuted },
  finVal: { fontSize: 13, fontWeight: '700', color: colors.ink, marginTop: 2 },
  cardFooter: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
  },
});
