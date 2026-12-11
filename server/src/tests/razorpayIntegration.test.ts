import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FeeStatus, PaymentLinkStatus, PaymentRecordStatus, RoleType } from '@prisma/client';

const state = vi.hoisted(() => ({
  users: [] as {
    id: string;
    email: string;
    mobile: string;
    fullName: string;
    roleType: RoleType;
    branchId: string | null;
    isActive: boolean;
    staffPermissions: null;
    studentProfile: { id: string; studentCode: string } | null;
    parentProfile: null;
    teacherProfile: null;
  }[],
  students: [] as {
    id: string;
    userId: string | null;
    studentCode: string;
    fullName: string;
    email: string | null;
    mobile: string;
    branchId: string;
    course: { id: string; name: string };
    academicClass: { id: string; name: string };
    batch: { id: string; name: string };
    academicYear: { id: string; name: string };
  }[],
  assignments: [] as {
    id: string;
    studentId: string;
    branchId: string;
    title: string;
    baseAmount: number;
    additionalCharges: number;
    discountAmount: number;
    scholarshipAmount: number;
    lateFeeAmount: number;
    totalPayable: number;
    paidAmount: number;
    remainingAmount: number;
    status: FeeStatus;
    dueDate: Date;
  }[],
  transactions: [] as {
    id: string;
    feePaymentId: string | null;
    studentId: string;
    feeAssignmentId: string | null;
    branchId: string;
    gateway: string;
    gatewayOrderId: string;
    gatewayPaymentId: string | null;
    gatewaySignature: string | null;
    idempotencyKey: string | null;
    amount: number;
    currency: string;
    status: PaymentRecordStatus;
    methodDetail: string | null;
    rawPayload: unknown;
    verificationSource: string | null;
    failureReason: string | null;
    verifiedAt: Date | null;
    cancelledAt: Date | null;
    initiatedByUserId: string | null;
  }[],
  feePayments: [] as {
    id: string;
    studentId: string;
    feeAssignmentId: string;
    branchId: string;
    amount: number;
    paymentMethod: string;
    referenceNumber: string | null;
    idempotencyKey: string | null;
    status: PaymentRecordStatus;
    isRefund: boolean;
  }[],
  receipts: [] as {
    id: string;
    receiptNumber: string;
    feePaymentId: string;
    studentId: string;
    branchId: string;
    amountPaid: number;
    remainingBalance: number;
  }[],
  paymentLinks: [] as {
    id: string;
    tokenHash: string;
    encryptedToken: string | null;
    studentId: string;
    feeAssignmentId: string;
    branchId: string;
    suggestedAmount: number | null;
    allowPartial: boolean;
    status: PaymentLinkStatus;
    expiresAt: Date;
    usedAt: Date | null;
  }[],
  notifications: [] as { id: string; dedupeKey?: string; userId: string }[],
  activityLogs: [] as { id: string; action: string; entityType: string; entityId: string | null; metadata: unknown }[],
  mockOrdersCreate: vi.fn(),
  mockOrdersFetchPayments: vi.fn(),
  mockPaymentsFetch: vi.fn(),
  mockPaymentsCapture: vi.fn(),
  mockQrCreate: vi.fn(),
  mockQrFetch: vi.fn(),
  mockQrFetchPayments: vi.fn(),
  mockQrClose: vi.fn(),
  seq: 0,
}));

vi.mock('../config/prisma.js', () => {
  const prismaMock = {
    $queryRaw: vi.fn(async () => []),
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string } }) =>
        state.users.find((u) => u.id === where.id) ?? null
      ),
      findMany: vi.fn(async ({ where }: { where?: { roleType?: { in?: RoleType[] } } }) => {
        const roles = where?.roleType?.in;
        if (!roles) return state.users;
        return state.users.filter((u) => roles.includes(u.roleType));
      }),
    },
    student: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const st = state.students.find((s) => s.id === where.id);
        if (!st) return null;
        return { ...st, parents: [] };
      }),
    },
    studentFeeAssignment: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const fa = state.assignments.find((a) => a.id === where.id);
        if (!fa) return null;
        const student = state.students.find((s) => s.id === fa.studentId)!;
        return { ...fa, student };
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const fa = state.assignments.find((a) => a.id === where.id);
        if (!fa) throw new Error('Assignment not found');
        return {
          ...fa,
          payments: state.feePayments.filter(
            (p) =>
              p.feeAssignmentId === fa.id &&
              (p.status === PaymentRecordStatus.VERIFIED || p.status === PaymentRecordStatus.REFUNDED)
          ),
        };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const fa = state.assignments.find((a) => a.id === where.id)!;
        Object.assign(fa, data);
        return fa;
      }),
    },
    paymentTransaction: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string; gatewayOrderId?: string; gatewayPaymentId?: string; idempotencyKey?: string } }) => {
        const found = state.transactions.find((t) => {
          if (where.id) return t.id === where.id;
          if (where.gatewayOrderId) return t.gatewayOrderId === where.gatewayOrderId;
          if (where.gatewayPaymentId) return t.gatewayPaymentId === where.gatewayPaymentId;
          if (where.idempotencyKey) return t.idempotencyKey === where.idempotencyKey;
          return false;
        });
        if (!found) return null;
        const student = state.students.find((s) => s.id === found.studentId)!;
        const feePayment = found.feePaymentId
          ? state.feePayments.find((p) => p.id === found.feePaymentId)
          : null;
        const receipt = feePayment
          ? state.receipts.find((r) => r.feePaymentId === feePayment.id) ?? null
          : null;
        return {
          ...found,
          student,
          feePayment: feePayment ? { ...feePayment, receipt } : null,
        };
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `tx_${state.transactions.length + 1}`,
          feePaymentId: null,
          studentId: String(data.studentId),
          feeAssignmentId: (data.feeAssignmentId as string | null) ?? null,
          branchId: String(data.branchId),
          gateway: String(data.gateway ?? 'RAZORPAY'),
          gatewayOrderId: String(data.gatewayOrderId),
          gatewayPaymentId: null,
          gatewaySignature: null,
          idempotencyKey: (data.idempotencyKey as string | null) ?? null,
          amount: Number(data.amount),
          currency: String(data.currency ?? 'INR'),
          status: (data.status as PaymentRecordStatus) ?? PaymentRecordStatus.PENDING_VERIFICATION,
          methodDetail: (data.methodDetail as string | null) ?? null,
          rawPayload: data.rawPayload ?? null,
          verificationSource: null,
          failureReason: null,
          verifiedAt: null,
          cancelledAt: null,
          initiatedByUserId: (data.initiatedByUserId as string | null) ?? null,
        };
        state.transactions.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = state.transactions.find((t) => t.id === where.id)!;
        Object.assign(row, data);
        return row;
      }),
    },
    feePayment: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string; idempotencyKey?: string } }) => {
        if (where.id) return state.feePayments.find((p) => p.id === where.id) ?? null;
        if (where.idempotencyKey) return state.feePayments.find((p) => p.idempotencyKey === where.idempotencyKey) ?? null;
        return null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (
          data.idempotencyKey &&
          state.feePayments.some((p) => p.idempotencyKey === data.idempotencyKey)
        ) {
          throw new Error('Duplicate idempotencyKey');
        }
        const row = {
          id: `pay_${state.feePayments.length + 1}`,
          studentId: String(data.studentId),
          feeAssignmentId: String(data.feeAssignmentId),
          branchId: String(data.branchId),
          amount: Number(data.amount),
          paymentMethod: String(data.paymentMethod),
          referenceNumber: (data.referenceNumber as string | null) ?? null,
          idempotencyKey: (data.idempotencyKey as string | null) ?? null,
          status: (data.status as PaymentRecordStatus) ?? PaymentRecordStatus.VERIFIED,
          isRefund: Boolean(data.isRefund ?? false),
        };
        state.feePayments.push(row);
        return row;
      }),
    },
    receipt: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string; feePaymentId?: string } }) => {
        if (where.id) return state.receipts.find((r) => r.id === where.id) ?? null;
        if (where.feePaymentId) return state.receipts.find((r) => r.feePaymentId === where.feePaymentId) ?? null;
        return null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `rcp_${state.receipts.length + 1}`,
          receiptNumber: String(data.receiptNumber),
          feePaymentId: String(data.feePaymentId),
          studentId: String(data.studentId),
          branchId: String(data.branchId),
          amountPaid: Number(data.amountPaid),
          remainingBalance: Number(data.remainingBalance),
        };
        state.receipts.push(row);
        return row;
      }),
    },
    paymentLink: {
      findUnique: vi.fn(async ({ where }: { where: { tokenHash?: string; id?: string } }) => {
        const link = state.paymentLinks.find((l) =>
          where.tokenHash ? l.tokenHash === where.tokenHash : l.id === where.id
        );
        if (!link) return null;
        const student = state.students.find((s) => s.id === link.studentId)!;
        const feeAssignment = state.assignments.find((a) => a.id === link.feeAssignmentId)!;
        return { ...link, student, feeAssignment };
      }),
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `link_${state.paymentLinks.length + 1}`,
          tokenHash: String(data.tokenHash),
          encryptedToken: (data.encryptedToken as string | null) ?? null,
          studentId: String(data.studentId),
          feeAssignmentId: String(data.feeAssignmentId),
          branchId: String(data.branchId),
          suggestedAmount: data.suggestedAmount ? Number(data.suggestedAmount) : null,
          allowPartial: Boolean(data.allowPartial ?? true),
          status: PaymentLinkStatus.ACTIVE,
          expiresAt: data.expiresAt as Date,
          usedAt: null,
        };
        state.paymentLinks.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const link = state.paymentLinks.find((l) => l.id === where.id)!;
        Object.assign(link, data);
        return link;
      }),
      updateMany: vi.fn(async ({ where, data }: { where: { id?: string; status?: PaymentLinkStatus }; data: Record<string, unknown> }) => {
        let count = 0;
        for (const l of state.paymentLinks) {
          if ((!where.id || l.id === where.id) && (!where.status || l.status === where.status)) {
            Object.assign(l, data);
            count += 1;
          }
        }
        return { count };
      }),
    },
    notification: {
      findUnique: vi.fn(async ({ where }: { where: { dedupeKey?: string } }) =>
        where.dedupeKey
          ? state.notifications.find((n) => n.dedupeKey === where.dedupeKey) ?? null
          : null
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `notif_${state.notifications.length + 1}`,
          dedupeKey: typeof data.dedupeKey === 'string' ? data.dedupeKey : undefined,
          userId: String(data.userId),
        };
        state.notifications.push(row);
        return row;
      }),
      upsert: vi.fn(async ({ where, create }: { where: { dedupeKey?: string }; create: Record<string, unknown> }) => {
        const existing = state.notifications.find((n) => n.dedupeKey === where.dedupeKey);
        if (existing) return existing;
        const row = {
          id: `notif_${state.notifications.length + 1}`,
          dedupeKey: where.dedupeKey,
          userId: String(create.userId),
        };
        state.notifications.push(row);
        return row;
      }),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    devicePushToken: {
      findMany: vi.fn(async () => []),
    },
    activityLog: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.activityLogs.find((l) => l.id === where.id) ?? null
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: String(data.id ?? `log_${state.activityLogs.length + 1}`),
          action: String(data.action),
          entityType: String(data.entityType),
          entityId: (data.entityId as string | null) ?? null,
          metadata: data.metadata ?? null,
        };
        state.activityLogs.push(row);
        return row;
      }),
    },
    $transaction: vi.fn(async (arg: unknown) => {
      if (typeof arg === 'function') {
        return (arg as (tx: typeof prismaMock) => Promise<unknown>)(prismaMock);
      }
      return [];
    }),
  };

  return { prisma: prismaMock };
});

vi.mock('../services/sequenceService.js', () => ({
  nextReceiptNumber: vi.fn(async () => {
    state.seq += 1;
    return `LA/2026-27/000${state.seq}`;
  }),
}));

import { createApp } from '../app.js';
import { env } from '../config/env.js';
import {
  generateRazorpaySignature,
  generateRazorpayWebhookSignature,
  setRazorpayClientFactoryForTests,
} from '../services/razorpayService.js';

const app = createApp();

describe('Razorpay Production Payment, QR Code, and Webhook Integration (Mocked Gateway & Prisma)', () => {
  let adminToken = '';
  let studentToken = '';
  let otherStudentToken = '';

  beforeEach(() => {
    env.nodeEnv = 'production';
    env.razorpayMode = 'test';
    env.razorpayKeyId = 'rzp_test_RealMerchantKey123';
    env.razorpayKeySecret = 'RealMerchantSecret_XYZ_98765';
    env.razorpayWebhookSecret = 'RealWebhookSecret_ABC_12345';
    env.razorpayAllowSandbox = false;

    state.students = [
      {
        id: 'student_1',
        userId: 'user_student_1',
        studentCode: 'LA-2026-0101',
        fullName: 'Aarav Patel',
        email: 'aarav@example.com',
        mobile: '9876543210',
        branchId: 'branch_1',
        course: { id: 'course_1', name: 'JEE Foundation' },
        academicClass: { id: 'class_1', name: '11th' },
        batch: { id: 'batch_1', name: 'Morning Alpha' },
        academicYear: { id: 'ay_1', name: '2026-27' },
      },
      {
        id: 'student_2',
        userId: 'user_student_2',
        studentCode: 'LA-2026-0102',
        fullName: 'Diya Shah',
        email: 'diya@example.com',
        mobile: '9876543211',
        branchId: 'branch_1',
        course: { id: 'course_1', name: 'JEE Foundation' },
        academicClass: { id: 'class_1', name: '11th' },
        batch: { id: 'batch_1', name: 'Morning Alpha' },
        academicYear: { id: 'ay_1', name: '2026-27' },
      },
    ];

    state.users = [
      {
        id: 'user_admin',
        email: 'admin@lakshya.edu.in',
        mobile: '9800000001',
        fullName: 'Arjun Mehta',
        roleType: RoleType.SUPER_ADMIN,
        branchId: null,
        isActive: true,
        staffPermissions: null,
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
      {
        id: 'user_student_1',
        email: 'aarav@example.com',
        mobile: '9876543210',
        fullName: 'Aarav Patel',
        roleType: RoleType.STUDENT,
        branchId: 'branch_1',
        isActive: true,
        staffPermissions: null,
        studentProfile: { id: 'student_1', studentCode: 'LA-2026-0101' },
        parentProfile: null,
        teacherProfile: null,
      },
      {
        id: 'user_student_2',
        email: 'diya@example.com',
        mobile: '9876543211',
        fullName: 'Diya Shah',
        roleType: RoleType.STUDENT,
        branchId: 'branch_1',
        isActive: true,
        staffPermissions: null,
        studentProfile: { id: 'student_2', studentCode: 'LA-2026-0102' },
        parentProfile: null,
        teacherProfile: null,
      },
    ];

    state.assignments = [
      {
        id: 'assign_1',
        studentId: 'student_1',
        branchId: 'branch_1',
        title: 'Annual Tuition Fee',
        baseAmount: 20000,
        additionalCharges: 0,
        discountAmount: 0,
        scholarshipAmount: 0,
        lateFeeAmount: 0,
        totalPayable: 20000,
        paidAmount: 0,
        remainingAmount: 20000,
        status: FeeStatus.PENDING,
        dueDate: new Date('2027-03-31'),
      },
    ];

    state.transactions = [];
    state.feePayments = [];
    state.receipts = [];
    state.paymentLinks = [];
    state.notifications = [];
    state.activityLogs = [];
    state.seq = 0;

    state.mockOrdersCreate.mockReset();
    state.mockOrdersFetchPayments.mockReset();
    state.mockPaymentsFetch.mockReset();
    state.mockPaymentsCapture.mockReset();
    state.mockQrCreate.mockReset();
    state.mockQrFetch.mockReset();
    state.mockQrFetchPayments.mockReset();
    state.mockQrClose.mockReset();

    setRazorpayClientFactoryForTests(
      () =>
        ({
          orders: {
            create: state.mockOrdersCreate,
            fetchPayments: state.mockOrdersFetchPayments,
          },
          payments: {
            fetch: state.mockPaymentsFetch,
            capture: state.mockPaymentsCapture,
          },
          qrCode: {
            create: state.mockQrCreate,
            fetch: state.mockQrFetch,
            fetchAllPayments: state.mockQrFetchPayments,
            close: state.mockQrClose,
          },
        }) as never
    );

    adminToken = jwt.sign({ userId: 'user_admin', roleType: RoleType.SUPER_ADMIN }, env.jwtSecret);
    studentToken = jwt.sign({ userId: 'user_student_1', roleType: RoleType.STUDENT }, env.jwtSecret);
    otherStudentToken = jwt.sign({ userId: 'user_student_2', roleType: RoleType.STUDENT }, env.jwtSecret);
  });

  it('rejects missing or placeholder Razorpay credentials and webhook secret in production without falling back to fake QR', async () => {
    env.razorpayKeyId = 'rzp_test_lakshya_demo';
    env.razorpayKeySecret = 'lakshya_test_secret_key_2026';

    const orderRes = await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        studentId: 'student_1',
        feeAssignmentId: 'assign_1',
        paymentOption: 'FULL',
      });

    expect(orderRes.status).toBe(503);
    expect(orderRes.body.code).toBe('RAZORPAY_NOT_CONFIGURED');

    env.razorpayWebhookSecret = '';
    const rawBody = JSON.stringify({ event: 'payment.captured' });
    const webhookRes = await request(app)
      .post('/api/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', 'anything')
      .send(rawBody);

    expect(webhookRes.status).toBe(503);
  });

  it('verifies Checkout order callback, rejects wrong student/amount/order mismatch, and prevents duplicate settlement', async () => {
    state.mockOrdersCreate.mockResolvedValueOnce({
      id: 'order_rzp_100',
      amount: 500000,
      currency: 'INR',
    });

    // Wrong student blocked
    const forbidden = await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${otherStudentToken}`)
      .send({
        studentId: 'student_1',
        feeAssignmentId: 'assign_1',
        paymentOption: 'PARTIAL',
        amount: 5000,
      });
    expect(forbidden.status).toBe(403);

    // Legitimate student creates order for INR 5,000
    const orderRes = await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        studentId: 'student_1',
        feeAssignmentId: 'assign_1',
        paymentOption: 'PARTIAL',
        amount: 5000,
        preferredMethod: 'UPI',
      });
    expect(orderRes.status).toBe(201);
    expect(orderRes.body.gatewayMode).toBe('razorpay_api');
    expect(orderRes.body.orderId).toBe('order_rzp_100');
    expect(orderRes.body.qrPayload).toBeNull();

    // Gateway returns mismatched payment amount -> rejected!
    const badAmtSig = generateRazorpaySignature('order_rzp_100', 'pay_bad_amt');
    state.mockPaymentsFetch.mockResolvedValueOnce({
      id: 'pay_bad_amt',
      order_id: 'order_rzp_100',
      amount: 100,
      currency: 'INR',
      status: 'captured',
      method: 'upi',
    });
    const badVerify = await request(app)
      .post('/api/payments/razorpay/verify')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ orderId: 'order_rzp_100', paymentId: 'pay_bad_amt', signature: badAmtSig });
    expect(badVerify.status).toBe(400);
    expect(state.receipts).toHaveLength(0);

    // Re-create pending order cleanly after mismatch failed it
    state.mockOrdersCreate.mockResolvedValueOnce({
      id: 'order_rzp_101',
      amount: 500000,
      currency: 'INR',
    });
    await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        studentId: 'student_1',
        feeAssignmentId: 'assign_1',
        paymentOption: 'PARTIAL',
        amount: 5000,
      });

    // Authorized payment is captured at gateway and settled once
    const validSig = generateRazorpaySignature('order_rzp_101', 'pay_rzp_ok_1');
    state.mockPaymentsFetch.mockResolvedValueOnce({
      id: 'pay_rzp_ok_1',
      order_id: 'order_rzp_101',
      amount: 500000,
      currency: 'INR',
      status: 'authorized',
      method: 'upi',
      vpa: 'aarav@okaxis',
    });
    state.mockPaymentsCapture.mockResolvedValueOnce({
      id: 'pay_rzp_ok_1',
      order_id: 'order_rzp_101',
      amount: 500000,
      currency: 'INR',
      status: 'captured',
      method: 'upi',
      vpa: 'aarav@okaxis',
    });

    const verifyRes = await request(app)
      .post('/api/payments/razorpay/verify')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ orderId: 'order_rzp_101', paymentId: 'pay_rzp_ok_1', signature: validSig });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verified).toBe(true);
    expect(verifyRes.body.assignment.paidAmount).toBe(5000);
    expect(verifyRes.body.assignment.remainingAmount).toBe(15000);
    expect(state.feePayments).toHaveLength(1);
    expect(state.receipts).toHaveLength(1);

    // Duplicate webhook for same payment -> strictly idempotent
    const dupHook = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_rzp_ok_1',
            order_id: 'order_rzp_101',
            amount: 500000,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
          },
        },
      },
    });
    const dupRes = await request(app)
      .post('/api/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', generateRazorpayWebhookSignature(dupHook))
      .send(dupHook);
    expect(dupRes.status).toBe(200);
    expect(state.feePayments).toHaveLength(1);
    expect(state.receipts).toHaveLength(1);
    expect(state.assignments[0].remainingAmount).toBe(15000);
  });

  it('creates real Razorpay dynamic UPI QR, processes standalone qr_code.credited + order-less payment.captured idempotently, and handles expiry', async () => {
    state.mockOrdersCreate.mockResolvedValueOnce({
      id: 'order_qr_200',
      amount: 1000000,
      currency: 'INR',
    });
    const futureCloseBy = Math.floor(Date.now() / 1000) + 1800;
    state.mockQrCreate.mockResolvedValueOnce({
      id: 'qr_RealRzp_200',
      entity: 'qr_code',
      usage: 'single_use',
      type: 'upi_qr',
      image_url: 'https://rzp.io/i/MockQrCard200',
      payment_amount: 1000000,
      status: 'active',
      close_by: futureCloseBy,
    });

    const createRes = await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        studentId: 'student_1',
        feeAssignmentId: 'assign_1',
        paymentOption: 'PARTIAL',
        amount: 10000,
        preferredMethod: 'UPI_QR',
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.qrCodeId).toBe('qr_RealRzp_200');
    expect(createRes.body.qrImageUrl).toBe('https://rzp.io/i/MockQrCard200');
    expect(createRes.body.qrPayload).toBeNull();
    expect(state.mockQrCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'upi_qr',
        usage: 'single_use',
        fixed_amount: true,
        payment_amount: 1000000,
      })
    );

    // Invalid webhook signature fails cleanly
    const qrCreditedBody = JSON.stringify({
      event: 'qr_code.credited',
      payload: {
        payment: {
          entity: {
            id: 'pay_qr_standalone_1',
            order_id: null,
            amount: 1000000,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
          },
        },
        qr_code: {
          entity: {
            id: 'qr_RealRzp_200',
            payment_amount: 1000000,
            status: 'closed',
            close_reason: 'paid',
          },
        },
      },
    });
    const invalidSigRes = await request(app)
      .post('/api/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', 'bad_sig')
      .send(qrCreditedBody);
    expect(invalidSigRes.status).toBe(400);

    // Valid qr_code.credited settles standalone QR payment automatically
    const validQrHook = await request(app)
      .post('/api/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', generateRazorpayWebhookSignature(qrCreditedBody))
      .send(qrCreditedBody);
    expect(validQrHook.status).toBe(200);
    expect(state.feePayments).toHaveLength(1);
    expect(state.receipts).toHaveLength(1);
    expect(state.assignments[0].remainingAmount).toBe(10000);

    // Follow-up order-less payment.captured for same QR does NOT duplicate payment/receipt
    const orderlessCaptured = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_qr_standalone_1',
            order_id: null,
            amount: 1000000,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
            notes: { qrCodeId: 'qr_RealRzp_200' },
          },
        },
      },
    });
    const dupOrderlessRes = await request(app)
      .post('/api/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', generateRazorpayWebhookSignature(orderlessCaptured))
      .send(orderlessCaptured);
    expect(dupOrderlessRes.status).toBe(200);
    expect(state.feePayments).toHaveLength(1);
    expect(state.receipts).toHaveLength(1);

    // Create a second QR order and simulate QR expiration on status sync
    state.mockOrdersCreate.mockResolvedValueOnce({
      id: 'order_qr_expired_201',
      amount: 500000,
      currency: 'INR',
    });
    state.mockQrCreate.mockResolvedValueOnce({
      id: 'qr_Expired_201',
      entity: 'qr_code',
      usage: 'single_use',
      type: 'upi_qr',
      image_url: 'https://rzp.io/i/MockQrExpired201',
      payment_amount: 500000,
      status: 'active',
      close_by: futureCloseBy,
    });

    await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        studentId: 'student_1',
        feeAssignmentId: 'assign_1',
        paymentOption: 'PARTIAL',
        amount: 5000,
        preferredMethod: 'UPI_QR',
      });

    state.mockOrdersFetchPayments.mockResolvedValueOnce({ items: [] });
    state.mockQrFetchPayments.mockResolvedValueOnce({ items: [] });
    state.mockQrFetch.mockResolvedValueOnce({
      id: 'qr_Expired_201',
      status: 'closed',
      close_reason: 'on_demand',
      payments_count_received: 0,
    });

    const expiredStatus = await request(app)
      .get('/api/payments/razorpay/order/order_qr_expired_201/status')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(expiredStatus.status).toBe(200);
    expect(expiredStatus.body.status).toBe('FAILED');
    expect(expiredStatus.body.isExpired).toBe(true);
    expect(state.feePayments).toHaveLength(1);
  });

  it('recovers standalone QR payment via status endpoint and supports cancel closing Razorpay QR', async () => {
    state.mockOrdersCreate.mockResolvedValueOnce({
      id: 'order_qr_rec_300',
      amount: 400000,
      currency: 'INR',
    });
    const futureCloseBy = Math.floor(Date.now() / 1000) + 1800;
    state.mockQrCreate.mockResolvedValueOnce({
      id: 'qr_Rec_300',
      entity: 'qr_code',
      usage: 'single_use',
      type: 'upi_qr',
      image_url: 'https://rzp.io/i/MockQrRec300',
      payment_amount: 400000,
      status: 'active',
      close_by: futureCloseBy,
    });

    await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        studentId: 'student_1',
        feeAssignmentId: 'assign_1',
        paymentOption: 'PARTIAL',
        amount: 4000,
        preferredMethod: 'UPI_QR',
      });

    state.mockOrdersFetchPayments.mockResolvedValueOnce({ items: [] });
    state.mockQrFetchPayments.mockResolvedValueOnce({
      items: [
        {
          id: 'pay_qr_rec_300',
          order_id: null,
          amount: 400000,
          currency: 'INR',
          status: 'captured',
          method: 'upi',
        },
      ],
    });
    state.mockPaymentsFetch.mockResolvedValueOnce({
      id: 'pay_qr_rec_300',
      order_id: null,
      amount: 400000,
      currency: 'INR',
      status: 'captured',
      method: 'upi',
      vpa: 'student@ybl',
    });

    const syncRes = await request(app)
      .get('/api/payments/razorpay/order/order_qr_rec_300/status')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.status).toBe('VERIFIED');
    expect(syncRes.body.receipt.receiptNumber).toBe('LA/2026-27/0001');
    expect(syncRes.body.assignment.remainingAmount).toBe(16000);

    // Cancel flow closes active QR code best-effort
    state.mockOrdersCreate.mockResolvedValueOnce({
      id: 'order_qr_cancel_301',
      amount: 200000,
      currency: 'INR',
    });
    state.mockQrCreate.mockResolvedValueOnce({
      id: 'qr_Cancel_301',
      entity: 'qr_code',
      usage: 'single_use',
      type: 'upi_qr',
      image_url: 'https://rzp.io/i/MockQrCancel301',
      payment_amount: 200000,
      status: 'active',
      close_by: futureCloseBy,
    });
    await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        studentId: 'student_1',
        feeAssignmentId: 'assign_1',
        paymentOption: 'PARTIAL',
        amount: 2000,
        preferredMethod: 'UPI_QR',
      });

    const cancelRes = await request(app)
      .post('/api/payments/razorpay/cancel')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ orderId: 'order_qr_cancel_301', reason: 'Changed mind' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.status).toBe('CANCELLED');
    expect(state.mockQrClose).toHaveBeenCalledWith('qr_Cancel_301');
  });

  it('provides hostedCheckoutUrl and settles public payment links cleanly in razorpay_api mode', async () => {
    const rawToken = 'link_tok_real_123456';
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    state.paymentLinks.push({
      id: 'plink_1',
      tokenHash,
      encryptedToken: null,
      studentId: 'student_1',
      feeAssignmentId: 'assign_1',
      branchId: 'branch_1',
      suggestedAmount: null,
      allowPartial: true,
      status: PaymentLinkStatus.ACTIVE,
      expiresAt: new Date(Date.now() + 3600_000),
      usedAt: null,
    });

    const linkSessionToken = jwt.sign(
      {
        scope: 'PAYMENT_LINK',
        linkId: 'plink_1',
        studentId: 'student_1',
        feeAssignmentId: 'assign_1',
      },
      env.jwtSecret
    );

    state.mockOrdersCreate.mockResolvedValueOnce({
      id: 'order_link_400',
      amount: 2000000,
      currency: 'INR',
    });

    const linkOrderRes = await request(app)
      .post(`/api/payment-links/public/${rawToken}/order`)
      .set('Authorization', `Bearer ${linkSessionToken}`)
      .send({ paymentOption: 'FULL', preferredMethod: 'UPI' });

    expect(linkOrderRes.status).toBe(201);
    expect(linkOrderRes.body.hostedCheckoutUrl).toContain('/api/payments/razorpay/hosted-checkout/order_link_400');

    const sig = generateRazorpaySignature('order_link_400', 'pay_link_400');
    state.mockPaymentsFetch.mockResolvedValueOnce({
      id: 'pay_link_400',
      order_id: 'order_link_400',
      amount: 2000000,
      currency: 'INR',
      status: 'captured',
      method: 'upi',
    });

    const verifyRes = await request(app)
      .post(`/api/payment-links/public/${rawToken}/verify`)
      .set('Authorization', `Bearer ${linkSessionToken}`)
      .send({ orderId: 'order_link_400', paymentId: 'pay_link_400', signature: sig });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.assignment.remainingAmount).toBe(0);
    expect(verifyRes.body.assignment.status).toBe(FeeStatus.PAID);
    expect(state.paymentLinks[0].status).toBe(PaymentLinkStatus.USED);
  });
});
