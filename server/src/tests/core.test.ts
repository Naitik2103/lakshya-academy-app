import { describe, expect, it, vi } from 'vitest';
import { FeeStatus, RoleType, type AcademySettings, type Branch, type Prisma, type Receipt } from '@prisma/client';
import { computeFeeLedger } from '../services/feeCalculator.js';
import {
  formatGstinDisplay,
  INDIAN_GSTIN_REGEX,
  LakshyaPdfBuilder,
  OFFICIAL_RECEIPT_EMAIL,
  resolveFounderSignaturePath,
} from '../services/pdfDesignSystem.js';
import { buildReceiptPdfBuffer } from '../services/receiptPdf.js';
import {
  aggregateMonthWiseCollections,
  buildFinancialAndModuleReportPdf,
} from '../services/reportPdf.js';
import {
  nextReceiptNumber,
  nextStudentCode,
  resolveAcademicYearSegment,
  resolveShortAcademicYearSegment,
} from '../services/sequenceService.js';
import { resolveStaffPermissions } from '../services/staffPermissions.js';
import { amountToIndianWords } from '../utils/numberToWords.js';
import { formatStudentReference } from '../utils/studentReference.js';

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

describe('GSTIN Formatting & Month-Wise Aggregation', () => {
  it('validates 15-character Indian GSTIN and formats unconfigured fallback safely', () => {
    expect(INDIAN_GSTIN_REGEX.test('24AABCU9603R1ZM')).toBe(true);
    expect(INDIAN_GSTIN_REGEX.test('INVALID123')).toBe(false);
    expect(formatGstinDisplay(null)).toBe('GSTIN: Not Configured');
    expect(formatGstinDisplay(' 24aabcu9603r1zm ')).toBe('GSTIN: 24AABCU9603R1ZM');
  });

  it('aggregates month-wise cash collections and refunds in IST', async () => {
    const summary = aggregateMonthWiseCollections([
      { amount: 15000, paymentDate: new Date('2026-11-30T19:30:00.000Z'), paymentMethod: 'CASH', isRefund: false },
      { amount: 10000, paymentDate: new Date('2026-12-05T10:00:00.000Z'), paymentMethod: 'CASH', isRefund: false },
      { amount: -2000, paymentDate: new Date('2026-12-10T10:00:00.000Z'), paymentMethod: 'CASH', isRefund: true },
    ]);

    expect(summary).toHaveLength(1);
    expect(summary[0].monthKey).toBe('2026-12');
    expect(summary[0].transactionCount).toBe(2);
    expect(summary[0].refundCount).toBe(1);
    expect(summary[0].grossCollected).toBe(25000);
    expect(summary[0].refunded).toBe(2000);
    expect(summary[0].netCollected).toBe(23000);
    expect(summary[0].cashCollected).toBe(25000);

    const settings = {
      id: 'default',
      academyName: 'Lakshya Academy',
      tagline: 'HERE WE CREATE AWAKENED MINDS',
      email: 'accounts@lakshyaacademy.edu.in',
      phone: '9876543210',
      address: 'Unai, Gujarat',
      gstNumber: null,
      receiptPrefix: 'LA',
      receiptFormat: 'ACADEMIC_YEAR_SLASH',
      receiptFooterNote: 'Official cash fee receipt.',
      authorizedSignatory: 'Controller of Finance',
    } as unknown as AcademySettings;

    const monthlyPdf = await buildFinancialAndModuleReportPdf({
      reportType: 'monthly',
      settings,
      payments: [
        {
          id: 'p1',
          amount: 15000,
          paymentDate: new Date('2026-12-05T10:00:00.000Z'),
          paymentMethod: 'CASH',
          referenceNumber: 'CASH-1001',
          isRefund: false,
          isCorrection: false,
          correctionReason: null,
          notes: null,
          student: {
            studentCode: 'LA-UNAI-2026-0001',
            fullName: 'Aarav Patel',
            course: { name: 'JEE Foundation' },
            batch: { id: 'b1', name: 'Morning Batch', code: 'JEE-M1' },
          },
          branch: { id: 'br1', name: 'Unai' },
          receipt: { id: 'r1', receiptNumber: 'LA-UNAI-26-27-0001' },
        },
      ],
      assignments: [],
      batches: [],
    });
    expect(monthlyPdf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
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
      paymentMethod: 'CASH',
      previousBalance: 45000,
      remainingBalance: 30000,
      transactionRef: 'CASH-1733911200',
      paymentDate: new Date('2026-12-11T10:00:00Z'),
      issuedBy: 'Arjun Rajeshbhai Mehta (Controller)',
      createdAt: new Date('2026-12-11T10:00:00Z'),
    } as unknown as Receipt;

    expect(resolveFounderSignaturePath()).toBeTruthy();
    const tableSpy = vi.spyOn(LakshyaPdfBuilder.prototype, 'drawTable');
    const textSpy = vi.spyOn(LakshyaPdfBuilder.prototype, 'drawKeyValueCard');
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
    // Confirm single-page A4 receipt output (/Count 1 in PDF page tree) and zero QR verification block
    const pdfLatin = pdf.toString('latin1');
    expect(pdfLatin).toContain('/Count 1');
    expect(pdfLatin).not.toContain('OFFICIAL RECEIPT VERIFICATION QR');
    expect(OFFICIAL_RECEIPT_EMAIL).toBe('lakshyaacademyonline12@gmail.com');
    const tableCall = tableSpy.mock.calls[0]?.[0];
    expect(tableCall?.rows.some((r) => String(r.desc).includes('Balance Before Payment'))).toBe(false);
    expect(tableCall?.rows.some((r) => String(r.desc).includes('Total Course Fees'))).toBe(true);
    expect(tableCall?.rows.some((r) => String(r.desc).includes('Previously Paid'))).toBe(true);
    expect(tableCall?.rows.some((r) => String(r.desc).includes('Current Payment'))).toBe(true);
    expect(tableCall?.totalsRow?.desc).toBe('Remaining Balance');
    const builderInstance = tableSpy.mock.instances[0];
    expect(builderInstance.headerOptions.contactLines).toContain('Email: lakshyaacademyonline12@gmail.com');
    const metaCardCall = textSpy.mock.calls[0];
    expect(metaCardCall?.[0]).toBe('Student Details');
    expect(metaCardCall?.[1]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Student Reference', value: 'LA-UNAI-2026-0002' }),
      ])
    );
    tableSpy.mockRestore();
    textSpy.mockRestore();

    // Receipt with Batch Code + Batch Name + Branch Name + Roll Number renders structured Student Reference
    const refTextSpy = vi.spyOn(LakshyaPdfBuilder.prototype, 'drawKeyValueCard');
    await buildReceiptPdfBuffer({
      receipt: {
        ...receipt,
        studentName: 'Jahanavi Rajubhai Patel',
        batchName: 'NEET DROPPER BATCH 2027',
      },
      branch,
      settings,
      enrichment: {
        student: {
          rollNumber: '01',
          batch: { code: 'DP27', name: 'NEET DROPPER BATCH 2027' },
          branch: { name: 'Unai Branch' },
          academicYear: { name: '2026-27' },
        },
      },
    });
    expect(refTextSpy.mock.calls[0]?.[1]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Student Name', value: 'Jahanavi Rajubhai Patel' }),
        expect.objectContaining({ label: 'Student Reference', value: 'DP27-NEET-DROPPER-UNAI-01' }),
        expect.objectContaining({ label: 'Roll Number', value: '01' }),
      ])
    );
    refTextSpy.mockRestore();

    const cleanTextSpy = vi.spyOn(LakshyaPdfBuilder.prototype, 'drawKeyValueCard');
    const cleanPdf = await buildReceiptPdfBuffer({
      receipt: {
        ...receipt,
        className: '',
        courseName: '',
        batchName: 'NEET DROPPER BATCH 2027',
      },
      branch,
      settings,
      enrichment: {
        student: {
          rollNumber: '02',
          batch: { code: 'DP27', name: 'NEET DROPPER BATCH 2027' },
          branch: { name: 'Unai Branch' },
        },
      },
    });
    expect(cleanPdf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(cleanPdf.toString('latin1')).toContain('/Count 1');
    const cleanItems = cleanTextSpy.mock.calls[0]?.[1] ?? [];
    expect(cleanItems.some((item) => item.label === 'Class' || item.label === 'Course' || item.label === 'Academic Year')).toBe(false);
    expect(cleanItems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Branch', value: 'Unai Branch' }),
        expect.objectContaining({ label: 'Batch', value: 'NEET DROPPER BATCH 2027' }),
      ])
    );
    cleanTextSpy.mockRestore();
  });

  it('formats composite Student Reference from Batch Code, Batch Name, Branch Name, and Roll Number with safe legacy fallback', () => {
    expect(
      formatStudentReference({
        batchCode: 'DP27',
        batchName: 'NEET DROPPER BATCH 2027',
        branchName: 'Unai',
        rollNumber: '01',
        studentCode: 'LA-UNAI-2026-0001',
      })
    ).toBe('DP27-NEET-DROPPER-UNAI-01');

    expect(
      formatStudentReference({
        batchCode: 'DP27',
        batchName: 'NEET DROPPER BATCH 2027',
        branchName: 'Unai Branch',
        rollNumber: 'a-12',
        studentCode: 'LA-UNAI-2026-0002',
      })
    ).toBe('DP27-NEET-DROPPER-UNAI-A-12');

    // Different batch with same roll number yields distinct reference
    expect(
      formatStudentReference({
        batchCode: 'JEE-M1',
        batchName: 'JEE Morning Batch 2027',
        branchName: 'Unai Branch',
        rollNumber: '01',
        studentCode: 'LA-UNAI-2026-0003',
      })
    ).toBe('JEE-M1-JEE-MORNING-UNAI-01');

    // Legacy student without rollNumber safely falls back to studentCode
    expect(
      formatStudentReference({
        batchCode: 'DP27',
        batchName: 'NEET DROPPER BATCH 2027',
        branchName: 'Unai Branch',
        rollNumber: null,
        studentCode: 'LA-UNAI-2026-0099',
      })
    ).toBe('LA-UNAI-2026-0099');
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
