import React, { useMemo, useState } from 'react';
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
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type {
  AcademicYearItem,
  BatchItem,
  BranchItem,
  ClassItem,
  PaymentItem,
} from '@/types/api';
import { downloadAndShareBackendFile } from '@/utils/files';
import {
  formatDate,
  formatINR,
  formatPaymentMethod,
  formatShortINR,
  formatStudentType,
} from '@/utils/format';
import { getStudentDisplayReference } from '@/utils/studentReference';

interface PeriodBreakdown {
  cash: number;
  online: number;
  total: number;
  refunded: number;
  transactionCount: number;
}

interface ReportSummaryResponse {
  totals: {
    dailyCollection: number;
    yesterdayCollection?: number;
    weeklyCollection: number;
    monthlyCollection: number;
    yearlyCollection: number;
    totalFilteredCollection: number;
    cashCollection?: number;
    onlineCollection?: number;
    totalExpected: number;
    totalPending: number;
    totalOverdue: number;
    totalDiscounts: number;
    totalRefunded: number;
    transactionCount: number;
  };
  periods?: {
    today: PeriodBreakdown;
    yesterday: PeriodBreakdown;
    thisWeek: PeriodBreakdown;
    thisMonth: PeriodBreakdown;
    customRange: PeriodBreakdown;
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
    cashCollected?: number;
    onlineCollected?: number;
    pending: number;
    paidStudents?: number;
    partialStudents?: number;
    pendingStudents?: number;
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
    onlineCollected?: number;
  }[];
  pendingReport: {
    assignmentId: string;
    studentCode: string;
    studentReference?: string;
    rollNumber?: string | null;
    studentName: string;
    batchName: string;
    remainingAmount: number;
    dueDate: string;
  }[];
  overdueReport: {
    assignmentId: string;
    studentCode: string;
    studentReference?: string;
    rollNumber?: string | null;
    studentName: string;
    batchName: string;
    remainingAmount: number;
    dueDate: string;
  }[];
  discountReport: {
    assignmentId: string;
    studentCode: string;
    studentReference?: string;
    rollNumber?: string | null;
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
  const { user } = useAuthStore();
  const lockedBranchId =
    user && user.roleType !== 'SUPER_ADMIN' && user.branch?.id ? user.branch.id : null;

  const [tab, setTab] = useState<ReportTab>('collections');
  const [pdfReportType, setPdfReportType] = useState<PdfReportType>('financial');
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [branchId, setBranchId] = useState(lockedBranchId || 'ALL');
  const [academicYearId, setAcademicYearId] = useState('ALL');
  const [classId, setClassId] = useState('ALL');
  const [batchId, setBatchId] = useState('ALL');
  const [studentType, setStudentType] = useState<'ALL' | 'HOSTELLER' | 'TRAVELLING'>('ALL');
  const [paymentMethod, setPaymentMethod] = useState<'ALL' | 'CASH' | 'ONLINE'>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [exporting, setExporting] = useState<string | null>(null);

  const branchesQuery = useQuery({
    queryKey: ['branches', 'reports'],
    queryFn: () => apiRequest<BranchItem[]>('/api/branches'),
  });

  const academicYearsQuery = useQuery({
    queryKey: ['academic-years', 'reports'],
    queryFn: () => apiRequest<AcademicYearItem[]>('/api/academics/academic-years'),
  });

  const classesQuery = useQuery({
    queryKey: ['classes', 'reports'],
    queryFn: () => apiRequest<ClassItem[]>('/api/academics/classes'),
  });

  const batchesQuery = useQuery({
    queryKey: ['batches', 'reports'],
    queryFn: () => apiRequest<BatchItem[]>('/api/academics/batches'),
  });

  const effectiveBranchId = lockedBranchId || branchId;

  const filteredClasses = useMemo(() => {
    const all = classesQuery.data ?? [];
    if (effectiveBranchId === 'ALL') return all;
    return all.filter((c) => !c.branchId || c.branchId === effectiveBranchId);
  }, [classesQuery.data, effectiveBranchId]);

  const filteredBatches = useMemo(() => {
    return (batchesQuery.data ?? []).filter((b) => {
      if (effectiveBranchId !== 'ALL' && b.branchId !== effectiveBranchId) return false;
      if (academicYearId !== 'ALL' && b.academicYearId !== academicYearId) return false;
      if (classId !== 'ALL' && b.classId !== classId) return false;
      return true;
    });
  }, [batchesQuery.data, effectiveBranchId, academicYearId, classId]);

  const queryParams = useMemo(
    () => ({
      branchId: effectiveBranchId !== 'ALL' ? effectiveBranchId : undefined,
      academicYearId: academicYearId !== 'ALL' ? academicYearId : undefined,
      classId: classId !== 'ALL' ? classId : undefined,
      batchId: batchId !== 'ALL' ? batchId : undefined,
      studentType: studentType !== 'ALL' ? studentType : undefined,
      paymentMethod: paymentMethod !== 'ALL' ? paymentMethod : undefined,
      fromDate: fromDate.trim() || undefined,
      toDate: toDate.trim() || undefined,
    }),
    [effectiveBranchId, academicYearId, classId, batchId, studentType, paymentMethod, fromDate, toDate]
  );

  const reportQuery = useQuery({
    queryKey: ['reports-summary', queryParams],
    queryFn: () =>
      apiRequest<ReportSummaryResponse>('/api/reports/summary', {
        params: queryParams,
      }),
  });

  const clearFilters = () => {
    setBranchId(lockedBranchId || 'ALL');
    setAcademicYearId('ALL');
    setClassId('ALL');
    setBatchId('ALL');
    setStudentType('ALL');
    setPaymentMethod('ALL');
    setFromDate('');
    setToDate('');
  };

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
            ...queryParams,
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
            ...queryParams,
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
  const zeroPeriod: PeriodBreakdown = {
    cash: 0,
    online: 0,
    total: 0,
    refunded: 0,
    transactionCount: 0,
  };
  const todayPeriod = r?.periods?.today ?? { ...zeroPeriod, total: r?.totals.dailyCollection ?? 0 };
  const yesterdayPeriod = r?.periods?.yesterday ?? {
    ...zeroPeriod,
    total: r?.totals.yesterdayCollection ?? 0,
  };
  const weekPeriod = r?.periods?.thisWeek ?? { ...zeroPeriod, total: r?.totals.weeklyCollection ?? 0 };
  const monthPeriod = r?.periods?.thisMonth ?? { ...zeroPeriod, total: r?.totals.monthlyCollection ?? 0 };
  const customPeriod = r?.periods?.customRange ?? {
    ...zeroPeriod,
    cash: r?.totals.cashCollection ?? 0,
    online: r?.totals.onlineCollection ?? 0,
    total: r?.totals.totalFilteredCollection ?? 0,
    refunded: r?.totals.totalRefunded ?? 0,
    transactionCount: r?.totals.transactionCount ?? 0,
  };

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Reports & Analytics" subtitle="Cash & Online collection summary" showBack />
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
          <Pressable
            onPress={() => setFiltersOpen((v) => !v)}
            style={styles.filterHeaderRow}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name="options-outline" size={18} color={colors.primaryDark} />
              <Text style={styles.filterHeaderTitle}>Report Filters & Exports</Text>
            </View>
            <Ionicons
              name={filtersOpen ? 'chevron-up' : 'chevron-down'}
              size={18}
              color={colors.slateMuted}
            />
          </Pressable>

          {filtersOpen ? (
            <View style={{ marginTop: 12 }}>
              <OptionPicker
                label="Branch"
                value={effectiveBranchId}
                disabled={Boolean(lockedBranchId)}
                onSelect={(next) => {
                  setBranchId(next);
                  setClassId('ALL');
                  setBatchId('ALL');
                }}
                options={[
                  { label: 'All Branches', value: 'ALL' },
                  ...(branchesQuery.data ?? []).map((b) => ({
                    label: `${b.name} (${b.code})`,
                    value: b.id,
                  })),
                ]}
              />

              <OptionPicker
                label="Academic Year"
                value={academicYearId}
                onSelect={(next) => {
                  setAcademicYearId(next);
                  setBatchId('ALL');
                }}
                options={[
                  { label: 'All Academic Years', value: 'ALL' },
                  ...(academicYearsQuery.data ?? []).map((ay) => ({
                    label: ay.isCurrent ? `${ay.name} (Current)` : ay.name,
                    value: ay.id,
                  })),
                ]}
              />

              <OptionPicker
                label="Class / Standard"
                value={classId}
                onSelect={(next) => {
                  setClassId(next);
                  setBatchId('ALL');
                }}
                options={[
                  { label: 'All Classes / Standards', value: 'ALL' },
                  ...filteredClasses.map((cl) => ({
                    label: cl.level ? `${cl.name} (${cl.level})` : cl.name,
                    value: cl.id,
                  })),
                ]}
              />

              <OptionPicker
                label="Batch Filter"
                value={batchId}
                onSelect={setBatchId}
                options={[
                  { label: 'All Batches', value: 'ALL' },
                  ...filteredBatches.map((b) => ({ label: `${b.name} (${b.code})`, value: b.id })),
                ]}
              />

              <Text style={styles.pillLabel}>Student Type</Text>
              <View style={styles.pillsRow}>
                {(
                  [
                    { label: 'All', value: 'ALL' },
                    { label: 'Hosteller', value: 'HOSTELLER' },
                    { label: 'Travelling', value: 'TRAVELLING' },
                  ] as const
                ).map((opt) => {
                  const active = studentType === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      onPress={() => setStudentType(opt.value)}
                      style={[styles.modePill, active && styles.modePillActive]}
                    >
                      <Text style={[styles.modePillText, active && styles.modePillTextActive]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.pillLabel}>Payment Mode</Text>
              <View style={styles.pillsRow}>
                {(
                  [
                    { label: 'All Modes', value: 'ALL' },
                    { label: 'Cash', value: 'CASH' },
                    { label: 'Online', value: 'ONLINE' },
                  ] as const
                ).map((opt) => {
                  const active = paymentMethod === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      onPress={() => setPaymentMethod(opt.value)}
                      style={[styles.modePill, active && styles.modePillActive]}
                    >
                      <Text style={[styles.modePillText, active && styles.modePillTextActive]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.dateRow}>
                <View style={{ flex: 1 }}>
                  <FormField
                    label="From (YYYY-MM-DD)"
                    placeholder="2026-04-01"
                    value={fromDate}
                    onChangeText={setFromDate}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <FormField
                    label="To (YYYY-MM-DD)"
                    placeholder="2026-12-31"
                    value={toDate}
                    onChangeText={setToDate}
                  />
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
                  title="Clear"
                  variant="secondary"
                  compact
                  onPress={clearFilters}
                />
                <Button
                  title="Excel"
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
            </View>
          ) : null}
        </EditorialCard>

        {reportQuery.isLoading ? (
          <LoadingState message="Calculating collection reports…" />
        ) : reportQuery.isError || !r ? (
          <ErrorState onRetry={() => void reportQuery.refetch()} />
        ) : (
          <>
            {/* Collection Period Cards: Today, Yesterday, This Week, This Month */}
            <View style={styles.kpiGrid}>
              <PeriodKpiCard label="Today" period={todayPeriod} color={colors.primaryDark} />
              <PeriodKpiCard label="Yesterday" period={yesterdayPeriod} color={colors.ink} />
              <PeriodKpiCard label="This Week" period={weekPeriod} color={colors.primary} />
              <PeriodKpiCard label="This Month" period={monthPeriod} color={colors.paid} />
            </View>

            {/* Custom Date Range / Filtered Summary + Dues */}
            <EditorialCard accent="primary" style={styles.card}>
              <View style={styles.customRangeHeader}>
                <View>
                  <Text style={styles.customRangeKicker}>
                    {fromDate.trim() || toDate.trim()
                      ? `CUSTOM RANGE (${fromDate.trim() || 'Start'} → ${toDate.trim() || 'Today'})`
                      : 'OVERALL FILTERED COLLECTION'}
                  </Text>
                  <Text style={[styles.customRangeTotal, typography.tabular]}>
                    {formatINR(customPeriod.total)}
                  </Text>
                </View>
                <View style={styles.txPill}>
                  <Text style={styles.txPillText}>{customPeriod.transactionCount} receipts</Text>
                </View>
              </View>

              <View style={styles.splitStrip}>
                <View style={styles.splitCol}>
                  <Text style={styles.splitLabel}>Cash</Text>
                  <Text style={[styles.splitVal, typography.tabular, { color: colors.paid }]}>
                    {formatINR(customPeriod.cash)}
                  </Text>
                </View>
                <View style={styles.splitCol}>
                  <Text style={styles.splitLabel}>Online</Text>
                  <Text style={[styles.splitVal, typography.tabular, { color: colors.info }]}>
                    {formatINR(customPeriod.online)}
                  </Text>
                </View>
                <View style={styles.splitCol}>
                  <Text style={styles.splitLabel}>Pending Dues</Text>
                  <Text style={[styles.splitVal, typography.tabular, { color: colors.overdue }]}>
                    {formatShortINR(r.totals.totalPending)}
                  </Text>
                </View>
              </View>
            </EditorialCard>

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
                  r.transactions.slice(0, 40).map((t) => (
                    <View key={t.id} style={styles.row}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.rowTitle}>{t.student?.fullName || 'Student'}</Text>
                        <Text style={styles.rowSub}>
                          {t.student
                            ? getStudentDisplayReference({ ...t.student, branch: t.branch })
                            : ''}
                          {t.student?.studentType
                            ? ` • ${formatStudentType(t.student.studentType)}`
                            : ''}
                          {' • '}
                          {formatDate(t.paymentDate)} • {formatPaymentMethod(t.paymentMethod)}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.rowVal,
                          typography.tabular,
                          { color: Number(t.amount) < 0 ? colors.overdue : colors.paid },
                        ]}
                      >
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
                          {m.transactionCount} receipt(s) • Cash {formatINR(m.cashCollected)} • Online{' '}
                          {formatINR(m.onlineCollected ?? 0)}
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
                <View>
                  <OptionPicker
                    label="Select Batch"
                    value={batchId}
                    onSelect={setBatchId}
                    options={[
                      { label: 'All Batches', value: 'ALL' },
                      ...filteredBatches.map((b) => ({
                        label: `${b.name} (${b.code})`,
                        value: b.id,
                      })),
                    ]}
                  />
                  {r.batchWise.length === 0 ? (
                    <Text style={styles.muted}>No batch records match your selected filters.</Text>
                  ) : (
                    r.batchWise.map((b) => (
                      <Pressable
                        key={b.batchId}
                        onPress={() => setBatchId(batchId === b.batchId ? 'ALL' : b.batchId)}
                        style={styles.batchCard}
                      >
                        <View style={styles.batchHead}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.rowTitle}>
                              {b.batchName} ({b.code})
                            </Text>
                            <Text style={styles.rowSub}>
                              {b.courseName} • {b.studentCount} students
                            </Text>
                          </View>
                          <View style={styles.rateBadge}>
                            <Text style={styles.rateBadgeText}>
                              {typeof b.collectionRate === 'number' ? `${b.collectionRate}%` : '—'}
                            </Text>
                          </View>
                        </View>

                        <View style={styles.batchMetricsGrid}>
                          <View style={styles.batchMetricCell}>
                            <Text style={styles.batchMetricLabel}>Total Collected</Text>
                            <Text style={[styles.batchMetricVal, typography.tabular, { color: colors.paid }]}>
                              {formatINR(b.collected)}
                            </Text>
                          </View>
                          <View style={styles.batchMetricCell}>
                            <Text style={styles.batchMetricLabel}>Remaining Dues</Text>
                            <Text style={[styles.batchMetricVal, typography.tabular, { color: colors.overdue }]}>
                              {formatINR(b.pending)}
                            </Text>
                          </View>
                          <View style={styles.batchMetricCell}>
                            <Text style={styles.batchMetricLabel}>Cash</Text>
                            <Text style={[styles.batchMetricVal, typography.tabular]}>
                              {formatINR(b.cashCollected ?? 0)}
                            </Text>
                          </View>
                          <View style={styles.batchMetricCell}>
                            <Text style={styles.batchMetricLabel}>Online</Text>
                            <Text style={[styles.batchMetricVal, typography.tabular, { color: colors.info }]}>
                              {formatINR(b.onlineCollected ?? 0)}
                            </Text>
                          </View>
                        </View>

                        <View style={styles.statusPillsRow}>
                          <View style={[styles.stuStatusPill, { backgroundColor: colors.paidBg }]}>
                            <Text style={[styles.stuStatusText, { color: colors.paid }]}>
                              Paid: {b.paidStudents ?? 0}
                            </Text>
                          </View>
                          <View style={[styles.stuStatusPill, { backgroundColor: colors.partialBg }]}>
                            <Text style={[styles.stuStatusText, { color: colors.partial }]}>
                              Partial: {b.partialStudents ?? 0}
                            </Text>
                          </View>
                          <View style={[styles.stuStatusPill, { backgroundColor: colors.overdueBg }]}>
                            <Text style={[styles.stuStatusText, { color: colors.overdue }]}>
                              Pending: {b.pendingStudents ?? 0}
                            </Text>
                          </View>
                        </View>
                      </Pressable>
                    ))
                  )}
                </View>
              ) : null}

              {tab === 'overdue' ? (
                (r.overdueReport.length ? r.overdueReport : r.pendingReport).slice(0, 30).map((o) => (
                  <View key={o.assignmentId} style={styles.row}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle}>
                        {o.studentName} ({o.studentReference || o.studentCode})
                      </Text>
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

function PeriodKpiCard({
  label,
  period,
  color,
}: {
  label: string;
  period: PeriodBreakdown;
  color: string;
}) {
  return (
    <EditorialCard style={styles.kpiTile}>
      <Text style={styles.kpiLabel}>{label}</Text>
      <Text style={[styles.kpiVal, typography.tabular, { color }]} numberOfLines={1}>
        {formatShortINR(period.total)}
      </Text>
      <View style={styles.periodSplit}>
        <View style={styles.periodSplitRow}>
          <Text style={styles.periodSplitLabel}>Cash</Text>
          <Text style={[styles.periodSplitItem, typography.tabular]} numberOfLines={1}>
            {formatShortINR(period.cash)}
          </Text>
        </View>
        <View style={styles.periodSplitRow}>
          <Text style={styles.periodSplitLabel}>Online</Text>
          <Text style={[styles.periodSplitItem, typography.tabular, { color: colors.info }]} numberOfLines={1}>
            {formatShortINR(period.online)}
          </Text>
        </View>
      </View>
    </EditorialCard>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 32 },
  card: { marginBottom: spacing.base },
  filterHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  filterHeaderTitle: { fontSize: 14, fontWeight: '700', color: colors.ink },
  pillLabel: { fontSize: 12.5, fontWeight: '700', color: colors.ink, marginBottom: 6 },
  pillsRow: { flexDirection: 'row', gap: 8, marginBottom: spacing.md },
  modePill: {
    flex: 1,
    minHeight: 38,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modePillActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  modePillText: { fontSize: 12.5, fontWeight: '600', color: colors.slate },
  modePillTextActive: { color: colors.white, fontWeight: '700' },
  dateRow: { flexDirection: 'row', gap: 10 },
  exportRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.md },
  kpiTile: { width: '48.6%', padding: 12 },
  kpiLabel: { fontSize: 11.5, color: colors.slateMuted, fontWeight: '600' },
  kpiVal: { fontSize: 17, fontWeight: '700', marginTop: 3 },
  periodSplit: {
    gap: 3,
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
  },
  periodSplitRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  periodSplitLabel: { fontSize: 11, color: colors.slateMuted, fontWeight: '500' },
  periodSplitItem: { fontSize: 11.5, fontWeight: '700', color: colors.paid },
  customRangeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  customRangeKicker: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.primaryDark,
    letterSpacing: 0.5,
  },
  customRangeTotal: { fontSize: 21, fontWeight: '700', color: colors.ink, marginTop: 4 },
  txPill: {
    backgroundColor: colors.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
  },
  txPillText: { fontSize: 11, fontWeight: '700', color: colors.primaryDark },
  splitStrip: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
  },
  splitCol: { flex: 1 },
  splitLabel: { fontSize: 11, color: colors.slateMuted, fontWeight: '600' },
  splitVal: { fontSize: 13.5, fontWeight: '700', marginTop: 2 },
  batchCard: {
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
  },
  batchHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  rateBadge: {
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.sm,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  rateBadgeText: { fontSize: 12, fontWeight: '700', color: colors.primaryDark },
  batchMetricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: 10,
  },
  batchMetricCell: { width: '47%' },
  batchMetricLabel: { fontSize: 11, color: colors.slateMuted, fontWeight: '600' },
  batchMetricVal: { fontSize: 13.5, fontWeight: '700', color: colors.ink, marginTop: 2 },
  statusPillsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  stuStatusPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.sm,
  },
  stuStatusText: { fontSize: 11.5, fontWeight: '700' },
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
