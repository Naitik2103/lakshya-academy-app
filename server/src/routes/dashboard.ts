import { FeeStatus, PaymentRecordStatus, RoleType, StudentStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requireRoles, resolveBranchFilter } from '../middleware/rbac.js';
import {
  buildActiveBatchWhere,
  buildActiveBranchWhere,
  buildActiveStudentWhere,
  classifyFeeAssignmentForActiveMetrics,
  isBatchOperational,
  isBranchOperational,
  isStudentInArchivedScope,
} from '../services/archiveService.js';
import { createRouter } from '../utils/createRouter.js';
import { buildStudentReferenceFromRelations } from '../utils/studentReference.js';

const router = createRouter();

router.get(
  '/admin',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN, RoleType.STAFF),
  async (req, res) => {
    const branchId = resolveBranchFilter(req.user!, req.query.branchId as string | undefined);
    const branchWhere = branchId ? { branchId } : {};

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfYear = new Date(now.getFullYear(), 0, 1);
    const upcomingWindowEnd = new Date(startOfToday.getTime() + 15 * 24 * 60 * 60 * 1000);

    const [
      totalStudents,
      totalTeachers,
      totalBranches,
      verifiedPayments,
      feeAssignments,
      recentAdmissions,
      recentPayments,
      recentReceipts,
      recentLogs,
      branches,
      batches,
      allStudentsForEnrollment,
    ] = await Promise.all([
      prisma.student.count({
        where: buildActiveStudentWhere(branchId),
      }),
      prisma.teacher.count({
        where: { ...branchWhere, isActive: true, branch: { isActive: true, isArchived: false } },
      }),
      prisma.branch.count({ where: buildActiveBranchWhere(branchId) }),
      prisma.feePayment.findMany({
        where: { ...branchWhere, status: PaymentRecordStatus.VERIFIED },
        select: {
          amount: true,
          paymentDate: true,
          branchId: true,
          paymentMethod: true,
          student: { select: { batchId: true } },
        },
      }),
      prisma.studentFeeAssignment.findMany({
        where: branchId ? { student: { branchId } } : {},
        select: {
          id: true,
          title: true,
          remainingAmount: true,
          paidAmount: true,
          totalPayable: true,
          status: true,
          dueDate: true,
          student: {
            select: {
              id: true,
              studentCode: true,
              rollNumber: true,
              fullName: true,
              mobile: true,
              status: true,
              isActive: true,
              isArchived: true,
              branchId: true,
              batchId: true,
              branch: { select: { name: true, isActive: true, isArchived: true } },
              batch: { select: { code: true, name: true, isActive: true, isArchived: true, deletedAt: true } },
              course: { select: { name: true } },
            },
          },
        },
        orderBy: { dueDate: 'asc' },
      }),
      prisma.student.findMany({
        where: buildActiveStudentWhere(branchId),
        orderBy: { admissionDate: 'desc' },
        take: 10,
        include: {
          branch: { select: { name: true, isActive: true, isArchived: true } },
          course: { select: { name: true } },
          batch: { select: { code: true, name: true, isActive: true, isArchived: true, deletedAt: true } },
        },
      }),
      prisma.feePayment.findMany({
        where: { ...branchWhere, status: PaymentRecordStatus.VERIFIED, isRefund: false },
        orderBy: { paymentDate: 'desc' },
        take: 6,
        include: {
          student: {
            select: {
              id: true,
              fullName: true,
              studentCode: true,
              rollNumber: true,
              batch: { select: { code: true, name: true } },
            },
          },
          branch: { select: { name: true } },
          receipt: { select: { id: true, receiptNumber: true } },
        },
      }),
      prisma.receipt.findMany({
        where: branchWhere,
        orderBy: { createdAt: 'desc' },
        take: 5,
        include: {
          branch: { select: { name: true } },
          student: {
            select: {
              rollNumber: true,
              studentCode: true,
              branch: { select: { name: true } },
              batch: { select: { code: true, name: true } },
            },
          },
        },
      }),
      prisma.activityLog.findMany({
        where: branchWhere,
        orderBy: { createdAt: 'desc' },
        take: 6,
      }),
      prisma.branch.findMany({
        where: buildActiveBranchWhere(branchId),
        select: { id: true, name: true, code: true, isActive: true, isArchived: true },
      }),
      prisma.batch.findMany({
        where: buildActiveBatchWhere(branchId),
        select: {
          id: true,
          name: true,
          code: true,
          isActive: true,
          isArchived: true,
          deletedAt: true,
          branch: { select: { isActive: true, isArchived: true } },
          course: { select: { name: true } },
        },
      }),
      prisma.student.findMany({
        where: buildActiveStudentWhere(branchId),
        select: {
          admissionDate: true,
          isArchived: true,
          isActive: true,
          status: true,
          branch: { select: { isActive: true, isArchived: true } },
          batch: { select: { isArchived: true, deletedAt: true } },
        },
      }),
    ]);

    const activeBranchesList = branches.filter((b) => isBranchOperational(b));
    const activeBatchesList = batches.filter((b) => isBatchOperational(b));
    const operationalAdmissions = recentAdmissions
      .filter((s) => !isStudentInArchivedScope(s))
      .slice(0, 5);
    const activeEnrollmentStudents = allStudentsForEnrollment.filter(
      (s) => !isStudentInArchivedScope(s)
    );

    const activeFeeAssignments = feeAssignments.filter(
      (a) => classifyFeeAssignmentForActiveMetrics(a) === 'ACTIVE'
    );
    const withdrawnSettledAssignments = feeAssignments.filter(
      (a) => classifyFeeAssignmentForActiveMetrics(a) === 'WITHDRAWN_SETTLED'
    );

    const totalFeesExpected =
      activeFeeAssignments.reduce((s, a) => s + Number(a.totalPayable), 0) +
      withdrawnSettledAssignments.reduce((s, a) => s + Number(a.paidAmount), 0);
    const totalFeeCollection = verifiedPayments.reduce((s, p) => s + Number(p.amount), 0);
    const monthlyCollection = verifiedPayments
      .filter((p) => p.paymentDate >= startOfMonth)
      .reduce((s, p) => s + Number(p.amount), 0);
    const collectionToday = verifiedPayments
      .filter((p) => p.paymentDate >= startOfToday)
      .reduce((s, p) => s + Number(p.amount), 0);
    const totalPendingFees = activeFeeAssignments.reduce((s, a) => s + Number(a.remainingAmount), 0);
    const overdueAssignments = activeFeeAssignments.filter(
      (a) =>
        Number(a.remainingAmount) > 0 &&
        (a.status === FeeStatus.OVERDUE || new Date(a.dueDate) < startOfToday)
    );
    const overdueFees = overdueAssignments.reduce((s, a) => s + Number(a.remainingAmount), 0);
    const totalTransactions = verifiedPayments.length;

    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthlyRevenueMap = new Map<string, number>();
    monthNames.forEach((m) => monthlyRevenueMap.set(m, 0));

    const yearlyRevenueMap = new Map<string, number>();
    const enrollmentMap = new Map<string, number>();
    monthNames.forEach((m) => enrollmentMap.set(m, 0));

    for (const p of verifiedPayments) {
      const d = new Date(p.paymentDate);
      const yr = String(d.getFullYear());
      yearlyRevenueMap.set(yr, (yearlyRevenueMap.get(yr) ?? 0) + Number(p.amount));
      if (d >= startOfYear) {
        const mLabel = monthNames[d.getMonth()];
        monthlyRevenueMap.set(mLabel, (monthlyRevenueMap.get(mLabel) ?? 0) + Number(p.amount));
      }
    }

    for (const st of activeEnrollmentStudents) {
      const d = new Date(st.admissionDate);
      if (d.getFullYear() === now.getFullYear()) {
        const mLabel = monthNames[d.getMonth()];
        enrollmentMap.set(mLabel, (enrollmentMap.get(mLabel) ?? 0) + 1);
      }
    }

    const monthlyRevenue = monthNames
      .slice(Math.max(0, now.getMonth() - 5), now.getMonth() + 1)
      .map((month) => ({
        month,
        collected: monthlyRevenueMap.get(month) ?? 0,
        admissions: enrollmentMap.get(month) ?? 0,
      }));

    const yearlyRevenue = Array.from(yearlyRevenueMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([year, revenue]) => ({ year, revenue }));

    const paidVsPending = [
      { name: 'Collected', value: totalFeeCollection },
      { name: 'Pending', value: totalPendingFees },
    ];

    const branchCollection = activeBranchesList.map((b) => ({
      branchId: b.id,
      branchName: b.name,
      code: b.code,
      collected: verifiedPayments
        .filter((p) => p.branchId === b.id)
        .reduce((s, p) => s + Number(p.amount), 0),
      pending: activeFeeAssignments
        .filter((a) => a.student.branchId === b.id)
        .reduce((s, a) => s + Number(a.remainingAmount), 0),
    }));

    const batchCollection = activeBatchesList
      .map((batch) => {
        const collected = verifiedPayments
          .filter((p) => p.student.batchId === batch.id)
          .reduce((s, p) => s + Number(p.amount), 0);
        const pending = activeFeeAssignments
          .filter((a) => a.student.batchId === batch.id)
          .reduce((s, a) => s + Number(a.remainingAmount), 0);
        const expected =
          activeFeeAssignments
            .filter((a) => a.student.batchId === batch.id)
            .reduce((s, a) => s + Number(a.totalPayable), 0) +
          withdrawnSettledAssignments
            .filter((a) => a.student.batchId === batch.id)
            .reduce((s, a) => s + Number(a.paidAmount), 0);
        return {
          batchId: batch.id,
          batchName: batch.name,
          code: batch.code,
          courseName: batch.course?.name ?? '',
          expected,
          collected,
          pending,
        };
      })
      .sort((a, b) => b.collected + b.pending - (a.collected + a.pending))
      .slice(0, 8);

    const feeStatusBreakdown = {
      paid: activeFeeAssignments.filter((a) => a.status === FeeStatus.PAID).length,
      partial: activeFeeAssignments.filter((a) => a.status === FeeStatus.PARTIAL).length,
      pending: activeFeeAssignments.filter((a) => a.status === FeeStatus.PENDING).length,
      overdue: overdueAssignments.length,
    };

    const upcomingInstallments = activeFeeAssignments
      .filter((a) => {
        const due = new Date(a.dueDate);
        return Number(a.remainingAmount) > 0 && due >= startOfToday && due <= upcomingWindowEnd;
      })
      .slice(0, 8)
      .map((a) => ({
        assignmentId: a.id,
        title: a.title,
        dueDate: a.dueDate,
        remainingAmount: Number(a.remainingAmount),
        status: a.status,
        student: {
          ...a.student,
          studentReference: buildStudentReferenceFromRelations(a.student),
        },
      }));

    const overdueStudents = overdueAssignments.slice(0, 8).map((a) => ({
      assignmentId: a.id,
      title: a.title,
      dueDate: a.dueDate,
      remainingAmount: Number(a.remainingAmount),
      status: FeeStatus.OVERDUE,
      student: {
        ...a.student,
        studentReference: buildStudentReferenceFromRelations(a.student),
      },
    }));

    const mappedRecentAdmissions = operationalAdmissions.map((s) => ({
      ...s,
      studentReference: buildStudentReferenceFromRelations(s),
    }));
    const mappedRecentPayments = recentPayments.map((p) => ({
      ...p,
      student: {
        ...p.student,
        studentReference: buildStudentReferenceFromRelations({ ...p.student, branch: p.branch }),
      },
    }));
    const mappedRecentReceipts = recentReceipts.map((r) => ({
      ...r,
      studentReference: buildStudentReferenceFromRelations(
        r.student ?? { studentCode: r.studentCode, branch: r.branch }
      ),
    }));

    res.json({
      dateRange: {
        todayStart: startOfToday.toISOString(),
        monthStart: startOfMonth.toISOString(),
        yearStart: startOfYear.toISOString(),
        upcomingWindowEnd: upcomingWindowEnd.toISOString(),
      },
      metricDefinitions: {
        totalFeesExpected: 'Sum of net payable course/installment fees across all active fee ledgers (after discounts & charges).',
        totalFeeCollection: 'Actual verified fee payments received (net of refunds & reversals).',
        totalPendingFees: 'Total outstanding dues remaining across all fee assignments.',
        monthlyCollection: `Actual verified payments received since ${startOfMonth.toISOString().slice(0, 10)}.`,
        collectionToday: `Actual verified payments received since ${startOfToday.toISOString().slice(0, 10)}.`,
        overdueFees: 'Outstanding dues whose installment due date has passed.',
      },
      kpis: {
        totalStudents,
        totalTeachers,
        totalBranches,
        totalFeesExpected,
        totalFeeCollection,
        totalPendingFees,
        monthlyCollection,
        collectionToday,
        overdueFees,
        totalTransactions,
      },
      charts: {
        monthlyRevenue,
        yearlyRevenue,
        paidVsPending,
        branchCollection,
        batchCollection,
        feeStatusBreakdown,
      },
      recent: {
        admissions: mappedRecentAdmissions,
        payments: mappedRecentPayments,
        receipts: mappedRecentReceipts,
        activities: recentLogs,
        upcomingInstallments,
        overdueStudents,
      },
    });
  }
);

router.get('/teacher', authenticate, requireRoles(RoleType.TEACHER), async (req, res) => {
  const teacher = await prisma.teacher.findUnique({
    where: { userId: req.user!.id },
    include: {
      branch: true,
      batches: {
        where: {
          batch: {
            deletedAt: null,
            isArchived: false,
            branch: { isActive: true, isArchived: false },
          },
        },
        include: {
          batch: {
            include: {
              course: true,
              academicClass: true,
              _count: {
                select: {
                  students: { where: { isArchived: false, isActive: true, status: { not: StudentStatus.LEFT } } },
                },
              },
            },
          },
        },
      },
    },
  });

  if (!teacher) {
    res.status(404).json({ error: 'Teacher profile not found' });
    return;
  }

  const batchIds = teacher.batches.map((tb) => tb.batchId);
  const students = await prisma.student.findMany({
    where: {
      batchId: { in: batchIds },
      isArchived: false,
      isActive: true,
      status: { not: StudentStatus.LEFT },
      branch: { isActive: true, isArchived: false },
      batch: { isArchived: false, deletedAt: null },
    },
    include: {
      branch: { select: { name: true } },
      course: { select: { name: true } },
      academicClass: { select: { name: true } },
      batch: { select: { code: true, name: true, timing: true } },
    },
    orderBy: { fullName: 'asc' },
  });

  res.json({
    teacher,
    batches: teacher.batches.map((tb) => ({
      ...tb.batch,
      assignedSubject: tb.subject,
    })),
    students: students.map((s) => ({
      ...s,
      studentReference: buildStudentReferenceFromRelations(s),
    })),
  });
});

router.get('/student', authenticate, requireRoles(RoleType.STUDENT), async (req, res) => {
  if (!req.user!.studentId) {
    res.status(404).json({ error: 'Student profile not found' });
    return;
  }

  const student = await prisma.student.findUnique({
    where: { id: req.user!.studentId },
    include: {
      branch: true,
      course: true,
      academicClass: true,
      batch: true,
      academicYear: true,
      feeAssignments: { orderBy: { dueDate: 'asc' } },
      payments: {
        where: { status: PaymentRecordStatus.VERIFIED },
        orderBy: { paymentDate: 'desc' },
        include: { receipt: true },
      },
      receipts: { orderBy: { paymentDate: 'desc' } },
    },
  });

  if (!student) {
    res.status(404).json({ error: 'Student record missing' });
    return;
  }

  const totalFees = student.feeAssignments.reduce((s, a) => s + Number(a.totalPayable), 0);
  const paidFees = student.feeAssignments.reduce((s, a) => s + Number(a.paidAmount), 0);
  const pendingFees = student.feeAssignments.reduce((s, a) => s + Number(a.remainingAmount), 0);
  const nextPending = student.feeAssignments.find((a) => Number(a.remainingAmount) > 0);

  const studentReference = buildStudentReferenceFromRelations(student);

  res.json({
    student: {
      ...student,
      studentReference,
      receipts: student.receipts.map((r) => ({ ...r, studentReference })),
    },
    feeOverview: {
      totalFees,
      paidFees,
      pendingFees,
      nextDueDate: nextPending?.dueDate ?? null,
      status: nextPending?.status ?? (totalFees > 0 ? FeeStatus.PAID : FeeStatus.PENDING),
    },
  });
});

router.get('/parent', authenticate, requireRoles(RoleType.PARENT), async (req, res) => {
  const childIds = req.user!.linkedStudentIds;
  const requestedChildId = req.query.studentId as string | undefined;

  const children = await prisma.student.findMany({
    where: { id: { in: childIds } },
    include: {
      branch: true,
      course: true,
      academicClass: true,
      batch: true,
      feeAssignments: { orderBy: { dueDate: 'asc' } },
      payments: {
        where: { status: PaymentRecordStatus.VERIFIED },
        orderBy: { paymentDate: 'desc' },
        include: { receipt: true },
      },
      receipts: { orderBy: { paymentDate: 'desc' } },
    },
  });

  const activeChild =
    (requestedChildId ? children.find((c) => c.id === requestedChildId) : undefined) ?? children[0] ?? null;

  const activeChildRef = activeChild ? buildStudentReferenceFromRelations(activeChild) : undefined;

  res.json({
    children: children.map((c) => ({
      id: c.id,
      studentCode: c.studentCode,
      studentReference: buildStudentReferenceFromRelations(c),
      rollNumber: c.rollNumber,
      fullName: c.fullName,
      branchName: c.branch.name,
      courseName: c.course?.name ?? '',
      className: c.academicClass?.name ?? '',
      batchName: c.batch.name,
      totalFees: c.feeAssignments.reduce((s, a) => s + Number(a.totalPayable), 0),
      paidFees: c.feeAssignments.reduce((s, a) => s + Number(a.paidAmount), 0),
      pendingFees: c.feeAssignments.reduce((s, a) => s + Number(a.remainingAmount), 0),
    })),
    activeChild: activeChild
      ? {
          ...activeChild,
          studentReference: activeChildRef,
          receipts: activeChild.receipts.map((r) => ({ ...r, studentReference: activeChildRef })),
        }
      : null,
  });
});

export default router;
