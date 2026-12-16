import { FeeStatus, PaymentRecordStatus, RoleType } from '@prisma/client';
import * as XLSX from 'xlsx';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requirePermission, resolveBranchFilter } from '../middleware/rbac.js';
import {
  classifyFeeAssignmentForActiveMetrics,
  hasEnrollmentModel,
} from '../services/archiveService.js';
import { getAcademySettingsOrDefault } from '../services/pdfDesignSystem.js';
import {
  aggregateMonthWiseCollections,
  buildFinancialAndModuleReportPdf,
  buildReportPdfFilename,
  buildStaffReportPdfBuffer,
  getIstDateKey,
  type SupportedPdfReportType,
} from '../services/reportPdf.js';
import { createRouter } from '../utils/createRouter.js';
import {
  buildPaymentMethodPrismaFilter,
  formatPaymentMethodLabel,
  getIstReportingWindows,
  normalizeStudentTypeFilter,
  summarizePaymentsCashOnline,
} from '../utils/feeClassification.js';
import { buildStudentReferenceFromRelations, formatStudentReference } from '../utils/studentReference.js';

const router = createRouter();

function buildDateFilter(fromDate?: string, toDate?: string, month?: string) {
  if (!fromDate && !toDate && !month) return undefined;
  const range: { gte?: Date; lte?: Date } = {};

  if (month && /^\d{4}-\d{2}$/.test(month.trim())) {
    const [yearStr, monthStr] = month.trim().split('-');
    const yearNum = Number(yearStr);
    const monthNum = Number(monthStr);
    if (monthNum >= 1 && monthNum <= 12) {
      const lastDay = new Date(Date.UTC(yearNum, monthNum, 0)).getUTCDate();
      range.gte = new Date(`${yearStr}-${monthStr}-01T00:00:00.000+05:30`);
      range.lte = new Date(`${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}T23:59:59.999+05:30`);
    }
  }

  if (fromDate) range.gte = new Date(`${fromDate.trim()}T00:00:00.000+05:30`);
  if (toDate) range.lte = new Date(`${toDate.trim()}T23:59:59.999+05:30`);
  return Object.keys(range).length > 0 ? range : undefined;
}

async function queryReportData(params: {
  user: NonNullable<Express.Request['user']>;
  branchId?: string;
  academicYearId?: string;
  classId?: string;
  batchId?: string;
  studentType?: string;
  paymentMethod?: string;
  month?: string;
  fromDate?: string;
  toDate?: string;
  includeUnclippedPeriods?: boolean;
}) {
  const scopedBranchId = resolveBranchFilter(params.user, params.branchId);
  const dateRange = buildDateFilter(params.fromDate, params.toDate, params.month);
  const parsedMethod = buildPaymentMethodPrismaFilter(params.paymentMethod);
  const parsedStudentType = normalizeStudentTypeFilter(params.studentType);
  const enrollmentAware = hasEnrollmentModel(prisma);

  const assignmentAndClauses: Record<string, unknown>[] = [];
  const paymentAndClauses: Record<string, unknown>[] = [];

  if (enrollmentAware) {
    if (scopedBranchId) {
      assignmentAndClauses.push({
        OR: [{ enrollment: { branchId: scopedBranchId } }, { enrollmentId: null, student: { branchId: scopedBranchId } }],
      });
    }
    if (params.academicYearId && params.academicYearId !== 'ALL') {
      paymentAndClauses.push({
        OR: [{ enrollment: { academicYearId: params.academicYearId } }, { enrollmentId: null, student: { academicYearId: params.academicYearId } }],
      });
    }
    if (params.classId && params.classId !== 'ALL') {
      assignmentAndClauses.push({
        OR: [{ enrollment: { classId: params.classId } }, { enrollmentId: null, student: { classId: params.classId } }],
      });
      paymentAndClauses.push({
        OR: [{ enrollment: { classId: params.classId } }, { enrollmentId: null, student: { classId: params.classId } }],
      });
    }
    if (params.batchId && params.batchId !== 'ALL') {
      assignmentAndClauses.push({
        OR: [{ enrollment: { batchId: params.batchId } }, { enrollmentId: null, student: { batchId: params.batchId } }],
      });
      paymentAndClauses.push({
        OR: [{ enrollment: { batchId: params.batchId } }, { enrollmentId: null, student: { batchId: params.batchId } }],
      });
    }
    if (parsedStudentType !== undefined) {
      assignmentAndClauses.push({ student: { studentType: parsedStudentType } });
      paymentAndClauses.push({ student: { studentType: parsedStudentType } });
    }
  }

  const studentFilter: Record<string, unknown> = {};
  if (!enrollmentAware) {
    if (scopedBranchId) studentFilter.branchId = scopedBranchId;
    if (params.academicYearId && params.academicYearId !== 'ALL') {
      studentFilter.academicYearId = params.academicYearId;
    }
    if (params.classId && params.classId !== 'ALL') studentFilter.classId = params.classId;
    if (params.batchId && params.batchId !== 'ALL') studentFilter.batchId = params.batchId;
    if (parsedStudentType !== undefined) studentFilter.studentType = parsedStudentType;
  }

  const basePaymentWhere: Record<string, unknown> = {
    status: { in: [PaymentRecordStatus.VERIFIED, PaymentRecordStatus.REFUNDED] },
  };
  if (scopedBranchId) basePaymentWhere.branchId = scopedBranchId;
  if (parsedMethod) basePaymentWhere.paymentMethod = parsedMethod;

  if (!enrollmentAware) {
    const paymentStudentFilter: Record<string, unknown> = {};
    if (params.academicYearId && params.academicYearId !== 'ALL') {
      paymentStudentFilter.academicYearId = params.academicYearId;
    }
    if (params.classId && params.classId !== 'ALL') paymentStudentFilter.classId = params.classId;
    if (params.batchId && params.batchId !== 'ALL') paymentStudentFilter.batchId = params.batchId;
    if (parsedStudentType !== undefined) paymentStudentFilter.studentType = parsedStudentType;
    if (Object.keys(paymentStudentFilter).length > 0) basePaymentWhere.student = paymentStudentFilter;
  } else if (paymentAndClauses.length > 0) {
    basePaymentWhere.AND = paymentAndClauses;
  }

  const paymentWhere: Record<string, unknown> = {
    ...basePaymentWhere,
    ...(dateRange ? { paymentDate: dateRange } : {}),
  };

  const assignmentWhere: Record<string, unknown> = {};
  if (params.academicYearId && params.academicYearId !== 'ALL') {
    assignmentWhere.academicYearId = params.academicYearId;
  }
  if (!enrollmentAware && Object.keys(studentFilter).length > 0) {
    assignmentWhere.student = studentFilter;
  } else if (assignmentAndClauses.length > 0) {
    assignmentWhere.AND = assignmentAndClauses;
  }

  const paymentInclude = {
    student: {
      select: {
        id: true,
        studentCode: true,
        rollNumber: true,
        fullName: true,
        mobile: true,
        studentType: true,
        academicYearId: true,
        classId: true,
        course: { select: { name: true } },
        academicClass: { select: { name: true } },
        batch: { select: { id: true, name: true, code: true } },
      },
    },
    enrollment: {
      select: {
        id: true,
        batchId: true,
        branchId: true,
        rollNumber: true,
        studentReferenceSnapshot: true,
        branch: { select: { id: true, name: true } },
        batch: { select: { id: true, name: true, code: true } },
      },
    },
    branch: { select: { id: true, name: true, code: true } },
    receipt: { select: { id: true, receiptNumber: true, studentReferenceSnapshot: true } },
  };

  const [rawPayments, rawUnclippedPayments, rawAssignments, branches, batches] = await Promise.all([
    prisma.feePayment.findMany({
      where: paymentWhere,
      include: paymentInclude,
      orderBy: { paymentDate: 'desc' },
    }),
    dateRange && params.includeUnclippedPeriods
      ? prisma.feePayment.findMany({
          where: basePaymentWhere,
          include: paymentInclude,
          orderBy: { paymentDate: 'desc' },
        })
      : Promise.resolve(null),
    prisma.studentFeeAssignment.findMany({
      where: assignmentWhere,
      include: {
        enrollment: {
          select: {
            id: true,
            batchId: true,
            branchId: true,
            rollNumber: true,
            studentReferenceSnapshot: true,
            status: true,
            isActive: true,
            isArchived: true,
            branch: { select: { id: true, name: true, isActive: true, isArchived: true } },
            batch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true, deletedAt: true } },
          },
        },
        student: {
          select: {
            id: true,
            studentCode: true,
            rollNumber: true,
            fullName: true,
            mobile: true,
            studentType: true,
            status: true,
            isActive: true,
            isArchived: true,
            academicYearId: true,
            classId: true,
            branch: { select: { id: true, name: true, isActive: true, isArchived: true } },
            course: { select: { name: true } },
            academicClass: { select: { name: true } },
            batch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true, deletedAt: true } },
          },
        },
      },
      orderBy: { dueDate: 'asc' },
    }),
    prisma.branch.findMany({ where: scopedBranchId ? { id: scopedBranchId } : {} }),
    prisma.batch.findMany({
      where: {
        ...(scopedBranchId ? { branchId: scopedBranchId } : {}),
        ...(params.academicYearId && params.academicYearId !== 'ALL'
          ? { academicYearId: params.academicYearId }
          : {}),
        ...(params.classId && params.classId !== 'ALL' ? { classId: params.classId } : {}),
        ...(params.batchId && params.batchId !== 'ALL' ? { id: params.batchId } : {}),
      },
      include: { course: { select: { name: true } } },
    }),
  ]);

  const normalizePaymentRow = (p: (typeof rawPayments)[number]) => {
    const enr = p.enrollment;
    if (!enr) return p;
    const effectiveBranch = enr.branch ?? p.branch;
    const effectiveBatch = enr.batch;
    const effectiveRoll = enr.rollNumber ?? p.student.rollNumber;
    const studentReference =
      enr.studentReferenceSnapshot ||
      p.receipt?.studentReferenceSnapshot ||
      buildStudentReferenceFromRelations({
        studentCode: p.student.studentCode,
        rollNumber: effectiveRoll,
        branch: effectiveBranch,
        batch: effectiveBatch,
      });
    return {
      ...p,
      student: {
        ...p.student,
        rollNumber: effectiveRoll,
        batch: effectiveBatch,
        studentReference,
      },
    };
  };

  const payments = rawPayments.map(normalizePaymentRow);
  const unclippedPayments = rawUnclippedPayments ? rawUnclippedPayments.map(normalizePaymentRow) : null;
  const assignments = rawAssignments.map((a) => {
    const enr = a.enrollment;
    if (!enr) return a;
    const effectiveRoll = enr.rollNumber ?? a.student.rollNumber;
    const studentReference =
      enr.studentReferenceSnapshot ||
      buildStudentReferenceFromRelations({
        studentCode: a.student.studentCode,
        rollNumber: effectiveRoll,
        branch: enr.branch,
        batch: enr.batch,
      });
    return {
      ...a,
      student: {
        ...a.student,
        rollNumber: effectiveRoll,
        branch: enr.branch,
        batch: enr.batch,
        studentReference,
      },
    };
  });

  const branchesWithPayments = new Set<string>(payments.map((p) => p.branchId));
  const relevantBranches = branches.filter(
    (b) =>
      ((b as { isActive?: boolean }).isActive !== false &&
        (b as { isArchived?: boolean }).isArchived !== true) ||
      branchesWithPayments.has(b.id)
  );

  const batchesWithHistory = new Set<string>([
    ...payments.map((p) => p.student.batch.id),
    ...assignments
      .filter((a) => classifyFeeAssignmentForActiveMetrics(a) !== 'ARCHIVED_EXCLUDED')
      .map((a) => a.student.batch.id),
  ]);
  const relevantBatches = batches.filter(
    (b) => (!b.deletedAt && !b.isArchived) || batchesWithHistory.has(b.id)
  );

  return {
    payments,
    periodPayments: unclippedPayments ?? payments,
    assignments,
    branches: relevantBranches,
    batches: relevantBatches,
  };
}

router.get(
  '/summary',
  authenticate,
  requirePermission('canViewReports'),
  async (req, res) => {
    const {
      branchId,
      academicYearId,
      classId,
      batchId,
      studentType,
      paymentMethod,
      month,
      fromDate,
      toDate,
    } = req.query as Record<string, string | undefined>;

    const { payments, periodPayments, assignments, branches, batches } = await queryReportData({
      user: req.user!,
      branchId,
      academicYearId,
      classId,
      batchId,
      studentType,
      paymentMethod,
      month,
      fromDate,
      toDate,
      includeUnclippedPeriods: true,
    });

    const windows = getIstReportingWindows();
    const todayPeriod = summarizePaymentsCashOnline(periodPayments, windows.todayStart, windows.todayEnd);
    const yesterdayPeriod = summarizePaymentsCashOnline(
      periodPayments,
      windows.yesterdayStart,
      windows.yesterdayEnd
    );
    const weekPeriod = summarizePaymentsCashOnline(periodPayments, windows.weekStart, windows.weekEnd);
    const monthPeriod = summarizePaymentsCashOnline(periodPayments, windows.monthStart, windows.monthEnd);
    const customPeriod = summarizePaymentsCashOnline(payments);

    const now = new Date();
    const startOfToday = windows.todayStart;
    const startOfYear = new Date(Date.UTC(now.getUTCFullYear(), 0, 1) - 330 * 60 * 1000);

    const positivePayments = payments.filter((p) => !p.isRefund && Number(p.amount) > 0);
    const refundPayments = payments.filter((p) => p.isRefund || Number(p.amount) < 0);

    const dailyCollection = todayPeriod.total;
    const yesterdayCollection = yesterdayPeriod.total;
    const weeklyCollection = weekPeriod.total;
    const monthlyCollection = monthPeriod.total;
    const yearlyCollection = periodPayments
      .filter((p) => p.paymentDate >= startOfYear)
      .reduce((s, p) => s + Number(p.amount), 0);
    const totalFilteredCollection = customPeriod.total;
    const totalRefunded = customPeriod.refunded;

    const activeAssignments = assignments.filter(
      (a) => classifyFeeAssignmentForActiveMetrics(a) === 'ACTIVE'
    );
    const withdrawnSettledAssignments = assignments.filter(
      (a) => classifyFeeAssignmentForActiveMetrics(a) === 'WITHDRAWN_SETTLED'
    );

    const totalExpected =
      activeAssignments.reduce((s, a) => s + Number(a.totalPayable), 0) +
      withdrawnSettledAssignments.reduce((s, a) => s + Number(a.paidAmount), 0);
    const totalPending = activeAssignments.reduce((s, a) => s + Number(a.remainingAmount), 0);
    const overdueItems = activeAssignments.filter(
      (a) =>
        Number(a.remainingAmount) > 0 &&
        (a.status === FeeStatus.OVERDUE || new Date(a.dueDate) < startOfToday)
    );
    const totalOverdue = overdueItems.reduce((s, a) => s + Number(a.remainingAmount), 0);
    const totalDiscounts = assignments.reduce(
      (s, a) => s + Number(a.discountAmount) + Number(a.scholarshipAmount),
      0
    );

    const methodMap = new Map<string, { method: string; amount: number; count: number }>();
    for (const p of positivePayments) {
      const cur = methodMap.get(p.paymentMethod) ?? { method: p.paymentMethod, amount: 0, count: 0 };
      cur.amount += Number(p.amount);
      cur.count += 1;
      methodMap.set(p.paymentMethod, cur);
    }

    const branchRevenue = branches.map((b) => ({
      branchId: b.id,
      branchName: b.name,
      collected: payments.filter((p) => p.branchId === b.id).reduce((s, p) => s + Number(p.amount), 0),
      pending: activeAssignments
        .filter((a) => a.student.branch.id === b.id)
        .reduce((s, a) => s + Number(a.remainingAmount), 0),
    }));

    const batchWise = batches.map((b) => {
      const batchAssignments = activeAssignments.filter((a) => a.student.batch.id === b.id);
      const batchCancelledPaid = withdrawnSettledAssignments
        .filter((a) => a.student.batch.id === b.id)
        .reduce((s, a) => s + Number(a.paidAmount), 0);
      const batchPayments = payments.filter((p) => p.student.batch.id === b.id);
      const paymentSplit = summarizePaymentsCashOnline(batchPayments);
      const totalPayable =
        batchAssignments.reduce((s, a) => s + Number(a.totalPayable), 0) + batchCancelledPaid;
      const collected = paymentSplit.total;

      const studentLedgerMap = new Map<
        string,
        { paid: number; remaining: number; hasPartial: boolean }
      >();
      for (const a of batchAssignments) {
        const cur = studentLedgerMap.get(a.student.id) ?? { paid: 0, remaining: 0, hasPartial: false };
        cur.paid += Number(a.paidAmount);
        cur.remaining += Number(a.remainingAmount);
        if (a.status === FeeStatus.PARTIAL) cur.hasPartial = true;
        studentLedgerMap.set(a.student.id, cur);
      }

      let paidStudents = 0;
      let partialStudents = 0;
      let pendingStudents = 0;
      for (const entry of studentLedgerMap.values()) {
        if (entry.remaining <= 0) {
          paidStudents += 1;
        } else if (entry.paid > 0 || entry.hasPartial) {
          partialStudents += 1;
        } else {
          pendingStudents += 1;
        }
      }

      return {
        batchId: b.id,
        batchName: b.name,
        code: b.code,
        courseName: b.course?.name ?? '',
        studentCount: studentLedgerMap.size,
        transactionCount: paymentSplit.transactionCount,
        totalPayable,
        collected,
        cashCollected: paymentSplit.cash,
        onlineCollected: paymentSplit.online,
        pending: batchAssignments.reduce((s, a) => s + Number(a.remainingAmount), 0),
        paidStudents,
        partialStudents,
        pendingStudents,
        collectionRate: totalPayable > 0 ? Math.round((Math.max(0, collected) / totalPayable) * 100) : 0,
        discounts: batchAssignments.reduce(
          (s, a) => s + Number(a.discountAmount) + Number(a.scholarshipAmount),
          0
        ),
      };
    });

    const monthWise = aggregateMonthWiseCollections(payments);

    const dateTrendMap = new Map<string, number>();
    for (const p of payments) {
      const key = getIstDateKey(p.paymentDate);
      dateTrendMap.set(key, (dateTrendMap.get(key) ?? 0) + Number(p.amount));
    }
    const collectionTimeline = Array.from(dateTrendMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, amount]) => ({ date, amount }));

    const studentWise = activeAssignments.map((a) => ({
      assignmentId: a.id,
      studentId: a.student.id,
      studentCode: a.student.studentCode,
      studentReference:
        (a.student as { studentReference?: string }).studentReference ||
        buildStudentReferenceFromRelations(a.student),
      rollNumber: a.student.rollNumber,
      studentName: a.student.fullName,
      mobile: a.student.mobile,
      branchName: a.student.branch.name,
      courseName: a.student.course?.name ?? '',
      className: a.student.academicClass?.name ?? '',
      batchName: a.student.batch.name,
      baseAmount: Number(a.baseAmount),
      totalPayable: Number(a.totalPayable),
      discountAmount: Number(a.discountAmount),
      scholarshipAmount: Number(a.scholarshipAmount),
      paidAmount: Number(a.paidAmount),
      remainingAmount: Number(a.remainingAmount),
      status: a.status,
      dueDate: a.dueDate,
    }));

    const pendingReport = studentWise.filter((s) => s.remainingAmount > 0);
    const overdueReport = overdueItems.map((a) => ({
      assignmentId: a.id,
      studentId: a.student.id,
      studentCode: a.student.studentCode,
      studentReference:
        (a.student as { studentReference?: string }).studentReference ||
        buildStudentReferenceFromRelations(a.student),
      rollNumber: a.student.rollNumber,
      studentName: a.student.fullName,
      mobile: a.student.mobile,
      batchName: a.student.batch.name,
      courseName: a.student.course?.name ?? '',
      remainingAmount: Number(a.remainingAmount),
      dueDate: a.dueDate,
    }));
    const discountReport = studentWise.filter((s) => s.discountAmount + s.scholarshipAmount > 0);
    const enrichedPayments = payments.map((p) => ({
      ...p,
      student: {
        ...p.student,
        studentReference:
          (p.student as { studentReference?: string }).studentReference ||
          buildStudentReferenceFromRelations({ ...p.student, branch: p.branch }),
      },
    }));
    const enrichedRefunds = refundPayments.map((p) => ({
      ...p,
      student: {
        ...p.student,
        studentReference:
          (p.student as { studentReference?: string }).studentReference ||
          buildStudentReferenceFromRelations({ ...p.student, branch: p.branch }),
      },
    }));

    res.json({
      totals: {
        dailyCollection,
        yesterdayCollection,
        weeklyCollection,
        monthlyCollection,
        yearlyCollection,
        totalFilteredCollection,
        cashCollection: customPeriod.cash,
        onlineCollection: customPeriod.online,
        totalExpected,
        totalPending,
        totalOverdue,
        totalDiscounts,
        totalRefunded,
        transactionCount: payments.length,
      },
      periods: {
        today: todayPeriod,
        yesterday: yesterdayPeriod,
        thisWeek: weekPeriod,
        thisMonth: monthPeriod,
        customRange: customPeriod,
      },
      byMethod: Array.from(methodMap.values()),
      branchRevenue,
      batchWise,
      monthWise,
      collectionTimeline,
      studentWise,
      pendingReport,
      overdueReport,
      discountReport,
      refundReport: enrichedRefunds,
      transactions: enrichedPayments,
    });
  }
);

router.get(
  '/export/xlsx',
  authenticate,
  requirePermission('canExportData'),
  async (req, res) => {
    const {
      reportType = 'collections',
      branchId,
      academicYearId,
      classId,
      batchId,
      studentType,
      paymentMethod,
      month,
      fromDate,
      toDate,
    } = req.query as Record<string, string | undefined>;

    const { payments, assignments, batches } = await queryReportData({
      user: req.user!,
      branchId,
      academicYearId,
      classId,
      batchId,
      studentType,
      paymentMethod,
      month,
      fromDate,
      toDate,
    });

    const wb = XLSX.utils.book_new();
    let sheetName = 'Financial Report';
    let rows: Record<string, unknown>[] = [];

    const activeAssignmentsForExport = assignments.filter(
      (a) => classifyFeeAssignmentForActiveMetrics(a) === 'ACTIVE'
    );
    const withdrawnSettledForExport = assignments.filter(
      (a) => classifyFeeAssignmentForActiveMetrics(a) === 'WITHDRAWN_SETTLED'
    );

    if (reportType === 'pending' || reportType === 'overdue') {
      const now = new Date();
      const filtered = activeAssignmentsForExport.filter((a) => {
        if (Number(a.remainingAmount) <= 0) return false;
        if (reportType === 'overdue') {
          return a.status === FeeStatus.OVERDUE || new Date(a.dueDate) < now;
        }
        return true;
      });
      sheetName = reportType === 'overdue' ? 'Overdue Fees' : 'Pending Fees';
      rows = filtered.map((a) => ({
        'Student Reference':
          (a.student as { studentReference?: string }).studentReference ||
          buildStudentReferenceFromRelations(a.student),
        'Roll Number': a.student.rollNumber || '',
        'Student Name': a.student.fullName,
        Mobile: a.student.mobile,
        Batch: a.student.batch.name,
        'Due Date': a.dueDate.toISOString().slice(0, 10),
        'Total Payable (INR)': Number(a.totalPayable),
        'Paid (INR)': Number(a.paidAmount),
        'Pending (INR)': Number(a.remainingAmount),
        Status: a.status,
      }));
    } else if (reportType === 'monthly') {
      sheetName = 'Month-Wise Fee Report';
      rows = aggregateMonthWiseCollections(payments).map((m) => ({
        Month: m.monthLabel,
        'Period Key': m.monthKey,
        'Verified Payments': m.transactionCount,
        'Refund Entries': m.refundCount,
        'Cash Collected (INR)': m.cashCollected,
        'Online Collected (INR)': m.onlineCollected,
        'Gross Collected (INR)': m.grossCollected,
        'Refunded (INR)': m.refunded,
        'Net Collected (INR)': m.netCollected,
      }));
    } else if (reportType === 'batch') {
      sheetName = 'Batch Fee Report';
      rows = batches.map((b) => {
        const ba = activeAssignmentsForExport.filter((a) => a.student.batch.id === b.id);
        const cancelledPaid = withdrawnSettledForExport
          .filter((a) => a.student.batch.id === b.id)
          .reduce((s, a) => s + Number(a.paidAmount), 0);
        const bp = payments.filter((p) => p.student.batch.id === b.id);
        const split = summarizePaymentsCashOnline(bp);
        const byStu = new Map<string, { paid: number; remaining: number; partial: boolean }>();
        for (const a of ba) {
          const cur = byStu.get(a.student.id) ?? { paid: 0, remaining: 0, partial: false };
          cur.paid += Number(a.paidAmount);
          cur.remaining += Number(a.remainingAmount);
          if (a.status === FeeStatus.PARTIAL) cur.partial = true;
          byStu.set(a.student.id, cur);
        }
        let paidStudents = 0;
        let partialStudents = 0;
        let pendingStudents = 0;
        for (const st of byStu.values()) {
          if (st.remaining <= 0) paidStudents += 1;
          else if (st.paid > 0 || st.partial) partialStudents += 1;
          else pendingStudents += 1;
        }
        return {
          'Batch Code': b.code,
          'Batch Name': b.name,
          Students: byStu.size,
          'Total Payable (INR)': ba.reduce((s, a) => s + Number(a.totalPayable), 0) + cancelledPaid,
          'Cash Collected (INR)': split.cash,
          'Online Collected (INR)': split.online,
          'Collected (INR)': split.total,
          'Pending (INR)': ba.reduce((s, a) => s + Number(a.remainingAmount), 0),
          'Paid Students': paidStudents,
          'Partial Students': partialStudents,
          'Pending Students': pendingStudents,
        };
      });
    } else if (reportType === 'discounts') {
      sheetName = 'Discounts Report';
      rows = assignments
        .filter((a) => Number(a.discountAmount) + Number(a.scholarshipAmount) > 0)
        .map((a) => ({
          'Student Reference':
            (a.student as { studentReference?: string }).studentReference ||
            buildStudentReferenceFromRelations(a.student),
          'Roll Number': a.student.rollNumber || '',
          'Student Name': a.student.fullName,
          Batch: a.student.batch.name,
          'Base Fee (INR)': Number(a.baseAmount),
          'Discount (INR)': Number(a.discountAmount),
          'Scholarship (INR)': Number(a.scholarshipAmount),
          'Final Payable (INR)': Number(a.totalPayable),
        }));
    } else if (reportType === 'refunds') {
      sheetName = 'Refund Report';
      rows = payments
        .filter((p) => p.isRefund || Number(p.amount) < 0)
        .map((p) => ({
          Date: p.paymentDate.toISOString().slice(0, 10),
          'Student Reference': buildStudentReferenceFromRelations({ ...p.student, branch: p.branch }),
          'Roll Number': p.student.rollNumber || '',
          'Student Name': p.student.fullName,
          Method: formatPaymentMethodLabel(p.paymentMethod),
          Reference: p.referenceNumber || '-',
          'Refund Amount (INR)': Math.abs(Number(p.amount)),
          Reason: p.correctionReason || p.notes || '-',
        }));
    } else {
      sheetName = 'Collections';
      rows = payments.map((p) => ({
        Date: p.paymentDate.toISOString().slice(0, 10),
        'Receipt Number': p.receipt?.receiptNumber || '-',
        'Student Reference':
          (p.student as { studentReference?: string }).studentReference ||
          buildStudentReferenceFromRelations({ ...p.student, branch: p.branch }),
        'Roll Number': p.student.rollNumber || '',
        'Student Name': p.student.fullName,
        Batch: p.student.batch.name,
        Branch: p.branch.name,
        Method: formatPaymentMethodLabel(p.paymentMethod),
        Reference: p.referenceNumber || '-',
        'Amount (INR)': Number(p.amount),
        Type: p.isRefund ? 'Refund' : p.isCorrection ? 'Correction' : 'Payment',
      }));
    }

    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    res.setHeader('Content-Disposition', `attachment; filename="lakshya-${reportType}-report.xlsx"`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buf);
  }
);

router.get(
  '/export/pdf',
  authenticate,
  requirePermission('canViewReports'),
  async (req, res) => {
    const {
      reportType: rawReportType,
      branchId,
      academicYearId,
      classId,
      batchId,
      studentType,
      paymentMethod,
      month,
      fromDate,
      toDate,
    } = req.query as Record<string, string | undefined>;

    const validTypes: SupportedPdfReportType[] = [
      'financial',
      'collections',
      'monthly',
      'student_wise',
      'students',
      'batch',
      'pending',
      'overdue',
      'discounts',
      'refunds',
      'staff',
    ];
    const reportType: SupportedPdfReportType = validTypes.includes(rawReportType as SupportedPdfReportType)
      ? (rawReportType as SupportedPdfReportType)
      : 'financial';

    const settings = await getAcademySettingsOrDefault();
    const scopedBranchId = resolveBranchFilter(req.user!, branchId);
    const activeBranch = scopedBranchId
      ? await prisma.branch.findUnique({ where: { id: scopedBranchId } })
      : null;

    if (reportType === 'staff') {
      if (req.user!.roleType !== RoleType.SUPER_ADMIN && req.user!.roleType !== RoleType.BRANCH_ADMIN) {
        res.status(403).json({ error: 'Only Administrators can export staff reports' });
        return;
      }
      const staff = await prisma.user.findMany({
        where: {
          roleType: { in: [RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN, RoleType.STAFF, RoleType.TEACHER] },
          ...(scopedBranchId ? { branchId: scopedBranchId } : {}),
        },
        include: {
          branch: { select: { name: true } },
          teacherProfile: {
            include: {
              batches: { include: { batch: { select: { name: true } } } },
            },
          },
        },
        orderBy: [{ roleType: 'asc' }, { fullName: 'asc' }],
      });
      const staffPdf = await buildStaffReportPdfBuffer({
        staff,
        settings,
        branch: activeBranch,
      });
      const filename = buildReportPdfFilename('staff');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(staffPdf);
      return;
    }

    const { payments, assignments, batches } = await queryReportData({
      user: req.user!,
      branchId,
      academicYearId,
      classId,
      batchId,
      studentType,
      paymentMethod,
      month,
      fromDate,
      toDate,
    });

    const selectedBatch =
      batchId && batchId !== 'ALL' ? batches.find((b) => b.id === batchId) : undefined;

    const pdfBuffer = await buildFinancialAndModuleReportPdf({
      reportType,
      settings,
      branch: activeBranch,
      batchLabel: selectedBatch ? `${selectedBatch.name} (${selectedBatch.code})` : undefined,
      studentType,
      paymentMethod,
      fromDate: fromDate || (month ? `${month} (Full Month)` : undefined),
      toDate,
      payments,
      assignments,
      batches,
    });

    const filename = buildReportPdfFilename(reportType);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(pdfBuffer);
  }
);

export default router;
