import React, { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { type Href, router } from 'expo-router';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { OptionPicker } from '@/components/ui/OptionPicker';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { BatchItem } from '@/types/api';
import { downloadAndShareBackendFile } from '@/utils/files';

export default function ExcelManagementScreen() {
  const { hasPermission } = useAuthStore();
  const [selectedExportBatchId, setSelectedExportBatchId] = useState('ALL');
  const [selectedImportBatchId, setSelectedImportBatchId] = useState('');
  const [busyExport, setBusyExport] = useState<string | null>(null);

  const batchesQuery = useQuery({
    queryKey: ['batches'],
    queryFn: () => apiRequest<BatchItem[]>('/api/academics/batches'),
  });

  const activeBatches = (batchesQuery.data ?? []).filter((b) => b.isActive && !b.isArchived);
  const resolvedImportBatchId =
    selectedImportBatchId && activeBatches.some((b) => b.id === selectedImportBatchId)
      ? selectedImportBatchId
      : activeBatches[0]?.id ?? '';

  const runExport = async (
    key: string,
    path: string,
    filename: string,
    params?: Record<string, string>
  ) => {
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
      <ScreenHeader
        title="Excel Import & Export"
        subtitle="Batch-locked bulk student admissions & academy spreadsheets"
        showBack
      />

      <ScrollView contentContainerStyle={styles.body}>
        {/* Batch-Wise Bulk Admission Workflow */}
        {hasPermission('canImportExcel') ? (
          <EditorialCard accent="primary" style={styles.card}>
            <Text style={typography.h2}>1. Batch-Wise Bulk Student Import</Text>
            <Text style={styles.sub}>
              Bulk student admissions now use the unified 11-column Excel / CSV workflow inside Batch Details so Branch, Course, Class, Academic Year, and Batch are automatically locked and Roll Numbers are checked per batch.
            </Text>

            <View style={styles.noticeBox}>
              <Ionicons name="information-circle-outline" size={18} color={colors.primaryDark} />
              <Text style={styles.noticeText}>
                Open Batch Details → Import Students from Excel / CSV, or select an active batch below to launch the Batch Import Wizard directly. Student fees can be configured afterward in Fees Management.
              </Text>
            </View>

            <View style={{ marginTop: 12 }}>
              <OptionPicker
                label="Select Target Batch for Import"
                value={resolvedImportBatchId}
                onSelect={setSelectedImportBatchId}
                options={activeBatches.map((b) => ({
                  label: `${b.name} (${b.code})`,
                  subtitle: `${b.branch.name} • ${b.course.name}`,
                  value: b.id,
                }))}
                emptyMessage="No active batches available. Create an active batch first."
              />
            </View>

            <View style={styles.btnStack}>
              <Button
                title="Open Batch Import Wizard (Excel / CSV)"
                disabled={!resolvedImportBatchId}
                icon={<Ionicons name="cloud-upload-outline" size={18} color={colors.white} />}
                onPress={() => {
                  if (!resolvedImportBatchId) return;
                  router.push({
                    pathname: '/(tabs)/batches/import',
                    params: { batchId: resolvedImportBatchId },
                  } as unknown as Href);
                }}
              />
              <Button
                title="Browse Batches & Open Batch Details"
                variant="secondary"
                compact
                icon={<Ionicons name="layers-outline" size={16} color={colors.primaryDark} />}
                onPress={() => router.push('/(tabs)/batches' as Href)}
              />
            </View>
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
                value={selectedExportBatchId}
                onSelect={setSelectedExportBatchId}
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
                    batchId: selectedExportBatchId,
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
                    batchId: selectedExportBatchId,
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
                    batchId: selectedExportBatchId,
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
                    { reportType: 'collections', batchId: selectedExportBatchId }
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
  noticeBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 12,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.md,
    padding: 10,
  },
  noticeText: { flex: 1, fontSize: 12, color: colors.primaryDark, lineHeight: 17 },
  btnStack: { gap: 10, marginTop: 12 },
});
