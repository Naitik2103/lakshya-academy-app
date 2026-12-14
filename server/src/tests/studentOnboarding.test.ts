import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FeeFrequency,
  FeeType,
  Gender,
  PaymentMethod,
  RoleType,
  StudentStatus,
} from '@prisma/client';

const state = vi.hoisted(() => {
  type MockUser = {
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
    resetTokenHash: string | null;
    resetTokenExp: Date | null;
    lastLoginAt: Date | null;
    googleSub: string | null;
    staffPermissions: null;
    branch: { id: string; name: string; code: string } | null;
    studentProfile: { id: string; studentCode: string } | null;
    parentProfile: null;
    teacherProfile: null;
  };

  type MockStudent = {
    id: string;
    studentCode: string;
    userId: string | null;
    fullName: string;
    fatherName: string | null;
    motherName: string | null;
    mobile: string;
    alternateMobile: string | null;
    email: string | null;
    avatarUrl: string | null;
    address: string | null;
    branchId: string;
    courseId: string;
    classId: string;
    batchId: string;
    academicYearId: string;
    totalCourseFees: number;
    discount: number;
    feeFrequency: FeeFrequency;
    status: StudentStatus;
    isActive: boolean;
  };

  return {
    users: [] as MockUser[],
    students: [] as MockStudent[],
    parents: [] as { id: string; userId: string | null; fullName: string; mobile: string; email: string | null }[],
    studentParents: [] as { id: string; studentId: string; parentId: string; relation: string; isPrimary: boolean }[],
    feeAssignments: [] as { id: string; studentId: string; remainingAmount: number; totalPayable: number }[],
    payments: [] as { id: string; studentId: string; amount: number }[],
    receipts: [] as { id: string; receiptNumber: string; studentId: string }[],
    notifications: [] as { id: string; title: string }[],
    sessions: [] as { id: string; userId: string; tokenId: string; revokedAt: Date | null; expiresAt: Date }[],
    activityLogs: [] as {
      id: string;
      userId: string | null;
      action: string;
      entityType: string;
      entityId: string | null;
      description: string;
      metadata: unknown;
    }[],
    brevoRequests: [] as {
      url: string;
      body: {
        sender: { name: string; email: string };
        to: Array<{ email: string; name?: string }>;
        subject: string;
        htmlContent: string;
        textContent: string;
      };
    }[],
    mockFetch: vi.fn<typeof fetch>(),
    seqCounter: 0,
  };
});

vi.mock('../config/prisma.js', () => {
  const matchUser = (where: Record<string, unknown>, u: (typeof state.users)[number]): boolean => {
    if (where.id) {
      if (typeof where.id === 'string' && u.id !== where.id) return false;
      if (typeof where.id === 'object' && (where.id as { not?: string }).not === u.id) return false;
    }
    if (typeof where.isActive === 'boolean' && u.isActive !== where.isActive) return false;
    if (where.resetTokenHash && u.resetTokenHash !== where.resetTokenHash) return false;
    if (where.resetTokenExp && typeof where.resetTokenExp === 'object') {
      const gt = (where.resetTokenExp as { gt?: Date }).gt;
      if (gt && (!u.resetTokenExp || u.resetTokenExp <= gt)) return false;
    }
    if (where.OR && Array.isArray(where.OR)) {
      const ok = where.OR.some((clause: Record<string, unknown>) => matchUser(clause, u));
      if (!ok) return false;
    }
    if (where.email) {
      if (typeof where.email === 'string' && u.email.toLowerCase() !== where.email.toLowerCase()) return false;
      if (typeof where.email === 'object') {
        const eq = (where.email as { equals?: string }).equals;
        if (!eq || u.email.toLowerCase() !== eq.toLowerCase()) return false;
      }
    }
    if (typeof where.mobile === 'string' && u.mobile !== where.mobile) return false;
    return true;
  };

  const prismaMock = {
    branch: {
      findFirst: vi.fn(async () => ({ id: 'branch_1', name: 'Unai', code: 'UNAI', isActive: true })),
    },
    academicYear: {
      findFirst: vi.fn(async () => ({ id: 'ay_1', name: '2026-27', isCurrent: true })),
      findFirstOrThrow: vi.fn(async () => ({ id: 'ay_1', name: '2026-27', isCurrent: true })),
      findUniqueOrThrow: vi.fn(async () => ({ id: 'ay_1', name: '2026-27', isCurrent: true })),
    },
    academicClass: {
      findUniqueOrThrow: vi.fn(async () => ({ id: 'class_1', name: '10th' })),
    },
    course: {
      findMany: vi.fn(async () => [{ id: 'course_1', code: 'SCI10', name: 'Std 10 Science', defaultFee: 20000 }]),
      findUniqueOrThrow: vi.fn(async () => ({ id: 'course_1', code: 'SCI10', name: 'Std 10 Science', defaultFee: 20000 })),
    },
    batch: {
      findMany: vi.fn(async () => [{ id: 'batch_1', code: 'B1', name: 'Morning Batch', courseId: 'course_1', classId: 'class_1', branchId: 'branch_1' }]),
      findFirst: vi.fn(async () => ({ id: 'batch_1', code: 'B1', name: 'Morning Batch', courseId: 'course_1', classId: 'class_1', branchId: 'branch_1' })),
      findUniqueOrThrow: vi.fn(async () => ({ id: 'batch_1', code: 'B1', name: 'Morning Batch', courseId: 'course_1', classId: 'class_1', branchId: 'branch_1' })),
    },
    role: {
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { name: RoleType } }) => ({
        id: `role_${where.name.toLowerCase()}`,
        name: where.name,
      })),
    },
    user: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return state.users.find((u) => matchUser(where, u)) ?? null;
      }),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; email?: string } }) => {
        if (where.id) return state.users.find((u) => u.id === where.id) ?? null;
        if (where.email) return state.users.find((u) => u.email.toLowerCase() === where.email!.toLowerCase()) ?? null;
        return null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const user = {
          id: `user_${state.users.length + 1}`,
          email: String(data.email),
          mobile: (data.mobile as string | null) ?? null,
          passwordHash: String(data.passwordHash),
          fullName: String(data.fullName),
          avatarUrl: (data.avatarUrl as string | null) ?? null,
          roleId: String(data.roleId),
          roleType: data.roleType as RoleType,
          branchId: (data.branchId as string | null) ?? null,
          isActive: typeof data.isActive === 'boolean' ? data.isActive : true,
          resetTokenHash: null,
          resetTokenExp: null,
          lastLoginAt: null,
          googleSub: null,
          staffPermissions: null,
          branch: data.branchId ? { id: String(data.branchId), name: 'Unai', code: 'UNAI' } : null,
          studentProfile: null,
          parentProfile: null,
          teacherProfile: null,
        };
        state.users.push(user);
        return user;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const u = state.users.find((x) => x.id === where.id);
        if (!u) throw new Error('User not found');
        Object.assign(u, data);
        return u;
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        let count = 0;
        for (const u of state.users) {
          if (matchUser(where, u)) {
            Object.assign(u, data);
            count += 1;
          }
        }
        return { count };
      }),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        const idx = state.users.findIndex((x) => x.id === where.id);
        if (idx === -1) throw new Error('User not found');
        const [removed] = state.users.splice(idx, 1);
        return removed;
      }),
    },
    student: {
      count: vi.fn(async () => state.students.length),
      findMany: vi.fn(async () =>
        state.students.map((s) => ({
          ...s,
          branch: { id: s.branchId, name: 'Unai', code: 'UNAI' },
          course: { id: s.courseId, name: 'Std 10 Science' },
          academicClass: { id: s.classId, name: '10th' },
          batch: { id: s.batchId, name: 'Morning Batch' },
          feeAssignments: state.feeAssignments.filter((f) => f.studentId === s.id),
        }))
      ),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return (
          state.students.find((s) => {
            if (where.OR && Array.isArray(where.OR)) {
              return where.OR.some((clause: Record<string, unknown>) => {
                if (typeof clause.mobile === 'string') return s.mobile === clause.mobile;
                if (typeof clause.studentCode === 'string') return s.studentCode === clause.studentCode;
                if (clause.email && typeof clause.email === 'object' && s.email) {
                  const eq = (clause.email as { equals?: string }).equals;
                  return eq ? s.email.toLowerCase() === eq.toLowerCase() : false;
                }
                return false;
              });
            }
            if (typeof where.mobile === 'string') return s.mobile === where.mobile;
            return false;
          }) ?? null
        );
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const s = state.students.find((x) => x.id === where.id);
        if (!s) return null;
        const user = s.userId ? state.users.find((u) => u.id === s.userId) ?? null : null;
        return {
          ...s,
          user: user ? { id: user.id, isActive: user.isActive } : null,
          branch: { id: s.branchId, name: 'Unai', code: 'UNAI' },
          course: { id: s.courseId, name: 'Std 10 Science' },
          academicClass: { id: s.classId, name: '10th' },
          batch: { id: s.batchId, name: 'Morning Batch' },
          academicYear: { id: s.academicYearId, name: '2026-27' },
          parents: [],
          feeAssignments: state.feeAssignments.filter((f) => f.studentId === s.id),
          payments: state.payments.filter((p) => p.studentId === s.id),
          receipts: state.receipts.filter((r) => r.studentId === s.id),
        };
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const student = {
          id: `student_${state.students.length + 1}`,
          studentCode: String(data.studentCode),
          userId: (data.userId as string | null) ?? null,
          fullName: String(data.fullName),
          fatherName: (data.fatherName as string | null) ?? null,
          motherName: (data.motherName as string | null) ?? null,
          mobile: String(data.mobile),
          alternateMobile: (data.alternateMobile as string | null) ?? null,
          email: (data.email as string | null) ?? null,
          avatarUrl: null,
          address: (data.address as string | null) ?? null,
          branchId: String(data.branchId),
          courseId: String(data.courseId),
          classId: String(data.classId),
          batchId: String(data.batchId),
          academicYearId: String(data.academicYearId),
          totalCourseFees: Number(data.totalCourseFees),
          discount: Number(data.discount ?? 0),
          feeFrequency: data.feeFrequency as FeeFrequency,
          status: (data.status as StudentStatus) ?? StudentStatus.ACTIVE,
          isActive: typeof data.isActive === 'boolean' ? data.isActive : true,
        };
        state.students.push(student);
        if (student.userId) {
          const linked = state.users.find((u) => u.id === student.userId);
          if (linked) linked.studentProfile = { id: student.id, studentCode: student.studentCode };
        }
        return student;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const s = state.students.find((x) => x.id === where.id);
        if (!s) throw new Error('Student not found');
        Object.assign(s, data);
        return s;
      }),
    },
    parent: {
      findUnique: vi.fn(async ({ where }: { where: { mobile: string } }) => {
        return state.parents.find((p) => p.mobile === where.mobile) ?? null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `parent_${state.parents.length + 1}`,
          userId: (data.userId as string | null) ?? null,
          fullName: String(data.fullName),
          mobile: String(data.mobile),
          email: (data.email as string | null) ?? null,
        };
        state.parents.push(row);
        return row;
      }),
    },
    studentParent: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `sp_${state.studentParents.length + 1}`,
          studentId: String(data.studentId),
          parentId: String(data.parentId),
          relation: String(data.relation ?? 'Father'),
          isPrimary: Boolean(data.isPrimary ?? true),
        };
        state.studentParents.push(row);
        return row;
      }),
    },
    studentFeeAssignment: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `fee_${state.feeAssignments.length + 1}`,
          studentId: String(data.studentId),
          totalPayable: Number(data.totalPayable),
          remainingAmount: Number(data.remainingAmount),
        };
        state.feeAssignments.push(row);
        return row;
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const f = state.feeAssignments.find((x) => x.id === where.id);
        if (!f) throw new Error('Fee assignment not found');
        return f;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const f = state.feeAssignments.find((x) => x.id === where.id);
        if (!f) throw new Error('Fee assignment not found');
        Object.assign(f, data);
        return f;
      }),
    },
    feePayment: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `pay_${state.payments.length + 1}`,
          studentId: String(data.studentId),
          amount: Number(data.amount),
        };
        state.payments.push(row);
        return row;
      }),
    },
    receipt: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `rcp_${state.receipts.length + 1}`,
          receiptNumber: String(data.receiptNumber),
          studentId: String(data.studentId),
        };
        state.receipts.push(row);
        return row;
      }),
    },
    notification: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `notif_${state.notifications.length + 1}`, title: String(data.title) };
        state.notifications.push(row);
        return row;
      }),
    },
    userSession: {
      create: vi.fn(async ({ data }: { data: { userId: string; tokenId: string; expiresAt: Date } }) => {
        const row = {
          id: `sess_${state.sessions.length + 1}`,
          userId: data.userId,
          tokenId: data.tokenId,
          revokedAt: null,
          expiresAt: data.expiresAt,
        };
        state.sessions.push(row);
        return row;
      }),
      findUnique: vi.fn(async ({ where }: { where: { tokenId: string } }) => {
        return state.sessions.find((s) => s.tokenId === where.tokenId) ?? null;
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { userId?: string; revokedAt?: Date | null; tokenId?: { not?: string } };
          data: { revokedAt: Date };
        }) => {
          let count = 0;
          for (const s of state.sessions) {
            const matchUserId = !where.userId || s.userId === where.userId;
            const matchRevoked = where.revokedAt === undefined || s.revokedAt === where.revokedAt;
            const matchNotToken = !where.tokenId?.not || s.tokenId !== where.tokenId.not;
            if (matchUserId && matchRevoked && matchNotToken) {
              s.revokedAt = data.revokedAt;
              count += 1;
            }
          }
          return { count };
        }
      ),
    },
    activityLog: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return state.activityLogs.find((l) => l.id === where.id) ?? null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: String(data.id ?? `log_${state.activityLogs.length + 1}`),
          userId: (data.userId as string | null) ?? null,
          action: String(data.action),
          entityType: String(data.entityType),
          entityId: (data.entityId as string | null) ?? null,
          description: String(data.description),
          metadata: data.metadata ?? null,
        };
        state.activityLogs.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = state.activityLogs.find((l) => l.id === where.id);
        if (!row) throw new Error('ActivityLog not found');
        Object.assign(row, data);
        return row;
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id?: string; action?: string | { in?: string[] } };
          data: Record<string, unknown>;
        }) => {
          let count = 0;
          for (const l of state.activityLogs) {
            const matchId = !where.id || l.id === where.id;
            let matchAction = true;
            if (typeof where.action === 'string') {
              matchAction = l.action === where.action;
            } else if (where.action && typeof where.action === 'object' && Array.isArray(where.action.in)) {
              matchAction = where.action.in.includes(l.action);
            }
            if (matchId && matchAction) {
              Object.assign(l, data);
              count += 1;
            }
          }
          return { count };
        }
      ),
      deleteMany: vi.fn(async ({ where }: { where: { id?: string } }) => {
        const before = state.activityLogs.length;
        state.activityLogs = state.activityLogs.filter((l) => (where.id ? l.id !== where.id : true));
        return { count: before - state.activityLogs.length };
      }),
    },
    $transaction: vi.fn(async (arg: unknown) => {
      if (typeof arg === 'function') {
        return (arg as (tx: typeof prismaMock) => Promise<unknown>)(prismaMock);
      }
      if (Array.isArray(arg)) {
        const results = [];
        for (const op of arg) results.push(await op);
        return results;
      }
      return [];
    }),
  };

  return { prisma: prismaMock };
});

vi.mock('../services/sequenceService.js', () => ({
  nextStudentCode: vi.fn(async () => {
    state.seqCounter += 1;
    return `LA-2026-0${state.seqCounter}`;
  }),
  nextReceiptNumber: vi.fn(async () => `LA/2026-27/000${state.receipts.length + 1}`),
}));

vi.mock('../services/feeCalculator.js', () => ({
  computeFeeLedger: vi.fn(({ baseAmount, discountAmount }: { baseAmount: number; discountAmount: number }) => ({
    totalPayable: Math.max(0, baseAmount - discountAmount),
    remainingAmount: Math.max(0, baseAmount - discountAmount),
    status: 'PENDING',
  })),
  recalculateAssignmentTx: vi.fn(async (_tx: unknown, id: string) => ({
    id,
    remainingAmount: 10000,
  })),
  roundMoney: (n: number) => Math.round(n * 100) / 100,
}));

vi.mock('../services/notificationService.js', () => ({
  notifyStudentAndParents: vi.fn(async () => undefined),
}));

import { env } from '../config/env.js';
import { createApp } from '../app.js';
import { generateTemporaryPassword } from '../utils/password.js';

const app = createApp();

function extractTempPasswordFromWelcomeEmail(): string {
  const latest = state.brevoRequests[state.brevoRequests.length - 1];
  const match = latest?.body.textContent.match(/Temporary Password:\s*([^\s\r\n]+)/);
  if (!match) throw new Error('Temporary password missing in welcome email textContent');
  return match[1];
}

function extractOtpFromResetEmail(): string {
  const latest = state.brevoRequests[state.brevoRequests.length - 1];
  const match = latest?.body.textContent.match(/\b(\d{6})\b/);
  if (!match) throw new Error('6-digit OTP missing in password reset email');
  return match[1];
}

describe('Student Onboarding Temporary Password & Forced Change Workflow', () => {
  let adminToken = '';

  beforeEach(async () => {
    env.emailProvider = 'brevo';
    env.brevoApiKey = 'xkeysib_mock_onboarding_test_only';
    env.brevoApiUrl = 'https://api.brevo.com/v3/smtp/email';
    env.brevoFromEmail = 'patelnaitik7838@gmail.com';
    env.brevoFromName = 'Lakshya Academy';
    env.brevoTimeoutMs = 10000;
    env.emailLogoUrl = 'https://lakshya-academy-app.onrender.com/branding/lakshya-logo.jpg';
    env.isRenderRuntime = false;

    state.students = [];
    state.parents = [];
    state.studentParents = [];
    state.feeAssignments = [];
    state.payments = [];
    state.receipts = [];
    state.notifications = [];
    state.activityLogs = [];
    state.brevoRequests = [];
    state.seqCounter = 0;

    const adminHash = await bcrypt.hash('AdminPass@2026', 10);
    state.users = [
      {
        id: 'user_admin_super',
        email: 'admin@lakshyaacademy.edu.in',
        mobile: '9822000001',
        passwordHash: adminHash,
        fullName: 'Arjun Mehta',
        avatarUrl: null,
        roleId: 'role_super_admin',
        roleType: RoleType.SUPER_ADMIN,
        branchId: null,
        isActive: true,
        resetTokenHash: null,
        resetTokenExp: null,
        lastLoginAt: null,
        googleSub: null,
        staffPermissions: null,
        branch: null,
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
    ];

    state.sessions = [
      {
        id: 'sess_admin',
        userId: 'user_admin_super',
        tokenId: 'jti_admin_1',
        revokedAt: null,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    ];

    adminToken = jwt.sign(
      { userId: 'user_admin_super', roleType: RoleType.SUPER_ADMIN, jti: 'jti_admin_1' },
      env.jwtSecret
    );

    state.mockFetch.mockReset();
    state.mockFetch.mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      state.brevoRequests.push({ url, body });
      return new Response(JSON.stringify({ messageId: '<mock-brevo-welcome-1>' }), { status: 201 });
    });
    vi.stubGlobal('fetch', state.mockFetch);
  });

  it('generates strong unambiguous temporary passwords', () => {
    const p1 = generateTemporaryPassword();
    const p2 = generateTemporaryPassword();
    expect(p1).not.toBe(p2);
    expect(p1.length).toBeGreaterThanOrEqual(12);
    expect(p1).toMatch(/[A-Z]/);
    expect(p1).toMatch(/[a-z]/);
    expect(p1).toMatch(/[2-9]/);
  });

  it('supports Change Password on first login, revokes other sessions, and invalidates temp password afterward', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    const createRes = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Aarav',
        fatherName: 'Ramesh Patel',
        surname: 'Patel',
        rollNumber: '01',
        dob: '2009-05-14',
        mobile: '9876501111',
        email: 'Aarav.Patel@Example.COM',
        gender: Gender.MALE,
        address: 'Unai Road, Gujarat',
        branchId: 'branch_1',
        courseId: 'course_1',
        classId: 'class_1',
        batchId: 'batch_1',
        studentType: 'HOSTELLER',
        totalCourseFees: 20000,
        discount: 2000,
        initialPayment: { amount: 5000, paymentMethod: PaymentMethod.CASH },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.temporaryPassword).toBeUndefined();
    expect(createRes.body.onboarding).toMatchObject({
      status: 'EMAIL_SENT',
      emailSent: true,
      loginEnabled: true,
      showOnboardingWelcome: true,
    });
    expect(state.brevoRequests).toHaveLength(1);
    const emailReq = state.brevoRequests[0].body;
    expect(emailReq.to[0].email).toBe('aarav.patel@example.com');
    expect(emailReq.subject).toContain('Welcome to Lakshya Academy');
    expect(emailReq.htmlContent).toContain('aarav.patel@example.com');
    expect(emailReq.htmlContent).toContain('LA-2026-01');
    expect(emailReq.textContent).toContain('continue directly to your dashboard');

    const tempPass = extractTempPasswordFromWelcomeEmail();
    const studentUser = state.users.find((u) => u.email === 'aarav.patel@example.com')!;
    expect(studentUser.isActive).toBe(true);
    expect(studentUser.passwordHash).not.toBe(tempPass);
    expect(await bcrypt.compare(tempPass, studentUser.passwordHash)).toBe(true);
    expect(logSpy.mock.calls.flat().join(' ')).not.toContain(tempPass);
    logSpy.mockRestore();

    // Existing admin account remains unaffected (showOnboardingWelcome: false)
    const adminMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminMe.status).toBe(200);
    expect(adminMe.body.showOnboardingWelcome).toBe(false);

    // First login shows optional welcome screen (showOnboardingWelcome: true)
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'aarav.patel@example.com', password: tempPass });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.showOnboardingWelcome).toBe(true);
    const studentJwt = loginRes.body.token as string;

    // A second earlier device session to confirm session revocation after password change
    const secondLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'aarav.patel@example.com', password: tempPass });
    expect(secondLogin.status).toBe(200);
    const secondJwt = secondLogin.body.token as string;

    // Reusing temporary password as new password is rejected
    const samePassRes = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${studentJwt}`)
      .send({ currentPassword: tempPass, newPassword: tempPass });
    expect(samePassRes.status).toBe(400);

    // Student selects Change Password on welcome screen
    const changeRes = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${studentJwt}`)
      .send({ currentPassword: tempPass, newPassword: 'PersonalPass@2026' });
    expect(changeRes.status).toBe(200);
    expect(changeRes.body.showOnboardingWelcome).toBe(false);

    // Other existing session is revoked
    const revokedSessionCheck = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${secondJwt}`);
    expect(revokedSessionCheck.status).toBe(401);

    // Old temporary password must no longer work
    const oldTempLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'aarav.patel@example.com', password: tempPass });
    expect(oldTempLogin.status).toBe(401);

    // New personal password logs in with showOnboardingWelcome: false
    const newLoginRes = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'aarav.patel@example.com', password: 'PersonalPass@2026' });
    expect(newLoginRes.status).toBe(200);
    expect(newLoginRes.body.user.showOnboardingWelcome).toBe(false);

    const profileRes = await request(app)
      .get(`/api/students/${createRes.body.id}`)
      .set('Authorization', `Bearer ${newLoginRes.body.token}`);
    expect(profileRes.status).toBe(200);
  });

  it('allows Continue to Dashboard once, persists choice across logout/re-login, keeps temp password valid, and allows changing later via Settings', async () => {
    const createRes = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Meera',
        fatherName: 'Harish Patel',
        surname: 'Patel',
        rollNumber: '02',
        dob: '2009-06-14',
        mobile: '9876501122',
        email: 'meera.patel@example.com',
        gender: Gender.FEMALE,
        address: 'Unai, Gujarat',
        branchId: 'branch_1',
        courseId: 'course_1',
        classId: 'class_1',
        batchId: 'batch_1',
        studentType: 'HOSTELLER',
        totalCourseFees: 19000,
        discount: 0,
      });

    expect(createRes.status).toBe(201);
    const tempPass = extractTempPasswordFromWelcomeEmail();

    // First login -> welcome screen shown once
    const firstLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'meera.patel@example.com', password: tempPass });
    expect(firstLogin.status).toBe(200);
    expect(firstLogin.body.user.showOnboardingWelcome).toBe(true);

    // Student chooses "Continue to Dashboard"
    const continueRes = await request(app)
      .post('/api/auth/onboarding/continue')
      .set('Authorization', `Bearer ${firstLogin.body.token}`);
    expect(continueRes.status).toBe(200);
    expect(continueRes.body.showOnboardingWelcome).toBe(false);

    // Normal app endpoints work immediately with generated password
    const profileWhileContinuing = await request(app)
      .get(`/api/students/${createRes.body.id}`)
      .set('Authorization', `Bearer ${firstLogin.body.token}`);
    expect(profileWhileContinuing.status).toBe(200);

    // Student logs out and logs back in using the same generated password -> prompt does NOT appear again
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${firstLogin.body.token}`);
    expect(logoutRes.status).toBe(200);

    const secondLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'meera.patel@example.com', password: tempPass });
    expect(secondLogin.status).toBe(200);
    expect(secondLogin.body.user.showOnboardingWelcome).toBe(false);

    // Later, student opens More -> Change Password and updates to a personal password
    const laterChangeRes = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${secondLogin.body.token}`)
      .send({ currentPassword: tempPass, newPassword: 'MeeraPersonal@2026' });
    expect(laterChangeRes.status).toBe(200);
    expect(laterChangeRes.body.showOnboardingWelcome).toBe(false);

    // Temporary password is now invalidated
    const oldPassCheck = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'meera.patel@example.com', password: tempPass });
    expect(oldPassCheck.status).toBe(401);

    const newPassCheck = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'meera.patel@example.com', password: 'MeeraPersonal@2026' });
    expect(newPassCheck.status).toBe(200);
    expect(newPassCheck.body.user.showOnboardingWelcome).toBe(false);
  });

  it('preserves student, fees, and receipt on welcome email failure while removing portal login and supporting retry', async () => {
    state.mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Brevo outage' }), { status: 500 })
    );

    const createRes = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Diya',
        fatherName: 'Manoj Shah',
        surname: 'Shah',
        rollNumber: '03',
        dob: '2009-07-14',
        mobile: '9876502222',
        email: 'diya.shah@example.com',
        gender: Gender.FEMALE,
        address: 'Vansda, Gujarat',
        branchId: 'branch_1',
        courseId: 'course_1',
        classId: 'class_1',
        batchId: 'batch_1',
        studentType: 'HOSTELLER',
        totalCourseFees: 18000,
        discount: 0,
        initialPayment: { amount: 4000, paymentMethod: PaymentMethod.CASH },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.temporaryPassword).toBeUndefined();
    expect(createRes.body.userId).toBeNull();
    expect(createRes.body.onboarding).toMatchObject({
      status: 'EMAIL_FAILED',
      emailSent: false,
      loginEnabled: false,
    });

    // Admission, fees, and payment receipt are preserved
    expect(state.students).toHaveLength(1);
    expect(state.feeAssignments).toHaveLength(1);
    expect(state.receipts).toHaveLength(1);
    // Portal User account does NOT exist / cannot log in
    expect(state.users.find((u) => u.email === 'diya.shah@example.com')).toBeUndefined();

    // Admin retries welcome email after Brevo recovers
    const retryRes = await request(app)
      .post(`/api/students/${createRes.body.id}/retry-onboarding`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.onboarding.status).toBe('EMAIL_SENT');
    expect(retryRes.body.onboarding.loginEnabled).toBe(true);

    const tempPass = extractTempPasswordFromWelcomeEmail();
    const loginAfterRetry = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'diya.shah@example.com', password: tempPass });
    expect(loginAfterRetry.status).toBe(200);
    expect(loginAfterRetry.body.user.showOnboardingWelcome).toBe(true);
  });

  it('does not generate email password or fake account when student has no email address', async () => {
    const createRes = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Karan',
        fatherName: 'Suresh Desai',
        surname: 'Desai',
        rollNumber: '04',
        dob: '2009-08-14',
        mobile: '9876503333',
        email: '',
        gender: Gender.MALE,
        address: 'Vyara, Gujarat',
        branchId: 'branch_1',
        courseId: 'course_1',
        classId: 'class_1',
        batchId: 'batch_1',
        studentType: 'HOSTELLER',
        totalCourseFees: 15000,
        discount: 0,
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.email).toBeNull();
    expect(createRes.body.userId).toBeNull();
    expect(createRes.body.temporaryPassword).toBeUndefined();
    expect(createRes.body.onboarding).toMatchObject({
      status: 'ALTERNATIVE_ONBOARDING_REQUIRED',
      emailSent: false,
      loginEnabled: false,
      showOnboardingWelcome: false,
    });
    expect(state.brevoRequests).toHaveLength(0);
    expect(state.users).toHaveLength(1);
  });

  it('clears temporary password obligation and invalidates temporary password after Forgot Password OTP reset', async () => {
    const createRes = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Riya',
        fatherName: 'Kishore Joshi',
        surname: 'Joshi',
        rollNumber: '05',
        dob: '2009-09-14',
        mobile: '9876504444',
        email: 'riya.joshi@example.com',
        gender: Gender.FEMALE,
        address: 'Unai, Gujarat',
        branchId: 'branch_1',
        courseId: 'course_1',
        classId: 'class_1',
        batchId: 'batch_1',
        studentType: 'HOSTELLER',
        totalCourseFees: 16000,
        discount: 0,
      });

    expect(createRes.status).toBe(201);
    const tempPass = extractTempPasswordFromWelcomeEmail();

    // Student uses Forgot Password OTP instead of logging in with temp password
    const forgotRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'riya.joshi@example.com' });
    expect(forgotRes.status).toBe(200);

    const otp = extractOtpFromResetEmail();
    const verifyRes = await request(app)
      .post('/api/auth/forgot-password/verify-otp')
      .send({ email: 'riya.joshi@example.com', otp });
    expect(verifyRes.status).toBe(200);

    const resetRes = await request(app)
      .post('/api/auth/reset-password')
      .send({
        email: 'riya.joshi@example.com',
        resetToken: verifyRes.body.resetToken,
        newPassword: 'OtpResetPass@2026',
      });
    expect(resetRes.status).toBe(200);

    // Old temporary password must fail
    const tempLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'riya.joshi@example.com', password: tempPass });
    expect(tempLogin.status).toBe(401);

    // New password logs straight into dashboard without forced temp-password change
    const newLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'riya.joshi@example.com', password: 'OtpResetPass@2026' });
    expect(newLogin.status).toBe(200);
    expect(newLogin.body.user.showOnboardingWelcome).toBe(false);
  });

  it('does not create synthetic fake emails or un-emailed login accounts during bulk import', async () => {
    const commitRes = await request(app)
      .post('/api/students/import/commit')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        overwriteExisting: false,
        rows: [
          {
            rowNumber: 2,
            fullName: 'Bulk Student One',
            mobile: '9876505555',
            email: '',
          },
        ],
      });

    expect(commitRes.status).toBe(200);
    expect(commitRes.body.importedCount).toBe(1);
    expect(state.students[0].email).toBeNull();
    expect(state.students[0].userId).toBeNull();
    expect(state.users).toHaveLength(1);
    expect(state.brevoRequests).toHaveLength(0);
  });

  it('preserves existing Super Admin and Staff/Teacher role logins with showOnboardingWelcome false', async () => {
    const teacherHash = await bcrypt.hash('TeacherPass@2026', 10);
    state.users.push({
      id: 'user_teacher_1',
      email: 'teacher1@lakshyaacademy.edu.in',
      mobile: '9822000099',
      passwordHash: teacherHash,
      fullName: 'Kiran Trivedi',
      avatarUrl: null,
      roleId: 'role_teacher',
      roleType: RoleType.TEACHER,
      branchId: 'branch_1',
      isActive: true,
      resetTokenHash: null,
      resetTokenExp: null,
      lastLoginAt: null,
      googleSub: null,
      staffPermissions: null,
      branch: { id: 'branch_1', name: 'Unai', code: 'UNAI' },
      studentProfile: null,
      parentProfile: null,
      teacherProfile: null,
    });

    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'admin@lakshyaacademy.edu.in', password: 'AdminPass@2026' });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.showOnboardingWelcome).toBe(false);

    const teacherLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'teacher1@lakshyaacademy.edu.in', password: 'TeacherPass@2026' });
    expect(teacherLogin.status).toBe(200);
    expect(teacherLogin.body.user.showOnboardingWelcome).toBe(false);
  });
});
