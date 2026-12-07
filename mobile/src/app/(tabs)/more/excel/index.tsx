import React, { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { Alert, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { OptionPicker } from '@/components/ui/OptionPicker';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { BatchItem } from '@/types/api';
import { downloadAndShareBackendFile } from '@/utils/files';

interface PreviewRow {
  rowNumber: number;
  studentCode?: string;
  fullName: string;
  fatherName: string;
  motherName?: string;
  mobile: string;
  alternateMobile?: string;
  email?: string;
  gender: 'MALE' | 'FEMALE' | 'OTHER';
  address?: string;
  courseCodeOrName?: string;
  batchCodeOrName?: string;
  totalCourseFees: number;
  discount: number;
  status: 'ACTIVE' | 'INACTIVE' | 'COMPLETED' | 'LEFT';
  isValid: boolean;
  isDuplicate: boolean;
  duplicateReason?: string;
  errors: string[];
}

interface PreviewResponse {
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  invalidCount: number;
  rows: PreviewRow[];
}

interface CommitResponse {
  importedCount: number;
  updatedCount: number;
  rejectedCount: number;
  rejectedRows: { rowNumber: number; fullName: string; mobile: string; reason: string }[];
}

export default function ExcelManagementScreen() {
  const queryClient = useQueryClient();
  const { hasPermission } = useAuthStore();
  const [selectedBatchId, setSelectedBatchId] = useState('ALL');
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [commitResult, setCommitResult] = useState<CommitResponse | null>(null);
  const [busyExport, setBusyExport] = useState<string | null>(null);

  const batchesQuery = useQuery({
    queryKey: ['batches'],
    queryFn: () => apiRequest<BatchItem[]>('/api/academics/batches'),
  });

  const previewMutation = useMutation({
    mutationFn: async () => {
      const picked = await DocumentPicker.getDocumentAsync({
        type: [
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.ms-excel',
          'text/csv',
        ],
        copyToCacheDirectory: true,
      });

      if (picked.canceled || !picked.assets?.length) {
        return null;
      }

      const file = picked.assets[0];
      const formData = new FormData();
      formData.append('file', {
        uri: file.uri,
        name: file.name || 'students.xlsx',
        type: file.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      } as unknown as Blob);

      return apiRequest<PreviewResponse>('/api/students/import/preview', {
        method: 'POST',
        body: formData,
      });
    },
    onSuccess: (res) => {
      if (res) {
        setCommitResult(null);
        setPreview(res);
      }
    },
    onError: (err) => {
      Alert.alert('Preview Failed', err instanceof ApiError ? err.message : 'Unable to parse spreadsheet');
    },
  });

  const commitMutation = useMutation({
    mutationFn: () => {
      const eligibleRows = (preview?.rows ?? []).filter(
        (r) => r.isValid && (!r.isDuplicate || overwriteExisting)
      );
      return apiRequest<CommitResponse>('/api/students/import/commit', {
        method: 'POST',
        body: JSON.stringify({
          overwriteExisting,
          rows: eligibleRows,
        }),
      });
    },
    onSuccess: (res) => {
      setCommitResult(res);
      setPreview(null);
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['batches'] });
      Alert.alert(
        'Import Completed',
        `Imported: ${res.importedCount}, Updated: ${res.updatedCount}, Rejected: ${res.rejectedCount}`
      );
    },
    onError: (err) => {
      Alert.alert('Import Error', err instanceof ApiError ? err.message : 'Unable to commit import');
    },
  });

  const runExport = async (key: string, path: string, filename: string, params?: Record<string, string>) => {
    try {
      setBusyExport(key);
      await downloadAndShareBackendFile({
        path,
        queryParams: params,
        filename,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
    } catch (err) {
      Alert.alert('Export Error', err instanceof Error ? err.message : 'Failed to export Excel file');
    } finally {
      setBusyExport(null);
    }
  };

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Excel Import & Export" subtitle="Validated bulk student & fee spreadsheets" showBack />

      <ScrollView contentContainerStyle={styles.body}>
        {/* Excel Import Section */}
        {hasPermission('canImportExcel') ? (
          <EditorialCard accent="primary" style={styles.card}>
            <Text style={typography.h2}>1. Import Students from Excel</Text>
            <Text style={styles.sub}>
              Download the sample template, upload your spreadsheet for row-level validation, and review duplicates before saving.
            </Text>

            <View style={styles.btnStack}>
              <Button
                title="Download Sample Excel Template"
                variant="secondary"
                compact
                loading={busyExport === 'template'}
                icon={<Ionicons name="download-outline" size={16} color={colors.primary} />}
                onPress={() =>
                  void runExport(
                    'template',
                    '/api/students/import/template',
                    'lakshya-students-template.xlsx'
                  )
                }
              />
              <Button
                title="Select & Validate Excel File (.xlsx)"
                loading={previewMutation.isPending}
                icon={<Ionicons name="cloud-upload-outline" size={18} color={colors.white} />}
                onPress={() => previewMutation.mutate()}
              />
            </View>

            {preview ? (
              <View style={styles.previewBox}>
                <Text style={styles.previewTitle}>Validation Summary ({preview.totalRows} rows)</Text>
                <View style={styles.countsRow}>
                  <StatusBadge label={`Valid: ${preview.validCount}`} tone="paid" />
                  <StatusBadge label={`Duplicates: ${preview.duplicateCount}`} tone="partial" />
                  <StatusBadge label={`Errors: ${preview.invalidCount}`} tone="overdue" />
                </View>

                <View style={styles.switchRow}>
                  <Text style={styles.switchLabel}>Overwrite existing duplicate students?</Text>
                  <Switch
                    value={overwriteExisting}
                    onValueChange={setOverwriteExisting}
                    trackColor={{ true: colors.primary }}
                  />
                </View>

                {preview.rows.slice(0, 12).map((row) => (
                  <View key={row.rowNumber} style={styles.rowItem}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle}>
                        Row {row.rowNumber}: {row.fullName || 'Unnamed'} ({row.mobile || 'No mobile'})
                      </Text>
                      {row.errors.length > 0 ? (
                        <Text style={styles.errLine}>{row.errors.join(' • ')}</Text>
                      ) : row.isDuplicate ? (
                        <Text style={styles.warnLine}>{row.duplicateReason}</Text>
                      ) : (
                        <Text style={styles.okLine}>
                          Ready • Fee ₹{row.totalCourseFees} (Disc ₹{row.discount})
                        </Text>
                      )}
                    </View>
                    <StatusBadge
                      label={!row.isValid ? 'INVALID' : row.isDuplicate ? 'DUPLICATE' : 'VALID'}
                      tone={!row.isValid ? 'overdue' : row.isDuplicate ? 'partial' : 'paid'}
                    />
                  </View>
                ))}

                <Button
                  title={`Confirm Import (${overwriteExisting ? preview.validCount + preview.duplicateCount : preview.validCount} rows)`}
                  variant="accent"
                  loading={commitMutation.isPending}
                  disabled={
                    (overwriteExisting ? preview.validCount + preview.duplicateCount : preview.validCount) === 0
                  }
                  onPress={() => commitMutation.mutate()}
                  style={{ marginTop: 12 }}
                />
              </View>
            ) : null}

            {commitResult && commitResult.rejectedRows.length > 0 ? (
              <View style={styles.errReport}>
                <Text style={styles.previewTitle}>Rejected Rows Report ({commitResult.rejectedCount})</Text>
                {commitResult.rejectedRows.map((rej) => (
                  <Text key={rej.rowNumber} style={styles.errLine}>
                    Row {rej.rowNumber} ({rej.fullName}): {rej.reason}
                  </Text>
                ))}
              </View>
            ) : null}
          </EditorialCard>
        ) : null}

        {/* Excel Export Section */}
        {hasPermission('canExportData') ? (
          <EditorialCard style={styles.card}>
            <Text style={typography.h2}>2. Export Academy Spreadsheets</Text>
            <Text style={styles.sub}>Filter by batch before exporting Excel files.</Text>

            <View style={{ marginTop: 12 }}>
              <OptionPicker
                label="Filter by Batch"
                value={selectedBatchId}
                onSelect={setSelectedBatchId}
                options={[
                  { label: 'All Batches', value: 'ALL' },
                  ...(batchesQuery.data ?? []).map((b) => ({
                    label: `${b.name} (${b.code})`,
                    value: b.id,
                  })),
                ]}
              />
            </View>

            <View style={styles.btnStack}>
              <Button
                title="Export Students & Fee Ledgers"
                variant="secondary"
                compact
                loading={busyExport === 'students'}
                onPress={() =>
                  void runExport('students', '/api/students/export/xlsx', 'lakshya-students.xlsx', {
                    batchId: selectedBatchId,
                    mode: 'all',
                  })
                }
              />
              <Button
                title="Export Pending Dues Only"
                variant="secondary"
                compact
                loading={busyExport === 'pending'}
                onPress={() =>
                  void runExport('pending', '/api/students/export/xlsx', 'lakshya-pending-fees.xlsx', {
                    batchId: selectedBatchId,
                    mode: 'pending',
                  })
                }
              />
              <Button
                title="Export Batch-Wise Fee Summary"
                variant="secondary"
                compact
                loading={busyExport === 'batch'}
                onPress={() =>
                  void runExport('batch', '/api/reports/export/xlsx', 'lakshya-batch-fees.xlsx', {
                    reportType: 'batch',
                    batchId: selectedBatchId,
                  })
                }
              />
              <Button
                title="Export Payment Collection History"
                variant="secondary"
                compact
                loading={busyExport === 'collections'}
                onPress={() =>
                  void runExport(
                    'collections',
                    '/api/reports/export/xlsx',
                    'lakshya-payment-history.xlsx',
                    { reportType: 'collections', batchId: selectedBatchId }
                  )
                }
              />
            </View>
          </EditorialCard>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 32 },
  card: { marginBottom: spacing.base },
  sub: { fontSize: 12.5, color: colors.slateMuted, marginTop: 4, lineHeight: 18 },
  btnStack: { gap: 10, marginTop: 12 },
  previewBox: {
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  previewTitle: { fontSize: 14, fontWeight: '700', color: colors.primary, marginBottom: 8 },
  countsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
  },
  switchLabel: { fontSize: 12.5, fontWeight: '600', color: colors.ink, flex: 1 },
  rowItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
    gap: 8,
  },
  rowTitle: { fontSize: 12.5, fontWeight: '600', color: colors.ink },
  errLine: { fontSize: 11.5, color: colors.overdue, marginTop: 2 },
  warnLine: { fontSize: 11.5, color: colors.partial, marginTop: 2 },
  okLine: { fontSize: 11.5, color: colors.paid, marginTop: 2 },
  errReport: {
    marginTop: 12,
    backgroundColor: colors.overdueBg,
    borderRadius: radius.md,
    padding: 10,
    gap: 4,
  },
});
