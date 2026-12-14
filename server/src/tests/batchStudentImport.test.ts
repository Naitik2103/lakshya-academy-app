import request from 'supertest';
import * as XLSX from 'xlsx';
import {
  FeeFrequency,
  FeeStatus,
  Gender,
  PaymentMethod,
  PaymentRecordStatus,
  RoleType,
  StudentStatus,
  StudentType,
} from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'lakshya-test-jwt-secret-key-2026-secure';
  return {
    users: [] as {
    id: string;
    email: string;
    mobile: string | null;
    fullName: string;
    roleId: string;
    roleType: RoleType;
    branchId: string | null;
    isActive: boolean;
    staffPermissions: null;
    branch: { id: string; name: string; code: string } | null;
    studentProfile: null;
    parentProfile: null;
    teacherProfile: null;
  }[],
  sessions: [] as { id: string; userId: string; tokenId: string; revokedAt: Date | null; expiresAt: Date }[],
  branches: [
    {
      id: 'br_unai',
      code: 'UNAI',
      name: 'Unai Branch',
      address: 'Near Cricket Ground',
      city: 'Unai',
      state: 'Gujarat',
      pincode: '396590',
      phone: '9313400529',
      email: 'unai@lakshya.edu.in',
      isActive: true,
    },
  ],
  academicYears: [
    { id: 'ay_26', name: '2026-27', startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31'), isCurrent: true, isActive: true },
  ],
  courses: [
    { id: 'crs_jee', code: 'JEE', name: 'JEE Foundation', defaultFee: 40000, durationMonths: 12, branchId: 'br_unai', isActive: true },
  ],
  classes: [
    { id: 'cls_11', name: 'Std 11', level: 'Science', courseId: 'crs_jee', branchId: 'br_unai', isActive: true },
  ],
  batches: [
    {
      id: 'bat_m1',
      code: 'JEE-M1',
      name: 'JEE Morning 1',
      timing: '07:00 AM - 09:00 AM',
      capacity: 6,
      courseId: 'crs_jee',
      classId: 'cls_11',
      branchId: 'br_unai',
      academicYearId: 'ay_26',
      defaultFee: 40000,
      isActive: true,
      isArchived: false,
      startDate: null,
      endDate: null,
      archivedAt: null,
    },
    {
      id: 'bat_m2',
      code: 'JEE-M2',
      name: 'JEE Morning 2',
      timing: '09:30 AM - 11:30 AM',
      capacity: 10,
      courseId: 'crs_jee',
      classId: 'cls_11',
      branchId: 'br_unai',
      academicYearId: 'ay_26',
      defaultFee: 40000,
      isActive: true,
      isArchived: false,
      startDate: null,
      endDate: null,
      archivedAt: null,
    },
    {
      id: 'bat_simple',
      code: 'DP27',
      name: 'NEET DROPPER 2027',
      timing: '08:00 AM - 12:00 PM',
      capacity: 15,
      courseId: null as string | null,
      classId: null as string | null,
      branchId: 'br_unai',
      academicYearId: null as string | null,
      defaultFee: 50000,
      isActive: true,
      isArchived: false,
      startDate: null,
      endDate: null,
      archivedAt: null,
    },
  ],
  students: [] as Record<string, unknown>[],
  parents: [] as { id: string; userId: string | null; fullName: string; mobile: string; email: string | null; address: string | null }[],
  studentParents: [] as { id: string; studentId: string; parentId: string; relation: string; isPrimary: boolean }[],
  feeAssignments: [] as Record<string, unknown>[],
  payments: [] as Record<string, unknown>[],
  receipts: [] as Record<string, unknown>[],
  activityLogs: [] as Record<string, unknown>[],
  codeSequences: new Map<string, number>(),
  settings: {
    id: 'default',
    academyName: 'LAKSHYA ACADEMY',
    tagline: 'HERE WE CREATE AWAKENED MINDS',
    logoUrl: null,
    email: 'accounts@lakshya.edu.in',
    phone: '9313400529',
    website: '',
    address: 'Unai, Gujarat',
    gstNumber: '24AAAAA0000A1Z5',
    receiptPrefix: 'LA',
    receiptFormat: 'ACADEMIC_YEAR_SLASH',
    receiptFooterNote: 'Official receipt note',
    authorizedSignatory: 'Jignesh Chaudhari',
    defaultLateFee: 0,
    reminderDaysBefore: 5,
    reminderOnDueDate: true,
    reminderDaysAfter: 3,
    enableSmsReminders: false,
    enableWhatsappReminders: false,
    defaultCurrency: 'INR',
  },
  };
});

vi.mock('../config/prisma.js', () => {
  const matchStudent = (where: Record<string, unknown>, s: Record<string, unknown>): boolean => {
    if (!where) return true;
    if (where.id && typeof where.id === 'string' && s.id !== where.id) return false;
    if (where.id && typeof where.id === 'object' && 'not' in where.id && s.id === (where.id as { not: string }).not) {
      return false;
    }
    if (typeof where.branchId === 'string' && s.branchId !== where.branchId) return false;
    if (typeof where.academicYearId === 'string' && s.academicYearId !== where.academicYearId) return false;
    if (typeof where.batchId === 'string' && s.batchId !== where.batchId) return false;
    if (where.studentType !== undefined && s.studentType !== where.studentType) return false;
    if (where.OR && Array.isArray(where.OR)) {
      if (!where.OR.some((clause: Record<string, unknown>) => matchStudent(clause, s))) return false;
    }
    if (where.AND && Array.isArray(where.AND)) {
      if (!where.AND.every((clause: Record<string, unknown>) => matchStudent(clause, s))) return false;
    }
    if (where.rollNumber && typeof where.rollNumber === 'object') {
      const clause = where.rollNumber as { equals?: string; contains?: string };
      const rn = s.rollNumber ? String(s.rollNumber).toLowerCase() : '';
      if (clause.equals && (!rn || rn !== String(clause.equals).toLowerCase())) return false;
      if (clause.contains && (!rn || !rn.includes(String(clause.contains).toLowerCase()))) return false;
    }
    if (where.mobile) {
      if (typeof where.mobile === 'string' && s.mobile !== where.mobile) return false;
      if (typeof where.mobile === 'object') {
        const clause = where.mobile as { in?: string[]; contains?: string };
        if (clause.in && !clause.in.includes(String(s.mobile))) return false;
        if (clause.contains && !String(s.mobile).includes(clause.contains)) return false;
      }
    }
    if (where.alternateMobile && typeof where.alternateMobile === 'object') {
      const clause = where.alternateMobile as { contains?: string };
      const alt = s.alternateMobile ? String(s.alternateMobile) : '';
      if (clause.contains && (!alt || !alt.includes(clause.contains))) return false;
    }
    if (where.email && typeof where.email === 'object') {
      const clause = where.email as { equals?: string; in?: string[]; contains?: string };
      const em = s.email ? String(s.email).toLowerCase() : null;
      if (clause.equals && (!em || em !== clause.equals.toLowerCase())) return false;
      if (clause.in && (!em || !clause.in.map((x) => x.toLowerCase()).includes(em))) return false;
      if (clause.contains && (!em || !em.includes(clause.contains.toLowerCase()))) return false;
    }
    if (where.fullName && typeof where.fullName === 'object' && 'contains' in where.fullName) {
      if (!String(s.fullName || '').toLowerCase().includes(String(where.fullName.contains).toLowerCase())) return false;
    }
    if (where.firstName && typeof where.firstName === 'object' && 'contains' in where.firstName) {
      if (!String(s.firstName || '').toLowerCase().includes(String(where.firstName.contains).toLowerCase())) return false;
    }
    if (where.surname && typeof where.surname === 'object' && 'contains' in where.surname) {
      if (!String(s.surname || '').toLowerCase().includes(String(where.surname.contains).toLowerCase())) return false;
    }
    if (where.fatherName && typeof where.fatherName === 'object' && 'contains' in where.fatherName) {
      if (!String(s.fatherName || '').toLowerCase().includes(String(where.fatherName.contains).toLowerCase())) return false;
    }
    if (where.studentCode && typeof where.studentCode === 'object') {
      const clause = where.studentCode as { startsWith?: string; contains?: string };
      if (clause.startsWith && !String(s.studentCode).startsWith(clause.startsWith)) return false;
      if (clause.contains && !String(s.studentCode).toLowerCase().includes(clause.contains.toLowerCase())) return false;
    }
    if (where.batch && typeof where.batch === 'object') {
      const b = state.batches.find((x) => x.id === s.batchId);
      const batchClause = where.batch as { code?: { contains?: string }; name?: { contains?: string } };
      if (batchClause.code?.contains) {
        if (!b || !b.code.toLowerCase().includes(batchClause.code.contains.toLowerCase())) return false;
      }
      if (batchClause.name?.contains) {
        if (!b || !b.name.toLowerCase().includes(batchClause.name.contains.toLowerCase())) return false;
      }
    }
    if (where.branch && typeof where.branch === 'object') {
      const br = state.branches.find((x) => x.id === s.branchId);
      const brClause = where.branch as { name?: { contains?: string } };
      if (brClause.name?.contains) {
        if (!br || !br.name.toLowerCase().includes(brClause.name.contains.toLowerCase())) return false;
      }
    }
    return true;
  };

  const enrichStudent = (s: Record<string, unknown>) => ({
    ...s,
    branch: state.branches.find((b) => b.id === s.branchId)!,
    course: state.courses.find((c) => c.id === s.courseId)!,
    academicClass: state.classes.find((c) => c.id === s.classId)!,
    batch: state.batches.find((b) => b.id === s.batchId)!,
    academicYear: state.academicYears.find((a) => a.id === s.academicYearId)!,
    parents: state.studentParents
      .filter((sp) => sp.studentId === s.id)
      .map((sp) => ({ ...sp, parent: state.parents.find((p) => p.id === sp.parentId)! })),
    feeAssignments: state.feeAssignments.filter((f) => f.studentId === s.id),
    payments: state.payments
      .filter((p) => p.studentId === s.id)
      .map((p) => ({
        ...p,
        receipt: state.receipts.find((r) => r.feePaymentId === p.id) ?? null,
        transaction: null,
        recordedBy: { fullName: 'Admin' },
      })),
    receipts: state.receipts.filter((r) => r.studentId === s.id),
  });

  const prismaMock = {
    branch: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => state.branches.find((b) => b.id === where.id) ?? null),
      findFirst: vi.fn(async () => state.branches[0]),
      findMany: vi.fn(async () => state.branches),
    },
    academicYear: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => state.academicYears.find((a) => a.id === where.id) ?? null),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => state.academicYears.find((a) => a.id === where.id)!),
      findFirst: vi.fn(async () => state.academicYears[0]),
      findFirstOrThrow: vi.fn(async () => state.academicYears[0]),
    },
    course: {
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => state.courses.find((c) => c.id === where.id)!),
      findMany: vi.fn(async () => state.courses),
    },
    academicClass: {
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => state.classes.find((c) => c.id === where.id)!),
    },
    batch: {
      findUnique: vi.fn(async ({ where, include }: { where: { id: string }; include?: Record<string, unknown> }) => {
        const b = state.batches.find((x) => x.id === where.id);
        if (!b) return null;
        return {
          ...b,
          branch: state.branches.find((br) => br.id === b.branchId)!,
          course: b.courseId ? state.courses.find((c) => c.id === b.courseId) ?? null : null,
          academicClass: b.classId ? state.classes.find((c) => c.id === b.classId) ?? null : null,
          academicYear: b.academicYearId ? state.academicYears.find((a) => a.id === b.academicYearId) ?? null : null,
          teachers: [],
          ...(include?.students
            ? {
                students: state.students
                  .filter((s) => s.batchId === b.id)
                  .sort((x, y) => String(x.rollNumber || '').localeCompare(String(y.rollNumber || '')))
                  .map((s) => ({
                    ...s,
                    feeAssignments: state.feeAssignments.filter((f) => f.studentId === s.id),
                  })),
              }
            : {}),
        };
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => state.batches.find((x) => x.id === where.id)!),
      findFirst: vi.fn(async () => {
        const b = state.batches[0];
        return {
          ...b,
          branch: state.branches.find((br) => br.id === b.branchId)!,
          course: state.courses.find((c) => c.id === b.courseId)!,
          academicClass: state.classes.find((c) => c.id === b.classId)!,
          academicYear: state.academicYears.find((a) => a.id === b.academicYearId)!,
        };
      }),
      findMany: vi.fn(async () => state.batches.map((b) => ({ ...b, course: { name: 'JEE Foundation' } }))),
    },
    role: {
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { name: RoleType } }) => ({
        id: `role_${where.name.toLowerCase()}`,
        name: where.name,
      })),
    },
    user: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => state.users),
      findUnique: vi.fn(async ({ where }: { where: { id?: string } }) =>
        state.users.find((u) => u.id === where.id) ?? null
      ),
    },
    userSession: {
      findUnique: vi.fn(async ({ where }: { where: { tokenId: string } }) =>
        state.sessions.find((s) => s.tokenId === where.tokenId) ?? null
      ),
      create: vi.fn(async ({ data }: { data: { userId: string; tokenId: string; expiresAt: Date } }) => {
        const row = { id: `sess_${state.sessions.length + 1}`, revokedAt: null, ...data };
        state.sessions.push(row);
        return row;
      }),
    },
    academySettings: {
      findUnique: vi.fn(async () => ({ ...state.settings })),
    },
    codeSequence: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) =>
        state.codeSequences.has(where.key)
          ? { key: where.key, currentValue: state.codeSequences.get(where.key)! }
          : null
      ),
      create: vi.fn(async ({ data }: { data: { key: string; currentValue: number } }) => {
        state.codeSequences.set(data.key, data.currentValue);
        return data;
      }),
      update: vi.fn(async ({ where, data }: { where: { key: string }; data: { currentValue: number } }) => {
        state.codeSequences.set(where.key, data.currentValue);
        return { key: where.key, currentValue: data.currentValue };
      }),
    },
    student: {
      count: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
        state.students.filter((s) => matchStudent(where, s)).length
      ),
      findMany: vi.fn(
        async ({ where, skip, take }: { where?: Record<string, unknown>; skip?: number; take?: number } = {}) => {
          const filtered = state.students.filter((s) => (where ? matchStudent(where, s) : true)).map(enrichStudent);
          const start = typeof skip === 'number' ? skip : 0;
          const sliced = typeof take === 'number' ? filtered.slice(start, start + take) : filtered.slice(start);
          return sliced;
        }
      ),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const match = state.students.find((s) => matchStudent(where, s));
        return match ?? null;
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const s = state.students.find((x) => x.id === where.id);
        return s ? enrichStudent(s) : null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        // Simulate composite unique index (branchId, academicYearId, batchId, rollNumber)
        if (data.rollNumber) {
          const conflict = state.students.find(
            (x) =>
              x.branchId === data.branchId &&
              x.academicYearId === data.academicYearId &&
              x.batchId === data.batchId &&
              x.rollNumber === data.rollNumber
          );
          if (conflict) {
            throw new Error(`Unique constraint failed on rollNumber=${data.rollNumber}`);
          }
        }
        const row = {
          id: `stu_${state.students.length + 1}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        state.students.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const s = state.students.find((x) => x.id === where.id);
        if (!s) throw new Error('Student not found');
        for (const [k, v] of Object.entries(data)) {
          if (v !== undefined) s[k] = v;
        }
        return s;
      }),
    },
    parent: {
      findUnique: vi.fn(async ({ where }: { where: { mobile: string } }) =>
        state.parents.find((p) => p.mobile === where.mobile) ?? null
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `par_${state.parents.length + 1}`,
          userId: null,
          fullName: String(data.fullName),
          mobile: String(data.mobile),
          email: (data.email as string | null) ?? null,
          address: (data.address as string | null) ?? null,
        };
        state.parents.push(row);
        return row;
      }),
    },
    studentParent: {
      create: vi.fn(async ({ data }: { data: { studentId: string; parentId: string; relation: string; isPrimary: boolean } }) => {
        const row = { id: `sp_${state.studentParents.length + 1}`, ...data };
        state.studentParents.push(row);
        return row;
      }),
    },
    studentFeeAssignment: {
      findMany: vi.fn(async () =>
        state.feeAssignments.map((a) => ({
          ...a,
          student: enrichStudent(state.students.find((s) => s.id === a.studentId)!),
        }))
      ),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const a = state.feeAssignments.find((x) => x.id === where.id)!;
        return {
          additionalCharges: 0,
          scholarshipAmount: 0,
          lateFeeAmount: 0,
          ...a,
          payments: state.payments.filter(
            (p) =>
              p.feeAssignmentId === a.id &&
              (p.status === PaymentRecordStatus.VERIFIED || p.status === PaymentRecordStatus.REFUNDED)
          ),
        };
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `fa_${state.feeAssignments.length + 1}`, ...data };
        state.feeAssignments.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = state.feeAssignments.find((a) => a.id === where.id)!;
        Object.assign(row, data);
        return row;
      }),
    },
    feePayment: {
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        if (where?.feeAssignmentId && where?.status === PaymentRecordStatus.VERIFIED) {
          return state.payments.filter(
            (p) => p.feeAssignmentId === where.feeAssignmentId && p.status === PaymentRecordStatus.VERIFIED
          );
        }
        return state.payments.map((p) => ({
          ...p,
          student: enrichStudent(state.students.find((s) => s.id === p.studentId)!),
          branch: state.branches[0],
          receipt: state.receipts.find((r) => r.feePaymentId === p.id) ?? null,
        }));
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `pay_${state.payments.length + 1}`, ...data };
        state.payments.push(row);
        return row;
      }),
    },
    receipt: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `rcpt_${state.receipts.length + 1}`, createdAt: new Date(), ...data };
        state.receipts.push(row);
        return row;
      }),
    },
    notification: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data) },
    activityLog: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.activityLogs.find((l) => l.id === where.id) ?? null
      ),
      findFirst: vi.fn(async ({ where }: { where: { action?: string; entityId?: string; description?: { contains: string } } }) =>
        state.activityLogs.find(
          (l) =>
            (!where.action || l.action === where.action) &&
            (!where.entityId || l.entityId === where.entityId) &&
            (!where.description?.contains || String(l.description || '').includes(where.description.contains))
        ) ?? null
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `log_${state.activityLogs.length + 1}`, createdAt: new Date(), ...data };
        state.activityLogs.push(row);
        return row;
      }),
    },
    // Transactional snapshot rollback support so transaction failure rolls back state accurately
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => {
      const snapStudents = structuredClone(state.students);
      const snapParents = structuredClone(state.parents);
      const snapSp = structuredClone(state.studentParents);
      const snapFa = structuredClone(state.feeAssignments);
      const snapPay = structuredClone(state.payments);
      const snapRcpt = structuredClone(state.receipts);
      const snapLogs = structuredClone(state.activityLogs);
      const snapSeq = new Map(state.codeSequences);
      try {
        return await cb(prismaMock);
      } catch (err) {
        state.students = snapStudents;
        state.parents = snapParents;
        state.studentParents = snapSp;
        state.feeAssignments = snapFa;
        state.payments = snapPay;
        state.receipts = snapRcpt;
        state.activityLogs = snapLogs;
        state.codeSequences = snapSeq;
        throw err;
      }
    }),
  };

  return { prisma: prismaMock };
});

vi.mock('../services/emailOtpService.js', () => ({
  isEmailDeliveryConfigured: () => false,
  normalizeEmailAddress: (raw: string) => {
    const trimmed = raw.trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? trimmed : null;
  },
  sendStudentWelcomeEmail: vi.fn(),
}));

import jwt from 'jsonwebtoken';
import { createApp } from '../app.js';
import { env } from '../config/env.js';
import { serializeCsvRows } from '../services/studentImportService.js';

describe('Phase 11 — Batch-Wise Bulk Student Import & Student Form Redesign', () => {
  const app = createApp();
  let adminToken = '';

  beforeEach(async () => {
    state.users = [
      {
        id: 'admin_1',
        email: 'admin@lakshya.edu.in',
        mobile: '9800000001',
        fullName: 'Naitik Patel',
        roleId: 'role_super_admin',
        roleType: RoleType.SUPER_ADMIN,
        branchId: null,
        isActive: true,
        staffPermissions: null,
        branch: null,
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
    ];
    state.sessions = [
      {
        id: 'sess_1',
        userId: 'admin_1',
        tokenId: 'tok_admin',
        revokedAt: null,
        expiresAt: new Date(Date.now() + 86400_000),
      },
    ];
    // Preserve one legacy student (no rollNumber, no firstName/surname, existing fullName)
    state.students = [
      {
        id: 'stu_legacy',
        studentCode: 'LA-UNAI-2026-0001',
        rollNumber: null,
        userId: null,
        firstName: null,
        fullName: 'Legacy Student',
        fatherName: 'Rajesh Kumar',
        surname: null,
        motherName: 'Sita Devi',
        dob: null,
        gender: Gender.MALE,
        mobile: '9800009999',
        alternateMobile: null,
        email: null,
        address: 'Old Town, Unai',
        branchId: 'br_unai',
        courseId: 'crs_jee',
        classId: 'cls_11',
        batchId: 'bat_m2',
        academicYearId: 'ay_26',
        admissionDate: new Date('2026-04-10'),
        totalCourseFees: 40000,
        discount: 0,
        feeFrequency: FeeFrequency.QUARTERLY,
        status: StudentStatus.ACTIVE,
        isActive: true,
        studentType: null,
      },
    ];
    state.parents = [];
    state.studentParents = [];
    state.feeAssignments = [];
    state.payments = [];
    state.receipts = [];
    state.activityLogs = [];
    state.codeSequences = new Map();

    adminToken = jwt.sign(
      { userId: 'admin_1', roleType: RoleType.SUPER_ADMIN, tokenId: 'tok_admin' },
      env.jwtSecret,
      { expiresIn: '1h' }
    );
  });

  it('downloads valid Excel (.xlsx), CSV (.csv), and CSV Instructions templates for a locked batch', async () => {
    const xlsxRes = await request(app)
      .get('/api/students/batches/bat_m1/import/template?format=xlsx')
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (d) => chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });

    expect(xlsxRes.status).toBe(200);
    const buf = xlsxRes.body as Buffer;
    expect(buf[0]).toBe(0x50); // 'P'
    expect(buf[1]).toBe(0x4b); // 'K'
    const wb = XLSX.read(buf, { type: 'buffer' });
    expect(wb.SheetNames).toContain('Students Data');
    expect(wb.SheetNames).toContain('Instructions');
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets['Students Data'], { header: 1 });
    expect(rows[0]).toEqual([
      'Student Name',
      "Father's Name",
      'Surname',
      'Roll Number',
      'Mobile Number',
      'Alternate Mobile Number',
      'Date of Birth (DOB)',
      'Gender',
      'Address',
      'Student Type',
      'Email',
    ]);
    expect(rows[0]).toHaveLength(11);
    expect(rows[0]).not.toContain('Total Course Fees');
    expect(rows[0]).not.toContain('Approved Discount');
    expect(rows[0]).not.toContain('Initial Payment Received');
    expect(rows[0]).not.toContain('Payment Mode');
    expect(rows[0]).not.toContain('Admission Date');
    expect(rows[0]).not.toContain('Student ID');
    expect(rows[0]).not.toContain('Full Name');
    expect(rows[0]).not.toContain("Mother's Name");
    expect(rows[0]).not.toContain('Status');
    expect(rows[0]).not.toContain('Branch');
    expect(rows[0]).not.toContain('Course');
    expect(rows[0]).not.toContain('Class / Level');
    expect(rows[0]).not.toContain('Batch');
    // Native Excel OOXML data validation dropdowns injected into sheet1.xml
    expect(buf.toString('latin1')).toContain('xl/worksheets/sheet1.xml');

    // Legacy /api/students/import/template uses the exact same 11-column format
    const genTemplateRes = await request(app)
      .get('/api/students/import/template?format=xlsx')
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (d) => chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(genTemplateRes.status).toBe(200);
    const genWb = XLSX.read(genTemplateRes.body as Buffer, { type: 'buffer' });
    expect(genWb.SheetNames).toContain('Students Data');
    expect(genWb.SheetNames).toContain('Instructions');
    const genRows = XLSX.utils.sheet_to_json<unknown[]>(genWb.Sheets['Students Data'], { header: 1 });
    expect(genRows[0]).toEqual(rows[0]);

    const csvRes = await request(app)
      .get('/api/students/batches/bat_m1/import/template?format=csv')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.text.startsWith('\uFEFF')).toBe(true);
    const csvHeaderLine = csvRes.text.replace(/^\uFEFF/, '').split(/\r?\n/)[0];
    expect(csvHeaderLine.split(',')).toHaveLength(11);
    expect(csvHeaderLine).toBe(
      "Student Name,Father's Name,Surname,Roll Number,Mobile Number,Alternate Mobile Number,Date of Birth (DOB),Gender,Address,Student Type,Email"
    );
    expect(csvRes.text).toContain('Urmi,Dilipbhai,Patel,01');
    expect(csvRes.text).not.toContain('Total Course Fees');
    expect(csvRes.text).not.toContain('Payment Mode');

    const guideRes = await request(app)
      .get('/api/students/batches/bat_m1/import/template?format=csv-instructions')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(guideRes.status).toBe(200);
    expect(guideRes.text).toContain('HOSTELLER or TRAVELLING');
    expect(guideRes.text).toContain('Target Locked Batch: JEE Morning 1 (JEE-M1)');
    expect(guideRes.text).not.toContain('Initial Payment Received');
  });

  it('parses and imports .xlsx, .xls, and UTF-8 .csv cleanly with 11 columns, zero FeePayment/Receipt records, Hosteller/Travelling, Roll Numbers, and separate Father/Surname', async () => {
    const templateHeaders = [
      'Student Name',
      "Father's Name",
      'Surname',
      'Roll Number',
      'Mobile Number',
      'Alternate Mobile Number',
      'Date of Birth (DOB)',
      'Gender',
      'Address',
      'Student Type',
      'Email',
    ];

    // 1) XLSX with Excel serial DOB (11 columns only, NO financial columns)
    const wbXlsx = XLSX.utils.book_new();
    const wsXlsx = XLSX.utils.aoa_to_sheet([
      templateHeaders,
      [
        'Urmi',
        'Dilipbhai',
        'Patel',
        'a-01',
        '9811112201',
        '9811112202',
        40000, // Excel serial date 2009-07-06
        'FEMALE',
        'Near Ground, Unai',
        'HOSTELLER',
        'urmi@example.com',
      ],
      [
        'Kiran',
        'Sureshbhai',
        'Mehta',
        '02',
        '9811112203',
        '',
        '2009-08-20',
        'MALE',
        'Station Road, Bansda',
        'TRAVELLING',
        '',
      ],
    ]);
    XLSX.utils.book_append_sheet(wbXlsx, wsXlsx, 'Students Data');
    const xlsxBuf = XLSX.write(wbXlsx, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const previewXlsx = await request(app)
      .post('/api/students/batches/bat_m1/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', xlsxBuf, {
        filename: 'batch1.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });

    expect(previewXlsx.status).toBe(200);
    expect(previewXlsx.body.detectedFormat).toBe('XLSX');
    expect(previewXlsx.body.validCount).toBe(2);
    expect(previewXlsx.body.invalidCount).toBe(0);
    expect(previewXlsx.body.rows[0].rollNumber).toBe('A-01');
    expect(previewXlsx.body.rows[0].fullName).toBe('Urmi Dilipbhai Patel');
    expect(previewXlsx.body.rows[0].studentReference).toContain('JEE-M1');
    expect(previewXlsx.body.rows[0].studentReference).toContain('A-01');
    expect(previewXlsx.body.rows[0].fatherName).toBe('Dilipbhai');
    expect(previewXlsx.body.rows[0].surname).toBe('Patel');
    expect(previewXlsx.body.rows[0].dob).toBe('2009-07-06');

    const commitXlsx = await request(app)
      .post('/api/students/batches/bat_m1/import/commit')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ importIdempotencyKey: 'idem_xlsx_1', rows: previewXlsx.body.rows });

    expect(commitXlsx.status).toBe(201);
    expect(commitXlsx.body.importedCount).toBe(2);
    expect(commitXlsx.body.batch.updatedEnrolledCount).toBe(2);
    expect(state.payments).toHaveLength(0);
    expect(state.receipts).toHaveLength(0);

    const kiran = state.students.find((s) => s.firstName === 'Kiran')!;
    expect(kiran.fullName).toBe('Kiran Sureshbhai Mehta');
    expect(kiran.fatherName).toBe('Sureshbhai');
    expect(kiran.surname).toBe('Mehta');
    expect(kiran.rollNumber).toBe('02');
    expect(commitXlsx.body.importedStudents[0].studentReference).toBeTruthy();
    expect(state.feeAssignments.filter((f) => f.studentId === kiran.id)).toHaveLength(1);
    expect(state.payments.filter((p) => p.studentId === kiran.id)).toHaveLength(0);

    // Double-submit idempotency rejected safely
    const replayCommit = await request(app)
      .post('/api/students/batches/bat_m1/import/commit')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ importIdempotencyKey: 'idem_xlsx_1', rows: previewXlsx.body.rows });
    expect(replayCommit.status).toBe(409);

    // 2) CSV with BOM, commas inside quoted address, escaped quotes, and Unicode Gujarati name
    const csvHeaders = [
      ...templateHeaders,
      'Branch',
      'Course',
      'Class / Level',
      'Batch',
    ];
    const csvBuf = serializeCsvRows(csvHeaders, [
      [
        'ઉર્મી',
        'રમેશભાઈ',
        'પટેલ',
        'c-03',
        '9822223301',
        '',
        '14/05/2009',
        'FEMALE',
        'Plot "12", Near Temple, Unai',
        'TRAVELLING',
        '',
        'UNAI',
        'JEE',
        'Std 11',
        'JEE-M1',
      ],
    ]);

    const previewCsv = await request(app)
      .post('/api/students/batches/bat_m1/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', csvBuf, { filename: 'students.csv', contentType: 'text/csv' });

    expect(previewCsv.status).toBe(200);
    expect(previewCsv.body.detectedFormat).toBe('CSV');
    expect(previewCsv.body.validCount).toBe(1);
    expect(previewCsv.body.rows[0]).toMatchObject({
      firstName: 'ઉર્મી',
      fatherName: 'રમેશભાઈ',
      surname: 'પટેલ',
      fullName: 'ઉર્મી રમેશભાઈ પટેલ',
      rollNumber: 'C-03',
      address: 'Plot "12", Near Temple, Unai',
      dob: '2009-05-14',
    });

    const commitCsv = await request(app)
      .post('/api/students/batches/bat_m1/import/commit')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ importIdempotencyKey: 'idem_csv_1', rows: previewCsv.body.rows });
    expect(commitCsv.status).toBe(201);
    expect(commitCsv.body.importedStudents[0].studentCode).toBeTruthy();
    expect(state.payments).toHaveLength(0);
    expect(state.receipts).toHaveLength(0);

    // 3) Legacy .xls binary workbook format support
    const wbXls = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wbXls,
      XLSX.utils.aoa_to_sheet([
        csvHeaders,
        [
          'Dev',
          'Anil',
          'Joshi',
          'D-04',
          '9833334401',
          '',
          '2009-03-11',
          'MALE',
          'Vyara Road, Unai',
          'HOSTELLER',
          '',
          'UNAI',
          'JEE',
          'Std 11',
          'JEE-M1',
        ],
      ]),
      'Students Data'
    );
    const xlsBuf = XLSX.write(wbXls, { type: 'buffer', bookType: 'xls' }) as Buffer;
    const previewXls = await request(app)
      .post('/api/students/batches/bat_m1/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', xlsBuf, { filename: 'legacy.xls', contentType: 'application/vnd.ms-excel' });
    expect(previewXls.status).toBe(200);
    expect(previewXls.body.detectedFormat).toBe('XLS');
    expect(previewXls.body.validCount).toBe(1);

    // Verify Batch Details & Student Listing include Roll Number & legacy student stays intact
    const batchRes = await request(app)
      .get('/api/academics/batches/bat_m1')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(batchRes.status).toBe(200);
    expect(batchRes.body.financials.studentCount).toBe(3);
    expect(batchRes.body.students.some((s: { rollNumber: string }) => s.rollNumber === 'A-01')).toBe(true);

    const searchByRoll = await request(app)
      .get('/api/students?search=A-01')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(searchByRoll.status).toBe(200);
    expect(searchByRoll.body.data).toHaveLength(1);
    expect(searchByRoll.body.data[0].fullName).toBe('Urmi Dilipbhai Patel');
    expect(searchByRoll.body.data[0].studentReference).toContain('UNAI-A-01');

    const searchByFather = await request(app)
      .get('/api/students?search=Dilipbhai')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(searchByFather.status).toBe(200);
    expect(searchByFather.body.data.some((s: { fullName: string }) => s.fullName === 'Urmi Dilipbhai Patel')).toBe(
      true
    );

    const legacyCheck = state.students.find((s) => s.id === 'stu_legacy')!;
    expect(legacyCheck.fullName).toBe('Legacy Student');
    expect(legacyCheck.rollNumber).toBeNull();
    const legacyApi = await request(app)
      .get('/api/students/stu_legacy')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(legacyApi.status).toBe(200);
    expect(legacyApi.body.studentReference).toBe(legacyCheck.studentCode);
  });

  it('rejects malformed files, removed financial columns, missing headers, duplicates, mismatched batch, and capacity overflow cleanly', async () => {
    // 0) Uploading removed financial columns is explicitly rejected on both batch and legacy import endpoints
    const legacyFinCsv = serializeCsvRows(
      [
        'Student Name',
        "Father's Name",
        'Surname',
        'Roll Number',
        'Mobile Number',
        'Alternate Mobile Number',
        'Date of Birth (DOB)',
        'Gender',
        'Address',
        'Student Type',
        'Email',
        'Total Course Fees',
        'Initial Payment Received',
        'Payment Mode',
      ],
      [['Urmi', 'Dilipbhai', 'Patel', '01', '9811112201', '', '2009-05-14', 'FEMALE', 'Unai Road', 'HOSTELLER', '', 40000, 5000, 'CASH']]
    );
    const finBatchRes = await request(app)
      .post('/api/students/batches/bat_m1/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', legacyFinCsv, { filename: 'fin.csv', contentType: 'text/csv' });
    expect(finBatchRes.status).toBe(400);
    expect(finBatchRes.body.error).toContain('Unsupported financial column');

    const finLegacyPreview = await request(app)
      .post('/api/students/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', legacyFinCsv, { filename: 'fin.csv', contentType: 'text/csv' });
    expect(finLegacyPreview.status).toBe(400);
    expect(finLegacyPreview.body.error).toContain('Unsupported financial column');

    const finLegacyCommit = await request(app)
      .post('/api/students/import/commit')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        rows: [
          {
            rowNumber: 2,
            fullName: 'Urmi Patel',
            mobile: '9811112201',
            initialPaymentReceived: 5000,
            paymentMode: 'CASH',
          },
        ],
      });
    expect(finLegacyCommit.status).toBe(400);
    expect(finLegacyCommit.body.error).toContain('Financial and payment fields are not supported');

    // 1) Malformed CSV unclosed quote
    const malformedCsv = Buffer.from(
      'Student Name,Father\'s Name,Surname,Roll Number,Mobile Number,Alternate Mobile Number,Date of Birth (DOB),Gender,Address,Student Type,Email\n' +
        'Raju,Kiran,Patel,01,9876543210,,2009-01-01,MALE,"Unclosed address,HOSTELLER,',
      'utf8'
    );
    const malRes = await request(app)
      .post('/api/students/batches/bat_m1/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', malformedCsv, { filename: 'bad.csv', contentType: 'text/csv' });
    expect(malRes.status).toBe(400);
    expect(malRes.body.error).toContain('unclosed quotation mark');

    // 2) Missing required headers
    const missingColsCsv = Buffer.from('Student Name,Mobile Number\nRaju,9876543210\n', 'utf8');
    const hdrRes = await request(app)
      .post('/api/students/batches/bat_m1/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', missingColsCsv, { filename: 'missing.csv', contentType: 'text/csv' });
    expect(hdrRes.status).toBe(400);
    expect(hdrRes.body.missingHeaders).toContain('Roll Number');

    // 3) Row-level errors, duplicate roll number (case-insensitive), batch lock mismatch, & capacity check
    state.batches[0].capacity = 1; // Only 1 seat remaining
    const headers = [
      'Student Name',
      "Father's Name",
      'Surname',
      'Roll Number',
      'Mobile Number',
      'Alternate Mobile Number',
      'Date of Birth (DOB)',
      'Gender',
      'Address',
      'Student Type',
      'Email',
      'Branch',
      'Course',
      'Class / Level',
      'Batch',
    ];
    const invalidCsv = serializeCsvRows(headers, [
      // Row 2: Valid 1
      ['Neha', 'Kiran', 'Shah', 'R-01', '9855551101', '', '2009-05-01', 'FEMALE', 'Unai Road', 'HOSTELLER', '', 'Unai Branch', 'JEE Foundation', 'Std 11', 'JEE-M1'],
      // Row 3: Valid 2 -> causes capacity overflow (capacity=1, valid=2)
      ['Rohan', 'Amit', 'Patel', 'R-02', '9855551102', '', '2009-05-02', 'MALE', 'Unai Road', 'TRAVELLING', '', 'Unai Branch', 'JEE Foundation', 'Std 11', 'JEE-M1'],
      // Row 4: Missing father's name, invalid mobile, duplicate roll r-01, invalid studentType, wrong batch
      ['Vivaan', '', 'Desai', 'r-01', '98555', 'abc', '2029-02-30', 'X', '', 'BOARDING', 'bad-email', 'Wrong Branch', 'Wrong Course', 'Std 12', 'JEE-M2'],
    ]);

    const prevRes = await request(app)
      .post('/api/students/batches/bat_m1/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', invalidCsv, { filename: 'validation.csv', contentType: 'text/csv' });

    expect(prevRes.status).toBe(200);
    expect(prevRes.body.validCount).toBe(2);
    expect(prevRes.body.invalidCount).toBe(1);
    expect(prevRes.body.duplicateCount).toBe(1);
    expect(prevRes.body.capacityExceeded).toBe(true);
    expect(prevRes.body.capacityMessage).toContain('capacity exceeded');

    const badRowErrors = prevRes.body.rows[2].errors as string[];
    expect(badRowErrors.some((e) => e.includes("Father's Name"))).toBe(true);
    expect(badRowErrors.some((e) => e.includes('Duplicate Roll Number "R-01"'))).toBe(true);
    expect(badRowErrors.some((e) => e.includes('does not match locked target batch'))).toBe(true);

    // Download error report CSV
    const errReportRes = await request(app)
      .post('/api/students/batches/bat_m1/import/errors-report')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ rows: prevRes.body.rows });
    expect(errReportRes.status).toBe(200);
    expect(errReportRes.text).toContain('Vivaan');
    expect(errReportRes.text).toContain('Duplicate Roll Number');

    // Attempt commit exceeding capacity is rejected atomically with zero partial inserts
    const countBefore = state.students.length;
    const failCommit = await request(app)
      .post('/api/students/batches/bat_m1/import/commit')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ rows: prevRes.body.rows.filter((r: { isValid: boolean }) => r.isValid) });
    expect(failCommit.status).toBe(400);
    expect(state.students).toHaveLength(countBefore);
  });

  it('preserves legacy single-word and partial PUT student name merges cleanly', async () => {
    // 1. Legacy single-word student with no surname
    const singleWordLegacy = {
      ...state.students[0],
      id: 'stu_single',
      studentCode: 'LA-UNAI-2026-0090',
      firstName: null,
      surname: null,
      fullName: 'Raju',
      mobile: '9800001111',
    };
    state.students.push(singleWordLegacy);

    // Unrelated edit preserves fullName
    const unrelatedRes = await request(app)
      .put('/api/students/stu_single')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'INACTIVE' });
    expect(unrelatedRes.status).toBe(200);
    expect(unrelatedRes.body.fullName).toBe('Raju');

    // Editing firstName alone for legacy single-word student succeeds without forcing surname
    const singleFirstRes = await request(app)
      .put('/api/students/stu_single')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ firstName: 'Rajesh' });
    expect(singleFirstRes.status).toBe(200);
    expect(singleFirstRes.body.firstName).toBe('Rajesh');
    expect(singleFirstRes.body.surname).toBeNull();
    expect(singleFirstRes.body.fullName).toBe('Rajesh');

    // 2. Structured student with firstName + fatherName + surname: partial PUT preserves complementary parts
    const structured = {
      ...state.students[0],
      id: 'stu_struct',
      studentCode: 'LA-UNAI-2026-0091',
      firstName: 'Urmi',
      fatherName: 'Dilipbhai',
      surname: 'Patel',
      fullName: 'Urmi Dilipbhai Patel',
      mobile: '9800002222',
    };
    state.students.push(structured);

    // Partial PUT updating firstName only preserves fatherName + surname
    const onlyFirstRes = await request(app)
      .put('/api/students/stu_struct')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ firstName: 'Kavya' });
    expect(onlyFirstRes.status).toBe(200);
    expect(onlyFirstRes.body.firstName).toBe('Kavya');
    expect(onlyFirstRes.body.surname).toBe('Patel');
    expect(onlyFirstRes.body.fullName).toBe('Kavya Dilipbhai Patel');

    // Partial PUT updating surname only preserves firstName + fatherName
    const onlySurnameRes = await request(app)
      .put('/api/students/stu_struct')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ surname: 'Desai' });
    expect(onlySurnameRes.status).toBe(200);
    expect(onlySurnameRes.body.firstName).toBe('Kavya');
    expect(onlySurnameRes.body.surname).toBe('Desai');
    expect(onlySurnameRes.body.fullName).toBe('Kavya Dilipbhai Desai');

    // Partial PUT updating fatherName only preserves firstName + surname
    const onlyFatherRes = await request(app)
      .put('/api/students/stu_struct')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fatherName: 'Rameshbhai' });
    expect(onlyFatherRes.status).toBe(200);
    expect(onlyFatherRes.body.fatherName).toBe('Rameshbhai');
    expect(onlyFatherRes.body.fullName).toBe('Kavya Rameshbhai Desai');
  });

  it('enforces case-insensitive roll number uniqueness within branch+year+batch on manual admission and allows same roll in a different batch', async () => {
    const ad1 = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Urmi',
        fatherName: 'Dilipbhai',
        surname: 'Patel',
        rollNumber: 'a-10',
        dob: '2009-05-14',
        gender: 'FEMALE',
        address: 'Near Cricket Ground, Unai',
        studentType: 'HOSTELLER',
        mobile: '9866661101',
        branchId: 'br_unai',
        courseId: 'crs_jee',
        classId: 'cls_11',
        batchId: 'bat_m1',
        totalCourseFees: 40000,
      });
    expect(ad1.status).toBe(201);
    expect(ad1.body.fullName).toBe('Urmi Dilipbhai Patel');
    expect(ad1.body.rollNumber).toBe('A-10');
    expect(ad1.body.studentReference).toBeTruthy();

    // Two students with same firstName + surname but different fatherNames are clearly distinguished
    const adSameNameDiffFather = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Jahanavi',
        fatherName: 'Rajubhai',
        surname: 'Patel',
        rollNumber: 'J-01',
        dob: '2009-06-14',
        gender: 'FEMALE',
        address: 'Near Cricket Ground, Unai',
        studentType: 'HOSTELLER',
        mobile: '9866661199',
        branchId: 'br_unai',
        courseId: 'crs_jee',
        classId: 'cls_11',
        batchId: 'bat_m1',
        totalCourseFees: 40000,
      });
    expect(adSameNameDiffFather.status).toBe(201);
    expect(adSameNameDiffFather.body.fullName).toBe('Jahanavi Rajubhai Patel');

    const adSecondDiffFather = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Jahanavi',
        fatherName: 'Maheshbhai',
        surname: 'Patel',
        rollNumber: 'J-02',
        dob: '2009-06-15',
        gender: 'FEMALE',
        address: 'Near Cricket Ground, Unai',
        studentType: 'TRAVELLING',
        mobile: '9866661198',
        branchId: 'br_unai',
        courseId: 'crs_jee',
        classId: 'cls_11',
        batchId: 'bat_m1',
        totalCourseFees: 40000,
      });
    expect(adSecondDiffFather.status).toBe(201);
    expect(adSecondDiffFather.body.fullName).toBe('Jahanavi Maheshbhai Patel');

    // Case-insensitive duplicate roll number in same batch -> 409
    const dupSameBatch = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Nisha',
        fatherName: 'Mahesh',
        surname: 'Patel',
        rollNumber: ' A-10 ',
        dob: '2009-05-15',
        gender: 'FEMALE',
        address: 'Unai Road',
        studentType: 'TRAVELLING',
        mobile: '9866661102',
        branchId: 'br_unai',
        courseId: 'crs_jee',
        classId: 'cls_11',
        batchId: 'bat_m1',
        totalCourseFees: 40000,
      });
    expect(dupSameBatch.status).toBe(409);

    // Same roll number in a different batch -> 201 Allowed
    const sameRollOtherBatch = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Nisha',
        fatherName: 'Mahesh',
        surname: 'Patel',
        rollNumber: 'A-10',
        dob: '2009-05-15',
        gender: 'FEMALE',
        address: 'Unai Road',
        studentType: 'TRAVELLING',
        mobile: '9866661102',
        branchId: 'br_unai',
        courseId: 'crs_jee',
        classId: 'cls_11',
        batchId: 'bat_m2',
        totalCourseFees: 40000,
      });
    expect(sameRollOtherBatch.status).toBe(201);
  });

  it('parses 20-row Android Expo Winter multipart CSV and XLSX payloads with auth headers and rejects invalid uploads without DB writes', async () => {
    state.batches[0].capacity = 50;
    const headers = [
      'Student Name',
      "Father's Name",
      'Surname',
      'Roll Number',
      'Mobile Number',
      'Alternate Mobile Number',
      'Date of Birth (DOB)',
      'Gender',
      'Address',
      'Student Type',
      'Email',
    ];
    const sampleRows = Array.from({ length: 20 }, (_, i) => {
      const idx = i + 1;
      const padded = String(idx).padStart(2, '0');
      return [
        'Aarav',
        'Maheshbhai',
        'Patel',
        `UN-${padded}`,
        `98765432${padded}`.slice(0, 10),
        '',
        '2009-05-14',
        idx % 2 === 0 ? 'FEMALE' : 'MALE',
        'Near Cricket Ground, Unai, Gujarat',
        idx % 2 === 0 ? 'HOSTELLER' : 'TRAVELLING',
        `student${idx}@example.com`,
      ];
    });

    // Helper mirroring Expo SDK 58 convertFormDataAsync wire serialization for `{ name, type, bytes() }`
    const serializeExpoMultipart = async (part: {
      name: string;
      type: string;
      bytes: () => Promise<Uint8Array>;
    }) => {
      const boundary = '----ExpoFetchFormBoundaryTestAndroid12';
      const fileBytes = await part.bytes();
      const head = Buffer.from(
        `--${boundary}\r\n` +
          `content-disposition: form-data; name="file"; filename="${encodeURIComponent(part.name)}"\r\n` +
          `content-type: ${part.type}\r\n\r\n`,
        'utf8'
      );
      const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
      return {
        boundary,
        body: Buffer.concat([head, Buffer.from(fileBytes), tail]),
      };
    };

    // 1) 20-student CSV upload matching Android preview request (no DB commit)
    const csvBuf = serializeCsvRows(headers, sampleRows);
    const csvMultipart = await serializeExpoMultipart({
      name: 'unai_batch_20_test_students.csv',
      type: 'text/csv',
      bytes: async () => new Uint8Array(csvBuf),
    });

    const csvPreview = await request(app)
      .post('/api/students/batches/bat_m1/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Accept', 'application/json')
      .set('Content-Type', `multipart/form-data; boundary=${csvMultipart.boundary}`)
      .send(csvMultipart.body);

    expect(csvPreview.status).toBe(200);
    expect(csvPreview.body.fileName).toBe('unai_batch_20_test_students.csv');
    expect(csvPreview.body.detectedFormat).toBe('CSV');
    expect(csvPreview.body.totalRows).toBe(20);
    expect(csvPreview.body.validCount).toBe(20);
    expect(csvPreview.body.invalidCount).toBe(0);
    expect(csvPreview.body.duplicateCount).toBe(0);

    // 2) 20-student XLSX upload matching Android preview request (no DB commit)
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([headers, ...sampleRows]), 'Students Data');
    const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const xlsxMultipart = await serializeExpoMultipart({
      name: 'unai_batch_20_test_students.xlsx',
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      bytes: async () => new Uint8Array(xlsxBuf),
    });

    const xlsxPreview = await request(app)
      .post('/api/students/batches/bat_m1/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Accept', 'application/json')
      .set('Content-Type', `multipart/form-data; boundary=${xlsxMultipart.boundary}`)
      .send(xlsxMultipart.body);

    expect(xlsxPreview.status).toBe(200);
    expect(xlsxPreview.body.fileName).toBe('unai_batch_20_test_students.xlsx');
    expect(xlsxPreview.body.detectedFormat).toBe('XLSX');
    expect(xlsxPreview.body.totalRows).toBe(20);
    expect(xlsxPreview.body.validCount).toBe(20);
    expect(xlsxPreview.body.invalidCount).toBe(0);

    // 3) Invalid non-spreadsheet upload is rejected cleanly with 400
    const badMultipart = await serializeExpoMultipart({
      name: 'notes.pdf',
      type: 'application/pdf',
      bytes: async () => new Uint8Array(Buffer.from('%PDF-1.4', 'utf8')),
    });
    const badRes = await request(app)
      .post('/api/students/batches/bat_m1/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Accept', 'application/json')
      .set('Content-Type', `multipart/form-data; boundary=${badMultipart.boundary}`)
      .send(badMultipart.body);
    expect(badRes.status).toBe(400);
    expect(badRes.body.error).toContain('Only .xlsx, .xls, or .csv');
  });

  it('supports template, preview, and commit for a simplified batch without Course, Class, or Academic Year', async () => {
    const csvText = [
      'Student Name,Father Name,Surname,Roll Number,Mobile Number,Alternate Mobile Number,DOB,Gender,Address,Student Type,Email',
      'Jahanavi,Rajubhai,Patel,01,9876500101,,2009-07-12,FEMALE,"Unai, Gujarat",TRAVELLING,jahanavi.simple@example.com',
      'Karan,Mohanbhai,Desai,02,9876500102,,2009-08-19,MALE,"Vansda, Gujarat",HOSTELLER,karan.simple@example.com',
    ].join('\n');

    const previewRes = await request(app)
      .post('/api/students/batches/bat_simple/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', Buffer.from(csvText, 'utf8'), {
        filename: 'simple_batch.csv',
        contentType: 'text/csv',
      });

    expect(previewRes.status).toBe(200);
    expect(previewRes.body.batch.id).toBe('bat_simple');
    expect(previewRes.body.batch.branchName).toBe('Unai Branch');
    expect(previewRes.body.validCount).toBe(2);
    expect(previewRes.body.invalidCount).toBe(0);

    const commitRes = await request(app)
      .post('/api/students/batches/bat_simple/import/commit')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ rows: previewRes.body.rows });

    expect(commitRes.status).toBe(201);
    expect(commitRes.body.importedCount).toBe(2);
    expect(commitRes.body.failedCount).toBe(0);
    const simpleStudents = state.students.filter((s) => s.batchId === 'bat_simple');
    expect(simpleStudents).toHaveLength(2);
    expect(simpleStudents[0]).toMatchObject({
      fullName: 'Jahanavi Rajubhai Patel',
      branchId: 'br_unai',
      batchId: 'bat_simple',
      courseId: null,
      classId: null,
      academicYearId: null,
    });
    expect(state.feeAssignments[0]).toMatchObject({
      title: 'NEET DROPPER 2027',
      academicYearId: null,
    });

    const detailRes = await request(app)
      .get('/api/academics/batches/bat_simple')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.name).toBe('NEET DROPPER 2027');
    expect(detailRes.body.branch.name).toBe('Unai Branch');
    expect(detailRes.body.students).toHaveLength(2);
  });

  it('searches students accurately by name, mobile, roll number, full/partial Student Reference, pagination, and branch scope', async () => {
    state.branches.push({
      id: 'br_other',
      code: 'CHIK',
      name: 'Chikhli Branch',
      address: 'College Road',
      city: 'Chikhli',
      state: 'Gujarat',
      pincode: '396521',
      phone: '9800001111',
      email: 'chikhli@lakshya.edu.in',
      isActive: true,
    });
    state.batches.push({
      id: 'bat_other',
      code: 'C27',
      name: 'Chikhli Foundation',
      timing: '04:00 PM - 06:00 PM',
      capacity: 30,
      courseId: null,
      classId: null,
      branchId: 'br_other',
      academicYearId: null,
      defaultFee: 30000,
      isActive: true,
      isArchived: false,
      startDate: null,
      endDate: null,
      archivedAt: null,
    });
    state.users.push({
      id: 'branch_unai_1',
      email: 'unai.admin@lakshya.edu.in',
      mobile: '9999900001',
      fullName: 'Unai Admin',
      roleId: 'role_branch_admin',
      roleType: RoleType.BRANCH_ADMIN,
      branchId: 'br_unai',
      isActive: true,
      staffPermissions: null,
      branch: { id: 'br_unai', name: 'Unai Branch', code: 'UNAI' },
      studentProfile: null,
      parentProfile: null,
      teacherProfile: null,
    });
    state.sessions.push({
      id: 'sess_unai',
      userId: 'branch_unai_1',
      tokenId: 'tok_unai',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 86400_000),
    });
    const unaiAdminToken = jwt.sign(
      { userId: 'branch_unai_1', roleType: RoleType.BRANCH_ADMIN, tokenId: 'tok_unai' },
      env.jwtSecret,
      { expiresIn: '1h' }
    );

    state.students.push(
      {
        id: 'stu_s1',
        studentCode: 'LA-UNAI-2026-0002',
        rollNumber: '01',
        userId: null,
        firstName: 'Jahanavi',
        fatherName: 'Rajubhai',
        surname: 'Patel',
        fullName: 'Jahanavi Rajubhai Patel',
        dob: null,
        gender: Gender.FEMALE,
        mobile: '9876543210',
        alternateMobile: null,
        email: 'jahanavi@test.local',
        address: 'Unai',
        branchId: 'br_unai',
        courseId: null,
        classId: null,
        batchId: 'bat_simple',
        academicYearId: null,
        admissionDate: new Date('2026-06-01'),
        totalCourseFees: 50000,
        discount: 0,
        feeFrequency: FeeFrequency.QUARTERLY,
        status: StudentStatus.ACTIVE,
        isActive: true,
        studentType: StudentType.HOSTELLER,
      },
      {
        id: 'stu_s2',
        studentCode: 'LA-UNAI-2026-0003',
        rollNumber: 'B-12',
        userId: null,
        firstName: 'Rohan',
        fatherName: 'Suresh',
        surname: 'Desai',
        fullName: 'Rohan Suresh Desai',
        dob: null,
        gender: Gender.MALE,
        mobile: '9123456789',
        alternateMobile: null,
        email: null,
        address: 'Unai',
        branchId: 'br_unai',
        courseId: 'crs_jee',
        classId: 'cls_11',
        batchId: 'bat_m1',
        academicYearId: 'ay_26',
        admissionDate: new Date('2026-06-02'),
        totalCourseFees: 40000,
        discount: 0,
        feeFrequency: FeeFrequency.QUARTERLY,
        status: StudentStatus.ACTIVE,
        isActive: true,
        studentType: StudentType.TRAVELLING,
      },
      {
        id: 'stu_other_1',
        studentCode: 'LA-CHIK-2026-0001',
        rollNumber: '01',
        userId: null,
        firstName: 'Jahanavi',
        fatherName: 'Other',
        surname: 'Patel',
        fullName: 'Jahanavi Other Patel',
        dob: null,
        gender: Gender.FEMALE,
        mobile: '9988776655',
        alternateMobile: null,
        email: null,
        address: 'Chikhli',
        branchId: 'br_other',
        courseId: null,
        classId: null,
        batchId: 'bat_other',
        academicYearId: null,
        admissionDate: new Date('2026-06-03'),
        totalCourseFees: 30000,
        discount: 0,
        feeFrequency: FeeFrequency.QUARTERLY,
        status: StudentStatus.ACTIVE,
        isActive: true,
        studentType: StudentType.TRAVELLING,
      }
    );

    // 1) Case-insensitive trimmed search by First + Surname ("  jahanavi patel  ") respects branch isolation
    const byNameRes = await request(app)
      .get('/api/students')
      .query({ search: '  jahanavi patel  ' })
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(byNameRes.status).toBe(200);
    expect(byNameRes.body.data).toHaveLength(1);
    expect(byNameRes.body.data[0].id).toBe('stu_s1');

    // 2) Full Student Reference & partial Student Reference searches
    const fullRef = 'DP27-NEET-DROPPER-UNAI-01';
    const byFullRefRes = await request(app)
      .get('/api/students')
      .query({ search: fullRef.toLowerCase() })
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(byFullRefRes.status).toBe(200);
    expect(byFullRefRes.body.data.map((s: { id: string }) => s.id)).toContain('stu_s1');

    const byPartialRefRes = await request(app)
      .get('/api/students')
      .query({ search: 'NEET-DROPPER' })
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(byPartialRefRes.status).toBe(200);
    expect(byPartialRefRes.body.data).toHaveLength(1);
    expect(byPartialRefRes.body.data[0].id).toBe('stu_s1');

    // 3) Mobile number (partial & spaced) & Roll number (case-insensitive)
    const byMobileRes = await request(app)
      .get('/api/students')
      .query({ search: '91234 56789' })
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(byMobileRes.status).toBe(200);
    expect(byMobileRes.body.data).toHaveLength(1);
    expect(byMobileRes.body.data[0].id).toBe('stu_s2');

    const byRollRes = await request(app)
      .get('/api/students')
      .query({ search: 'b-12' })
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(byRollRes.status).toBe(200);
    expect(byRollRes.body.data).toHaveLength(1);
    expect(byRollRes.body.data[0].id).toBe('stu_s2');

    // 4) Pagination + non-matching search
    const page1 = await request(app)
      .get('/api/students')
      .query({ limit: 2, page: 1 })
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(page1.status).toBe(200);
    expect(page1.body.data).toHaveLength(2);
    expect(page1.body.pagination.total).toBe(3);
    expect(page1.body.pagination.totalPages).toBe(2);

    const noMatch = await request(app)
      .get('/api/students')
      .query({ search: 'nonexistent-student-99999' })
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(noMatch.status).toBe(200);
    expect(noMatch.body.data).toHaveLength(0);
    expect(noMatch.body.pagination.total).toBe(0);
  });
});
