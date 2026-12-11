import { NotificationType, PaymentMethod, PaymentRecordStatus, RoleType } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requirePermission, requireRoles, resolveBranchFilter } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditLog } from '../services/auditLog.js';
import { recalculateAssignmentTx, roundMoney } from '../services/feeCalculator.js';
import { notifyStudentAndParents } from '../services/notificationService.js';
import { nextReceiptNumber } from '../services/sequenceService.js';
import { createRouter } from '../utils/createRouter.js';
import { amountToIndianWords } from '../utils/numberToWords.js';

const router = createRouter();

const recordPaymentSchema = z.object({
  studentId: z.string().min(1),
  feeAssignmentId: z.string().min(1),
  amount: z.coerce.number().positive('Amount must be greater than zero'),
  paymentDate: z.string().optional(),
  paymentMethod: z
    .nativeEnum(PaymentMethod)
    .default(PaymentMethod.CASH)
    .refine((val) => val === PaymentMethod.CASH, {
      message: 'Only CASH fee payments are accepted.',
    }),
  referenceNumber: z.string().optional(),
  idempotencyKey: z.string().min(8).max(120).optional(),
  notes: z.string().optional(),
});

const correctionSchema = z.object({
  originalPaymentId: z.string().min(1),
  adjustmentAmount: z.coerce.number().refine((v) => v !== 0, 'Adjustment cannot be zero'),
  reason: z.string().min(5, 'Correction reason must be clearly documented'),
});

const refundSchema = z.object({
  originalPaymentId: z.string().min(1),
  refundAmount: z.coerce.number().positive('Refund amount must be greater than zero'),
  reason: z.string().min(5, 'Refund reason is required'),
  referenceNumber: z.string().optional(),
});

router.get('/', authenticate, async (req, res) => {
  const { branchId, method, status, search, studentId } = req.query as Record<string, string | undefined>;
  const where: Record<string, unknown> = {};

  if (req.user!.roleType === RoleType.STUDENT) {
    where.studentId = req.user!.studentId;
  } else if (req.user!.roleType === RoleType.PARENT) {
    where.studentId =
      studentId && req.user!.linkedStudentIds.includes(studentId)
        ? studentId
        : { in: req.user!.linkedStudentIds };
  } else if (
    req.user!.roleType === RoleType.TEACHER &&
    !req.user!.permissions.canCollectFees &&
    !req.user!.permissions.canViewReports
  ) {
    res.status(403).json({ error: 'Teachers do not have access to financial transaction ledgers' });
    return;
  } else if (
    req.user!.roleType === RoleType.STAFF &&
    !req.user!.permissions.canCollectFees &&
    !req.user!.permissions.canViewReports &&
    !req.user!.permissions.canIssueReceipts
  ) {
    res.status(403).json({ error: 'You do not have permission to view fee payments' });
    return;
  } else {
    const scopedBranchId = resolveBranchFilter(req.user!, branchId);
    if (scopedBranchId) where.branchId = scopedBranchId;
    if (studentId) where.studentId = studentId;
  }

  if (method && method !== 'ALL') where.paymentMethod = method;
  if (status && status !== 'ALL') where.status = status;
  if (search) {
    where.OR = [
      { referenceNumber: { contains: search, mode: 'insensitive' } },
      { student: { fullName: { contains: search, mode: 'insensitive' } } },
      { student: { studentCode: { contains: search, mode: 'insensitive' } } },
    ];
  }

  const payments = await prisma.feePayment.findMany({
    where,
    orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
    include: {
      student: {
        select: {
          id: true,
          studentCode: true,
          fullName: true,
          course: { select: { name: true } },
          academicClass: { select: { name: true } },
          batch: { select: { name: true } },
        },
      },
      branch: { select: { id: true, name: true, code: true } },
      feeAssignment: { select: { id: true, title: true, remainingAmount: true, totalPayable: true, status: true } },
      recordedBy: { select: { fullName: true } },
      receipt: true,
    },
  });

  res.json(payments);
});

router.post(
  '/record',
  authenticate,
  requirePermission('canCollectFees'),
  validateBody(recordPaymentSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof recordPaymentSchema>;

    if (body.idempotencyKey) {
      const existing = await prisma.feePayment.findUnique({
        where: { idempotencyKey: body.idempotencyKey },
        include: { receipt: true, feeAssignment: true },
      });
      if (existing) {
        res.status(200).json({
          idempotentReplay: true,
          payment: existing,
          receipt: existing.receipt,
          assignment: existing.feeAssignment,
        });
        return;
      }
    }

    const assignment = await prisma.studentFeeAssignment.findUnique({
      where: { id: body.feeAssignmentId },
      include: {
        student: {
          include: {
            course: true,
            academicClass: true,
            batch: true,
          },
        },
      },
    });

    if (!assignment || assignment.studentId !== body.studentId) {
      res.status(404).json({ error: 'Fee assignment not found for this student' });
      return;
    }

    if (
      req.user!.roleType !== RoleType.SUPER_ADMIN &&
      req.user!.branchId &&
      assignment.student.branchId !== req.user!.branchId
    ) {
      res.status(403).json({ error: 'Cannot record payment outside your branch' });
      return;
    }

    const previousBalance = Number(assignment.remainingAmount);
    const previouslyPaid = Number(assignment.paidAmount);
    if (previousBalance <= 0) {
      res.status(400).json({ error: 'This fee assignment is already paid in full' });
      return;
    }
    if (body.amount > previousBalance) {
      res.status(400).json({
        error: `Payment amount (INR ${body.amount}) exceeds remaining balance (INR ${previousBalance})`,
      });
      return;
    }

    const result = await prisma.$transaction(async (tx) => {
      const paymentDate = body.paymentDate ? new Date(body.paymentDate) : new Date();
      const payment = await tx.feePayment.create({
        data: {
          studentId: assignment.studentId,
          feeAssignmentId: assignment.id,
          branchId: assignment.student.branchId,
          amount: roundMoney(body.amount),
          paymentDate,
          paymentMethod: PaymentMethod.CASH,
          referenceNumber: body.referenceNumber?.trim() || `CASH-${Date.now()}`,
          idempotencyKey: body.idempotencyKey ?? null,
          status: PaymentRecordStatus.VERIFIED,
          notes: body.notes?.trim() || null,
          recordedByUserId: req.user!.id,
        },
      });

      const updatedAssignment = await recalculateAssignmentTx(tx, assignment.id);
      const receiptNumber = await nextReceiptNumber(tx, {
        branchId: assignment.student.branchId,
        academicYearId: assignment.academicYearId,
        paymentDate,
      });

      const receipt = await tx.receipt.create({
        data: {
          receiptNumber,
          feePaymentId: payment.id,
          studentId: assignment.studentId,
          branchId: assignment.student.branchId,
          studentName: assignment.student.fullName,
          studentCode: assignment.student.studentCode,
          className: assignment.student.academicClass.name,
          courseName: assignment.student.course.name,
          batchName: assignment.student.batch.name,
          totalCourseFees: Number(assignment.totalPayable),
          previouslyPaid,
          amountPaid: roundMoney(body.amount),
          amountInWords: amountToIndianWords(body.amount),
          paymentMethod: PaymentMethod.CASH,
          previousBalance,
          remainingBalance: Number(updatedAssignment.remainingAmount),
          transactionRef: payment.referenceNumber,
          paymentDate,
          issuedBy: req.user!.fullName,
        },
      });

      await notifyStudentAndParents(
        {
          studentId: assignment.studentId,
          type: NotificationType.PAYMENT_SUCCESS,
          title: 'Cash Fee Payment Recorded',
          message: `Cash payment of INR ${body.amount.toLocaleString('en-IN')} received. Receipt ${receiptNumber} issued.`,
          dedupeKeyBase: `pay:${payment.id}`,
          includeAdmins: true,
          metadata: { receiptId: receipt.id, receiptNumber },
        },
        tx
      );

      await recordAuditLog(
        {
          userId: req.user!.id,
          userName: req.user!.fullName,
          userRole: req.user!.roleType,
          branchId: assignment.student.branchId,
          action: 'PAYMENT_RECORDED',
          entityType: 'FeePayment',
          entityId: payment.id,
          description: `Recorded CASH payment of INR ${body.amount} for ${assignment.student.fullName} (Receipt ${receiptNumber})`,
          ipAddress: req.ip,
        },
        tx
      );

      return { payment, receipt, assignment: updatedAssignment };
    });

    res.status(201).json(result);
  }
);

router.post(
  '/correction',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  validateBody(correctionSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof correctionSchema>;
    const original = await prisma.feePayment.findUnique({
      where: { id: body.originalPaymentId },
      include: { student: true },
    });

    if (!original) {
      res.status(404).json({ error: 'Original payment record not found' });
      return;
    }
    if (req.user!.roleType === RoleType.BRANCH_ADMIN && original.branchId !== req.user!.branchId) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const result = await prisma.$transaction(async (tx) => {
      const correction = await tx.feePayment.create({
        data: {
          studentId: original.studentId,
          feeAssignmentId: original.feeAssignmentId,
          branchId: original.branchId,
          amount: roundMoney(body.adjustmentAmount),
          paymentDate: new Date(),
          paymentMethod: original.paymentMethod,
          referenceNumber: `CORR-${original.id.slice(-6)}`,
          status: PaymentRecordStatus.VERIFIED,
          notes: `Correction to payment ${original.id}`,
          recordedByUserId: req.user!.id,
          isCorrection: true,
          correctedPaymentId: original.id,
          correctionReason: body.reason,
        },
      });

      const updatedAssignment = await recalculateAssignmentTx(tx, original.feeAssignmentId);

      await recordAuditLog(
        {
          userId: req.user!.id,
          userName: req.user!.fullName,
          userRole: req.user!.roleType,
          branchId: original.branchId,
          action: 'PAYMENT_CORRECTION',
          entityType: 'FeePayment',
          entityId: correction.id,
          description: `Recorded payment correction of INR ${body.adjustmentAmount} on ${original.student.fullName}: ${body.reason}`,
          metadata: { originalPaymentId: original.id, adjustmentAmount: body.adjustmentAmount },
          ipAddress: req.ip,
        },
        tx
      );

      return { correction, assignment: updatedAssignment };
    });

    res.status(201).json(result);
  }
);

router.post(
  '/refund',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  validateBody(refundSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof refundSchema>;
    const original = await prisma.feePayment.findUnique({
      where: { id: body.originalPaymentId },
      include: { student: true, transaction: true },
    });

    if (!original) {
      res.status(404).json({ error: 'Original payment record not found' });
      return;
    }
    if (original.isRefund || original.status !== PaymentRecordStatus.VERIFIED || Number(original.amount) <= 0) {
      res.status(400).json({ error: 'Only positive verified payments can be refunded' });
      return;
    }
    if (req.user!.roleType === RoleType.BRANCH_ADMIN && original.branchId !== req.user!.branchId) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const existingRefunds = await prisma.feePayment.aggregate({
      where: { correctedPaymentId: original.id, isRefund: true },
      _sum: { amount: true },
    });
    const alreadyRefunded = Math.abs(Number(existingRefunds._sum.amount ?? 0));
    const maxRefundable = roundMoney(Number(original.amount) - alreadyRefunded);

    if (body.refundAmount > maxRefundable) {
      res.status(400).json({
        error: `Refund amount (INR ${body.refundAmount}) exceeds refundable amount (INR ${maxRefundable})`,
      });
      return;
    }

    const result = await prisma.$transaction(async (tx) => {
      const refundEntry = await tx.feePayment.create({
        data: {
          studentId: original.studentId,
          feeAssignmentId: original.feeAssignmentId,
          branchId: original.branchId,
          amount: -roundMoney(body.refundAmount),
          paymentDate: new Date(),
          paymentMethod: original.paymentMethod,
          referenceNumber: body.referenceNumber?.trim() || `RFND-${original.id.slice(-6)}`,
          status: PaymentRecordStatus.REFUNDED,
          notes: `Refund against payment ${original.id}`,
          recordedByUserId: req.user!.id,
          isCorrection: true,
          isRefund: true,
          correctedPaymentId: original.id,
          correctionReason: body.reason,
        },
      });

      if (original.transaction && body.refundAmount === maxRefundable) {
        await tx.paymentTransaction.update({
          where: { id: original.transaction.id },
          data: { status: PaymentRecordStatus.REFUNDED },
        });
      }

      const updatedAssignment = await recalculateAssignmentTx(tx, original.feeAssignmentId);

      await recordAuditLog(
        {
          userId: req.user!.id,
          userName: req.user!.fullName,
          userRole: req.user!.roleType,
          branchId: original.branchId,
          action: 'PAYMENT_REFUNDED',
          entityType: 'FeePayment',
          entityId: refundEntry.id,
          description: `Issued refund of INR ${body.refundAmount} for ${original.student.fullName}: ${body.reason}`,
          metadata: { originalPaymentId: original.id, refundAmount: body.refundAmount },
          ipAddress: req.ip,
        },
        tx
      );

      return { refundEntry, assignment: updatedAssignment };
    });

    res.status(201).json(result);
  }
);

export default router;
