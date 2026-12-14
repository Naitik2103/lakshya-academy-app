import bcrypt from 'bcryptjs';
import request from 'supertest';
import {
  FeeFrequency,
  FeeStatus,
  FeeType,
  Gender,
  PaymentMethod,
  PaymentRecordStatus,
  RoleType,
  StudentStatus,
  StudentType,
} from '@prisma/client';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'lakshya-test-jwt-secret-key-2026-secure';
  return {
    users: [] as {
      id: string;
      email: string;
      mobile: string | null;
      passwordHash: string;
      fullName: string;
      avatarUrl: string | null;
      roleId: string;
      roleType: RoleType;
      branchId: string | null;
      isActive: boolean;
      staffPermissions: null;
      branch: { id: string; name: string; code: string } | null;
      studentProfile: { id: string; studentCode: string } | null;
      parentProfile: { id: string } | null;
      teacherProfile: {
        id: string;
        canViewFees: boolean;
        canExportData: boolean;
        batches: { batchId: string }[];
      } | null;
    }[],
    sessions: [] as {
      id: string;
      userId: string;
      tokenId: string;
      revokedAt: Date | null;
      expiresAt: Date;
    }[],
    branches: [
      { id: 'br_pune', code: 'PUNE', name: 'Pune Main', address: 'FC Road', city: 'Pune', state: 'MH', pincode: '411004', phone: '9800000101', email: 'pune@lakshya.edu.in', isActive: true },
      { id: 'br_unai', code: 'UNAI', name: 'Unai Branch', address: 'Main Road', city: 'Unai', state: 'GJ', pincode: '396590', phone: '9800000102', email: 'unai@lakshya.edu.in', isActive: true },
      { id: 'br_surat', code: 'SURAT', name: 'Surat Branch', address: 'Ring Road', city: 'Surat', state: 'GJ', pincode: '395002', phone: '9800000103', email: 'surat@lakshya.edu.in', isActive: true },
    ],
    academicYears: [
      { id: 'ay_26', name: '2026-27', startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31'), isCurrent: true, isActive: true },
    ],
    courses: [
      { id: 'crs_1', code: 'JEE', name: 'JEE Foundation', defaultFee: 80000, durationMonths: 12, branchId: 'br_pune', isActive: true },
    ],
    classes: [
      { id: 'cls_1', name: 'Class 11', level: 'Science', courseId: 'crs_1', branchId: 'br_pune', isActive: true },
    ],
    batches: [
      {
        id: 'bat_1',
        code: 'PUNE-JEE-1',
        name: 'Pune JEE Morning',
        timing: '07:00 AM - 09:00 AM',
        capacity: 40,
        courseId: 'crs_1',
        classId: 'cls_1',
        branchId: 'br_pune',
        academicYearId: 'ay_26',
        defaultFee: 80000,
        isActive: true,
        isArchived: false,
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
  };
});

vi.mock('../config/prisma.js', () => {
  const enrichStudent = (s: Record<string, unknown>) => ({
    ...s,
    branch: state.branches.find((b) => b.id === s.branchId)!,
    course: state.courses.find((c) => c.id === s.courseId)!,
    academicClass: state.classes.find((c) => c.id === s.classId)!,
    batch: state.batches.find((b) => b.id === s.batchId)!,
    academicYear: state.academicYears[0],
    parents: state.studentParents
      .filter((sp) => sp.studentId === s.id)
      .map((sp) => ({ ...sp, parent: state.parents.find((p) => p.id === sp.parentId)! })),
    feeAssignments: state.feeAssignments.filter((f) => f.studentId === s.id),
    payments: state.payments.filter((p) => p.studentId === s.id),
    receipts: state.receipts.filter((r) => r.studentId === s.id),
  });

  const withUserRelations = (u: (typeof state.users)[number] | undefined | null) =>
    u
      ? {
          ...u,
          role: {
            id: u.roleId,
            name: u.roleType,
            label: u.roleType,
            permissions: [],
          },
          parentProfile: u.parentProfile
            ? {
                ...u.parentProfile,
                children: state.studentParents
                  .filter((sp) => sp.parentId === u.parentProfile!.id)
                  .map((sp) => ({
                    studentId: sp.studentId,
                    student: enrichStudent(state.students.find((s) => s.id === sp.studentId)!),
                  })),
              }
            : null,
        }
      : null;

  const prismaMock = {
    $queryRaw: vi.fn(async () => [{ '?column?': 1 }]),
    branch: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => state.branches.find((b) => b.id === where.id) ?? null),
      findMany: vi.fn(async () =>
        state.branches.map((b) => ({
          ...b,
          users: [],
          _count: {
            students: state.students.filter((s) => s.branchId === b.id).length,
            teachers: 0,
            batches: state.batches.filter((bat) => bat.branchId === b.id).length,
          },
        }))
      ),
      count: vi.fn(async () => state.branches.length),
    },
    academicYear: {
      findUnique: vi.fn(async () => state.academicYears[0]),
      findUniqueOrThrow: vi.fn(async () => state.academicYears[0]),
      findFirst: vi.fn(async () => state.academicYears[0]),
      findFirstOrThrow: vi.fn(async () => state.academicYears[0]),
    },
    course: {
      findMany: vi.fn(async () => state.courses),
      findUniqueOrThrow: vi.fn(async () => state.courses[0]),
    },
    academicClass: {
      findMany: vi.fn(async () => state.classes),
      findUniqueOrThrow: vi.fn(async () => state.classes[0]),
    },
    batch: {
      findMany: vi.fn(async () =>
        state.batches.map((b) => ({
          ...b,
          branch: state.branches[0],
          course: state.courses[0],
          academicClass: state.classes[0],
          academicYear: state.academicYears[0],
          teachers: [],
          _count: { students: state.students.filter((s) => s.batchId === b.id).length, teachers: 0 },
          students: state.students.filter((s) => s.batchId === b.id).map((s) => ({
            ...s,
            feeAssignments: state.feeAssignments.filter((f) => f.studentId === s.id),
          })),
        }))
      ),
      findUniqueOrThrow: vi.fn(async () => state.batches[0]),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.batches.find((b) => b.id === where.id) ?? null
      ),
    },
    role: {
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { name: RoleType } }) => ({
        id: `role_${where.name.toLowerCase()}`,
        name: where.name,
      })),
    },
    user: {
      findFirst: vi.fn(async ({ where }: { where?: Record<string, unknown> }) => {
        if (!where) return withUserRelations(state.users[0]);
        if (where.OR && Array.isArray(where.OR)) {
          return withUserRelations(
            state.users.find((u) =>
              (where.OR as Record<string, unknown>[]).some((c) => {
                const em = c.email as { equals?: string } | string | undefined;
                if (typeof em === 'string') return u.email.toLowerCase() === em.toLowerCase();
                if (em && typeof em === 'object' && em.equals) return u.email.toLowerCase() === em.equals.toLowerCase();
                if (typeof c.mobile === 'string') return u.mobile === c.mobile;
                return false;
              })
            )
          );
        }
        return null;
      }),
      findMany: vi.fn(async () => state.users.map((u) => withUserRelations(u)!)),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; email?: string } }) => {
        if (where.id) return withUserRelations(state.users.find((u) => u.id === where.id));
        if (where.email) {
          return withUserRelations(state.users.find((u) => u.email.toLowerCase() === where.email!.toLowerCase()));
        }
        return null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const u = {
          id: `usr_${state.users.length + 1}`,
          avatarUrl: null,
          staffPermissions: null,
          branch: state.branches.find((b) => b.id === data.branchId) ?? null,
          studentProfile: null,
          parentProfile: null,
          teacherProfile: null,
          isActive: true,
          ...data,
        } as (typeof state.users)[number];
        state.users.push(u);
        return u;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const u = state.users.find((x) => x.id === where.id)!;
        Object.assign(u, data);
        return u;
      }),
    },
    userSession: {
      create: vi.fn(async ({ data }: { data: { userId: string; tokenId: string; expiresAt: Date } }) => {
        const s = { id: `sess_${state.sessions.length + 1}`, revokedAt: null, ...data };
        state.sessions.push(s);
        return s;
      }),
      findUnique: vi.fn(async ({ where }: { where: { tokenId: string } }) =>
        state.sessions.find((s) => s.tokenId === where.tokenId) ?? null
      ),
    },
    teacher: {
      count: vi.fn(async () => 2),
    },
    student: {
      count: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        if (!where || Object.keys(where).length === 0) return state.students.length;
        if (where.branchId) return state.students.filter((s) => s.branchId === where.branchId).length;
        return state.students.length;
      }),
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        let rows = state.students;
        const idFilter = where?.id as { in?: string[] } | string | undefined;
        if (typeof idFilter === 'string') {
          rows = rows.filter((s) => s.id === idFilter);
        } else if (idFilter && typeof idFilter === 'object' && Array.isArray(idFilter.in)) {
          const allowed = new Set(idFilter.in.map(String));
          rows = rows.filter((s) => allowed.has(String(s.id)));
        }
        const parentsSome = (where?.parents as { some?: { parentId?: string } } | undefined)?.some;
        if (parentsSome?.parentId) {
          const allowedIds = new Set(
            state.studentParents.filter((sp) => sp.parentId === parentsSome.parentId).map((sp) => sp.studentId)
          );
          rows = rows.filter((s) => allowedIds.has(String(s.id)));
        }
        return rows.map(enrichStudent);
      }),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return (
          state.students.find((s) => {
            if (where.OR && Array.isArray(where.OR)) {
              return where.OR.some((c: Record<string, unknown>) => {
                if (typeof c.mobile === 'string') return s.mobile === c.mobile;
                if (c.email && typeof c.email === 'object' && 'equals' in c.email) {
                  return String(s.email || '').toLowerCase() === String(c.email.equals).toLowerCase();
                }
                return false;
              });
            }
            if (where.rollNumber && typeof where.rollNumber === 'object' && 'equals' in where.rollNumber) {
              return (
                s.branchId === where.branchId &&
                s.academicYearId === where.academicYearId &&
                s.batchId === where.batchId &&
                String(s.rollNumber || '').toLowerCase() === String(where.rollNumber.equals).toLowerCase()
              );
            }
            if (where.studentCode && typeof where.studentCode === 'object' && 'startsWith' in where.studentCode) {
              return String(s.studentCode).startsWith(String(where.studentCode.startsWith));
            }
            return false;
          }) ?? null
        );
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const s = state.students.find((x) => x.id === where.id);
        return s ? enrichStudent(s) : null;
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const s = state.students.find((x) => x.id === where.id);
        if (!s) throw new Error('Student not found');
        return enrichStudent(s);
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `st_${state.students.length + 1}`, createdAt: new Date(), updatedAt: new Date(), ...data };
        state.students.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const s = state.students.find((x) => x.id === where.id)!;
        for (const [k, v] of Object.entries(data)) {
          if (v !== undefined) s[k] = v;
        }
        return s;
      }),
    },
    parent: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string; mobile?: string } }) => {
        if (where.id) {
          const p = state.parents.find((x) => x.id === where.id);
          if (!p) return null;
          const childIds = state.studentParents.filter((sp) => sp.parentId === p.id).map((sp) => sp.studentId);
          return {
            ...p,
            children: childIds.map((sid) => ({
              student: enrichStudent(state.students.find((s) => s.id === sid)!),
            })),
          };
        }
        return state.parents.find((p) => p.mobile === where.mobile) ?? null;
      }),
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
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const a = state.feeAssignments.find((x) => x.id === where.id);
        return a ? { ...a, student: enrichStudent(state.students.find((s) => s.id === a.studentId)!) } : null;
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const a = state.feeAssignments.find((x) => x.id === where.id)!;
        return {
          additionalCharges: 0,
          scholarshipAmount: 0,
          lateFeeAmount: 0,
          ...a,
          payments: state.payments.filter((p) => p.feeAssignmentId === a.id),
        };
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `fa_${state.feeAssignments.length + 1}`,
          additionalCharges: 0,
          scholarshipAmount: 0,
          lateFeeAmount: 0,
          ...data,
        };
        state.feeAssignments.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const a = state.feeAssignments.find((x) => x.id === where.id)!;
        Object.assign(a, data);
        return a;
      }),
    },
    feePayment: {
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        let rows = state.payments;
        if (where?.studentId) rows = rows.filter((p) => p.studentId === where.studentId);
        return rows.map((p) => ({
          ...p,
          student: enrichStudent(state.students.find((s) => s.id === p.studentId)!),
          feeAssignment: state.feeAssignments.find((f) => f.id === p.feeAssignmentId) ?? null,
          recordedBy: { fullName: 'Arjun Mehta' },
          receipt: state.receipts.find((r) => r.feePaymentId === p.id) ?? null,
          transaction: null,
        }));
      }),
      findUnique: vi.fn(async () => null),
      groupBy: vi.fn(async () =>
        state.branches.map((b) => ({
          branchId: b.id,
          _sum: {
            amount: state.payments
              .filter((p) => p.branchId === b.id && p.status === PaymentRecordStatus.VERIFIED)
              .reduce((sum, p) => sum + Number(p.amount), 0),
          },
        }))
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `pay_${state.payments.length + 1}`, ...data };
        state.payments.push(row);
        return row;
      }),
    },
    receipt: {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const r = state.receipts.find((x) => x.id === where.id);
        if (!r) return null;
        return {
          ...r,
          branch: state.branches[0],
          student: enrichStudent(state.students.find((s) => s.id === r.studentId)!),
          feePayment: state.feeAssignments.find((f) => f.studentId === r.studentId)
            ? {
                feeAssignmentId: state.feeAssignments[0]?.id ?? '',
                status: PaymentRecordStatus.VERIFIED,
                isRefund: false,
                feeAssignment: state.feeAssignments[0] ?? null,
              }
            : null,
        };
      }),
      findMany: vi.fn(async () =>
        state.receipts.map((r) => ({
          ...r,
          student: enrichStudent(state.students.find((s) => s.id === r.studentId)!),
        }))
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `rcpt_${state.receipts.length + 1}`, createdAt: new Date(), ...data };
        state.receipts.push(row);
        return row;
      }),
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
    academySettings: {
      findUnique: vi.fn(async () => ({
        id: 'default',
        receiptPrefix: 'LA',
        receiptFormat: 'ACADEMIC_YEAR_SLASH',
      })),
    },
    notification: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
    },
    activityLog: {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(async () => state.activityLogs),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: String(data.id || `log_${state.activityLogs.length + 1}`), createdAt: new Date(), ...data };
        state.activityLogs.push(row);
        return row;
      }),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prismaMock)),
  };
  return { prisma: prismaMock };
});

vi.mock('../services/emailOtpService.js', () => ({
  isEmailDeliveryConfigured: () => true,
  normalizeEmailAddress: (raw: string) => {
    const trimmed = raw.trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? trimmed : null;
  },
  sendStudentWelcomeEmail: vi.fn(async () => {}),
}));

import { createApp } from '../app.js';

const app = createApp();

async function loginAs(identifier: string, password = 'Password@123') {
  const res = await request(app).post('/api/auth/login').send({ identifier, password });
  expect(res.status).toBe(200);
  return res.body as { token: string; user: { id: string; roleType: string; studentProfile?: { id: string } } };
}

describe('Lakshya Academy End-to-End API Integration (Mocked Fixtures)', () => {
  let superToken = '';
  let puneAdminToken = '';
  let teacherToken = '';
  let studentToken = '';
  let parentToken = '';

  beforeAll(async () => {
    const passHash = await bcrypt.hash('Password@123', 10);

    // Seed 13 mock students across 3 branches for dashboard KPIs & RBAC tests
    for (let i = 1; i <= 13; i++) {
      const br = state.branches[(i - 1) % 3].id;
      const stId = `stu_seed_${i}`;
      state.students.push({
        id: stId,
        studentCode: `LA-PUNE-2026-${String(i).padStart(4, '0')}`,
        rollNumber: String(i).padStart(2, '0'),
        userId: i === 1 ? 'u_stu' : null,
        firstName: i === 1 ? 'Aarav' : `Student${i}`,
        fullName: i === 1 ? 'Aarav Kulkarni' : `Student${i} Test`,
        fatherName: 'Rajesh Kulkarni',
        surname: i === 1 ? 'Kulkarni' : 'Test',
        dob: new Date('2009-05-14'),
        gender: Gender.MALE,
        mobile: `98000010${String(i).padStart(2, '0')}`,
        email: i === 1 ? 'aarav.kulkarni@student.lakshya.edu.in' : null,
        address: 'FC Road, Pune',
        branchId: br,
        courseId: 'crs_1',
        classId: 'cls_1',
        batchId: 'bat_1',
        academicYearId: 'ay_26',
        admissionDate: new Date(),
        totalCourseFees: 40000,
        discount: 0,
        feeFrequency: FeeFrequency.QUARTERLY,
        status: StudentStatus.ACTIVE,
        isActive: true,
        studentType: StudentType.HOSTELLER,
      });
      state.feeAssignments.push({
        id: `fa_seed_${i}`,
        studentId: stId,
        academicYearId: 'ay_26',
        title: 'JEE Foundation (2026-27)',
        feeType: FeeType.COURSE,
        frequency: FeeFrequency.QUARTERLY,
        baseAmount: 40000,
        discountAmount: 0,
        totalPayable: 40000,
        paidAmount: 10000,
        remainingAmount: 30000,
        status: FeeStatus.PARTIAL,
        dueDate: new Date(Date.now() + 86400_000 * 10),
      });
      state.payments.push({
        id: `pay_seed_${i}`,
        studentId: stId,
        feeAssignmentId: `fa_seed_${i}`,
        branchId: br,
        amount: 10000,
        paymentDate: new Date(),
        paymentMethod: PaymentMethod.CASH,
        referenceNumber: `CASH-SEED-${i}`,
        status: PaymentRecordStatus.VERIFIED,
        isRefund: false,
        isCorrection: false,
      });
    }

    state.parents.push({
      id: 'par_kulkarni',
      userId: 'u_par',
      fullName: 'Rajesh Kulkarni',
      mobile: '9800002001',
      email: 'rajesh.kulkarni@gmail.com',
      address: 'Pune',
    });
    state.studentParents.push(
      { id: 'sp_1', studentId: 'stu_seed_1', parentId: 'par_kulkarni', relation: 'Father', isPrimary: true },
      { id: 'sp_2', studentId: 'stu_seed_2', parentId: 'par_kulkarni', relation: 'Father', isPrimary: true }
    );

    state.users.push(
      {
        id: 'u_sa',
        email: 'arjun.mehta@lakshyaacademy.edu.in',
        mobile: '9800000001',
        passwordHash: passHash,
        fullName: 'Arjun Mehta',
        avatarUrl: null,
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
      {
        id: 'u_ba',
        email: 'priya.deshmukh@lakshyaacademy.edu.in',
        mobile: '9800000002',
        passwordHash: passHash,
        fullName: 'Priya Deshmukh',
        avatarUrl: null,
        roleId: 'role_branch_admin',
        roleType: RoleType.BRANCH_ADMIN,
        branchId: 'br_pune',
        isActive: true,
        staffPermissions: null,
        branch: state.branches[0],
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
      {
        id: 'u_tc',
        email: 'rohit.sharma@lakshyaacademy.edu.in',
        mobile: '9800000003',
        passwordHash: passHash,
        fullName: 'Rohit Sharma',
        avatarUrl: null,
        roleId: 'role_teacher',
        roleType: RoleType.TEACHER,
        branchId: 'br_pune',
        isActive: true,
        staffPermissions: null,
        branch: state.branches[0],
        studentProfile: null,
        parentProfile: null,
        teacherProfile: { id: 'tc_1', canViewFees: false, canExportData: false, batches: [{ batchId: 'bat_1' }] },
      },
      {
        id: 'u_stu',
        email: 'aarav.kulkarni@student.lakshya.edu.in',
        mobile: '9800001001',
        passwordHash: passHash,
        fullName: 'Aarav Kulkarni',
        avatarUrl: null,
        roleId: 'role_student',
        roleType: RoleType.STUDENT,
        branchId: 'br_pune',
        isActive: true,
        staffPermissions: null,
        branch: state.branches[0],
        studentProfile: { id: 'stu_seed_1', studentCode: 'LA-PUNE-2026-0001' },
        parentProfile: null,
        teacherProfile: null,
      },
      {
        id: 'u_par',
        email: 'rajesh.kulkarni@gmail.com',
        mobile: '9800002001',
        passwordHash: passHash,
        fullName: 'Rajesh Kulkarni',
        avatarUrl: null,
        roleId: 'role_parent',
        roleType: RoleType.PARENT,
        branchId: 'br_pune',
        isActive: true,
        staffPermissions: null,
        branch: state.branches[0],
        studentProfile: null,
        parentProfile: { id: 'par_kulkarni' },
        teacherProfile: null,
      }
    );

    const [sa, ba, tc, st, pr] = await Promise.all([
      loginAs('arjun.mehta@lakshyaacademy.edu.in'),
      loginAs('priya.deshmukh@lakshyaacademy.edu.in'),
      loginAs('rohit.sharma@lakshyaacademy.edu.in'),
      loginAs('aarav.kulkarni@student.lakshya.edu.in'),
      loginAs('rajesh.kulkarni@gmail.com'),
    ]);
    superToken = sa.token;
    puneAdminToken = ba.token;
    teacherToken = tc.token;
    studentToken = st.token;
    parentToken = pr.token;
  });

  it('returns healthy status with verified database connectivity', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database).toBe('connected');
  });

  it('handles CORS preflight and rejects invalid credentials cleanly', async () => {
    const preflight = await request(app)
      .options('/api/auth/login')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST');
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-origin']).toBe('http://localhost:5173');

    const badEmail = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'unknown@lakshyaacademy.edu.in', password: 'Password@123' });
    expect(badEmail.status).toBe(401);

    const badPass = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'priya.deshmukh@lakshyaacademy.edu.in', password: 'WrongPassword!' });
    expect(badPass.status).toBe(401);
  });

  it('returns live Super Admin dashboard metrics and charts from database', async () => {
    const res = await request(app)
      .get('/api/dashboard/admin')
      .set('Authorization', `Bearer ${superToken}`);

    expect(res.status).toBe(200);
    expect(res.body.kpis.totalStudents).toBeGreaterThanOrEqual(13);
    expect(res.body.kpis.totalBranches).toBe(3);
    expect(res.body.kpis.totalFeeCollection).toBeGreaterThan(0);
    expect(res.body.charts.branchCollection.length).toBe(3);
  });

  it('enforces strict role-based & branch-level isolation', async () => {
    const stAdmin = await request(app)
      .get('/api/dashboard/admin')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(stAdmin.status).toBe(403);

    const baBranch = await request(app)
      .post('/api/branches')
      .set('Authorization', `Bearer ${puneAdminToken}`)
      .send({
        code: 'TEST-99',
        name: 'Unauthorized Branch',
        address: 'Addr',
        city: 'Pune',
        state: 'MH',
        pincode: '411001',
        phone: '9999999999',
        email: 'x@y.com',
      });
    expect(baBranch.status).toBe(403);

    const tcPay = await request(app)
      .get('/api/payments')
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(tcPay.status).toBe(403);

    const prDash = await request(app)
      .get('/api/dashboard/parent')
      .set('Authorization', `Bearer ${parentToken}`);
    expect(prDash.status).toBe(200);
    expect(prDash.body.children.length).toBe(2);
  });

  it('supports student creation/update, fee assignment, cash payment recording, and payment history', async () => {
    const branchesRes = await request(app)
      .get('/api/branches')
      .set('Authorization', `Bearer ${superToken}`);
    const coursesRes = await request(app)
      .get('/api/academics/courses')
      .set('Authorization', `Bearer ${superToken}`);
    const classesRes = await request(app)
      .get('/api/academics/classes')
      .set('Authorization', `Bearer ${superToken}`);
    const batchesRes = await request(app)
      .get('/api/academics/batches')
      .set('Authorization', `Bearer ${superToken}`);

    const branchId = branchesRes.body[0].id;
    const courseId = coursesRes.body[0].id;
    const classId = classesRes.body.find((c: { branchId: string }) => c.branchId === branchId).id;
    const batchId = batchesRes.body.find((b: { branchId: string }) => b.branchId === branchId).id;

    // 1. Add student using the redesigned required admission fields
    const uniq = Date.now();
    const createSt = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        firstName: 'Prod',
        fatherName: 'Parent',
        surname: 'Verify',
        rollNumber: 'PV-01',
        dob: '2009-05-14',
        gender: 'MALE',
        address: 'Main Campus Road, Pune',
        studentType: 'HOSTELLER',
        mobile: `9899${String(uniq).slice(-6)}`,
        email: `prod.verify.${uniq}@student.lakshya.edu.in`,
        branchId,
        courseId,
        classId,
        batchId,
        totalCourseFees: 80000,
        discount: 5000,
        feeFrequency: 'QUARTERLY',
        parentName: 'Parent Verify',
        parentMobile: `9888${String(uniq).slice(-6)}`,
      });
    expect(createSt.status).toBe(201);
    expect(createSt.body.fullName).toBe('Prod Parent Verify');
    expect(createSt.body.rollNumber).toBe('PV-01');
    expect(createSt.body.studentReference).toBeTruthy();
    expect(createSt.body.studentReference).toContain('PV-01');
    expect(createSt.body.temporaryPassword).toBeUndefined();
    expect(createSt.body.onboarding.status).toBe('EMAIL_SENT');
    const studentId = createSt.body.id;

    // 2. Update student
    const updSt = await request(app)
      .put(`/api/students/${studentId}`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ address: 'FC Road, Pune' });
    expect(updSt.status).toBe(200);
    expect(updSt.body.address).toBe('FC Road, Pune');

    // 3. Create additional fee record
    const feeRes = await request(app)
      .post('/api/fees/assignments')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        studentId,
        title: 'Examination & Lab Fee',
        feeType: 'EXAMINATION',
        frequency: 'ONE_TIME',
        baseAmount: 5000,
        dueDate: '2026-12-30',
      });
    expect(feeRes.status).toBe(201);
    expect(Number(feeRes.body.remainingAmount)).toBe(5000);

    // 4. Record CASH payment & verify payment history + receipt
    const payRes = await request(app)
      .post('/api/payments/record')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        studentId,
        feeAssignmentId: feeRes.body.id,
        amount: 2500,
        paymentMethod: 'CASH',
        referenceNumber: `CASH-TEST-${uniq}`,
      });
    expect(payRes.status).toBe(201);
    expect(payRes.body.receipt.receiptNumber).toMatch(
      /^LA(?:-[A-Z0-9]+-\d{2}-\d{2}-|\/\d{4}-\d{2}\/)\d{4,}$/
    );

    const rcptDetailRes = await request(app)
      .get(`/api/receipts/${payRes.body.receipt.id}`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(rcptDetailRes.status).toBe(200);
    expect(rcptDetailRes.body.receipt.studentName).toBe('Prod Parent Verify');
    expect(rcptDetailRes.body.receipt.studentReference).toBeTruthy();
    expect(rcptDetailRes.body.receipt.studentReference).toContain('PV-01');

    const historyRes = await request(app)
      .get(`/api/payments?studentId=${studentId}`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.length).toBeGreaterThanOrEqual(1);
    expect(historyRes.body[0].student.studentReference).toContain('PV-01');
  });
});
