import { RoleType } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { canAccessStudent, resolveBranchFilter } from '../middleware/rbac.js';
import { getAcademySettingsOrDefault } from '../services/pdfDesignSystem.js';
import { buildReceiptPdfBuffer } from '../services/receiptPdf.js';
import { createRouter } from '../utils/createRouter.js';
import { isOnlinePaymentMethod, normalizeStudentTypeFilter } from '../utils/feeClassification.js';
import { buildStudentReferenceFromRelations } from '../utils/studentReference.js';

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
    studentId,
    studentType,
    paymentMethod,
    status,
    search,
  } = req.query as Record<string, string | undefined>;
  const where: Record<string, unknown> = {};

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

  const studentFilter: Record<string, unknown> = {};
  if (academicYearId && academicYearId !== 'ALL') studentFilter.academicYearId = academicYearId;
  if (classId && classId !== 'ALL') studentFilter.classId = classId;
  if (batchId && batchId !== 'ALL') studentFilter.batchId = batchId;
  const parsedStudentType = normalizeStudentTypeFilter(studentType);
  if (parsedStudentType !== undefined) studentFilter.studentType = parsedStudentType;
  if (Object.keys(studentFilter).length > 0) where.student = studentFilter;

  if (status && status !== 'ALL') {
    where.feePayment = {
      is: {
        feeAssignment: { status },
      },
    };
  }

  if (search) {
    where.OR = [
      { receiptNumber: { contains: search, mode: 'insensitive' } },
      { studentName: { contains: search, mode: 'insensitive' } },
      { studentCode: { contains: search, mode: 'insensitive' } },
      { student: { rollNumber: { contains: search, mode: 'insensitive' } } },
      { transactionRef: { contains: search, mode: 'insensitive' } },
      { batchName: { contains: search, mode: 'insensitive' } },
    ];
  }

  const receipts = await prisma.receipt.findMany({
    where,
    include: {
      branch: true,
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
      studentReference: buildStudentReferenceFromRelations(
        r.student ?? { studentCode: r.studentCode, branch: r.branch }
      ),
    }))
  );
});

function receiptDetailInclude() {
  return {
    branch: true,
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
  const studentReference = buildStudentReferenceFromRelations(
    receipt.student ?? { studentCode: receipt.studentCode, branch: receipt.branch }
  );
  res.json({
    receipt: {
      ...receipt,
      studentReference,
    },
    settings,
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
    },
  });

  const safeFilename = receipt.receiptNumber.replace(/[/\\]/g, '-');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Lakshya_Academy_Receipt_${safeFilename}.pdf"`);
  res.send(pdfBuffer);
});

export default router;
