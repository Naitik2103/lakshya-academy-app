import crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import { FeeStatus, RoleType, type AcademySettings, type Branch, type Prisma, type Receipt } from '@prisma/client';
import { computeFeeLedger } from '../services/feeCalculator.js';
import {
  generateRazorpaySignature,
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
} from '../services/razorpayService.js';
import { buildReceiptPdfBuffer } from '../services/receiptPdf.js';
import {
  nextReceiptNumber,
  nextStudentCode,
  resolveAcademicYearSegment,
  resolveShortAcademicYearSegment,
} from '../services/sequenceService.js';
import { resolveStaffPermissions } from '../services/staffPermissions.js';
import { amountToIndianWords } from '../utils/numberToWords.js';
import { env } from '../config/env.js';

describe('Fee Ledger Calculator', () => {
  it('computes Remaining Fees = Total + Additional - Discounts - Verified Payments', () => {
    const res = computeFeeLedger({
      baseAmount: 145000,
      additionalCharges: 1500,
      discountAmount: 10000,
      scholarshipAmount: 5000,
      lateFeeAmount: 0,
      verifiedPaymentsTotal: 70000,
      dueDate: new Date('2026-12-25'),
      now: new Date('2026-11-29'),
    });

    expect(res.totalPayable).toBe(131500);
    expect(res.paidAmount).toBe(70000);
    expect(res.remainingAmount).toBe(61500);
    expect(res.status).toBe(FeeStatus.PARTIAL);
  });

  it('marks fee PAID when remaining reaches 0', () => {
    const res = computeFeeLedger({
      baseAmount: 68000,
      additionalCharges: 0,
      discountAmount: 5000,
      verifiedPaymentsTotal: 63000,
      dueDate: new Date('2026-11-01'),
      now: new Date('2026-11-29'),
    });

    expect(res.remainingAmount).toBe(0);
    expect(res.status).toBe(FeeStatus.PAID);
  });

  it('marks fee OVERDUE when past due date with positive balance', () => {
    const res = computeFeeLedger({
      baseAmount: 76000,
      additionalCharges: 500,
      discountAmount: 0,
      verifiedPaymentsTotal: 25000,
      dueDate: new Date('2026-11-10'),
      now: new Date('2026-11-29'),
    });

    expect(res.remainingAmount).toBe(51500);
    expect(res.status).toBe(FeeStatus.OVERDUE);
  });

  it('marks fee PENDING when no payments made and due date is in future', () => {
    const res = computeFeeLedger({
      baseAmount: 50000,
      additionalCharges: 0,
      discountAmount: 0,
      verifiedPaymentsTotal: 0,
      dueDate: new Date('2026-12-20'),
      now: new Date('2026-11-29'),
    });

    expect(res.status).toBe(FeeStatus.PENDING);
  });

  it('marks fee REFUNDED when full payment was refunded', () => {
    const res = computeFeeLedger({
      baseAmount: 50000,
      additionalCharges: 0,
      discountAmount: 0,
      verifiedPaymentsTotal: 0,
      hasRefunds: true,
      dueDate: new Date('2026-12-20'),
      now: new Date('2026-11-29'),
    });

    expect(res.status).toBe(FeeStatus.REFUNDED);
  });
});

describe('Razorpay HMAC Signature & Webhook Verification', () => {
  it('accepts valid HMAC-SHA256 signature and rejects tampered signatures', () => {
    const orderId = 'order_test_123456';
    const paymentId = 'pay_test_abcdef';
    const validSig = generateRazorpaySignature(orderId, paymentId);

    expect(verifyRazorpaySignature({ orderId, paymentId, signature: validSig })).toBe(true);
    expect(verifyRazorpaySignature({ orderId, paymentId, signature: 'tampered_sig' })).toBe(false);
    expect(verifyRazorpaySignature({ orderId: 'order_other', paymentId, signature: validSig })).toBe(false);
  });

  it('verifies webhook payload HMAC signature', () => {
    const rawBody = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1' } } },
    });
    const sig = crypto.createHmac('sha256', env.razorpayWebhookSecret).update(rawBody).digest('hex');

    expect(verifyRazorpayWebhookSignature(rawBody, sig)).toBe(true);
    expect(verifyRazorpayWebhookSignature(rawBody, 'invalid_webhook_sig')).toBe(false);
  });
});

describe('Receipt Helpers & Staff Permissions', () => {
  it('converts INR amounts to Indian words accurately', () => {
    expect(amountToIndianWords(25500)).toBe('Rupees Twenty Five Thousand Five Hundred Only');
    expect(amountToIndianWords(145000)).toBe('Rupees One Lakh Forty Five Thousand Only');
    expect(amountToIndianWords(1250.5)).toBe('Rupees One Thousand Two Hundred Fifty and Fifty Paise Only');
  });

  it('resolves academic year segment for LA/2026-27/0001 and short 26-27 format', () => {
    expect(resolveAcademicYearSegment('2026-27')).toBe('2026-27');
    expect(resolveAcademicYearSegment(null, new Date('2026-06-15'))).toBe('2026-27');
    expect(resolveAcademicYearSegment(null, new Date('2027-02-15'))).toBe('2026-27');
    expect(resolveShortAcademicYearSegment('2026-27')).toBe('26-27');
    expect(resolveShortAcademicYearSegment('2026-2027')).toBe('26-27');
  });

  it('generates branch-scoped Student IDs and Receipt IDs without cross-branch collisions', async () => {
    const seqMap = new Map<string, number>();
    const existingStudents: { studentCode: string }[] = [{ studentCode: 'LA-2026-0001' }];
    const existingReceipts: { receiptNumber: string }[] = [{ receiptNumber: 'LA/2026-27/0001' }];
    const branchCodeMap: Record<string, string> = {
      br_unai: 'UNAI',
      br_surat: 'SURAT',
    };

    const mockTx = {
      branch: {
        findUnique: async ({ where }: { where: { id: string } }) =>
          branchCodeMap[where.id] ? { code: branchCodeMap[where.id] } : null,
      },
      academicYear: {
        findUnique: async () => ({ name: '2026-27' }),
        findFirst: async () => ({ name: '2026-27' }),
      },
      academySettings: {
        findUnique: async () => ({ receiptPrefix: 'LA', receiptFormat: 'ACADEMIC_YEAR_SLASH' }),
      },
      student: {
        findFirst: async ({ where }: { where: { studentCode: { startsWith: string } } }) =>
          existingStudents
            .filter((s) => s.studentCode.startsWith(where.studentCode.startsWith))
            .sort((a, b) => b.studentCode.localeCompare(a.studentCode))[0] ?? null,
      },
      receipt: {
        findFirst: async ({ where }: { where: { receiptNumber: { startsWith: string } } }) =>
          existingReceipts
            .filter((r) => r.receiptNumber.startsWith(where.receiptNumber.startsWith))
            .sort((a, b) => b.receiptNumber.localeCompare(a.receiptNumber))[0] ?? null,
      },
      codeSequence: {
        findUnique: async ({ where }: { where: { key: string } }) =>
          seqMap.has(where.key) ? { key: where.key, currentValue: seqMap.get(where.key)! } : null,
        create: async ({ data }: { data: { key: string; currentValue: number } }) => {
          seqMap.set(data.key, data.currentValue);
          return data;
        },
        update: async ({ where, data }: { where: { key: string }; data: { currentValue: number } }) => {
          seqMap.set(where.key, data.currentValue);
          return { key: where.key, currentValue: data.currentValue };
        },
      },
    } as unknown as Prisma.TransactionClient;

    const unaiStudent1 = await nextStudentCode(mockTx, { branchId: 'br_unai', year: 2026 });
    existingStudents.push({ studentCode: unaiStudent1 });
    const unaiStudent2 = await nextStudentCode(mockTx, { branchId: 'br_unai', year: 2026 });
    const suratStudent1 = await nextStudentCode(mockTx, { branchId: 'br_surat', year: 2026 });
    const legacyStudent2 = await nextStudentCode(mockTx, 2026);

    expect(unaiStudent1).toBe('LA-UNAI-2026-0001');
    expect(unaiStudent2).toBe('LA-UNAI-2026-0002');
    expect(suratStudent1).toBe('LA-SURAT-2026-0001');
    expect(legacyStudent2).toBe('LA-2026-0002');

    const unaiRcpt1 = await nextReceiptNumber(mockTx, { branchId: 'br_unai', academicYearId: 'ay_1' });
    existingReceipts.push({ receiptNumber: unaiRcpt1 });
    const unaiRcpt2 = await nextReceiptNumber(mockTx, { branchId: 'br_unai', academicYearId: 'ay_1' });
    const suratRcpt1 = await nextReceiptNumber(mockTx, { branchId: 'br_surat', academicYearId: 'ay_1' });

    expect(unaiRcpt1).toBe('LA-UNAI-26-27-0001');
    expect(unaiRcpt2).toBe('LA-UNAI-26-27-0002');
    expect(suratRcpt1).toBe('LA-SURAT-26-27-0001');
  });

  it('generates a valid PDF buffer for updated Official Receipt layout', async () => {
    const settings = {
      id: 'default',
      academyName: 'Lakshya Academy',
      tagline: 'HERE WE CREATE AWAKENED MINDS',
      logoUrl: null,
      email: 'info@lakshyaacademy.edu.in',
      phone: '9876543210',
      website: '',
      address: 'Main Campus, Gujarat',
      gstNumber: null,
      defaultCurrency: 'INR',
      receiptPrefix: 'LA',
      receiptFormat: 'ACADEMIC_YEAR_SLASH',
      receiptFooterNote: 'Official fee receipt from Lakshya Academy.',
      authorizedSignatory: 'Controller of Finance & Admissions',
      defaultLateFee: 0,
      reminderDaysBefore: 5,
      reminderOnDueDate: true,
      reminderDaysAfter: 3,
      enableSmsReminders: false,
      enableWhatsappReminders: false,
      updatedAt: new Date(),
    } as unknown as AcademySettings;
    const branch: Branch = {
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
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const receipt = {
      id: 'rcpt_test_1',
      receiptNumber: 'LA-UNAI-26-27-0001',
      feePaymentId: 'pay_test_1',
      studentId: 'stu_test_1',
      branchId: 'br_unai',
      studentName: 'Aarav Naitik Patel',
      studentCode: 'LA-UNAI-2026-0002',
      className: 'Class 12 Science',
      courseName: 'JEE + Board Integrated',
      batchName: 'Morning Rankers Batch',
      totalCourseFees: 65000,
      previouslyPaid: 20000,
      amountPaid: 15000,
      amountInWords: 'Rupees Fifteen Thousand Only',
      paymentMethod: 'ONLINE_GATEWAY',
      previousBalance: 45000,
      remainingBalance: 30000,
      transactionRef: 'pay_Q9xYz123456789',
      paymentDate: new Date('2026-12-11T10:00:00Z'),
      issuedBy: 'Arjun Rajeshbhai Mehta (Controller)',
      createdAt: new Date('2026-12-11T10:00:00Z'),
    } as unknown as Receipt;

    const pdf = await buildReceiptPdfBuffer({
      receipt,
      branch,
      settings,
      enrichment: {
        student: { academicYear: { name: '2026-27' } },
      },
    });
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });

  it('enforces granular staff permissions while keeping admin full access', () => {
    const adminPerms = resolveStaffPermissions({ roleType: RoleType.SUPER_ADMIN });
    expect(adminPerms.canCollectFees).toBe(true);
    expect(adminPerms.canImportExcel).toBe(true);

    const staffPerms = resolveStaffPermissions({
      roleType: RoleType.STAFF,
      staffPermissions: { canCollectFees: true, canIssueReceipts: true },
    });
    expect(staffPerms.canCollectFees).toBe(true);
    expect(staffPerms.canIssueReceipts).toBe(true);
    expect(staffPerms.canRegisterStudents).toBe(false);
    expect(staffPerms.canManageBatches).toBe(false);
  });
});
