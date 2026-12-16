import React, { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ApiError, apiRequest, buildApiUrl, getAuthHeaders } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type {
  BatchImportCommitResponse,
  BatchImportPreviewResponse,
  BatchImportPreviewRow,
  BatchImportResolutionAction,
  BatchItem,
} from '@/types/api';
import {
  buildSpreadsheetUploadFormData,
  downloadAndShareBackendFile,
  saveTextAndShareFile,
} from '@/utils/files';
import { formatStudentType } from '@/utils/format';
import { resolveStudentFullName } from '@/utils/studentValidation';

type RowFilter = 'ALL' | 'VALID' | 'MATCHES' | 'ISSUES';
type RowResolutionChoice = { action: BatchImportResolutionAction; existingStudentId?: string };

function generateIdempotencyKey(): string {
  return `imp_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export default function BatchImportStudentsScreen() {
  const { batchId } = useLocalSearchParams<{ batchId: string }>();
  const queryClient = useQueryClient();

  const [busyDownload, setBusyDownload] = useState<'xlsx' | 'csv' | 'instructions' | 'errors' | null>(null);
  const [pickedFileInfo, setPickedFileInfo] = useState<{ name: string; ext: string } | null>(null);
  const [preview, setPreview] = useState<BatchImportPreviewResponse | null>(null);
  const [resolutions, setResolutions] = useState<Record<number, RowResolutionChoice>>({});
  const [parseError, setParseError] = useState<string | null>(null);
  const [rowFilter, setRowFilter] = useState<RowFilter>('ALL');
  const [visibleLimit, setVisibleLimit] = useState(25);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => generateIdempotencyKey());
  const [commitResult, setCommitResult] = useState<BatchImportCommitResponse | null>(null);

  const batchQuery = useQuery({
    queryKey: ['batch', batchId],
    queryFn: () => apiRequest<BatchItem>(`/api/academics/batches/${batchId}`),
    enabled: Boolean(batchId),
  });

  const previewMutation = useMutation({
    mutationFn: async () => {
      const picked = await DocumentPicker.getDocumentAsync({
        type: [
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.ms-excel',
          'text/csv',
          'application/csv',
          'text/comma-separated-values',
          'text/plain',
        ],
        copyToCacheDirectory: true,
      });

      if (picked.canceled || !picked.assets?.length) {
        return null;
      }

      const asset = picked.assets[0];
      const name = asset.name || 'students-import.xlsx';
      const extMatch = name.toLowerCase().match(/\.(xlsx|xls|csv)$/);
      if (!extMatch) {
        throw new Error('Only .xlsx, .xls, and .csv files are supported.');
      }

      setPickedFileInfo({ name, ext: extMatch[1].toUpperCase() });
      setParseError(null);

      const { formData } = await buildSpreadsheetUploadFormData({
        uri: asset.uri,
        name,
        mimeType: asset.mimeType,
        size: asset.size,
        file: asset.file,
      });

      return apiRequest<BatchImportPreviewResponse>(
        `/api/students/batches/${batchId}/import/preview`,
        {
          method: 'POST',
          body: formData,
        }
      );
    },
    onSuccess: (res) => {
      if (!res) return;
      setCommitResult(null);
      const initialResolutions: Record<number, RowResolutionChoice> = {};
      for (const r of res.rows) {
        if (r.matchStatus === 'EXISTING_STUDENT_MATCH') {
          initialResolutions[r.rowNumber] = {
            action: r.suggestedAction ?? 'ENROLL_EXISTING',
            existingStudentId: r.matchedStudents?.[0]?.id,
          };
        }
      }
      setResolutions(initialResolutions);
      setPreview(res);
      setRowFilter('ALL');
      setVisibleLimit(25);
      setIdempotencyKey(generateIdempotencyKey());
    },
    onError: (err) => {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
          ? err.message
          : 'Unable to parse and validate file.';
      setPreview(null);
      setParseError(msg);
      Alert.alert('Validation Error', msg);
    },
  });

  const validRows = useMemo(
    () => (preview?.rows ?? []).filter((r) => r.isValid && !r.isDuplicate),
    [preview]
  );

  const matchRows = useMemo(
    () =>
      (preview?.rows ?? []).filter(
        (r) => r.matchStatus === 'EXISTING_STUDENT_MATCH' && r.isValid && !r.isDuplicate
      ),
    [preview]
  );

  const errorRows = useMemo(
    () => (preview?.rows ?? []).filter((r) => !r.isValid || r.isDuplicate),
    [preview]
  );

  const resolvedCommitRows = useMemo(
    () =>
      validRows.filter((r) => {
        if (r.matchStatus !== 'EXISTING_STUDENT_MATCH') return true;
        const choice = resolutions[r.rowNumber]?.action;
        return choice !== 'SKIP';
      }),
    [validRows, resolutions]
  );

  const filteredRows = useMemo(() => {
    if (!preview) return [];
    if (rowFilter === 'VALID') return validRows;
    if (rowFilter === 'MATCHES') return matchRows;
    if (rowFilter === 'ISSUES') return errorRows;
    return preview.rows;
  }, [preview, rowFilter, validRows, matchRows, errorRows]);

  const displayedRows = useMemo(
    () => filteredRows.slice(0, visibleLimit),
    [filteredRows, visibleLimit]
  );

  const commitMutation = useMutation({
    mutationFn: () => {
      const rowsPayload = validRows.map((r) => {
        const resChoice = r.matchStatus === 'EXISTING_STUDENT_MATCH' ? resolutions[r.rowNumber] : undefined;
        return {
          rowNumber: r.rowNumber,
          firstName: r.firstName,
          fatherName: r.fatherName,
          surname: r.surname,
          rollNumber: r.rollNumber,
          mobile: r.mobile,
          alternateMobile: r.alternateMobile,
          dob: r.dob,
          gender: r.gender,
          address: r.address,
          studentType: r.studentType,
          email: r.email,
          branchName: r.branchName,
          courseName: r.courseName,
          className: r.className,
          batchName: r.batchName,
          ...(resChoice
            ? {
                resolutionAction: resChoice.action,
                existingStudentId:
                  resChoice.action === 'ENROLL_EXISTING' ? resChoice.existingStudentId : undefined,
              }
            : {}),
        };
      });

      return apiRequest<BatchImportCommitResponse>(
        `/api/students/batches/${batchId}/import/commit`,
        {
          method: 'POST',
          body: JSON.stringify({
            importIdempotencyKey: idempotencyKey,
            rows: rowsPayload,
          }),
        }
      );
    },
    onSuccess: (res) => {
      setConfirmModalOpen(false);
      setCommitResult(res);
      setPreview(null);
      void queryClient.invalidateQueries({ queryKey: ['batch', batchId] });
      void queryClient.invalidateQueries({ queryKey: ['batches'] });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['fees'] });
      void queryClient.invalidateQueries({ queryKey: ['receipts'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => {
      setConfirmModalOpen(false);
      const msg = err instanceof ApiError ? err.message : 'Unable to complete batch import.';
      Alert.alert('Import Failed', msg);
    },
  });

  const downloadTemplate = async (kind: 'xlsx' | 'csv' | 'instructions') => {
    if (!batchQuery.data) return;
    const batch = batchQuery.data;
    const safeCode = batch.code.replace(/[^A-Za-z0-9_-]/g, '-');
    const formatParam =
      kind === 'xlsx' ? 'xlsx' : kind === 'csv' ? 'csv' : 'csv-instructions';
    const filename =
      kind === 'xlsx'
        ? `lakshya-${safeCode}-students-template.xlsx`
        : kind === 'csv'
        ? `lakshya-${safeCode}-students-template.csv`
        : `lakshya-${safeCode}-csv-instructions.txt`;
    const mimeType =
      kind === 'xlsx'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : kind === 'csv'
        ? 'text/csv'
        : 'text/plain';

    try {
      setBusyDownload(kind);
      await downloadAndShareBackendFile({
        path: `/api/students/batches/${batch.id}/import/template`,
        queryParams: { format: formatParam },
        filename,
        mimeType,
        dialogTitle: filename,
      });
    } catch (err) {
      Alert.alert('Download Error', err instanceof Error ? err.message : 'Unable to download template');
    } finally {
      setBusyDownload(null);
    }
  };

  const downloadErrorReport = async () => {
    if (!preview || errorRows.length === 0) return;
    try {
      setBusyDownload('errors');
      const url = buildApiUrl(`/api/students/batches/${preview.batch.id}/import/errors-report`);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({ rows: errorRows }),
      });
      if (!res.ok) {
        throw new Error(`Failed to generate error report (${res.status})`);
      }
      const csvText = await res.text();
      const safeCode = preview.batch.code.replace(/[^A-Za-z0-9_-]/g, '-');
      await saveTextAndShareFile({
        content: csvText,
        filename: `lakshya-${safeCode}-import-errors.csv`,
        mimeType: 'text/csv',
        dialogTitle: 'Share Validation Error Report',
      });
    } catch (err) {
      Alert.alert('Report Error', err instanceof Error ? err.message : 'Unable to export error report');
    } finally {
      setBusyDownload(null);
    }
  };

  if (!batchId) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Batch Student Import" showBack />
        <ErrorState message="Select a batch from Batch Details before importing students." />
      </View>
    );
  }

  if (batchQuery.isLoading) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Batch Student Import" showBack />
        <LoadingState message="Loading locked batch details…" />
      </View>
    );
  }

  if (batchQuery.isError || !batchQuery.data) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Batch Student Import" showBack />
        <ErrorState
          message={batchQuery.error instanceof Error ? batchQuery.error.message : undefined}
          onRetry={() => void batchQuery.refetch()}
        />
      </View>
    );
  }

  const batch = batchQuery.data;
  const enrolledCount = batch.financials?.studentCount ?? batch._count?.students ?? 0;
  const remainingSeats = Math.max(0, batch.capacity - enrolledCount);
  const canConfirmImport = Boolean(
    preview &&
      resolvedCommitRows.length > 0 &&
      resolvedCommitRows.length <= preview.batch.remainingCapacity
  );

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Batch Student Import"
        subtitle={`${batch.name} (${batch.code})`}
        showBack
      />

      <ScrollView contentContainerStyle={styles.body}>
        {/* Locked Batch Header */}
        <EditorialCard accent="primary" style={styles.card}>
          <View style={styles.lockHeader}>
            <View style={styles.lockPill}>
              <Ionicons name="lock-closed" size={12} color={colors.primaryDark} />
              <Text style={styles.lockPillText}>LOCKED IMPORT DESTINATION</Text>
            </View>
            <StatusBadge
              label={`${enrolledCount} / ${batch.capacity} Enrolled`}
              tone={remainingSeats === 0 ? 'overdue' : 'paid'}
            />
          </View>

          <Text style={styles.batchName}>{batch.name}</Text>
          <Text style={styles.batchMeta}>
            Code: {batch.code} • {batch.branch.name}
          </Text>
          <Text style={styles.batchSub}>
            Timing: {batch.timing} • Remaining Seats: {remainingSeats}
          </Text>
          <Text style={styles.batchHint}>
            All imported students will be assigned directly to this batch, with Branch automatically derived. Spreadsheet rows with mismatched Branch or Batch values are rejected.
          </Text>
        </EditorialCard>

        {/* Step 1: Templates */}
        <EditorialCard style={styles.card}>
          <Text style={styles.sectionTitle}>1. Download Official Templates</Text>
          <Text style={styles.muted}>
            11-column admission template pre-locked to this batch: Student Name, Father&apos;s Name, Surname, Roll Number, Mobile, Alternate Mobile, DOB, Gender, Address, Student Type (Hosteller/Travelling), and Email. Fees are managed separately in Fees Management.
          </Text>
          <View style={styles.btnStack}>
            <Button
              title="Download Excel Template (.xlsx)"
              variant="secondary"
              compact
              loading={busyDownload === 'xlsx'}
              icon={<Ionicons name="grid-outline" size={16} color={colors.primaryDark} />}
              onPress={() => void downloadTemplate('xlsx')}
            />
            <Button
              title="Download CSV Template (.csv)"
              variant="secondary"
              compact
              loading={busyDownload === 'csv'}
              icon={<Ionicons name="document-text-outline" size={16} color={colors.primaryDark} />}
              onPress={() => void downloadTemplate('csv')}
            />
            <Button
              title="Download CSV Field Instructions (.txt)"
              variant="ghost"
              compact
              loading={busyDownload === 'instructions'}
              icon={<Ionicons name="information-circle-outline" size={16} color={colors.primary} />}
              onPress={() => void downloadTemplate('instructions')}
            />
          </View>
        </EditorialCard>

        {/* Step 2: Upload & Validate */}
        <EditorialCard style={styles.card}>
          <Text style={styles.sectionTitle}>2. Upload Filled Excel or CSV File</Text>
          <Text style={styles.muted}>
            Supported formats: .xlsx, .xls, and UTF-8 .csv (max 10 MB, up to 2,000 rows).
          </Text>

          <View style={{ marginTop: 12 }}>
            <Button
              title={
                previewMutation.isPending
                  ? 'Parsing & Validating…'
                  : preview
                  ? 'Upload Corrected File (Retry)'
                  : 'Select Excel / CSV File (.xlsx, .xls, .csv)'
              }
              loading={previewMutation.isPending}
              icon={<Ionicons name="cloud-upload-outline" size={18} color={colors.white} />}
              onPress={() => previewMutation.mutate()}
            />
          </View>

          {pickedFileInfo ? (
            <View style={styles.fileBar}>
              <View style={{ flex: 1 }}>
                <Text style={styles.fileLabel}>Selected File</Text>
                <Text style={styles.fileName} numberOfLines={1}>
                  {pickedFileInfo.name}
                </Text>
              </View>
              <StatusBadge
                label={preview?.detectedFormat ?? pickedFileInfo.ext}
                tone="primary"
              />
            </View>
          ) : null}

          {previewMutation.isPending ? (
            <View style={styles.progressBar}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={styles.progressText}>
                Reading spreadsheet columns, checking Roll Numbers, duplicates & batch capacity…
              </Text>
            </View>
          ) : null}

          {parseError ? (
            <View style={styles.errorAlert}>
              <Text style={styles.errorAlertTitle}>File Validation Error</Text>
              <Text style={styles.errorAlertBody}>{parseError}</Text>
            </View>
          ) : null}
        </EditorialCard>

        {/* Step 3: Preview & Validation Summary */}
        {preview ? (
          <EditorialCard style={styles.card}>
            <Text style={styles.sectionTitle}>3. Preview & Validation Summary</Text>
            <View style={styles.summaryGrid}>
              <SummaryCell label="Total Rows" value={preview.totalRows} tone="neutral" />
              <SummaryCell label="Valid" value={preview.validCount} tone="paid" />
              <SummaryCell label="Invalid" value={preview.invalidCount} tone="overdue" />
              <SummaryCell label="Duplicates" value={preview.duplicateCount} tone="partial" />
              <SummaryCell label="Importable" value={preview.importableCount} tone="primary" />
            </View>

            {preview.capacityExceeded && preview.capacityMessage ? (
              <View style={styles.errorAlert}>
                <Text style={styles.errorAlertTitle}>Batch Capacity Limit Reached</Text>
                <Text style={styles.errorAlertBody}>{preview.capacityMessage}</Text>
              </View>
            ) : null}

            {errorRows.length > 0 ? (
              <View style={styles.warnBox}>
                <Text style={styles.warnTitle}>
                  {errorRows.length} row(s) contain validation errors or duplicates
                </Text>
                <Text style={styles.warnText}>
                  Download the error report below to inspect every failed row, fix the spreadsheet, and upload again, or confirm importing only the {validRows.length} validated row(s).
                </Text>
                <Button
                  title="Download Validation Error Report (.csv)"
                  variant="secondary"
                  compact
                  loading={busyDownload === 'errors'}
                  icon={<Ionicons name="download-outline" size={16} color={colors.overdue} />}
                  onPress={() => void downloadErrorReport()}
                  style={{ marginTop: 8 }}
                />
              </View>
            ) : null}

            {matchRows.length > 0 ? (
              <View style={[styles.warnBox, { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder }]}>
                <Text style={[styles.warnTitle, { color: colors.accentDark }]}>
                  {matchRows.length} row(s) match existing students in Academy records
                </Text>
                <Text style={styles.warnText}>
                  Review each match below: choose Enroll Existing (reuses permanent Student ID & history), Separate Student (sibling sharing guardian phone), or Skip.
                </Text>
              </View>
            ) : null}

            <View style={styles.filterTabs}>
              {(
                [
                  { key: 'ALL', label: `All (${preview.rows.length})` },
                  { key: 'VALID', label: `Valid (${validRows.length})` },
                  ...(matchRows.length > 0
                    ? [{ key: 'MATCHES' as RowFilter, label: `Matches (${matchRows.length})` }]
                    : []),
                  { key: 'ISSUES', label: `Errors (${errorRows.length})` },
                ] as { key: RowFilter; label: string }[]
              ).map((tab) => {
                const active = rowFilter === tab.key;
                return (
                  <Pressable
                    key={tab.key}
                    onPress={() => {
                      setRowFilter(tab.key);
                      setVisibleLimit(25);
                    }}
                    style={[styles.filterTab, active && styles.filterTabActive]}
                  >
                    <Text style={[styles.filterTabText, active && styles.filterTabTextActive]}>
                      {tab.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {displayedRows.map((row) => (
              <PreviewRowCard
                key={row.rowNumber}
                row={row}
                resolution={resolutions[row.rowNumber]}
                onSelectResolution={(choice) =>
                  setResolutions((prev) => ({
                    ...prev,
                    [row.rowNumber]: choice,
                  }))
                }
              />
            ))}

            {filteredRows.length > visibleLimit ? (
              <Button
                title={`Show More Rows (${filteredRows.length - visibleLimit} remaining)`}
                variant="ghost"
                compact
                onPress={() => setVisibleLimit((v) => v + 40)}
                style={{ marginTop: 8 }}
              />
            ) : null}

            <View style={{ marginTop: 14, gap: 10 }}>
              <Button
                title={
                  canConfirmImport
                    ? `Confirm & Import ${resolvedCommitRows.length} Student(s)`
                    : resolvedCommitRows.length === 0
                    ? 'Select Students to Import'
                    : 'Batch Capacity Exceeded'
                }
                variant="accent"
                disabled={!canConfirmImport || commitMutation.isPending}
                loading={commitMutation.isPending}
                onPress={() => setConfirmModalOpen(true)}
              />
            </View>
          </EditorialCard>
        ) : null}

        {/* Step 4: Final Import Summary */}
        {commitResult ? (
          <EditorialCard accent="primary" style={styles.card}>
            <View style={styles.successHeader}>
              <Ionicons name="checkmark-circle" size={24} color={colors.paid} />
              <Text style={[typography.h2, { color: colors.paid }]}>Batch Import Complete</Text>
            </View>

            <View style={styles.resultList}>
              <ResultLine label="Assigned Batch" value={`${commitResult.batch.name} (${commitResult.batch.code})`} />
              <ResultLine label="Branch" value={commitResult.batch.branchName} />
              <ResultLine label="Total Processed" value={`${commitResult.importedCount} student(s)`} />
              {typeof commitResult.createdNewCount === 'number' ? (
                <ResultLine label="New Students Created" value={`${commitResult.createdNewCount}`} />
              ) : null}
              {typeof commitResult.enrolledExistingCount === 'number' ? (
                <ResultLine label="Existing Re-Enrolled" value={`${commitResult.enrolledExistingCount}`} />
              ) : null}
              {typeof commitResult.skippedCount === 'number' && commitResult.skippedCount > 0 ? (
                <ResultLine label="Skipped Rows" value={`${commitResult.skippedCount}`} />
              ) : null}
              <ResultLine label="Failed Records" value={`${commitResult.failedCount}`} />
              <ResultLine
                label="Updated Enrollment"
                value={`${commitResult.batch.updatedEnrolledCount} / ${commitResult.batch.capacity}`}
              />
            </View>

            <Text style={[styles.muted, { marginTop: 10 }]}>
              Student admission records were created without payment or receipt entries. Configure or collect student fees anytime from Fees Management.
            </Text>

            <Button
              title="Back to Batch Details"
              onPress={() => router.back()}
              style={{ marginTop: 14 }}
            />
          </EditorialCard>
        ) : null}
      </ScrollView>

      {/* Confirmation Modal */}
      <Modal
        visible={confirmModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmModalOpen(false)}
      >
        <Pressable style={styles.backdrop} onPress={() => setConfirmModalOpen(false)}>
          <Pressable style={styles.modalCard} onPress={() => undefined}>
            <Text style={typography.h2}>Confirm Batch Student Import</Text>
            <Text style={styles.modalText}>
              You are about to process {resolvedCommitRows.length} student(s) into locked batch{' '}
              <Text style={{ fontWeight: '700' }}>
                {batch.name} ({batch.code})
              </Text>
              .
            </Text>
            {errorRows.length > 0 ? (
              <Text style={styles.modalWarn}>
                Note: {errorRows.length} invalid or duplicate row(s) are NOT included in this import. Cancel if you want to fix and re-upload them together.
              </Text>
            ) : null}
            <View style={styles.modalBtns}>
              <Button
                title="Cancel"
                variant="secondary"
                compact
                onPress={() => setConfirmModalOpen(false)}
                style={{ flex: 1 }}
              />
              <Button
                title={`Import ${resolvedCommitRows.length}`}
                compact
                loading={commitMutation.isPending}
                onPress={() => commitMutation.mutate()}
                style={{ flex: 1 }}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

function SummaryCell({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: 'neutral' | 'paid' | 'overdue' | 'partial' | 'primary';
}) {
  const color =
    tone === 'paid'
      ? colors.paid
      : tone === 'overdue'
      ? colors.overdue
      : tone === 'partial'
      ? colors.partial
      : tone === 'primary'
      ? colors.primaryDark
      : colors.ink;
  return (
    <View style={styles.summaryCell}>
      <Text style={[styles.summaryVal, typography.tabular, { color }]}>{value}</Text>
      <Text style={styles.summaryLabel}>{label}</Text>
    </View>
  );
}

function PreviewRowCard({
  row,
  resolution,
  onSelectResolution,
}: {
  row: BatchImportPreviewRow;
  resolution?: RowResolutionChoice;
  onSelectResolution: (choice: RowResolutionChoice) => void;
}) {
  const isMatchRow = row.matchStatus === 'EXISTING_STUDENT_MATCH' && row.isValid && !row.isDuplicate;
  const activeAction = resolution?.action ?? row.suggestedAction ?? 'ENROLL_EXISTING';
  const primaryMatch = row.matchedStudents?.[0];
  const statusLabel = !row.isValid
    ? 'INVALID'
    : row.isDuplicate
    ? 'DUPLICATE'
    : isMatchRow
    ? activeAction === 'SKIP'
      ? 'SKIPPED'
      : 'MATCH FOUND'
    : 'VALID';
  const statusTone = !row.isValid
    ? 'overdue'
    : row.isDuplicate
    ? 'partial'
    : isMatchRow
    ? activeAction === 'SKIP'
      ? 'neutral'
      : 'partial'
    : 'paid';
  return (
    <View style={styles.rowCard}>
      <View style={styles.rowTop}>
        <View style={{ flex: 1 }}>
          <Text style={styles.rowRoll}>
            Row {row.rowNumber} • Roll {row.rollNumber || '—'}
            {row.studentReference ? ` • ${row.studentReference}` : ''}
          </Text>
          <Text style={styles.rowName}>
            {row.fullName ||
              resolveStudentFullName({
                firstName: row.firstName,
                fatherName: row.fatherName,
                surname: row.surname,
              }) ||
              'Unnamed Student'}
          </Text>
          <Text style={styles.rowMeta}>
            Student: {row.firstName || '—'} | Father: {row.fatherName || '—'} | Surname: {row.surname || '—'}
          </Text>
        </View>
        <StatusBadge label={statusLabel} tone={statusTone} />
      </View>

      <Text style={styles.rowMeta}>
        Mobile: {row.mobile || '—'}
        {row.alternateMobile ? ` | Alt: ${row.alternateMobile}` : ''} | DOB: {row.dob || '—'} |{' '}
        {row.gender || '—'} | {row.studentType ? formatStudentType(row.studentType) : '—'}
      </Text>
      <Text style={styles.rowMeta} numberOfLines={2}>
        Address: {row.address || '—'}
        {row.email ? ` • Email: ${row.email}` : ''}
      </Text>

      {isMatchRow && primaryMatch ? (
        <View style={styles.matchBox}>
          <Text style={styles.matchTitle}>
            Matches {primaryMatch.fullName} ({primaryMatch.studentCode}) • {primaryMatch.currentBatchName}
          </Text>
          {row.duplicateReason ? (
            <Text style={styles.matchSub}>{row.duplicateReason}</Text>
          ) : null}
          <View style={styles.matchActionRow}>
            {(
              [
                {
                  key: 'ENROLL_EXISTING' as const,
                  label: 'Enroll Existing',
                  disabled: primaryMatch.alreadyEnrolledInTargetBatch,
                },
                {
                  key: 'CREATE_NEW_STUDENT' as const,
                  label: 'Separate Student',
                  disabled: false,
                },
                {
                  key: 'SKIP' as const,
                  label: 'Skip Row',
                  disabled: false,
                },
              ]
            ).map((opt) => {
              const selected = activeAction === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  disabled={opt.disabled}
                  onPress={() =>
                    onSelectResolution({
                      action: opt.key,
                      existingStudentId: opt.key === 'ENROLL_EXISTING' ? primaryMatch.id : undefined,
                    })
                  }
                  style={[
                    styles.matchBtn,
                    selected && styles.matchBtnActive,
                    opt.disabled && { opacity: 0.45 },
                  ]}
                >
                  <Text style={[styles.matchBtnText, selected && { color: colors.white }]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      {row.errors.length > 0 ? (
        <View style={styles.rowErrBox}>
          {row.errors.map((err, i) => (
            <Text key={i} style={styles.rowErrText}>
              • Row {row.rowNumber}: {err}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function ResultLine({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.resultLine}>
      <Text style={styles.resultLabel}>{label}</Text>
      <Text style={[styles.resultVal, typography.tabular]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 36 },
  card: { marginBottom: spacing.base },
  lockHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  lockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.sm,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  lockPillText: { fontSize: 10.5, fontWeight: '700', color: colors.primaryDark, letterSpacing: 0.4 },
  batchName: { fontSize: 17, fontWeight: '700', color: colors.ink },
  batchMeta: { fontSize: 12.5, fontWeight: '600', color: colors.primaryDark, marginTop: 2 },
  batchSub: { fontSize: 12.5, color: colors.slate, marginTop: 4 },
  batchHint: { fontSize: 11.5, color: colors.slateMuted, marginTop: 6, lineHeight: 16 },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.primary, marginBottom: 6 },
  muted: { fontSize: 12.5, color: colors.slateMuted, lineHeight: 18 },
  btnStack: { gap: 8, marginTop: 12 },
  fileBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: 10,
    marginTop: 12,
  },
  fileLabel: { fontSize: 11, color: colors.slateMuted },
  fileName: { fontSize: 13, fontWeight: '600', color: colors.ink, marginTop: 1 },
  progressBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
    padding: 10,
    backgroundColor: colors.primarySoft,
    borderRadius: radius.sm,
  },
  progressText: { fontSize: 12, color: colors.primaryDark, flex: 1 },
  errorAlert: {
    marginTop: 12,
    backgroundColor: colors.overdueBg,
    borderWidth: 1,
    borderColor: colors.overdueBorder,
    borderRadius: radius.md,
    padding: 10,
    gap: 4,
  },
  errorAlertTitle: { fontSize: 13, fontWeight: '700', color: colors.overdue },
  errorAlertBody: { fontSize: 12, color: colors.overdue, lineHeight: 17 },
  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6, marginBottom: 10 },
  summaryCell: {
    minWidth: '18%',
    flexGrow: 1,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
  },
  summaryVal: { fontSize: 16, fontWeight: '700' },
  summaryLabel: { fontSize: 10.5, color: colors.slateMuted, marginTop: 2 },
  warnBox: {
    backgroundColor: colors.partialBg,
    borderWidth: 1,
    borderColor: colors.partialBorder,
    borderRadius: radius.md,
    padding: 10,
    marginBottom: 10,
  },
  warnTitle: { fontSize: 12.5, fontWeight: '700', color: colors.partial },
  warnText: { fontSize: 12, color: colors.ink, marginTop: 3, lineHeight: 17 },
  filterTabs: { flexDirection: 'row', gap: 6, marginBottom: 10 },
  filterTab: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
  },
  filterTabActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterTabText: { fontSize: 12, fontWeight: '600', color: colors.slate },
  filterTabTextActive: { color: colors.white },
  rowCard: {
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
    paddingVertical: 10,
    gap: 3,
  },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  rowRoll: { fontSize: 11.5, fontWeight: '700', color: colors.accentDark },
  rowName: { fontSize: 14, fontWeight: '700', color: colors.ink },
  rowMeta: { fontSize: 12, color: colors.slate, lineHeight: 17 },
  rowErrBox: {
    backgroundColor: colors.overdueBg,
    borderRadius: radius.sm,
    padding: 8,
    marginTop: 4,
    gap: 2,
  },
  rowErrText: { fontSize: 11.5, color: colors.overdue, fontWeight: '500' },
  successHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  resultList: { gap: 6 },
  resultLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
  },
  resultLabel: { fontSize: 12.5, color: colors.slateMuted },
  resultVal: { fontSize: 13, fontWeight: '700', color: colors.ink },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 20, 0.5)',
    justifyContent: 'center',
    padding: spacing.base,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: 10,
  },
  modalText: { fontSize: 13.5, color: colors.ink, lineHeight: 19 },
  modalWarn: { fontSize: 12, color: colors.partial, fontWeight: '600', lineHeight: 17 },
  modalBtns: { flexDirection: 'row', gap: 10, marginTop: 8 },
  matchBox: {
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    borderRadius: radius.sm,
    padding: 8,
    marginTop: 6,
    gap: 6,
  },
  matchTitle: { fontSize: 12, fontWeight: '700', color: colors.accentDark },
  matchSub: { fontSize: 11.5, color: colors.ink, lineHeight: 16 },
  matchActionRow: { flexDirection: 'row', gap: 6 },
  matchBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 6,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    backgroundColor: colors.white,
  },
  matchBtnActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  matchBtnText: { fontSize: 11, fontWeight: '700', color: colors.primaryDark },
});
