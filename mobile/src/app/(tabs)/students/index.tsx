import React, { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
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
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { FormField } from '@/components/ui/FormField';
import { OptionPicker } from '@/components/ui/OptionPicker';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { ArchiveStudentResponse, BatchItem, StudentListItem } from '@/types/api';
import { invalidateArchiveLifecycleQueries } from '@/utils/batchActions';
import { formatDate, formatINR, formatStudentType } from '@/utils/format';
import { getStudentDisplayReference } from '@/utils/studentReference';

interface StudentsPageResponse {
  data: StudentListItem[];
  pagination: { total: number; page: number; limit: number; totalPages: number };
}

const STATUS_FILTERS = [
  { label: 'All', value: 'ALL' },
  { label: 'Active', value: 'ACTIVE' },
  { label: 'Overdue', value: 'OVERDUE' },
  { label: 'Partial', value: 'PARTIAL' },
  { label: 'Pending', value: 'PENDING' },
  { label: 'Paid', value: 'PAID' },
  { label: 'Completed', value: 'COMPLETED' },
  { label: 'Left', value: 'LEFT' },
];

const SORT_OPTIONS = [
  { label: 'Newest First', value: 'createdAt:desc' },
  { label: 'Name (A–Z)', value: 'name:asc' },
  { label: 'Admission Date (Newest)', value: 'admissionDate:desc' },
  { label: 'Highest Due First', value: 'outstandingAmount:desc' },
];

const STUDENT_TYPE_FILTERS = [
  { label: 'All Types', value: 'ALL' },
  { label: 'Hosteller', value: 'HOSTELLER' },
  { label: 'Travelling', value: 'TRAVELLING' },
];

export default function StudentsListScreen() {
  const queryClient = useQueryClient();
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [studentTypeFilter, setStudentTypeFilter] = useState('ALL');
  const [batchId, setBatchId] = useState('ALL');
  const [sortOption, setSortOption] = useState('createdAt:desc');
  const [showFilters, setShowFilters] = useState(false);
  const [menuStudent, setMenuStudent] = useState<StudentListItem | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<StudentListItem | null>(null);
  const [archiveReason, setArchiveReason] = useState('');

  const archiveMutation = useMutation({
    mutationFn: (st: StudentListItem) =>
      apiRequest<ArchiveStudentResponse>(`/api/students/${st.id}/archive`, {
        method: 'POST',
        body: JSON.stringify({ reason: archiveReason.trim() || undefined }),
      }),
    onSuccess: async (res, st) => {
      setArchiveTarget(null);
      setArchiveReason('');
      await invalidateArchiveLifecycleQueries(queryClient, {
        studentId: st.id,
        batchId: st.batch?.id,
      });
      Alert.alert(
        'Student Archived',
        `${res.student?.fullName ?? st.fullName} has been moved to Archive. Historical payments and receipts remain preserved.`
      );
    },
    onError: (err) => {
      Alert.alert(
        'Archive Failed',
        err instanceof ApiError ? err.message : 'Unable to archive student right now.'
      );
    },
  });

  const [sortBy, sortOrder] = sortOption.split(':');

  const batchesQuery = useQuery({
    queryKey: ['batches', 'filter'],
    queryFn: () => apiRequest<BatchItem[]>('/api/academics/batches'),
  });

  const studentsQuery = useInfiniteQuery({
    queryKey: [
      'students',
      { search, statusFilter, studentTypeFilter, batchId, sortBy, sortOrder },
    ],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      apiRequest<StudentsPageResponse>('/api/students', {
        params: {
          search: search.trim() || undefined,
          status: statusFilter,
          studentType: studentTypeFilter !== 'ALL' ? studentTypeFilter : undefined,
          batchId,
          sortBy,
          sortOrder,
          page: pageParam,
          limit: 20,
        },
      }),
    getNextPageParam: (lastPage) =>
      lastPage.pagination.page < lastPage.pagination.totalPages
        ? lastPage.pagination.page + 1
        : undefined,
  });

  const students = useMemo(
    () => studentsQuery.data?.pages.flatMap((p) => p.data) ?? [],
    [studentsQuery.data]
  );
  const totalCount = studentsQuery.data?.pages[0]?.pagination.total ?? 0;

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Students"
        subtitle={`${totalCount} registered records`}
        rightSlot={
          hasPermission('canRegisterStudents') ? (
            <Button
              title="Add"
              compact
              icon={<Ionicons name="add" size={16} color={colors.white} />}
              onPress={() => router.push('/(tabs)/students/new')}
            />
          ) : null
        }
      />

      {/* Search & Filter Bar */}
      <View style={styles.toolbar}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={colors.slateMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search name, Roll No, ID, or mobile…"
            placeholderTextColor={colors.slateLight}
            style={styles.searchInput}
          />
          {search ? (
            <Pressable onPress={() => setSearch('')} hitSlop={8}>
              <Ionicons name="close-circle" size={18} color={colors.slateLight} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          onPress={() => setShowFilters((v) => !v)}
          style={[styles.filterBtn, showFilters && styles.filterBtnActive]}
        >
          <Ionicons
            name="options-outline"
            size={19}
            color={showFilters ? colors.white : colors.primary}
          />
        </Pressable>
      </View>

      {/* Status Chips */}
      <View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsRow}
        >
          {STATUS_FILTERS.map((f) => {
            const active = f.value === statusFilter;
            return (
              <Pressable
                key={f.value}
                onPress={() => setStatusFilter(f.value)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{f.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Student Type Filter Strip */}
      <View style={styles.typeStripRow}>
        {STUDENT_TYPE_FILTERS.map((tf) => {
          const active = tf.value === studentTypeFilter;
          return (
            <Pressable
              key={tf.value}
              onPress={() => setStudentTypeFilter(tf.value)}
              style={[styles.typeFilterPill, active && styles.typeFilterPillActive]}
            >
              <Text style={[styles.typeFilterText, active && styles.typeFilterTextActive]}>
                {tf.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Collapsible Advanced Filters */}
      {showFilters ? (
        <View style={styles.filterDrawer}>
          <OptionPicker
            label="Batch"
            value={batchId}
            onSelect={setBatchId}
            options={[
              { label: 'All Batches', value: 'ALL' },
              ...(batchesQuery.data ?? []).map((b) => ({
                label: `${b.name} (${b.code})`,
                value: b.id,
              })),
            ]}
          />
          <OptionPicker
            label="Sort Order"
            value={sortOption}
            onSelect={setSortOption}
            options={SORT_OPTIONS}
          />
        </View>
      ) : null}

      {studentsQuery.isLoading ? (
        <LoadingState message="Fetching students…" />
      ) : studentsQuery.isError ? (
        <ErrorState
          message={studentsQuery.error instanceof Error ? studentsQuery.error.message : undefined}
          onRetry={() => void studentsQuery.refetch()}
        />
      ) : (
        <FlatList
          data={students}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={studentsQuery.isRefetching && !studentsQuery.isFetchingNextPage}
              onRefresh={() => void studentsQuery.refetch()}
              tintColor={colors.primary}
            />
          }
          renderItem={({ item }) => (
            <Pressable onPress={() => router.push(`/(tabs)/students/${item.id}`)}>
              <EditorialCard style={styles.studentCard}>
                <View style={styles.cardTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.code}>
                      {item.rollNumber ? `Roll ${item.rollNumber} • ` : ''}
                      {getStudentDisplayReference(item)} • {formatStudentType(item.studentType)}
                    </Text>
                    <Text style={styles.name}>{item.fullName}</Text>
                    <Text style={styles.meta}>
                      {item.branch.name} • {item.batch.name}
                    </Text>
                  </View>
                  <View style={styles.cardTopRight}>
                    <StatusBadge label={item.feeSummary.status} />
                    {isAdmin() && !item.isArchived && item.status !== 'LEFT' ? (
                      <Pressable
                        onPress={() => setMenuStudent(item)}
                        hitSlop={8}
                        style={styles.rowMenuBtn}
                        accessibilityRole="button"
                        accessibilityLabel={`Actions for ${item.fullName}`}
                      >
                        <Ionicons name="ellipsis-vertical" size={18} color={colors.slate} />
                      </Pressable>
                    ) : null}
                  </View>
                </View>

                <View style={styles.cardDivider} />

                <View style={styles.cardStats}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.statLabel}>Mobile</Text>
                    <Text style={styles.statVal}>
                      {item.mobile}
                      {item.alternateMobile ? ` / ${item.alternateMobile}` : ''}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.statLabel}>DOB / Gender</Text>
                    <Text style={styles.statVal}>
                      {item.dob ? formatDate(item.dob) : '—'} • {item.gender}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={styles.statLabel}>Remaining Due</Text>
                    <Text
                      style={[
                        styles.dueVal,
                        typography.tabular,
                        { color: item.feeSummary.pendingFees > 0 ? colors.overdue : colors.paid },
                      ]}
                    >
                      {formatINR(item.feeSummary.pendingFees)}
                    </Text>
                  </View>
                </View>
              </EditorialCard>
            </Pressable>
          )}
          onEndReached={() => {
            if (studentsQuery.hasNextPage && !studentsQuery.isFetchingNextPage) {
              void studentsQuery.fetchNextPage();
            }
          }}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={
            <EmptyState
              icon="people-outline"
              title="No matching students"
              description="Adjust your search or filters, or register a new student."
              actionLabel={hasPermission('canRegisterStudents') ? 'Register Student' : undefined}
              onAction={
                hasPermission('canRegisterStudents')
                  ? () => router.push('/(tabs)/students/new')
                  : undefined
              }
            />
          }
          ListFooterComponent={
            studentsQuery.isFetchingNextPage ? (
              <Text style={styles.footerLoading}>Loading more students…</Text>
            ) : undefined
          }
        />
      )}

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
                    {getStudentDisplayReference(menuStudent)} • {menuStudent.batch.name}
                  </Text>
                </View>
                <Pressable
                  style={styles.menuItem}
                  onPress={() => {
                    const target = menuStudent;
                    setMenuStudent(null);
                    router.push(`/(tabs)/students/${target.id}`);
                  }}
                >
                  <Ionicons name="person-outline" size={18} color={colors.ink} />
                  <Text style={styles.menuItemText}>Open Student Profile</Text>
                </Pressable>
                {hasPermission('canCollectFees') && menuStudent.feeSummary.pendingFees > 0 ? (
                  <Pressable
                    style={styles.menuItem}
                    onPress={() => {
                      const target = menuStudent;
                      setMenuStudent(null);
                      router.push({
                        pathname: '/(tabs)/fees/collect',
                        params: { studentId: target.id },
                      });
                    }}
                  >
                    <Ionicons name="cash-outline" size={18} color={colors.primaryDark} />
                    <Text style={styles.menuItemText}>Collect Fee</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  style={[styles.menuItem, styles.menuDangerItem]}
                  onPress={() => {
                    const target = menuStudent;
                    setMenuStudent(null);
                    setArchiveReason('');
                    setArchiveTarget(target);
                  }}
                >
                  <Ionicons name="archive-outline" size={18} color={colors.overdue} />
                  <Text style={[styles.menuItemText, { color: colors.overdue }]}>
                    Archive Student
                  </Text>
                </Pressable>
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={Boolean(archiveTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!archiveMutation.isPending) setArchiveTarget(null);
        }}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => {
            if (!archiveMutation.isPending) setArchiveTarget(null);
          }}
        >
          <Pressable style={styles.confirmCard} onPress={() => undefined}>
            <Text style={styles.confirmTitle}>Archive Student?</Text>
            <Text style={styles.confirmBody}>
              Archive {archiveTarget?.fullName} ({archiveTarget ? getStudentDisplayReference(archiveTarget) : ''})?
              Only this student will be archived; historical payments and receipts remain preserved.
            </Text>
            <View style={{ marginTop: 12 }}>
              <FormField
                label="Archive Reason (Optional)"
                placeholder="e.g. Discontinued / Relocated"
                value={archiveReason}
                onChangeText={setArchiveReason}
              />
            </View>
            <View style={styles.modalActions}>
              <Button
                title="Cancel"
                variant="secondary"
                compact
                disabled={archiveMutation.isPending}
                onPress={() => setArchiveTarget(null)}
                style={{ flex: 1 }}
              />
              <Button
                title="Archive Student"
                variant="danger"
                compact
                loading={archiveMutation.isPending}
                disabled={archiveMutation.isPending}
                onPress={() => {
                  if (archiveTarget) archiveMutation.mutate(archiveTarget);
                }}
                style={{ flex: 1 }}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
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
  },
  searchBox: {
    flex: 1,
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
  searchInput: { flex: 1, fontSize: 14, color: colors.ink, paddingVertical: 8 },
  filterBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBtnActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipsRow: { paddingHorizontal: spacing.base, paddingVertical: 10, gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12.5, fontWeight: '600', color: colors.slate },
  chipTextActive: { color: colors.white },
  typeStripRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: spacing.base,
    paddingBottom: 8,
  },
  typeFilterPill: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  typeFilterPillActive: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primary,
  },
  typeFilterText: { fontSize: 12, fontWeight: '600', color: colors.slate },
  typeFilterTextActive: { color: colors.primaryDark, fontWeight: '700' },
  filterDrawer: {
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.sm,
  },
  listContent: { padding: spacing.base, gap: 10, flexGrow: 1 },
  studentCard: { padding: 14 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  cardTopRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  rowMenuBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  code: { fontSize: 11.5, fontWeight: '700', color: colors.accentDark, letterSpacing: 0.4 },
  name: { fontSize: 15.5, fontWeight: '700', color: colors.ink, marginTop: 2 },
  meta: { fontSize: 12.5, color: colors.slateMuted, marginTop: 2 },
  cardDivider: { height: 1, backgroundColor: colors.surfaceAlt, marginVertical: 10 },
  cardStats: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statLabel: { fontSize: 11, color: colors.slateMuted },
  statVal: { fontSize: 12.5, fontWeight: '600', color: colors.ink, marginTop: 2 },
  dueVal: { fontSize: 14.5, fontWeight: '700', marginTop: 2 },
  footerLoading: { textAlign: 'center', color: colors.slateMuted, padding: 14, fontSize: 12.5 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.45)',
    justifyContent: 'center',
    padding: spacing.base,
  },
  menuSheet: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.base,
  },
  menuHeader: {
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceAlt,
  },
  menuTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  menuSub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
  },
  menuDangerItem: {
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
  },
  menuItemText: { fontSize: 14, fontWeight: '600', color: colors.ink },
  confirmCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  confirmTitle: { fontSize: 16, fontWeight: '700', color: colors.ink },
  confirmBody: { fontSize: 13, color: colors.slateMuted, marginTop: 8, lineHeight: 19 },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 8 },
});
