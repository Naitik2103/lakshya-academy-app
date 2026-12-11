import {
  NotificationType,
  PaymentLinkStatus,
  PaymentMethod,
  PaymentRecordStatus,
  Prisma,
} from '@prisma/client';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { amountToIndianWords } from '../utils/numberToWords.js';
import { recordAuditLog } from './auditLog.js';
import { recalculateAssignmentTx, roundMoney } from './feeCalculator.js';
import { notifyStudentAndParents } from './notificationService.js';
import { ensureActivePaymentLinkForAssignment } from './paymentLinkService.js';
import {
  closeRazorpayQrCodeBestEffort,
  createRazorpayOrder,
  generateQrDataUrl,
  generateRazorpaySignature,
  getRazorpayRuntimeInfo,
  RazorpayConfigurationError,
  recoverOrderPaymentsFromGateway,
  verifyRazorpayPaymentAtGateway,
  verifyRazorpaySignature,
} from './razorpayService.js';
import { nextReceiptNumber } from './sequenceService.js';

export type PaymentOptionType = 'FULL' | 'PARTIAL';

export class PaymentWorkflowError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function razorpayQrMarkerId(qrCodeId: string): string {
  return `rzp_qr_${qrCodeId}`;
}

export function extractQrMetadataFromRawPayload(rawPayload: unknown): {
  qrCodeId: string | null;
  qrImageUrl: string | null;
  qrExpiresAt: string | null;
} {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    return { qrCodeId: null, qrImageUrl: null, qrExpiresAt: null };
  }
  const obj = rawPayload as Record<string, unknown>;
  return {
    qrCodeId: typeof obj.qrCodeId === 'string' && obj.qrCodeId ? obj.qrCodeId : null,
    qrImageUrl: typeof obj.qrImageUrl === 'string' && obj.qrImageUrl ? obj.qrImageUrl : null,
    qrExpiresAt: typeof obj.qrExpiresAt === 'string' && obj.qrExpiresAt ? obj.qrExpiresAt : null,
  };
}

export async function resolveGatewayOrderIdByQrCodeId(qrCodeId: string): Promise<{
  gatewayOrderId: string;
  studentId?: string;
  feeAssignmentId?: string;
  amountPaise?: number;
} | null> {
  if (!qrCodeId) return null;
  const marker = await prisma.activityLog.findUnique({
    where: { id: razorpayQrMarkerId(qrCodeId) },
    select: { entityId: true, metadata: true },
  });
  if (!marker?.entityId) return null;
  const meta =
    marker.metadata && typeof marker.metadata === 'object' && !Array.isArray(marker.metadata)
      ? (marker.metadata as Record<string, unknown>)
      : {};
  return {
    gatewayOrderId: marker.entityId,
    studentId: typeof meta.studentId === 'string' ? meta.studentId : undefined,
    feeAssignmentId: typeof meta.feeAssignmentId === 'string' ? meta.feeAssignmentId : undefined,
    amountPaise: typeof meta.amountPaise === 'number' ? meta.amountPaise : undefined,
  };
}

export async function createServerRazorpayOrder(params: {
  studentId: string;
  feeAssignmentId: string;
  paymentOption?: PaymentOptionType;
  requestedAmount?: number;
  preferredMethod?: string;
  idempotencyKey?: string;
  initiatedByUserId?: string;
  initiatorName: string;
  paymentLinkId?: string;
  ipAddress?: string;
}) {
  if (params.idempotencyKey) {
    const existing = await prisma.paymentTransaction.findUnique({
      where: { idempotencyKey: params.idempotencyKey },
      include: {
        student: {
          include: { course: true, batch: true, academicYear: true, branch: true },
        },
        feePayment: { include: { receipt: true } },
      },
    });
    if (existing) {
      if (existing.studentId !== params.studentId) {
        throw new PaymentWorkflowError(403, 'IDEMPOTENCY_CONFLICT', 'Order key belongs to another student');
      }
      if (
        existing.status === PaymentRecordStatus.PENDING_VERIFICATION ||
        existing.status === PaymentRecordStatus.VERIFIED
      ) {
        let runtime;
        try {
          runtime = getRazorpayRuntimeInfo();
        } catch (err) {
          if (err instanceof RazorpayConfigurationError) {
            throw new PaymentWorkflowError(503, err.code, err.message);
          }
          throw err;
        }
        const amountInr = Number(existing.amount);
        const amountPaise = Math.round(amountInr * 100);
        const qrMeta = extractQrMetadataFromRawPayload(existing.rawPayload);
        const qrPayload =
          runtime.gatewayMode === 'sandbox_simulation'
            ? `upi://pay?pa=lakshyaacademy@okicici&pn=Lakshya%20Academy&tr=${existing.gatewayOrderId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}&am=${amountInr.toFixed(2)}&cu=INR`
            : null;
        const qrDataUrl = qrPayload ? await generateQrDataUrl(qrPayload) : null;

        return {
          idempotentReplay: true,
          transactionId: existing.id,
          orderId: existing.gatewayOrderId,
          amountPaise,
          amountInr,
          currency: existing.currency,
          keyId: runtime.keyId,
          mode: runtime.mode,
          gatewayMode: runtime.gatewayMode,
          status: existing.status,
          qrPayload,
          qrDataUrl,
          qrCodeId: qrMeta.qrCodeId,
          qrImageUrl: qrMeta.qrImageUrl,
          qrExpiresAt: qrMeta.qrExpiresAt,
          qrFallbackToCheckout: false,
          receipt: existing.feePayment?.receipt ?? null,
          studentName: existing.student.fullName,
          studentCode: existing.student.studentCode,
          studentEmail: existing.student.email,
          studentMobile: existing.student.mobile,
          batchName: existing.student.batch.name,
          courseName: existing.student.course.name,
          academicYear: existing.student.academicYear.name,
        };
      }
    }
  }

  // Always recalculate assignment balance authoritatively on backend from verified payments
  const { assignment, authoritativeRemaining } = await prisma.$transaction(async (tx) => {
    const found = await tx.studentFeeAssignment.findUnique({
      where: { id: params.feeAssignmentId },
      include: {
        student: {
          include: { course: true, batch: true, academicYear: true, branch: true },
        },
      },
    });
    if (!found || found.studentId !== params.studentId) {
      throw new PaymentWorkflowError(404, 'ASSIGNMENT_NOT_FOUND', 'Fee assignment not found for this student');
    }
    const recalculated = await recalculateAssignmentTx(tx, found.id);
    return {
      assignment: { ...found, ...recalculated, student: found.student },
      authoritativeRemaining: roundMoney(Number(recalculated.remainingAmount)),
    };
  });

  if (authoritativeRemaining <= 0) {
    throw new PaymentWorkflowError(400, 'ALREADY_PAID', 'No pending fee balance remaining on this ledger');
  }

  let authoritativeAmountInr: number;
  if (params.paymentOption === 'PARTIAL') {
    const reqAmt = roundMoney(Number(params.requestedAmount ?? 0));
    if (!Number.isFinite(reqAmt) || reqAmt < 1) {
      throw new PaymentWorkflowError(400, 'INVALID_AMOUNT', 'Partial payment amount must be at least INR 1');
    }
    if (reqAmt > authoritativeRemaining) {
      throw new PaymentWorkflowError(
        400,
        'AMOUNT_EXCEEDS_PENDING',
        `Requested amount (INR ${reqAmt}) exceeds server-verified pending balance (INR ${authoritativeRemaining})`
      );
    }
    authoritativeAmountInr = reqAmt;
  } else if (params.paymentOption === 'FULL' || params.requestedAmount === undefined) {
    authoritativeAmountInr = authoritativeRemaining;
  } else {
    const reqAmt = roundMoney(Number(params.requestedAmount));
    if (!Number.isFinite(reqAmt) || reqAmt < 1) {
      throw new PaymentWorkflowError(400, 'INVALID_AMOUNT', 'Payment amount must be at least INR 1');
    }
    if (reqAmt > authoritativeRemaining) {
      throw new PaymentWorkflowError(
        400,
        'AMOUNT_EXCEEDS_PENDING',
        `Requested amount (INR ${reqAmt}) exceeds server-verified pending balance (INR ${authoritativeRemaining})`
      );
    }
    authoritativeAmountInr = reqAmt;
  }

  let order;
  try {
    order = await createRazorpayOrder({
      amountInr: authoritativeAmountInr,
      receiptRef: `rcpt_${assignment.student.studentCode}_${Date.now()}`,
      studentCode: assignment.student.studentCode,
      preferredMethod: params.preferredMethod,
      description: `${assignment.title} (${assignment.student.studentCode})`,
      notes: {
        studentId: assignment.studentId,
        studentCode: assignment.student.studentCode,
        feeAssignmentId: assignment.id,
        ...(params.paymentLinkId ? { paymentLinkId: params.paymentLinkId } : {}),
      },
    });
  } catch (err) {
    if (err instanceof RazorpayConfigurationError) {
      throw new PaymentWorkflowError(503, err.code, err.message);
    }
    throw err;
  }

  const qrRawMetadata =
    order.qrCodeId || params.paymentLinkId
      ? {
          ...(order.qrCodeId
            ? {
                qrCodeId: order.qrCodeId,
                qrImageUrl: order.qrImageUrl ?? null,
                qrExpiresAt: order.qrExpiresAt ?? null,
              }
            : {}),
          ...(params.paymentLinkId ? { paymentLinkId: params.paymentLinkId } : {}),
        }
      : undefined;

  const txRecord = await prisma.$transaction(async (tx) => {
    const createdTx = await tx.paymentTransaction.create({
      data: {
        studentId: assignment.studentId,
        feeAssignmentId: assignment.id,
        branchId: assignment.student.branchId,
        initiatedByUserId: params.initiatedByUserId ?? null,
        gateway: 'RAZORPAY',
        gatewayOrderId: order.orderId,
        idempotencyKey: params.idempotencyKey ?? null,
        amount: authoritativeAmountInr,
        currency: order.currency,
        status: PaymentRecordStatus.PENDING_VERIFICATION,
        methodDetail: params.preferredMethod || 'Razorpay Checkout',
        ...(qrRawMetadata ? { rawPayload: qrRawMetadata } : {}),
      },
    });

    if (order.qrCodeId) {
      await tx.activityLog.create({
        data: {
          id: razorpayQrMarkerId(order.qrCodeId),
          userId: params.initiatedByUserId ?? null,
          userName: params.initiatorName,
          branchId: assignment.student.branchId,
          action: 'RAZORPAY_QR_CREATED',
          entityType: 'RazorpayQrCode',
          entityId: order.orderId,
          description: `Generated Razorpay dynamic UPI QR ${order.qrCodeId} for order ${order.orderId}`,
          metadata: {
            qrCodeId: order.qrCodeId,
            gatewayOrderId: order.orderId,
            studentId: assignment.studentId,
            feeAssignmentId: assignment.id,
            amountPaise: order.amountPaise,
            qrImageUrl: order.qrImageUrl ?? null,
            qrExpiresAt: order.qrExpiresAt ?? null,
          },
          ipAddress: params.ipAddress ?? null,
        },
      });
    }

    return createdTx;
  });

  await recordAuditLog({
    userId: params.initiatedByUserId ?? null,
    userName: params.initiatorName,
    branchId: assignment.student.branchId,
    action: 'RAZORPAY_ORDER_CREATED',
    entityType: 'PaymentTransaction',
    entityId: txRecord.id,
    description: `Created Razorpay order ${order.orderId} for INR ${authoritativeAmountInr} (${assignment.student.studentCode})`,
    metadata: {
      orderId: order.orderId,
      qrCodeId: order.qrCodeId ?? null,
      amount: authoritativeAmountInr,
      gatewayMode: order.gatewayMode,
      paymentOption: params.paymentOption || (authoritativeAmountInr < authoritativeRemaining ? 'PARTIAL' : 'FULL'),
    },
    ipAddress: params.ipAddress,
  });

  const allowSandboxTestHints =
    order.gatewayMode === 'sandbox_simulation' && env.razorpayMode === 'test' && env.nodeEnv !== 'production';

  const testSimulation = allowSandboxTestHints
    ? (() => {
        const testPayId = `pay_test_${order.orderId.replace('order_test_', '')}`;
        return {
          simulatedPaymentId: testPayId,
          simulatedSignature: generateRazorpaySignature(order.orderId, testPayId),
        };
      })()
    : undefined;

  return {
    idempotentReplay: false,
    transactionId: txRecord.id,
    orderId: order.orderId,
    amountPaise: order.amountPaise,
    amountInr: authoritativeAmountInr,
    currency: order.currency,
    keyId: order.keyId,
    mode: order.mode,
    gatewayMode: order.gatewayMode,
    status: txRecord.status,
    qrPayload: order.qrPayload ?? null,
    qrDataUrl: order.qrDataUrl ?? null,
    qrCodeId: order.qrCodeId ?? null,
    qrImageUrl: order.qrImageUrl ?? null,
    qrExpiresAt: order.qrExpiresAt ?? null,
    qrFallbackToCheckout: Boolean(order.qrFallbackToCheckout),
    studentName: assignment.student.fullName,
    studentCode: assignment.student.studentCode,
    studentEmail: assignment.student.email,
    studentMobile: assignment.student.mobile,
    batchName: assignment.student.batch.name,
    courseName: assignment.student.course.name,
    academicYear: assignment.student.academicYear.name,
    totalFees: Number(assignment.totalPayable),
    previouslyPaid: Number(assignment.paidAmount),
    pendingFees: authoritativeRemaining,
    testSimulation,
  };
}

export async function finalizeVerifiedRazorpayTx(params: {
  orderId: string;
  paymentId: string;
  signature?: string;
  methodDetail?: string;
  verificationSource:
    | 'CHECKOUT_CALLBACK'
    | 'WEBHOOK'
    | 'GATEWAY_RECOVERY'
    | 'TEST_SIMULATION'
    | 'PAYMENT_LINK';
  recordedByUserId?: string;
  recordedByName: string;
  rawPayload?: Prisma.InputJsonValue;
  paymentLinkId?: string;
  ipAddress?: string;
}) {
  try {
    const settled = await prisma.$transaction(async (tx) => {
      // Lock transaction row to serialize concurrent callback + webhook + recovery requests
      await tx.$queryRaw`SELECT id FROM payment_transactions WHERE "gatewayOrderId" = ${params.orderId} FOR UPDATE`;

      const gatewayTx = await tx.paymentTransaction.findUnique({
        where: { gatewayOrderId: params.orderId },
        include: {
          student: {
            include: { course: true, academicClass: true, batch: true, academicYear: true },
          },
        },
      });

      if (!gatewayTx) {
        throw new PaymentWorkflowError(404, 'ORDER_NOT_FOUND', 'Razorpay payment order not found');
      }

      if (gatewayTx.status === PaymentRecordStatus.VERIFIED && gatewayTx.feePaymentId) {
        const [existingReceipt, existingPayment, currentAssignment] = await Promise.all([
          tx.receipt.findUnique({ where: { feePaymentId: gatewayTx.feePaymentId } }),
          tx.feePayment.findUnique({ where: { id: gatewayTx.feePaymentId } }),
          gatewayTx.feeAssignmentId
            ? tx.studentFeeAssignment.findUnique({ where: { id: gatewayTx.feeAssignmentId } })
            : Promise.resolve(null),
        ]);
        return {
          alreadyProcessed: true,
          transaction: gatewayTx,
          payment: existingPayment,
          receipt: existingReceipt,
          assignment: currentAssignment,
        };
      }

      const existingPayId = await tx.paymentTransaction.findUnique({
        where: { gatewayPaymentId: params.paymentId },
      });
      if (existingPayId && existingPayId.id !== gatewayTx.id) {
        throw new PaymentWorkflowError(409, 'DUPLICATE_PAYMENT_ID', 'Duplicate Razorpay payment ID detected');
      }

      if (!gatewayTx.feeAssignmentId) {
        throw new PaymentWorkflowError(400, 'MISSING_ASSIGNMENT', 'Missing fee assignment reference');
      }

      const assignmentBefore = await recalculateAssignmentTx(tx, gatewayTx.feeAssignmentId);
      const previousBalance = Number(assignmentBefore.remainingAmount);
      const previouslyPaid = Number(assignmentBefore.paidAmount);
      const amountNum = Number(gatewayTx.amount);

      if (amountNum > previousBalance + 0.01) {
        throw new PaymentWorkflowError(
          409,
          'BALANCE_ALREADY_SETTLED',
          `Pending balance (INR ${previousBalance}) is lower than captured order amount (INR ${amountNum})`
        );
      }

      const paymentDate = new Date();
      const feePayment = await tx.feePayment.create({
        data: {
          studentId: gatewayTx.studentId,
          feeAssignmentId: gatewayTx.feeAssignmentId,
          branchId: gatewayTx.branchId,
          amount: gatewayTx.amount,
          paymentDate,
          paymentMethod: PaymentMethod.ONLINE_GATEWAY,
          referenceNumber: params.paymentId,
          idempotencyKey: `rzp:${params.paymentId}`,
          status: PaymentRecordStatus.VERIFIED,
          notes: `Razorpay Verified (${params.methodDetail || gatewayTx.methodDetail || 'Online Gateway'})`,
          recordedByUserId: params.recordedByUserId ?? gatewayTx.initiatedByUserId ?? null,
        },
      });

      const updatedTx = await tx.paymentTransaction.update({
        where: { id: gatewayTx.id },
        data: {
          feePaymentId: feePayment.id,
          gatewayPaymentId: params.paymentId,
          gatewaySignature: params.signature ?? gatewayTx.gatewaySignature,
          methodDetail: params.methodDetail || gatewayTx.methodDetail || 'Online Gateway',
          verificationSource: params.verificationSource,
          status: PaymentRecordStatus.VERIFIED,
          failureReason: null,
          cancelledAt: null,
          ...(params.rawPayload ? { rawPayload: params.rawPayload } : {}),
          verifiedAt: paymentDate,
        },
      });

      const updatedAssignment = await recalculateAssignmentTx(tx, gatewayTx.feeAssignmentId);
      const receiptNumber = await nextReceiptNumber(tx, {
        branchId: gatewayTx.branchId,
        academicYearId: assignmentBefore.academicYearId,
        paymentDate,
      });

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
          paymentDate,
          issuedBy: params.recordedByName,
        },
      });

      const rawMetaObj =
        gatewayTx.rawPayload && typeof gatewayTx.rawPayload === 'object' && !Array.isArray(gatewayTx.rawPayload)
          ? (gatewayTx.rawPayload as Record<string, unknown>)
          : {};
      const resolvedPaymentLinkId =
        params.paymentLinkId ||
        (typeof rawMetaObj.paymentLinkId === 'string' ? rawMetaObj.paymentLinkId : undefined);

      if (resolvedPaymentLinkId && Number(updatedAssignment.remainingAmount) <= 0) {
        await tx.paymentLink.updateMany({
          where: { id: resolvedPaymentLinkId, status: PaymentLinkStatus.ACTIVE },
          data: { status: PaymentLinkStatus.USED, usedAt: paymentDate },
        });
      }

      await notifyStudentAndParents(
        {
          studentId: gatewayTx.studentId,
          type: NotificationType.PAYMENT_SUCCESS,
          title: 'Online Payment Confirmed',
          message: `Payment of INR ${amountNum.toLocaleString('en-IN')} verified via ${params.methodDetail || 'Razorpay'}. Receipt ${receiptNumber} issued.`,
          dedupeKeyBase: `pay:${feePayment.id}`,
          includeAdmins: true,
          metadata: { receiptId: receipt.id, receiptNumber, orderId: params.orderId },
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
          description: `Verified Razorpay payment ${params.paymentId} of INR ${amountNum} for ${gatewayTx.student.fullName} (${params.verificationSource})`,
          metadata: {
            orderId: params.orderId,
            paymentId: params.paymentId,
            receiptNumber,
            source: params.verificationSource,
          },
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

    if (
      !settled.alreadyProcessed &&
      settled.payment &&
      settled.assignment &&
      Number(settled.assignment.remainingAmount) > 0
    ) {
      try {
        const ensured = await ensureActivePaymentLinkForAssignment({
          studentId: settled.payment.studentId,
          feeAssignmentId: settled.assignment.id,
          branchId: settled.payment.branchId,
        });
        await prisma.notification.updateMany({
          where: { dedupeKey: { startsWith: `pay:${settled.payment.id}:` } },
          data: {
            metadata: {
              receiptId: settled.receipt?.id,
              receiptNumber: settled.receipt?.receiptNumber,
              orderId: params.orderId,
              paymentPortalUrl: ensured.portalUrl,
              paymentDeepLinkUrl: ensured.deepLinkUrl,
              hasQrCode: Boolean(ensured.qrDataUrl),
            },
          },
        });
      } catch {
        // Non-fatal: payment & receipt are already persisted atomically
      }
    }

    return settled;
  } catch (err) {
    // Handle rare race where unique constraint fired simultaneously before lock or retry
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const settled = await prisma.paymentTransaction.findUnique({
        where: { gatewayOrderId: params.orderId },
        include: { feePayment: { include: { receipt: true } } },
      });
      if (settled?.status === PaymentRecordStatus.VERIFIED && settled.feePayment) {
        const currentAssignment = settled.feeAssignmentId
          ? await prisma.studentFeeAssignment.findUnique({ where: { id: settled.feeAssignmentId } })
          : null;
        return {
          alreadyProcessed: true,
          transaction: settled,
          payment: settled.feePayment,
          receipt: settled.feePayment.receipt,
          assignment: currentAssignment,
        };
      }
    }
    throw err;
  }
}

export async function verifyAndFinalizeCheckoutCallback(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  methodDetail?: string;
  recordedByUserId?: string;
  recordedByName: string;
  verificationSource?: 'CHECKOUT_CALLBACK' | 'TEST_SIMULATION' | 'PAYMENT_LINK';
  paymentLinkId?: string;
  ipAddress?: string;
}) {
  const isValidSig = verifyRazorpaySignature({
    orderId: params.orderId,
    paymentId: params.paymentId,
    signature: params.signature,
  });

  if (!isValidSig) {
    throw new PaymentWorkflowError(
      400,
      'INVALID_SIGNATURE',
      'Payment signature verification failed. Transaction rejected.'
    );
  }

  const txRecord = await prisma.paymentTransaction.findUnique({
    where: { gatewayOrderId: params.orderId },
  });
  if (!txRecord) {
    throw new PaymentWorkflowError(404, 'ORDER_NOT_FOUND', 'Order not found');
  }

  if (txRecord.status === PaymentRecordStatus.VERIFIED && txRecord.feePaymentId) {
    return finalizeVerifiedRazorpayTx({
      orderId: params.orderId,
      paymentId: txRecord.gatewayPaymentId || params.paymentId,
      signature: params.signature,
      methodDetail: params.methodDetail,
      verificationSource: params.verificationSource || 'CHECKOUT_CALLBACK',
      recordedByUserId: params.recordedByUserId,
      recordedByName: params.recordedByName,
      paymentLinkId: params.paymentLinkId,
      ipAddress: params.ipAddress,
    });
  }

  const expectedAmountPaise = Math.round(Number(txRecord.amount) * 100);
  const gatewayCheck = await verifyRazorpayPaymentAtGateway({
    orderId: params.orderId,
    paymentId: params.paymentId,
    expectedAmountPaise,
  });

  if (gatewayCheck.status === 'failed') {
    await markRazorpayOrderFailed({
      orderId: params.orderId,
      paymentId: params.paymentId,
      reason: gatewayCheck.failureReason || 'Payment verification failed at Razorpay gateway',
      rawPayload: gatewayCheck.rawPayload as Prisma.InputJsonValue | undefined,
    });
    throw new PaymentWorkflowError(
      400,
      'GATEWAY_VERIFICATION_FAILED',
      gatewayCheck.failureReason || 'Gateway did not capture this payment'
    );
  }

  if (gatewayCheck.status === 'pending') {
    return {
      verified: false,
      pending: true,
      alreadyProcessed: false,
      transaction: txRecord,
      payment: null,
      receipt: null,
      assignment: null,
    };
  }

  const settled = await finalizeVerifiedRazorpayTx({
    orderId: params.orderId,
    paymentId: params.paymentId,
    signature: params.signature,
    methodDetail: gatewayCheck.methodDetail || params.methodDetail,
    verificationSource: params.verificationSource || 'CHECKOUT_CALLBACK',
    recordedByUserId: params.recordedByUserId,
    recordedByName: params.recordedByName,
    rawPayload: gatewayCheck.rawPayload as Prisma.InputJsonValue | undefined,
    paymentLinkId: params.paymentLinkId,
    ipAddress: params.ipAddress,
  });

  return { verified: true, pending: false, ...settled };
}

export async function markRazorpayOrderFailed(params: {
  orderId: string;
  paymentId?: string;
  reason?: string;
  rawPayload?: Prisma.InputJsonValue;
  ipAddress?: string;
}) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM payment_transactions WHERE "gatewayOrderId" = ${params.orderId} FOR UPDATE`;
    const gatewayTx = await tx.paymentTransaction.findUnique({
      where: { gatewayOrderId: params.orderId },
      include: { student: true },
    });

    if (!gatewayTx) {
      throw new PaymentWorkflowError(404, 'ORDER_NOT_FOUND', 'Payment order not found');
    }

    // Never downgrade an already verified payment
    if (gatewayTx.status === PaymentRecordStatus.VERIFIED) {
      return { alreadyVerified: true, transaction: gatewayTx };
    }

    const reason = params.reason || 'Payment failed at gateway';
    let safePaymentId = gatewayTx.gatewayPaymentId;
    if (params.paymentId) {
      const collision = await tx.paymentTransaction.findUnique({
        where: { gatewayPaymentId: params.paymentId },
      });
      if (!collision || collision.id === gatewayTx.id) {
        safePaymentId = params.paymentId;
      }
    }

    const updated = await tx.paymentTransaction.update({
      where: { id: gatewayTx.id },
      data: {
        status: PaymentRecordStatus.FAILED,
        gatewayPaymentId: safePaymentId,
        failureReason: reason,
        ...(params.rawPayload ? { rawPayload: params.rawPayload } : {}),
      },
    });

    await notifyStudentAndParents(
      {
        studentId: gatewayTx.studentId,
        type: NotificationType.PAYMENT_FAILED,
        title: `Online Payment Failed — ${gatewayTx.student.fullName}`,
        message: `Online fee payment of INR ${Number(gatewayTx.amount).toLocaleString('en-IN')} failed (${reason}). You may retry safely.`,
        dedupeKeyBase: `payfail:${gatewayTx.id}:${params.paymentId || 'failed'}`,
        includeAdmins: true,
      },
      tx
    );

    await recordAuditLog(
      {
        branchId: gatewayTx.branchId,
        action: 'RAZORPAY_PAYMENT_FAILED',
        entityType: 'PaymentTransaction',
        entityId: gatewayTx.id,
        description: `Razorpay order ${params.orderId} failed for ${gatewayTx.student.studentCode}: ${reason}`,
        ipAddress: params.ipAddress,
      },
      tx
    );

    return { alreadyVerified: false, transaction: updated };
  });
}

export async function markRazorpayOrderCancelled(params: {
  orderId: string;
  reason?: string;
  userId?: string;
  userName?: string;
  ipAddress?: string;
}) {
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM payment_transactions WHERE "gatewayOrderId" = ${params.orderId} FOR UPDATE`;
    const gatewayTx = await tx.paymentTransaction.findUnique({
      where: { gatewayOrderId: params.orderId },
      include: { student: true },
    });

    if (!gatewayTx) {
      throw new PaymentWorkflowError(404, 'ORDER_NOT_FOUND', 'Payment order not found');
    }

    if (gatewayTx.status === PaymentRecordStatus.VERIFIED) {
      return { alreadyVerified: true, transaction: gatewayTx };
    }

    if (gatewayTx.status === PaymentRecordStatus.FAILED) {
      return { alreadyVerified: false, transaction: gatewayTx };
    }

    const updated = await tx.paymentTransaction.update({
      where: { id: gatewayTx.id },
      data: {
        status: PaymentRecordStatus.CANCELLED,
        cancelledAt: new Date(),
        failureReason: params.reason || 'Checkout cancelled by user before payment completion',
      },
    });

    await recordAuditLog(
      {
        userId: params.userId ?? null,
        userName: params.userName ?? gatewayTx.student.fullName,
        branchId: gatewayTx.branchId,
        action: 'RAZORPAY_PAYMENT_CANCELLED',
        entityType: 'PaymentTransaction',
        entityId: gatewayTx.id,
        description: `Razorpay checkout cancelled for order ${params.orderId} (${gatewayTx.student.studentCode})`,
        ipAddress: params.ipAddress,
      },
      tx
    );

    return { alreadyVerified: false, transaction: updated };
  });

  if (!result.alreadyVerified && result.transaction.status === PaymentRecordStatus.CANCELLED) {
    const qrMeta = extractQrMetadataFromRawPayload(result.transaction.rawPayload);
    if (qrMeta.qrCodeId) {
      await closeRazorpayQrCodeBestEffort(qrMeta.qrCodeId);
    }
  }

  return result;
}

export async function getAndSyncOrderStatus(orderId: string) {
  let txRecord = await prisma.paymentTransaction.findUnique({
    where: { gatewayOrderId: orderId },
    include: {
      student: {
        include: { batch: true, course: true, academicYear: true },
      },
      feePayment: {
        include: { receipt: true },
      },
    },
  });

  if (!txRecord) {
    throw new PaymentWorkflowError(404, 'ORDER_NOT_FOUND', 'Payment order not found');
  }

  const qrMeta = extractQrMetadataFromRawPayload(txRecord.rawPayload);

  // Recover interrupted/delayed payments from Razorpay API when keys are live/real test API
  if (txRecord.status === PaymentRecordStatus.PENDING_VERIFICATION) {
    let recovery;
    try {
      recovery = await recoverOrderPaymentsFromGateway({
        orderId,
        expectedAmountPaise: Math.round(Number(txRecord.amount) * 100),
        qrCodeId: qrMeta.qrCodeId,
      });
    } catch (err) {
      if (err instanceof RazorpayConfigurationError) {
        throw new PaymentWorkflowError(503, err.code, err.message);
      }
      throw err;
    }

    if (recovery.status === 'captured' && recovery.paymentId) {
      await finalizeVerifiedRazorpayTx({
        orderId,
        paymentId: recovery.paymentId,
        methodDetail: recovery.methodDetail || 'Razorpay Recovery',
        verificationSource: 'GATEWAY_RECOVERY',
        recordedByName: 'Razorpay Status Recovery',
        rawPayload: recovery.rawPayload as Prisma.InputJsonValue | undefined,
      });
      txRecord = (await prisma.paymentTransaction.findUnique({
        where: { gatewayOrderId: orderId },
        include: {
          student: { include: { batch: true, course: true, academicYear: true } },
          feePayment: { include: { receipt: true } },
        },
      }))!;
    } else if (recovery.status === 'failed' || recovery.status === 'expired') {
      await markRazorpayOrderFailed({
        orderId,
        paymentId: recovery.paymentId,
        reason: recovery.failureReason,
        rawPayload: recovery.rawPayload as Prisma.InputJsonValue | undefined,
      });
      txRecord = (await prisma.paymentTransaction.findUnique({
        where: { gatewayOrderId: orderId },
        include: {
          student: { include: { batch: true, course: true, academicYear: true } },
          feePayment: { include: { receipt: true } },
        },
      }))!;
    } else if (
      qrMeta.qrExpiresAt &&
      Number.isFinite(Date.parse(qrMeta.qrExpiresAt)) &&
      Date.parse(qrMeta.qrExpiresAt) <= Date.now()
    ) {
      await markRazorpayOrderFailed({
        orderId,
        reason: 'Razorpay UPI QR code expired before payment completion.',
      });
      if (qrMeta.qrCodeId) {
        await closeRazorpayQrCodeBestEffort(qrMeta.qrCodeId);
      }
      txRecord = (await prisma.paymentTransaction.findUnique({
        where: { gatewayOrderId: orderId },
        include: {
          student: { include: { batch: true, course: true, academicYear: true } },
          feePayment: { include: { receipt: true } },
        },
      }))!;
    }
  }

  const assignment = txRecord.feeAssignmentId
    ? await prisma.studentFeeAssignment.findUnique({ where: { id: txRecord.feeAssignmentId } })
    : null;

  let runtime;
  try {
    runtime = getRazorpayRuntimeInfo();
  } catch (err) {
    if (err instanceof RazorpayConfigurationError) {
      throw new PaymentWorkflowError(503, err.code, err.message);
    }
    throw err;
  }

  const isExpired =
    txRecord.status === PaymentRecordStatus.FAILED &&
    Boolean(txRecord.failureReason?.toLowerCase().includes('expired'));

  return {
    orderId: txRecord.gatewayOrderId,
    paymentId: txRecord.gatewayPaymentId,
    amount: Number(txRecord.amount),
    currency: txRecord.currency,
    status: txRecord.status,
    isExpired,
    methodDetail: txRecord.methodDetail,
    verificationSource: txRecord.verificationSource,
    failureReason: txRecord.failureReason,
    verifiedAt: txRecord.verifiedAt,
    cancelledAt: txRecord.cancelledAt,
    qrCodeId: qrMeta.qrCodeId,
    qrImageUrl: qrMeta.qrImageUrl,
    qrExpiresAt: qrMeta.qrExpiresAt,
    gatewayMode: runtime.gatewayMode,
    mode: runtime.mode,
    student: {
      id: txRecord.student.id,
      studentCode: txRecord.student.studentCode,
      fullName: txRecord.student.fullName,
      batchName: txRecord.student.batch.name,
      courseName: txRecord.student.course.name,
      academicYear: txRecord.student.academicYear.name,
    },
    assignment: assignment
      ? {
          id: assignment.id,
          title: assignment.title,
          totalPayable: Number(assignment.totalPayable),
          paidAmount: Number(assignment.paidAmount),
          remainingAmount: Number(assignment.remainingAmount),
          status: assignment.status,
        }
      : null,
    receipt: txRecord.feePayment?.receipt ?? null,
  };
}
