import { beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import {
  PaymentMethod,
  PaymentRecordStatus,
  RoleType,
  type AcademySettings,
  type Branch,
  type Receipt,
} from '@prisma/client';

const state = vi.hoisted(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'lakshya-test-jwt-secret-key-2026-secure';
  return {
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
            { enabled: true, permission: { code: 'settings.manage' } },
            { enabled: true, permission: { code: 'receipts.view' } },
            { enabled: true, permission: { code: 'payments.record' } },
          ],
        },
        branch: null,
        teacherProfile: null,
        studentProfile: null,
        parentProfile: null,
      },
      {
        id: 'user_br_unai',
        email: 'unaiadmin@lakshyaacademy.edu.in',
        mobile: '9800000002',
        fullName: 'Unai Branch Admin',
        roleType: 'BRANCH_ADMIN' as RoleType,
        branchId: 'br_unai',
        isActive: true,
        staffPermissions: null,
        role: {
          permissions: [
            { enabled: true, permission: { code: 'receipts.view' } },
            { enabled: true, permission: { code: 'payments.record' } },
          ],
        },
        branch: { id: 'br_unai', code: 'UNAI', name: 'Unai' },
        teacherProfile: null,
        studentProfile: null,
        parentProfile: null,
      },
      {
        id: 'user_staff_1',
        email: 'staff@lakshyaacademy.edu.in',
        mobile: '9800000003',
        fullName: 'Front Desk Staff',
        roleType: 'STAFF' as RoleType,
        branchId: 'br_unai',
        isActive: true,
        staffPermissions: { canCollectFees: true, canIssueReceipts: true },
        role: { permissions: [] },
        branch: { id: 'br_unai', code: 'UNAI', name: 'Unai' },
        teacherProfile: null,
        studentProfile: null,
        parentProfile: null,
      },
      {
        id: 'user_student_1',
        email: 'student@lakshyaacademy.edu.in',
        mobile: '9800000004',
        fullName: 'Urmi Dilipbhai Patel',
        roleType: 'STUDENT' as RoleType,
        branchId: 'br_unai',
        isActive: true,
        staffPermissions: null,
        role: { permissions: [] },
        branch: { id: 'br_unai', code: 'UNAI', name: 'Unai' },
        teacherProfile: null,
        studentProfile: { id: 'stu_unai_1', fullName: 'Urmi Dilipbhai Patel' },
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
      {
        id: 'sess_br_unai',
        userId: 'user_br_unai',
        tokenId: 'tok_br_unai',
        revokedAt: null as Date | null,
        expiresAt: new Date(Date.now() + 3600_000),
      },
      {
        id: 'sess_staff_1',
        userId: 'user_staff_1',
        tokenId: 'tok_staff_1',
        revokedAt: null as Date | null,
        expiresAt: new Date(Date.now() + 3600_000),
      },
      {
        id: 'sess_student_1',
        userId: 'user_student_1',
        tokenId: 'tok_student_1',
        revokedAt: null as Date | null,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    ],
    branches: [
      {
        id: 'br_unai',
        code: 'UNAI',
        name: 'Unai',
        address: 'Near cricket ground, Unai',
        city: 'Unai',
        state: 'Gujarat',
        pincode: '396590',
        phone: '9313400529',
        email: 'unailakshyaacademy@edu.in',
        isActive: true,
        isArchived: false,
      },
      {
        id: 'br_surat',
        code: 'SURAT',
        name: 'Surat Branch',
        address: 'Ring Road, Surat',
        city: 'Surat',
        state: 'Gujarat',
        pincode: '395002',
        phone: '9825009999',
        email: 'surat@lakshyaacademy.edu.in',
        isActive: true,
        isArchived: false,
      },
    ],
    students: [
      {
        id: 'stu_unai_1',
        studentCode: 'LA-UNAI-2026-0001',
        rollNumber: '01',
        fullName: 'Urmi Dilipbhai Patel',
        fatherName: 'Dilipbhai Patel',
        mobile: '9876500001',
        branchId: 'br_unai',
        batchId: 'bat_dp27',
        academicYearId: 'ay_2627',
        branch: { id: 'br_unai', name: 'Unai' },
        batch: { code: 'DP27', name: 'NEET DROPPER 2027' },
        academicYear: { name: '2026-27' },
        parents: [],
        enrollments: [{ branchId: 'br_unai', batchId: 'bat_dp27' }],
      },
      {
        id: 'stu_surat_1',
        studentCode: 'LA-SURAT-2026-0001',
        rollNumber: '01',
        fullName: 'Rohan Desai',
        fatherName: 'Suresh Desai',
        mobile: '9876500002',
        branchId: 'br_surat',
        batchId: 'bat_srt',
        academicYearId: 'ay_2627',
        branch: { id: 'br_surat', name: 'Surat Branch' },
        batch: { code: 'SRT', name: 'Surat JEE Batch' },
        academicYear: { name: '2026-27' },
        parents: [],
        enrollments: [{ branchId: 'br_surat', batchId: 'bat_srt' }],
      },
    ],
    payments: [
      {
        id: 'pay_1',
        studentId: 'stu_unai_1',
        feeAssignmentId: 'assign_1',
        branchId: 'br_unai',
        amount: 3000,
        paymentDate: new Date('2026-12-11T10:00:00.000Z'),
        paymentMethod: 'CASH' as PaymentMethod,
        referenceNumber: 'CASH-1797033596656',
        status: 'VERIFIED' as PaymentRecordStatus,
        isRefund: false,
      },
      {
        id: 'pay_2',
        studentId: 'stu_surat_1',
        feeAssignmentId: 'assign_2',
        branchId: 'br_surat',
        amount: 5000,
        paymentDate: new Date('2026-12-12T10:00:00.000Z'),
        paymentMethod: 'CASH' as PaymentMethod,
        referenceNumber: 'CASH-SURAT-0001',
        status: 'VERIFIED' as PaymentRecordStatus,
        isRefund: false,
      },
    ],
    receipts: [
      {
        id: 'rcpt_unai_1',
        receiptNumber: 'LA-UNAI-26-27-0004',
        feePaymentId: 'pay_1',
        studentId: 'stu_unai_1',
        enrollmentId: 'enr_1',
        branchId: 'br_unai',
        studentName: 'Urmi Dilipbhai Patel',
        studentCode: 'LA-UNAI-2026-0001',
        className: '',
        courseName: '',
        batchName: 'NEET DROPPER 2027',
        rollNumberSnapshot: '01',
        studentReferenceSnapshot: 'DP27-NEET-DROPPER-UNAI-01',
        totalCourseFees: 23000,
        previouslyPaid: 10000,
        amountPaid: 3000,
        amountInWords: 'Rupees Three Thousand Only',
        paymentMethod: 'CASH',
        previousBalance: 13000,
        remainingBalance: 10000,
        transactionRef: 'CASH-1797033596656',
        paymentDate: new Date('2026-12-11T10:00:00.000Z'),
        issuedBy: 'naitik patel',
        createdAt: new Date('2026-12-11T10:00:00.000Z'),
      },
      {
        id: 'rcpt_surat_1',
        receiptNumber: 'LA-SURAT-26-27-0001',
        feePaymentId: 'pay_2',
        studentId: 'stu_surat_1',
        enrollmentId: 'enr_2',
        branchId: 'br_surat',
        studentName: 'Rohan Suresh Desai',
        studentCode: 'LA-SURAT-2026-0001',
        className: '',
        courseName: '',
        batchName: 'Surat JEE Batch',
        rollNumberSnapshot: '01',
        studentReferenceSnapshot: 'SRT-SURAT-JEE-SURAT-01',
        totalCourseFees: 50000,
        previouslyPaid: 0,
        amountPaid: 5000,
        amountInWords: 'Rupees Five Thousand Only',
        paymentMethod: 'CASH',
        previousBalance: 50000,
        remainingBalance: 45000,
        transactionRef: 'CASH-SURAT-0001',
        paymentDate: new Date('2026-12-12T10:00:00.000Z'),
        issuedBy: 'Super Admin',
        createdAt: new Date('2026-12-12T10:00:00.000Z'),
      },
    ],
    academicYears: [
      {
        id: 'ay_2627',
        name: '2026-27',
        startDate: new Date('2026-04-01'),
        endDate: new Date('2027-03-31'),
        isCurrent: true,
      },
    ],
    roles: [{ id: 'role_super', name: 'SUPER_ADMIN' as RoleType, label: 'Super Admin', permissions: [] }],
    settings: {
      id: 'default',
      academyName: 'Lakshya Academy',
      tagline: 'HERE WE CREATE AWAKENED MINDS',
      logoUrl: null as string | null,
      email: 'info@lakshyaacademy.in',
      phone: '7096770083',
      website: '',
      address: 'First Floor, Madhuram Complex, Unai',
      gstNumber: null as string | null,
      defaultCurrency: 'INR',
      receiptPrefix: 'LA',
      receiptFormat: 'ACADEMIC_YEAR_SLASH',
      receiptFooterNote: 'This is a system-generated official fee receipt from Lakshya Academy.',
      authorizedSignatory: 'Controller of Finance & Admissions',
      defaultLateFee: 0,
      reminderDaysBefore: 5,
      reminderOnDueDate: true,
      reminderDaysAfter: 3,
      enableSmsReminders: false,
      enableWhatsappReminders: false,
      updatedAt: new Date('2026-12-15T10:00:00.000Z'),
    },
    auditLogs: [] as Record<string, unknown>[],
  };
});

vi.mock('../config/prisma.js', () => {
  const client: Record<string, unknown> = {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string } }) =>
        state.users.find((u) => u.id === where.id) ?? null
      ),
    },
    userSession: {
      findUnique: vi.fn(async ({ where }: { where: { tokenId?: string } }) =>
        state.sessions.find((s) => s.tokenId === where.tokenId) ?? null
      ),
    },
    academySettings: {
      findUnique: vi.fn(async () => ({ ...state.settings })),
      upsert: vi.fn(
        async ({
          update,
        }: {
          where: { id: string };
          update: Record<string, unknown>;
          create: Record<string, unknown>;
        }) => {
          Object.assign(state.settings, update, { updatedAt: new Date() });
          return { ...state.settings };
        }
      ),
    },
    academicYear: {
      findMany: vi.fn(async () => state.academicYears),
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
    student: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.students.find((s) => s.id === where.id) ?? null
      ),
    },
    receipt: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const rcp = state.receipts.find((r) => r.id === where.id);
        if (!rcp) return null;
        const pay = state.payments.find((p) => p.id === rcp.feePaymentId) ?? null;
        const branch = state.branches.find((b) => b.id === rcp.branchId) ?? null;
        const student = state.students.find((s) => s.id === rcp.studentId) ?? null;
        return {
          ...rcp,
          branch,
          enrollment: student
            ? {
                id: rcp.enrollmentId,
                batchId: student.batchId,
                branchId: student.branchId,
                rollNumber: student.rollNumber,
                studentReferenceSnapshot: rcp.studentReferenceSnapshot,
                branch: student.branch,
                batch: student.batch,
                academicYear: student.academicYear,
              }
            : null,
          feePayment: pay
            ? {
                feeAssignmentId: pay.feeAssignmentId,
                status: pay.status,
                isRefund: pay.isRefund,
                feeAssignment: {
                  id: pay.feeAssignmentId,
                  remainingAmount: rcp.remainingBalance,
                  discountAmount: 0,
                  scholarshipAmount: 0,
                  academicYear: { name: '2026-27' },
                },
              }
            : null,
          student,
        };
      }),
    },
    activityLog: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        state.auditLogs.push(data);
        return data;
      }),
    },
    $queryRaw: vi.fn(async () => [1]),
  };

  return { prisma: client };
});

import { createApp } from '../app.js';
import { env } from '../config/env.js';
import {
  DEFAULT_ACADEMY_ADDRESS,
  LakshyaPdfBuilder,
  OFFICIAL_RECEIPT_EMAIL,
  resolveOfficialAcademyBranding,
} from '../services/pdfDesignSystem.js';
import { buildReceiptPdfBuffer } from '../services/receiptPdf.js';
import { buildFinancialAndModuleReportPdf } from '../services/reportPdf.js';

const app = createApp();

function signToken(userId: string, tokenId: string) {
  return jwt.sign({ userId, tokenId }, env.jwtSecret, { expiresIn: '1h' });
}

describe('Academy Settings Persistence & Dynamic Receipt Address', () => {
  const superToken = signToken('user_super_1', 'tok_super_1');
  const branchAdminToken = signToken('user_br_unai', 'tok_br_unai');
  const staffToken = signToken('user_staff_1', 'tok_staff_1');
  const studentToken = signToken('user_student_1', 'tok_student_1');

  beforeEach(() => {
    state.auditLogs = [];
    state.branches[0].address = 'Near cricket ground, Unai';
    state.branches[0].phone = '9313400529';
    state.branches[1].address = 'Ring Road, Surat';
    state.settings = {
      id: 'default',
      academyName: 'Lakshya Academy',
      tagline: 'HERE WE CREATE AWAKENED MINDS',
      logoUrl: null,
      email: 'info@lakshyaacademy.in',
      phone: '7096770083',
      website: '',
      address: 'First Floor, Madhuram Complex, Unai',
      gstNumber: null,
      defaultCurrency: 'INR',
      receiptPrefix: 'LA',
      receiptFormat: 'ACADEMIC_YEAR_SLASH',
      receiptFooterNote: 'This is a system-generated official fee receipt from Lakshya Academy.',
      authorizedSignatory: 'Controller of Finance & Admissions',
      defaultLateFee: 0,
      reminderDaysBefore: 5,
      reminderOnDueDate: true,
      reminderDaysAfter: 3,
      enableSmsReminders: false,
      enableWhatsappReminders: false,
      updatedAt: new Date('2026-12-15T10:00:00.000Z'),
    };
  });

  it('persists updated academy address via PUT and PATCH and returns it on reopening settings without overwriting other fields', async () => {
    const putRes = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ address: '  18-24, Madhuram Complex, Unai  ' });

    expect(putRes.status).toBe(200);
    expect(putRes.headers['cache-control']).toBe('no-store');
    expect(putRes.body.address).toBe('18-24, Madhuram Complex, Unai');
    // Unrelated fields preserved
    expect(putRes.body.academyName).toBe('Lakshya Academy');
    expect(putRes.body.tagline).toBe('HERE WE CREATE AWAKENED MINDS');
    expect(putRes.body.email).toBe('info@lakshyaacademy.in');
    expect(putRes.body.phone).toBe('7096770083');
    expect(putRes.body.receiptPrefix).toBe('LA');
    expect(putRes.body.defaultCurrency).toBe('INR');
    expect(putRes.body.reminderDaysBefore).toBe(5);
    expect(putRes.body.reminderOnDueDate).toBe(true);
    expect(putRes.body.reminderDaysAfter).toBe(3);
    expect(state.settings.address).toBe('18-24, Madhuram Complex, Unai');

    // Reopening settings returns saved address
    const reopenRes = await request(app)
      .get('/api/settings')
      .set('Authorization', `Bearer ${superToken}`);
    expect(reopenRes.status).toBe(200);
    expect(reopenRes.headers['cache-control']).toBe('no-store');
    expect(reopenRes.body.settings.address).toBe('18-24, Madhuram Complex, Unai');
    expect(reopenRes.body.settings.phone).toBe('7096770083');

    // PATCH endpoint also supports partial update without altering other fields
    const patchRes = await request(app)
      .patch('/api/settings')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ address: '18-24, Madhuram Complex, Unai' });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.address).toBe('18-24, Madhuram Complex, Unai');
    expect(patchRes.body.academyName).toBe('Lakshya Academy');
  });

  it('rejects invalid settings updates without overwriting previously persisted settings', async () => {
    const emptyAddressRes = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ address: '    ' });
    expect(emptyAddressRes.status).toBe(400);

    const invalidEmailRes = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ email: 'not-an-email' });
    expect(invalidEmailRes.status).toBe(400);

    // Persisted value must remain intact after rejected saves
    const checkRes = await request(app)
      .get('/api/settings')
      .set('Authorization', `Bearer ${superToken}`);
    expect(checkRes.status).toBe(200);
    expect(checkRes.body.settings.address).toBe('First Floor, Madhuram Complex, Unai');
    expect(checkRes.body.settings.email).toBe('info@lakshyaacademy.in');
  });

  it('reflects the saved academy address and phone on official receipt API and receipt PDF even when branch has old address', async () => {
    // Save new official address
    const saveRes = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ address: '18-24, Madhuram Complex, Unai' });
    expect(saveRes.status).toBe(200);

    // Receipt detail API must expose the saved academy address (not 'Near cricket ground, Unai')
    const receiptRes = await request(app)
      .get('/api/receipts/rcpt_unai_1')
      .set('Authorization', `Bearer ${superToken}`);
    expect(receiptRes.status).toBe(200);
    expect(receiptRes.headers['cache-control']).toBe('no-store');
    expect(receiptRes.body.settings.address).toBe('18-24, Madhuram Complex, Unai');
    expect(receiptRes.body.branding.address).toBe('18-24, Madhuram Complex, Unai');
    expect(receiptRes.body.branding.phone).toBe('7096770083');
    expect(receiptRes.body.branding.email).toBe(OFFICIAL_RECEIPT_EMAIL);
    expect(receiptRes.body.branding.address).not.toContain('Near cricket ground');

    // Historical receipt/payment ledger amounts must stay completely intact
    expect(receiptRes.body.receipt.receiptNumber).toBe('LA-UNAI-26-27-0004');
    expect(receiptRes.body.receipt.amountPaid).toBe(3000);
    expect(receiptRes.body.receipt.previousBalance).toBe(13000);
    expect(receiptRes.body.receipt.remainingBalance).toBe(10000);
    expect(receiptRes.body.receipt.transactionRef).toBe('CASH-1797033596656');
    expect(receiptRes.body.receipt.studentReference).toBe('DP27-NEET-DROPPER-UNAI-01');

    // Branch record itself was NOT silently overwritten
    expect(state.branches[0].address).toBe('Near cricket ground, Unai');
    expect(state.branches[1].address).toBe('Ring Road, Surat');

    // Receipt PDF endpoint and builder must render the exact saved academy address
    const pdfRes = await request(app)
      .get('/api/receipts/rcpt_unai_1/pdf')
      .set('Authorization', `Bearer ${superToken}`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['cache-control']).toBe('no-store');
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect((pdfRes.body as Buffer).subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect((pdfRes.body as Buffer).toString('latin1')).toContain('/Count 1');

    const drawSpy = vi.spyOn(LakshyaPdfBuilder.prototype, 'drawTable');
    await buildReceiptPdfBuffer({
      receipt: state.receipts[0] as unknown as Receipt,
      branch: state.branches[0] as unknown as Branch,
      settings: state.settings as unknown as AcademySettings,
    });
    const receiptBuilder = drawSpy.mock.instances[0];
    expect(receiptBuilder.headerOptions.branchLine).toBe('18-24, Madhuram Complex, Unai');
    expect(receiptBuilder.headerOptions.contactLines).toContain('Phone: 7096770083');
    expect(receiptBuilder.headerOptions.contactLines).toContain(`Email: ${OFFICIAL_RECEIPT_EMAIL}`);
    drawSpy.mockRestore();

    // Report PDFs with branch scope must also show saved AcademySettings address
    const reportSpy = vi.spyOn(LakshyaPdfBuilder.prototype, 'drawKpiRow');
    await buildFinancialAndModuleReportPdf({
      reportType: 'collections',
      settings: state.settings as unknown as AcademySettings,
      branch: state.branches[0] as unknown as Branch,
      payments: [],
      assignments: [],
      batches: [],
    });
    const reportBuilder = reportSpy.mock.instances[0];
    expect(reportBuilder.headerOptions.branchLine).toBe('18-24, Madhuram Complex, Unai');
    reportSpy.mockRestore();

    // Dynamic proof: changing Settings address updates receipt & PDF dynamically without hardcoding
    const secondUpdate = await request(app)
      .patch('/api/settings')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ address: 'Unit 24, Madhuram Plaza, Unai' });
    expect(secondUpdate.status).toBe(200);

    const dynamicReceiptRes = await request(app)
      .get('/api/receipts/rcpt_unai_1')
      .set('Authorization', `Bearer ${superToken}`);
    expect(dynamicReceiptRes.status).toBe(200);
    expect(dynamicReceiptRes.body.branding.address).toBe('Unit 24, Madhuram Plaza, Unai');

    // Underlying payment record remains completely untouched
    expect(state.payments[0].amount).toBe(3000);
    expect(state.payments[0].paymentMethod).toBe('CASH');
    expect(state.payments[0].referenceNumber).toBe('CASH-1797033596656');
  });

  it('enforces RBAC so unauthorized users cannot modify settings and branch scoping remains enforced', async () => {
    // Unauthenticated
    const unauthRes = await request(app)
      .put('/api/settings')
      .send({ address: 'Hacked Address' });
    expect(unauthRes.status).toBe(401);

    // BRANCH_ADMIN, STAFF, STUDENT cannot modify settings
    for (const token of [branchAdminToken, staffToken, studentToken]) {
      const putRes = await request(app)
        .put('/api/settings')
        .set('Authorization', `Bearer ${token}`)
        .send({ address: 'Unauthorized Address Change' });
      expect(putRes.status).toBe(403);

      const patchRes = await request(app)
        .patch('/api/settings')
        .set('Authorization', `Bearer ${token}`)
        .send({ address: 'Unauthorized Address Change' });
      expect(patchRes.status).toBe(403);
    }

    // BRANCH_ADMIN remains scoped strictly to their assigned branch for receipts and branch data
    const ownBranchReceipt = await request(app)
      .get('/api/receipts/rcpt_unai_1')
      .set('Authorization', `Bearer ${branchAdminToken}`);
    expect(ownBranchReceipt.status).toBe(200);

    const otherBranchReceipt = await request(app)
      .get('/api/receipts/rcpt_surat_1')
      .set('Authorization', `Bearer ${branchAdminToken}`);
    expect(otherBranchReceipt.status).toBe(403);

    const otherBranchRead = await request(app)
      .get('/api/branches/br_surat')
      .set('Authorization', `Bearer ${branchAdminToken}`);
    expect(otherBranchRead.status).toBe(403);

    const branchEditAttempt = await request(app)
      .put('/api/branches/br_unai')
      .set('Authorization', `Bearer ${branchAdminToken}`)
      .send({ address: 'Unauthorized Branch Edit' });
    expect(branchEditAttempt.status).toBe(403);

    // Original settings remain untouched
    expect(state.settings.address).toBe('First Floor, Madhuram Complex, Unai');
  });

  it('falls back safely to branch address only when AcademySettings.address is empty, and defaults to 18-24, Madhuram Complex, Unai', () => {
    expect(DEFAULT_ACADEMY_ADDRESS).toBe('18-24, Madhuram Complex, Unai');

    const withBlankSettings = resolveOfficialAcademyBranding(
      {
        ...state.settings,
        address: '   ',
        phone: '',
      } as unknown as AcademySettings,
      state.branches[1] as unknown as Branch
    );
    expect(withBlankSettings.address).toBe('Surat Branch, Ring Road, Surat, Surat, 395002');
    expect(withBlankSettings.phone).toBe('9825009999');

    const withNoBranchOrSettings = resolveOfficialAcademyBranding(
      {
        ...state.settings,
        address: '',
      } as unknown as AcademySettings,
      null
    );
    expect(withNoBranchOrSettings.address).toBe('18-24, Madhuram Complex, Unai');
  });
});
