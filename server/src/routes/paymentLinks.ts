import crypto from 'crypto';
import { PaymentLinkStatus, RoleType } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { authRateLimiter } from '../middleware/rateLimiter.js';
import { canAccessStudent, requireRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditLog } from '../services/auditLog.js';
import {
  buildPaymentCommunicationMessage,
  buildPaymentLinkUrls,
  decryptLinkToken,
  encryptLinkToken,
  generateQrPngBuffer,
  hashLinkToken,
  resolveRequestBaseUrl,
} from '../services/paymentLinkService.js';
import { getAcademySettingsOrDefault } from '../services/pdfDesignSystem.js';
import {
  generateQrDataUrl,
  generateRazorpayWebhookSignature,
  verifyRazorpayWebhookSignature,
} from '../services/razorpayService.js';
import {
  createServerRazorpayOrder,
  getAndSyncOrderStatus,
  markRazorpayOrderCancelled,
  markRazorpayOrderFailed,
  PaymentWorkflowError,
  verifyAndFinalizeCheckoutCallback,
} from '../services/razorpayWorkflow.js';
import { buildReceiptPdfBuffer } from '../services/receiptPdf.js';
import { createRouter } from '../utils/createRouter.js';
import { processRazorpayWebhookEvent, signHostedCheckoutToken } from './payments.js';

const router = createRouter();

const createLinkSchema = z.object({
  studentId: z.string().min(1),
  feeAssignmentId: z.string().min(1),
  suggestedAmount: z.coerce.number().positive().optional(),
  allowPartial: z.boolean().default(true),
  expiresInHours: z.coerce.number().int().min(1).max(720).default(72),
  portalBaseUrl: z.string().url().optional(),
});

const requestOtpSchema = z.object({
  identifier: z.string().min(3, 'Enter your Student ID, mobile number, or email'),
});

const verifyOtpSchema = z.object({
  otp: z.string().regex(/^\d{6}$/, 'Enter the 6-digit OTP'),
});

const linkOrderSchema = z.object({
  paymentOption: z.enum(['FULL', 'PARTIAL']).optional(),
  amount: z.coerce.number().positive().optional(),
  preferredMethod: z.string().max(60).optional(),
  idempotencyKey: z.string().min(8).max(120).optional(),
});

const linkVerifySchema = z.object({
  orderId: z.string().min(1),
  paymentId: z.string().min(1),
  signature: z.string().min(1),
  methodDetail: z.string().max(80).optional(),
});

const linkOrderActionSchema = z.object({
  orderId: z.string().min(1),
  paymentId: z.string().optional(),
  reason: z.string().max(240).optional(),
});

const linkDelaySchema = z.object({
  orderId: z.string().min(1),
  delayMs: z.coerce.number().int().min(500).max(15000).default(4000),
});

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function maskContact(mobile?: string | null, email?: string | null): string {
  if (mobile && mobile.length >= 6) {
    return `${mobile.slice(0, 2)}******${mobile.slice(-2)}`;
  }
  if (email && email.includes('@')) {
    const [u, d] = email.split('@');
    return `${u.slice(0, 2)}***@${d}`;
  }
  return 'registered contact';
}

interface PaymentLinkSessionClaims {
  scope: 'PAYMENT_LINK';
  linkId: string;
  studentId: string;
  feeAssignmentId: string;
}

function signPaymentLinkSession(claims: PaymentLinkSessionClaims): string {
  return jwt.sign(claims, env.jwtSecret, { expiresIn: '45m' });
}

function verifyPaymentLinkSessionFromHeader(authHeader?: string): PaymentLinkSessionClaims | null {
  if (!authHeader?.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  try {
    const payload = jwt.verify(token, env.jwtSecret) as Partial<PaymentLinkSessionClaims>;
    if (payload.scope !== 'PAYMENT_LINK' || !payload.linkId || !payload.studentId || !payload.feeAssignmentId) {
      return null;
    }
    return payload as PaymentLinkSessionClaims;
  } catch {
    return null;
  }
}

async function resolveActivePaymentLink(rawToken: string) {
  const tokenHash = sha256(rawToken);
  const link = await prisma.paymentLink.findUnique({
    where: { tokenHash },
    include: {
      student: {
        include: {
          batch: true,
          course: true,
          academicClass: true,
          academicYear: true,
          parents: {
            include: { parent: { select: { mobile: true, email: true, fullName: true } } },
          },
        },
      },
      feeAssignment: true,
    },
  });
  return link;
}

function buildPortalSnapshot(link: NonNullable<Awaited<ReturnType<typeof resolveActivePaymentLink>>>, receipts: unknown[]) {
  return {
    linkId: link.id,
    status: link.status,
    expiresAt: link.expiresAt,
    allowPartial: link.allowPartial,
    suggestedAmount: link.suggestedAmount ? Number(link.suggestedAmount) : null,
    student: {
      id: link.student.id,
      studentCode: link.student.studentCode,
      fullName: link.student.fullName,
      batchName: link.student.batch.name,
      courseName: link.student.course.name,
      className: link.student.academicClass.name,
      academicYear: link.student.academicYear.name,
    },
    assignment: {
      id: link.feeAssignment.id,
      title: link.feeAssignment.title,
      totalPayable: Number(link.feeAssignment.totalPayable),
      paidAmount: Number(link.feeAssignment.paidAmount),
      remainingAmount: Number(link.feeAssignment.remainingAmount),
      status: link.feeAssignment.status,
      dueDate: link.feeAssignment.dueDate,
    },
    recentReceipts: receipts,
  };
}

router.post(
  '/',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN, RoleType.STAFF, RoleType.STUDENT, RoleType.PARENT),
  validateBody(createLinkSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof createLinkSchema>;
    if (req.user!.roleType === RoleType.STAFF && !req.user!.permissions.canCollectFees) {
      res.status(403).json({ error: 'You do not have permission to create fee payment links' });
      return;
    }

    const allowed = await canAccessStudent(req.user!, body.studentId);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied for this student' });
      return;
    }

    const assignment = await prisma.studentFeeAssignment.findUnique({
      where: { id: body.feeAssignmentId },
      include: { student: true },
    });
    if (!assignment || assignment.studentId !== body.studentId) {
      res.status(404).json({ error: 'Fee assignment not found for this student' });
      return;
    }
    if (Number(assignment.remainingAmount) <= 0) {
      res.status(400).json({ error: 'No pending fee balance remaining' });
      return;
    }
    if (body.suggestedAmount && body.suggestedAmount > Number(assignment.remainingAmount)) {
      res.status(400).json({ error: 'Suggested amount exceeds pending balance' });
      return;
    }

    const rawToken = crypto.randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + body.expiresInHours * 60 * 60 * 1000);
    const baseUrl = (body.portalBaseUrl || resolveRequestBaseUrl(req)).replace(/\/+$/, '');
    const urls = buildPaymentLinkUrls(rawToken, baseUrl);
    const qrDataUrl = await generateQrDataUrl(urls.portalUrl);

    const created = await prisma.paymentLink.create({
      data: {
        tokenHash: hashLinkToken(rawToken),
        encryptedToken: encryptLinkToken(rawToken),
        studentId: assignment.studentId,
        feeAssignmentId: assignment.id,
        branchId: assignment.student.branchId,
        createdByUserId: req.user!.id,
        suggestedAmount: body.suggestedAmount ?? null,
        allowPartial: body.allowPartial,
        expiresAt,
      },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: assignment.student.branchId,
      action: 'PAYMENT_LINK_CREATED',
      entityType: 'PaymentLink',
      entityId: created.id,
      description: `Created OTP-protected payment link & QR for ${assignment.student.fullName} (${assignment.student.studentCode})`,
      ipAddress: req.ip,
    });

    const pendingAmount = Number(assignment.remainingAmount);
    const communicationMessage = buildPaymentCommunicationMessage({
      studentName: assignment.student.fullName,
      studentCode: assignment.student.studentCode,
      pendingAmount,
      portalUrl: urls.portalUrl,
      deepLinkUrl: urls.deepLinkUrl,
      expiresAt: created.expiresAt,
    });

    res.status(201).json({
      id: created.id,
      token: rawToken,
      urlPath: urls.urlPath,
      portalUrl: urls.portalUrl,
      deepLinkUrl: urls.deepLinkUrl,
      qrDataUrl,
      communicationMessage,
      pendingAmount,
      expiresAt: created.expiresAt,
      allowPartial: created.allowPartial,
      suggestedAmount: created.suggestedAmount ? Number(created.suggestedAmount) : null,
      studentName: assignment.student.fullName,
      studentCode: assignment.student.studentCode,
    });
  }
);

router.get('/', authenticate, async (req, res) => {
  const studentId = String(req.query.studentId || '');
  if (!studentId) {
    res.status(400).json({ error: 'studentId query parameter is required' });
    return;
  }
  const allowed = await canAccessStudent(req.user!, studentId);
  if (!allowed) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  const baseUrl = resolveRequestBaseUrl(req);
  const links = await prisma.paymentLink.findMany({
    where: { studentId },
    orderBy: { createdAt: 'desc' },
    take: 15,
    select: {
      id: true,
      encryptedToken: true,
      status: true,
      suggestedAmount: true,
      allowPartial: true,
      expiresAt: true,
      otpVerifiedAt: true,
      usedAt: true,
      createdAt: true,
    },
  });
  const enriched = await Promise.all(
    links.map(async (item) => {
      const recovered = item.status === PaymentLinkStatus.ACTIVE ? decryptLinkToken(item.encryptedToken) : null;
      const urls = recovered ? buildPaymentLinkUrls(recovered, baseUrl) : null;
      const qrDataUrl = urls ? await generateQrDataUrl(urls.portalUrl) : null;
      return {
        id: item.id,
        status: item.status,
        suggestedAmount: item.suggestedAmount,
        allowPartial: item.allowPartial,
        expiresAt: item.expiresAt,
        otpVerifiedAt: item.otpVerifiedAt,
        usedAt: item.usedAt,
        createdAt: item.createdAt,
        urlPath: urls?.urlPath ?? null,
        portalUrl: urls?.portalUrl ?? null,
        deepLinkUrl: urls?.deepLinkUrl ?? null,
        qrDataUrl,
      };
    })
  );
  res.json(enriched);
});

router.delete('/:id', authenticate, async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.paymentLink.findUnique({ where: { id } });
  if (!existing) {
    res.status(404).json({ error: 'Payment link not found' });
    return;
  }
  const allowed = await canAccessStudent(req.user!, existing.studentId);
  if (!allowed) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }
  const updated = await prisma.paymentLink.update({
    where: { id },
    data: { status: PaymentLinkStatus.REVOKED },
  });
  res.json({ id: updated.id, status: updated.status });
});

// Zero-PII check before OTP verification
router.get('/public/:token', async (req, res) => {
  const token = String(req.params.token);
  const link = await prisma.paymentLink.findUnique({
    where: { tokenHash: sha256(token) },
    select: { id: true, status: true, expiresAt: true },
  });

  if (!link) {
    res.status(404).json({ error: 'Invalid payment link' });
    return;
  }
  if (link.status === PaymentLinkStatus.REVOKED) {
    res.status(410).json({ error: 'This payment link has been revoked by the academy' });
    return;
  }
  if (link.expiresAt < new Date()) {
    await prisma.paymentLink.update({
      where: { id: link.id },
      data: { status: PaymentLinkStatus.EXPIRED },
    });
    res.status(410).json({ error: 'This payment link has expired' });
    return;
  }

  res.json({
    valid: true,
    status: link.status,
    requiresOtp: true,
    expiresAt: link.expiresAt,
    academyName: 'Lakshya Academy',
  });
});

router.get('/public/:token/qr', async (req, res) => {
  const token = String(req.params.token);
  const link = await prisma.paymentLink.findUnique({
    where: { tokenHash: sha256(token) },
    select: { id: true, status: true, expiresAt: true },
  });
  if (!link || link.status === PaymentLinkStatus.REVOKED || link.expiresAt < new Date()) {
    res.status(404).json({ error: 'Payment link QR unavailable' });
    return;
  }
  const { portalUrl } = buildPaymentLinkUrls(token, resolveRequestBaseUrl(req));
  const pngBuffer = await generateQrPngBuffer(portalUrl);
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'no-store');
  res.send(pngBuffer);
});

router.post('/public/:token/request-otp', authRateLimiter, validateBody(requestOtpSchema), async (req, res) => {
  const token = String(req.params.token);
  const { identifier } = req.body as z.infer<typeof requestOtpSchema>;
  const normalized = identifier.trim().toLowerCase();

  const link = await resolveActivePaymentLink(token);
  if (!link || link.status === PaymentLinkStatus.REVOKED || link.expiresAt < new Date()) {
    res.status(410).json({ error: 'Payment link is invalid or expired' });
    return;
  }

  const candidateIdentifiers = [
    link.student.studentCode.toLowerCase(),
    link.student.mobile.toLowerCase(),
    link.student.email?.toLowerCase(),
    ...link.student.parents.map((p) => p.parent.mobile.toLowerCase()),
    ...link.student.parents.map((p) => p.parent.email?.toLowerCase()),
  ].filter(Boolean) as string[];

  if (!candidateIdentifiers.includes(normalized)) {
    res.status(403).json({
      error: 'The provided Student ID / mobile / email does not match this payment link.',
    });
    return;
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const otpHash = sha256(`${otp}:${link.id}`);
  const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);

  await prisma.paymentLink.update({
    where: { id: link.id },
    data: {
      otpHash,
      otpExpiresAt,
      otpAttempts: 0,
    },
  });

  res.json({
    sent: true,
    maskedTarget: maskContact(link.student.mobile, link.student.email),
    expiresInSeconds: 600,
    ...(env.nodeEnv !== 'production' ? { devOtpPreview: otp } : {}),
  });
});

router.post('/public/:token/verify-otp', authRateLimiter, validateBody(verifyOtpSchema), async (req, res) => {
  const token = String(req.params.token);
  const { otp } = req.body as z.infer<typeof verifyOtpSchema>;

  const link = await resolveActivePaymentLink(token);
  if (!link || link.status === PaymentLinkStatus.REVOKED || link.expiresAt < new Date()) {
    res.status(410).json({ error: 'Payment link is invalid or expired' });
    return;
  }
  if (!link.otpHash || !link.otpExpiresAt || link.otpExpiresAt < new Date()) {
    res.status(400).json({ error: 'OTP not requested or expired. Request a fresh OTP.' });
    return;
  }
  if (link.otpAttempts >= 5) {
    res.status(429).json({ error: 'Too many invalid OTP attempts. Request a fresh OTP.' });
    return;
  }

  const expectedBuf = Buffer.from(link.otpHash, 'utf8');
  const providedBuf = Buffer.from(sha256(`${otp.trim()}:${link.id}`), 'utf8');
  const matched = expectedBuf.length === providedBuf.length && crypto.timingSafeEqual(expectedBuf, providedBuf);

  if (!matched) {
    await prisma.paymentLink.update({
      where: { id: link.id },
      data: { otpAttempts: { increment: 1 } },
    });
    res.status(401).json({ error: 'Incorrect OTP code. Please verify and try again.' });
    return;
  }

  const updated = await prisma.paymentLink.update({
    where: { id: link.id },
    data: { otpVerifiedAt: new Date(), otpHash: null, otpAttempts: 0 },
  });

  const receipts = await prisma.receipt.findMany({
    where: { studentId: link.studentId },
    orderBy: { paymentDate: 'desc' },
    take: 10,
  });

  const paymentSessionToken = signPaymentLinkSession({
    scope: 'PAYMENT_LINK',
    linkId: updated.id,
    studentId: link.studentId,
    feeAssignmentId: link.feeAssignmentId,
  });

  res.json({
    paymentSessionToken,
    portal: buildPortalSnapshot(link, receipts),
  });
});

async function requireLinkSession(rawToken: string, authHeader?: string) {
  const claims = verifyPaymentLinkSessionFromHeader(authHeader);
  if (!claims) {
    throw new PaymentWorkflowError(401, 'OTP_SESSION_REQUIRED', 'Verify OTP before accessing payment details');
  }
  const link = await resolveActivePaymentLink(rawToken);
  if (!link || link.id !== claims.linkId || link.studentId !== claims.studentId) {
    throw new PaymentWorkflowError(403, 'LINK_MISMATCH', 'Payment session does not match this payment link');
  }
  if (link.status === PaymentLinkStatus.REVOKED || link.expiresAt < new Date()) {
    throw new PaymentWorkflowError(410, 'LINK_INACTIVE', 'Payment link is expired or revoked');
  }
  return { claims, link };
}

router.get('/public/:token/portal', async (req, res) => {
  try {
    const { link } = await requireLinkSession(String(req.params.token), req.headers.authorization);
    const receipts = await prisma.receipt.findMany({
      where: { studentId: link.studentId },
      orderBy: { paymentDate: 'desc' },
      take: 10,
    });
    res.json({ portal: buildPortalSnapshot(link, receipts) });
  } catch (err) {
    if (err instanceof PaymentWorkflowError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
});

router.post('/public/:token/order', validateBody(linkOrderSchema), async (req, res) => {
  try {
    const { link } = await requireLinkSession(String(req.params.token), req.headers.authorization);
    const body = req.body as z.infer<typeof linkOrderSchema>;

    if (!link.allowPartial && body.paymentOption === 'PARTIAL') {
      res.status(400).json({ error: 'Partial payments are disabled for this payment link' });
      return;
    }

    const result = await createServerRazorpayOrder({
      studentId: link.studentId,
      feeAssignmentId: link.feeAssignmentId,
      paymentOption: link.allowPartial ? body.paymentOption : 'FULL',
      requestedAmount: link.allowPartial ? body.amount : Number(link.feeAssignment.remainingAmount),
      preferredMethod: body.preferredMethod,
      idempotencyKey: body.idempotencyKey,
      initiatorName: `${link.student.fullName} (Payment Link)`,
      paymentLinkId: link.id,
      ipAddress: req.ip,
    });

    const hostedCheckoutToken = signHostedCheckoutToken({
      orderId: result.orderId,
      userId: null,
      studentId: link.studentId,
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
});

router.post('/public/:token/verify', validateBody(linkVerifySchema), async (req, res) => {
  try {
    const { link } = await requireLinkSession(String(req.params.token), req.headers.authorization);
    const body = req.body as z.infer<typeof linkVerifySchema>;

    const txRecord = await prisma.paymentTransaction.findUnique({
      where: { gatewayOrderId: body.orderId },
      select: { studentId: true },
    });
    if (!txRecord || txRecord.studentId !== link.studentId) {
      res.status(403).json({ error: 'Order does not belong to this verified student' });
      return;
    }

    const settled = await verifyAndFinalizeCheckoutCallback({
      orderId: body.orderId,
      paymentId: body.paymentId,
      signature: body.signature,
      methodDetail: body.methodDetail || 'Student Portal Checkout',
      recordedByName: `${link.student.fullName} (Direct Payment)`,
      verificationSource: 'PAYMENT_LINK',
      ipAddress: req.ip,
    });

    if (settled.assignment && Number(settled.assignment.remainingAmount) <= 0) {
      await prisma.paymentLink.update({
        where: { id: link.id },
        data: { status: PaymentLinkStatus.USED, usedAt: new Date() },
      });
    }

    res.json(settled);
  } catch (err) {
    if (err instanceof PaymentWorkflowError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
});

router.post('/public/:token/cancel', validateBody(linkOrderActionSchema), async (req, res) => {
  try {
    const { link } = await requireLinkSession(String(req.params.token), req.headers.authorization);
    const body = req.body as z.infer<typeof linkOrderActionSchema>;
    const txRecord = await prisma.paymentTransaction.findUnique({
      where: { gatewayOrderId: body.orderId },
      select: { studentId: true },
    });
    if (!txRecord || txRecord.studentId !== link.studentId) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    const outcome = await markRazorpayOrderCancelled({
      orderId: body.orderId,
      reason: body.reason,
      userName: link.student.fullName,
      ipAddress: req.ip,
    });
    res.json({ cancelled: !outcome.alreadyVerified, status: outcome.transaction.status });
  } catch (err) {
    if (err instanceof PaymentWorkflowError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
});

router.post('/public/:token/fail', validateBody(linkOrderActionSchema), async (req, res) => {
  try {
    const { link } = await requireLinkSession(String(req.params.token), req.headers.authorization);
    const body = req.body as z.infer<typeof linkOrderActionSchema>;
    const txRecord = await prisma.paymentTransaction.findUnique({
      where: { gatewayOrderId: body.orderId },
      select: { studentId: true },
    });
    if (!txRecord || txRecord.studentId !== link.studentId) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    const outcome = await markRazorpayOrderFailed({
      orderId: body.orderId,
      paymentId: body.paymentId,
      reason: body.reason,
      ipAddress: req.ip,
    });
    res.json({ failed: !outcome.alreadyVerified, status: outcome.transaction.status });
  } catch (err) {
    if (err instanceof PaymentWorkflowError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
});

router.get('/public/:token/order/:orderId/status', async (req, res) => {
  try {
    const { link } = await requireLinkSession(String(req.params.token), req.headers.authorization);
    const orderId = String(req.params.orderId);
    const txRecord = await prisma.paymentTransaction.findUnique({
      where: { gatewayOrderId: orderId },
      select: { studentId: true },
    });
    if (!txRecord || txRecord.studentId !== link.studentId) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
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

router.get('/public/:token/receipts/:receiptId/pdf', async (req, res) => {
  try {
    const { link } = await requireLinkSession(String(req.params.token), req.headers.authorization);
    const receiptId = String(req.params.receiptId);
    const receipt = await prisma.receipt.findUnique({
      where: { id: receiptId },
      include: {
        branch: true,
        feePayment: {
          select: {
            status: true,
            isRefund: true,
            feeAssignment: {
              select: { discountAmount: true, scholarshipAmount: true, academicYear: { select: { name: true } } },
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
              orderBy: { isPrimary: 'desc' },
              include: { parent: { select: { fullName: true, mobile: true } } },
            },
          },
        },
      },
    });
    if (!receipt || receipt.studentId !== link.studentId) {
      res.status(403).json({ error: 'Receipt not found or access denied' });
      return;
    }
    const settings = await getAcademySettingsOrDefault();
    const pdfBuffer = await buildReceiptPdfBuffer({
      receipt,
      branch: receipt.branch,
      settings,
      enrichment: { feePayment: receipt.feePayment, student: receipt.student },
    });
    const safeFilename = receipt.receiptNumber.replace(/[/\\]/g, '-');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Lakshya_Academy_Receipt_${safeFilename}.pdf"`);
    res.send(pdfBuffer);
  } catch (err) {
    if (err instanceof PaymentWorkflowError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
});

router.post('/public/:token/test-simulate-delay', validateBody(linkDelaySchema), async (req, res) => {
  if (env.razorpayMode !== 'test' || env.nodeEnv === 'production') {
    res.status(403).json({ error: 'Test simulation unavailable' });
    return;
  }
  try {
    const { link } = await requireLinkSession(String(req.params.token), req.headers.authorization);
    const body = req.body as z.infer<typeof linkDelaySchema>;
    const txRecord = await prisma.paymentTransaction.findUnique({
      where: { gatewayOrderId: body.orderId },
    });
    if (!txRecord || txRecord.studentId !== link.studentId) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    const simPayId = `pay_link_delay_${crypto.randomBytes(5).toString('hex')}`;
    const payload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: simPayId,
            order_id: body.orderId,
            amount: Math.round(Number(txRecord.amount) * 100),
            method: 'UPI QR (Delayed Webhook)',
            status: 'captured',
          },
        },
      },
    };
    const raw = JSON.stringify(payload);
    const sig = generateRazorpayWebhookSignature(raw);
    setTimeout(() => {
      if (verifyRazorpayWebhookSignature(raw, sig)) {
        void processRazorpayWebhookEvent(payload, sig, req.ip).catch(() => undefined);
      }
    }, body.delayMs);
    res.status(202).json({ scheduled: true, delayMs: body.delayMs });
  } catch (err) {
    if (err instanceof PaymentWorkflowError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
});

export default router;
