import React, { useEffect, useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery } from '@tanstack/react-query';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { apiRequest } from '@/api/client';
import { EmptyState, ErrorState } from '@/components/ui/StateViews';
import { colors, radius, spacing } from '@/theme/tokens';
import type { StudentListItem } from '@/types/api';
import { getStudentDisplayReference } from '@/utils/studentReference';

interface StudentsPageResponse {
  data: StudentListItem[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

interface StudentPickerFieldProps {
  label?: string;
  required?: boolean;
  value: string;
  selectedDisplayLabel?: string;
  placeholder?: string;
  enabled?: boolean;
  onSelect: (student: StudentListItem) => void;
}

function normalizeSearchQuery(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

function matchesStudentSearchLocally(student: StudentListItem, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  const q = normalizedQuery.toLowerCase();
  const ref = getStudentDisplayReference(student).toLowerCase();
  const fields = [
    student.fullName,
    student.firstName,
    student.fatherName,
    student.surname,
    student.mobile,
    student.alternateMobile,
    student.rollNumber,
    student.studentCode,
    ref,
    student.batch?.code,
    student.batch?.name,
    student.branch?.name,
  ];
  if (fields.some((f) => f && f.toLowerCase().includes(q))) {
    return true;
  }
  const compactDigits = normalizedQuery.replace(/[\s-]+/g, '');
  if (/^\d{4,}$/.test(compactDigits)) {
    if (
      student.mobile.includes(compactDigits) ||
      (student.alternateMobile || '').includes(compactDigits)
    ) {
      return true;
    }
  }
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    const combined = fields.filter(Boolean).join(' ').toLowerCase();
    return tokens.every((tok) => combined.includes(tok));
  }
  return false;
}

export function StudentPickerField({
  label = 'Select Student',
  required = true,
  value,
  selectedDisplayLabel,
  placeholder = 'Tap to search & select student',
  enabled = true,
  onSelect,
}: StudentPickerFieldProps) {
  const [open, setOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [cachedSelected, setCachedSelected] = useState<{ id: string; label: string } | null>(null);

  const normalizedInput = useMemo(() => normalizeSearchQuery(searchInput), [searchInput]);

  useEffect(() => {
    if (!open || !normalizedInput) return;
    const timer = setTimeout(() => {
      setDebouncedSearch(normalizedInput);
    }, 250);
    return () => clearTimeout(timer);
  }, [normalizedInput, open]);

  const handleSearchChange = (text: string) => {
    setSearchInput(text);
    if (!normalizeSearchQuery(text)) {
      setDebouncedSearch('');
    }
  };

  const studentsQuery = useInfiniteQuery({
    queryKey: ['students', 'collect-picker', debouncedSearch],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      apiRequest<StudentsPageResponse>('/api/students', {
        params: {
          status: 'ACTIVE',
          search: debouncedSearch || undefined,
          page: pageParam,
          limit: 25,
          sortBy: 'name',
          sortOrder: 'asc',
        },
      }),
    getNextPageParam: (lastPage) =>
      lastPage.pagination.page < lastPage.pagination.totalPages
        ? lastPage.pagination.page + 1
        : undefined,
    enabled: enabled && open,
    staleTime: 30 * 1000,
  });

  const allLoadedStudents = useMemo(() => {
    const rows = studentsQuery.data?.pages.flatMap((page) => page.data) ?? [];
    const seen = new Set<string>();
    const unique: StudentListItem[] = [];
    for (const row of rows) {
      if (!seen.has(row.id)) {
        seen.add(row.id);
        unique.push(row);
      }
    }
    return unique;
  }, [studentsQuery.data]);

  const visibleStudents = useMemo(() => {
    if (!normalizedInput) return allLoadedStudents;
    if (normalizedInput === debouncedSearch) return allLoadedStudents;
    return allLoadedStudents.filter((st) => matchesStudentSearchLocally(st, normalizedInput));
  }, [allLoadedStudents, debouncedSearch, normalizedInput]);

  const totalMatching = studentsQuery.data?.pages[0]?.pagination.total ?? visibleStudents.length;
  const isWaitingForSearch =
    open &&
    (normalizedInput !== debouncedSearch ||
      (studentsQuery.isFetching && !studentsQuery.isFetchingNextPage));

  const resolvedSelectedLabel = useMemo(() => {
    if (!value) return '';
    if (selectedDisplayLabel) return selectedDisplayLabel;
    const inLoaded = allLoadedStudents.find((st) => st.id === value);
    if (inLoaded) {
      return `${inLoaded.fullName} (${getStudentDisplayReference(inLoaded)})`;
    }
    if (cachedSelected && cachedSelected.id === value) {
      return cachedSelected.label;
    }
    return '';
  }, [value, selectedDisplayLabel, allLoadedStudents, cachedSelected]);

  const openModal = () => {
    if (!enabled) return;
    setSearchInput('');
    setDebouncedSearch('');
    setOpen(true);
  };

  const closeModal = () => {
    setOpen(false);
    setSearchInput('');
    setDebouncedSearch('');
  };

  const clearSearch = () => {
    setSearchInput('');
    setDebouncedSearch('');
  };

  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>
        {label}
        {required ? <Text style={styles.req}> *</Text> : null}
      </Text>
      <Pressable
        onPress={openModal}
        disabled={!enabled}
        style={[styles.trigger, !enabled && styles.triggerDisabled]}
        accessibilityRole="button"
        accessibilityLabel={label}
      >
        <Text
          style={[styles.triggerText, !resolvedSelectedLabel && styles.placeholder]}
          numberOfLines={1}
        >
          {resolvedSelectedLabel || placeholder}
        </Text>
        <Ionicons name="chevron-down" size={18} color={colors.slateMuted} />
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={closeModal}>
        <KeyboardAvoidingView
          style={styles.modalRoot}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <Pressable style={styles.backdrop} onPress={closeModal} />
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sheetTitle}>{label}</Text>
                <Text style={styles.sheetSubtitle}>
                  Search by name, mobile, reference, or roll number
                </Text>
              </View>
              <Pressable
                onPress={closeModal}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Close student selector"
              >
                <Ionicons name="close" size={22} color={colors.slate} />
              </Pressable>
            </View>

            <View style={styles.searchWrap}>
              <View style={styles.searchBox}>
                <Ionicons name="search-outline" size={18} color={colors.slateMuted} />
                <TextInput
                  value={searchInput}
                  onChangeText={handleSearchChange}
                  placeholder="Name, mobile, Student Ref, or roll no…"
                  placeholderTextColor={colors.slateLight}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="search"
                  style={styles.searchInput}
                />
                {searchInput.length > 0 ? (
                  <Pressable
                    onPress={clearSearch}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Clear search"
                  >
                    <Ionicons name="close-circle" size={19} color={colors.slateLight} />
                  </Pressable>
                ) : null}
              </View>
              {!studentsQuery.isError && !isWaitingForSearch && visibleStudents.length > 0 ? (
                <Text style={styles.countMeta}>
                  Showing {visibleStudents.length} of {totalMatching} student
                  {totalMatching === 1 ? '' : 's'}
                </Text>
              ) : null}
            </View>

            {studentsQuery.isError ? (
              <View style={styles.stateWrap}>
                <ErrorState
                  message={
                    studentsQuery.error instanceof Error
                      ? studentsQuery.error.message
                      : 'Unable to load students.'
                  }
                  onRetry={() => void studentsQuery.refetch()}
                />
              </View>
            ) : isWaitingForSearch && visibleStudents.length === 0 ? (
              <View style={styles.loadingWrap}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={styles.loadingText}>Searching students…</Text>
              </View>
            ) : (
              <FlatList
                data={visibleStudents}
                keyExtractor={(item) => item.id}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.listContent}
                onEndReached={() => {
                  if (
                    normalizedInput === debouncedSearch &&
                    studentsQuery.hasNextPage &&
                    !studentsQuery.isFetchingNextPage
                  ) {
                    void studentsQuery.fetchNextPage();
                  }
                }}
                onEndReachedThreshold={0.4}
                renderItem={({ item }) => {
                  const isSelected = item.id === value;
                  const refText = getStudentDisplayReference(item);
                  return (
                    <Pressable
                      onPress={() => {
                        setCachedSelected({
                          id: item.id,
                          label: `${item.fullName} (${refText})`,
                        });
                        onSelect(item);
                        closeModal();
                      }}
                      style={[styles.optionRow, isSelected && styles.optionSelected]}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text
                          style={[styles.optionLabel, isSelected && styles.optionLabelSelected]}
                        >
                          {item.fullName}
                        </Text>
                        <Text style={styles.optionRef}>
                          {refText}
                          {item.rollNumber ? ` • Roll ${item.rollNumber}` : ''}
                        </Text>
                        <Text style={styles.optionSub}>
                          {item.mobile}
                          {item.batch?.name ? ` • ${item.batch.name}` : ''}
                          {item.branch?.name ? ` • ${item.branch.name}` : ''}
                        </Text>
                      </View>
                      {isSelected ? (
                        <Ionicons name="checkmark-circle" size={20} color={colors.primary} />
                      ) : null}
                    </Pressable>
                  );
                }}
                ListFooterComponent={
                  studentsQuery.isFetchingNextPage ? (
                    <View style={styles.footerLoader}>
                      <ActivityIndicator size="small" color={colors.primary} />
                      <Text style={styles.footerLoaderText}>Loading more students…</Text>
                    </View>
                  ) : undefined
                }
                ListEmptyComponent={
                  <View style={styles.emptyWrap}>
                    <EmptyState
                      icon="people-outline"
                      title="No students found"
                      description={
                        normalizedInput
                          ? `No students matched "${normalizedInput}". Try a name, mobile number, Student Reference, or roll number.`
                          : 'No accessible students were found.'
                      }
                    />
                    {normalizedInput ? (
                      <Pressable onPress={clearSearch} style={styles.clearBtn}>
                        <Text style={styles.clearBtnText}>Clear Search</Text>
                      </Pressable>
                    ) : null}
                  </View>
                }
              />
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: spacing.md },
  label: { fontSize: 13, fontWeight: '600', color: colors.ink, marginBottom: 6 },
  req: { color: colors.overdue },
  trigger: {
    minHeight: 48,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  triggerDisabled: { opacity: 0.6, backgroundColor: colors.surfaceAlt },
  triggerText: { flex: 1, fontSize: 14, color: colors.ink },
  placeholder: { color: colors.slateLight },
  modalRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    maxHeight: '84%',
    minHeight: 340,
    paddingBottom: 20,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: spacing.base,
    paddingTop: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 10,
  },
  sheetTitle: { fontSize: 16, fontWeight: '700', color: colors.ink },
  sheetSubtitle: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  searchWrap: {
    paddingHorizontal: spacing.base,
    paddingTop: 10,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceAlt,
    backgroundColor: colors.surface,
    gap: 6,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    minHeight: 44,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.ink,
    paddingVertical: 8,
  },
  countMeta: { fontSize: 11.5, color: colors.slateMuted, fontWeight: '500' },
  listContent: { paddingBottom: 12 },
  optionRow: {
    paddingHorizontal: spacing.base,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceAlt,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  optionSelected: {
    backgroundColor: colors.primarySoft,
    borderBottomColor: colors.primaryBorder,
  },
  optionLabel: { fontSize: 14.5, color: colors.ink, fontWeight: '600' },
  optionLabelSelected: { color: colors.primaryDark, fontWeight: '700' },
  optionRef: { fontSize: 12, fontWeight: '700', color: colors.primary },
  optionSub: { fontSize: 12, color: colors.slateMuted },
  loadingWrap: {
    paddingVertical: 40,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: { fontSize: 13, color: colors.slateMuted },
  stateWrap: { padding: spacing.base },
  emptyWrap: { paddingHorizontal: spacing.base, paddingVertical: 16, alignItems: 'center' },
  clearBtn: {
    marginTop: 4,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: radius.sm,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
  },
  clearBtnText: { fontSize: 13, fontWeight: '700', color: colors.primaryDark },
  footerLoader: {
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  footerLoaderText: { fontSize: 12.5, color: colors.slateMuted },
});
