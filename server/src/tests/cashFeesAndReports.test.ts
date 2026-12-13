import { beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { FeeStatus, PaymentMethod, PaymentRecordStatus, RoleType } from '@prisma/client';

const state = vi.hoisted(() => ({
  users: [
    {
      id: 'user_super_1',
      email: 'super@lakshyaacademy.edu.in',
      mobile: '9800000001',
      fullName: 'Super Admin',
      roleType: 'SUPER_ADMIN' as RoleType,
      branchId: null as string | null,
      isActive: true,
      staffPermissions: null,
      role: {
        permissions: [
          { enabled: true, permission: { code: 'students.create' } },
          { enabled: true, permission: { code: 'fees.collect' } },
          { enabled: true, permission: { code: 'reports.view' } },
          { enabled: true, permission: { code: 'data.export' } },
        ],
      },
      branch: null,
      teacherProfile: null,
      studentProfile: null,
      parentProfile: null,
    },
  ],
  sessions: [
    {
      id: 'sess_super_1',
      userId: 'user_super_1',
      tokenId: 'tok_super_1',
      revokedAt: null as Date | null,
      expiresAt: new Date(Date.now() + 3600_000),
    },
  ],
  branches: [
    {
      id: 'br_unai',
      code: 'UNAI',
      name: 'Unai Branch',
      address: 'Station Road, Unai',
      city: 'Navsari',
      state: 'Gujarat',
      pincode: '396590',
      phone: '9876543210',
      email: 'unai@lakshyaacademy.edu.in',
      isActive: true,
    },
  ],
  courses: [{ id: 'course_jee', code: 'JEE', name: 'JEE Foundation', defaultFee: 60000 }],
  classes: [{ id: 'cls_12', name: 'Class 12 Science', courseId: 'course_jee', branchId: 'br_unai' }],
  batches: [
    {
      id: 'batch_m1',
      code: 'JEE-M1',
      name: 'Morning Rankers',
      timing: '07:30 AM',
      branchId: 'br_unai',
      courseId: 'course_jee',
      classId: 'cls_12',
      academicYearId: 'ay_2627',
      isArchived: false,
      course: { name: 'JEE Foundation' },
    },
  ],
  academicYears: [
    {
      id: 'ay_2627',
      name: '2026-27',
      startDate: new Date('2026-04-01'),
      endDate: new Date('2027-03-31'),
      isCurrent: true,
      isActive: true,
    },
  ],
  roles: [{ id: 'role_student', name: 'STUDENT' as RoleType, label: 'Student', permissions: [] }],
  students: [
    {
      id: 'stu_1',
      studentCode: 'LA-UNAI-2026-0001',
      fullName: 'Aarav Patel',
      fatherName: 'Mahesh Patel',
      mobile: '9876500001',
      email: 'aarav@student.edu.in',
      branchId: 'br_unai',
      courseId: 'course_jee',
      classId: 'cls_12',
      batchId: 'batch_m1',
      academicYearId: 'ay_2627',
      branch: {
        id: 'br_unai',
        code: 'UNAI',
        name: 'Unai Branch',
        address: 'Station Road',
        city: 'Navsari',
        pincode: '396590',
        phone: '9876543210',
        email: 'unai@lakshyaacademy.edu.in',
      },
      course: { id: 'course_jee', name: 'JEE Foundation' },
      academicClass: { id: 'cls_12', name: 'Class 12 Science' },
      batch: { id: 'batch_m1', code: 'JEE-M1', name: 'Morning Rankers', timing: '07:30 AM' },
      academicYear: { id: 'ay_2627', name: '2026-27' },
      parents: [],
    },
  ],
  assignments: [
    {
      id: 'assign_1',
      studentId: 'stu_1',
      academicYearId: 'ay_2627',
      title: 'JEE Foundation (2026-27)',
      baseAmount: 60000,
      additionalCharges: 0,
      discountAmount: 0,
      scholarshipAmount: 0,
      lateFeeAmount: 0,
      totalPayable: 60000,
      paidAmount: 0,
      remainingAmount: 60000,
      status: 'PENDING' as FeeStatus,
      dueDate: new Date('2026-12-31'),
    },
  ],
  payments: [] as Array<{
    id: string;
    studentId: string;
    feeAssignmentId: string;
    branchId: string;
    amount: number;
    paymentDate: Date;
    paymentMethod: PaymentMethod;
    referenceNumber: string | null;
    idempotencyKey: string | null;
    status: PaymentRecordStatus;
    notes: string | null;
    recordedByUserId: string | null;
    isCorrection: boolean;
    isRefund: boolean;
    correctionReason: string | null;
  }>,
  receipts: [] as Array<{
    id: string;
    receiptNumber: string;
    feePaymentId: string;
    studentId: string;
    branchId: string;
    studentName: string;
    studentCode: string;
    className: string;
    courseName: string;
    batchName: string | null;
    totalCourseFees: number | null;
    previouslyPaid: number | null;
    amountPaid: number;
    amountInWords: string | null;
    paymentMethod: string;
    previousBalance: number;
    remainingBalance: number;
    transactionRef: string | null;
    paymentDate: Date;
    issuedBy: string;
    createdAt: Date;
  }>,
  settings: {
    id: 'default',
    academyName: 'Lakshya Academy',
    tagline: 'HERE WE CREATE AWAKENED MINDS',
    logoUrl: null as string | null,
    email: 'accounts@lakshyaacademy.edu.in',
    phone: '9876543210',
    website: '',
    address: 'Station Road, Unai',
    gstNumber: null as string | null,
    defaultCurrency: 'INR',
    receiptPrefix: 'LA',
    receiptFormat: 'ACADEMIC_YEAR_SLASH',
    receiptFooterNote: 'This is a system-generated official fee receipt from Lakshya Academy.',
    authorizedSignatory: 'Controller of Finance',
    defaultLateFee: 0,
    reminderDaysBefore: 5,
    reminderOnDueDate: true,
    reminderDaysAfter: 3,
    enableSmsReminders: false,
    enableWhatsappReminders: false,
    updatedAt: new Date(),
  },
  seqCounter: 0,
}));

vi.mock('../services/sequenceService.js', async () => {
  const actual = await vi.importActual<typeof import('../services/sequenceService.js')>(
    '../services/sequenceService.js'
  );
  return {
    ...actual,
    nextReceiptNumber: vi.fn(async () => {
      state.seqCounter += 1;
      return `LA-UNAI-26-27-${String(state.seqCounter).padStart(4, '0')}`;
    }),
    nextStudentCode: vi.fn(async () => 'LA-UNAI-2026-0099'),
  };
});

vi.mock('../config/prisma.js', () => {
  const client: Record<string, unknown> = {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string } }) =>
        state.users.find((u) => u.id === where.id) ?? null
      ),
      findMany: vi.fn(async () => []),
    },
    userSession: {
      findUnique: vi.fn(async ({ where }: { where: { tokenId?: string } }) =>
        state.sessions.find((s) => s.tokenId === where.tokenId) ?? null
      ),
    },
    academySettings: {
      findUnique: vi.fn(async () => ({ ...state.settings })),
      upsert: vi.fn(async ({ update }: { update: Record<string, unknown> }) => {
        Object.assign(state.settings, update, { updatedAt: new Date() });
        return { ...state.settings };
      }),
    },
    academicYear: {
      findMany: vi.fn(async () => state.academicYears),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.academicYears.find((y) => y.id === where.id) ?? null
      ),
      findUniqueOrThrow: vi.fn(async () => state.academicYears[0]),
      findFirstOrThrow: vi.fn(async () => state.academicYears[0]),
    },
    role: {
      findMany: vi.fn(async () => state.roles),
    },
    branch: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.branches.find((b) => b.id === where.id) ?? null
      ),
      findMany: vi.fn(async () => state.branches),
    },
    batch: {
      findMany: vi.fn(async () => state.batches),
    },
    student: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.students.find((s) => s.id === where.id) ?? null
      ),
    },
    studentFeeAssignment: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const assign = state.assignments.find((a) => a.id === where.id);
        if (!assign) return null;
        const st = state.students.find((s) => s.id === assign.studentId)!;
        return { ...assign, student: st };
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const assign = state.assignments.find((a) => a.id === where.id)!;
        const pays = state.payments.filter((p) => p.feeAssignmentId === assign.id);
        return { ...assign, payments: pays };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const assign = state.assignments.find((a) => a.id === where.id)!;
        Object.assign(assign, data);
        return assign;
      }),
      findMany: vi.fn(async () =>
        state.assignments.map((a) => ({
          ...a,
          student: state.students.find((s) => s.id === a.studentId)!,
        }))
      ),
    },
    feePayment: {
      findUnique: vi.fn(async ({ where }: { where: { idempotencyKey?: string } }) => {
        const pay = state.payments.find((p) => p.idempotencyKey === where.idempotencyKey);
        if (!pay) return null;
        return {
          ...pay,
          receipt: state.receipts.find((r) => r.feePaymentId === pay.id) ?? null,
          feeAssignment: state.assignments.find((a) => a.id === pay.feeAssignmentId) ?? null,
        };
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = {
          id: `pay_${state.payments.length + 1}`,
          studentId: String(data.studentId),
          feeAssignmentId: String(data.feeAssignmentId),
          branchId: String(data.branchId),
          amount: Number(data.amount),
          paymentDate: (data.paymentDate as Date) ?? new Date(),
          paymentMethod: data.paymentMethod as PaymentMethod,
          referenceNumber: (data.referenceNumber as string | null) ?? null,
          idempotencyKey: (data.idempotencyKey as string | null) ?? null,
          status: (data.status as PaymentRecordStatus) ?? PaymentRecordStatus.VERIFIED,
          notes: (data.notes as string | null) ?? null,
          recordedByUserId: (data.recordedByUserId as string | null) ?? null,
          isCorrection: Boolean(data.isCorrection),
          isRefund: Boolean(data.isRefund),
          correctionReason: (data.correctionReason as string | null) ?? null,
        };
        state.payments.push(created);
        return created;
      }),
      findMany: vi.fn(async () =>
        state.payments.map((p) => ({
          ...p,
          student: state.students.find((s) => s.id === p.studentId)!,
          branch: state.branches.find((b) => b.id === p.branchId)!,
          receipt: state.receipts.find((r) => r.feePaymentId === p.id) ?? null,
          feeAssignment: state.assignments.find((a) => a.id === p.feeAssignmentId)!,
          recordedBy: { fullName: 'Super Admin' },
        }))
      ),
    },
    receipt: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = {
          id: `rcpt_${state.receipts.length + 1}`,
          receiptNumber: String(data.receiptNumber),
          feePaymentId: String(data.feePaymentId),
          studentId: String(data.studentId),
          branchId: String(data.branchId),
          studentName: String(data.studentName),
          studentCode: String(data.studentCode),
          className: String(data.className),
          courseName: String(data.courseName),
          batchName: (data.batchName as string | null) ?? null,
          totalCourseFees: data.totalCourseFees !== undefined ? Number(data.totalCourseFees) : null,
          previouslyPaid: data.previouslyPaid !== undefined ? Number(data.previouslyPaid) : null,
          amountPaid: Number(data.amountPaid),
          amountInWords: (data.amountInWords as string | null) ?? null,
          paymentMethod: String(data.paymentMethod),
          previousBalance: Number(data.previousBalance),
          remainingBalance: Number(data.remainingBalance),
          transactionRef: (data.transactionRef as string | null) ?? null,
          paymentDate: (data.paymentDate as Date) ?? new Date(),
          issuedBy: String(data.issuedBy),
          createdAt: new Date(),
        };
        state.receipts.push(created);
        return created;
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const rcp = state.receipts.find((r) => r.id === where.id);
        if (!rcp) return null;
        const pay = state.payments.find((p) => p.id === rcp.feePaymentId) ?? null;
        const assign = pay ? state.assignments.find((a) => a.id === pay.feeAssignmentId) ?? null : null;
        const st = state.students.find((s) => s.id === rcp.studentId) ?? null;
        return {
          ...rcp,
          branch: state.branches.find((b) => b.id === rcp.branchId) ?? null,
          feePayment: pay
            ? {
                feeAssignmentId: pay.feeAssignmentId,
                status: pay.status,
                isRefund: pay.isRefund,
                feeAssignment: assign
                  ? {
                      id: assign.id,
                      remainingAmount: assign.remainingAmount,
                      discountAmount: assign.discountAmount,
                      scholarshipAmount: assign.scholarshipAmount,
                      academicYear: { name: '2026-27' },
                    }
                  : null,
              }
            : null,
          student: st
            ? {
                mobile: st.mobile,
                fatherName: st.fatherName,
                academicYear: st.academicYear,
                parents: st.parents,
              }
            : null,
        };
      }),
    },
    notification: {
      createMany: vi.fn(async () => ({ count: 0 })),
    },
    activityLog: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
    },
    $queryRaw: vi.fn(async () => [1]),
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(client)),
  };

  return { prisma: client };
});

import { createApp } from '../app.js';
import { env } from '../config/env.js';

const app = createApp();

function signSuperAdminToken() {
  return jwt.sign({ userId: 'user_super_1', tokenId: 'tok_super_1' }, env.jwtSecret, {
    expiresIn: '1h',
  });
}

describe('Cash-Only Fees, Receipt GSTIN, Retired Razorpay & Reports', () => {
  const token = signSuperAdminToken();

  beforeEach(() => {
    state.payments = [];
    state.receipts = [];
    state.seqCounter = 0;
    state.settings.gstNumber = null;
    state.assignments[0].paidAmount = 0;
    state.assignments[0].remainingAmount = 60000;
    state.assignments[0].status = FeeStatus.PENDING;
  });

  it('retires Razorpay and payment-link routes cleanly with 404', async () => {
    const orderRes = await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${token}`)
      .send({ studentId: 'stu_1', feeAssignmentId: 'assign_1', amount: 5000 });
    expect(orderRes.status).toBe(404);

    const webhookRes = await request(app).post('/api/payments/razorpay/webhook').send({});
    expect(webhookRes.status).toBe(404);

    const linkRes = await request(app)
      .post('/api/payment-links')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(linkRes.status).toBe(404);

    const hostedPayRes = await request(app).get('/pay/sample-token');
    expect(hostedPayRes.status).toBe(404);
  });

  it('records Cash and Online manual fee payments, immediately issues receipt, and rejects legacy gateway sub-modes', async () => {
    for (const rejectedMethod of ['UPI', 'BANK_TRANSFER', 'CHEQUE']) {
      const badPay = await request(app)
        .post('/api/payments/record')
        .set('Authorization', `Bearer ${token}`)
        .send({
          studentId: 'stu_1',
          feeAssignmentId: 'assign_1',
          amount: 10000,
          paymentMethod: rejectedMethod,
        });
      expect(badPay.status).toBe(400);
    }

    const badAdmission = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${token}`)
      .send({
        firstName: 'Kiran',
        lastName: 'Patel',
        fatherName: 'Ramesh Patel',
        mobile: '9876511111',
        branchId: 'br_unai',
        courseId: 'course_jee',
        classId: 'cls_12',
        batchId: 'batch_m1',
        studentType: 'HOSTELLER',
        totalCourseFees: 50000,
        initialPayment: { amount: 5000, paymentMethod: 'UPI' },
      });
    expect(badAdmission.status).toBe(400);

    const cashPay = await request(app)
      .post('/api/payments/record')
      .set('Authorization', `Bearer ${token}`)
      .send({
        studentId: 'stu_1',
        feeAssignmentId: 'assign_1',
        amount: 20000,
        paymentMethod: 'CASH',
        notes: 'First installment paid at desk',
      });

    expect(cashPay.status).toBe(201);
    expect(cashPay.body.payment.paymentMethod).toBe('CASH');
    expect(cashPay.body.receipt.receiptNumber).toBe('LA-UNAI-26-27-0001');
    expect(cashPay.body.receipt.paymentMethod).toBe('CASH');
    expect(Number(cashPay.body.assignment.remainingAmount)).toBe(40000);

    const onlinePay = await request(app)
      .post('/api/payments/record')
      .set('Authorization', `Bearer ${token}`)
      .send({
        studentId: 'stu_1',
        feeAssignmentId: 'assign_1',
        amount: 10000,
        paymentMethod: 'ONLINE_GATEWAY',
        notes: 'Online transfer verified by admin',
      });

    expect(onlinePay.status).toBe(201);
    expect(onlinePay.body.payment.paymentMethod).toBe('ONLINE_GATEWAY');
    expect(onlinePay.body.payment.referenceNumber).toMatch(/^ONLINE-/);
    expect(onlinePay.body.receipt.receiptNumber).toBe('LA-UNAI-26-27-0002');
    expect(onlinePay.body.receipt.paymentMethod).toBe('ONLINE_GATEWAY');
    expect(Number(onlinePay.body.assignment.remainingAmount)).toBe(30000);
  });

  it('validates strict 15-character GSTIN, normalizes uppercase, and generates receipt details/PDF with or without GSTIN', async () => {
    const cashPay = await request(app)
      .post('/api/payments/record')
      .set('Authorization', `Bearer ${token}`)
      .send({
        studentId: 'stu_1',
        feeAssignmentId: 'assign_1',
        amount: 15000,
        paymentMethod: 'CASH',
      });
    const receiptId = cashPay.body.receipt.id as string;

    // Receipt before GSTIN is configured must expose null GSTIN (no fake value) and no verification QR
    const detailUnconfigured = await request(app)
      .get(`/api/receipts/${receiptId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(detailUnconfigured.status).toBe(200);
    expect(detailUnconfigured.body.settings.gstNumber).toBeNull();
    expect(detailUnconfigured.body.receiptQrDataUrl).toBeUndefined();
    expect(detailUnconfigured.body.paymentCommunication).toBeUndefined();

    const pdfUnconfigured = await request(app)
      .get(`/api/receipts/${receiptId}/pdf`)
      .set('Authorization', `Bearer ${token}`);
    expect(pdfUnconfigured.status).toBe(200);
    expect(pdfUnconfigured.body.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(pdfUnconfigured.body.toString('latin1')).toContain('/Count 1');

    // Invalid GSTIN must be rejected
    const badGst = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ gstNumber: 'INVALID-GST' });
    expect(badGst.status).toBe(400);

    // Valid 15-char GSTIN with surrounding whitespace/lowercase is trimmed and uppercased
    const goodGst = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ gstNumber: ' 24aabcu9603r1zm ' });
    expect(goodGst.status).toBe(200);
    expect(goodGst.body.gstNumber).toBe('24AABCU9603R1ZM');

    const settingsGet = await request(app)
      .get('/api/settings')
      .set('Authorization', `Bearer ${token}`);
    expect(settingsGet.status).toBe(200);
    expect(settingsGet.body.integrations.cashCollectionOnly).toBe(true);
    expect(settingsGet.body.integrations.gstConfigured).toBe(true);
    expect(settingsGet.body.integrations.razorpayConfigured).toBeUndefined();

    const detailConfigured = await request(app)
      .get(`/api/receipts/${receiptId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(detailConfigured.status).toBe(200);
    expect(detailConfigured.body.settings.gstNumber).toBe('24AABCU9603R1ZM');
  });

  it('produces batch-wise and month-wise fee collection reports and exports XLSX/PDF', async () => {
    await request(app)
      .post('/api/payments/record')
      .set('Authorization', `Bearer ${token}`)
      .send({
        studentId: 'stu_1',
        feeAssignmentId: 'assign_1',
        amount: 25000,
        paymentMethod: 'CASH',
        paymentDate: '2026-11-15T10:00:00.000Z',
      });

    await request(app)
      .post('/api/payments/record')
      .set('Authorization', `Bearer ${token}`)
      .send({
        studentId: 'stu_1',
        feeAssignmentId: 'assign_1',
        amount: 15000,
        paymentMethod: 'CASH',
        paymentDate: '2026-12-10T10:00:00.000Z',
      });

    const summaryRes = await request(app)
      .get('/api/reports/summary')
      .set('Authorization', `Bearer ${token}`);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.batchWise).toHaveLength(1);
    expect(summaryRes.body.batchWise[0].collected).toBe(40000);
    expect(summaryRes.body.batchWise[0].pending).toBe(20000);
    expect(summaryRes.body.monthWise).toHaveLength(2);
    expect(summaryRes.body.monthWise[0].monthKey).toBe('2026-11');
    expect(summaryRes.body.monthWise[0].netCollected).toBe(25000);
    expect(summaryRes.body.monthWise[1].monthKey).toBe('2026-12');
    expect(summaryRes.body.monthWise[1].netCollected).toBe(15000);

    const xlsxRes = await request(app)
      .get('/api/reports/export/xlsx?reportType=monthly')
      .set('Authorization', `Bearer ${token}`);
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers['content-type']).toContain('spreadsheetml.sheet');

    const monthlyPdfRes = await request(app)
      .get('/api/reports/export/pdf?reportType=monthly')
      .set('Authorization', `Bearer ${token}`);
    expect(monthlyPdfRes.status).toBe(200);
    expect(monthlyPdfRes.headers['content-type']).toContain('application/pdf');
    expect(monthlyPdfRes.body.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const batchPdfRes = await request(app)
      .get('/api/reports/export/pdf?reportType=batch')
      .set('Authorization', `Bearer ${token}`);
    expect(batchPdfRes.status).toBe(200);
    expect(batchPdfRes.body.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });
});
