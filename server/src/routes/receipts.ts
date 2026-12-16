import { RoleType } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { canAccessStudent, resolveBranchFilter } from '../middleware/rbac.js';
import { hasEnrollmentModel } from '../services/archiveService.js';
import { getAcademySettingsOrDefault, resolveOfficialAcademyBranding } from '../services/pdfDesignSystem.js';
import { buildReceiptPdfBuffer } from '../services/receiptPdf.js';
import { createRouter } from '../utils/createRouter.js';
import { isOnlinePaymentMethod, normalizeStudentTypeFilter } from '../utils/feeClassification.js';
import { resolveReceiptStudentReference } from '../utils/studentReference.js';

const router = createRouter();

function canStaffAccessReceipts(reqUser: NonNullable<Express.Request['user']>): boolean {
  if (reqUser.roleType === RoleType.SUPER_ADMIN || reqUser.roleType === RoleType.BRANCH_ADMIN) return true;
  if (reqUser.roleType === RoleType.STAFF || reqUser.roleType === RoleType.TEACHER) {
    return reqUser.permissions.canIssueReceipts || reqUser.permissions.canCollectFees;
  }
  return false;
}

router.get('/', authenticate, async (req, res) => {
  const {
    branchId,
    academicYearId,
    classId,
    batchId,
    enrollmentId,
    studentId,
    studentType,
    paymentMethod,
    status,
    search,
  } = req.query as Record<string, string | undefined>;
  const enrollmentAware = hasEnrollmentModel(prisma);
  const where: Record<string, unknown> = {};
  const andClauses: Record<string, unknown>[] = [];

  if (req.user!.roleType === RoleType.STUDENT) {
    where.studentId = req.user!.studentId;
  } else if (req.user!.roleType === RoleType.PARENT) {
    where.studentId =
      studentId && req.user!.linkedStudentIds.includes(studentId)
        ? studentId
        : { in: req.user!.linkedStudentIds };
  } else if (!canStaffAccessReceipts(req.user!)) {
    res.status(403).json({ error: 'You do not have access to fee receipts' });
    return;
  } else {
    const scopedBranchId = resolveBranchFilter(req.user!, branchId);
    if (scopedBranchId) where.branchId = scopedBranchId;
    if (studentId && studentId !== 'ALL') where.studentId = studentId;
  }

  if (enrollmentId && enrollmentId !== 'ALL') where.enrollmentId = enrollmentId;

  const normalizedMode = paymentMethod?.trim().toUpperCase();
  if (normalizedMode && normalizedMode !== 'ALL') {
    if (normalizedMode === 'CASH') {
      where.paymentMethod = 'CASH';
    } else if (isOnlinePaymentMethod(normalizedMode)) {
      where.paymentMethod = { in: ['ONLINE_GATEWAY', 'ONLINE', 'UPI', 'BANK_TRANSFER', 'CHEQUE'] };
    } else {
      where.paymentMethod = normalizedMode;
    }
  }

  const parsedStudentType = normalizeStudentTypeFilter(studentType);
  if (parsedStudentType !== undefined) {
    where.student = { studentType: parsedStudentType };
  }

  if (enrollmentAware) {
    if (academicYearId && academicYearId !== 'ALL') {
      andClauses.push({
        OR: [
          { enrollment: { academicYearId } },
          { enrollmentId: null, student: { academicYearId } },
        ],
      });
    }
    if (classId && classId !== 'ALL') {
      andClauses.push({
        OR: [
          { enrollment: { classId } },
          { enrollmentId: null, student: { classId } },
        ],
      });
    }
    if (batchId && batchId !== 'ALL') {
      andClauses.push({
        OR: [
          { enrollment: { batchId } },
          { enrollmentId: null, student: { batchId } },
        ],
      });
    }
  } else {
    const studentFilter: Record<string, unknown> = {};
    if (academicYearId && academicYearId !== 'ALL') studentFilter.academicYearId = academicYearId;
    if (classId && classId !== 'ALL') studentFilter.classId = classId;
    if (batchId && batchId !== 'ALL') studentFilter.batchId = batchId;
    if (parsedStudentType !== undefined) studentFilter.studentType = parsedStudentType;
    if (Object.keys(studentFilter).length > 0) where.student = studentFilter;
  }

  if (status && status !== 'ALL') {
    where.feePayment = {
      is: {
        feeAssignment: { status },
      },
    };
  }

  if (search) {
    andClauses.push({
      OR: [
        { receiptNumber: { contains: search, mode: 'insensitive' } },
        { studentName: { contains: search, mode: 'insensitive' } },
        { studentCode: { contains: search, mode: 'insensitive' } },
        ...(enrollmentAware
          ? [
              { studentReferenceSnapshot: { contains: search, mode: 'insensitive' } },
              { rollNumberSnapshot: { contains: search, mode: 'insensitive' } },
              { enrollment: { rollNumber: { contains: search, mode: 'insensitive' } } },
            ]
          : []),
        { student: { rollNumber: { contains: search, mode: 'insensitive' } } },
        { transactionRef: { contains: search, mode: 'insensitive' } },
        { batchName: { contains: search, mode: 'insensitive' } },
      ],
    });
  }

  if (andClauses.length > 0) {
    where.AND = andClauses;
  }

  const receipts = await prisma.receipt.findMany({
    where,
    include: {
      branch: true,
      enrollment: {
        select: {
          id: true,
          batchId: true,
          branchId: true,
          rollNumber: true,
          studentReferenceSnapshot: true,
          branch: { select: { id: true, name: true } },
          batch: { select: { id: true, code: true, name: true } },
        },
      },
      student: {
        select: {
          id: true,
          studentCode: true,
          rollNumber: true,
          studentType: true,
          academicYearId: true,
          classId: true,
          batchId: true,
          branch: { select: { id: true, name: true } },
          batch: { select: { id: true, code: true, name: true } },
          academicClass: { select: { id: true, name: true } },
        },
      },
      feePayment: {
        select: {
          status: true,
          feeAssignment: { select: { id: true, status: true, remainingAmount: true } },
        },
      },
    },
    orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
  });

  res.json(
    receipts.map((r) => ({
      ...r,
      studentReference: resolveReceiptStudentReference(r),
    }))
  );
});

function receiptDetailInclude() {
  return {
    branch: true,
    enrollment: {
      select: {
        id: true,
        batchId: true,
        branchId: true,
        rollNumber: true,
        studentReferenceSnapshot: true,
        branch: { select: { id: true, name: true } },
        batch: { select: { id: true, code: true, name: true } },
        academicYear: { select: { name: true } },
      },
    },
    feePayment: {
      select: {
        feeAssignmentId: true,
        status: true,
        isRefund: true,
        feeAssignment: {
          select: {
            id: true,
            remainingAmount: true,
            discountAmount: true,
            scholarshipAmount: true,
            academicYear: { select: { name: true } },
          },
        },
      },
    },
    student: {
      select: {
        studentCode: true,
        rollNumber: true,
        mobile: true,
        fatherName: true,
        studentType: true,
        branch: { select: { name: true } },
        batch: { select: { code: true, name: true } },
        academicYear: { select: { name: true } },
        parents: {
          take: 1,
          orderBy: { isPrimary: 'desc' as const },
          include: { parent: { select: { fullName: true, mobile: true } } },
        },
      },
    },
  };
}

router.get('/:id', authenticate, async (req, res) => {
  const id = String(req.params.id);
  const receipt = await prisma.receipt.findUnique({
    where: { id },
    include: receiptDetailInclude(),
  });

  if (!receipt) {
    res.status(404).json({ error: 'Receipt not found' });
    return;
  }

  const allowed = await canAccessStudent(req.user!, receipt.studentId);
  if (
    !allowed ||
    ((req.user!.roleType === RoleType.TEACHER || req.user!.roleType === RoleType.STAFF) &&
      !canStaffAccessReceipts(req.user!))
  ) {
    res.status(403).json({ error: 'Access denied to this receipt' });
    return;
  }

  const settings = await getAcademySettingsOrDefault();
  const branding = resolveOfficialAcademyBranding(settings, receipt.branch);
  const studentReference = resolveReceiptStudentReference(receipt);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    receipt: {
      ...receipt,
      studentReference,
    },
    settings,
    branding,
  });
});

router.get('/:id/pdf', authenticate, async (req, res) => {
  const id = String(req.params.id);
  const receipt = await prisma.receipt.findUnique({
    where: { id },
    include: receiptDetailInclude(),
  });

  if (!receipt) {
    res.status(404).json({ error: 'Receipt not found' });
    return;
  }

  const allowed = await canAccessStudent(req.user!, receipt.studentId);
  if (
    !allowed ||
    ((req.user!.roleType === RoleType.TEACHER || req.user!.roleType === RoleType.STAFF) &&
      !canStaffAccessReceipts(req.user!))
  ) {
    res.status(403).json({ error: 'Access denied to this receipt' });
    return;
  }

  const settings = await getAcademySettingsOrDefault();

  const pdfBuffer = await buildReceiptPdfBuffer({
    receipt,
    branch: receipt.branch,
    settings,
    enrichment: {
      feePayment: receipt.feePayment,
      student: receipt.student,
      enrollment: receipt.enrollment,
    },
  });

  const safeFilename = receipt.receiptNumber.replace(/[/\\]/g, '-');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Lakshya_Academy_Receipt_${safeFilename}.pdf"`);
  res.send(pdfBuffer);
});

export default router;
