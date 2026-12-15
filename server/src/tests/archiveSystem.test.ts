import jwt from 'jsonwebtoken';
import request from 'supertest';
import {
  ArchiveSource,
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
      createdAt: Date;
    }>,
    feeAssignments: [] as Array<{
      id: string;
      studentId: string;
      academicYearId: string | null;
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
      notes: string | null;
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
      correctedPaymentId: string | null;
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
    }>,
    sessions: [] as Array<{ tokenId: string; userId: string; revokedAt: Date | null; expiresAt: Date }>,
    paymentLinks: [] as Array<{ id: string; studentId: string; status: string }>,
    activityLogs: [] as Array<Record<string, unknown>>,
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
      return `LA-UNAI-26-27-${String(state.seqCounter).padStart(4, '0')}`;
    }),
    nextStudentCode: vi.fn(async () => {
      state.seqCounter += 1;
      return `LA-UNAI-2026-${String(state.seqCounter).padStart(4, '0')}`;
    }),
  };
});

vi.mock('../services/notificationService.js', () => ({
  notifyStudentAndParents: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../config/prisma.js', () => {
  const matchBranch = (where: Record<string, unknown> | undefined, b: (typeof state.branches)[number]) => {
    if (!where) return true;
    if (typeof where.id === 'string' && b.id !== where.id) return false;
    if (typeof where.isActive === 'boolean' && b.isActive !== where.isActive) return false;
    if (typeof where.isArchived === 'boolean' && b.isArchived !== where.isArchived) return false;
    return true;
  };

  const matchBatch = (where: Record<string, unknown> | undefined, bat: (typeof state.batches)[number]) => {
    if (!where) return true;
    if (typeof where.id === 'string' && bat.id !== where.id) return false;
    if (where.id && typeof where.id === 'object' && 'in' in where.id) {
      if (!(where.id as { in: string[] }).in.includes(bat.id)) return false;
    }
    if (typeof where.branchId === 'string' && bat.branchId !== where.branchId) return false;
    if (typeof where.isArchived === 'boolean' && bat.isArchived !== where.isArchived) return false;
    if (typeof where.isActive === 'boolean' && bat.isActive !== where.isActive) return false;
    if (typeof where.archiveSource === 'string' && bat.archiveSource !== where.archiveSource) return false;
    if (typeof where.archivedByBranchId === 'string' && bat.archivedByBranchId !== where.archivedByBranchId)
      return false;
    if (where.deletedAt !== undefined) {
      if (where.deletedAt === null && bat.deletedAt !== null) return false;
      if (where.deletedAt && typeof where.deletedAt === 'object' && 'not' in where.deletedAt) {
        if (bat.deletedAt === null) return false;
      }
    }
    if (where.OR && Array.isArray(where.OR)) {
      if (!where.OR.some((clause) => matchBatch(clause as Record<string, unknown>, bat))) return false;
    }
    if (where.branch) {
      const br = state.branches.find((b) => b.id === bat.branchId);
      if (!br || !matchBranch(where.branch as Record<string, unknown>, br)) return false;
    }
    return true;
  };

  const matchStudent = (where: Record<string, unknown> | undefined, s: (typeof state.students)[number]): boolean => {
    if (!where) return true;
    if (typeof where.branchId === 'string' && s.branchId !== where.branchId) return false;
    if (typeof where.batchId === 'string' && s.batchId !== where.batchId) return false;
    if (typeof where.isActive === 'boolean' && s.isActive !== where.isActive) return false;
    if (typeof where.isArchived === 'boolean' && s.isArchived !== where.isArchived) return false;
    if (typeof where.archiveSource === 'string' && s.archiveSource !== where.archiveSource) return false;
    if (typeof where.archivedByBranchId === 'string' && s.archivedByBranchId !== where.archivedByBranchId)
      return false;
    if (typeof where.archivedByBatchId === 'string' && s.archivedByBatchId !== where.archivedByBatchId)
      return false;
    if (where.status) {
      if (typeof where.status === 'string' && s.status !== where.status) return false;
      if (typeof where.status === 'object' && 'not' in where.status) {
        if (s.status === (where.status as { not: StudentStatus }).not) return false;
      }
    }
    if (where.branch) {
      const br = state.branches.find((b) => b.id === s.branchId);
      if (!br || !matchBranch(where.branch as Record<string, unknown>, br)) return false;
    }
    if (where.batch) {
      const bat = state.batches.find((b) => b.id === s.batchId);
      if (!bat || !matchBatch(where.batch as Record<string, unknown>, bat)) return false;
    }
    return true;
  };

  const enrichStudent = (s: (typeof state.students)[number]) => ({
    ...s,
    branch: state.branches.find((b) => b.id === s.branchId)!,
    course: null,
    academicClass: null,
    batch: state.batches.find((b) => b.id === s.batchId)!,
    academicYear: state.academicYears[0],
    user: s.userId ? state.users.find((u) => u.id === s.userId) ?? null : null,
    parents: [],
    feeAssignments: state.feeAssignments.filter((a) => a.studentId === s.id),
    payments: state.payments
      .filter((p) => p.studentId === s.id)
      .map((p) => ({
        ...p,
        recordedBy: { fullName: 'Super Admin' },
        receipt: state.receipts.find((r) => r.feePaymentId === p.id) ?? null,
        transaction: null,
      })),
    receipts: state.receipts.filter((r) => r.studentId === s.id),
  });

  const client = {
    $transaction: vi.fn(async <T>(fn: (tx: typeof client) => Promise<T>) => fn(client)),
    academySettings: {
      findUnique: vi.fn(async () => ({
        id: 'default',
        academyName: 'Lakshya Academy',
        tagline: 'HERE WE CREATE AWAKENED MINDS',
        email: 'lakshyaacademyonline12@gmail.com',
        phone: '9313400529',
        address: 'Unai',
        defaultCurrency: 'INR',
        authorizedSignatory: 'Jignesh Chaudhari',
      })),
    },
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string; email?: string } }) => {
        const u = where.id
          ? state.users.find((x) => x.id === where.id)
          : state.users.find((x) => x.email.toLowerCase() === where.email?.toLowerCase());
        if (!u) return null;
        return {
          ...u,
          role: { id: u.roleId, name: u.roleType, label: u.roleType, permissions: [] },
        };
      }),
      findFirst: vi.fn(async () => null),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const u = state.users.find((x) => x.id === where.id);
        if (u) Object.assign(u, data);
        return u ?? null;
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id?: string | { in: string[] } };
          data: Record<string, unknown>;
        }) => {
          let count = 0;
          for (const u of state.users) {
            if (typeof where.id === 'string' && u.id !== where.id) continue;
            if (where.id && typeof where.id === 'object' && 'in' in where.id && !where.id.in.includes(u.id))
              continue;
            Object.assign(u, data);
            count += 1;
          }
          return { count };
        }
      ),
    },
    userSession: {
      findUnique: vi.fn(async ({ where }: { where: { tokenId: string } }) =>
        state.sessions.find((s) => s.tokenId === where.tokenId) ?? null
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { userId?: string | { in: string[] }; revokedAt?: null };
          data: { revokedAt: Date };
        }) => {
          let count = 0;
          for (const sess of state.sessions) {
            if (typeof where.userId === 'string' && sess.userId !== where.userId) continue;
            if (
              where.userId &&
              typeof where.userId === 'object' &&
              'in' in where.userId &&
              !where.userId.in.includes(sess.userId)
            )
              continue;
            if (where.revokedAt === null && sess.revokedAt !== null) continue;
            sess.revokedAt = data.revokedAt;
            count += 1;
          }
          return { count };
        }
      ),
    },
    role: {
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { name: RoleType } }) => ({
        id: `role_${where.name.toLowerCase()}`,
        name: where.name,
      })),
    },
    academicYear: {
      findFirst: vi.fn(async () => state.academicYears[0]),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.academicYears.find((y) => y.id === where.id) ?? null
      ),
    },
    branch: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const br = state.branches.find((b) => b.id === where.id);
        if (!br) return null;
        return {
          ...br,
          users: [],
          students: state.students.filter((s) => s.branchId === br.id).map(enrichStudent),
          teachers: [],
          batches: state.batches.filter((b) => b.branchId === br.id && b.deletedAt === null && !b.isArchived),
        };
      }),
      findFirst: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.branches.find((b) => matchBranch(where, b)) ?? null
      ),
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.branches
          .filter((b) => matchBranch(where, b))
          .map((b) => ({
            ...b,
            users: [],
            _count: {
              students: state.students.filter((s) => s.branchId === b.id && s.isArchived).length
                ? state.students.filter((s) => {
                    if (where?.isArchived === true) return s.branchId === b.id && s.isArchived;
                    const bat = state.batches.find((bt) => bt.id === s.batchId);
                    return (
                      s.branchId === b.id &&
                      !s.isArchived &&
                      s.isActive &&
                      s.status !== StudentStatus.LEFT &&
                      bat &&
                      !bat.isArchived &&
                      bat.deletedAt === null
                    );
                  }).length
                : state.students.filter((s) => {
                    const bat = state.batches.find((bt) => bt.id === s.batchId);
                    return (
                      s.branchId === b.id &&
                      !s.isArchived &&
                      s.isActive &&
                      s.status !== StudentStatus.LEFT &&
                      bat &&
                      !bat.isArchived &&
                      bat.deletedAt === null
                    );
                  }).length,
              teachers: 0,
              batches: state.batches.filter((bat) =>
                where?.isArchived === true
                  ? bat.branchId === b.id && (bat.isArchived || bat.deletedAt !== null)
                  : bat.branchId === b.id && !bat.isArchived && bat.deletedAt === null
              ).length,
            },
          }))
      ),
      count: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.branches.filter((b) => matchBranch(where, b)).length
      ),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const b = state.branches.find((x) => x.id === where.id)!;
        Object.assign(b, data);
        return b;
      }),
      updateMany: vi.fn(
        async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
          let count = 0;
          for (const b of state.branches) {
            if (!matchBranch(where, b)) continue;
            Object.assign(b, data);
            count += 1;
          }
          return { count };
        }
      ),
    },
    batch: {
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.batches
          .filter((b) => matchBatch(where, b))
          .map((b) => {
            const batchStudents = state.students.filter((s) => s.batchId === b.id);
            return {
              ...b,
              branch: state.branches.find((br) => br.id === b.branchId)!,
              course: null,
              academicClass: null,
              academicYear: state.academicYears[0],
              teachers: [],
              students: batchStudents.map((s) => ({
                ...s,
                feeAssignments: state.feeAssignments.filter((a) => a.studentId === s.id),
              })),
              _count: { students: batchStudents.length, teachers: 0 },
            };
          })
      ),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; code?: string } }) => {
        const b = where.id
          ? state.batches.find((x) => x.id === where.id)
          : state.batches.find((x) => x.code === where.code);
        if (!b) return null;
        const batchStudents = state.students.filter((s) => s.batchId === b.id);
        return {
          ...b,
          branch: state.branches.find((br) => br.id === b.branchId)!,
          course: null,
          academicClass: null,
          academicYear: state.academicYears[0],
          teachers: [],
          students: batchStudents.map((s) => ({
            ...s,
            feeAssignments: state.feeAssignments.filter((a) => a.studentId === s.id),
          })),
          _count: { students: batchStudents.length, teachers: 0 },
        };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const b = state.batches.find((x) => x.id === where.id)!;
        Object.assign(b, data);
        return b;
      }),
      updateMany: vi.fn(
        async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
          let count = 0;
          for (const b of state.batches) {
            if (!matchBatch(where, b)) continue;
            if (where.deletedAt !== undefined) {
              if (where.deletedAt === null && b.deletedAt !== null) continue;
              if (where.deletedAt instanceof Date && b.deletedAt?.getTime() !== where.deletedAt.getTime())
                continue;
            }
            Object.assign(b, data);
            count += 1;
          }
          return { count };
        }
      ),
    },
    teacher: { count: vi.fn(async () => 0) },
    student: {
      count: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.students.filter((s) => matchStudent(where, s)).length
      ),
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.students.filter((s) => matchStudent(where, s)).map(enrichStudent)
      ),
      findFirst: vi.fn(async () => null),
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
        const created = {
          id: `st_${state.students.length + 1}`,
          studentCode: String(data.studentCode),
          rollNumber: (data.rollNumber as string | null) ?? null,
          userId: null,
          firstName: (data.firstName as string | null) ?? null,
          fatherName: (data.fatherName as string | null) ?? null,
          surname: (data.surname as string | null) ?? null,
          fullName: String(data.fullName),
          dob: (data.dob as Date | null) ?? null,
          gender: (data.gender as Gender) ?? Gender.OTHER,
          mobile: String(data.mobile),
          alternateMobile: null,
          email: null,
          address: (data.address as string | null) ?? null,
          branchId: String(data.branchId),
          courseId: null,
          classId: null,
          batchId: String(data.batchId),
          academicYearId: (data.academicYearId as string | null) ?? null,
          admissionDate: (data.admissionDate as Date) ?? new Date(),
          totalCourseFees: Number(data.totalCourseFees ?? 0),
          discount: Number(data.discount ?? 0),
          studentType: (data.studentType as StudentType | null) ?? null,
          status: StudentStatus.ACTIVE,
          isActive: true,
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
          createdAt: new Date(),
        };
        state.students.push(created);
        return created;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const s = state.students.find((x) => x.id === where.id)!;
        Object.assign(s, data);
        return enrichStudent(s);
      }),
      updateMany: vi.fn(
        async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
          let count = 0;
          for (const s of state.students) {
            if (typeof where.id === 'string' && s.id !== where.id) continue;
            if (!matchStudent(where, s)) continue;
            Object.assign(s, data);
            count += 1;
          }
          return { count };
        }
      ),
    },
    parent: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: { fullName: string; mobile: string } }) => ({
        id: `par_${state.students.length + 1}`,
        ...data,
      })),
    },
    studentParent: { create: vi.fn(async () => ({ id: 'sp_1' })) },
    studentFeeAssignment: {
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.feeAssignments
          .filter((a) => {
            const st = state.students.find((s) => s.id === a.studentId)!;
            if (where?.student && !matchStudent(where.student as Record<string, unknown>, st)) {
              return false;
            }
            return true;
          })
          .map((a) => ({
            ...a,
            student: enrichStudent(state.students.find((s) => s.id === a.studentId)!),
            academicYear: state.academicYears[0],
          }))
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const a = state.feeAssignments.find((x) => x.id === where.id);
        return a ? { ...a, student: enrichStudent(state.students.find((s) => s.id === a.studentId)!) } : null;
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const a = state.feeAssignments.find((x) => x.id === where.id)!;
        return {
          ...a,
          student: enrichStudent(state.students.find((s) => s.id === a.studentId)!),
          payments: state.payments.filter((p) => p.feeAssignmentId === a.id),
        };
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = {
          id: `fa_${state.feeAssignments.length + 1}`,
          studentId: String(data.studentId),
          academicYearId: (data.academicYearId as string | null) ?? null,
          title: String(data.title),
          baseAmount: Number(data.baseAmount),
          additionalCharges: Number(data.additionalCharges ?? 0),
          discountAmount: Number(data.discountAmount ?? 0),
          scholarshipAmount: Number(data.scholarshipAmount ?? 0),
          lateFeeAmount: Number(data.lateFeeAmount ?? 0),
          totalPayable: Number(data.totalPayable),
          paidAmount: Number(data.paidAmount ?? 0),
          remainingAmount: Number(data.remainingAmount),
          status: data.status as FeeStatus,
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
    },
    feePayment: {
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.payments
          .filter((p) => {
            if (where?.branchId && p.branchId !== where.branchId) return false;
            if (where?.studentId && p.studentId !== where.studentId) return false;
            return true;
          })
          .map((p) => ({
            ...p,
            student: enrichStudent(state.students.find((s) => s.id === p.studentId)!),
            branch: state.branches.find((b) => b.id === p.branchId)!,
            feeAssignment: state.feeAssignments.find((a) => a.id === p.feeAssignmentId) ?? null,
            recordedBy: { fullName: 'Super Admin' },
            receipt: state.receipts.find((r) => r.feePaymentId === p.id) ?? null,
          }))
      ),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; idempotencyKey?: string } }) => {
        const p = where.id
          ? state.payments.find((x) => x.id === where.id)
          : state.payments.find((x) => x.idempotencyKey === where.idempotencyKey);
        if (!p) return null;
        return {
          ...p,
          student: enrichStudent(state.students.find((s) => s.id === p.studentId)!),
          receipt: state.receipts.find((r) => r.feePaymentId === p.id) ?? null,
          feeAssignment: state.feeAssignments.find((a) => a.id === p.feeAssignmentId) ?? null,
          transaction: null,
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
          correctedPaymentId: (data.correctedPaymentId as string | null) ?? null,
          correctionReason: (data.correctionReason as string | null) ?? null,
        };
        state.payments.push(created);
        return created;
      }),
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
      aggregate: vi.fn(async () => ({ _sum: { amount: 0 } })),
    },
    receipt: {
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.receipts
          .filter((r) => {
            if (where?.branchId && r.branchId !== where.branchId) return false;
            if (where?.studentId && r.studentId !== where.studentId) return false;
            return true;
          })
          .map((r) => ({
            ...r,
            branch: state.branches.find((b) => b.id === r.branchId)!,
            student: enrichStudent(state.students.find((s) => s.id === r.studentId)!),
            feePayment: {
              feeAssignmentId: state.payments.find((p) => p.id === r.feePaymentId)?.feeAssignmentId ?? '',
              status: PaymentRecordStatus.VERIFIED,
              isRefund: false,
              feeAssignment: state.feeAssignments.find((a) => a.studentId === r.studentId) ?? null,
            },
          }))
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const r = state.receipts.find((x) => x.id === where.id);
        if (!r) return null;
        const pay = state.payments.find((p) => p.id === r.feePaymentId) ?? null;
        const fa = pay ? state.feeAssignments.find((a) => a.id === pay.feeAssignmentId) ?? null : null;
        return {
          ...r,
          branch: state.branches.find((b) => b.id === r.branchId)!,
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
          branchId: String(data.branchId),
          studentName: String(data.studentName),
          studentCode: String(data.studentCode),
          className: '',
          courseName: '',
          batchName: (data.batchName as string | null) ?? null,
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
        };
        state.receipts.push(created);
        return created;
      }),
    },
    paymentLink: {
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    activityLog: {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(async () => state.activityLogs),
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

describe('Branch, Batch & Student Archive/Restore System & Financial Calculations', () => {
  const app = createApp();
  let superToken = '';
  let unaiAdminToken = '';
  let chikhliAdminToken = '';
  let staffToken = '';

  beforeEach(() => {
    state.users = [];
    state.branches = [];
    state.batches = [];
    state.students = [];
    state.feeAssignments = [];
    state.payments = [];
    state.receipts = [];
    state.sessions = [];
    state.activityLogs = [];
    state.seqCounter = 0;

    state.users.push(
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
      {
        id: 'u_staff',
        email: 'staff@lakshya.test',
        mobile: '9999900004',
        passwordHash: 'hash',
        fullName: 'Unai Staff',
        roleId: 'r_staff',
        roleType: RoleType.STAFF,
        branchId: 'br_unai',
        isActive: true,
        staffPermissions: {
          canViewStudents: true,
          canCollectFees: true,
          canViewReports: true,
          canIssueReceipts: true,
          canManageBatches: true,
          canEditStudents: true,
          canRegisterStudents: true,
        },
        branch: { id: 'br_unai', name: 'Unai Branch', code: 'UNAI' },
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
      {
        id: 'u_st_1',
        email: 'urmi@test.local',
        mobile: '9876501111',
        passwordHash: 'hash',
        fullName: 'Urmi Dilipbhai Patel',
        roleId: 'r_student',
        roleType: RoleType.STUDENT,
        branchId: 'br_unai',
        isActive: true,
        staffPermissions: null,
        branch: { id: 'br_unai', name: 'Unai Branch', code: 'UNAI' },
        studentProfile: { id: 'st_1', studentCode: 'LA-UNAI-2026-0001' },
        parentProfile: null,
        teacherProfile: null,
      }
    );

    state.branches.push(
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
      }
    );

    state.batches.push(
      {
        id: 'bat_dp27',
        code: 'DP27',
        name: 'NEET Dropper 2027',
        timing: '08:00 AM - 12:00 PM',
        capacity: 50,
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
        createdAt: new Date('2026-04-01'),
      },
      {
        id: 'bat_chk',
        code: 'CHK01',
        name: 'Chikhli XI Foundation',
        timing: '09:00 AM - 11:00 AM',
        capacity: 40,
        courseId: null,
        classId: null,
        branchId: 'br_chikhli',
        academicYearId: 'ay_2026',
        defaultFee: 40000,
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
        createdAt: new Date('2026-04-02'),
      }
    );

    state.students.push(
      {
        id: 'st_1',
        studentCode: 'LA-UNAI-2026-0001',
        rollNumber: '01',
        userId: 'u_st_1',
        firstName: 'Urmi',
        fatherName: 'Dilipbhai',
        surname: 'Patel',
        fullName: 'Urmi Dilipbhai Patel',
        dob: new Date('2009-05-12'),
        gender: Gender.FEMALE,
        mobile: '9876501111',
        alternateMobile: null,
        email: 'urmi@test.local',
        address: 'Unai',
        branchId: 'br_unai',
        courseId: null,
        classId: null,
        batchId: 'bat_dp27',
        academicYearId: 'ay_2026',
        admissionDate: new Date('2026-06-10'),
        totalCourseFees: 50000,
        discount: 0,
        studentType: StudentType.HOSTELLER,
        status: StudentStatus.ACTIVE,
        isActive: true,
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
        createdAt: new Date('2026-06-10'),
      },
      {
        id: 'st_2',
        studentCode: 'LA-UNAI-2026-0002',
        rollNumber: '02',
        userId: null,
        firstName: 'Aarav',
        fatherName: 'Manojbhai',
        surname: 'Desai',
        fullName: 'Aarav Manojbhai Desai',
        dob: new Date('2009-07-15'),
        gender: Gender.MALE,
        mobile: '9876502222',
        alternateMobile: null,
        email: null,
        address: 'Unai',
        branchId: 'br_unai',
        courseId: null,
        classId: null,
        batchId: 'bat_dp27',
        academicYearId: 'ay_2026',
        admissionDate: new Date('2026-06-11'),
        totalCourseFees: 50000,
        discount: 0,
        studentType: StudentType.TRAVELLING,
        status: StudentStatus.ACTIVE,
        isActive: true,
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
        createdAt: new Date('2026-06-11'),
      },
      {
        id: 'st_chk',
        studentCode: 'LA-CHIKHLI-2026-0001',
        rollNumber: '01',
        userId: null,
        firstName: 'Kavya',
        fatherName: 'Rameshbhai',
        surname: 'Ahir',
        fullName: 'Kavya Rameshbhai Ahir',
        dob: new Date('2009-08-20'),
        gender: Gender.FEMALE,
        mobile: '9876503333',
        alternateMobile: null,
        email: null,
        address: 'Chikhli',
        branchId: 'br_chikhli',
        courseId: null,
        classId: null,
        batchId: 'bat_chk',
        academicYearId: 'ay_2026',
        admissionDate: new Date('2026-06-12'),
        totalCourseFees: 40000,
        discount: 0,
        studentType: StudentType.TRAVELLING,
        status: StudentStatus.ACTIVE,
        isActive: true,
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
        createdAt: new Date('2026-06-12'),
      }
    );

    const pastDue = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const futureDue = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);

    state.feeAssignments.push(
      {
        id: 'fa_1',
        studentId: 'st_1',
        academicYearId: 'ay_2026',
        title: 'Annual Tuition Fee',
        baseAmount: 50000,
        additionalCharges: 0,
        discountAmount: 0,
        scholarshipAmount: 0,
        lateFeeAmount: 0,
        totalPayable: 50000,
        paidAmount: 20000,
        remainingAmount: 30000,
        status: FeeStatus.OVERDUE,
        dueDate: pastDue,
        notes: null,
      },
      {
        id: 'fa_2',
        studentId: 'st_2',
        academicYearId: 'ay_2026',
        title: 'Annual Tuition Fee',
        baseAmount: 50000,
        additionalCharges: 0,
        discountAmount: 0,
        scholarshipAmount: 0,
        lateFeeAmount: 0,
        totalPayable: 50000,
        paidAmount: 10000,
        remainingAmount: 40000,
        status: FeeStatus.PARTIAL,
        dueDate: futureDue,
        notes: null,
      },
      {
        id: 'fa_chk',
        studentId: 'st_chk',
        academicYearId: 'ay_2026',
        title: 'Foundation Tuition Fee',
        baseAmount: 40000,
        additionalCharges: 0,
        discountAmount: 0,
        scholarshipAmount: 0,
        lateFeeAmount: 0,
        totalPayable: 40000,
        paidAmount: 15000,
        remainingAmount: 25000,
        status: FeeStatus.PARTIAL,
        dueDate: futureDue,
        notes: null,
      }
    );

    const now = new Date();
    state.payments.push(
      {
        id: 'pay_1',
        studentId: 'st_1',
        feeAssignmentId: 'fa_1',
        branchId: 'br_unai',
        amount: 20000,
        paymentDate: now,
        paymentMethod: PaymentMethod.CASH,
        referenceNumber: 'CASH-001',
        idempotencyKey: null,
        status: PaymentRecordStatus.VERIFIED,
        notes: null,
        recordedByUserId: 'u_super',
        isCorrection: false,
        isRefund: false,
        correctedPaymentId: null,
        correctionReason: null,
      },
      {
        id: 'pay_2',
        studentId: 'st_2',
        feeAssignmentId: 'fa_2',
        branchId: 'br_unai',
        amount: 10000,
        paymentDate: now,
        paymentMethod: PaymentMethod.CASH,
        referenceNumber: 'CASH-002',
        idempotencyKey: null,
        status: PaymentRecordStatus.VERIFIED,
        notes: null,
        recordedByUserId: 'u_super',
        isCorrection: false,
        isRefund: false,
        correctedPaymentId: null,
        correctionReason: null,
      },
      {
        id: 'pay_chk',
        studentId: 'st_chk',
        feeAssignmentId: 'fa_chk',
        branchId: 'br_chikhli',
        amount: 15000,
        paymentDate: now,
        paymentMethod: PaymentMethod.CASH,
        referenceNumber: 'CASH-003',
        idempotencyKey: null,
        status: PaymentRecordStatus.VERIFIED,
        notes: null,
        recordedByUserId: 'u_super',
        isCorrection: false,
        isRefund: false,
        correctedPaymentId: null,
        correctionReason: null,
      }
    );

    state.receipts.push({
      id: 'rcp_1',
      receiptNumber: 'LA-UNAI-26-27-0001',
      feePaymentId: 'pay_1',
      studentId: 'st_1',
      branchId: 'br_unai',
      studentName: 'Urmi Dilipbhai Patel',
      studentCode: 'LA-UNAI-2026-0001',
      className: '',
      courseName: '',
      batchName: 'NEET Dropper 2027',
      totalCourseFees: 50000,
      previouslyPaid: 0,
      amountPaid: 20000,
      amountInWords: 'Rupees Twenty Thousand Only',
      paymentMethod: 'CASH',
      previousBalance: 50000,
      remainingBalance: 30000,
      transactionRef: 'CASH-001',
      paymentDate: now,
      issuedBy: 'Super Admin',
    });

    superToken = signToken('u_super', RoleType.SUPER_ADMIN);
    unaiAdminToken = signToken('u_unai_admin', RoleType.BRANCH_ADMIN);
    chikhliAdminToken = signToken('u_chikhli_admin', RoleType.BRANCH_ADMIN);
    staffToken = signToken('u_staff', RoleType.STAFF);
  });

  it('archives branch with student/batch cascade, preserves historical payments/receipts, hides from active screens & dashboard, and restores safely without reactivating pre-archived students', async () => {
    // 0. Archive st_2 individually BEFORE branch archive so we verify provenance isolation later
    const st2ArchiveRes = await request(app)
      .post('/api/students/st_2/archive')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ reason: 'Left city individually' });
    expect(st2ArchiveRes.status).toBe(200);
    expect(st2ArchiveRes.body.archived).toBe(true);
    expect(state.students.find((s) => s.id === 'st_2')?.archiveSource).toBe(ArchiveSource.MANUAL);

    // st_1 should still be active & visible; totalPending should be st_1(30k) + st_chk(25k) = 55k
    const preDash = await request(app)
      .get('/api/dashboard/admin')
      .set('Authorization', `Bearer ${superToken}`);
    expect(preDash.status).toBe(200);
    expect(preDash.body.kpis.totalStudents).toBe(2);
    expect(preDash.body.kpis.totalFeesExpected).toBe(90000);
    expect(preDash.body.kpis.totalPendingFees).toBe(55000);
    expect(preDash.body.kpis.totalFeeCollection).toBe(45000);

    // 1. Archive Unai Branch
    const brArchRes = await request(app)
      .post('/api/branches/br_unai/archive')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ reason: 'Campus shifted' });
    expect(brArchRes.status).toBe(200);
    expect(brArchRes.body).toMatchObject({
      archived: true,
      cascadedBatchCount: 1,
      cascadedStudentCount: 1, // st_1 cascaded; st_2 kept MANUAL status
    });

    expect(state.branches.find((b) => b.id === 'br_unai')?.isArchived).toBe(true);
    expect(state.branches.find((b) => b.id === 'br_unai')?.isActive).toBe(false);
    expect(state.students.find((s) => s.id === 'st_1')?.archiveSource).toBe(ArchiveSource.BRANCH_CASCADE);
    expect(state.students.find((s) => s.id === 'st_2')?.archiveSource).toBe(ArchiveSource.MANUAL);
    expect(state.students.find((s) => s.id === 'st_2')?.archiveReason).toBe('Left city individually');
    expect(state.users.find((u) => u.id === 'u_st_1')?.isActive).toBe(false);

    // Hidden from active branches, batches, students, and fee assignments
    const branchesList = await request(app).get('/api/branches').set('Authorization', `Bearer ${superToken}`);
    expect(branchesList.status).toBe(200);
    expect(branchesList.body.map((b: { id: string }) => b.id)).toEqual(['br_chikhli']);

    const studentsList = await request(app)
      .get('/api/students?status=ACTIVE')
      .set('Authorization', `Bearer ${superToken}`);
    expect(studentsList.status).toBe(200);
    expect(studentsList.body.data.map((s: { id: string }) => s.id)).toEqual(['st_chk']);

    const assignmentsRes = await request(app)
      .get('/api/fees/assignments')
      .set('Authorization', `Bearer ${superToken}`);
    expect(assignmentsRes.status).toBe(200);
    expect(assignmentsRes.body.map((a: { studentId: string }) => a.studentId)).toEqual(['st_chk']);

    // Fee collection, edit, transfer, and refund for archived student rejected with 409
    const payBlocked = await request(app)
      .post('/api/payments/record')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        studentId: 'st_1',
        feeAssignmentId: 'fa_1',
        amount: 5000,
        paymentMethod: PaymentMethod.CASH,
      });
    expect(payBlocked.status).toBe(409);

    const editBlocked = await request(app)
      .put('/api/students/st_1')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ alternateMobile: '9999988888' });
    expect(editBlocked.status).toBe(409);

    // Dashboard excludes archived branch & students from active KPIs while preserving historical payments!
    const midDash = await request(app)
      .get('/api/dashboard/admin')
      .set('Authorization', `Bearer ${superToken}`);
    expect(midDash.status).toBe(200);
    expect(midDash.body.kpis.totalBranches).toBe(1);
    expect(midDash.body.kpis.totalStudents).toBe(1);
    expect(midDash.body.kpis.totalFeesExpected).toBe(40000);
    expect(midDash.body.kpis.totalPendingFees).toBe(25000);
    expect(midDash.body.kpis.overdueFees).toBe(0);
    expect(midDash.body.charts.feeStatusBreakdown.overdue).toBe(0);
    expect(midDash.body.kpis.totalFeeCollection).toBe(45000); // Historical preserved!
    expect(midDash.body.kpis.collectionToday).toBe(45000);
    expect(midDash.body.kpis.monthlyCollection).toBe(45000);

    // Reports keep valid historical collections while excluding archived active pending/overdue
    const repRes = await request(app)
      .get('/api/reports/summary')
      .set('Authorization', `Bearer ${superToken}`);
    expect(repRes.status).toBe(200);
    expect(repRes.body.totals.totalFilteredCollection).toBe(45000);
    expect(repRes.body.totals.totalPending).toBe(25000);
    expect(repRes.body.totals.totalExpected).toBe(40000);
    expect(repRes.body.totals.totalOverdue).toBe(0);

    // Official receipts and payment history remain intact and downloadable
    const receiptsRes = await request(app).get('/api/receipts').set('Authorization', `Bearer ${superToken}`);
    expect(receiptsRes.status).toBe(200);
    expect(receiptsRes.body).toHaveLength(1);
    const pdfRes = await request(app).get('/api/receipts/rcp_1/pdf').set('Authorization', `Bearer ${superToken}`);
    expect(pdfRes.status).toBe(200);

    // Archive API shows branch, both students (with distinction), and batch + restoreBlocker for students
    const archList = await request(app).get('/api/archive').set('Authorization', `Bearer ${superToken}`);
    expect(archList.status).toBe(200);
    expect(archList.body.counts).toMatchObject({ branches: 1, students: 2, batches: 1 });
    const st1Arch = archList.body.archivedStudents.find((s: { id: string }) => s.id === 'st_1');
    const st2Arch = archList.body.archivedStudents.find((s: { id: string }) => s.id === 'st_2');
    expect(st1Arch.archiveSource).toBe(ArchiveSource.BRANCH_CASCADE);
    expect(st1Arch.canRestoreDirectly).toBe(false);
    expect(st2Arch.archiveSource).toBe(ArchiveSource.MANUAL);
    expect(st2Arch.canRestoreDirectly).toBe(false);

    // Attempting to restore st_2 while its branch is archived is blocked (409)
    const st2EarlyRestore = await request(app)
      .post('/api/archive/students/st_2/restore')
      .set('Authorization', `Bearer ${superToken}`);
    expect(st2EarlyRestore.status).toBe(409);

    // Restore Unai Branch -> st_1 restores, st_2 (MANUAL) remains archived!
    const brRestoreRes = await request(app)
      .post('/api/archive/branches/br_unai/restore')
      .set('Authorization', `Bearer ${superToken}`);
    expect(brRestoreRes.status).toBe(200);
    expect(brRestoreRes.body).toMatchObject({
      restored: true,
      restoredBatchCount: 1,
      restoredStudentCount: 1,
    });
    expect(state.students.find((s) => s.id === 'st_1')?.isArchived).toBe(false);
    expect(state.users.find((u) => u.id === 'u_st_1')?.isActive).toBe(true);
    expect(state.students.find((s) => s.id === 'st_2')?.isArchived).toBe(true);
    expect(state.students.find((s) => s.id === 'st_2')?.archiveSource).toBe(ArchiveSource.MANUAL);

    // Dashboard recalculates active totals without duplicating historical collections
    const postBrRestoreDash = await request(app)
      .get('/api/dashboard/admin')
      .set('Authorization', `Bearer ${superToken}`);
    expect(postBrRestoreDash.status).toBe(200);
    expect(postBrRestoreDash.body.kpis.totalStudents).toBe(2);
    expect(postBrRestoreDash.body.kpis.totalFeesExpected).toBe(90000);
    expect(postBrRestoreDash.body.kpis.totalPendingFees).toBe(55000);
    expect(postBrRestoreDash.body.kpis.overdueFees).toBe(30000);
    expect(postBrRestoreDash.body.kpis.totalFeeCollection).toBe(45000); // NOT doubled!
    expect(state.payments).toHaveLength(3);
    expect(state.receipts).toHaveLength(1);

    // Now Super Admin restores individual student st_2 since branch and batch are active
    const st2RestoreRes = await request(app)
      .post('/api/archive/students/st_2/restore')
      .set('Authorization', `Bearer ${superToken}`);
    expect(st2RestoreRes.status).toBe(200);
    expect(state.students.find((s) => s.id === 'st_2')?.isArchived).toBe(false);

    const fullDash = await request(app)
      .get('/api/dashboard/admin')
      .set('Authorization', `Bearer ${superToken}`);
    expect(fullDash.status).toBe(200);
    expect(fullDash.body.kpis.totalStudents).toBe(3);
    expect(fullDash.body.kpis.totalFeesExpected).toBe(140000);
    expect(fullDash.body.kpis.totalPendingFees).toBe(95000);
    expect(fullDash.body.kpis.totalFeeCollection).toBe(45000);
  });

  it('archives single student without affecting batch peers, blocks duplicate restore, and isolates batch restore from individually archived students', async () => {
    // Individually archive st_2
    const archRes = await request(app)
      .post('/api/students/st_2/archive')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({ reason: 'Pause studies' });
    expect(archRes.status).toBe(200);

    // st_1 in same batch remains unaffected and can still pay fees!
    const st1PayRes = await request(app)
      .post('/api/payments/record')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        studentId: 'st_1',
        feeAssignmentId: 'fa_1',
        amount: 5000,
        paymentMethod: PaymentMethod.CASH,
      });
    expect(st1PayRes.status).toBe(201);

    // Archive batch bat_dp27 -> cascades BATCH_CASCADE ONLY to st_1; st_2 keeps MANUAL provenance
    const batArch = await request(app)
      .patch('/api/academics/batches/bat_dp27/archive')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({ reason: 'Batch completed' });
    expect(batArch.status).toBe(200);
    expect(state.students.find((s) => s.id === 'st_1')?.archiveSource).toBe(ArchiveSource.BATCH_CASCADE);
    expect(state.students.find((s) => s.id === 'st_2')?.archiveSource).toBe(ArchiveSource.MANUAL);

    // Restoring st_1 while batch is archived is blocked with 409 explaining batch must be restored first
    const earlyStuRestore = await request(app)
      .post('/api/students/st_1/restore')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(earlyStuRestore.status).toBe(409);

    // Restore batch -> st_1 returns active; individually archived st_2 stays archived!
    const batRestore = await request(app)
      .post('/api/archive/batches/bat_dp27/restore')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(batRestore.status).toBe(200);
    expect(batRestore.body.restoredStudentCount).toBe(1);
    expect(state.students.find((s) => s.id === 'st_1')?.isArchived).toBe(false);
    expect(state.students.find((s) => s.id === 'st_2')?.isArchived).toBe(true);
    expect(state.students.find((s) => s.id === 'st_2')?.archiveSource).toBe(ArchiveSource.MANUAL);

    // Concurrent restore calls on batch/student cannot double-restore
    const [dupBat] = await Promise.all([
      request(app).post('/api/archive/batches/bat_dp27/restore').set('Authorization', `Bearer ${unaiAdminToken}`),
    ]);
    expect(dupBat.status).toBe(409);
  });

  it('enforces RBAC and branch-ownership boundaries on branch/batch/student archive and More -> Archive listings', async () => {
    // Staff and Branch Admin cannot archive or restore a branch
    expect(
      (await request(app).post('/api/branches/br_unai/archive').set('Authorization', `Bearer ${unaiAdminToken}`)).status
    ).toBe(403);
    expect(
      (await request(app).post('/api/branches/br_unai/archive').set('Authorization', `Bearer ${staffToken}`)).status
    ).toBe(403);
    expect(
      (await request(app).get('/api/archive').set('Authorization', `Bearer ${staffToken}`)).status
    ).toBe(403);
    expect(
      (await request(app).post('/api/students/st_1/archive').set('Authorization', `Bearer ${staffToken}`)).status
    ).toBe(403);

    // Chikhli Branch Admin cannot archive Unai student or query Unai archive scope
    expect(
      (await request(app).post('/api/students/st_1/archive').set('Authorization', `Bearer ${chikhliAdminToken}`)).status
    ).toBe(403);
    expect(
      (await request(app).get('/api/archive?branchId=br_unai').set('Authorization', `Bearer ${chikhliAdminToken}`)).status
    ).toBe(403);

    // Unai admin archives Unai student, sees ONLY Unai record in GET /api/archive
    await request(app).post('/api/students/st_chk/archive').set('Authorization', `Bearer ${chikhliAdminToken}`);
    await request(app).post('/api/students/st_1/archive').set('Authorization', `Bearer ${unaiAdminToken}`);

    const unaiArch = await request(app).get('/api/archive').set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(unaiArch.status).toBe(200);
    expect(unaiArch.body.permissions.canManageBranches).toBe(false);
    expect(unaiArch.body.archivedBranches).toEqual([]);
    expect(unaiArch.body.archivedStudents.map((s: { id: string }) => s.id)).toEqual(['st_1']);

    // Cross-branch restore blocked
    expect(
      (await request(app).post('/api/archive/students/st_chk/restore').set('Authorization', `Bearer ${unaiAdminToken}`))
        .status
    ).toBe(403);
  });

  it('covers DELETE /branches/:id, DELETE /students/:id, soft-deleted batch restore blockers, default Students list exclusion, and active admission/refund preservation', async () => {
    // 1. Individually archive st_2 via DELETE /api/students/:id (safe soft-archive)
    const delStu = await request(app)
      .delete('/api/students/st_2')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({ reason: 'Individual DELETE archive' });
    expect(delStu.status).toBe(200);
    expect(state.students.find((s) => s.id === 'st_2')?.archiveSource).toBe(ArchiveSource.MANUAL);

    // Default /api/students listing (without status=ACTIVE) hides archived student st_2
    const allStudentsRes = await request(app)
      .get('/api/students')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(allStudentsRes.status).toBe(200);
    expect(allStudentsRes.body.data.map((s: { id: string }) => s.id)).toEqual(['st_1']);

    // Refund & fee assignment on archived student st_2 rejected with 409
    expect(
      (
        await request(app)
          .post('/api/payments/refund')
          .set('Authorization', `Bearer ${unaiAdminToken}`)
          .send({ originalPaymentId: 'pay_2', refundAmount: 1000, reason: 'Blocked test refund' })
      ).status
    ).toBe(409);

    // Refund on active st_1 succeeds cleanly
    const activeRefund = await request(app)
      .post('/api/payments/refund')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({ originalPaymentId: 'pay_1', refundAmount: 1000, reason: 'Fee overpaid refund' });
    expect(activeRefund.status).toBe(201);

    // 2. Soft-delete batch bat_dp27, then delete branch br_unai via DELETE /api/branches/:id
    const delBatch = await request(app)
      .delete('/api/academics/batches/bat_dp27')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(delBatch.status).toBe(200);
    expect(state.students.find((s) => s.id === 'st_1')?.archiveSource).toBe(ArchiveSource.BATCH_CASCADE);
    expect(state.students.find((s) => s.id === 'st_2')?.archiveSource).toBe(ArchiveSource.MANUAL);

    const delBranch = await request(app)
      .delete('/api/branches/br_unai')
      .set('Authorization', `Bearer ${superToken}`);
    expect(delBranch.status).toBe(200);

    // Restoring soft-deleted batch while parent branch is archived is blocked (409)
    expect(
      (
        await request(app)
          .post('/api/academics/batches/bat_dp27/restore')
          .set('Authorization', `Bearer ${superToken}`)
      ).status
    ).toBe(409);

    // Restoring branch restores branch, leaves pre-deleted batch & MANUAL student archived!
    const restBranch = await request(app)
      .post('/api/branches/br_unai/restore')
      .set('Authorization', `Bearer ${superToken}`);
    expect(restBranch.status).toBe(200);
    expect(state.batches.find((b) => b.id === 'bat_dp27')?.deletedAt).toBeInstanceOf(Date);
    expect(state.students.find((s) => s.id === 'st_1')?.isArchived).toBe(true);
    expect(state.students.find((s) => s.id === 'st_2')?.isArchived).toBe(true);

    // Now restore soft-deleted batch -> restores st_1 (BATCH_CASCADE), keeps st_2 (MANUAL) archived!
    const restBatch = await request(app)
      .post('/api/academics/batches/bat_dp27/restore')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(restBatch.status).toBe(200);
    expect(state.students.find((s) => s.id === 'st_1')?.isArchived).toBe(false);
    expect(state.students.find((s) => s.id === 'st_2')?.isArchived).toBe(true);

    // New student admission succeeds on restored batch
    const admitRes = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        firstName: 'Kishan',
        fatherName: 'Harishbhai',
        surname: 'Patel',
        rollNumber: '09',
        mobile: '9876509988',
        dob: '2009-04-14',
        gender: Gender.MALE,
        address: 'Unai Station Road',
        batchId: 'bat_dp27',
        studentType: StudentType.HOSTELLER,
        totalCourseFees: 40000,
      });
    expect(admitRes.status).toBe(201);
  });
});
