import React, { useCallback } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type Href, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme/tokens';
import type { BatchItem, FeeStatus, StudentType } from '@/types/api';
import { formatDate, formatINR, formatStudentType } from '@/utils/format';
import { formatStudentReference } from '@/utils/studentReference';

interface BatchDetailResponse extends BatchItem {
  students: {
    id: string;
    studentCode: string;
    studentReference?: string;
    rollNumber?: string | null;
    fullName: string;
    mobile: string;
    studentType?: StudentType | null;
    status: string;
    feeSummary: {
      totalPayable: number;
      paidAmount: number;
      remainingAmount: number;
      status: FeeStatus;
    };
  }[];
}

export default function BatchDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const isAdmin = useAuthStore((s) => s.isAdmin);

  const detailQuery = useQuery({
    queryKey: ['batch', id],
    queryFn: () => apiRequest<BatchDetailResponse>(`/api/academics/batches/${id}`),
    enabled: Boolean(id),
  });

  useFocusEffect(
    useCallback(() => {
      if (id) {
        void queryClient.invalidateQueries({ queryKey: ['batch', id] });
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
              Enrollment: {b.students.length} / {b.capacity} • Default Fee: {formatINR(b.defaultFee)}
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
              <View key={st.teacherId} style={styles.row}>
                <Text style={styles.rowTitle}>{st.fullName}</Text>
                <Text style={styles.rowSub}>{st.subject || 'Faculty'}</Text>
              </View>
            ))
          )}
        </EditorialCard>

        {/* Enrolled Students */}
        <EditorialCard style={styles.card}>
          <Text style={styles.sectionTitle}>Enrolled Students ({b.students.length})</Text>
          {b.students.length === 0 ? (
            <Text style={styles.muted}>No students enrolled in this batch.</Text>
          ) : (
            b.students.map((st) => (
              <Pressable
                key={st.id}
                onPress={() => router.push(`/(tabs)/students/${st.id}`)}
                style={styles.row}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.rollCode}>
                    {st.rollNumber ? `Roll No: ${st.rollNumber} • ` : ''}
                    {formatStudentType(st.studentType)}
                  </Text>
                  <Text style={styles.rowTitle}>{st.fullName}</Text>
                  <Text style={styles.rowSub}>
                    {st.studentReference ||
                      formatStudentReference({
                        batchCode: b.code,
                        batchName: b.name,
                        branchName: b.branch?.name,
                        rollNumber: st.rollNumber,
                        studentCode: st.studentCode,
                      })}{' '}
                    • {st.mobile}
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
            ))
          )}
        </EditorialCard>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 32 },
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
  muted: { fontSize: 13, color: colors.slateMuted },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
    gap: 10,
  },
  rollCode: { fontSize: 11.5, fontWeight: '700', color: colors.accentDark, marginBottom: 2 },
  rowTitle: { fontSize: 14, fontWeight: '600', color: colors.ink },
  rowSub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  dueAmt: { fontSize: 13.5, fontWeight: '700' },
});
