import { FeeStatus, StudentStatus, type AcademySettings, type Branch, type StudentType } from '@prisma/client';
import { classifyFeeAssignmentForActiveMetrics } from './archiveService.js';
import {
  formatPaymentMethodLabel,
  formatStudentTypeLabel,
  isCashPaymentMethod,
} from '../utils/feeClassification.js';
import { buildStudentReferenceFromRelations } from '../utils/studentReference.js';
import {
  formatIndianCurrency,
  formatPdfDate,
  LakshyaPdfBuilder,
  PDF_COLORS,
  type PdfKpiCard,
  type PdfMetaItem,
} from './pdfDesignSystem.js';

export type SupportedPdfReportType =
  | 'financial'
  | 'collections'
  | 'monthly'
  | 'student_wise'
  | 'students'
  | 'batch'
  | 'pending'
  | 'overdue'
  | 'discounts'
  | 'refunds'
  | 'staff';

export interface MonthWiseCollectionSummary {
  monthKey: string;
  monthLabel: string;
  transactionCount: number;
  refundCount: number;
  grossCollected: number;
  refunded: number;
  netCollected: number;
  cashCollected: number;
  onlineCollected: number;
}

export function getIstDateKey(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function aggregateMonthWiseCollections(
  payments: Array<{
    amount: unknown;
    paymentDate: Date;
    paymentMethod: string;
    isRefund?: boolean;
  }>
): MonthWiseCollectionSummary[] {
  const monthLabelFormatter = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    year: 'numeric',
  });

  const bucket = new Map<string, MonthWiseCollectionSummary>();
  for (const p of payments) {
    const dt = p.paymentDate instanceof Date ? p.paymentDate : new Date(p.paymentDate);
    const monthKey = getIstDateKey(dt).slice(0, 7);
    const cur = bucket.get(monthKey) ?? {
      monthKey,
      monthLabel: monthLabelFormatter.format(dt),
      transactionCount: 0,
      refundCount: 0,
      grossCollected: 0,
      refunded: 0,
      netCollected: 0,
      cashCollected: 0,
      onlineCollected: 0,
    };

    const amt = Number(p.amount);
    if (p.isRefund || amt < 0) {
      cur.refundCount += 1;
      cur.refunded += Math.abs(amt);
    } else if (amt > 0) {
      cur.transactionCount += 1;
      cur.grossCollected += amt;
      if (isCashPaymentMethod(p.paymentMethod)) {
        cur.cashCollected += amt;
      } else {
        cur.onlineCollected += amt;
      }
    }
    cur.netCollected += amt;
    bucket.set(monthKey, cur);
  }

  return Array.from(bucket.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey));
}

export interface ReportPdfPayment {
  id: string;
  amount: unknown;
  paymentDate: Date;
  paymentMethod: string;
  referenceNumber: string | null;
  isRefund: boolean;
  isCorrection: boolean;
  correctionReason: string | null;
  notes: string | null;
  student: {
    studentCode: string;
    rollNumber?: string | null;
    studentReference?: string;
    fullName: string;
    course?: { name: string } | null;
    batch: { id: string; name: string; code: string };
  };
  branch: { id: string; name: string };
  receipt: { id: string; receiptNumber: string } | null;
}

export interface ReportPdfAssignment {
  id: string;
  title: string;
  baseAmount: unknown;
  discountAmount: unknown;
  scholarshipAmount: unknown;
  totalPayable: unknown;
  paidAmount: unknown;
  remainingAmount: unknown;
  status: FeeStatus;
  dueDate: Date;
  student: {
    id: string;
    studentCode: string;
    rollNumber?: string | null;
    studentReference?: string;
    fullName: string;
    mobile: string;
    status?: StudentStatus;
    isActive?: boolean;
    isArchived?: boolean;
    branch: { id: string; name: string; isActive?: boolean; isArchived?: boolean };
    course?: { name: string } | null;
    academicClass?: { name: string } | null;
    batch: {
      id: string;
      name: string;
      code: string;
      isActive?: boolean;
      isArchived?: boolean;
      deletedAt?: Date | null;
    };
  };
}

export interface ReportPdfBatch {
  id: string;
  code: string;
  name: string;
  course?: { name: string } | null;
}

export interface StaffReportRecord {
  fullName: string;
  email: string;
  mobile: string | null;
  roleType: string;
  isActive: boolean;
  branch: { name: string } | null;
  teacherProfile?: {
    employeeCode: string;
    subjects: string[];
    batches: { batch: { name: string } }[];
  } | null;
}

export interface StudentProfilePdfInput {
  student: {
    studentCode: string;
    rollNumber?: string | null;
    firstName?: string | null;
    fullName: string;
    fatherName: string | null;
    surname?: string | null;
    motherName: string | null;
    dob?: Date | null;
    gender?: string | null;
    mobile: string;
    alternateMobile: string | null;
    email: string | null;
    address: string | null;
    studentType?: StudentType | null;
    status: string;
    admissionDate: Date;
    branch: Branch;
    course?: { name: string } | null;
    academicClass?: { name: string } | null;
    batch: { name: string; code: string; timing: string };
    academicYear?: { name: string } | null;
    parents: { relation: string; parent: { fullName: string; mobile: string } }[];
    enrollments?: {
      id: string;
      rollNumber?: string | null;
      studentReferenceSnapshot?: string | null;
      admissionDate: Date;
      status: StudentStatus;
      isActive: boolean;
      isArchived: boolean;
      deletedAt?: Date | null;
      isPrimary?: boolean;
      branch?: { name: string } | null;
      batch?: { name: string; code: string; timing?: string } | null;
    }[];
    feeAssignments: {
      title: string;
      baseAmount: unknown;
      discountAmount: unknown;
      scholarshipAmount: unknown;
      totalPayable: unknown;
      paidAmount: unknown;
      remainingAmount: unknown;
      status: FeeStatus;
      dueDate: Date;
      enrollment?: { batch?: { name: string } | null } | null;
    }[];
    payments: {
      amount: unknown;
      paymentDate: Date;
      paymentMethod: string;
      referenceNumber: string | null;
      status: string;
      isRefund: boolean;
      receipt: { receiptNumber: string } | null;
      enrollment?: { batch?: { name: string } | null } | null;
    }[];
  };
  settings: AcademySettings;
}

const REPORT_TITLES: Record<SupportedPdfReportType, { title: string; subtitle: string }> = {
  financial: { title: 'Financial Report', subtitle: 'Comprehensive Institutional Fee Summary' },
  collections: { title: 'Payment History Report', subtitle: 'Verified Fee Receipts & Transactions' },
  monthly: { title: 'Month-Wise Fee Collection Report', subtitle: 'Monthly Cash, Online & Net Receipts' },
  student_wise: { title: 'Student-Wise Fee Report', subtitle: 'Student Ledger & Balance Breakdown' },
  students: { title: 'Student-Wise Fee Report', subtitle: 'Student Ledger & Balance Breakdown' },
  batch: { title: 'Batch-Wise Fee Report', subtitle: 'Batch Collection & Outstanding Summary' },
  pending: { title: 'Pending Fees Report', subtitle: 'Students with Outstanding Balances' },
  overdue: { title: 'Overdue Fees Report', subtitle: 'Past-Due Student Fee Ledgers' },
  discounts: { title: 'Discount & Scholarship Report', subtitle: 'Approved Concessions & Net Payables' },
  refunds: { title: 'Refund Report', subtitle: 'Processed Fee Refunds & Reversals' },
  staff: { title: 'Staff & Faculty Report', subtitle: 'Authorized Academy Accounts & Roles' },
};

function buildBranchHeaderLines(settings: AcademySettings, branch?: Branch | null) {
  const branchLine = branch
    ? [branch.name, branch.address, branch.city, branch.pincode].filter(Boolean).join(', ')
    : settings.address || undefined;
  const contactLine = [
    branch?.phone || settings.phone ? `Phone: ${branch?.phone || settings.phone}` : null,
    branch?.email || settings.email ? `Email: ${branch?.email || settings.email}` : null,
    settings.gstNumber ? `GSTIN: ${settings.gstNumber}` : null,
  ]
    .filter(Boolean)
    .join('  •  ');
  return { branchLine, contactLine };
}

export function buildReportPdfFilename(reportType: SupportedPdfReportType): string {
  const dateTag = new Date().toISOString().slice(0, 10);
  const labelMap: Record<SupportedPdfReportType, string> = {
    financial: 'Financial_Report',
    collections: 'Payment_History_Report',
    monthly: 'Month_Wise_Collection_Report',
    student_wise: 'Student_Wise_Fee_Report',
    students: 'Student_Wise_Fee_Report',
    batch: 'Batch_Wise_Report',
    pending: 'Pending_Fees_Report',
    overdue: 'Overdue_Fees_Report',
    discounts: 'Discount_Report',
    refunds: 'Refund_Report',
    staff: 'Staff_Report',
  };
  return `Lakshya_Academy_${labelMap[reportType]}_${dateTag}.pdf`;
}

export async function buildFinancialAndModuleReportPdf(params: {
  reportType: SupportedPdfReportType;
  settings: AcademySettings;
  branch?: Branch | null;
  academicYearLabel?: string;
  batchLabel?: string;
  studentType?: string;
  paymentMethod?: string;
  fromDate?: string;
  toDate?: string;
  payments: ReportPdfPayment[];
  assignments: ReportPdfAssignment[];
  batches: ReportPdfBatch[];
}): Promise<Buffer> {
  const {
    reportType,
    settings,
    branch,
    academicYearLabel,
    batchLabel,
    studentType,
    paymentMethod,
    fromDate,
    toDate,
    payments,
    assignments,
    batches,
  } = params;

  const academyName = settings.academyName || 'Lakshya Academy';
  const metaInfo = REPORT_TITLES[reportType] ?? REPORT_TITLES.financial;
  const { branchLine, contactLine } = buildBranchHeaderLines(settings, branch);
  const periodLabel = fromDate || toDate ? `${fromDate || 'Start'} to ${toDate || 'Today'}` : 'All Available Dates';

  const metadata: PdfMetaItem[] = [
    { label: 'Reporting Period', value: periodLabel },
    { label: 'Branch Scope', value: branch ? branch.name : 'All Branches' },
  ];
  if (academicYearLabel) metadata.push({ label: 'Academic Year', value: academicYearLabel });
  if (batchLabel) metadata.push({ label: 'Batch Filter', value: batchLabel });
  if (studentType && studentType !== 'ALL') {
    metadata.push({ label: 'Student Type', value: formatStudentTypeLabel(studentType) });
  }
  if (paymentMethod && paymentMethod !== 'ALL') {
    metadata.push({ label: 'Payment Mode', value: formatPaymentMethodLabel(paymentMethod) });
  }

  const builder = new LakshyaPdfBuilder(
    {
      academyName,
      tagline: settings.tagline || 'HERE WE CREATE AWAKENED MINDS',
      branchLine,
      contactLine,
      documentTitle: metaInfo.title,
      documentSubtitle: metaInfo.subtitle,
      generatedAt: new Date(),
      metadata,
    },
    `${academyName} - ${metaInfo.title}`
  );

  const inr = (v: unknown) => formatIndianCurrency(v, builder.fonts.supportsRupee, 2);

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const positivePayments = payments.filter((p) => !p.isRefund && Number(p.amount) > 0);
  const refundPayments = payments.filter((p) => p.isRefund || Number(p.amount) < 0);

  const activeReportAssignments = assignments.filter(
    (a) => classifyFeeAssignmentForActiveMetrics(a) === 'ACTIVE'
  );
  const cancelledReportAssignments = assignments.filter(
    (a) => classifyFeeAssignmentForActiveMetrics(a) === 'WITHDRAWN_SETTLED'
  );

  const totalExpected =
    activeReportAssignments.reduce((s, a) => s + Number(a.totalPayable), 0) +
    cancelledReportAssignments.reduce((s, a) => s + Number(a.paidAmount), 0);
  const totalCollected = payments.reduce((s, p) => s + Number(p.amount), 0);
  const totalPending = activeReportAssignments.reduce((s, a) => s + Number(a.remainingAmount), 0);
  const totalDiscounts = assignments.reduce(
    (s, a) => s + Number(a.discountAmount) + Number(a.scholarshipAmount),
    0
  );
  const totalRefunded = refundPayments.reduce((s, p) => s + Math.abs(Number(p.amount)), 0);
  const monthlyCollected = payments
    .filter((p) => p.paymentDate >= startOfMonth)
    .reduce((s, p) => s + Number(p.amount), 0);

  const pendingAssignments = activeReportAssignments.filter((a) => Number(a.remainingAmount) > 0);
  const overdueAssignments = pendingAssignments.filter(
    (a) => a.status === FeeStatus.OVERDUE || new Date(a.dueDate) < startOfToday
  );
  const totalOverdue = overdueAssignments.reduce((s, a) => s + Number(a.remainingAmount), 0);

  const batchSummaryRows = batches
    .map((b) => {
      const ba = activeReportAssignments.filter((a) => a.student.batch.id === b.id);
      const cancelledPaid = cancelledReportAssignments
        .filter((a) => a.student.batch.id === b.id)
        .reduce((s, a) => s + Number(a.paidAmount), 0);
      const bp = payments.filter((p) => p.student.batch.id === b.id);
      const bpPositive = bp.filter((p) => !p.isRefund && Number(p.amount) > 0);
      const cashCollected = bpPositive
        .filter((p) => isCashPaymentMethod(p.paymentMethod))
        .reduce((s, p) => s + Number(p.amount), 0);
      const onlineCollected = bpPositive
        .filter((p) => !isCashPaymentMethod(p.paymentMethod))
        .reduce((s, p) => s + Number(p.amount), 0);
      return {
        batchCode: b.code,
        batchName: b.name,
        courseName: b.course?.name ?? '',
        studentCount: new Set(ba.map((a) => a.student.id)).size,
        payable: ba.reduce((s, a) => s + Number(a.totalPayable), 0) + cancelledPaid,
        collected: bp.reduce((s, p) => s + Number(p.amount), 0),
        cashCollected,
        onlineCollected,
        pending: ba.reduce((s, a) => s + Number(a.remainingAmount), 0),
        discounts: ba.reduce((s, a) => s + Number(a.discountAmount) + Number(a.scholarshipAmount), 0),
      };
    })
    .filter((b) => b.studentCount > 0 || b.collected !== 0 || b.payable > 0);

  const monthSummaryRows = aggregateMonthWiseCollections(payments);

  const methodMap = new Map<string, { method: string; amount: number; count: number }>();
  for (const p of positivePayments) {
    const existing = methodMap.get(p.paymentMethod) ?? { method: p.paymentMethod, amount: 0, count: 0 };
    existing.amount += Number(p.amount);
    existing.count += 1;
    methodMap.set(p.paymentMethod, existing);
  }
  const methodRows = Array.from(methodMap.values()).sort((a, b) => b.amount - a.amount);
  const positiveSum = methodRows.reduce((s, m) => s + m.amount, 0);

  // Render tailored document body per reportType
  if (reportType === 'financial') {
    builder.drawKpiRow([
      {
        label: 'Total Expected Fees',
        value: inr(totalExpected),
        sublabel: `${assignments.length} fee ledger(s)`,
        tone: 'primary',
      },
      {
        label: 'Total Fees Collected',
        value: inr(totalCollected),
        sublabel: `${payments.length} verified transaction(s)`,
        tone: 'paid',
      },
      {
        label: 'Total Pending Fees',
        value: inr(totalPending),
        sublabel: `${pendingAssignments.length} pending account(s)`,
        tone: totalPending > 0 ? 'saffron' : 'neutral',
      },
    ]);

    builder.drawSectionHeading('1. Financial Overview', 'Key reconciled indicators for the selected scope');
    builder.drawKeyValueCard(
      'Institutional Ledger Snapshot',
      [
        { label: 'This Month Collection', value: inr(monthlyCollected) },
        { label: 'Overdue Dues', value: `${inr(totalOverdue)} (${overdueAssignments.length} ledgers)` },
        { label: 'Discounts & Grants', value: inr(totalDiscounts) },
        { label: 'Total Refunded', value: inr(totalRefunded) },
        { label: 'Active Batches', value: String(batchSummaryRows.length) },
        { label: 'Collection Rate', value: totalExpected > 0 ? `${Math.round((Math.max(0, totalCollected) / totalExpected) * 100)}%` : '0%' },
      ],
      2
    );

    if (payments.length > 0) {
      builder.drawSectionHeading('2. Recent Transactions', 'Verified payments and receipts in chronological order');
      builder.drawTable({
        columns: [
          { key: 'date', label: 'DATE', width: 72 },
          { key: 'student', label: 'STUDENT REF & NAME', width: 175, bold: true },
          { key: 'method', label: 'PAYMENT METHOD', width: 95 },
          { key: 'receipt', label: 'RECEIPT NO.', width: 88 },
          { key: 'amount', label: 'AMOUNT', width: 85, align: 'right', bold: true, colorKey: 'amountColor' },
        ],
        rows: payments.map((p) => {
          const amt = Number(p.amount);
          const studentRef =
            p.student.studentReference ||
            buildStudentReferenceFromRelations({ ...p.student, branch: p.branch });
          return {
            date: formatPdfDate(p.paymentDate),
            student: `${studentRef} • ${p.student.fullName}`,
            method: p.paymentMethod.replace(/_/g, ' '),
            receipt: p.receipt?.receiptNumber || '—',
            amount: inr(amt),
            amountColor: amt < 0 || p.isRefund ? PDF_COLORS.overdue : PDF_COLORS.paid,
          };
        }),
        totalsRow: {
          date: 'TOTAL',
          student: `${payments.length} transaction(s)`,
          method: '',
          receipt: '',
          amount: inr(totalCollected),
        },
      });
    } else {
      builder.drawSectionHeading('2. Recent Transactions');
      builder.drawEmptyNotice('No verified transactions found for the selected reporting period.');
    }

    if (batchSummaryRows.length > 0) {
      builder.drawSectionHeading('3. Collection by Batch', 'Fee receivables and collections grouped by batch');
      builder.drawTable({
        columns: [
          { key: 'batch', label: 'BATCH', width: 222, bold: true },
          { key: 'students', label: 'STUDENTS', width: 58, align: 'center' },
          { key: 'payable', label: 'PAYABLE', width: 78, align: 'right' },
          { key: 'collected', label: 'COLLECTED', width: 79, align: 'right', bold: true, colorKey: 'collectedColor' },
          { key: 'pending', label: 'PENDING', width: 78, align: 'right', colorKey: 'pendingColor' },
        ],
        rows: batchSummaryRows.map((b) => ({
          batch: `${b.batchName} (${b.batchCode})`,
          students: String(b.studentCount),
          payable: inr(b.payable),
          collected: inr(b.collected),
          collectedColor: PDF_COLORS.paid,
          pending: inr(b.pending),
          pendingColor: b.pending > 0 ? PDF_COLORS.saffronDark : PDF_COLORS.muted,
        })),
        totalsRow: {
          batch: 'ALL BATCHES TOTAL',
          students: String(batchSummaryRows.reduce((s, b) => s + b.studentCount, 0)),
          payable: inr(batchSummaryRows.reduce((s, b) => s + b.payable, 0)),
          collected: inr(batchSummaryRows.reduce((s, b) => s + b.collected, 0)),
          pending: inr(batchSummaryRows.reduce((s, b) => s + b.pending, 0)),
        },
      });
    }

    if (pendingAssignments.length > 0) {
      builder.drawSectionHeading('4. Pending Fees Summary', 'Students with outstanding fee balances');
      builder.drawTable({
        columns: [
          { key: 'student', label: 'STUDENT REF & NAME', width: 170, bold: true },
          { key: 'batch', label: 'BATCH', width: 115 },
          { key: 'dueDate', label: 'DUE DATE', width: 70 },
          { key: 'paid', label: 'PAID', width: 78, align: 'right' },
          { key: 'pending', label: 'PENDING', width: 82, align: 'right', bold: true, colorKey: 'pendingColor' },
        ],
        rows: pendingAssignments.map((a) => ({
          student: `${a.student.studentReference || buildStudentReferenceFromRelations(a.student)} • ${a.student.fullName}`,
          batch: a.student.batch.name,
          dueDate: formatPdfDate(a.dueDate),
          paid: inr(a.paidAmount),
          pending: inr(a.remainingAmount),
          pendingColor:
            a.status === FeeStatus.OVERDUE || new Date(a.dueDate) < startOfToday
              ? PDF_COLORS.overdue
              : PDF_COLORS.saffronDark,
        })),
        totalsRow: {
          student: `TOTAL (${pendingAssignments.length} students)`,
          batch: '',
          dueDate: '',
          paid: inr(pendingAssignments.reduce((s, a) => s + Number(a.paidAmount), 0)),
          pending: inr(totalPending),
        },
      });
    }

    if (monthSummaryRows.length > 0) {
      builder.drawSectionHeading('5. Month-Wise Fee Collection', 'Monthly gross collections, refunds, and net cash inflow');
      builder.drawTable({
        columns: [
          { key: 'month', label: 'MONTH', width: 115, bold: true },
          { key: 'txCount', label: 'PAYMENTS', width: 70, align: 'center' },
          { key: 'gross', label: 'GROSS COLLECTED', width: 110, align: 'right' },
          { key: 'refunded', label: 'REFUNDED', width: 100, align: 'right', colorKey: 'refundColor' },
          { key: 'net', label: 'NET COLLECTED', width: 120, align: 'right', bold: true, colorKey: 'netColor' },
        ],
        rows: monthSummaryRows.map((m) => ({
          month: m.monthLabel,
          txCount: String(m.transactionCount),
          gross: inr(m.grossCollected),
          refunded: inr(m.refunded),
          refundColor: m.refunded > 0 ? PDF_COLORS.overdue : PDF_COLORS.muted,
          net: inr(m.netCollected),
          netColor: m.netCollected >= 0 ? PDF_COLORS.paid : PDF_COLORS.overdue,
        })),
        totalsRow: {
          month: 'ALL MONTHS TOTAL',
          txCount: String(monthSummaryRows.reduce((s, m) => s + m.transactionCount, 0)),
          gross: inr(monthSummaryRows.reduce((s, m) => s + m.grossCollected, 0)),
          refunded: inr(monthSummaryRows.reduce((s, m) => s + m.refunded, 0)),
          net: inr(monthSummaryRows.reduce((s, m) => s + m.netCollected, 0)),
        },
      });
    }

    if (methodRows.length > 0) {
      builder.drawSectionHeading('6. Payment Method Breakdown', 'Verified inflow distribution across payment channels');
      builder.drawTable({
        columns: [
          { key: 'method', label: 'PAYMENT METHOD', width: 225, bold: true },
          { key: 'count', label: 'TRANSACTIONS', width: 90, align: 'center' },
          { key: 'share', label: 'SHARE', width: 80, align: 'right' },
          { key: 'amount', label: 'AMOUNT COLLECTED', width: 120, align: 'right', bold: true, colorKey: 'amountColor' },
        ],
        rows: methodRows.map((m) => ({
          method: formatPaymentMethodLabel(m.method),
          count: String(m.count),
          share: positiveSum > 0 ? `${((m.amount / positiveSum) * 100).toFixed(1)}%` : '0%',
          amount: inr(m.amount),
          amountColor: PDF_COLORS.primaryDark,
        })),
        totalsRow: {
          method: 'TOTAL VERIFIED INFLOW',
          count: String(positivePayments.length),
          share: '100.0%',
          amount: inr(positiveSum),
        },
      });
    }
  } else if (reportType === 'collections') {
    builder.drawKpiRow([
      { label: 'Total Collected', value: inr(totalCollected), sublabel: `${payments.length} transaction(s)`, tone: 'paid' },
      { label: 'Payment Channels', value: String(methodRows.length), sublabel: 'Active modes in period', tone: 'primary' },
      { label: 'Refunds Issued', value: inr(totalRefunded), sublabel: `${refundPayments.length} refund(s)`, tone: totalRefunded > 0 ? 'overdue' : 'neutral' },
    ]);

    builder.drawSectionHeading('Payment History Register', 'Complete payment & receipt transaction log');
    builder.drawTable({
      columns: [
        { key: 'date', label: 'DATE', width: 70 },
        { key: 'student', label: 'STUDENT REF & NAME', width: 165, bold: true },
        { key: 'method', label: 'METHOD', width: 90 },
        { key: 'receipt', label: 'RECEIPT NO.', width: 95 },
        { key: 'amount', label: 'AMOUNT', width: 95, align: 'right', bold: true, colorKey: 'amountColor' },
      ],
      rows: payments.map((p) => ({
        date: formatPdfDate(p.paymentDate),
        student: `${p.student.studentReference || buildStudentReferenceFromRelations({ ...p.student, branch: p.branch })} • ${p.student.fullName}`,
        method: formatPaymentMethodLabel(p.paymentMethod),
        receipt: p.receipt?.receiptNumber || p.referenceNumber || '—',
        amount: inr(p.amount),
        amountColor: Number(p.amount) < 0 || p.isRefund ? PDF_COLORS.overdue : PDF_COLORS.paid,
      })),
      totalsRow: {
        date: 'TOTAL',
        student: `${payments.length} record(s)`,
        method: '',
        receipt: '',
        amount: inr(totalCollected),
      },
      emptyMessage: 'No payment transactions matched the selected filters.',
    });
  } else if (reportType === 'monthly') {
    const totalMonthNet = monthSummaryRows.reduce((s, m) => s + m.netCollected, 0);
    const totalMonthTx = monthSummaryRows.reduce((s, m) => s + m.transactionCount, 0);
    builder.drawKpiRow([
      {
        label: 'Months Covered',
        value: String(monthSummaryRows.length),
        sublabel: `${totalMonthTx} verified transaction(s)`,
        tone: 'primary',
      },
      {
        label: 'Gross Collected',
        value: inr(monthSummaryRows.reduce((s, m) => s + m.grossCollected, 0)),
        sublabel: 'Total fee inflows received',
        tone: 'paid',
      },
      {
        label: 'Net Collection',
        value: inr(totalMonthNet),
        sublabel: `After ${inr(monthSummaryRows.reduce((s, m) => s + m.refunded, 0))} refunds`,
        tone: totalMonthNet >= 0 ? 'paid' : 'overdue',
      },
    ]);

    builder.drawSectionHeading('Month-Wise Collection Breakdown', 'Monthly verified Cash & Online fee receipts, refunds, and net collections');
    builder.drawTable({
      columns: [
        { key: 'month', label: 'MONTH', width: 98, bold: true },
        { key: 'txCount', label: 'RECEIPTS', width: 52, align: 'center' },
        { key: 'cash', label: 'CASH', width: 90, align: 'right' },
        { key: 'online', label: 'ONLINE', width: 90, align: 'right' },
        { key: 'refunded', label: 'REFUNDED', width: 85, align: 'right', colorKey: 'refundColor' },
        { key: 'net', label: 'NET TOTAL', width: 100, align: 'right', bold: true, colorKey: 'netColor' },
      ],
      rows: monthSummaryRows.map((m) => ({
        month: m.monthLabel,
        txCount: String(m.transactionCount),
        cash: inr(m.cashCollected),
        online: inr(m.onlineCollected),
        refunded: inr(m.refunded),
        refundColor: m.refunded > 0 ? PDF_COLORS.overdue : PDF_COLORS.muted,
        net: inr(m.netCollected),
        netColor: m.netCollected >= 0 ? PDF_COLORS.paid : PDF_COLORS.overdue,
      })),
      totalsRow: {
        month: 'TOTAL',
        txCount: String(totalMonthTx),
        cash: inr(monthSummaryRows.reduce((s, m) => s + m.cashCollected, 0)),
        online: inr(monthSummaryRows.reduce((s, m) => s + m.onlineCollected, 0)),
        refunded: inr(monthSummaryRows.reduce((s, m) => s + m.refunded, 0)),
        net: inr(totalMonthNet),
      },
      emptyMessage: 'No monthly fee collection records matched the selected filters.',
    });
  } else if (reportType === 'student_wise' || reportType === 'students') {
    const activeStudentTotalPayable = activeReportAssignments.reduce((s, a) => s + Number(a.totalPayable), 0);
    const activeStudentTotalPaid = activeReportAssignments.reduce((s, a) => s + Number(a.paidAmount), 0);
    builder.drawKpiRow([
      { label: 'Total Payable', value: inr(activeStudentTotalPayable), sublabel: `${activeReportAssignments.length} active student ledgers`, tone: 'primary' },
      { label: 'Total Paid', value: inr(activeStudentTotalPaid), sublabel: 'Credited to active student ledgers', tone: 'paid' },
      { label: 'Total Remaining', value: inr(totalPending), sublabel: `${pendingAssignments.length} pending`, tone: totalPending > 0 ? 'saffron' : 'neutral' },
    ]);

    builder.drawSectionHeading('Student-Wise Fee Ledger', 'Payable, concession, paid, and remaining fee balances');
    builder.drawTable({
      columns: [
        { key: 'student', label: 'STUDENT REF & NAME', width: 138, bold: true },
        { key: 'batch', label: 'BATCH', width: 96 },
        { key: 'payable', label: 'PAYABLE', width: 74, align: 'right' },
        { key: 'paid', label: 'PAID', width: 74, align: 'right', colorKey: 'paidColor' },
        { key: 'pending', label: 'PENDING', width: 75, align: 'right', bold: true, colorKey: 'pendingColor' },
        { key: 'status', label: 'STATUS', width: 58, align: 'center' },
      ],
      rows: activeReportAssignments.map((a) => ({
        student: `${a.student.studentReference || buildStudentReferenceFromRelations(a.student)} • ${a.student.fullName}`,
        batch: `${a.student.batch.name} (${a.student.batch.code})`,
        payable: inr(a.totalPayable),
        paid: inr(a.paidAmount),
        paidColor: PDF_COLORS.paid,
        pending: inr(a.remainingAmount),
        pendingColor: Number(a.remainingAmount) > 0 ? PDF_COLORS.overdue : PDF_COLORS.muted,
        status: a.status,
      })),
      totalsRow: {
        student: `TOTAL (${activeReportAssignments.length} ledgers)`,
        batch: '',
        payable: inr(activeStudentTotalPayable),
        paid: inr(activeStudentTotalPaid),
        pending: inr(totalPending),
        status: '',
      },
      emptyMessage: 'No active student fee assignments found for the selected criteria.',
    });
  } else if (reportType === 'batch') {
    const batchPayable = batchSummaryRows.reduce((s, b) => s + b.payable, 0);
    const batchCash = batchSummaryRows.reduce((s, b) => s + b.cashCollected, 0);
    const batchOnline = batchSummaryRows.reduce((s, b) => s + b.onlineCollected, 0);
    const batchCollected = batchSummaryRows.reduce((s, b) => s + b.collected, 0);
    const batchPending = batchSummaryRows.reduce((s, b) => s + b.pending, 0);
    builder.drawKpiRow([
      { label: 'Active Batches', value: String(batchSummaryRows.length), sublabel: 'With fee activity', tone: 'primary' },
      { label: 'Batch Collected', value: inr(batchCollected), sublabel: `Cash ${inr(batchCash)} • Online ${inr(batchOnline)}`, tone: 'paid' },
      { label: 'Batch Pending', value: inr(batchPending), sublabel: 'Outstanding batch dues', tone: batchPending > 0 ? 'saffron' : 'neutral' },
    ]);

    builder.drawSectionHeading('Batch-Wise Collection Breakdown', 'Batches compared by payable, Cash, Online, total collected, and pending dues');
    builder.drawTable({
      columns: [
        { key: 'batch', label: 'BATCH CODE & NAME', width: 105, bold: true },
        { key: 'students', label: 'STD', width: 38, align: 'center' },
        { key: 'payable', label: 'PAYABLE', width: 72, align: 'right' },
        { key: 'cash', label: 'CASH', width: 74, align: 'right' },
        { key: 'online', label: 'ONLINE', width: 74, align: 'right' },
        { key: 'collected', label: 'COLLECTED', width: 76, align: 'right', bold: true, colorKey: 'collectedColor' },
        { key: 'pending', label: 'PENDING', width: 76, align: 'right', colorKey: 'pendingColor' },
      ],
      rows: batchSummaryRows.map((b) => ({
        batch: `${b.batchName} (${b.batchCode})`,
        students: String(b.studentCount),
        payable: inr(b.payable),
        cash: inr(b.cashCollected),
        online: inr(b.onlineCollected),
        collected: inr(b.collected),
        collectedColor: PDF_COLORS.paid,
        pending: inr(b.pending),
        pendingColor: b.pending > 0 ? PDF_COLORS.saffronDark : PDF_COLORS.muted,
      })),
      totalsRow: {
        batch: 'TOTAL',
        students: String(batchSummaryRows.reduce((s, b) => s + b.studentCount, 0)),
        payable: inr(batchPayable),
        cash: inr(batchCash),
        online: inr(batchOnline),
        collected: inr(batchCollected),
        pending: inr(batchPending),
      },
      emptyMessage: 'No batch fee data available for the selected filters.',
    });
  } else if (reportType === 'pending' || reportType === 'overdue') {
    const isOverdue = reportType === 'overdue';
    const list = isOverdue ? overdueAssignments : pendingAssignments;
    const totalDue = list.reduce((s, a) => s + Number(a.remainingAmount), 0);

    builder.drawKpiRow([
      {
        label: isOverdue ? 'Total Overdue Fees' : 'Total Pending Fees',
        value: inr(totalDue),
        sublabel: `${list.length} student ledger(s)`,
        tone: isOverdue ? 'overdue' : 'saffron',
      },
      {
        label: 'Payable Value (Affected)',
        value: inr(list.reduce((s, a) => s + Number(a.totalPayable), 0)),
        sublabel: 'Total billed on open ledgers',
        tone: 'primary',
      },
      {
        label: 'Paid So Far',
        value: inr(list.reduce((s, a) => s + Number(a.paidAmount), 0)),
        sublabel: 'Collected toward open dues',
        tone: 'paid',
      },
    ]);

    builder.drawSectionHeading(
      isOverdue ? 'Overdue Fee Ledgers' : 'Pending Fee Ledgers',
      isOverdue ? 'Installments past due date requiring follow-up' : 'All open student fee balances'
    );
    builder.drawTable({
      columns: [
        { key: 'student', label: 'STUDENT REF & NAME', width: 142, bold: true },
        { key: 'mobile', label: 'MOBILE', width: 72 },
        { key: 'batch', label: 'BATCH', width: 84 },
        { key: 'dueDate', label: 'DUE DATE', width: 65 },
        { key: 'paid', label: 'PAID', width: 74, align: 'right' },
        { key: 'pending', label: 'PENDING', width: 78, align: 'right', bold: true, colorKey: 'pendingColor' },
      ],
      rows: list.map((a) => ({
        student: `${a.student.studentReference || buildStudentReferenceFromRelations(a.student)} • ${a.student.fullName}`,
        mobile: a.student.mobile,
        batch: a.student.batch.name,
        dueDate: formatPdfDate(a.dueDate),
        paid: inr(a.paidAmount),
        pending: inr(a.remainingAmount),
        pendingColor: isOverdue ? PDF_COLORS.overdue : PDF_COLORS.saffronDark,
      })),
      totalsRow: {
        student: `TOTAL (${list.length} accounts)`,
        mobile: '',
        batch: '',
        dueDate: '',
        paid: inr(list.reduce((s, a) => s + Number(a.paidAmount), 0)),
        pending: inr(totalDue),
      },
      emptyMessage: isOverdue ? 'No overdue fee ledgers found.' : 'No pending fee dues found.',
    });
  } else if (reportType === 'discounts') {
    const discountList = assignments.filter(
      (a) => Number(a.discountAmount) + Number(a.scholarshipAmount) > 0
    );
    const sumDiscount = discountList.reduce((s, a) => s + Number(a.discountAmount), 0);
    const sumScholarship = discountList.reduce((s, a) => s + Number(a.scholarshipAmount), 0);

    builder.drawKpiRow([
      { label: 'Total Concessions', value: inr(sumDiscount + sumScholarship), sublabel: `${discountList.length} student(s)`, tone: 'primary' },
      { label: 'Fee Discounts', value: inr(sumDiscount), sublabel: 'Direct fee waivers', tone: 'saffron' },
      { label: 'Scholarships', value: inr(sumScholarship), sublabel: 'Merit & aid grants', tone: 'paid' },
    ]);

    builder.drawSectionHeading('Discounts & Scholarships Register', 'Students with approved concessions');
    builder.drawTable({
      columns: [
        { key: 'student', label: 'STUDENT REF & NAME', width: 136, bold: true },
        { key: 'batch', label: 'BATCH', width: 75 },
        { key: 'base', label: 'BASE FEE', width: 76, align: 'right' },
        { key: 'discount', label: 'DISCOUNT', width: 74, align: 'right' },
        { key: 'scholarship', label: 'SCHOLARSHIP', width: 76, align: 'right' },
        { key: 'payable', label: 'NET PAYABLE', width: 78, align: 'right', bold: true },
      ],
      rows: discountList.map((a) => ({
        student: `${a.student.studentReference || buildStudentReferenceFromRelations(a.student)} • ${a.student.fullName}`,
        batch: a.student.batch.name,
        base: inr(a.baseAmount),
        discount: inr(a.discountAmount),
        scholarship: inr(a.scholarshipAmount),
        payable: inr(a.totalPayable),
      })),
      totalsRow: {
        student: `TOTAL (${discountList.length} students)`,
        batch: '',
        base: inr(discountList.reduce((s, a) => s + Number(a.baseAmount), 0)),
        discount: inr(sumDiscount),
        scholarship: inr(sumScholarship),
        payable: inr(discountList.reduce((s, a) => s + Number(a.totalPayable), 0)),
      },
      emptyMessage: 'No discounts or scholarships recorded for the selected filters.',
    });
  } else if (reportType === 'refunds') {
    builder.drawKpiRow([
      { label: 'Total Refunded', value: inr(totalRefunded), sublabel: `${refundPayments.length} refund transaction(s)`, tone: 'overdue' },
      { label: 'Gross Collections', value: inr(positiveSum), sublabel: `${positivePayments.length} verified receipts`, tone: 'paid' },
      { label: 'Net Collections', value: inr(totalCollected), sublabel: 'After refunds & adjustments', tone: 'primary' },
    ]);

    builder.drawSectionHeading('Refund & Reversal Register', 'Verified refund entries processed by administration');
    builder.drawTable({
      columns: [
        { key: 'date', label: 'DATE', width: 70 },
        { key: 'student', label: 'STUDENT REF & NAME', width: 155, bold: true },
        { key: 'method', label: 'METHOD', width: 80 },
        { key: 'reason', label: 'REASON / REFERENCE', width: 130 },
        { key: 'amount', label: 'REFUND AMOUNT', width: 80, align: 'right', bold: true, colorKey: 'amountColor' },
      ],
      rows: refundPayments.map((p) => ({
        date: formatPdfDate(p.paymentDate),
        student: `${p.student.studentReference || buildStudentReferenceFromRelations({ ...p.student, branch: p.branch })} • ${p.student.fullName}`,
        method: formatPaymentMethodLabel(p.paymentMethod),
        reason: p.correctionReason || p.notes || p.referenceNumber || '—',
        amount: inr(Math.abs(Number(p.amount))),
        amountColor: PDF_COLORS.overdue,
      })),
      totalsRow: {
        date: 'TOTAL',
        student: `${refundPayments.length} refund(s)`,
        method: '',
        reason: '',
        amount: inr(totalRefunded),
      },
      emptyMessage: 'No refund transactions recorded in the selected reporting period.',
    });
  }

  return builder.finalize(`Official ${metaInfo.title}`);
}

export async function buildStudentProfilePdfBuffer(input: StudentProfilePdfInput): Promise<Buffer> {
  const { student, settings } = input;
  const academyName = settings.academyName || 'Lakshya Academy';
  const { branchLine, contactLine } = buildBranchHeaderLines(settings, student.branch);
  const studentReference = buildStudentReferenceFromRelations(student);

  const builder = new LakshyaPdfBuilder(
    {
      academyName,
      tagline: settings.tagline || 'HERE WE CREATE AWAKENED MINDS',
      branchLine,
      contactLine,
      documentTitle: 'STUDENT PROFILE & LEDGER',
      documentNumber: studentReference,
      statusBadge: {
        label: student.status,
        tone: student.status === 'ACTIVE' ? 'paid' : student.status === 'LEFT' || student.status === 'INACTIVE' ? 'overdue' : 'neutral',
      },
      generatedAt: new Date(),
      metadata: [
        { label: 'Branch', value: student.branch.name },
        { label: 'Batch', value: `${student.batch.name} (${student.batch.code})` },
      ],
    },
    `${academyName} - Student Profile ${studentReference}`
  );

  const inr = (v: unknown) => formatIndianCurrency(v, builder.fonts.supportsRupee, 2);

  const guardian =
    student.fatherName ||
    student.parents[0]?.parent.fullName ||
    undefined;
  const parentPhone = student.parents[0]?.parent.mobile || undefined;

  const profileItems: PdfMetaItem[] = [
    { label: 'Full Name', value: student.fullName },
    { label: 'Permanent Student ID', value: student.studentCode },
    { label: 'Current Reference', value: studentReference },
    { label: 'Current Roll Number', value: student.rollNumber || '—' },
    ...(student.firstName ? [{ label: 'Student Name', value: student.firstName }] : []),
    ...(guardian ? [{ label: "Father's Name", value: guardian }] : []),
    ...(student.surname ? [{ label: 'Surname', value: student.surname }] : []),
    { label: 'Mobile Number', value: student.mobile },
    ...(student.alternateMobile ? [{ label: 'Alternate Mobile', value: student.alternateMobile }] : []),
    ...(student.dob ? [{ label: 'Date of Birth', value: formatPdfDate(student.dob) }] : []),
    ...(student.gender ? [{ label: 'Gender', value: student.gender }] : []),
    { label: 'Current Branch', value: student.branch.name },
    { label: 'Current Batch & Timing', value: `${student.batch.name} (${student.batch.timing})` },
    { label: 'Student Type', value: formatStudentTypeLabel(student.studentType) },
    { label: 'Admission Date', value: formatPdfDate(student.admissionDate) },
  ];
  if (parentPhone && parentPhone !== student.mobile) profileItems.push({ label: 'Guardian Mobile', value: parentPhone });
  if (student.motherName) profileItems.push({ label: "Mother's Name", value: student.motherName });
  if (student.email) profileItems.push({ label: 'Email', value: student.email });
  if (student.address) profileItems.push({ label: 'Address', value: student.address });

  builder.drawKeyValueCard('Student & Guardian Information', profileItems, 2);

  if (student.enrollments && student.enrollments.length > 0) {
    builder.drawSectionHeading('Batch Enrollments & Academic History');
    builder.drawTable({
      columns: [
        { key: 'batch', label: 'BRANCH / BATCH', width: 145, bold: true },
        { key: 'roll', label: 'ROLL NO.', width: 65 },
        { key: 'ref', label: 'STUDENT REFERENCE', width: 155 },
        { key: 'admitted', label: 'ADMITTED', width: 70 },
        { key: 'status', label: 'STATUS', width: 80, align: 'center' },
      ],
      rows: student.enrollments.map((enr) => {
        const ref =
          enr.studentReferenceSnapshot ||
          buildStudentReferenceFromRelations({
            studentCode: student.studentCode,
            rollNumber: enr.rollNumber,
            branch: enr.branch ?? student.branch,
            batch: enr.batch ?? student.batch,
          });
        const statusLabel = enr.isArchived
          ? 'ARCHIVED'
          : enr.status === StudentStatus.LEFT
            ? 'WITHDRAWN'
            : enr.isActive
              ? 'ACTIVE'
              : 'COMPLETED';
        return {
          batch: `${enr.batch?.name || '—'}${enr.branch?.name ? ` (${enr.branch.name})` : ''}`,
          roll: enr.rollNumber || '—',
          ref,
          admitted: formatPdfDate(enr.admissionDate),
          status: statusLabel,
        };
      }),
      emptyMessage: 'No batch enrollment records available.',
    });
  }

  const totalPayable = student.feeAssignments.reduce((s, a) => s + Number(a.totalPayable), 0);
  const totalPaid = student.feeAssignments.reduce((s, a) => s + Number(a.paidAmount), 0);
  const totalRemaining = student.feeAssignments.reduce((s, a) => s + Number(a.remainingAmount), 0);

  builder.drawKpiRow([
    { label: 'Total Fee Payable', value: inr(totalPayable), sublabel: `${student.feeAssignments.length} fee assignment(s)`, tone: 'primary' },
    { label: 'Total Fees Paid', value: inr(totalPaid), sublabel: `${student.payments.length} recorded payment(s)`, tone: 'paid' },
    { label: 'Balance Remaining', value: inr(totalRemaining), sublabel: totalRemaining > 0 ? 'Outstanding dues' : 'Settled in full', tone: totalRemaining > 0 ? 'saffron' : 'paid' },
  ]);

  builder.drawSectionHeading('Fee Assignments & Installments');
  builder.drawTable({
    columns: [
      { key: 'title', label: 'INSTALLMENT / FEE ITEM', width: 148, bold: true },
      { key: 'dueDate', label: 'DUE DATE', width: 66 },
      { key: 'payable', label: 'PAYABLE', width: 78, align: 'right' },
      { key: 'paid', label: 'PAID', width: 76, align: 'right', colorKey: 'paidColor' },
      { key: 'remaining', label: 'BALANCE', width: 78, align: 'right', bold: true, colorKey: 'remColor' },
      { key: 'status', label: 'STATUS', width: 69, align: 'center' },
    ],
    rows: student.feeAssignments.map((a) => ({
      title: a.enrollment?.batch?.name ? `${a.title} [${a.enrollment.batch.name}]` : a.title,
      dueDate: formatPdfDate(a.dueDate),
      payable: inr(a.totalPayable),
      paid: inr(a.paidAmount),
      paidColor: PDF_COLORS.paid,
      remaining: inr(a.remainingAmount),
      remColor: Number(a.remainingAmount) > 0 ? PDF_COLORS.overdue : PDF_COLORS.muted,
      status: a.status,
    })),
    totalsRow: {
      title: 'LEDGER TOTAL',
      dueDate: '',
      payable: inr(totalPayable),
      paid: inr(totalPaid),
      remaining: inr(totalRemaining),
      status: '',
    },
    emptyMessage: 'No fee assignments have been created for this student.',
  });

  builder.drawSectionHeading('Payment & Receipt History');
  builder.drawTable({
    columns: [
      { key: 'date', label: 'DATE', width: 68 },
      { key: 'receipt', label: 'RECEIPT NO.', width: 98, bold: true },
      { key: 'method', label: 'METHOD', width: 88 },
      { key: 'ref', label: 'REFERENCE ID', width: 110 },
      { key: 'status', label: 'STATUS', width: 69, align: 'center' },
      { key: 'amount', label: 'AMOUNT', width: 82, align: 'right', bold: true, colorKey: 'amtColor' },
    ],
    rows: student.payments.map((p) => ({
      date: formatPdfDate(p.paymentDate),
      receipt: p.receipt?.receiptNumber || '—',
      method: formatPaymentMethodLabel(p.paymentMethod),
      ref: p.referenceNumber || '—',
      status: p.status,
      amount: inr(p.amount),
      amtColor: p.isRefund || Number(p.amount) < 0 ? PDF_COLORS.overdue : PDF_COLORS.paid,
    })),
    emptyMessage: 'No payment transactions recorded for this student yet.',
  });

  return builder.finalize('Official Student Academic & Fee Profile');
}

export async function buildStaffReportPdfBuffer(params: {
  staff: StaffReportRecord[];
  settings: AcademySettings;
  branch?: Branch | null;
}): Promise<Buffer> {
  const { staff, settings, branch } = params;
  const academyName = settings.academyName || 'Lakshya Academy';
  const { branchLine, contactLine } = buildBranchHeaderLines(settings, branch);

  const builder = new LakshyaPdfBuilder(
    {
      academyName,
      tagline: settings.tagline || 'HERE WE CREATE AWAKENED MINDS',
      branchLine,
      contactLine,
      documentTitle: 'Staff & Faculty Directory',
      documentSubtitle: `${staff.length} Authorized Account(s)`,
      generatedAt: new Date(),
      metadata: [
        { label: 'Branch Scope', value: branch ? branch.name : 'All Branches' },
        { label: 'Total Accounts', value: String(staff.length) },
        { label: 'Active Accounts', value: String(staff.filter((u) => u.isActive).length) },
      ],
    },
    `${academyName} - Staff & Faculty Report`
  );

  builder.drawSectionHeading('Authorized Staff, Faculty & Administrators', 'Only active and provisioned institutional accounts are permitted access');
  builder.drawTable({
    columns: [
      { key: 'name', label: 'FULL NAME & CODE', width: 125, bold: true },
      { key: 'role', label: 'ROLE', width: 80 },
      { key: 'branch', label: 'BRANCH', width: 85 },
      { key: 'contact', label: 'EMAIL & MOBILE', width: 165 },
      { key: 'status', label: 'STATUS', width: 60, align: 'center', bold: true, colorKey: 'statusColor' },
    ],
    rows: staff.map((u) => ({
      name: u.teacherProfile?.employeeCode ? `${u.fullName}\n${u.teacherProfile.employeeCode}` : u.fullName,
      role: u.roleType.replace(/_/g, ' '),
      branch: u.branch?.name || 'All Branches',
      contact: u.mobile ? `${u.email}\n${u.mobile}` : u.email,
      status: u.isActive ? 'ACTIVE' : 'DISABLED',
      statusColor: u.isActive ? PDF_COLORS.paid : PDF_COLORS.overdue,
    })),
    emptyMessage: 'No staff or faculty accounts found for the selected scope.',
  });

  return builder.finalize('Official Staff & Faculty Directory');
}

export interface BatchSummaryPdfStudent {
  rollNumber?: string | null;
  studentCode: string;
  studentReference: string;
  fullName: string;
  fatherName?: string | null;
  mobile: string;
  studentType?: StudentType | null;
  status: string;
  totalPayable: number;
  paidAmount: number;
  remainingAmount: number;
  feeStatus: FeeStatus;
}

export async function buildBatchSummaryPdfBuffer(params: {
  batch: {
    code: string;
    name: string;
    timing: string;
    capacity: number;
    isArchived: boolean;
    branch: Branch;
  };
  students: BatchSummaryPdfStudent[];
  activeStudentCount: number;
  financialTotals?: {
    totalPayable: number;
    totalCollected: number;
    totalPending: number;
  };
  settings: AcademySettings;
}): Promise<Buffer> {
  const { batch, students, activeStudentCount, financialTotals, settings } = params;
  const academyName = settings.academyName || 'Lakshya Academy';
  const { branchLine, contactLine } = buildBranchHeaderLines(settings, batch.branch);

  const totalPayable =
    financialTotals?.totalPayable ?? students.reduce((sum, s) => sum + s.totalPayable, 0);
  const totalCollected =
    financialTotals?.totalCollected ?? students.reduce((sum, s) => sum + s.paidAmount, 0);
  const totalRemaining =
    financialTotals?.totalPending ?? students.reduce((sum, s) => sum + s.remainingAmount, 0);

  const builder = new LakshyaPdfBuilder(
    {
      academyName,
      tagline: settings.tagline || 'HERE WE CREATE AWAKENED MINDS',
      branchLine,
      contactLine,
      documentTitle: 'BATCH SUMMARY & STUDENT REGISTER',
      documentSubtitle: `${batch.name} (${batch.branch.name})`,
      statusBadge: {
        label: batch.isArchived ? 'ARCHIVED' : 'ACTIVE BATCH',
        tone: batch.isArchived ? 'neutral' : 'paid',
      },
      generatedAt: new Date(),
      metadata: [
        { label: 'Branch', value: `${batch.branch.name} (${batch.branch.code})` },
        { label: 'Timing', value: batch.timing },
        { label: 'Batch Capacity', value: `${activeStudentCount} active / ${batch.capacity} seats` },
        { label: 'Total Students', value: `${students.length} enrolled` },
      ],
    },
    `${academyName} - Batch Summary ${batch.name}`
  );

  const inr = (v: unknown) => formatIndianCurrency(v, builder.fonts.supportsRupee, 2);

  builder.drawKpiRow([
    {
      label: 'Active Students',
      value: `${activeStudentCount}`,
      sublabel: `${students.length} total in batch (${batch.capacity} capacity)`,
      tone: 'primary',
    },
    {
      label: 'Total Fees Payable',
      value: inr(totalPayable),
      sublabel: `Paid: ${inr(totalCollected)}`,
      tone: 'paid',
    },
    {
      label: 'Remaining Fees',
      value: inr(totalRemaining),
      sublabel: totalRemaining > 0 ? 'Outstanding batch balance' : 'All dues settled',
      tone: totalRemaining > 0 ? 'saffron' : 'paid',
    },
  ]);

  builder.drawSectionHeading(
    'Batch Student Fee Register',
    'Complete enrolled student list with roll number, contact, and fee balances'
  );
  builder.drawTable({
    columns: [
      { key: 'roll', label: 'ROLL & REF', width: 92, bold: true },
      { key: 'student', label: 'STUDENT & CONTACT', width: 155, bold: true },
      { key: 'total', label: 'TOTAL FEE', width: 72, align: 'right' },
      { key: 'paid', label: 'PAID', width: 70, align: 'right', colorKey: 'paidColor' },
      { key: 'remaining', label: 'REMAINING', width: 74, align: 'right', bold: true, colorKey: 'remColor' },
      { key: 'status', label: 'STATUS', width: 52, align: 'center', bold: true, colorKey: 'statusColor' },
    ],
    rows: students.map((s) => ({
      roll: `${s.rollNumber ? `Roll ${s.rollNumber}` : 'No Roll'}\n${s.studentReference}`,
      student: `${s.fullName}\n${s.mobile}${s.studentType ? ` • ${formatStudentTypeLabel(s.studentType)}` : ''}`,
      total: inr(s.totalPayable),
      paid: inr(s.paidAmount),
      paidColor: PDF_COLORS.paid,
      remaining: inr(s.remainingAmount),
      remColor: s.remainingAmount > 0 ? PDF_COLORS.overdue : PDF_COLORS.muted,
      status: s.feeStatus,
      statusColor:
        s.feeStatus === FeeStatus.PAID
          ? PDF_COLORS.paid
          : s.feeStatus === FeeStatus.OVERDUE
          ? PDF_COLORS.overdue
          : PDF_COLORS.saffronDark,
    })),
    totalsRow: {
      roll: 'TOTAL',
      student: `${students.length} student(s)`,
      total: inr(totalPayable),
      paid: inr(totalCollected),
      remaining: inr(totalRemaining),
      status: '',
    },
    emptyMessage: 'No students are assigned to this batch yet.',
  });

  return builder.finalize(`Official Batch Summary — ${batch.name}`);
}
