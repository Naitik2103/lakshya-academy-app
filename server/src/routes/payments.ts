import crypto from 'crypto';
import { NotificationType, PaymentMethod, PaymentRecordStatus, Prisma, RoleType } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { canAccessStudent, requirePermission, requireRoles, resolveBranchFilter } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditLog } from '../services/auditLog.js';
import { recalculateAssignmentTx, roundMoney } from '../services/feeCalculator.js';
import { notifyStudentAndParents } from '../services/notificationService.js';
import {
  generateRazorpaySignature,
  generateRazorpayWebhookSignature,
  isRazorpayWebhookSecretConfigured,
  verifyRazorpayWebhookSignature,
} from '../services/razorpayService.js';
import {
  createServerRazorpayOrder,
  extractQrMetadataFromRawPayload,
  finalizeVerifiedRazorpayTx,
  getAndSyncOrderStatus,
  markRazorpayOrderCancelled,
  markRazorpayOrderFailed,
  PaymentWorkflowError,
  resolveGatewayOrderIdByQrCodeId,
  verifyAndFinalizeCheckoutCallback,
} from '../services/razorpayWorkflow.js';
import { nextReceiptNumber } from '../services/sequenceService.js';
import { createRouter } from '../utils/createRouter.js';
import { amountToIndianWords } from '../utils/numberToWords.js';
import { renderHostedRazorpayCheckoutPage } from '../views/hostedCheckout.js';

const router = createRouter();

const recordPaymentSchema = z.object({
  studentId: z.string().min(1),
  feeAssignmentId: z.string().min(1),
  amount: z.coerce.number().positive('Amount must be greater than zero'),
  paymentDate: z.string().optional(),
  paymentMethod: z.nativeEnum(PaymentMethod),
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

const razorpayOrderSchema = z.object({
  studentId: z.string().min(1),
  feeAssignmentId: z.string().min(1),
  paymentOption: z.enum(['FULL', 'PARTIAL']).optional(),
  amount: z.coerce.number().positive().optional(),
  preferredMethod: z.string().max(60).optional(),
  idempotencyKey: z.string().min(8).max(120).optional(),
});

const razorpayVerifySchema = z.object({
  orderId: z.string().min(1),
  paymentId: z.string().min(1),
  signature: z.string().min(1),
  methodDetail: z.string().max(80).optional(),
});

const razorpayCancelSchema = z.object({
  orderId: z.string().min(1),
  reason: z.string().max(240).optional(),
});

const razorpayFailSchema = z.object({
  orderId: z.string().min(1),
  paymentId: z.string().max(120).optional(),
  reason: z.string().max(240).optional(),
});

const razorpayTestSimSchema = z.object({
  orderId: z.string().min(1),
  scenario: z.enum(['success', 'fail', 'delayed_webhook', 'duplicate_callback']),
  methodDetail: z.string().max(80).optional(),
  delayMs: z.coerce.number().int().min(500).max(15000).optional(),
  failureReason: z.string().max(240).optional(),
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
  } else if (req.user!.roleType === RoleType.TEACHER && !req.user!.permissions.canCollectFees && !req.user!.permissions.canViewReports) {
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
      transaction: true,
    },
  });

  res.json(payments);
});

router.get('/transactions', authenticate, async (req, res) => {
  const { branchId, status, studentId } = req.query as Record<string, string | undefined>;
  const where: Record<string, unknown> = {};

  if (req.user!.roleType === RoleType.STUDENT) {
    where.studentId = req.user!.studentId;
  } else if (req.user!.roleType === RoleType.PARENT) {
    where.studentId =
      studentId && req.user!.linkedStudentIds.includes(studentId)
        ? studentId
        : { in: req.user!.linkedStudentIds };
  } else if (req.user!.roleType === RoleType.TEACHER && !req.user!.permissions.canCollectFees && !req.user!.permissions.canViewReports) {
    res.status(403).json({ error: 'Teachers do not have access to gateway transaction logs' });
    return;
  } else if (
    req.user!.roleType === RoleType.STAFF &&
    !req.user!.permissions.canCollectFees &&
    !req.user!.permissions.canViewReports &&
    !req.user!.permissions.canIssueReceipts
  ) {
    res.status(403).json({ error: 'You do not have permission to view gateway transactions' });
    return;
  } else {
    const scopedBranchId = resolveBranchFilter(req.user!, branchId);
    if (scopedBranchId) where.branchId = scopedBranchId;
    if (studentId) where.studentId = studentId;
  }

  if (status && status !== 'ALL') where.status = status;

  const txs = await prisma.paymentTransaction.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 80,
    include: {
      student: {
        select: {
          id: true,
          studentCode: true,
          fullName: true,
          batch: { select: { name: true } },
          academicYear: { select: { name: true } },
        },
      },
      feePayment: {
        include: { receipt: true },
      },
    },
  });

  res.json(txs);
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
          paymentMethod: body.paymentMethod,
          referenceNumber: body.referenceNumber || `${body.paymentMethod}-${Date.now()}`,
          idempotencyKey: body.idempotencyKey ?? null,
          status: PaymentRecordStatus.VERIFIED,
          notes: body.notes ?? null,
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
          paymentMethod: body.paymentMethod,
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
          title: 'Fee Payment Verified',
          message: `Payment of INR ${body.amount.toLocaleString('en-IN')} received via ${body.paymentMethod.replace(/_/g, ' ')}. Receipt ${receiptNumber} issued.`,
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
          description: `Recorded ${body.paymentMethod} payment of INR ${body.amount} for ${assignment.student.fullName} (Receipt ${receiptNumber})`,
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
          referenceNumber: body.referenceNumber || `RFND-${original.id.slice(-6)}`,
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

export function signHostedCheckoutToken(params: {
  orderId: string;
  userId?: string | null;
  studentId: string;
}) {
  return jwt.sign(
    {
      scope: 'HOSTED_CHECKOUT',
      orderId: params.orderId,
      userId: params.userId ?? null,
      studentId: params.studentId,
    },
    env.jwtSecret,
    { expiresIn: '30m' }
  );
}

function verifyHostedCheckoutToken(token: string, expectedOrderId: string) {
  const payload = jwt.verify(token, env.jwtSecret) as {
    scope?: string;
    orderId?: string;
    userId?: string | null;
    studentId?: string;
  };
  if (payload.scope !== 'HOSTED_CHECKOUT' || payload.orderId !== expectedOrderId || !payload.studentId) {
    throw new PaymentWorkflowError(401, 'INVALID_CHECKOUT_TOKEN', 'Invalid or expired checkout session token');
  }
  return payload as {
    scope: 'HOSTED_CHECKOUT';
    orderId: string;
    userId?: string | null;
    studentId: string;
  };
}

router.post(
  '/razorpay/order',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN, RoleType.STAFF, RoleType.STUDENT, RoleType.PARENT),
  validateBody(razorpayOrderSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof razorpayOrderSchema>;

    if (req.user!.roleType === RoleType.STAFF && !req.user!.permissions.canCollectFees) {
      res.status(403).json({ error: 'You do not have permission to collect fees' });
      return;
    }

    const allowed = await canAccessStudent(req.user!, body.studentId);
    if (!allowed) {
      res.status(403).json({ error: 'You cannot initiate payment for this student' });
      return;
    }

    try {
      const result = await createServerRazorpayOrder({
        studentId: body.studentId,
        feeAssignmentId: body.feeAssignmentId,
        paymentOption: body.paymentOption,
        requestedAmount: body.amount,
        preferredMethod: body.preferredMethod,
        idempotencyKey: body.idempotencyKey,
        initiatedByUserId: req.user!.id,
        initiatorName: req.user!.fullName,
        ipAddress: req.ip,
      });

      const hostedCheckoutToken = signHostedCheckoutToken({
        orderId: result.orderId,
        userId: req.user!.id,
        studentId: body.studentId,
      });

      res.status(result.idempotentReplay ? 200 : 201).json({
        ...result,
        hostedCheckoutUrl: `/api/payments/razorpay/hosted-checkout/${encodeURIComponent(result.orderId)}?token=${encodeURIComponent(hostedCheckoutToken)}`,
      });
    } catch (err) {
      if (err instanceof PaymentWorkflowError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  }
);

router.get('/razorpay/order/:orderId/status', authenticate, async (req, res) => {
  const orderId = String(req.params.orderId);
  const txRecord = await prisma.paymentTransaction.findUnique({
    where: { gatewayOrderId: orderId },
    select: { studentId: true },
  });

  if (!txRecord) {
    res.status(404).json({ error: 'Payment order not found' });
    return;
  }

  const allowed = await canAccessStudent(req.user!, txRecord.studentId);
  if (!allowed) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  try {
    const statusPayload = await getAndSyncOrderStatus(orderId);
    res.json(statusPayload);
  } catch (err) {
    if (err instanceof PaymentWorkflowError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
});

router.post(
  '/razorpay/verify',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN, RoleType.STAFF, RoleType.STUDENT, RoleType.PARENT),
  validateBody(razorpayVerifySchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof razorpayVerifySchema>;

    const txRecord = await prisma.paymentTransaction.findUnique({
      where: { gatewayOrderId: body.orderId },
      select: { studentId: true },
    });
    if (!txRecord) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    const allowed = await canAccessStudent(req.user!, txRecord.studentId);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied for this payment order' });
      return;
    }

    try {
      const settled = await verifyAndFinalizeCheckoutCallback({
        orderId: body.orderId,
        paymentId: body.paymentId,
        signature: body.signature,
        methodDetail: body.methodDetail,
        recordedByUserId: req.user!.id,
        recordedByName: req.user!.fullName,
        verificationSource: 'CHECKOUT_CALLBACK',
        ipAddress: req.ip,
      });

      res.json(settled);
    } catch (err) {
      if (err instanceof PaymentWorkflowError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  }
);

router.post(
  '/razorpay/cancel',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN, RoleType.STAFF, RoleType.STUDENT, RoleType.PARENT),
  validateBody(razorpayCancelSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof razorpayCancelSchema>;
    const txRecord = await prisma.paymentTransaction.findUnique({
      where: { gatewayOrderId: body.orderId },
      select: { studentId: true },
    });
    if (!txRecord) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    const allowed = await canAccessStudent(req.user!, txRecord.studentId);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied for this payment order' });
      return;
    }

    const outcome = await markRazorpayOrderCancelled({
      orderId: body.orderId,
      reason: body.reason,
      userId: req.user!.id,
      userName: req.user!.fullName,
      ipAddress: req.ip,
    });
    res.json({
      cancelled: !outcome.alreadyVerified,
      alreadyVerified: outcome.alreadyVerified,
      status: outcome.transaction.status,
    });
  }
);

router.post(
  '/razorpay/fail',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN, RoleType.STAFF, RoleType.STUDENT, RoleType.PARENT),
  validateBody(razorpayFailSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof razorpayFailSchema>;
    const txRecord = await prisma.paymentTransaction.findUnique({
      where: { gatewayOrderId: body.orderId },
      select: { studentId: true },
    });
    if (!txRecord) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    const allowed = await canAccessStudent(req.user!, txRecord.studentId);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied for this payment order' });
      return;
    }

    const outcome = await markRazorpayOrderFailed({
      orderId: body.orderId,
      paymentId: body.paymentId,
      reason: body.reason,
      ipAddress: req.ip,
    });
    res.json({
      failed: !outcome.alreadyVerified,
      alreadyVerified: outcome.alreadyVerified,
      status: outcome.transaction.status,
    });
  }
);

router.get('/razorpay/hosted-checkout/:orderId', async (req, res) => {
  const orderId = String(req.params.orderId);
  const token = String(req.query.token || '');
  const returnUrl = req.query.returnUrl ? String(req.query.returnUrl) : '';

  try {
    verifyHostedCheckoutToken(token, orderId);
  } catch {
    res.status(401).send('Invalid or expired checkout session.');
    return;
  }

  const txRecord = await prisma.paymentTransaction.findUnique({
    where: { gatewayOrderId: orderId },
    include: { student: { include: { batch: true, academicYear: true } } },
  });
  if (!txRecord) {
    res.status(404).send('Order not found.');
    return;
  }

  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self' https://checkout.razorpay.com https://api.razorpay.com 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https://*.razorpay.com; frame-src https://*.razorpay.com;"
  );
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(
    renderHostedRazorpayCheckoutPage({
      orderId: txRecord.gatewayOrderId,
      keyId: env.razorpayKeyId,
      amountPaise: Math.round(Number(txRecord.amount) * 100),
      amountInr: Number(txRecord.amount),
      currency: txRecord.currency,
      studentName: txRecord.student.fullName,
      studentCode: txRecord.student.studentCode,
      batchName: txRecord.student.batch.name,
      academicYear: txRecord.student.academicYear.name,
      email: txRecord.student.email,
      mobile: txRecord.student.mobile,
      checkoutToken: token,
      returnUrl,
    })
  );
});

router.post('/razorpay/hosted-verify', validateBody(razorpayVerifySchema), async (req, res) => {
  const body = req.body as z.infer<typeof razorpayVerifySchema>;
  const token = String(req.headers['x-checkout-token'] || '');
  try {
    const claims = verifyHostedCheckoutToken(token, body.orderId);
    const user = claims.userId
      ? await prisma.user.findUnique({ where: { id: claims.userId }, select: { fullName: true } })
      : null;
    const settled = await verifyAndFinalizeCheckoutCallback({
      orderId: body.orderId,
      paymentId: body.paymentId,
      signature: body.signature,
      methodDetail: body.methodDetail || 'Razorpay Web Checkout',
      recordedByUserId: claims.userId ?? undefined,
      recordedByName: user?.fullName || 'Razorpay Checkout',
      verificationSource: 'CHECKOUT_CALLBACK',
      ipAddress: req.ip,
    });
    res.json(settled);
  } catch (err) {
    if (err instanceof PaymentWorkflowError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(401).json({ error: 'Unauthorized checkout session' });
  }
});

router.post('/razorpay/hosted-cancel', validateBody(razorpayCancelSchema), async (req, res) => {
  const body = req.body as z.infer<typeof razorpayCancelSchema>;
  const token = String(req.headers['x-checkout-token'] || '');
  try {
    const claims = verifyHostedCheckoutToken(token, body.orderId);
    const outcome = await markRazorpayOrderCancelled({
      orderId: body.orderId,
      reason: body.reason,
      userId: claims.userId ?? undefined,
      ipAddress: req.ip,
    });
    res.json({ cancelled: !outcome.alreadyVerified, status: outcome.transaction.status });
  } catch {
    res.status(401).json({ error: 'Unauthorized checkout session' });
  }
});

router.post('/razorpay/hosted-fail', validateBody(razorpayFailSchema), async (req, res) => {
  const body = req.body as z.infer<typeof razorpayFailSchema>;
  const token = String(req.headers['x-checkout-token'] || '');
  try {
    verifyHostedCheckoutToken(token, body.orderId);
    const outcome = await markRazorpayOrderFailed({
      orderId: body.orderId,
      paymentId: body.paymentId,
      reason: body.reason,
      ipAddress: req.ip,
    });
    res.json({ failed: !outcome.alreadyVerified, status: outcome.transaction.status });
  } catch {
    res.status(401).json({ error: 'Unauthorized checkout session' });
  }
});

interface RazorpayWebhookEventPayload {
  event?: string;
  payload?: {
    order?: {
      entity?: {
        id?: string;
        status?: string;
        amount?: number;
        amount_paid?: number;
        currency?: string;
      };
    };
    payment?: {
      entity?: {
        id?: string;
        order_id?: string | null;
        amount?: number;
        currency?: string;
        method?: string;
        status?: string;
        notes?: Record<string, unknown>;
        error_description?: string;
        error_reason?: string;
      };
    };
    qr_code?: {
      entity?: {
        id?: string;
        payment_amount?: number;
        status?: string;
        close_reason?: string | null;
        notes?: Record<string, unknown>;
      };
    };
    refund?: {
      entity?: {
        id?: string;
        payment_id?: string;
        amount?: number;
      };
    };
  };
}

async function resolveTransactionForQrWebhook(
  qrCodeId?: string | null,
  notes?: Record<string, unknown>
): Promise<{ gatewayOrderId: string; amount: unknown; rawPayload: unknown } | null> {
  if (!qrCodeId) return null;

  const markerMatch = await resolveGatewayOrderIdByQrCodeId(qrCodeId);
  if (markerMatch?.gatewayOrderId) {
    const txByMarker = await prisma.paymentTransaction.findUnique({
      where: { gatewayOrderId: markerMatch.gatewayOrderId },
      select: { gatewayOrderId: true, amount: true, rawPayload: true },
    });
    if (txByMarker) return txByMarker;
  }

  const noteOrderId = typeof notes?.gatewayOrderId === 'string' ? notes.gatewayOrderId.trim() : '';
  if (noteOrderId) {
    const txByNote = await prisma.paymentTransaction.findUnique({
      where: { gatewayOrderId: noteOrderId },
      select: { gatewayOrderId: true, amount: true, rawPayload: true },
    });
    if (txByNote) {
      const qrMeta = extractQrMetadataFromRawPayload(txByNote.rawPayload);
      if (qrMeta.qrCodeId === qrCodeId) {
        return txByNote;
      }
    }
  }

  return null;
}

export async function processRazorpayWebhookEvent(
  event: RazorpayWebhookEventPayload,
  signature: string,
  ipAddress?: string
) {
  if (event.event === 'qr_code.credited' && event.payload?.qr_code?.entity && event.payload?.payment?.entity) {
    const qrEntity = event.payload.qr_code.entity;
    const payEntity = event.payload.payment.entity;
    if (!qrEntity.id || !payEntity.id) {
      return { ignored: true };
    }
    const txRow = await resolveTransactionForQrWebhook(qrEntity.id, qrEntity.notes ?? payEntity.notes);
    if (!txRow) {
      return { ignored: true };
    }

    const expectedPaise = Math.round(Number(txRow.amount) * 100);
    const currencyValid = !payEntity.currency || payEntity.currency === 'INR';
    if (!currencyValid || typeof payEntity.amount !== 'number' || payEntity.amount !== expectedPaise) {
      await markRazorpayOrderFailed({
        orderId: txRow.gatewayOrderId,
        paymentId: payEntity.id,
        reason: 'Webhook QR payment amount or currency mismatch against server order amount',
        rawPayload: event as unknown as Prisma.InputJsonValue,
        ipAddress,
      });
      return { mismatch: true };
    }

    if (payEntity.status && payEntity.status !== 'captured') {
      return { ignored: true };
    }

    return finalizeVerifiedRazorpayTx({
      orderId: txRow.gatewayOrderId,
      paymentId: payEntity.id,
      signature,
      methodDetail: payEntity.method ? `${payEntity.method} QR` : 'Razorpay UPI QR',
      verificationSource: 'WEBHOOK',
      recordedByName: 'Razorpay QR Webhook',
      rawPayload: event as unknown as Prisma.InputJsonValue,
      ipAddress,
    });
  } else if (event.event === 'payment.captured' && event.payload?.payment?.entity) {
    const entity = event.payload.payment.entity;
    if (!entity.id) {
      return { ignored: true };
    }

    let txRow: { gatewayOrderId: string; amount: unknown; rawPayload: unknown } | null = null;
    if (entity.order_id) {
      txRow = await prisma.paymentTransaction.findUnique({
        where: { gatewayOrderId: entity.order_id },
        select: { gatewayOrderId: true, amount: true, rawPayload: true },
      });
    } else {
      const qrIdFromEvent =
        event.payload.qr_code?.entity?.id ||
        (typeof entity.notes?.qrCodeId === 'string' ? entity.notes.qrCodeId : null);
      txRow = await resolveTransactionForQrWebhook(qrIdFromEvent, entity.notes);
    }

    if (!txRow) return { ignored: true };
    const expectedPaise = Math.round(Number(txRow.amount) * 100);
    const currencyValid = !entity.currency || entity.currency === 'INR';
    if (!currencyValid || typeof entity.amount !== 'number' || entity.amount !== expectedPaise) {
      await markRazorpayOrderFailed({
        orderId: txRow.gatewayOrderId,
        paymentId: entity.id,
        reason: 'Webhook payment amount or currency mismatch against server order amount',
        rawPayload: event as unknown as Prisma.InputJsonValue,
        ipAddress,
      });
      return { mismatch: true };
    }

    return finalizeVerifiedRazorpayTx({
      orderId: txRow.gatewayOrderId,
      paymentId: entity.id,
      signature,
      methodDetail: entity.method || 'Webhook Capture',
      verificationSource: 'WEBHOOK',
      recordedByName: 'Razorpay Webhook',
      rawPayload: event as unknown as Prisma.InputJsonValue,
      ipAddress,
    });
  } else if (event.event === 'order.paid' && event.payload?.order?.entity) {
    const orderEntity = event.payload.order.entity;
    const paymentEntity = event.payload.payment?.entity;
    if (orderEntity.id && orderEntity.status === 'paid') {
      const txRow = await prisma.paymentTransaction.findUnique({
        where: { gatewayOrderId: orderEntity.id },
        select: { amount: true, gatewayPaymentId: true },
      });
      if (!txRow) return { ignored: true };
      const expectedPaise = Math.round(Number(txRow.amount) * 100);
      const orderCurrencyValid = !orderEntity.currency || orderEntity.currency === 'INR';
      const paymentAmountMismatch =
        paymentEntity?.amount !== undefined && paymentEntity.amount !== expectedPaise;
      if (
        !orderCurrencyValid ||
        typeof orderEntity.amount_paid !== 'number' ||
        orderEntity.amount_paid < expectedPaise ||
        paymentAmountMismatch
      ) {
        await markRazorpayOrderFailed({
          orderId: orderEntity.id,
          paymentId: paymentEntity?.id,
          reason: 'Webhook order.paid amount or currency mismatch against server order amount',
          rawPayload: event as unknown as Prisma.InputJsonValue,
          ipAddress,
        });
        return { mismatch: true };
      }
      const payId = paymentEntity?.id || txRow.gatewayPaymentId || `pay_order_${orderEntity.id}`;
      return finalizeVerifiedRazorpayTx({
        orderId: orderEntity.id,
        paymentId: payId,
        signature,
        methodDetail: paymentEntity?.method || 'Order Paid Webhook',
        verificationSource: 'WEBHOOK',
        recordedByName: 'Razorpay Order Webhook',
        rawPayload: event as unknown as Prisma.InputJsonValue,
        ipAddress,
      });
    }
  } else if (event.event === 'payment.failed' && event.payload?.payment?.entity) {
    const entity = event.payload.payment.entity;
    let targetOrderId = entity.order_id || null;
    if (!targetOrderId) {
      const qrIdFromEvent =
        event.payload.qr_code?.entity?.id ||
        (typeof entity.notes?.qrCodeId === 'string' ? entity.notes.qrCodeId : null);
      const qrTx = await resolveTransactionForQrWebhook(qrIdFromEvent, entity.notes);
      targetOrderId = qrTx?.gatewayOrderId ?? null;
    }
    if (targetOrderId) {
      return markRazorpayOrderFailed({
        orderId: targetOrderId,
        paymentId: entity.id,
        reason: entity.error_description || entity.error_reason || 'Payment failed at gateway',
        rawPayload: event as unknown as Prisma.InputJsonValue,
        ipAddress,
      });
    }
  } else if (
    (event.event === 'refund.processed' || event.event === 'refund.created') &&
    event.payload?.refund?.entity
  ) {
    const refundEntity = event.payload.refund.entity;
    if (refundEntity.payment_id && refundEntity.id) {
      const gatewayTx = await prisma.paymentTransaction.findUnique({
        where: { gatewayPaymentId: refundEntity.payment_id },
        include: { feePayment: true },
      });
      if (gatewayTx?.feePayment && gatewayTx.feeAssignmentId) {
        const refundKey = `rzp_refund:${refundEntity.id}`;
        const existingRefund = await prisma.feePayment.findUnique({ where: { idempotencyKey: refundKey } });
        if (!existingRefund) {
          const refundInr = roundMoney((refundEntity.amount ?? 0) / 100);
          if (refundInr > 0) {
            await prisma.$transaction(async (tx) => {
              await tx.feePayment.create({
                data: {
                  studentId: gatewayTx.studentId,
                  feeAssignmentId: gatewayTx.feeAssignmentId!,
                  branchId: gatewayTx.branchId,
                  amount: -refundInr,
                  paymentDate: new Date(),
                  paymentMethod: PaymentMethod.ONLINE_GATEWAY,
                  referenceNumber: refundEntity.id,
                  idempotencyKey: refundKey,
                  status: PaymentRecordStatus.REFUNDED,
                  notes: 'Razorpay Webhook Refund',
                  isCorrection: true,
                  isRefund: true,
                  correctedPaymentId: gatewayTx.feePayment!.id,
                  correctionReason: 'Gateway refund processed',
                },
              });
              await tx.paymentTransaction.update({
                where: { id: gatewayTx.id },
                data: { status: PaymentRecordStatus.REFUNDED },
              });
              await recalculateAssignmentTx(tx, gatewayTx.feeAssignmentId!);
            });
          }
        }
      }
    }
  }
  return { status: 'ok' };
}

router.post(
  '/razorpay/test/simulate',
  authenticate,
  validateBody(razorpayTestSimSchema),
  async (req, res) => {
    if (env.razorpayMode !== 'test' || env.nodeEnv === 'production') {
      res.status(403).json({ error: 'Razorpay test simulation is strictly disabled outside test mode.' });
      return;
    }

    const body = req.body as z.infer<typeof razorpayTestSimSchema>;
    const txRecord = await prisma.paymentTransaction.findUnique({
      where: { gatewayOrderId: body.orderId },
    });
    if (!txRecord) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    const allowed = await canAccessStudent(req.user!, txRecord.studentId);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const amountPaise = Math.round(Number(txRecord.amount) * 100);
    const simPayId = `pay_sim_${crypto.randomBytes(6).toString('hex')}`;
    const simSig = generateRazorpaySignature(body.orderId, simPayId);

    if (body.scenario === 'success') {
      const settled = await verifyAndFinalizeCheckoutCallback({
        orderId: body.orderId,
        paymentId: simPayId,
        signature: simSig,
        methodDetail: body.methodDetail || 'UPI (Test Mode)',
        recordedByUserId: req.user!.id,
        recordedByName: req.user!.fullName,
        verificationSource: 'TEST_SIMULATION',
        ipAddress: req.ip,
      });
      res.json(settled);
      return;
    }

    if (body.scenario === 'duplicate_callback') {
      const first = await verifyAndFinalizeCheckoutCallback({
        orderId: body.orderId,
        paymentId: simPayId,
        signature: simSig,
        methodDetail: body.methodDetail || 'UPI (Duplicate Callback Test)',
        recordedByUserId: req.user!.id,
        recordedByName: req.user!.fullName,
        verificationSource: 'TEST_SIMULATION',
        ipAddress: req.ip,
      });
      const second = await verifyAndFinalizeCheckoutCallback({
        orderId: body.orderId,
        paymentId: simPayId,
        signature: simSig,
        methodDetail: body.methodDetail || 'UPI (Duplicate Callback Test)',
        recordedByUserId: req.user!.id,
        recordedByName: req.user!.fullName,
        verificationSource: 'TEST_SIMULATION',
        ipAddress: req.ip,
      });
      res.json({ first, second, idempotentProtected: Boolean(second.alreadyProcessed) });
      return;
    }

    if (body.scenario === 'fail') {
      const failPayload: RazorpayWebhookEventPayload = {
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: simPayId,
              order_id: body.orderId,
              amount: amountPaise,
              method: body.methodDetail || 'upi',
              status: 'failed',
              error_reason: 'payment_declined_by_bank',
              error_description: body.failureReason || 'Simulated bank/UPI failure in Razorpay Test Mode',
            },
          },
        },
      };
      const raw = JSON.stringify(failPayload);
      const webhookSig = generateRazorpayWebhookSignature(raw);
      if (!verifyRazorpayWebhookSignature(raw, webhookSig)) {
        res.status(500).json({ error: 'Internal webhook signature check failed' });
        return;
      }
      const outcome = await processRazorpayWebhookEvent(failPayload, webhookSig, req.ip);
      res.json({ simulated: 'fail', status: 'FAILED', outcome });
      return;
    }

    // delayed_webhook
    const delayMs = body.delayMs ?? 4000;
    const delayedPayload: RazorpayWebhookEventPayload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: simPayId,
            order_id: body.orderId,
            amount: amountPaise,
            method: body.methodDetail || 'UPI (Delayed Webhook)',
            status: 'captured',
          },
        },
      },
    };
    const raw = JSON.stringify(delayedPayload);
    const webhookSig = generateRazorpayWebhookSignature(raw);

    setTimeout(() => {
      if (verifyRazorpayWebhookSignature(raw, webhookSig)) {
        void processRazorpayWebhookEvent(delayedPayload, webhookSig, req.ip).catch(() => undefined);
      }
    }, delayMs);

    res.status(202).json({
      scheduled: true,
      delayMs,
      orderId: body.orderId,
      message: `Signed payment.captured webhook scheduled in ${delayMs}ms`,
    });
  }
);

router.post('/razorpay/webhook', async (req, res) => {
  if (!isRazorpayWebhookSecretConfigured()) {
    res.status(503).json({ error: 'Razorpay webhook secret is not configured' });
    return;
  }

  const sig = req.headers['x-razorpay-signature'] as string | undefined;
  const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody;

  if (!rawBody || !Buffer.isBuffer(rawBody) || !sig || !verifyRazorpayWebhookSignature(rawBody, sig)) {
    res.status(400).json({ error: 'Invalid Razorpay webhook signature' });
    return;
  }

  try {
    const event = req.body as RazorpayWebhookEventPayload;
    await processRazorpayWebhookEvent(event, sig, req.ip);
    res.json({ status: 'ok' });
  } catch (err) {
    if (err instanceof PaymentWorkflowError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
});

export default router;
