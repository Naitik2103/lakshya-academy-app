import jwt from 'jsonwebtoken';
import request from 'supertest';
import {
  ArchiveSource,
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
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';

const state = vi.hoisted(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'lakshya-test-jwt-secret-key-2026-secure';
  return {
    users: [] as Array<{
      id: string;
      email: string;
      mobile: string | null;
      passwordHash: string;
      fullName: string;
      roleId: string;
      roleType: RoleType;
      branchId: string | null;
      isActive: boolean;
      mustChangePassword?: boolean;
      temporaryPasswordIssuedAt?: Date | null;
      staffPermissions: Record<string, boolean> | null;
      branch: { id: string; name: string; code: string } | null;
      studentProfile: { id: string; studentCode: string } | null;
      parentProfile: { id: string } | null;
      teacherProfile: {
        id: string;
        canViewFees: boolean;
        canExportData: boolean;
        batches: { batchId: string }[];
      } | null;
    }>,
    roles: [
      { id: 'r_student', name: 'STUDENT', roleType: 'STUDENT' as RoleType },
      { id: 'r_parent', name: 'PARENT', roleType: 'PARENT' as RoleType },
      { id: 'r_super', name: 'SUPER_ADMIN', roleType: 'SUPER_ADMIN' as RoleType },
      { id: 'r_branch', name: 'BRANCH_ADMIN', roleType: 'BRANCH_ADMIN' as RoleType },
    ] as Array<{ id: string; name: string; roleType: RoleType }>,
    branches: [] as Array<{
      id: string;
      code: string;
      name: string;
      address: string;
      city: string;
      state: string;
      pincode: string;
      phone: string;
      email: string;
      isActive: boolean;
      isArchived: boolean;
      archivedAt: Date | null;
      archiveReason: string | null;
      archivedByUserId: string | null;
      createdAt: Date;
    }>,
    batches: [] as Array<{
      id: string;
      code: string;
      name: string;
      timing: string;
      capacity: number;
      courseId: string | null;
      classId: string | null;
      branchId: string;
      academicYearId: string | null;
      defaultFee: number | null;
      isActive: boolean;
      isArchived: boolean;
      archivedAt: Date | null;
      deletedAt: Date | null;
      archiveSource: ArchiveSource | null;
      archiveReason: string | null;
      archivedByUserId: string | null;
      archivedByBranchId: string | null;
      startDate: Date | null;
      endDate: Date | null;
      createdAt: Date;
    }>,
    students: [] as Array<{
      id: string;
      studentCode: string;
      rollNumber: string | null;
      userId: string | null;
      firstName: string | null;
      fatherName: string | null;
      surname: string | null;
      fullName: string;
      motherName: string | null;
      dob: Date | null;
      gender: Gender;
      mobile: string;
      alternateMobile: string | null;
      email: string | null;
      address: string | null;
      branchId: string;
      courseId: string | null;
      classId: string | null;
      batchId: string;
      academicYearId: string | null;
      admissionDate: Date;
      totalCourseFees: number;
      discount: number;
      feeFrequency: FeeFrequency;
      studentType: StudentType | null;
      status: StudentStatus;
      isActive: boolean;
      isArchived: boolean;
      archivedAt: Date | null;
      archiveSource: ArchiveSource | null;
      archiveReason: string | null;
      archivedByUserId: string | null;
      archivedByBranchId: string | null;
      archivedByBatchId: string | null;
      preArchiveStatus: StudentStatus | null;
      preArchivePortalActive: boolean | null;
      withdrawnAt: Date | null;
      withdrawnReason: string | null;
      withdrawnByUserId: string | null;
      updatedAt: Date;
    }>,
    enrollments: [] as Array<{
      id: string;
      studentId: string;
      branchId: string;
      batchId: string;
      academicYearId: string | null;
      courseId: string | null;
      classId: string | null;
      rollNumber: string | null;
      studentReferenceSnapshot: string | null;
      admissionDate: Date;
      totalCourseFees: number;
      discount: number;
      feeFrequency: FeeFrequency;
      status: StudentStatus;
      isActive: boolean;
      isPrimary: boolean;
      promotedFromEnrollmentId: string | null;
      withdrawnAt: Date | null;
      withdrawnReason: string | null;
      completedAt: Date | null;
      isArchived: boolean;
      archivedAt: Date | null;
      archiveSource: ArchiveSource | null;
      archiveReason: string | null;
      archivedByUserId: string | null;
      archivedByBranchId: string | null;
      archivedByBatchId: string | null;
      preArchiveStatus: StudentStatus | null;
      createdAt: Date;
      updatedAt: Date;
    }>,
    parents: [] as Array<{
      id: string;
      userId: string | null;
      fullName: string;
      mobile: string;
      email: string | null;
      address: string | null;
    }>,
    studentParents: [] as Array<{
      id: string;
      studentId: string;
      parentId: string;
      relation: string;
      isPrimary: boolean;
    }>,
    feeAssignments: [] as Array<{
      id: string;
      studentId: string;
      enrollmentId: string | null;
      academicYearId: string | null;
      feeStructureId: string | null;
      title: string;
      feeType: FeeType;
      frequency: FeeFrequency;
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
      notes: string | null;
    }>,
    payments: [] as Array<{
      id: string;
      studentId: string;
      enrollmentId: string | null;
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
      correctedPaymentId: string | null;
      correctionReason: string | null;
      createdAt: Date;
    }>,
    receipts: [] as Array<{
      id: string;
      receiptNumber: string;
      feePaymentId: string;
      studentId: string;
      enrollmentId: string | null;
      branchId: string;
      studentName: string;
      studentCode: string;
      className: string;
      courseName: string;
      batchName: string | null;
      rollNumberSnapshot: string | null;
      studentReferenceSnapshot: string | null;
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
    academicYears: [
      {
        id: 'ay_2026',
        name: '2026-27',
        startDate: new Date('2026-04-01'),
        endDate: new Date('2027-03-31'),
        isCurrent: true,
        isActive: true,
      },
    ],
    sessions: [] as Array<{ tokenId: string; userId: string; revokedAt: Date | null; expiresAt: Date }>,
    paymentLinks: [] as Array<{ id: string; studentId: string; enrollmentId?: string | null; status: string }>,
    activityLogs: [] as Array<Record<string, unknown>>,
    seqCounter: 0,
  };
});

vi.mock('../services/sequenceService.js', async () => {
  const actual = await vi.importActual<typeof import('../services/sequenceService.js')>(
    '../services/sequenceService.js'
  );
  return {
    ...actual,
    nextReceiptNumber: vi.fn(async () => {
      state.seqCounter += 1;
      return `LA-RCP-${String(state.seqCounter).padStart(4, '0')}`;
    }),
    nextStudentCode: vi.fn(async (_tx, opts: { branchId: string }) => {
      state.seqCounter += 1;
      const br = state.branches.find((b) => b.id === opts.branchId);
      const code = br?.code ?? 'UNAI';
      return `LA-${code}-2026-${String(state.seqCounter).padStart(4, '0')}`;
    }),
  };
});

vi.mock('../services/notificationService.js', () => ({
  notifyStudentAndParents: vi.fn().mockResolvedValue(0),
}));

vi.mock('../services/onboardingService.js', async () => {
  const actual = await vi.importActual<typeof import('../services/onboardingService.js')>(
    '../services/onboardingService.js'
  );
  return {
    ...actual,
    deliverStudentWelcomeEmail: vi.fn().mockResolvedValue({ sent: true }),
    hasPendingOnboardingWelcome: vi.fn().mockResolvedValue(false),
    markTemporaryPasswordRequiredTx: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock('../services/emailOtpService.js', async () => {
  const actual = await vi.importActual<typeof import('../services/emailOtpService.js')>(
    '../services/emailOtpService.js'
  );
  return {
    ...actual,
    isEmailDeliveryConfigured: vi.fn(() => true),
    sendStudentWelcomeEmail: vi.fn().mockResolvedValue({ sent: true }),
  };
});

vi.mock('../config/prisma.js', () => {
  const getBranch = (id: string) => state.branches.find((b) => b.id === id) ?? null;
  const getBatch = (id: string) => state.batches.find((b) => b.id === id) ?? null;
  const getYear = (id: string | null) =>
    id ? state.academicYears.find((y) => y.id === id) ?? null : null;

  const enrichEnrollment = (e: (typeof state.enrollments)[number]) => {
    const br = getBranch(e.branchId);
    const bt = getBatch(e.batchId);
    const st = state.students.find((s) => s.id === e.studentId)!;
    return {
      ...e,
      branch: br!,
      batch: bt!,
      course: null,
      academicClass: null,
      academicYear: getYear(e.academicYearId),
      student: st
        ? {
            ...st,
            branch: getBranch(st.branchId)!,
            batch: getBatch(st.batchId)!,
            course: null,
            academicClass: null,
          }
        : undefined,
      feeAssignments: state.feeAssignments
        .filter((a) => a.enrollmentId === e.id)
        .map((a) => ({ ...a })),
    };
  };

  const enrichStudent = (s: (typeof state.students)[number]) => {
    const branch = getBranch(s.branchId)!;
    const batch = getBatch(s.batchId)!;
    const enrollments = state.enrollments
      .filter((e) => e.studentId === s.id)
      .sort((a, b) => b.admissionDate.getTime() - a.admissionDate.getTime())
      .map(enrichEnrollment);
    const parents = state.studentParents
      .filter((sp) => sp.studentId === s.id)
      .map((sp) => ({
        ...sp,
        parent: state.parents.find((p) => p.id === sp.parentId)!,
      }));
    const feeAssignments = state.feeAssignments
      .filter((fa) => fa.studentId === s.id)
      .map((fa) => ({
        ...fa,
        enrollment: fa.enrollmentId
          ? (() => {
              const enr = state.enrollments.find((e) => e.id === fa.enrollmentId);
              return enr ? enrichEnrollment(enr) : null;
            })()
          : null,
        academicYear: getYear(fa.academicYearId),
      }));
    const payments = state.payments
      .filter((p) => p.studentId === s.id)
      .map((p) => ({
        ...p,
        recordedBy: { fullName: 'Admin' },
        receipt: state.receipts.find((r) => r.feePaymentId === p.id) ?? null,
        transaction: null,
        enrollment: p.enrollmentId
          ? (() => {
              const enr = state.enrollments.find((e) => e.id === p.enrollmentId);
              return enr ? enrichEnrollment(enr) : null;
            })()
          : null,
      }));
    const receipts = state.receipts
      .filter((r) => r.studentId === s.id)
      .map((r) => ({
        ...r,
        branch: getBranch(r.branchId),
        enrollment: r.enrollmentId
          ? (() => {
              const enr = state.enrollments.find((e) => e.id === r.enrollmentId);
              return enr ? enrichEnrollment(enr) : null;
            })()
          : null,
      }));

    return {
      ...s,
      branch,
      batch,
      course: null,
      academicClass: null,
      academicYear: getYear(s.academicYearId),
      user: s.userId ? state.users.find((u) => u.id === s.userId) ?? null : null,
      enrollments,
      parents,
      feeAssignments,
      payments,
      receipts,
    };
  };

  const matchScalarString = (val: string | null | undefined, cond: unknown): boolean => {
    if (cond === undefined) return true;
    if (typeof cond === 'string') return val === cond;
    if (cond === null) return val === null;
    if (typeof cond === 'object' && cond !== null) {
      const c = cond as Record<string, unknown>;
      if (Array.isArray(c.in)) return val != null && c.in.includes(val);
      if (typeof c.equals === 'string') {
        return c.mode === 'insensitive'
          ? (val || '').toLowerCase() === c.equals.toLowerCase()
          : val === c.equals;
      }
      if (typeof c.contains === 'string') {
        const hay = val || '';
        return c.mode === 'insensitive'
          ? hay.toLowerCase().includes(c.contains.toLowerCase())
          : hay.includes(c.contains);
      }
      if (c.not !== undefined) return val !== c.not;
    }
    return true;
  };

  const matchEnrollmentWhere = (
    e: (typeof state.enrollments)[number],
    where?: Record<string, unknown>
  ): boolean => {
    if (!where) return true;
    if (Array.isArray(where.AND) && !where.AND.every((sub) => matchEnrollmentWhere(e, sub))) return false;
    if (Array.isArray(where.OR) && !where.OR.some((sub) => matchEnrollmentWhere(e, sub))) return false;
    if (where.id && !matchScalarString(e.id, where.id)) return false;
    if (where.studentId && !matchScalarString(e.studentId, where.studentId)) return false;
    if (where.branchId && !matchScalarString(e.branchId, where.branchId)) return false;
    if (where.batchId && !matchScalarString(e.batchId, where.batchId)) return false;
    if (where.rollNumber !== undefined && !matchScalarString(e.rollNumber, where.rollNumber)) return false;
    if (typeof where.isActive === 'boolean' && e.isActive !== where.isActive) return false;
    if (typeof where.isArchived === 'boolean' && e.isArchived !== where.isArchived) return false;
    if (where.status && !matchScalarString(e.status, where.status)) return false;
    if (where.archiveSource && e.archiveSource !== where.archiveSource) return false;
    if (where.branch) {
      const br = getBranch(e.branchId);
      const bw = where.branch as Record<string, unknown>;
      if (!br) return false;
      if (typeof bw.isActive === 'boolean' && br.isActive !== bw.isActive) return false;
      if (typeof bw.isArchived === 'boolean' && br.isArchived !== bw.isArchived) return false;
    }
    if (where.batch) {
      const bt = getBatch(e.batchId);
      const btw = where.batch as Record<string, unknown>;
      if (!bt) return false;
      if (typeof btw.isArchived === 'boolean' && bt.isArchived !== btw.isArchived) return false;
      if (btw.deletedAt === null && bt.deletedAt !== null) return false;
      if (btw.name && !matchScalarString(bt.name, btw.name)) return false;
    }
    if (where.student) {
      const st = state.students.find((s) => s.id === e.studentId);
      if (!st || !matchStudentWhere(st, where.student as Record<string, unknown>)) return false;
    }
    return true;
  };

  const matchStudentWhere = (
    s: (typeof state.students)[number],
    where?: Record<string, unknown>
  ): boolean => {
    if (!where) return true;
    if (Array.isArray(where.AND) && !where.AND.every((sub) => matchStudentWhere(s, sub))) return false;
    if (Array.isArray(where.OR) && !where.OR.some((sub) => matchStudentWhere(s, sub))) return false;
    if (where.id && !matchScalarString(s.id, where.id)) return false;
    if (where.studentCode && !matchScalarString(s.studentCode, where.studentCode)) return false;
    if (where.branchId && !matchScalarString(s.branchId, where.branchId)) return false;
    if (where.batchId && !matchScalarString(s.batchId, where.batchId)) return false;
    if (where.rollNumber !== undefined && !matchScalarString(s.rollNumber, where.rollNumber)) return false;
    if (where.mobile && !matchScalarString(s.mobile, where.mobile)) return false;
    if (where.alternateMobile && !matchScalarString(s.alternateMobile, where.alternateMobile)) return false;
    if (where.email && !matchScalarString(s.email, where.email)) return false;
    if (where.fullName && !matchScalarString(s.fullName, where.fullName)) return false;
    if (where.firstName && !matchScalarString(s.firstName, where.firstName)) return false;
    if (where.surname && !matchScalarString(s.surname, where.surname)) return false;
    if (typeof where.isArchived === 'boolean' && s.isArchived !== where.isArchived) return false;
    if (typeof where.isActive === 'boolean' && s.isActive !== where.isActive) return false;
    if (where.status && !matchScalarString(s.status, where.status)) return false;
    if (where.enrollments && typeof where.enrollments === 'object') {
      const someWhere = (where.enrollments as { some?: Record<string, unknown> }).some;
      if (someWhere) {
        const stuEnrs = state.enrollments.filter((e) => e.studentId === s.id);
        if (!stuEnrs.some((e) => matchEnrollmentWhere(e, someWhere))) return false;
      }
    }
    if (where.feeAssignments && typeof where.feeAssignments === 'object') {
      const someWhere = (where.feeAssignments as { some?: Record<string, unknown> }).some;
      if (someWhere) {
        const stuFees = state.feeAssignments.filter((a) => a.studentId === s.id);
        if (!stuFees.some((a) => matchAssignmentWhere(a, someWhere))) return false;
      }
    }
    if (where.branch) {
      const br = getBranch(s.branchId);
      const bw = where.branch as Record<string, unknown>;
      if (!br) return false;
      if (typeof bw.isActive === 'boolean' && br.isActive !== bw.isActive) return false;
      if (typeof bw.isArchived === 'boolean' && br.isArchived !== bw.isArchived) return false;
    }
    if (where.batch) {
      const bt = getBatch(s.batchId);
      const btw = where.batch as Record<string, unknown>;
      if (!bt) return false;
      if (typeof btw.isArchived === 'boolean' && bt.isArchived !== btw.isArchived) return false;
      if (btw.deletedAt === null && bt.deletedAt !== null) return false;
    }
    return true;
  };

  const matchAssignmentWhere = (
    a: (typeof state.feeAssignments)[number],
    where?: Record<string, unknown>
  ): boolean => {
    if (!where) return true;
    if (Array.isArray(where.AND) && !where.AND.every((sub) => matchAssignmentWhere(a, sub))) return false;
    if (Array.isArray(where.OR) && !where.OR.some((sub) => matchAssignmentWhere(a, sub))) return false;
    if (where.id && !matchScalarString(a.id, where.id)) return false;
    if (where.studentId && !matchScalarString(a.studentId, where.studentId)) return false;
    if (where.enrollmentId !== undefined && !matchScalarString(a.enrollmentId, where.enrollmentId)) return false;
    if (where.status && !matchScalarString(a.status, where.status)) return false;
    if (where.enrollment) {
      const enr = a.enrollmentId ? state.enrollments.find((e) => e.id === a.enrollmentId) : null;
      if (!enr || !matchEnrollmentWhere(enr, where.enrollment as Record<string, unknown>)) return false;
    }
    if (where.student) {
      const st = state.students.find((s) => s.id === a.studentId);
      if (!st || !matchStudentWhere(st, where.student as Record<string, unknown>)) return false;
    }
    return true;
  };

  const matchPaymentWhere = (
    p: (typeof state.payments)[number],
    where?: Record<string, unknown>
  ): boolean => {
    if (!where) return true;
    if (Array.isArray(where.AND) && !where.AND.every((sub) => matchPaymentWhere(p, sub))) return false;
    if (Array.isArray(where.OR) && !where.OR.some((sub) => matchPaymentWhere(p, sub))) return false;
    if (where.branchId && !matchScalarString(p.branchId, where.branchId)) return false;
    if (where.studentId && !matchScalarString(p.studentId, where.studentId)) return false;
    if (where.feeAssignmentId && !matchScalarString(p.feeAssignmentId, where.feeAssignmentId)) return false;
    if (where.status && !matchScalarString(p.status, where.status)) return false;
    if (where.isRefund !== undefined && p.isRefund !== where.isRefund) return false;
    if (where.enrollment) {
      const enr = p.enrollmentId ? state.enrollments.find((e) => e.id === p.enrollmentId) : null;
      if (!enr || !matchEnrollmentWhere(enr, where.enrollment as Record<string, unknown>)) return false;
    }
    if (where.student) {
      const st = state.students.find((s) => s.id === p.studentId);
      if (!st || !matchStudentWhere(st, where.student as Record<string, unknown>)) return false;
    }
    return true;
  };

  const client: any = {
    $transaction: vi.fn(async (arg: any) => {
      if (typeof arg === 'function') return arg(client);
      return Promise.all(arg);
    }),
    role: {
      findUnique: vi.fn(async ({ where }: { where: { name?: string; roleType?: RoleType; id?: string } }) =>
        state.roles.find(
          (r) =>
            (where.id && r.id === where.id) ||
            (where.roleType && r.roleType === where.roleType) ||
            (where.name && r.name === where.name)
        ) ?? null
      ),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { name?: string; roleType?: RoleType; id?: string } }) => {
        const found = state.roles.find(
          (r) =>
            (where.id && r.id === where.id) ||
            (where.roleType && r.roleType === where.roleType) ||
            (where.name && r.name === where.name)
        );
        if (!found) throw new Error('Role not found');
        return found;
      }),
    },
    academySettings: {
      findUnique: vi.fn(async () => ({
        id: 'default',
        academyName: 'Lakshya Academy',
        tagline: 'HERE WE CREATE AWAKENED MINDS',
        address: 'Unai Road',
        phone: '9876543210',
        email: 'lakshyaacademyonline12@gmail.com',
        gstNumber: null,
        authorizedSignatory: 'Jignesh Chaudhari',
      })),
    },
    academicYear: {
      findFirst: vi.fn(async () => state.academicYears[0] ?? null),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.academicYears.find((y) => y.id === where.id) ?? null
      ),
    },
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string; email?: string; mobile?: string } }) => {
        if (where.id) return state.users.find((u) => u.id === where.id) ?? null;
        if (where.email) {
          return state.users.find((u) => u.email.toLowerCase() === where.email!.toLowerCase()) ?? null;
        }
        if (where.mobile) return state.users.find((u) => u.mobile === where.mobile) ?? null;
        return null;
      }),
      findFirst: vi.fn(async ({ where }: { where?: Record<string, unknown> }) => {
        if (!where) return state.users[0] ?? null;
        if (Array.isArray(where.OR)) {
          for (const u of state.users) {
            for (const sub of where.OR as Array<Record<string, unknown>>) {
              if (sub.email && matchScalarString(u.email, sub.email)) return u;
              if (sub.mobile && matchScalarString(u.mobile, sub.mobile)) return u;
            }
          }
          return null;
        }
        return state.users.find((u) => {
          if (where.email && !matchScalarString(u.email, where.email)) return false;
          if (where.mobile && !matchScalarString(u.mobile, where.mobile)) return false;
          return true;
        }) ?? null;
      }),
      findMany: vi.fn(async () => []),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        // Simulate real DB unique constraints on users.email and users.mobile
        if (
          state.users.some(
            (u) => u.email.toLowerCase() === String(data.email || '').toLowerCase()
          )
        ) {
          throw new Error('P2002 Unique constraint failed on users_email_key');
        }
        if (data.mobile && state.users.some((u) => u.mobile === data.mobile)) {
          throw new Error('P2002 Unique constraint failed on users_mobile_key');
        }
        const created = {
          id: `u_${state.users.length + 1}`,
          email: String(data.email),
          mobile: (data.mobile as string | null) ?? null,
          passwordHash: String(data.passwordHash ?? 'hash'),
          fullName: String(data.fullName ?? ''),
          roleId: String(data.roleId ?? 'r_student'),
          roleType: (data.roleType as RoleType) ?? RoleType.STUDENT,
          branchId: (data.branchId as string | null) ?? null,
          isActive: data.isActive !== false,
          staffPermissions: null,
          branch: data.branchId ? getBranch(String(data.branchId)) : null,
          studentProfile: null,
          parentProfile: null,
          teacherProfile: null,
        };
        state.users.push(created);
        return created;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const u = state.users.find((x) => x.id === where.id)!;
        Object.assign(u, data);
        return u;
      }),
      updateMany: vi.fn(async ({ where, data }: { where?: { id?: { in?: string[] } }; data: Record<string, unknown> }) => {
        let count = 0;
        for (const u of state.users) {
          if (!where?.id?.in || where.id.in.includes(u.id)) {
            Object.assign(u, data);
            count++;
          }
        }
        return { count };
      }),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        const idx = state.users.findIndex((x) => x.id === where.id);
        const removed = idx >= 0 ? state.users.splice(idx, 1)[0] : null;
        return removed;
      }),
    },
    userSession: {
      findUnique: vi.fn(async () => ({ revokedAt: null, expiresAt: new Date(Date.now() + 3600000) })),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    teacher: {
      count: vi.fn(async () => 0),
    },
    branch: {
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.branches
          .filter((b) => {
            if (where?.id && b.id !== where.id) return false;
            if (typeof where?.isArchived === 'boolean' && b.isArchived !== where.isArchived) return false;
            return true;
          })
          .map((b) => ({
            ...b,
            users: [],
            enrollments: state.enrollments.filter((e) => e.branchId === b.id),
            _count: {
              students: state.students.filter((s) => s.branchId === b.id && !s.isArchived).length,
              teachers: 0,
              batches: state.batches.filter((bt) => bt.branchId === b.id && !bt.isArchived && !bt.deletedAt).length,
            },
          }))
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const b = state.branches.find((x) => x.id === where.id);
        if (!b) return null;
        return {
          ...b,
          users: [],
          enrollments: state.enrollments
            .filter((e) => e.branchId === b.id)
            .map(enrichEnrollment),
          students: state.students.filter((s) => s.branchId === b.id).map(enrichStudent),
          teachers: [],
          batches: state.batches.filter((bt) => bt.branchId === b.id && !bt.isArchived && !bt.deletedAt),
        };
      }),
      count: vi.fn(async () => state.branches.filter((b) => !b.isArchived && b.isActive).length),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const b = state.branches.find((x) => x.id === where.id)!;
        Object.assign(b, data);
        return b;
      }),
    },
    batch: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const b = state.batches.find((x) => x.id === where.id);
        if (!b) return null;
        const br = getBranch(b.branchId)!;
        return {
          ...b,
          branch: br,
          course: null,
          academicClass: null,
          academicYear: getYear(b.academicYearId),
          teachers: [],
          enrollments: state.enrollments.filter((e) => e.batchId === b.id).map(enrichEnrollment),
          students: state.students.filter((s) => s.batchId === b.id).map(enrichStudent),
        };
      }),
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.batches
          .filter((b) => {
            if (where?.branchId && b.branchId !== where.branchId) return false;
            if (where?.deletedAt === null && b.deletedAt !== null) return false;
            if (typeof where?.isArchived === 'boolean' && b.isArchived !== where.isArchived) return false;
            if (Array.isArray(where?.OR)) {
              const orMatch = (where.OR as Array<Record<string, unknown>>).some((cond) => {
                if (typeof cond.isArchived === 'boolean' && b.isArchived === cond.isArchived) return true;
                if (cond.deletedAt && b.deletedAt !== null) return true;
                return false;
              });
              if (!orMatch) return false;
            }
            return true;
          })
          .map((b) => ({
            ...b,
            branch: getBranch(b.branchId)!,
            course: null,
            academicClass: null,
            academicYear: getYear(b.academicYearId),
            teachers: [],
            enrollments: state.enrollments.filter((e) => e.batchId === b.id).map(enrichEnrollment),
            students: state.students.filter((s) => s.batchId === b.id).map(enrichStudent),
            _count: {
              students: state.students.filter((s) => s.batchId === b.id).length,
              enrollments: state.enrollments.filter((e) => e.batchId === b.id && e.status !== StudentStatus.LEFT).length,
              teachers: 0,
            },
          }))
      ),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const b = state.batches.find((x) => x.id === where.id)!;
        Object.assign(b, data);
        return b;
      }),
      updateMany: vi.fn(async ({ where, data }: { where?: Record<string, unknown>; data: Record<string, unknown> }) => {
        let count = 0;
        for (const b of state.batches) {
          if (where?.id && b.id !== where.id) continue;
          if (where?.branchId && b.branchId !== where.branchId) continue;
          if (where?.deletedAt === null && b.deletedAt !== null) continue;
          if (typeof where?.isArchived === 'boolean' && b.isArchived !== where.isArchived) continue;
          if (typeof where?.isActive === 'boolean' && b.isActive !== where.isActive) continue;
          Object.assign(b, data);
          count++;
        }
        return { count };
      }),
    },
    student: {
      findMany: vi.fn(async ({ where, take }: { where?: Record<string, unknown>; take?: number } = {}) => {
        let list = state.students.filter((s) => matchStudentWhere(s, where)).map(enrichStudent);
        if (typeof take === 'number') list = list.slice(0, take);
        return list;
      }),
      count: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.students.filter((s) => matchStudentWhere(s, where)).length
      ),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; studentCode?: string } }) => {
        const s = where.id
          ? state.students.find((x) => x.id === where.id)
          : where.studentCode
            ? state.students.find((x) => x.studentCode === where.studentCode)
            : undefined;
        return s ? enrichStudent(s) : null;
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const s = state.students.find((x) => x.id === where.id);
        if (!s) throw new Error('Student not found');
        return enrichStudent(s);
      }),
      findFirst: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        const s = state.students.find((x) => matchStudentWhere(x, where));
        return s ? enrichStudent(s) : null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = {
          id: `st_${state.students.length + 1}`,
          studentCode: String(data.studentCode),
          rollNumber: (data.rollNumber as string | null) ?? null,
          userId: (data.userId as string | null) ?? null,
          firstName: (data.firstName as string | null) ?? null,
          fatherName: (data.fatherName as string | null) ?? null,
          surname: (data.surname as string | null) ?? null,
          fullName: String(data.fullName),
          motherName: (data.motherName as string | null) ?? null,
          dob: (data.dob as Date | null) ?? null,
          gender: (data.gender as Gender) ?? Gender.MALE,
          mobile: String(data.mobile),
          alternateMobile: (data.alternateMobile as string | null) ?? null,
          email: (data.email as string | null) ?? null,
          address: (data.address as string | null) ?? null,
          branchId: String(data.branchId),
          courseId: (data.courseId as string | null) ?? null,
          classId: (data.classId as string | null) ?? null,
          batchId: String(data.batchId),
          academicYearId: (data.academicYearId as string | null) ?? null,
          admissionDate: (data.admissionDate as Date) ?? new Date(),
          totalCourseFees: Number(data.totalCourseFees ?? 0),
          discount: Number(data.discount ?? 0),
          feeFrequency: (data.feeFrequency as FeeFrequency) ?? FeeFrequency.QUARTERLY,
          studentType: (data.studentType as StudentType | null) ?? null,
          status: (data.status as StudentStatus) ?? StudentStatus.ACTIVE,
          isActive: data.isActive !== false,
          isArchived: false,
          archivedAt: null,
          archiveSource: null,
          archiveReason: null,
          archivedByUserId: null,
          archivedByBranchId: null,
          archivedByBatchId: null,
          preArchiveStatus: null,
          preArchivePortalActive: null,
          withdrawnAt: null,
          withdrawnReason: null,
          withdrawnByUserId: null,
          updatedAt: new Date(),
        };
        state.students.push(created);
        return created;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const s = state.students.find((x) => x.id === where.id)!;
        Object.assign(s, data, { updatedAt: new Date() });
        return enrichStudent(s);
      }),
      updateMany: vi.fn(async ({ where, data }: { where?: Record<string, unknown>; data: Record<string, unknown> }) => {
        let count = 0;
        for (const s of state.students) {
          if (where && !matchStudentWhere(s, where)) continue;
          if (where && 'preArchivePortalActive' in where && s.preArchivePortalActive !== where.preArchivePortalActive) {
            continue;
          }
          Object.assign(s, data, { updatedAt: new Date() });
          count++;
        }
        return { count };
      }),
    },
    studentBatchEnrollment: {
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.enrollments
          .filter((e) => matchEnrollmentWhere(e, where))
          .map(enrichEnrollment)
      ),
      findFirst: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        const found = state.enrollments.find((e) => matchEnrollmentWhere(e, where));
        return found ? enrichEnrollment(found) : null;
      }),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; studentId_batchId?: { studentId: string; batchId: string } } }) => {
        const found = where.id
          ? state.enrollments.find((e) => e.id === where.id)
          : where.studentId_batchId
            ? state.enrollments.find(
                (e) =>
                  e.studentId === where.studentId_batchId!.studentId &&
                  e.batchId === where.studentId_batchId!.batchId
              )
            : undefined;
        return found ? enrichEnrollment(found) : null;
      }),
      count: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.enrollments.filter((e) => matchEnrollmentWhere(e, where)).length
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const studentId = String(data.studentId);
        const batchId = String(data.batchId);
        const branchId = String(data.branchId);
        const rollNumber = (data.rollNumber as string | null) ?? null;

        // Enforce unique (studentId, batchId) & (branchId, batchId, rollNumber)
        if (state.enrollments.some((e) => e.studentId === studentId && e.batchId === batchId)) {
          throw new Error('P2002 Unique constraint failed on (studentId, batchId)');
        }
        if (
          rollNumber &&
          state.enrollments.some(
            (e) =>
              e.branchId === branchId &&
              e.batchId === batchId &&
              (e.rollNumber || '').toUpperCase() === rollNumber.toUpperCase()
          )
        ) {
          throw new Error('P2002 Unique constraint failed on (branchId, batchId, rollNumber)');
        }

        const created = {
          id: `enr_${state.enrollments.length + 1}`,
          studentId,
          branchId,
          batchId,
          academicYearId: (data.academicYearId as string | null) ?? null,
          courseId: (data.courseId as string | null) ?? null,
          classId: (data.classId as string | null) ?? null,
          rollNumber,
          studentReferenceSnapshot: (data.studentReferenceSnapshot as string | null) ?? null,
          admissionDate: (data.admissionDate as Date) ?? new Date(),
          totalCourseFees: Number(data.totalCourseFees ?? 0),
          discount: Number(data.discount ?? 0),
          feeFrequency: (data.feeFrequency as FeeFrequency) ?? FeeFrequency.QUARTERLY,
          status: (data.status as StudentStatus) ?? StudentStatus.ACTIVE,
          isActive: data.isActive !== false,
          isPrimary: data.isPrimary !== false,
          promotedFromEnrollmentId: (data.promotedFromEnrollmentId as string | null) ?? null,
          withdrawnAt: null,
          withdrawnReason: null,
          completedAt: null,
          isArchived: Boolean(data.isArchived ?? false),
          archivedAt: null,
          archiveSource: null,
          archiveReason: null,
          archivedByUserId: null,
          archivedByBranchId: null,
          archivedByBatchId: null,
          preArchiveStatus: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        state.enrollments.push(created);
        return enrichEnrollment(created);
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const e = state.enrollments.find((x) => x.id === where.id)!;
        Object.assign(e, data, { updatedAt: new Date() });
        return enrichEnrollment(e);
      }),
      updateMany: vi.fn(async ({ where, data }: { where?: Record<string, unknown>; data: Record<string, unknown> }) => {
        let count = 0;
        for (const e of state.enrollments) {
          if (matchEnrollmentWhere(e, where)) {
            Object.assign(e, data, { updatedAt: new Date() });
            count++;
          }
        }
        return { count };
      }),
    },
    parent: {
      findUnique: vi.fn(async ({ where }: { where: { mobile: string } }) =>
        state.parents.find((p) => p.mobile === where.mobile) ?? null
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = {
          id: `par_${state.parents.length + 1}`,
          userId: (data.userId as string | null) ?? null,
          fullName: String(data.fullName),
          mobile: String(data.mobile),
          email: (data.email as string | null) ?? null,
          address: (data.address as string | null) ?? null,
        };
        state.parents.push(created);
        return created;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const p = state.parents.find((x) => x.id === where.id)!;
        Object.assign(p, data);
        return p;
      }),
    },
    studentParent: {
      findFirst: vi.fn(async ({ where }: { where: { studentId: string; parentId: string } }) =>
        state.studentParents.find(
          (sp) => sp.studentId === where.studentId && sp.parentId === where.parentId
        ) ?? null
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = {
          id: `sp_${state.studentParents.length + 1}`,
          studentId: String(data.studentId),
          parentId: String(data.parentId),
          relation: String(data.relation ?? 'Parent'),
          isPrimary: data.isPrimary !== false,
        };
        state.studentParents.push(created);
        return created;
      }),
    },
    studentFeeAssignment: {
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.feeAssignments
          .filter((a) => matchAssignmentWhere(a, where))
          .map((a) => {
            const st = state.students.find((s) => s.id === a.studentId)!;
            const enr = a.enrollmentId
              ? state.enrollments.find((e) => e.id === a.enrollmentId) ?? null
              : null;
            return {
              ...a,
              academicYear: getYear(a.academicYearId),
              enrollment: enr ? enrichEnrollment(enr) : null,
              student: {
                ...st,
                branch: getBranch(st.branchId)!,
                batch: getBatch(st.batchId)!,
                course: null,
                academicClass: null,
              },
            };
          })
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const a = state.feeAssignments.find((x) => x.id === where.id);
        if (!a) return null;
        const st = state.students.find((s) => s.id === a.studentId)!;
        const enr = a.enrollmentId ? state.enrollments.find((e) => e.id === a.enrollmentId) ?? null : null;
        return {
          ...a,
          payments: state.payments.filter((p) => p.feeAssignmentId === a.id),
          enrollment: enr ? enrichEnrollment(enr) : null,
          student: {
            ...st,
            branch: getBranch(st.branchId)!,
            batch: getBatch(st.batchId)!,
            course: null,
            academicClass: null,
          },
        };
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const a = state.feeAssignments.find((x) => x.id === where.id);
        if (!a) throw new Error('Fee assignment not found');
        const st = state.students.find((s) => s.id === a.studentId)!;
        const enr = a.enrollmentId ? state.enrollments.find((e) => e.id === a.enrollmentId) ?? null : null;
        return {
          ...a,
          payments: state.payments.filter((p) => p.feeAssignmentId === a.id),
          enrollment: enr ? enrichEnrollment(enr) : null,
          student: {
            ...st,
            branch: getBranch(st.branchId)!,
            batch: getBatch(st.batchId)!,
            course: null,
            academicClass: null,
          },
        };
      }),
      findFirst: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        const a = state.feeAssignments.find((x) => matchAssignmentWhere(x, where));
        if (!a) return null;
        return { ...a };
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = {
          id: `fa_${state.feeAssignments.length + 1}`,
          studentId: String(data.studentId),
          enrollmentId: (data.enrollmentId as string | null) ?? null,
          academicYearId: (data.academicYearId as string | null) ?? null,
          feeStructureId: (data.feeStructureId as string | null) ?? null,
          title: String(data.title),
          feeType: (data.feeType as FeeType) ?? FeeType.COURSE,
          frequency: (data.frequency as FeeFrequency) ?? FeeFrequency.QUARTERLY,
          baseAmount: Number(data.baseAmount ?? 0),
          additionalCharges: Number(data.additionalCharges ?? 0),
          discountAmount: Number(data.discountAmount ?? 0),
          scholarshipAmount: Number(data.scholarshipAmount ?? 0),
          lateFeeAmount: Number(data.lateFeeAmount ?? 0),
          totalPayable: Number(data.totalPayable ?? 0),
          paidAmount: Number(data.paidAmount ?? 0),
          remainingAmount: Number(data.remainingAmount ?? 0),
          status: (data.status as FeeStatus) ?? FeeStatus.PENDING,
          dueDate: (data.dueDate as Date) ?? new Date(),
          notes: (data.notes as string | null) ?? null,
        };
        state.feeAssignments.push(created);
        return created;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const a = state.feeAssignments.find((x) => x.id === where.id)!;
        Object.assign(a, data);
        return a;
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        let count = 0;
        for (const a of state.feeAssignments) {
          if (matchAssignmentWhere(a, where)) {
            Object.assign(a, data);
            count++;
          }
        }
        return { count };
      }),
    },
    feePayment: {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.payments
          .filter((p) => matchPaymentWhere(p, where))
          .map((p) => {
            const st = state.students.find((s) => s.id === p.studentId)!;
            const enr = p.enrollmentId ? state.enrollments.find((e) => e.id === p.enrollmentId) ?? null : null;
            return {
              ...p,
              branch: getBranch(p.branchId)!,
              enrollment: enr ? enrichEnrollment(enr) : null,
              feeAssignment: state.feeAssignments.find((a) => a.id === p.feeAssignmentId) ?? null,
              recordedBy: { fullName: 'Admin' },
              receipt: state.receipts.find((r) => r.feePaymentId === p.id) ?? null,
              student: {
                ...st,
                branch: getBranch(st.branchId)!,
                batch: getBatch(st.batchId)!,
                course: null,
                academicClass: null,
              },
            };
          })
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = {
          id: `pay_${state.payments.length + 1}`,
          studentId: String(data.studentId),
          enrollmentId: (data.enrollmentId as string | null) ?? null,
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
          isCorrection: Boolean(data.isCorrection ?? false),
          isRefund: Boolean(data.isRefund ?? false),
          correctedPaymentId: null,
          correctionReason: null,
          createdAt: new Date(),
        };
        state.payments.push(created);
        return created;
      }),
      aggregate: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        const total = state.payments
          .filter((p) => matchPaymentWhere(p, where))
          .reduce((s, p) => s + Number(p.amount), 0);
        return { _sum: { amount: total } };
      }),
      groupBy: vi.fn(async () =>
        state.branches.map((b) => ({
          branchId: b.id,
          _sum: {
            amount: state.payments
              .filter((p) => p.branchId === b.id && p.status === PaymentRecordStatus.VERIFIED)
              .reduce((s, p) => s + Number(p.amount), 0),
          },
        }))
      ),
    },
    receipt: {
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.receipts
          .filter((r) => {
            if (where?.branchId && r.branchId !== where.branchId) return false;
            if (where?.studentId && r.studentId !== where.studentId) return false;
            if (where?.enrollmentId && r.enrollmentId !== where.enrollmentId) return false;
            return true;
          })
          .map((r) => ({
            ...r,
            branch: getBranch(r.branchId)!,
            enrollment: r.enrollmentId
              ? (() => {
                  const enr = state.enrollments.find((e) => e.id === r.enrollmentId);
                  return enr ? enrichEnrollment(enr) : null;
                })()
              : null,
            student: enrichStudent(state.students.find((s) => s.id === r.studentId)!),
            feePayment: {
              status: PaymentRecordStatus.VERIFIED,
              feeAssignment: state.feeAssignments.find(
                (a) => a.id === state.payments.find((p) => p.id === r.feePaymentId)?.feeAssignmentId
              ) ?? null,
            },
          }))
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const r = state.receipts.find((x) => x.id === where.id);
        if (!r) return null;
        const pay = state.payments.find((p) => p.id === r.feePaymentId) ?? null;
        const fa = pay ? state.feeAssignments.find((a) => a.id === pay.feeAssignmentId) ?? null : null;
        const enr = r.enrollmentId ? state.enrollments.find((e) => e.id === r.enrollmentId) ?? null : null;
        return {
          ...r,
          branch: getBranch(r.branchId)!,
          enrollment: enr ? enrichEnrollment(enr) : null,
          student: enrichStudent(state.students.find((s) => s.id === r.studentId)!),
          feePayment: {
            feeAssignmentId: fa?.id ?? '',
            status: PaymentRecordStatus.VERIFIED,
            isRefund: false,
            feeAssignment: fa,
          },
        };
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = {
          id: `rcp_${state.receipts.length + 1}`,
          receiptNumber: String(data.receiptNumber),
          feePaymentId: String(data.feePaymentId),
          studentId: String(data.studentId),
          enrollmentId: (data.enrollmentId as string | null) ?? null,
          branchId: String(data.branchId),
          studentName: String(data.studentName),
          studentCode: String(data.studentCode),
          className: String(data.className ?? ''),
          courseName: String(data.courseName ?? ''),
          batchName: (data.batchName as string | null) ?? null,
          rollNumberSnapshot: (data.rollNumberSnapshot as string | null) ?? null,
          studentReferenceSnapshot: (data.studentReferenceSnapshot as string | null) ?? null,
          totalCourseFees: Number(data.totalCourseFees ?? 0),
          previouslyPaid: Number(data.previouslyPaid ?? 0),
          amountPaid: Number(data.amountPaid),
          amountInWords: (data.amountInWords as string | null) ?? null,
          paymentMethod: String(data.paymentMethod),
          previousBalance: Number(data.previousBalance ?? 0),
          remainingBalance: Number(data.remainingBalance ?? 0),
          transactionRef: (data.transactionRef as string | null) ?? null,
          paymentDate: (data.paymentDate as Date) ?? new Date(),
          issuedBy: String(data.issuedBy || 'Admin'),
          createdAt: new Date(),
        };
        state.receipts.push(created);
        return created;
      }),
    },
    paymentLink: {
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    activityLog: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => state.activityLogs),
      deleteMany: vi.fn(async () => ({ count: 0 })),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const entry = { id: `log_${state.activityLogs.length + 1}`, createdAt: new Date(), ...data };
        state.activityLogs.unshift(entry);
        return entry;
      }),
    },
  };

  return { prisma: client };
});

import { createApp } from '../app.js';
import { env } from '../config/env.js';

function signToken(userId: string, roleType: RoleType) {
  return jwt.sign({ userId, roleType }, env.jwtSecret, { expiresIn: '1h' });
}

describe('Student Promotion, Multi-Batch Enrollment, Shared Guardian Contacts & Archive/Reports Isolation', () => {
  const app = createApp();
  let superToken = '';
  let unaiAdminToken = '';
  let chikhliAdminToken = '';

  beforeEach(() => {
    state.users = [
      {
        id: 'u_super',
        email: 'super@lakshya.test',
        mobile: '9999900001',
        passwordHash: 'hash',
        fullName: 'Super Admin',
        roleId: 'r_super',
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
        id: 'u_unai_admin',
        email: 'unai@lakshya.test',
        mobile: '9999900002',
        passwordHash: 'hash',
        fullName: 'Unai Admin',
        roleId: 'r_branch',
        roleType: RoleType.BRANCH_ADMIN,
        branchId: 'br_unai',
        isActive: true,
        staffPermissions: null,
        branch: { id: 'br_unai', name: 'Unai Branch', code: 'UNAI' },
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
      {
        id: 'u_chikhli_admin',
        email: 'chikhli@lakshya.test',
        mobile: '9999900003',
        passwordHash: 'hash',
        fullName: 'Chikhli Admin',
        roleId: 'r_branch',
        roleType: RoleType.BRANCH_ADMIN,
        branchId: 'br_chikhli',
        isActive: true,
        staffPermissions: null,
        branch: { id: 'br_chikhli', name: 'Chikhli Branch', code: 'CHIKHLI' },
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
    ];
    state.branches = [
      {
        id: 'br_unai',
        code: 'UNAI',
        name: 'Unai Branch',
        address: 'Station Road',
        city: 'Unai',
        state: 'Gujarat',
        pincode: '396590',
        phone: '9876543210',
        email: 'unai@lakshya.test',
        isActive: true,
        isArchived: false,
        archivedAt: null,
        archiveReason: null,
        archivedByUserId: null,
        createdAt: new Date('2026-01-01'),
      },
      {
        id: 'br_chikhli',
        code: 'CHIKHLI',
        name: 'Chikhli Branch',
        address: 'College Road',
        city: 'Chikhli',
        state: 'Gujarat',
        pincode: '396521',
        phone: '9876543211',
        email: 'chikhli@lakshya.test',
        isActive: true,
        isArchived: false,
        archivedAt: null,
        archiveReason: null,
        archivedByUserId: null,
        createdAt: new Date('2026-01-01'),
      },
    ];
    state.batches = [
      {
        id: 'bat_std10',
        code: 'STD10-2026',
        name: 'Std 10 Foundation 2026',
        timing: '08:00 AM',
        capacity: 40,
        courseId: null,
        classId: null,
        branchId: 'br_unai',
        academicYearId: 'ay_2026',
        defaultFee: 20000,
        isActive: true,
        isArchived: false,
        archivedAt: null,
        deletedAt: null,
        archiveSource: null,
        archiveReason: null,
        archivedByUserId: null,
        archivedByBranchId: null,
        startDate: null,
        endDate: null,
        createdAt: new Date('2026-01-01'),
      },
      {
        id: 'bat_std11',
        code: 'STD11-2027',
        name: 'Std 11 Science 2027',
        timing: '10:00 AM',
        capacity: 40,
        courseId: null,
        classId: null,
        branchId: 'br_unai',
        academicYearId: 'ay_2026',
        defaultFee: 35000,
        isActive: true,
        isArchived: false,
        archivedAt: null,
        deletedAt: null,
        archiveSource: null,
        archiveReason: null,
        archivedByUserId: null,
        archivedByBranchId: null,
        startDate: null,
        endDate: null,
        createdAt: new Date('2026-06-01'),
      },
      {
        id: 'bat_neet26',
        code: 'DP26',
        name: 'NEET Dropper 2026',
        timing: '02:00 PM',
        capacity: 40,
        courseId: null,
        classId: null,
        branchId: 'br_unai',
        academicYearId: 'ay_2026',
        defaultFee: 50000,
        isActive: true,
        isArchived: false,
        archivedAt: null,
        deletedAt: null,
        archiveSource: null,
        archiveReason: null,
        archivedByUserId: null,
        archivedByBranchId: null,
        startDate: null,
        endDate: null,
        createdAt: new Date('2026-02-01'),
      },
      {
        id: 'bat_neet27',
        code: 'DP27',
        name: 'NEET Dropper 2027',
        timing: '04:00 PM',
        capacity: 40,
        courseId: null,
        classId: null,
        branchId: 'br_unai',
        academicYearId: 'ay_2026',
        defaultFee: 55000,
        isActive: true,
        isArchived: false,
        archivedAt: null,
        deletedAt: null,
        archiveSource: null,
        archiveReason: null,
        archivedByUserId: null,
        archivedByBranchId: null,
        startDate: null,
        endDate: null,
        createdAt: new Date('2026-07-01'),
      },
      {
        id: 'bat_chikhli',
        code: 'CHK27',
        name: 'Chikhli JEE 2027',
        timing: '09:00 AM',
        capacity: 30,
        courseId: null,
        classId: null,
        branchId: 'br_chikhli',
        academicYearId: 'ay_2026',
        defaultFee: 45000,
        isActive: true,
        isArchived: false,
        archivedAt: null,
        deletedAt: null,
        archiveSource: null,
        archiveReason: null,
        archivedByUserId: null,
        archivedByBranchId: null,
        startDate: null,
        endDate: null,
        createdAt: new Date('2026-07-01'),
      },
    ];
    state.students = [];
    state.enrollments = [];
    state.parents = [];
    state.studentParents = [];
    state.feeAssignments = [];
    state.payments = [];
    state.receipts = [];
    state.activityLogs = [];
    state.seqCounter = 0;

    superToken = signToken('u_super', RoleType.SUPER_ADMIN);
    unaiAdminToken = signToken('u_unai_admin', RoleType.BRANCH_ADMIN);
    chikhliAdminToken = signToken('u_chikhli_admin', RoleType.BRANCH_ADMIN);
  });

  it('promotes Std. 10 student to Std. 11 keeping permanent studentCode, independent fee ledgers, and immutable 2026 receipt snapshots', async () => {
    // 1) Admit in Std. 10 (2026) with initial partial CASH payment
    const createRes = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        firstName: 'Urmi',
        fatherName: 'Dilipbhai',
        surname: 'Patel',
        fullName: 'Urmi Dilipbhai Patel',
        rollNumber: 'a-01',
        mobile: '9876500001',
        email: 'urmi@lakshya.test',
        dob: '2010-04-12',
        gender: 'FEMALE',
        address: 'Unai Road, Gujarat',
        admissionDate: '2026-04-05',
        branchId: 'br_unai',
        batchId: 'bat_std10',
        studentType: 'HOSTELLER',
        totalCourseFees: 20000,
        discount: 0,
        status: 'ACTIVE',
        initialPayment: { amount: 10000, paymentMethod: 'CASH' },
      });

    expect(createRes.status).toBe(201);
    const studentId = createRes.body.id as string;
    const permanentCode = createRes.body.studentCode as string;
    const std10ReceiptId = createRes.body.initialReceipt.id as string;
    expect(state.enrollments).toHaveLength(1);
    expect(state.enrollments[0].rollNumber).toBe('A-01');
    const std10Ref = state.receipts[0].studentReferenceSnapshot!;
    expect(std10Ref).toContain('UNAI-A-01');

    // 2) Promote to Std. 11 (2027) with a different Roll Number B-05
    const promoteRes = await request(app)
      .post(`/api/students/${studentId}/enrollments`)
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        targetBatchId: 'bat_std11',
        rollNumber: 'B-05',
        admissionDate: '2027-04-01',
        totalCourseFees: 35000,
        discount: 0,
        mode: 'PROMOTE',
        reason: 'Promoted after passing Std 10',
      });

    expect(promoteRes.status).toBe(201);
    expect(promoteRes.body.student.id).toBe(studentId);
    expect(promoteRes.body.student.studentCode).toBe(permanentCode);
    expect(state.students).toHaveLength(1);
    expect(state.enrollments).toHaveLength(2);

    const oldEnr = state.enrollments.find((e) => e.batchId === 'bat_std10')!;
    const newEnr = state.enrollments.find((e) => e.batchId === 'bat_std11')!;
    expect(oldEnr.status).toBe(StudentStatus.COMPLETED);
    expect(oldEnr.isActive).toBe(false);
    expect(newEnr.status).toBe(StudentStatus.ACTIVE);
    expect(newEnr.rollNumber).toBe('B-05');
    expect(newEnr.promotedFromEnrollmentId).toBe(oldEnr.id);

    // Independent ledgers
    const std10Fee = state.feeAssignments.find((f) => f.enrollmentId === oldEnr.id)!;
    const std11Fee = state.feeAssignments.find((f) => f.enrollmentId === newEnr.id)!;
    expect(std10Fee.paidAmount).toBe(10000);
    expect(std10Fee.remainingAmount).toBe(10000);
    expect(std11Fee.totalPayable).toBe(35000);
    expect(std11Fee.paidAmount).toBe(0);
    expect(std11Fee.remainingAmount).toBe(35000);

    // 3) Collect 15,000 fee specifically on Std. 11 ledger
    const pay11Res = await request(app)
      .post('/api/payments/record')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        studentId,
        feeAssignmentId: std11Fee.id,
        amount: 15000,
        paymentMethod: 'ONLINE_GATEWAY',
      });
    expect(pay11Res.status).toBe(201);
    const std11ReceiptId = pay11Res.body.receipt.id as string;
    expect(std10Fee.paidAmount).toBe(10000);
    expect(std11Fee.paidAmount).toBe(15000);
    expect(std11Fee.remainingAmount).toBe(20000);

    // 4) Historical 2026 receipt MUST remain immutable (Roll A-01, Std 10 Foundation 2026)
    const oldReceiptRes = await request(app)
      .get(`/api/receipts/${std10ReceiptId}`)
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(oldReceiptRes.status).toBe(200);
    expect(oldReceiptRes.body.receipt.batchName).toBe('Std 10 Foundation 2026');
    expect(oldReceiptRes.body.receipt.rollNumberSnapshot).toBe('A-01');
    expect(oldReceiptRes.body.receipt.studentReference).toBe(std10Ref);
    expect(oldReceiptRes.body.receipt.studentReference).not.toContain('B-05');

    const newReceiptRes = await request(app)
      .get(`/api/receipts/${std11ReceiptId}`)
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(newReceiptRes.status).toBe(200);
    expect(newReceiptRes.body.receipt.batchName).toBe('Std 11 Science 2027');
    expect(newReceiptRes.body.receipt.rollNumberSnapshot).toBe('B-05');

    const oldPdfRes = await request(app)
      .get(`/api/receipts/${std10ReceiptId}/pdf`)
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(oldPdfRes.status).toBe(200);
    expect(oldPdfRes.headers['content-type']).toContain('application/pdf');

    // 5) Reports attribute payments and receivables strictly by enrollment batch
    const reportRes = await request(app)
      .get('/api/reports/summary')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(reportRes.status).toBe(200);
    const std10Report = reportRes.body.batchWise.find((b: { batchId: string }) => b.batchId === 'bat_std10');
    const std11Report = reportRes.body.batchWise.find((b: { batchId: string }) => b.batchId === 'bat_std11');
    expect(std10Report.collected).toBe(10000);
    expect(std11Report.collected).toBe(15000);
    expect(std11Report.pending).toBe(20000);
  });

  it('re-admits student from archived/deleted NEET 2026 into NEET 2027 without duplicate student or archive pollution', async () => {
    // Admit Aarav in NEET 2026
    const admRes = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        firstName: 'Aarav',
        fatherName: 'Manoj',
        surname: 'Shah',
        fullName: 'Aarav Manoj Shah',
        rollNumber: 'N-01',
        mobile: '9812345678',
        email: 'aarav@lakshya.test',
        dob: '2008-08-15',
        gender: 'MALE',
        address: 'Unai Sector 2',
        admissionDate: '2026-04-10',
        branchId: 'br_unai',
        batchId: 'bat_neet26',
        studentType: 'HOSTELLER',
        totalCourseFees: 50000,
        discount: 0,
        status: 'ACTIVE',
      });
    expect(admRes.status).toBe(201);
    const aaravId = admRes.body.id as string;
    const aaravCode = admRes.body.studentCode as string;

    // Delete/Archive NEET Dropper 2026 batch
    const delBatchRes = await request(app)
      .delete('/api/academics/batches/bat_neet26')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(delBatchRes.status).toBe(200);
    expect(state.enrollments[0].isArchived).toBe(true);
    expect(state.students[0].isArchived).toBe(true);
    expect(state.users.find((u) => u.email === 'aarav@lakshya.test')?.isActive).toBe(false);

    // Check matches from New Admission targeting NEET 2027
    const matchRes = await request(app)
      .post('/api/students/check-matches')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        firstName: 'Aarav',
        fatherName: 'Manoj',
        surname: 'Shah',
        mobile: '9812345678',
        targetBatchId: 'bat_neet27',
      });
    expect(matchRes.status).toBe(200);
    expect(matchRes.body.hasMatches).toBe(true);
    expect(matchRes.body.matches[0].id).toBe(aaravId);
    expect(matchRes.body.matches[0].alreadyEnrolledInTargetBatch).toBe(false);
    expect(matchRes.body.matches[0].recommendedAction).toBe('ENROLL_NEW_BATCH');

    // Blind POST /api/students without confirmSeparateStudent is safely rejected 409
    const blockedRes = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        firstName: 'Aarav',
        fatherName: 'Manoj',
        surname: 'Shah',
        rollNumber: 'N-01',
        mobile: '9812345678',
        dob: '2008-08-15',
        gender: 'MALE',
        address: 'Unai Sector 2',
        admissionDate: '2027-04-10',
        branchId: 'br_unai',
        batchId: 'bat_neet27',
        studentType: 'HOSTELLER',
        totalCourseFees: 55000,
        discount: 0,
      });
    expect(blockedRes.status).toBe(409);

    // Enroll existing Aarav into NEET Dropper 2027 reusing SAME student ID & code and Roll N-01
    const enrollRes = await request(app)
      .post(`/api/students/${aaravId}/enrollments`)
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        targetBatchId: 'bat_neet27',
        rollNumber: 'n-01',
        admissionDate: '2027-04-10',
        totalCourseFees: 55000,
        discount: 5000,
        mode: 'ENROLL_NEW_BATCH',
        initialPayment: { amount: 15000, paymentMethod: 'CASH' },
      });
    expect(enrollRes.status).toBe(201);
    expect(enrollRes.body.student.studentCode).toBe(aaravCode);
    expect(state.students).toHaveLength(1);
    expect(state.students[0].isArchived).toBe(false);
    expect(state.users.find((u) => u.email === 'aarav@lakshya.test')?.isActive).toBe(true);

    // 2026 enrollment stays archived while 2027 enrollment is active
    const archList = await request(app)
      .get('/api/archive')
      .set('Authorization', `Bearer ${superToken}`);
    expect(archList.status).toBe(200);
    expect(archList.body.archivedStudents.some((e: { studentCode: string; batchId: string }) => e.studentCode === aaravCode && e.batchId === 'bat_neet26')).toBe(true);

    // Restoring 2027 batch payments works even while 2026 batch stays archived
    const dashRes = await request(app)
      .get('/api/dashboard/admin')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.kpis.totalStudents).toBe(1);
    expect(dashRes.body.kpis.totalFeesExpected).toBe(50000);
    expect(dashRes.body.kpis.totalFeeCollection).toBe(15000);
    expect(dashRes.body.kpis.totalPendingFees).toBe(35000); // 55000 - 5000 - 15000; 2026 archived balance excluded
  });

  it('supports siblings sharing guardian mobile and email securely without breaking portal auth or allowing same-batch duplicates', async () => {
    // Sibling 1 with family mobile + family email
    const sib1 = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        firstName: 'Riya',
        fatherName: 'Ramesh',
        surname: 'Desai',
        rollNumber: 'D-01',
        mobile: '9822223333',
        email: 'desai.family@lakshya.test',
        dob: '2009-02-10',
        gender: 'FEMALE',
        address: 'Desai Faliya',
        admissionDate: '2026-04-01',
        branchId: 'br_unai',
        batchId: 'bat_std10',
        studentType: 'TRAVELLING',
        totalCourseFees: 20000,
      });
    expect(sib1.status).toBe(201);
    const riyaUser = state.users.find((u) => u.email === 'desai.family@lakshya.test');
    expect(riyaUser).toBeTruthy();

    // Check-matches for younger sibling sharing SAME phone & email recommends SEPARATE_SIBLING_ALLOWED
    const sibMatch = await request(app)
      .post('/api/students/check-matches')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        firstName: 'Arjun',
        fatherName: 'Ramesh',
        surname: 'Desai',
        mobile: '9822223333',
        email: 'desai.family@lakshya.test',
        targetBatchId: 'bat_std10',
      });
    expect(sibMatch.status).toBe(200);
    expect(sibMatch.body.matches[0].recommendedAction).toBe('SEPARATE_SIBLING_ALLOWED');

    // Admit sibling 2 with confirmSeparateStudent: true -> distinct Student, shared Parent, Riya portal untouched
    const sib2 = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        firstName: 'Arjun',
        fatherName: 'Ramesh',
        surname: 'Desai',
        rollNumber: 'D-02',
        mobile: '9822223333',
        email: 'desai.family@lakshya.test',
        dob: '2011-05-15',
        gender: 'MALE',
        address: 'Desai Faliya',
        admissionDate: '2026-04-01',
        branchId: 'br_unai',
        batchId: 'bat_std10',
        studentType: 'TRAVELLING',
        totalCourseFees: 20000,
        confirmSeparateStudent: true,
      });
    expect(sib2.status).toBe(201);
    expect(sib2.body.id).not.toBe(sib1.body.id);
    expect(sib2.body.studentCode).not.toBe(sib1.body.studentCode);
    expect(state.students.find((s) => s.id === sib2.body.id)?.userId).toBeNull();
    expect(state.studentParents.filter((sp) => sp.studentId === sib2.body.id)).toHaveLength(1);
    expect(state.activityLogs.some((l) => l.action === 'SEPARATE_STUDENT_CREATED_SHARED_CONTACT')).toBe(true);

    // Sibling 3 sharing guardian phone ONLY, with unique student email -> creates own portal User with mobile: null
    const sib3 = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        firstName: 'Kavya',
        fatherName: 'Ramesh',
        surname: 'Desai',
        rollNumber: 'D-03',
        mobile: '9822223333',
        email: 'kavya.desai@lakshya.test',
        dob: '2012-03-20',
        gender: 'FEMALE',
        address: 'Desai Faliya',
        admissionDate: '2026-04-01',
        branchId: 'br_unai',
        batchId: 'bat_std10',
        studentType: 'TRAVELLING',
        totalCourseFees: 20000,
        confirmSeparateStudent: true,
      });
    expect(sib3.status).toBe(201);
    const kavyaUser = state.users.find((u) => u.email === 'kavya.desai@lakshya.test');
    expect(kavyaUser).toBeTruthy();
    expect(kavyaUser!.mobile).toBeNull();

    // Same student CANNOT be enrolled twice into the SAME batch (even case-insensitively)
    const sameBatchDup = await request(app)
      .post(`/api/students/${sib1.body.id}/enrollments`)
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        targetBatchId: 'bat_std10',
        rollNumber: 'D-99',
        totalCourseFees: 20000,
      });
    expect(sameBatchDup.status).toBe(409);

    // Different student CANNOT reuse case-insensitive duplicate roll number d-01 in bat_std10
    const dupRollRes = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        firstName: 'Meera',
        fatherName: 'Kiran',
        surname: 'Joshi',
        rollNumber: 'd-01',
        mobile: '9877778888',
        dob: '2010-01-01',
        gender: 'FEMALE',
        address: 'Main Street',
        admissionDate: '2026-04-01',
        branchId: 'br_unai',
        batchId: 'bat_std10',
        studentType: 'TRAVELLING',
        totalCourseFees: 20000,
      });
    expect(dupRollRes.status).toBe(409);
  });

  it('supports Excel/CSV batch import match detection with zero preview writes and mixed ENROLL_EXISTING, CREATE_NEW_STUDENT, SKIP resolution + RBAC scoping', async () => {
    // Seed 1 existing archived student (from bat_neet26) and 1 sibling parent already in bat_std10
    const existingRes = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        firstName: 'Rohan',
        fatherName: 'Suresh',
        surname: 'Parmar',
        rollNumber: 'P-01',
        mobile: '9844441111',
        email: 'rohan@lakshya.test',
        dob: '2008-06-05',
        gender: 'MALE',
        address: 'Unai Colony',
        admissionDate: '2026-04-01',
        branchId: 'br_unai',
        batchId: 'bat_neet26',
        studentType: 'HOSTELLER',
        totalCourseFees: 50000,
      });
    expect(existingRes.status).toBe(201);
    const rohanId = existingRes.body.id as string;
    const rohanCode = existingRes.body.studentCode as string;

    // Cross-branch RBAC check: Chikhli admin cannot see Unai matches or enroll Unai student into Chikhli
    const crossBranchMatch = await request(app)
      .post('/api/students/check-matches')
      .set('Authorization', `Bearer ${chikhliAdminToken}`)
      .send({ mobile: '9844441111', targetBatchId: 'bat_chikhli' });
    expect(crossBranchMatch.status).toBe(200);
    expect(crossBranchMatch.body.hasMatches).toBe(false);

    const crossEnrollForbidden = await request(app)
      .post(`/api/students/${rohanId}/enrollments`)
      .set('Authorization', `Bearer ${chikhliAdminToken}`)
      .send({ targetBatchId: 'bat_chikhli', rollNumber: 'C-01', totalCourseFees: 45000 });
    expect(crossEnrollForbidden.status).toBe(403);

    // Super Admin CAN transfer across branches cleanly!
    // (tested here quickly before archive, or on a second batch)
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
    const sheet = [
      headers,
      // Row 2: Completely new student
      ['Nidhi', 'Bharat', 'Modi', 'N-10', '9899990011', '', '2009-03-11', 'FEMALE', 'Unai Gate', 'TRAVELLING', ''],
      // Row 3: Existing student Rohan matching by mobile -> ENROLL_EXISTING
      ['Rohan', 'Suresh', 'Parmar', 'N-11', '9844441111', '', '2008-06-05', 'MALE', 'Unai Colony', 'HOSTELLER', 'rohan@lakshya.test'],
      // Row 4: Sibling sharing Rohan's guardian mobile -> CREATE_NEW_STUDENT
      ['Isha', 'Suresh', 'Parmar', 'N-12', '9844441111', '', '2010-09-12', 'FEMALE', 'Unai Colony', 'TRAVELLING', ''],
      // Row 5: Another intra-file sibling pair sharing new guardian phone
      ['Yash', 'Mahesh', 'Kulkarni', 'N-13', '9866665544', '', '2009-01-01', 'MALE', 'Vyara Rd', 'HOSTELLER', ''],
      ['Sara', 'Mahesh', 'Kulkarni', 'N-14', '9866665544', '', '2011-02-02', 'FEMALE', 'Vyara Rd', 'TRAVELLING', ''],
      // Row 7: Skipped match
      ['SkipStudent', 'Suresh', 'Parmar', 'N-15', '9844441111', '', '2009-08-08', 'MALE', 'Unai', 'HOSTELLER', ''],
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheet), 'Students');
    const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const studentCountBefore = state.students.length;
    const enrollmentCountBefore = state.enrollments.length;

    const prevRes = await request(app)
      .post('/api/students/batches/bat_neet27/import/preview')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .attach('file', xlsxBuf, {
        filename: 'promote.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });

    expect(prevRes.status).toBe(200);
    expect(prevRes.body.totalRows).toBe(6);
    expect(prevRes.body.validCount).toBe(6);
    expect(prevRes.body.invalidCount).toBe(0);
    expect(prevRes.body.matchedExistingCount).toBe(3); // Rohan, Isha, SkipStudent
    // Zero DB writes during preview!
    expect(state.students).toHaveLength(studentCountBefore);
    expect(state.enrollments).toHaveLength(enrollmentCountBefore);

    // Committing without resolutionAction rejects matched rows
    const unresolvedCommit = await request(app)
      .post('/api/students/batches/bat_neet27/import/commit')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({ rows: prevRes.body.rows });
    expect(unresolvedCommit.status).toBe(409);

    // Commit with explicit resolutions
    const resolvedRows = prevRes.body.rows.map((r: { rowNumber: number }) => {
      if (r.rowNumber === 3) {
        return { ...r, resolutionAction: 'ENROLL_EXISTING', existingStudentId: rohanId };
      }
      if (r.rowNumber === 4) {
        return { ...r, resolutionAction: 'CREATE_NEW_STUDENT' };
      }
      if (r.rowNumber === 7) {
        return { ...r, resolutionAction: 'SKIP' };
      }
      return r;
    });

    const commitRes = await request(app)
      .post('/api/students/batches/bat_neet27/import/commit')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({ rows: resolvedRows, importIdempotencyKey: 'enr_imp_1' });

    expect(commitRes.status).toBe(201);
    expect(commitRes.body.importedCount).toBe(5);
    expect(commitRes.body.createdNewCount).toBe(4);
    expect(commitRes.body.enrolledExistingCount).toBe(1);
    expect(commitRes.body.skippedCount).toBe(1);

    // Rohan kept same studentCode across neet26 and neet27
    const rohanEnrs = state.enrollments.filter((e) => e.studentId === rohanId);
    expect(rohanEnrs).toHaveLength(2);
    expect(
      commitRes.body.importedStudents.find((s: { id: string }) => s.id === rohanId).studentCode
    ).toBe(rohanCode);

    // Yash & Sara both created separately sharing 9866665544
    expect(state.students.filter((s) => s.mobile === '9866665544')).toHaveLength(2);
    expect(state.students.filter((s) => s.mobile === '9844441111')).toHaveLength(2); // Rohan + Isha only (SkipStudent skipped!)

    // SUPER_ADMIN cross-branch transfer works cleanly
    const superTransfer = await request(app)
      .post(`/api/students/${rohanId}/enrollments`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        targetBatchId: 'bat_chikhli',
        rollNumber: 'C-01',
        totalCourseFees: 45000,
        mode: 'TRANSFER',
        reason: 'Branch transfer approved by Super Admin',
      });
    expect(superTransfer.status).toBe(201);
    expect(superTransfer.body.enrollment.branchId).toBe('br_chikhli');
  });

  it('isolates batch withdrawal and batch archive/restore across active and historical enrollments', async () => {
    const admRes = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        firstName: 'Diya',
        fatherName: 'Kishor',
        surname: 'Patel',
        rollNumber: 'M-01',
        mobile: '9855551234',
        email: 'diya@lakshya.test',
        dob: '2009-07-07',
        gender: 'FEMALE',
        address: 'Unai East',
        admissionDate: '2026-04-01',
        branchId: 'br_unai',
        batchId: 'bat_std10',
        studentType: 'TRAVELLING',
        totalCourseFees: 20000,
      });
    expect(admRes.status).toBe(201);
    const diyaId = admRes.body.id as string;

    const addEnrRes = await request(app)
      .post(`/api/students/${diyaId}/enrollments`)
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        targetBatchId: 'bat_neet27',
        rollNumber: 'M-02',
        totalCourseFees: 55000,
        mode: 'ENROLL_NEW_BATCH',
      });
    expect(addEnrRes.status).toBe(201);

    const std10Enr = state.enrollments.find((e) => e.studentId === diyaId && e.batchId === 'bat_std10')!;
    const neet27Enr = state.enrollments.find((e) => e.studentId === diyaId && e.batchId === 'bat_neet27')!;

    // Withdraw ONLY from bat_std10 while keeping bat_neet27 active
    const withdrawRes = await request(app)
      .post(`/api/academics/batches/bat_std10/students/${diyaId}/withdraw`)
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({ reason: 'Completed Std 10 stream' });
    expect(withdrawRes.status).toBe(200);

    expect(std10Enr.status).toBe(StudentStatus.LEFT);
    expect(std10Enr.isActive).toBe(false);
    expect(neet27Enr.status).toBe(StudentStatus.ACTIVE);
    expect(neet27Enr.isActive).toBe(true);
    expect(state.feeAssignments.find((f) => f.enrollmentId === std10Enr.id)?.status).toBe(FeeStatus.CANCELLED);
    expect(state.feeAssignments.find((f) => f.enrollmentId === neet27Enr.id)?.status).toBe(FeeStatus.PENDING);
    expect(state.students.find((s) => s.id === diyaId)?.status).toBe(StudentStatus.ACTIVE);
    expect(state.users.find((u) => u.email === 'diya@lakshya.test')?.isActive).toBe(true);

    // Archive and restore bat_neet27 without reactivating withdrawn std10 enrollment
    const archBatchRes = await request(app)
      .delete('/api/academics/batches/bat_neet27')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(archBatchRes.status).toBe(200);
    expect(neet27Enr.isArchived).toBe(true);
    expect(std10Enr.isArchived).toBe(false);
    expect(std10Enr.status).toBe(StudentStatus.LEFT);
    expect(state.students.find((s) => s.id === diyaId)?.isArchived).toBe(false);
    expect(state.students.find((s) => s.id === diyaId)?.isActive).toBe(false);
    expect(state.users.find((u) => u.email === 'diya@lakshya.test')?.isActive).toBe(false);

    const restoreBatchRes = await request(app)
      .post('/api/archive/batches/bat_neet27/restore')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(restoreBatchRes.status).toBe(200);
    expect(neet27Enr.isArchived).toBe(false);
    expect(neet27Enr.status).toBe(StudentStatus.ACTIVE);
    expect(std10Enr.status).toBe(StudentStatus.LEFT);
    expect(state.students.find((s) => s.id === diyaId)?.status).toBe(StudentStatus.ACTIVE);
    expect(state.students.find((s) => s.id === diyaId)?.preArchivePortalActive).toBeNull();
    expect(state.users.find((u) => u.email === 'diya@lakshya.test')?.isActive).toBe(true);
  });

  it('handles multi-enrollment deactivation, parent portal collision avoidance, cross-branch filters, and NULL snapshot receipt fallback', async () => {
    // 1) Parent email + shared mobile collision during admission never fails admission or links unrelated portal account
    const parentCollisionAdm = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        firstName: 'Kabir',
        fatherName: 'Manish',
        surname: 'Trivedi',
        rollNumber: 'T-01',
        mobile: '9811110000',
        email: 'kabir.trivedi@lakshya.test',
        parentName: 'Manish Trivedi',
        parentMobile: '9811110000',
        parentEmail: 'parent.manish@lakshya.test',
        dob: '2009-03-11',
        gender: 'MALE',
        address: 'Unai Station',
        admissionDate: '2026-04-05',
        branchId: 'br_unai',
        batchId: 'bat_std10',
        studentType: 'TRAVELLING',
        totalCourseFees: 20000,
      });
    expect(parentCollisionAdm.status).toBe(201);
    const kabirId = parentCollisionAdm.body.id as string;
    const parentUser = state.users.find((u) => u.email === 'parent.manish@lakshya.test');
    expect(parentUser).toBeTruthy();
    expect(parentUser!.mobile).toBeNull(); // mobile already claimed by student portal login

    // Trying to claim an existing STUDENT email as parentEmail does not link Student User to Parent
    const crossEmailCollision = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        firstName: 'Dev',
        fatherName: 'Harish',
        surname: 'Vyas',
        rollNumber: 'T-02',
        mobile: '9811110001',
        email: 'dev.vyas@lakshya.test',
        parentName: 'Harish Vyas',
        parentMobile: '9811110099',
        parentEmail: 'KABIR.TRIVEDI@lakshya.test',
        dob: '2009-04-12',
        gender: 'MALE',
        address: 'Unai Road',
        admissionDate: '2026-04-06',
        branchId: 'br_unai',
        batchId: 'bat_std10',
        studentType: 'TRAVELLING',
        totalCourseFees: 20000,
      });
    expect(crossEmailCollision.status).toBe(201);
    const harishParent = state.parents.find((p) => p.mobile === '9811110099');
    expect(harishParent).toBeTruthy();
    expect(harishParent!.userId).toBeNull();
    expect(
      state.activityLogs.some((l) => l.entityId === crossEmailCollision.body.id)
    ).toBe(true);

    // 2) Multi-enrollment deactivation preserves portal when another operational enrollment remains
    const enrSecond = await request(app)
      .post(`/api/students/${kabirId}/enrollments`)
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        targetBatchId: 'bat_std11',
        rollNumber: 'K-11',
        totalCourseFees: 35000,
        mode: 'ENROLL_NEW_BATCH',
        initialPayment: { amount: 20000, paymentMethod: 'CASH' },
      });
    expect(enrSecond.status).toBe(201);

    const kabirStd10Enr = state.enrollments.find((e) => e.studentId === kabirId && e.batchId === 'bat_std10')!;
    const kabirStd11Enr = state.enrollments.find((e) => e.studentId === kabirId && e.batchId === 'bat_std11')!;

    // Deactivate ONLY bat_std10 enrollment -> portal stays active because bat_std11 is still operational
    const deactOne = await request(app)
      .patch(`/api/students/${kabirId}/deactivate`)
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({ enrollmentId: kabirStd10Enr.id });
    expect(deactOne.status).toBe(200);
    expect(kabirStd10Enr.isActive).toBe(false);
    expect(kabirStd10Enr.status).toBe(StudentStatus.INACTIVE);
    expect(kabirStd11Enr.isActive).toBe(true);
    expect(state.students.find((s) => s.id === kabirId)?.isActive).toBe(true);
    expect(state.users.find((u) => u.email === 'kabir.trivedi@lakshya.test')?.isActive).toBe(true);

    // Deactivate remaining bat_std11 enrollment -> portal disables cleanly
    const deactTwo = await request(app)
      .patch(`/api/students/${kabirId}/deactivate`)
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({ enrollmentId: kabirStd11Enr.id });
    expect(deactTwo.status).toBe(200);
    expect(kabirStd11Enr.isActive).toBe(false);
    expect(state.students.find((s) => s.id === kabirId)?.isActive).toBe(false);
    expect(state.users.find((u) => u.email === 'kabir.trivedi@lakshya.test')?.isActive).toBe(false);

    // Withdraw Dev cleanly before testing global reactivation doesn't affect withdrawn/archived records
    // Archive kabirStd10Enr individually, then reactivate globally -> only non-archived INACTIVE bat_std11 activates
    await request(app)
      .post(`/api/students/${kabirId}/archive`)
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({ enrollmentId: kabirStd10Enr.id, reason: 'Archived past batch' });
    expect(kabirStd10Enr.isArchived).toBe(true);

    const reactivateGlobal = await request(app)
      .patch(`/api/students/${kabirId}/deactivate`)
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(reactivateGlobal.status).toBe(200);
    expect(kabirStd11Enr.isActive).toBe(true);
    expect(kabirStd11Enr.status).toBe(StudentStatus.ACTIVE);
    expect(kabirStd10Enr.isArchived).toBe(true); // never reactivated
    expect(state.users.find((u) => u.email === 'kabir.trivedi@lakshya.test')?.isActive).toBe(true);

    // 3) Cross-branch SUPER_ADMIN query + fee-status filtering excludes archived PENDING ledgers
    const crossBranchEnroll = await request(app)
      .post(`/api/students/${kabirId}/enrollments`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        targetBatchId: 'bat_chikhli',
        rollNumber: 'C-09',
        totalCourseFees: 15000,
        mode: 'ENROLL_NEW_BATCH',
        initialPayment: { amount: 15000, paymentMethod: 'CASH' },
      });
    expect(crossBranchEnroll.status).toBe(201);

    // Explicitly move primary projection to br_chikhli
    const chikhliEnr = state.enrollments.find((e) => e.studentId === kabirId && e.batchId === 'bat_chikhli')!;
    chikhliEnr.isPrimary = true;
    kabirStd11Enr.isPrimary = false;
    state.students.find((s) => s.id === kabirId)!.branchId = 'br_chikhli';
    state.students.find((s) => s.id === kabirId)!.batchId = 'bat_chikhli';

    // Super admin querying Unai branch STILL sees Kabir via active bat_std11 Unai enrollment
    const unaiQuery = await request(app)
      .get('/api/students?branchId=br_unai')
      .set('Authorization', `Bearer ${superToken}`);
    expect(unaiQuery.status).toBe(200);
    expect(unaiQuery.body.data.some((st: { id: string }) => st.id === kabirId)).toBe(true);

    // Fee status PENDING must NOT match Dev's or Kabir's archived bat_std10 ledger when active Chikhli is PAID
    // Make kabirStd11 PAID as well, while archived kabirStd10Fee remains PENDING
    const kabirStd11Fee = state.feeAssignments.find((f) => f.enrollmentId === kabirStd11Enr.id)!;
    const payRem = await request(app)
      .post('/api/payments/record')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        studentId: kabirId,
        feeAssignmentId: kabirStd11Fee.id,
        amount: 15000,
        paymentMethod: 'CASH',
      });
    expect(payRem.status).toBe(201);

    const pendingOnly = await request(app)
      .get('/api/students?status=PENDING')
      .set('Authorization', `Bearer ${superToken}`);
    expect(pendingOnly.status).toBe(200);
    expect(pendingOnly.body.data.some((st: { id: string }) => st.id === kabirId)).toBe(false);

    // 4) Historical NULL studentReferenceSnapshot fallback still resolves original Std 11 batch & roll even after Chikhli primary shift
    const std11Receipt = state.receipts.find((r) => r.enrollmentId === kabirStd11Enr.id)!;
    std11Receipt.studentReferenceSnapshot = null;
    kabirStd11Enr.studentReferenceSnapshot = null;

    const receiptRes = await request(app)
      .get(`/api/receipts/${std11Receipt.id}`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(receiptRes.status).toBe(200);
    expect(receiptRes.body.receipt.rollNumberSnapshot).toBe('K-11');
    expect(receiptRes.body.receipt.studentReference).toContain('K-11');
    expect(receiptRes.body.receipt.studentReference).toContain('STD11-2027');
    expect(receiptRes.body.receipt.studentReference).not.toContain('C-09');

    const profileRes = await request(app)
      .get(`/api/students/${kabirId}`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(profileRes.status).toBe(200);
    const profileStd11Receipt = profileRes.body.receipts.find(
      (r: { id: string }) => r.id === std11Receipt.id
    );
    expect(profileStd11Receipt.studentReference).toBe(receiptRes.body.receipt.studentReference);
  });
});
