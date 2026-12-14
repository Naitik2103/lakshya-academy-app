import { beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { FeeStatus, PaymentMethod, PaymentRecordStatus, RoleType, StudentType } from '@prisma/client';
import {
  buildPaymentMethodPrismaFilter,
  getIstDateKey,
  getIstReportingWindows,
  manualPaymentMethodSchema,
  normalizeStudentTypeFilter,
  summarizePaymentsCashOnline,
} from '../utils/feeClassification.js';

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
          { enabled: true, permission: { code: 'students.view' } },
          { enabled: true, permission: { code: 'students.create' } },
          { enabled: true, permission: { code: 'students.edit' } },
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
      address: 'Station Road',
      city: 'Navsari',
      state: 'Gujarat',
      pincode: '396590',
      phone: '9876543210',
      email: 'unai@lakshya.edu.in',
      isActive: true,
    },
  ],
  courses: [{ id: 'course_jee', code: 'JEE', name: 'JEE Foundation', defaultFee: 60000 }],
  classes: [
    { id: 'cls_11', name: 'Class 11 Science', courseId: 'course_jee', branchId: 'br_unai' },
    { id: 'cls_12', name: 'Class 12 Science', courseId: 'course_jee', branchId: 'br_unai' },
  ],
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
    {
      id: 'batch_e1',
      code: 'JEE-E1',
      name: 'Evening Achievers',
      timing: '04:00 PM',
      branchId: 'br_unai',
      courseId: 'course_jee',
      classId: 'cls_11',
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
  roles: [
    { id: 'role_student', name: 'STUDENT' as RoleType, label: 'Student', permissions: [] },
    { id: 'role_parent', name: 'PARENT' as RoleType, label: 'Parent', permissions: [] },
  ],
  students: [] as Array<{
    id: string;
    studentCode: string;
    fullName: string;
    fatherName: string;
    motherName: string | null;
    mobile: string;
    email: string | null;
    branchId: string;
    courseId: string;
    classId: string;
    batchId: string;
    academicYearId: string;
    studentType: StudentType | null;
    status: string;
    isActive: boolean;
    admissionDate: Date;
    createdAt: Date;
  }>,
  parents: [] as Array<{ id: string; fullName: string; mobile: string }>,
  assignments: [] as Array<{
    id: string;
    studentId: string;
    academicYearId: string;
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
  }>,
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
  seqCounter: 0,
  settings: {
    id: 'default',
    academyName: 'Lakshya Academy',
    tagline: 'HERE WE CREATE AWAKENED MINDS',
    logoUrl: null,
    email: 'accounts@lakshyaacademy.edu.in',
    phone: '9876543210',
    website: '',
    address: 'Station Road, Unai',
    gstNumber: null,
    defaultCurrency: 'INR',
    receiptPrefix: 'LA',
    receiptFormat: 'ACADEMIC_YEAR_SLASH',
    receiptFooterNote: 'Official Receipt',
    authorizedSignatory: 'Jignesh Chaudhari',
    defaultLateFee: 0,
    reminderDaysBefore: 5,
    reminderOnDueDate: true,
    reminderDaysAfter: 3,
    enableSmsReminders: false,
    enableWhatsappReminders: false,
    updatedAt: new Date(),
  },
}));

function matchPaymentMethodWhere(actual: PaymentMethod | string, cond: unknown): boolean {
  if (!cond) return true;
  if (typeof cond === 'string') return actual === cond;
  if (typeof cond === 'object' && cond !== null && 'in' in cond) {
    const arr = (cond as { in: string[] }).in;
    return arr.includes(String(actual));
  }
  return true;
}

function matchStudentWhere(
  s: (typeof state.students)[number],
  where: Record<string, unknown> | undefined
): boolean {
  if (!where) return true;
  if (where.branchId && s.branchId !== where.branchId) return false;
  if (where.academicYearId && s.academicYearId !== where.academicYearId) return false;
  if (where.classId && s.classId !== where.classId) return false;
  if (where.batchId && s.batchId !== where.batchId) return false;
  if (where.studentType !== undefined && s.studentType !== where.studentType) return false;
  if (Array.isArray(where.OR)) {
    const matchesAny = where.OR.some((clause: Record<string, unknown>) => {
      if (clause.fullName && typeof clause.fullName === 'object') {
        const needle = String((clause.fullName as { contains?: string }).contains ?? '').toLowerCase();
        return s.fullName.toLowerCase().includes(needle);
      }
      if (clause.studentCode && typeof clause.studentCode === 'object') {
        const needle = String((clause.studentCode as { contains?: string }).contains ?? '').toLowerCase();
        return s.studentCode.toLowerCase().includes(needle);
      }
      if (clause.batch && typeof clause.batch === 'object') {
        const b = state.batches.find((x) => x.id === s.batchId);
        const needle = String(((clause.batch as { name?: { contains?: string } }).name?.contains) ?? '').toLowerCase();
        return Boolean(b?.name.toLowerCase().includes(needle));
      }
      return false;
    });
    if (!matchesAny) return false;
  }
  return true;
}

function enrichStudent(s: (typeof state.students)[number]) {
  return {
    ...s,
    branch: state.branches.find((b) => b.id === s.branchId)!,
    course: state.courses.find((c) => c.id === s.courseId)!,
    academicClass: state.classes.find((c) => c.id === s.classId)!,
    batch: state.batches.find((b) => b.id === s.batchId)!,
    academicYear: state.academicYears.find((y) => y.id === s.academicYearId)!,
    parents: [],
  };
}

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
    nextStudentCode: vi.fn(async () => {
      state.seqCounter += 1;
      return `LA-UNAI-2026-${String(state.seqCounter).padStart(4, '0')}`;
    }),
  };
});

vi.mock('../config/prisma.js', () => {
  const client: Record<string, unknown> = {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string } }) =>
        state.users.find((u) => u.id === where.id) ?? null
      ),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
    },
    userSession: {
      findUnique: vi.fn(async ({ where }: { where: { tokenId?: string } }) =>
        state.sessions.find((s) => s.tokenId === where.tokenId) ?? null
      ),
    },
    academySettings: {
      findUnique: vi.fn(async () => ({ ...state.settings })),
    },
    role: {
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { name: RoleType } }) =>
        state.roles.find((r) => r.name === where.name)!
      ),
    },
    branch: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.branches.find((b) => b.id === where.id) ?? null
      ),
      findMany: vi.fn(async () => state.branches),
    },
    course: {
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.courses.find((c) => c.id === where.id)!
      ),
    },
    academicClass: {
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.classes.find((c) => c.id === where.id)!
      ),
    },
    batch: {
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.batches.find((b) => b.id === where.id)!
      ),
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.batches.filter((b) => {
          if (where?.branchId && b.branchId !== where.branchId) return false;
          if (where?.academicYearId && b.academicYearId !== where.academicYearId) return false;
          if (where?.classId && b.classId !== where.classId) return false;
          if (where?.id && b.id !== where.id) return false;
          return true;
        })
      ),
    },
    academicYear: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.academicYears.find((y) => y.id === where.id) ?? null
      ),
      findUniqueOrThrow: vi.fn(async () => state.academicYears[0]),
      findFirst: vi.fn(async () => state.academicYears[0]),
      findFirstOrThrow: vi.fn(async () => state.academicYears[0]),
    },
    parent: {
      findUnique: vi.fn(async ({ where }: { where: { mobile?: string } }) =>
        state.parents.find((p) => p.mobile === where.mobile) ?? null
      ),
      create: vi.fn(async ({ data }: { data: { fullName: string; mobile: string } }) => {
        const created = { id: `par_${state.parents.length + 1}`, ...data };
        state.parents.push(created);
        return created;
      }),
    },
    studentParent: {
      create: vi.fn(async () => ({ id: 'sp_1' })),
    },
    student: {
      count: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.students.filter((s) => matchStudentWhere(s, where)).length
      ),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.students
          .filter((s) => matchStudentWhere(s, where))
          .map((s) => ({
            ...enrichStudent(s),
            feeAssignments: state.assignments.filter((a) => a.studentId === s.id),
          }))
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const s = state.students.find((x) => x.id === where.id);
        return s ? enrichStudent(s) : null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = {
          id: `stu_${state.students.length + 1}`,
          studentCode: String(data.studentCode),
          fullName: String(data.fullName),
          fatherName: String(data.fatherName),
          motherName: (data.motherName as string | null) ?? null,
          mobile: String(data.mobile),
          email: (data.email as string | null) ?? null,
          branchId: String(data.branchId),
          courseId: String(data.courseId),
          classId: String(data.classId),
          batchId: String(data.batchId),
          academicYearId: String(data.academicYearId),
          studentType: (data.studentType as StudentType | null) ?? null,
          status: String(data.status ?? 'ACTIVE'),
          isActive: Boolean(data.isActive ?? true),
          admissionDate: (data.admissionDate as Date) ?? new Date(),
          createdAt: new Date(),
        };
        state.students.push(created);
        return enrichStudent(created);
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const s = state.students.find((x) => x.id === where.id)!;
        for (const [k, v] of Object.entries(data)) {
          if (v !== undefined) {
            (s as Record<string, unknown>)[k] = v;
          }
        }
        return enrichStudent(s);
      }),
    },
    studentFeeAssignment: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = {
          id: `assign_${state.assignments.length + 1}`,
          studentId: String(data.studentId),
          academicYearId: String(data.academicYearId),
          title: String(data.title),
          baseAmount: Number(data.baseAmount),
          additionalCharges: Number(data.additionalCharges ?? 0),
          discountAmount: Number(data.discountAmount ?? 0),
          scholarshipAmount: Number(data.scholarshipAmount ?? 0),
          lateFeeAmount: Number(data.lateFeeAmount ?? 0),
          totalPayable: Number(data.totalPayable),
          paidAmount: Number(data.paidAmount ?? 0),
          remainingAmount: Number(data.remainingAmount),
          status: (data.status as FeeStatus) ?? FeeStatus.PENDING,
          dueDate: (data.dueDate as Date) ?? new Date(),
        };
        state.assignments.push(created);
        return created;
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const a = state.assignments.find((x) => x.id === where.id);
        if (!a) return null;
        return { ...a, student: enrichStudent(state.students.find((s) => s.id === a.studentId)!) };
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const a = state.assignments.find((x) => x.id === where.id)!;
        const payments = state.payments.filter((p) => p.feeAssignmentId === a.id);
        return { ...a, payments };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const a = state.assignments.find((x) => x.id === where.id)!;
        Object.assign(a, data);
        return a;
      }),
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.assignments
          .filter((a) => {
            const st = state.students.find((s) => s.id === a.studentId)!;
            if (where?.status && a.status !== where.status) return false;
            if (where?.academicYearId && a.academicYearId !== where.academicYearId) return false;
            if (where?.studentId && a.studentId !== where.studentId) return false;
            if (where?.payments && typeof where.payments === 'object' && 'some' in where.payments) {
              const someCond = (where.payments as { some: Record<string, unknown> }).some;
              const hasMatchingPayment = state.payments.some(
                (p) =>
                  p.feeAssignmentId === a.id &&
                  matchPaymentMethodWhere(p.paymentMethod, someCond.paymentMethod)
              );
              if (!hasMatchingPayment) return false;
            }
            return matchStudentWhere(st, where?.student as Record<string, unknown> | undefined);
          })
          .map((a) => ({
            ...a,
            student: enrichStudent(state.students.find((s) => s.id === a.studentId)!),
            academicYear: state.academicYears.find((y) => y.id === a.academicYearId)!,
          }))
      ),
    },
    feePayment: {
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
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.payments
          .filter((p) => {
            const st = state.students.find((s) => s.id === p.studentId)!;
            if (where?.branchId && p.branchId !== where.branchId) return false;
            if (where?.studentId && p.studentId !== where.studentId) return false;
            if (where?.paymentMethod && !matchPaymentMethodWhere(p.paymentMethod, where.paymentMethod)) {
              return false;
            }
            if (where?.paymentDate && typeof where.paymentDate === 'object') {
              const range = where.paymentDate as { gte?: Date; lte?: Date };
              if (range.gte && p.paymentDate < range.gte) return false;
              if (range.lte && p.paymentDate > range.lte) return false;
            }
            return matchStudentWhere(st, where?.student as Record<string, unknown> | undefined);
          })
          .map((p) => ({
            ...p,
            student: enrichStudent(state.students.find((s) => s.id === p.studentId)!),
            branch: state.branches.find((b) => b.id === p.branchId)!,
            feeAssignment: state.assignments.find((a) => a.id === p.feeAssignmentId) ?? null,
            recordedBy: { fullName: 'Super Admin' },
            receipt: state.receipts.find((r) => r.feePaymentId === p.id) ?? null,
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
          totalCourseFees: (data.totalCourseFees as number | null) ?? null,
          previouslyPaid: (data.previouslyPaid as number | null) ?? null,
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
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.receipts
          .filter((r) => {
            const st = state.students.find((s) => s.id === r.studentId)!;
            if (where?.branchId && r.branchId !== where.branchId) return false;
            if (where?.paymentMethod && !matchPaymentMethodWhere(r.paymentMethod, where.paymentMethod)) {
              return false;
            }
            return matchStudentWhere(st, where?.student as Record<string, unknown> | undefined);
          })
          .map((r) => ({
            ...r,
            branch: state.branches.find((b) => b.id === r.branchId)!,
            student: enrichStudent(state.students.find((s) => s.id === r.studentId)!),
          }))
      ),
    },
    notification: { createMany: vi.fn(async () => ({ count: 1 })) },
    auditLog: { create: vi.fn(async () => ({ id: 'audit_1' })) },
    activityLog: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
    },
  };
  (client as Record<string, unknown>).$transaction = async (fn: (tx: typeof client) => Promise<unknown>) => fn(client);
  return { prisma: client };
});

import { createApp } from '../app.js';
import { env } from '../config/env.js';

const app = createApp();

function signToken() {
  return jwt.sign({ userId: 'user_super_1', tokenId: 'tok_super_1' }, env.jwtSecret, { expiresIn: '1h' });
}

describe('IST Reporting Windows, Payment Mode Classification & StudentType Filters', () => {
  const token = signToken();

  beforeEach(() => {
    state.students = [
      {
        id: 'stu_legacy',
        studentCode: 'LA-UNAI-2026-0001',
        fullName: 'Raju Legacy',
        fatherName: 'Mohan Legacy',
        motherName: null,
        mobile: '9800001001',
        email: null,
        branchId: 'br_unai',
        courseId: 'course_jee',
        classId: 'cls_12',
        batchId: 'batch_m1',
        academicYearId: 'ay_2627',
        studentType: null,
        status: 'ACTIVE',
        isActive: true,
        admissionDate: new Date('2026-04-10'),
        createdAt: new Date('2026-04-10'),
      },
      {
        id: 'stu_hostel',
        studentCode: 'LA-UNAI-2026-0002',
        fullName: 'Aarav Hosteller',
        fatherName: 'Dinesh Patel',
        motherName: null,
        mobile: '9800001002',
        email: null,
        branchId: 'br_unai',
        courseId: 'course_jee',
        classId: 'cls_12',
        batchId: 'batch_m1',
        academicYearId: 'ay_2627',
        studentType: StudentType.HOSTELLER,
        status: 'ACTIVE',
        isActive: true,
        admissionDate: new Date('2026-05-01'),
        createdAt: new Date('2026-05-01'),
      },
      {
        id: 'stu_travel',
        studentCode: 'LA-UNAI-2026-0003',
        fullName: 'Neha Travelling',
        fatherName: 'Suresh Desai',
        motherName: null,
        mobile: '9800001003',
        email: null,
        branchId: 'br_unai',
        courseId: 'course_jee',
        classId: 'cls_11',
        batchId: 'batch_e1',
        academicYearId: 'ay_2627',
        studentType: StudentType.TRAVELLING,
        status: 'ACTIVE',
        isActive: true,
        admissionDate: new Date('2026-05-05'),
        createdAt: new Date('2026-05-05'),
      },
    ];
    state.assignments = [
      {
        id: 'assign_legacy',
        studentId: 'stu_legacy',
        academicYearId: 'ay_2627',
        title: 'Fee 1',
        baseAmount: 50000,
        additionalCharges: 0,
        discountAmount: 0,
        scholarshipAmount: 0,
        lateFeeAmount: 0,
        totalPayable: 50000,
        paidAmount: 50000,
        remainingAmount: 0,
        status: FeeStatus.PAID,
        dueDate: new Date('2026-12-31'),
      },
      {
        id: 'assign_hostel',
        studentId: 'stu_hostel',
        academicYearId: 'ay_2627',
        title: 'Fee 2',
        baseAmount: 60000,
        additionalCharges: 0,
        discountAmount: 0,
        scholarshipAmount: 0,
        lateFeeAmount: 0,
        totalPayable: 60000,
        paidAmount: 20000,
        remainingAmount: 40000,
        status: FeeStatus.PARTIAL,
        dueDate: new Date('2026-12-31'),
      },
      {
        id: 'assign_travel',
        studentId: 'stu_travel',
        academicYearId: 'ay_2627',
        title: 'Fee 3',
        baseAmount: 40000,
        additionalCharges: 0,
        discountAmount: 0,
        scholarshipAmount: 0,
        lateFeeAmount: 0,
        totalPayable: 40000,
        paidAmount: 0,
        remainingAmount: 40000,
        status: FeeStatus.PENDING,
        dueDate: new Date('2026-12-31'),
      },
    ];
    state.payments = [];
    state.receipts = [];
    state.seqCounter = 10;
  });

  it('validates Cash & Online schemas, filter helpers, and IST date boundaries accurately', () => {
    expect(manualPaymentMethodSchema.parse('CASH')).toBe(PaymentMethod.CASH);
    expect(manualPaymentMethodSchema.parse('ONLINE')).toBe(PaymentMethod.ONLINE_GATEWAY);
    expect(manualPaymentMethodSchema.parse('ONLINE_GATEWAY')).toBe(PaymentMethod.ONLINE_GATEWAY);
    expect(() => manualPaymentMethodSchema.parse('UPI')).toThrow();

    expect(buildPaymentMethodPrismaFilter('ONLINE')).toEqual({
      in: [
        PaymentMethod.ONLINE_GATEWAY,
        PaymentMethod.UPI,
        PaymentMethod.BANK_TRANSFER,
        PaymentMethod.CHEQUE,
      ],
    });
    expect(normalizeStudentTypeFilter('HOSTELLER')).toBe(StudentType.HOSTELLER);
    expect(normalizeStudentTypeFilter('TRAVELLING')).toBe(StudentType.TRAVELLING);
    expect(normalizeStudentTypeFilter('ALL')).toBeUndefined();

    // 2026-12-14T00:15:00 IST == 2026-12-13T18:45:00Z
    const now = new Date('2026-12-13T18:45:00.000Z');
    expect(getIstDateKey(now)).toBe('2026-12-14');
    const w = getIstReportingWindows(now);

    const samplePayments = [
      // Today IST (Dec 14 00:05 IST = Dec 13 18:35Z) -> Cash 3000
      { amount: 3000, paymentMethod: PaymentMethod.CASH, status: PaymentRecordStatus.VERIFIED, paymentDate: new Date('2026-12-13T18:35:00.000Z') },
      // Yesterday IST (Dec 13 23:45 IST = Dec 13 18:15Z) -> Online 5000
      { amount: 5000, paymentMethod: PaymentMethod.ONLINE_GATEWAY, status: PaymentRecordStatus.VERIFIED, paymentDate: new Date('2026-12-13T18:15:00.000Z') },
      // Earlier in Month (Dec 02 10:00 IST) -> Legacy UPI grouped under Online 2000
      { amount: 2000, paymentMethod: PaymentMethod.UPI, status: PaymentRecordStatus.VERIFIED, paymentDate: new Date('2026-12-02T04:30:00.000Z') },
    ];

    expect(summarizePaymentsCashOnline(samplePayments, w.todayStart, w.todayEnd)).toMatchObject({
      cash: 3000,
      online: 0,
      total: 3000,
    });
    expect(summarizePaymentsCashOnline(samplePayments, w.yesterdayStart, w.yesterdayEnd)).toMatchObject({
      cash: 0,
      online: 5000,
      total: 5000,
    });
    expect(summarizePaymentsCashOnline(samplePayments, w.monthStart, w.monthEnd)).toMatchObject({
      cash: 3000,
      online: 7000,
      total: 10000,
    });
  });

  it('requires Student Type on creation, preserves NULL on unrelated legacy edits, and filters students safely', async () => {
    // Missing studentType -> 400
    const missingType = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${token}`)
      .send({
        firstName: 'Kavita',
        lastName: 'Rao',
        fatherName: 'Mohan Rao',
        mobile: '9876543210',
        branchId: 'br_unai',
        courseId: 'course_jee',
        classId: 'cls_12',
        batchId: 'batch_m1',
        totalCourseFees: 50000,
      });
    expect(missingType.status).toBe(400);

    // Valid admission with TRAVELLING + initial Online payment
    const createdRes = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${token}`)
      .send({
        firstName: 'Kavita',
        fatherName: 'Mohan Rao',
        surname: 'Rao',
        rollNumber: '01',
        dob: '2009-06-15',
        gender: 'FEMALE',
        address: 'Main Road, Unai',
        mobile: '9876543210',
        branchId: 'br_unai',
        courseId: 'course_jee',
        classId: 'cls_12',
        batchId: 'batch_m1',
        studentType: 'TRAVELLING',
        totalCourseFees: 50000,
        initialPayment: { amount: 12000, paymentMethod: 'ONLINE_GATEWAY' },
      });
    expect(createdRes.status).toBe(201);
    expect(createdRes.body.studentType).toBe('TRAVELLING');
    expect(createdRes.body.initialReceipt.paymentMethod).toBe('ONLINE_GATEWAY');

    // Legacy student unrelated edit keeps studentType = null
    const legacyPatch = await request(app)
      .put('/api/students/stu_legacy')
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'ACTIVE', mobile: '9800001099' });
    expect(legacyPatch.status).toBe(200);
    expect(legacyPatch.body.studentType).toBeNull();

    // Admin explicitly classifies studentType
    const explicitType = await request(app)
      .put('/api/students/stu_legacy')
      .set('Authorization', `Bearer ${token}`)
      .send({ studentType: 'HOSTELLER' });
    expect(explicitType.status).toBe(200);
    expect(explicitType.body.studentType).toBe('HOSTELLER');

    // Filter queries
    const hostelList = await request(app)
      .get('/api/students?studentType=HOSTELLER')
      .set('Authorization', `Bearer ${token}`);
    expect(hostelList.status).toBe(200);
    expect(hostelList.body.data.every((s: { studentType: string }) => s.studentType === 'HOSTELLER')).toBe(true);
  });

  it('filters fees/payments/receipts and returns accurate Cash/Online + Batch status counts in reports', async () => {
    const now = new Date();
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    state.payments.push(
      {
        id: 'pay_t1',
        studentId: 'stu_legacy',
        feeAssignmentId: 'assign_legacy',
        branchId: 'br_unai',
        amount: 50000,
        paymentDate: yesterday,
        paymentMethod: PaymentMethod.CASH,
        referenceNumber: 'CASH-1',
        idempotencyKey: null,
        status: PaymentRecordStatus.VERIFIED,
        notes: null,
        recordedByUserId: 'user_super_1',
        isCorrection: false,
        isRefund: false,
        correctionReason: null,
      },
      {
        id: 'pay_t2',
        studentId: 'stu_hostel',
        feeAssignmentId: 'assign_hostel',
        branchId: 'br_unai',
        amount: 20000,
        paymentDate: now,
        paymentMethod: PaymentMethod.ONLINE_GATEWAY,
        referenceNumber: 'ONLINE-2',
        idempotencyKey: null,
        status: PaymentRecordStatus.VERIFIED,
        notes: null,
        recordedByUserId: 'user_super_1',
        isCorrection: false,
        isRefund: false,
        correctionReason: null,
      }
    );

    const feesHostel = await request(app)
      .get('/api/fees/assignments?studentType=HOSTELLER&paymentMethod=ONLINE')
      .set('Authorization', `Bearer ${token}`);
    expect(feesHostel.status).toBe(200);
    expect(feesHostel.body).toHaveLength(1);
    expect(feesHostel.body[0].studentId).toBe('stu_hostel');

    const paymentsOnline = await request(app)
      .get('/api/payments?paymentMethod=ONLINE')
      .set('Authorization', `Bearer ${token}`);
    expect(paymentsOnline.status).toBe(200);
    expect(paymentsOnline.body).toHaveLength(1);
    expect(paymentsOnline.body[0].id).toBe('pay_t2');

    // Summary with custom range still preserves Today/Yesterday KPIs from unclipped periods!
    const customDateStr = getIstDateKey(yesterday);
    const reportRes = await request(app)
      .get(`/api/reports/summary?fromDate=${customDateStr}&toDate=${customDateStr}`)
      .set('Authorization', `Bearer ${token}`);
    expect(reportRes.status).toBe(200);
    expect(reportRes.body.periods.today.online).toBe(20000);
    expect(reportRes.body.periods.yesterday.cash).toBe(50000);
    expect(reportRes.body.periods.customRange.cash).toBe(50000);
    expect(reportRes.body.periods.customRange.online).toBe(0);

    // Unfiltered full summary checks Batch Paid/Partial/Pending + Cash/Online totals
    const fullReport = await request(app)
      .get('/api/reports/summary')
      .set('Authorization', `Bearer ${token}`);
    expect(fullReport.status).toBe(200);
    const m1 = fullReport.body.batchWise.find((b: { batchId: string }) => b.batchId === 'batch_m1');
    expect(m1).toMatchObject({
      studentCount: 2,
      cashCollected: 50000,
      onlineCollected: 20000,
      collected: 70000,
      pending: 40000,
      paidStudents: 1,
      partialStudents: 1,
      pendingStudents: 0,
    });

    const e1 = fullReport.body.batchWise.find((b: { batchId: string }) => b.batchId === 'batch_e1');
    expect(e1).toMatchObject({
      studentCount: 1,
      cashCollected: 0,
      onlineCollected: 0,
      pending: 40000,
      paidStudents: 0,
      partialStudents: 0,
      pendingStudents: 1,
    });
  });
});
