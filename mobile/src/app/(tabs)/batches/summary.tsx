import React, { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { type Href, router } from 'expo-router';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { apiRequest } from '@/api/client';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { BatchItem } from '@/types/api';
import { formatINR } from '@/utils/format';

export default function BatchSummaryListScreen() {
  const [search, setSearch] = useState('');

  const batchesQuery = useQuery({
    queryKey: ['batches', 'summary-list'],
    queryFn: () => apiRequest<BatchItem[]>('/api/academics/batches'),
  });

  const filtered = useMemo(() => {
    const list = batchesQuery.data ?? [];
    if (!search.trim()) return list;
    const q = search.trim().toLowerCase();
    return list.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.branch.name.toLowerCase().includes(q) ||
        b.timing.toLowerCase().includes(q)
    );
  }, [batchesQuery.data, search]);

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Batch Summary"
        subtitle="Batch-wise student list and fee summary"
        showBack
      />

      <View style={styles.toolbar}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={colors.slateMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search batch name or branch…"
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
          renderItem={({ item }) => {
            const activeCount =
              item.financials?.activeStudentCount ??
              item.financials?.studentCount ??
              item._count?.students ??
              0;

            return (
              <Pressable
                onPress={() =>
                  router.push(`/(tabs)/batches/summary/${item.id}` as unknown as Href)
                }
              >
                <EditorialCard accent="primary" style={styles.card}>
                  <View style={styles.cardTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.batchName}>{item.name}</Text>
                      <Text style={styles.branchMeta}>
                        {item.branch.name} • {item.timing}
                      </Text>
                    </View>
                    <View style={styles.rightBadgeCol}>
                      <StatusBadge label={item.isActive ? 'ACTIVE' : 'INACTIVE'} />
                      <Ionicons name="chevron-forward" size={16} color={colors.slateMuted} />
                    </View>
                  </View>

                  <View style={styles.countStrip}>
                    <View style={styles.countPill}>
                      <Ionicons name="people-outline" size={15} color={colors.primaryDark} />
                      <Text style={styles.countText}>
                        Active Students: {activeCount}
                      </Text>
                    </View>
                    <Text style={styles.capacityText}>
                      Capacity: {item.financials?.studentCount ?? item._count?.students ?? 0}/{item.capacity}
                    </Text>
                  </View>

                  <View style={styles.finBar}>
                    <View style={styles.finCol}>
                      <Text style={styles.finLabel}>Total Fees</Text>
                      <Text style={[styles.finVal, typography.tabular]}>
                        {formatINR(item.financials?.totalPayable ?? 0)}
                      </Text>
                    </View>
                    <View style={styles.finCol}>
                      <Text style={styles.finLabel}>Paid</Text>
                      <Text style={[styles.finVal, typography.tabular, { color: colors.paid }]}>
                        {formatINR(item.financials?.totalCollected ?? 0)}
                      </Text>
                    </View>
                    <View style={[styles.finCol, { alignItems: 'flex-end' }]}>
                      <Text style={styles.finLabel}>Remaining</Text>
                      <Text style={[styles.finVal, typography.tabular, { color: colors.overdue }]}>
                        {formatINR(item.financials?.totalPending ?? 0)}
                      </Text>
                    </View>
                  </View>
                </EditorialCard>
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <EmptyState
              icon="layers-outline"
              title="No batches found"
              description="Active batches for your branch will appear here."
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
    paddingHorizontal: spacing.base,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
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
  list: { padding: spacing.base, gap: 12, flexGrow: 1, paddingBottom: 32 },
  card: { marginBottom: 0 },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  batchName: { fontSize: 16, fontWeight: '700', color: colors.ink },
  branchMeta: { fontSize: 12.5, color: colors.slateMuted, marginTop: 3 },
  rightBadgeCol: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  countStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
  },
  countPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.sm,
  },
  countText: { fontSize: 12.5, fontWeight: '700', color: colors.primaryDark },
  capacityText: { fontSize: 12, fontWeight: '600', color: colors.slateMuted },
  finBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 10,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    padding: 10,
    gap: 8,
  },
  finCol: { flex: 1 },
  finLabel: { fontSize: 11, color: colors.slateMuted },
  finVal: { fontSize: 13, fontWeight: '700', color: colors.ink, marginTop: 2 },
});
