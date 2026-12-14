import React, { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import {
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { OptionPicker } from '@/components/ui/OptionPicker';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { BatchItem, CourseItem, StudentListItem } from '@/types/api';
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
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [studentTypeFilter, setStudentTypeFilter] = useState('ALL');
  const [batchId, setBatchId] = useState('ALL');
  const [courseId, setCourseId] = useState('ALL');
  const [sortOption, setSortOption] = useState('createdAt:desc');
  const [showFilters, setShowFilters] = useState(false);

  const [sortBy, sortOrder] = sortOption.split(':');

  const batchesQuery = useQuery({
    queryKey: ['batches', 'filter'],
    queryFn: () => apiRequest<BatchItem[]>('/api/academics/batches'),
  });

  const coursesQuery = useQuery({
    queryKey: ['courses', 'filter'],
    queryFn: () => apiRequest<CourseItem[]>('/api/academics/courses'),
  });

  const studentsQuery = useInfiniteQuery({
    queryKey: [
      'students',
      { search, statusFilter, studentTypeFilter, batchId, courseId, sortBy, sortOrder },
    ],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      apiRequest<StudentsPageResponse>('/api/students', {
        params: {
          search: search.trim() || undefined,
          status: statusFilter,
          studentType: studentTypeFilter !== 'ALL' ? studentTypeFilter : undefined,
          batchId,
          courseId,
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
            label="Course"
            value={courseId}
            onSelect={setCourseId}
            options={[
              { label: 'All Courses', value: 'ALL' },
              ...(coursesQuery.data ?? []).map((c) => ({ label: c.name, value: c.id })),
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
                      {item.course.name} • {item.batch.name}
                    </Text>
                  </View>
                  <StatusBadge label={item.feeSummary.status} />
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
  code: { fontSize: 11.5, fontWeight: '700', color: colors.accentDark, letterSpacing: 0.4 },
  name: { fontSize: 15.5, fontWeight: '700', color: colors.ink, marginTop: 2 },
  meta: { fontSize: 12.5, color: colors.slateMuted, marginTop: 2 },
  cardDivider: { height: 1, backgroundColor: colors.surfaceAlt, marginVertical: 10 },
  cardStats: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statLabel: { fontSize: 11, color: colors.slateMuted },
  statVal: { fontSize: 12.5, fontWeight: '600', color: colors.ink, marginTop: 2 },
  dueVal: { fontSize: 14.5, fontWeight: '700', marginTop: 2 },
  footerLoading: { textAlign: 'center', color: colors.slateMuted, padding: 14, fontSize: 12.5 },
});
