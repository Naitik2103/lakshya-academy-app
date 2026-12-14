import React, { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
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
import { apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { BatchItem, FeeStatus, StudentType } from '@/types/api';
import { downloadAndShareBackendFile } from '@/utils/files';
import { formatINR, formatStudentType } from '@/utils/format';
import { formatStudentReference } from '@/utils/studentReference';

interface BatchSummaryStudentRow {
  id: string;
  studentCode: string;
  studentReference?: string;
  rollNumber?: string | null;
  fullName: string;
  fatherName?: string | null;
  mobile: string;
  email?: string | null;
  studentType?: StudentType | null;
  status: string;
  isActive?: boolean;
  feeSummary: {
    totalPayable: number;
    paidAmount: number;
    remainingAmount: number;
    status: FeeStatus;
  };
}

interface BatchSummaryDetailResponse extends BatchItem {
  students: BatchSummaryStudentRow[];
}

export default function BatchSummaryDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [search, setSearch] = useState('');
  const [downloading, setDownloading] = useState<'xlsx' | 'pdf' | null>(null);

  const detailQuery = useQuery({
    queryKey: ['batch-summary', id],
    queryFn: () => apiRequest<BatchSummaryDetailResponse>(`/api/academics/batches/${id}`),
    enabled: Boolean(id),
  });

  const filteredStudents = useMemo(() => {
    const list = detailQuery.data?.students ?? [];
    if (!search.trim()) return list;
    const q = search.trim().toLowerCase();
    return list.filter(
      (s) =>
        s.fullName.toLowerCase().includes(q) ||
        (s.rollNumber || '').toLowerCase().includes(q) ||
        (s.studentReference || '').toLowerCase().includes(q) ||
        s.studentCode.toLowerCase().includes(q) ||
        s.mobile.toLowerCase().includes(q)
    );
  }, [detailQuery.data?.students, search]);

  const handleDownload = async (kind: 'xlsx' | 'pdf') => {
    const batch = detailQuery.data;
    if (!batch) return;

    const safeName =
      batch.name.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || batch.code;
    const dateTag = new Date().toISOString().slice(0, 10);

    try {
      setDownloading(kind);
      if (kind === 'xlsx') {
        await downloadAndShareBackendFile({
          path: `/api/academics/batches/${batch.id}/summary/export/xlsx`,
          filename: `Lakshya_Academy_${safeName}_Summary_${dateTag}.xlsx`,
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          dialogTitle: `${batch.name} Student Register (Excel)`,
        });
      } else {
        await downloadAndShareBackendFile({
          path: `/api/academics/batches/${batch.id}/summary/export/pdf`,
          filename: `Lakshya_Academy_${safeName}_Summary_${dateTag}.pdf`,
          mimeType: 'application/pdf',
          dialogTitle: `${batch.name} Student Register (PDF)`,
        });
      }
    } catch (err) {
      Alert.alert(
        'Download Failed',
        err instanceof Error ? err.message : 'Unable to download batch register.'
      );
    } finally {
      setDownloading(null);
    }
  };

  if (detailQuery.isLoading) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Batch Summary" showBack />
        <LoadingState message="Loading batch student register…" />
      </View>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Batch Summary" showBack />
        <ErrorState
          message={detailQuery.error instanceof Error ? detailQuery.error.message : undefined}
          onRetry={() => void detailQuery.refetch()}
        />
      </View>
    );
  }

  const b = detailQuery.data;
  const activeCount =
    b.financials?.activeStudentCount ??
    b.students.filter((st) => st.isActive !== false && st.status === 'ACTIVE').length;

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={b.name}
        subtitle={`${b.branch.name} • ${b.timing}`}
        showBack
      />

      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={
          <RefreshControl
            refreshing={detailQuery.isRefetching}
            onRefresh={() => void detailQuery.refetch()}
            tintColor={colors.primary}
          />
        }
      >
        <EditorialCard accent="primary" style={styles.card}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.batchTitle}>{b.name}</Text>
              <Text style={styles.batchSub}>
                {b.branch.name} • {b.timing}
              </Text>
            </View>
            <StatusBadge label={b.isActive ? 'ACTIVE' : 'INACTIVE'} />
          </View>

          <View style={styles.statsStrip}>
            <View style={styles.statBadge}>
              <Text style={styles.statBadgeLabel}>Active Students</Text>
              <Text style={styles.statBadgeVal}>
                {activeCount} / {b.capacity}
              </Text>
            </View>
            <View style={styles.statBadge}>
              <Text style={styles.statBadgeLabel}>Total Enrolled</Text>
              <Text style={styles.statBadgeVal}>{b.students.length}</Text>
            </View>
          </View>

          <View style={styles.finGrid}>
            <View style={styles.finCell}>
              <Text style={styles.finLabel}>Total Fees</Text>
              <Text style={[styles.finVal, typography.tabular]}>
                {formatINR(b.financials?.totalPayable ?? 0)}
              </Text>
            </View>
            <View style={styles.finCell}>
              <Text style={styles.finLabel}>Paid</Text>
              <Text style={[styles.finVal, typography.tabular, { color: colors.paid }]}>
                {formatINR(b.financials?.totalCollected ?? 0)}
              </Text>
            </View>
            <View style={[styles.finCell, { alignItems: 'flex-end' }]}>
              <Text style={styles.finLabel}>Remaining</Text>
              <Text style={[styles.finVal, typography.tabular, { color: colors.overdue }]}>
                {formatINR(b.financials?.totalPending ?? 0)}
              </Text>
            </View>
          </View>

          <View style={styles.exportRow}>
            <Button
              title="Download Excel"
              variant="secondary"
              compact
              loading={downloading === 'xlsx'}
              icon={<Ionicons name="grid-outline" size={16} color={colors.primaryDark} />}
              onPress={() => void handleDownload('xlsx')}
              style={{ flex: 1 }}
            />
            <Button
              title="Download PDF"
              compact
              loading={downloading === 'pdf'}
              icon={<Ionicons name="document-text-outline" size={16} color={colors.white} />}
              onPress={() => void handleDownload('pdf')}
              style={{ flex: 1 }}
            />
          </View>
        </EditorialCard>

        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={colors.slateMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Filter batch students by name, roll no, or mobile…"
            placeholderTextColor={colors.slateLight}
            style={styles.searchInput}
          />
          {search ? (
            <Pressable onPress={() => setSearch('')} hitSlop={8}>
              <Ionicons name="close-circle" size={18} color={colors.slateLight} />
            </Pressable>
          ) : null}
        </View>

        <EditorialCard style={styles.card}>
          <Text style={styles.sectionTitle}>
            Student Register ({filteredStudents.length})
          </Text>

          {filteredStudents.length === 0 ? (
            <EmptyState
              icon="people-outline"
              title="No students found"
              description={
                b.students.length === 0
                  ? 'No students are assigned to this batch yet.'
                  : 'No students matched your search filter.'
              }
            />
          ) : (
            filteredStudents.map((st) => {
              const refText =
                st.studentReference ||
                formatStudentReference({
                  batchCode: b.code,
                  batchName: b.name,
                  branchName: b.branch.name,
                  rollNumber: st.rollNumber,
                  studentCode: st.studentCode,
                });

              return (
                <Pressable
                  key={st.id}
                  onPress={() => router.push(`/(tabs)/students/${st.id}`)}
                  style={styles.studentRow}
                >
                  <View style={styles.studentTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rollText}>
                        {st.rollNumber ? `Roll ${st.rollNumber} • ` : ''}
                        {refText}
                      </Text>
                      <Text style={styles.studentName}>{st.fullName}</Text>
                      <Text style={styles.studentMeta}>
                        {st.mobile}
                        {st.studentType ? ` • ${formatStudentType(st.studentType)}` : ''}
                        {st.status !== 'ACTIVE' ? ` • ${st.status}` : ''}
                      </Text>
                    </View>
                    <StatusBadge label={st.feeSummary.status} />
                  </View>

                  <View style={styles.studentFinRow}>
                    <View style={styles.studentFinCell}>
                      <Text style={styles.finLabel}>Total</Text>
                      <Text style={[styles.studentFinVal, typography.tabular]}>
                        {formatINR(st.feeSummary.totalPayable)}
                      </Text>
                    </View>
                    <View style={styles.studentFinCell}>
                      <Text style={styles.finLabel}>Paid</Text>
                      <Text style={[styles.studentFinVal, typography.tabular, { color: colors.paid }]}>
                        {formatINR(st.feeSummary.paidAmount)}
                      </Text>
                    </View>
                    <View style={[styles.studentFinCell, { alignItems: 'flex-end' }]}>
                      <Text style={styles.finLabel}>Remaining</Text>
                      <Text
                        style={[
                          styles.studentFinVal,
                          typography.tabular,
                          {
                            color:
                              st.feeSummary.remainingAmount > 0 ? colors.overdue : colors.paid,
                          },
                        ]}
                      >
                        {formatINR(st.feeSummary.remainingAmount)}
                      </Text>
                    </View>
                  </View>
                </Pressable>
              );
            })
          )}
        </EditorialCard>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 32, gap: 12 },
  card: { marginBottom: 0 },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  batchTitle: { fontSize: 17, fontWeight: '700', color: colors.ink },
  batchSub: { fontSize: 12.5, color: colors.slateMuted, marginTop: 3 },
  statsStrip: { flexDirection: 'row', gap: 10, marginTop: 12 },
  statBadge: {
    flex: 1,
    backgroundColor: colors.primarySoft,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  statBadgeLabel: { fontSize: 11, fontWeight: '600', color: colors.primaryDark },
  statBadgeVal: { fontSize: 14, fontWeight: '700', color: colors.ink, marginTop: 2 },
  finGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 10,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    padding: 10,
    gap: 8,
  },
  finCell: { flex: 1 },
  finLabel: { fontSize: 11, color: colors.slateMuted },
  finVal: { fontSize: 14, fontWeight: '700', color: colors.ink, marginTop: 2 },
  exportRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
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
  sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.primary, marginBottom: 4 },
  studentRow: {
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
    gap: 8,
  },
  studentTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  rollText: { fontSize: 11.5, fontWeight: '700', color: colors.accentDark },
  studentName: { fontSize: 14.5, fontWeight: '700', color: colors.ink, marginTop: 2 },
  studentMeta: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  studentFinRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 8,
  },
  studentFinCell: { flex: 1 },
  studentFinVal: { fontSize: 12.5, fontWeight: '700', color: colors.ink, marginTop: 1 },
});
