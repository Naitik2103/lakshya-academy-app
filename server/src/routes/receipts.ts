import { RoleType } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { canAccessStudent, resolveBranchFilter } from '../middleware/rbac.js';
import { getAcademySettingsOrDefault } from '../services/pdfDesignSystem.js';
import { buildReceiptPdfBuffer } from '../services/receiptPdf.js';
import { createRouter } from '../utils/createRouter.js';
import { generateQrDataUrl } from '../utils/qrCode.js';

const router = createRouter();

function canStaffAccessReceipts(reqUser: NonNullable<Express.Request['user']>): boolean {
  if (reqUser.roleType === RoleType.SUPER_ADMIN || reqUser.roleType === RoleType.BRANCH_ADMIN) return true;
  if (reqUser.roleType === RoleType.STAFF || reqUser.roleType === RoleType.TEACHER) {
    return reqUser.permissions.canIssueReceipts || reqUser.permissions.canCollectFees;
  }
  return false;
}

router.get('/', authenticate, async (req, res) => {
  const { branchId, studentId, search } = req.query as Record<string, string | undefined>;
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
    if (studentId) where.studentId = studentId;
  }

  if (search) {
    where.OR = [
      { receiptNumber: { contains: search, mode: 'insensitive' } },
      { studentName: { contains: search, mode: 'insensitive' } },
      { studentCode: { contains: search, mode: 'insensitive' } },
      { transactionRef: { contains: search, mode: 'insensitive' } },
    ];
  }

  const receipts = await prisma.receipt.findMany({
    where,
    include: {
      branch: true,
    },
    orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
  });

  res.json(receipts);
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
        mobile: true,
        fatherName: true,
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

async function buildReceiptVerificationQr(receipt: {
  receiptNumber: string;
  studentCode: string;
  paymentMethod: string;
  amountPaid: unknown;
  remainingBalance: unknown;
}) {
  return generateQrDataUrl(
    `LAKSHYA-RECEIPT|NO:${receipt.receiptNumber}|ID:${receipt.studentCode}|MODE:${receipt.paymentMethod}|PAID:${Number(receipt.amountPaid).toFixed(2)}|BAL:${Number(receipt.remainingBalance).toFixed(2)}`
  );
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

  const [settings, receiptQrDataUrl] = await Promise.all([
    getAcademySettingsOrDefault(),
    buildReceiptVerificationQr(receipt),
  ]);
  res.json({
    receipt,
    settings,
    receiptQrDataUrl,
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
