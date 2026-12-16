import { FeeStatus, PaymentRecordStatus, RoleType, StudentStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requireRoles, resolveBranchFilter } from '../middleware/rbac.js';
import {
  buildActiveBatchWhere,
  buildActiveBranchWhere,
  buildActiveStudentWhere,
  classifyFeeAssignmentForActiveMetrics,
  hasEnrollmentModel,
  isBatchOperational,
  isBranchOperational,
  isEnrollmentOperational,
  isStudentInArchivedScope,
} from '../services/archiveService.js';
import { createRouter } from '../utils/createRouter.js';
import {
  buildStudentReferenceFromRelations,
  resolveReceiptStudentReference as resolveDashboardReceiptRef,
} from '../utils/studentReference.js';

const router = createRouter();

router.get(
  '/admin',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN, RoleType.STAFF),
  async (req, res) => {
    const branchId = resolveBranchFilter(req.user!, req.query.branchId as string | undefined);
    const branchWhere = branchId ? { branchId } : {};
    const enrollmentAware = hasEnrollmentModel(prisma);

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
        where: enrollmentAware
          ? {
              isArchived: false,
              isActive: true,
              status: { not: StudentStatus.LEFT },
              enrollments: {
                some: {
                  isArchived: false,
                  isActive: true,
                  status: { not: StudentStatus.LEFT },
                  ...(branchId ? { branchId } : {}),
                  branch: { isActive: true, isArchived: false },
                  batch: { isArchived: false, deletedAt: null },
                },
              },
            }
          : buildActiveStudentWhere(branchId),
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
          enrollment: { select: { batchId: true, branchId: true } },
          student: { select: { batchId: true } },
        },
      }),
      prisma.studentFeeAssignment.findMany({
        where: branchId
          ? enrollmentAware
            ? {
                OR: [
                  { enrollment: { branchId } },
                  { enrollmentId: null, student: { branchId } },
                ],
              }
            : { student: { branchId } }
          : {},
        select: {
          id: true,
          title: true,
          remainingAmount: true,
          paidAmount: true,
          totalPayable: true,
          status: true,
          dueDate: true,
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
              branch: { select: { name: true, isActive: true, isArchived: true } },
              batch: { select: { code: true, name: true, isActive: true, isArchived: true, deletedAt: true } },
            },
          },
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
          enrollment: {
            select: {
              rollNumber: true,
              studentReferenceSnapshot: true,
              branch: { select: { name: true } },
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
          enrollment: {
            select: {
              rollNumber: true,
              studentReferenceSnapshot: true,
              branch: { select: { name: true } },
              batch: { select: { code: true, name: true } },
            },
          },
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

    const assignmentBranchId = (a: (typeof feeAssignments)[number]) =>
      (a as { enrollment?: { branchId: string } | null }).enrollment?.branchId ?? a.student.branchId;
    const assignmentBatchId = (a: (typeof feeAssignments)[number]) =>
      (a as { enrollment?: { batchId: string } | null }).enrollment?.batchId ?? a.student.batchId;
    const paymentBatchId = (p: (typeof verifiedPayments)[number]) =>
      (p as { enrollment?: { batchId: string } | null }).enrollment?.batchId ?? p.student.batchId;

    const branchCollection = activeBranchesList.map((b) => ({
      branchId: b.id,
      branchName: b.name,
      code: b.code,
      collected: verifiedPayments
        .filter((p) => ((p as { enrollment?: { branchId: string } | null }).enrollment?.branchId ?? p.branchId) === b.id)
        .reduce((s, p) => s + Number(p.amount), 0),
      pending: activeFeeAssignments
        .filter((a) => assignmentBranchId(a) === b.id)
        .reduce((s, a) => s + Number(a.remainingAmount), 0),
    }));

    const batchCollection = activeBatchesList
      .map((batch) => {
        const collected = verifiedPayments
          .filter((p) => paymentBatchId(p) === batch.id)
          .reduce((s, p) => s + Number(p.amount), 0);
        const pending = activeFeeAssignments
          .filter((a) => assignmentBatchId(a) === batch.id)
          .reduce((s, a) => s + Number(a.remainingAmount), 0);
        const expected =
          activeFeeAssignments
            .filter((a) => assignmentBatchId(a) === batch.id)
            .reduce((s, a) => s + Number(a.totalPayable), 0) +
          withdrawnSettledAssignments
            .filter((a) => assignmentBatchId(a) === batch.id)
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

    const resolveAssignmentStudentView = (a: (typeof activeFeeAssignments)[number]) => {
      const enr = (
        a as {
          enrollment?: {
            rollNumber: string | null;
            studentReferenceSnapshot: string | null;
            branch?: { name: string } | null;
            batch?: { code: string; name: string } | null;
          } | null;
        }
      ).enrollment;
      const effectiveBatch = enr?.batch ?? a.student.batch;
      const effectiveBranch = enr?.branch ?? a.student.branch;
      const effectiveRoll = enr?.rollNumber ?? a.student.rollNumber;
      return {
        ...a.student,
        rollNumber: effectiveRoll,
        branch: effectiveBranch,
        batch: effectiveBatch,
        studentReference:
          enr?.studentReferenceSnapshot ||
          buildStudentReferenceFromRelations({
            studentCode: a.student.studentCode,
            rollNumber: effectiveRoll,
            branch: effectiveBranch,
            batch: effectiveBatch,
          }),
      };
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
        student: resolveAssignmentStudentView(a),
      }));

    const overdueStudents = overdueAssignments.slice(0, 8).map((a) => ({
      assignmentId: a.id,
      title: a.title,
      dueDate: a.dueDate,
      remainingAmount: Number(a.remainingAmount),
      status: FeeStatus.OVERDUE,
      student: resolveAssignmentStudentView(a),
    }));

    const mappedRecentAdmissions = operationalAdmissions.map((s) => ({
      ...s,
      studentReference: buildStudentReferenceFromRelations(s),
    }));
    const mappedRecentPayments = recentPayments.map((p) => {
      const enr = (
        p as {
          enrollment?: {
            rollNumber: string | null;
            studentReferenceSnapshot: string | null;
            branch?: { name: string } | null;
            batch?: { code: string; name: string } | null;
          } | null;
        }
      ).enrollment;
      const effectiveBatch = enr?.batch ?? p.student.batch;
      const effectiveBranch = enr?.branch ?? p.branch;
      const effectiveRoll = enr?.rollNumber ?? p.student.rollNumber;
      return {
        ...p,
        student: {
          ...p.student,
          rollNumber: effectiveRoll,
          batch: effectiveBatch,
          studentReference:
            enr?.studentReferenceSnapshot ||
            buildStudentReferenceFromRelations({
              studentCode: p.student.studentCode,
              rollNumber: effectiveRoll,
              branch: effectiveBranch,
              batch: effectiveBatch,
            }),
        },
      };
    });
    const mappedRecentReceipts = recentReceipts.map((r) => ({
      ...r,
      studentReference: resolveDashboardReceiptRef(r),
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
  const enrollmentAware = hasEnrollmentModel(prisma);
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
                  enrollments: { where: { isArchived: false, isActive: true, status: { not: StudentStatus.LEFT } } },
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
    where: enrollmentAware
      ? {
          isArchived: false,
          isActive: true,
          status: { not: StudentStatus.LEFT },
          enrollments: {
            some: {
              batchId: { in: batchIds },
              isArchived: false,
              isActive: true,
              status: { not: StudentStatus.LEFT },
              branch: { isActive: true, isArchived: false },
              batch: { isArchived: false, deletedAt: null },
            },
          },
        }
      : {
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
      enrollments: {
        where: { batchId: { in: batchIds }, isArchived: false, isActive: true, status: { not: StudentStatus.LEFT } },
        include: { batch: { select: { id: true, code: true, name: true, timing: true } }, branch: { select: { name: true } } },
      },
    },
    orderBy: { fullName: 'asc' },
  });

  res.json({
    teacher,
    batches: teacher.batches.map((tb) => {
      const cnt = tb.batch._count;
      return {
        ...tb.batch,
        _count: { students: enrollmentAware ? cnt.enrollments : cnt.students },
        assignedSubject: tb.subject,
      };
    }),
    students: students.map((s) => {
      const matchedEnr = enrollmentAware ? s.enrollments[0] : undefined;
      return {
        ...s,
        rollNumber: matchedEnr?.rollNumber ?? s.rollNumber,
        batch: matchedEnr?.batch ?? s.batch,
        studentReference:
          matchedEnr?.studentReferenceSnapshot ||
          buildStudentReferenceFromRelations({
            ...s,
            rollNumber: matchedEnr?.rollNumber ?? s.rollNumber,
            batch: matchedEnr?.batch ?? s.batch,
          }),
      };
    }),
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
      enrollments: {
        orderBy: [{ admissionDate: 'desc' }, { createdAt: 'desc' }],
        include: {
          branch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true } },
          batch: { select: { id: true, code: true, name: true, timing: true, isActive: true, isArchived: true, deletedAt: true } },
          academicYear: { select: { id: true, name: true } },
        },
      },
      feeAssignments: {
        orderBy: { dueDate: 'asc' },
        include: {
          enrollment: {
            select: {
              id: true,
              batchId: true,
              status: true,
              isActive: true,
              isArchived: true,
              branch: { select: { isActive: true, isArchived: true } },
              batch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true, deletedAt: true } },
            },
          },
        },
      },
      payments: {
        where: { status: PaymentRecordStatus.VERIFIED },
        orderBy: { paymentDate: 'desc' },
        include: {
          receipt: true,
          enrollment: {
            select: {
              id: true,
              rollNumber: true,
              studentReferenceSnapshot: true,
              batch: { select: { id: true, code: true, name: true } },
            },
          },
        },
      },
      receipts: {
        orderBy: { paymentDate: 'desc' },
        include: {
          enrollment: {
            select: {
              rollNumber: true,
              studentReferenceSnapshot: true,
              branch: { select: { name: true } },
              batch: { select: { code: true, name: true } },
            },
          },
        },
      },
    },
  });

  if (!student) {
    res.status(404).json({ error: 'Student record missing' });
    return;
  }

  const activeAssignments = student.feeAssignments.filter(
    (a) => classifyFeeAssignmentForActiveMetrics({ ...a, student }) === 'ACTIVE'
  );
  const feePool = activeAssignments.length > 0 || student.feeAssignments.some((a) => !a.enrollment)
    ? activeAssignments
    : student.feeAssignments;
  const totalFees = feePool.reduce((s, a) => s + Number(a.totalPayable), 0);
  const paidFees = feePool.reduce((s, a) => s + Number(a.paidAmount), 0);
  const pendingFees = feePool.reduce((s, a) => s + Number(a.remainingAmount), 0);
  const nextPending = feePool.find((a) => Number(a.remainingAmount) > 0);

  const studentReference = buildStudentReferenceFromRelations(student);

  res.json({
    student: {
      ...student,
      studentReference,
      receipts: student.receipts.map((r) => ({ ...r, studentReference: resolveDashboardReceiptRef(r) })),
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
      enrollments: {
        orderBy: [{ admissionDate: 'desc' }, { createdAt: 'desc' }],
        include: {
          branch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true } },
          batch: { select: { id: true, code: true, name: true, timing: true, isActive: true, isArchived: true, deletedAt: true } },
          academicYear: { select: { id: true, name: true } },
        },
      },
      feeAssignments: {
        orderBy: { dueDate: 'asc' },
        include: {
          enrollment: {
            select: {
              id: true,
              status: true,
              isActive: true,
              isArchived: true,
              branch: { select: { isActive: true, isArchived: true } },
              batch: { select: { isActive: true, isArchived: true, deletedAt: true } },
            },
          },
        },
      },
      payments: {
        where: { status: PaymentRecordStatus.VERIFIED },
        orderBy: { paymentDate: 'desc' },
        include: { receipt: true },
      },
      receipts: {
        orderBy: { paymentDate: 'desc' },
        include: {
          enrollment: {
            select: {
              rollNumber: true,
              studentReferenceSnapshot: true,
              branch: { select: { name: true } },
              batch: { select: { code: true, name: true } },
            },
          },
        },
      },
    },
  });

  const activeChild =
    (requestedChildId ? children.find((c) => c.id === requestedChildId) : undefined) ?? children[0] ?? null;

  const activeChildRef = activeChild ? buildStudentReferenceFromRelations(activeChild) : undefined;

  res.json({
    children: children.map((c) => {
      const childActive = c.feeAssignments.filter(
        (a) => classifyFeeAssignmentForActiveMetrics({ ...a, student: c }) === 'ACTIVE'
      );
      return {
        id: c.id,
        studentCode: c.studentCode,
        studentReference: buildStudentReferenceFromRelations(c),
        rollNumber: c.rollNumber,
        fullName: c.fullName,
        branchName: c.branch.name,
        courseName: c.course?.name ?? '',
        className: c.academicClass?.name ?? '',
        batchName: c.batch.name,
        totalFees: childActive.reduce((s, a) => s + Number(a.totalPayable), 0),
        paidFees: childActive.reduce((s, a) => s + Number(a.paidAmount), 0),
        pendingFees: childActive.reduce((s, a) => s + Number(a.remainingAmount), 0),
      };
    }),
    activeChild: activeChild
      ? {
          ...activeChild,
          studentReference: activeChildRef,
          receipts: activeChild.receipts.map((r) => ({ ...r, studentReference: resolveDashboardReceiptRef(r) })),
        }
      : null,
  });
});

export default router;
