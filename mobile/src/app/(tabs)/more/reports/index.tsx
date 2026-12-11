import React, { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { FormField } from '@/components/ui/FormField';
import { OptionPicker } from '@/components/ui/OptionPicker';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { BatchItem, PaymentItem } from '@/types/api';
import { downloadAndShareBackendFile } from '@/utils/files';
import { formatDate, formatINR, formatPaymentMethod, formatShortINR } from '@/utils/format';

interface ReportSummaryResponse {
  totals: {
    dailyCollection: number;
    weeklyCollection: number;
    monthlyCollection: number;
    yearlyCollection: number;
    totalFilteredCollection: number;
    totalExpected: number;
    totalPending: number;
    totalOverdue: number;
    totalDiscounts: number;
    totalRefunded: number;
    transactionCount: number;
  };
  byMethod: { method: string; amount: number; count: number }[];
  batchWise: {
    batchId: string;
    batchName: string;
    code: string;
    courseName: string;
    studentCount: number;
    transactionCount?: number;
    totalPayable: number;
    collected: number;
    pending: number;
    collectionRate?: number;
    discounts: number;
  }[];
  monthWise?: {
    monthKey: string;
    monthLabel: string;
    transactionCount: number;
    refundCount: number;
    grossCollected: number;
    refunded: number;
    netCollected: number;
    cashCollected: number;
  }[];
  pendingReport: {
    assignmentId: string;
    studentCode: string;
    studentName: string;
    batchName: string;
    remainingAmount: number;
    dueDate: string;
  }[];
  overdueReport: {
    assignmentId: string;
    studentCode: string;
    studentName: string;
    batchName: string;
    remainingAmount: number;
    dueDate: string;
  }[];
  discountReport: {
    assignmentId: string;
    studentCode: string;
    studentName: string;
    discountAmount: number;
    scholarshipAmount: number;
  }[];
  refundReport: PaymentItem[];
  transactions: PaymentItem[];
}

type ReportTab = 'collections' | 'monthly' | 'batch' | 'overdue' | 'discounts';
type PdfReportType =
  | 'financial'
  | 'collections'
  | 'monthly'
  | 'student_wise'
  | 'batch'
  | 'pending'
  | 'overdue'
  | 'discounts'
  | 'refunds';

const PDF_REPORT_OPTIONS: { label: string; value: PdfReportType; fileSlug: string }[] = [
  { label: 'Full Financial Report (All Sections)', value: 'financial', fileSlug: 'Financial_Report' },
  { label: 'Month-Wise Collection Report', value: 'monthly', fileSlug: 'Month_Wise_Collection_Report' },
  { label: 'Batch-Wise Fee Report', value: 'batch', fileSlug: 'Batch_Wise_Report' },
  { label: 'Payment History Report', value: 'collections', fileSlug: 'Payment_History_Report' },
  { label: 'Student-Wise Fee Report', value: 'student_wise', fileSlug: 'Student_Wise_Fee_Report' },
  { label: 'Pending Fees Report', value: 'pending', fileSlug: 'Pending_Fees_Report' },
  { label: 'Overdue Fees Report', value: 'overdue', fileSlug: 'Overdue_Fees_Report' },
  { label: 'Discount & Scholarship Report', value: 'discounts', fileSlug: 'Discount_Report' },
  { label: 'Refund Report', value: 'refunds', fileSlug: 'Refund_Report' },
];

export default function ReportsScreen() {
  const [tab, setTab] = useState<ReportTab>('collections');
  const [pdfReportType, setPdfReportType] = useState<PdfReportType>('financial');
  const [batchId, setBatchId] = useState('ALL');
  const [paymentMethod, setPaymentMethod] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [exporting, setExporting] = useState<string | null>(null);

  const batchesQuery = useQuery({
    queryKey: ['batches'],
    queryFn: () => apiRequest<BatchItem[]>('/api/academics/batches'),
  });

  const reportQuery = useQuery({
    queryKey: ['reports-summary', { batchId, paymentMethod, fromDate, toDate }],
    queryFn: () =>
      apiRequest<ReportSummaryResponse>('/api/reports/summary', {
        params: {
          batchId,
          paymentMethod,
          fromDate: fromDate.trim() || undefined,
          toDate: toDate.trim() || undefined,
        },
      }),
  });

  const handleExport = async (kind: 'xlsx' | 'pdf') => {
    try {
      setExporting(kind);
      if (kind === 'xlsx') {
        const reportType =
          tab === 'monthly'
            ? 'monthly'
            : tab === 'batch'
            ? 'batch'
            : tab === 'overdue'
            ? 'overdue'
            : tab === 'discounts'
            ? 'discounts'
            : 'collections';
        await downloadAndShareBackendFile({
          path: '/api/reports/export/xlsx',
          queryParams: {
            reportType,
            batchId,
            paymentMethod,
            fromDate: fromDate.trim() || undefined,
            toDate: toDate.trim() || undefined,
          },
          filename: `lakshya-${reportType}-report.xlsx`,
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        });
      } else {
        const meta = PDF_REPORT_OPTIONS.find((o) => o.value === pdfReportType) ?? PDF_REPORT_OPTIONS[0];
        const dateTag = new Date().toISOString().slice(0, 10);
        await downloadAndShareBackendFile({
          path: '/api/reports/export/pdf',
          queryParams: {
            reportType: pdfReportType,
            batchId,
            paymentMethod,
            fromDate: fromDate.trim() || undefined,
            toDate: toDate.trim() || undefined,
          },
          filename: `Lakshya_Academy_${meta.fileSlug}_${dateTag}.pdf`,
          mimeType: 'application/pdf',
          dialogTitle: `Share ${meta.label}`,
        });
      }
    } catch (err) {
      Alert.alert('Export Error', err instanceof Error ? err.message : 'Unable to generate report');
    } finally {
      setExporting(null);
    }
  };

  const r = reportQuery.data;

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Reports & Analytics" subtitle="Reconciled financial reporting" showBack />
      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={
          <RefreshControl
            refreshing={reportQuery.isRefetching}
            onRefresh={() => void reportQuery.refetch()}
            tintColor={colors.primary}
          />
        }
      >
        {/* Filters */}
        <EditorialCard style={styles.card}>
          <OptionPicker
            label="Batch Filter"
            value={batchId}
            onSelect={setBatchId}
            options={[
              { label: 'All Batches', value: 'ALL' },
              ...(batchesQuery.data ?? []).map((b) => ({ label: `${b.name} (${b.code})`, value: b.id })),
            ]}
          />
          <OptionPicker
            label="Payment Mode"
            value={paymentMethod}
            onSelect={setPaymentMethod}
            options={[
              { label: 'All Recorded Payments', value: 'ALL' },
              { label: 'Cash Only', value: 'CASH' },
            ]}
          />
          <View style={styles.dateRow}>
            <View style={{ flex: 1 }}>
              <FormField label="From (YYYY-MM-DD)" placeholder="2026-04-01" value={fromDate} onChangeText={setFromDate} />
            </View>
            <View style={{ flex: 1 }}>
              <FormField label="To (YYYY-MM-DD)" placeholder="2026-12-31" value={toDate} onChangeText={setToDate} />
            </View>
          </View>
          <OptionPicker
            label="PDF Document Type"
            value={pdfReportType}
            onSelect={(v) => setPdfReportType(v as PdfReportType)}
            options={PDF_REPORT_OPTIONS.map((o) => ({ label: o.label, value: o.value }))}
          />
          <View style={styles.exportRow}>
            <Button
              title="Export Excel"
              variant="secondary"
              compact
              loading={exporting === 'xlsx'}
              icon={<Ionicons name="grid-outline" size={16} color={colors.primary} />}
              onPress={() => void handleExport('xlsx')}
              style={{ flex: 1 }}
            />
            <Button
              title="Export PDF"
              compact
              loading={exporting === 'pdf'}
              icon={<Ionicons name="print-outline" size={16} color={colors.white} />}
              onPress={() => void handleExport('pdf')}
              style={{ flex: 1 }}
            />
          </View>
        </EditorialCard>

        {reportQuery.isLoading ? (
          <LoadingState message="Calculating reconciled reports…" />
        ) : reportQuery.isError || !r ? (
          <ErrorState onRetry={() => void reportQuery.refetch()} />
        ) : (
          <>
            {/* Summary Totals */}
            <View style={styles.kpiGrid}>
              <KpiTile label="Today" value={formatShortINR(r.totals.dailyCollection)} color={colors.ink} />
              <KpiTile label="This Month" value={formatShortINR(r.totals.monthlyCollection)} color={colors.primary} />
              <KpiTile label="Filtered Total" value={formatShortINR(r.totals.totalFilteredCollection)} color={colors.paid} />
              <KpiTile label="Pending Dues" value={formatShortINR(r.totals.totalPending)} color={colors.partial} />
              <KpiTile label="Overdue Dues" value={formatShortINR(r.totals.totalOverdue)} color={colors.overdue} />
              <KpiTile label="Discounts & Refunds" value={`${formatShortINR(r.totals.totalDiscounts)} / ${formatShortINR(r.totals.totalRefunded)}`} color={colors.slate} />
            </View>

            {/* Report Tabs */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsRow}>
              {(
                [
                  { key: 'collections', label: 'Collections' },
                  { key: 'monthly', label: 'Month-Wise' },
                  { key: 'batch', label: 'Batch-Wise' },
                  { key: 'overdue', label: 'Pending & Overdue' },
                  { key: 'discounts', label: 'Discounts & Refunds' },
                ] as { key: ReportTab; label: string }[]
              ).map((t) => {
                const active = t.key === tab;
                return (
                  <Pressable
                    key={t.key}
                    onPress={() => setTab(t.key)}
                    style={[styles.tabChip, active && styles.tabChipActive]}
                  >
                    <Text style={[styles.tabText, active && styles.tabTextActive]}>{t.label}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <EditorialCard style={styles.card}>
              {tab === 'collections' ? (
                r.transactions.length === 0 ? (
                  <Text style={styles.muted}>No transactions in selected filter range.</Text>
                ) : (
                  r.transactions.slice(0, 30).map((t) => (
                    <View key={t.id} style={styles.row}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.rowTitle}>{t.student?.fullName || 'Student'}</Text>
                        <Text style={styles.rowSub}>
                          {formatDate(t.paymentDate)} • {formatPaymentMethod(t.paymentMethod)}
                        </Text>
                      </View>
                      <Text style={[styles.rowVal, typography.tabular, { color: Number(t.amount) < 0 ? colors.overdue : colors.paid }]}>
                        {formatINR(t.amount)}
                      </Text>
                    </View>
                  ))
                )
              ) : null}

              {tab === 'monthly' ? (
                (r.monthWise ?? []).length === 0 ? (
                  <Text style={styles.muted}>No monthly collections recorded for the selected filters.</Text>
                ) : (
                  (r.monthWise ?? []).map((m) => (
                    <View key={m.monthKey} style={styles.row}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.rowTitle}>{m.monthLabel}</Text>
                        <Text style={styles.rowSub}>
                          {m.transactionCount} receipt(s) • Cash {formatINR(m.cashCollected)}
                          {m.refunded > 0 ? ` • Refunds ${formatINR(m.refunded)}` : ''}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.rowVal,
                          typography.tabular,
                          { color: m.netCollected < 0 ? colors.overdue : colors.paid },
                        ]}
                      >
                        {formatINR(m.netCollected)}
                      </Text>
                    </View>
                  ))
                )
              ) : null}

              {tab === 'batch' ? (
                r.batchWise.map((b) => (
                  <View key={b.batchId} style={styles.row}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle}>
                        {b.batchName} ({b.studentCount} students)
                      </Text>
                      <Text style={styles.rowSub}>
                        Payable {formatINR(b.totalPayable)} • Pending {formatINR(b.pending)}
                        {typeof b.collectionRate === 'number' ? ` • ${b.collectionRate}% collected` : ''}
                      </Text>
                    </View>
                    <Text style={[styles.rowVal, typography.tabular, { color: colors.paid }]}>
                      {formatINR(b.collected)}
                    </Text>
                  </View>
                ))
              ) : null}

              {tab === 'overdue' ? (
                (r.overdueReport.length ? r.overdueReport : r.pendingReport).slice(0, 30).map((o) => (
                  <View key={o.assignmentId} style={styles.row}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle}>{o.studentName} ({o.studentCode})</Text>
                      <Text style={styles.rowSub}>{o.batchName} • Due {formatDate(o.dueDate)}</Text>
                    </View>
                    <Text style={[styles.rowVal, typography.tabular, { color: colors.overdue }]}>
                      {formatINR(o.remainingAmount)}
                    </Text>
                  </View>
                ))
              ) : null}

              {tab === 'discounts' ? (
                <>
                  <Text style={styles.subHead}>Discounts & Scholarships ({r.discountReport.length})</Text>
                  {r.discountReport.map((d) => (
                    <View key={d.assignmentId} style={styles.row}>
                      <Text style={styles.rowTitle}>{d.studentName}</Text>
                      <Text style={[styles.rowVal, typography.tabular]}>
                        {formatINR(d.discountAmount + d.scholarshipAmount)}
                      </Text>
                    </View>
                  ))}
                  <Text style={[styles.subHead, { marginTop: 14 }]}>Refunds ({r.refundReport.length})</Text>
                  {r.refundReport.map((rf) => (
                    <View key={rf.id} style={styles.row}>
                      <Text style={styles.rowTitle}>{rf.student?.fullName} • {rf.correctionReason || 'Refund'}</Text>
                      <Text style={[styles.rowVal, typography.tabular, { color: colors.overdue }]}>
                        {formatINR(rf.amount)}
                      </Text>
                    </View>
                  ))}
                </>
              ) : null}
            </EditorialCard>
          </>
        )}
      </ScrollView>
    </View>
  );
}

function KpiTile({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <EditorialCard style={styles.kpiTile}>
      <Text style={styles.kpiLabel}>{label}</Text>
      <Text style={[styles.kpiVal, typography.tabular, { color }]} numberOfLines={1}>
        {value}
      </Text>
    </EditorialCard>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 32 },
  card: { marginBottom: spacing.base },
  dateRow: { flexDirection: 'row', gap: 10 },
  exportRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.md },
  kpiTile: { width: '48.6%', padding: 12 },
  kpiLabel: { fontSize: 11, color: colors.slateMuted, fontWeight: '600' },
  kpiVal: { fontSize: 16, fontWeight: '700', marginTop: 3 },
  tabsRow: { gap: 8, paddingBottom: 10 },
  tabChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tabChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  tabText: { fontSize: 12.5, fontWeight: '600', color: colors.slate },
  tabTextActive: { color: colors.white },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
    gap: 10,
  },
  rowTitle: { fontSize: 13.5, fontWeight: '600', color: colors.ink },
  rowSub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  rowVal: { fontSize: 14, fontWeight: '700', color: colors.ink },
  subHead: { fontSize: 13, fontWeight: '700', color: colors.primary, marginBottom: 4 },
  muted: { fontSize: 13, color: colors.slateMuted },
});
