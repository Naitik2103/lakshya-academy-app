import { NotificationType, PaymentMethod, PaymentRecordStatus, RoleType } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { canAccessStudent, requirePermission, requireRoles, resolveBranchFilter } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditLog } from '../services/auditLog.js';
import { recalculateAssignmentTx, roundMoney } from '../services/feeCalculator.js';
import { notifyStudentAndParents } from '../services/notificationService.js';
import {
  createRazorpayOrder,
  generateRazorpaySignature,
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
} from '../services/razorpayService.js';
import { nextReceiptNumber } from '../services/sequenceService.js';
import { createRouter } from '../utils/createRouter.js';
import { amountToIndianWords } from '../utils/numberToWords.js';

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
  amount: z.coerce.number().positive(),
  idempotencyKey: z.string().min(8).max(120).optional(),
});

const razorpayVerifySchema = z.object({
  orderId: z.string().min(1),
  paymentId: z.string().min(1),
  signature: z.string().min(1),
  methodDetail: z.string().optional(),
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
      const receiptNumber = await nextReceiptNumber(tx);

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

    if (body.idempotencyKey) {
      const existingOrder = await prisma.paymentTransaction.findUnique({
        where: { idempotencyKey: body.idempotencyKey },
        include: { student: true },
      });
      if (existingOrder) {
        res.status(200).json({
          idempotentReplay: true,
          transactionId: existingOrder.id,
          orderId: existingOrder.gatewayOrderId,
          amountPaise: Math.round(Number(existingOrder.amount) * 100),
          amountInr: Number(existingOrder.amount),
          currency: existingOrder.currency,
          status: existingOrder.status,
          studentName: existingOrder.student.fullName,
          studentEmail: existingOrder.student.email,
          studentMobile: existingOrder.student.mobile,
        });
        return;
      }
    }

    const assignment = await prisma.studentFeeAssignment.findUnique({
      where: { id: body.feeAssignmentId },
      include: { student: true },
    });

    if (!assignment || assignment.studentId !== body.studentId) {
      res.status(404).json({ error: 'Fee assignment not found' });
      return;
    }

    const remaining = Number(assignment.remainingAmount);
    if (remaining <= 0) {
      res.status(400).json({ error: 'No pending fee balance remaining' });
      return;
    }
    if (body.amount > remaining) {
      res.status(400).json({ error: `Requested amount exceeds pending balance of INR ${remaining}` });
      return;
    }

    const order = await createRazorpayOrder({
      amountInr: body.amount,
      receiptRef: `rcpt_${assignment.student.studentCode}_${Date.now()}`,
      notes: {
        studentId: assignment.studentId,
        feeAssignmentId: assignment.id,
      },
    });

    const txRecord = await prisma.paymentTransaction.create({
      data: {
        studentId: assignment.studentId,
        feeAssignmentId: assignment.id,
        branchId: assignment.student.branchId,
        gateway: 'RAZORPAY',
        gatewayOrderId: order.orderId,
        idempotencyKey: body.idempotencyKey ?? null,
        amount: roundMoney(body.amount),
        currency: order.currency,
        status: PaymentRecordStatus.PENDING_VERIFICATION,
      },
    });

    const testSignatureHint =
      order.mode === 'test'
        ? (() => {
            const testPayId = `pay_test_${order.orderId.replace('order_test_', '')}`;
            return {
              simulatedPaymentId: testPayId,
              simulatedSignature: generateRazorpaySignature(order.orderId, testPayId),
            };
          })()
        : undefined;

    res.status(201).json({
      transactionId: txRecord.id,
      orderId: order.orderId,
      amountPaise: order.amountPaise,
      amountInr: body.amount,
      currency: order.currency,
      keyId: order.keyId,
      mode: order.mode,
      studentName: assignment.student.fullName,
      studentEmail: assignment.student.email,
      studentMobile: assignment.student.mobile,
      testSimulation: testSignatureHint,
    });
  }
);

router.get('/razorpay/order/:orderId/status', authenticate, async (req, res) => {
  const orderId = String(req.params.orderId);
  const txRecord = await prisma.paymentTransaction.findUnique({
    where: { gatewayOrderId: orderId },
    include: {
      feePayment: {
        include: { receipt: true },
      },
    },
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

  res.json({
    orderId: txRecord.gatewayOrderId,
    paymentId: txRecord.gatewayPaymentId,
    amount: Number(txRecord.amount),
    status: txRecord.status,
    failureReason: txRecord.failureReason,
    verifiedAt: txRecord.verifiedAt,
    receipt: txRecord.feePayment?.receipt ?? null,
  });
});

async function finalizeVerifiedRazorpayTx(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  methodDetail?: string;
  recordedByUserId?: string;
  recordedByName: string;
  ipAddress?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const gatewayTx = await tx.paymentTransaction.findUnique({
      where: { gatewayOrderId: params.orderId },
      include: {
        student: {
          include: { course: true, academicClass: true, batch: true },
        },
      },
    });

    if (!gatewayTx) {
      throw new Error('ORDER_NOT_FOUND');
    }

    if (gatewayTx.status === PaymentRecordStatus.VERIFIED && gatewayTx.feePaymentId) {
      const existingReceipt = await tx.receipt.findUnique({
        where: { feePaymentId: gatewayTx.feePaymentId },
      });
      return { alreadyProcessed: true, receipt: existingReceipt, transaction: gatewayTx };
    }

    const existingPayId = await tx.paymentTransaction.findUnique({
      where: { gatewayPaymentId: params.paymentId },
    });
    if (existingPayId && existingPayId.id !== gatewayTx.id) {
      throw new Error('DUPLICATE_PAYMENT_ID');
    }

    if (!gatewayTx.feeAssignmentId) {
      throw new Error('MISSING_ASSIGNMENT');
    }

    const assignmentBefore = await tx.studentFeeAssignment.findUniqueOrThrow({
      where: { id: gatewayTx.feeAssignmentId },
    });
    const previousBalance = Number(assignmentBefore.remainingAmount);
    const previouslyPaid = Number(assignmentBefore.paidAmount);

    const feePayment = await tx.feePayment.create({
      data: {
        studentId: gatewayTx.studentId,
        feeAssignmentId: gatewayTx.feeAssignmentId,
        branchId: gatewayTx.branchId,
        amount: gatewayTx.amount,
        paymentDate: new Date(),
        paymentMethod: PaymentMethod.ONLINE_GATEWAY,
        referenceNumber: params.paymentId,
        idempotencyKey: `rzp:${params.paymentId}`,
        status: PaymentRecordStatus.VERIFIED,
        notes: `Razorpay Verified (${params.methodDetail || 'Online Gateway'})`,
        recordedByUserId: params.recordedByUserId ?? null,
      },
    });

    const updatedTx = await tx.paymentTransaction.update({
      where: { id: gatewayTx.id },
      data: {
        feePaymentId: feePayment.id,
        gatewayPaymentId: params.paymentId,
        gatewaySignature: params.signature,
        methodDetail: params.methodDetail || 'Online Gateway',
        status: PaymentRecordStatus.VERIFIED,
        failureReason: null,
        verifiedAt: new Date(),
      },
    });

    const updatedAssignment = await recalculateAssignmentTx(tx, gatewayTx.feeAssignmentId);
    const receiptNumber = await nextReceiptNumber(tx);
    const amountNum = Number(gatewayTx.amount);

    const receipt = await tx.receipt.create({
      data: {
        receiptNumber,
        feePaymentId: feePayment.id,
        studentId: gatewayTx.studentId,
        branchId: gatewayTx.branchId,
        studentName: gatewayTx.student.fullName,
        studentCode: gatewayTx.student.studentCode,
        className: gatewayTx.student.academicClass.name,
        courseName: gatewayTx.student.course.name,
        batchName: gatewayTx.student.batch.name,
        totalCourseFees: Number(assignmentBefore.totalPayable),
        previouslyPaid,
        amountPaid: amountNum,
        amountInWords: amountToIndianWords(amountNum),
        paymentMethod: PaymentMethod.ONLINE_GATEWAY,
        previousBalance,
        remainingBalance: Number(updatedAssignment.remainingAmount),
        transactionRef: params.paymentId,
        paymentDate: new Date(),
        issuedBy: params.recordedByName,
      },
    });

    await notifyStudentAndParents(
      {
        studentId: gatewayTx.studentId,
        type: NotificationType.PAYMENT_SUCCESS,
        title: 'Online Payment Confirmed',
        message: `Online payment of INR ${amountNum.toLocaleString('en-IN')} verified. Official receipt ${receiptNumber} is ready.`,
        dedupeKeyBase: `pay:${feePayment.id}`,
        includeAdmins: true,
        metadata: { receiptId: receipt.id, receiptNumber },
      },
      tx
    );

    await recordAuditLog(
      {
        userId: params.recordedByUserId ?? null,
        userName: params.recordedByName,
        branchId: gatewayTx.branchId,
        action: 'RAZORPAY_PAYMENT_VERIFIED',
        entityType: 'PaymentTransaction',
        entityId: updatedTx.id,
        description: `Verified Razorpay payment ${params.paymentId} of INR ${amountNum} for ${gatewayTx.student.fullName}`,
        ipAddress: params.ipAddress,
      },
      tx
    );

    return {
      alreadyProcessed: false,
      transaction: updatedTx,
      payment: feePayment,
      receipt,
      assignment: updatedAssignment,
    };
  });
}

router.post(
  '/razorpay/verify',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN, RoleType.STAFF, RoleType.STUDENT, RoleType.PARENT),
  validateBody(razorpayVerifySchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof razorpayVerifySchema>;

    const isValidSig = verifyRazorpaySignature({
      orderId: body.orderId,
      paymentId: body.paymentId,
      signature: body.signature,
    });

    if (!isValidSig) {
      res.status(400).json({ error: 'Payment signature verification failed. Transaction rejected.' });
      return;
    }

    const txRecord = await prisma.paymentTransaction.findUnique({
      where: { gatewayOrderId: body.orderId },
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
      const settled = await finalizeVerifiedRazorpayTx({
        orderId: body.orderId,
        paymentId: body.paymentId,
        signature: body.signature,
        methodDetail: body.methodDetail,
        recordedByUserId: req.user!.id,
        recordedByName: req.user!.fullName,
        ipAddress: req.ip,
      });

      res.json({ verified: true, ...settled });
    } catch (err) {
      const msg = (err as Error).message;
      if (msg === 'DUPLICATE_PAYMENT_ID') {
        res.status(409).json({ error: 'Duplicate payment reference detected' });
        return;
      }
      throw err;
    }
  }
);

router.post('/razorpay/webhook', async (req, res) => {
  const sig = req.headers['x-razorpay-signature'] as string | undefined;
  const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody || JSON.stringify(req.body);

  if (!sig || !verifyRazorpayWebhookSignature(rawBody, sig)) {
    res.status(400).json({ error: 'Invalid Razorpay webhook signature' });
    return;
  }

  const event = req.body as {
    event?: string;
    payload?: {
      payment?: {
        entity?: {
          id?: string;
          order_id?: string;
          method?: string;
          error_description?: string;
          error_reason?: string;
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
  };

  if (event.event === 'payment.captured' && event.payload?.payment?.entity) {
    const entity = event.payload.payment.entity;
    if (entity.order_id && entity.id) {
      await finalizeVerifiedRazorpayTx({
        orderId: entity.order_id,
        paymentId: entity.id,
        signature: sig,
        methodDetail: entity.method || 'Webhook Capture',
        recordedByName: 'Razorpay Webhook',
        ipAddress: req.ip,
      });
    }
  } else if (event.event === 'payment.failed' && event.payload?.payment?.entity) {
    const entity = event.payload.payment.entity;
    if (entity.order_id) {
      const gatewayTx = await prisma.paymentTransaction.findUnique({
        where: { gatewayOrderId: entity.order_id },
        include: { student: true },
      });
      if (gatewayTx && gatewayTx.status !== PaymentRecordStatus.VERIFIED) {
        const reason = entity.error_description || entity.error_reason || 'Payment failed at gateway';
        await prisma.paymentTransaction.update({
          where: { id: gatewayTx.id },
          data: {
            status: PaymentRecordStatus.FAILED,
            gatewayPaymentId: entity.id ?? gatewayTx.gatewayPaymentId,
            failureReason: reason,
            rawPayload: req.body as object,
          },
        });
        await notifyStudentAndParents({
          studentId: gatewayTx.studentId,
          type: NotificationType.PAYMENT_FAILED,
          title: `Online Payment Failed — ${gatewayTx.student.fullName}`,
          message: `Online fee payment of INR ${Number(gatewayTx.amount).toLocaleString('en-IN')} failed (${reason}). You may retry safely.`,
          dedupeKeyBase: `payfail:${gatewayTx.id}:${entity.id || 'failed'}`,
          includeAdmins: true,
        });
      }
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

  res.json({ status: 'ok' });
});

export default router;
