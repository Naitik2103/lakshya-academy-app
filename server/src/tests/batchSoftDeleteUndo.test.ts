import jwt from 'jsonwebtoken';
import request from 'supertest';
import {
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
      isArchived?: boolean;
      archivedAt?: Date | null;
      archiveSource?: string | null;
      archiveReason?: string | null;
      archivedByUserId?: string | null;
      archivedByBranchId?: string | null;
      archivedByBatchId?: string | null;
      preArchiveStatus?: StudentStatus | null;
      preArchivePortalActive?: boolean | null;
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
      correctedPaymentId?: string | null;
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
    teachers: [] as Array<{
      id: string;
      userId: string;
      employeeCode: string;
      branchId: string;
      subjects: string[];
      isActive: boolean;
    }>,
    teacherBatches: [] as Array<{
      id: string;
      teacherId: string;
      batchId: string;
      subject: string | null;
    }>,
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
  const matchStudent = (
    where: Record<string, unknown> | undefined,
    s: (typeof state.students)[number]
  ): boolean => {
    if (!where) return true;
    if (typeof where.branchId === 'string' && s.branchId !== where.branchId) return false;
    if (typeof where.batchId === 'string' && s.batchId !== where.batchId) return false;
    if (typeof where.isActive === 'boolean' && s.isActive !== where.isActive) return false;
    if (typeof where.isArchived === 'boolean' && Boolean(s.isArchived) !== where.isArchived) return false;
    if (typeof where.archiveSource === 'string' && s.archiveSource !== where.archiveSource) return false;
    if (typeof where.archivedByBatchId === 'string' && s.archivedByBatchId !== where.archivedByBatchId) return false;
    if (where.status) {
      if (typeof where.status === 'string' && s.status !== where.status) return false;
      if (typeof where.status === 'object' && 'not' in where.status) {
        if (s.status === (where.status as { not: StudentStatus }).not) return false;
      }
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
          : where.email
            ? state.users.find((x) => x.email.toLowerCase() === where.email!.toLowerCase())
            : undefined;
        if (!u) return null;
        return {
          ...u,
          role: { id: u.roleId, name: u.roleType, label: u.roleType, permissions: [] },
        };
      }),
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = {
          id: `usr_${state.users.length + 1}`,
          email: String(data.email || ''),
          mobile: (data.mobile as string | null) ?? null,
          passwordHash: String(data.passwordHash || 'hash'),
          fullName: String(data.fullName || ''),
          roleId: String(data.roleId || 'r_teacher'),
          roleType: (data.roleType as RoleType) ?? RoleType.TEACHER,
          branchId: (data.branchId as string | null) ?? null,
          isActive: typeof data.isActive === 'boolean' ? data.isActive : true,
          staffPermissions: (data.staffPermissions as Record<string, boolean> | null) ?? null,
          branch: null,
          studentProfile: null,
          parentProfile: null,
          teacherProfile: null,
        };
        state.users.push(created);
        return created;
      }),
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
          batches: state.batches.filter((b) => b.branchId === br.id && b.deletedAt === null),
        };
      }),
      findMany: vi.fn(async ({ where }: { where?: { id?: string; isActive?: boolean } } = {}) =>
        state.branches
          .filter((b) => {
            if (where?.id && b.id !== where.id) return false;
            if (where?.isActive !== undefined && b.isActive !== where.isActive) return false;
            return true;
          })
          .map((b) => ({
            ...b,
            users: [],
            _count: {
              students: state.students.filter(
                (s) => s.branchId === b.id && s.isActive && s.status !== StudentStatus.LEFT
              ).length,
              teachers: 0,
              batches: state.batches.filter((bat) => bat.branchId === b.id && bat.deletedAt === null).length,
            },
          }))
      ),
      count: vi.fn(async ({ where }: { where?: { id?: string; isActive?: boolean } } = {}) =>
        state.branches.filter((b) => {
          if (where?.id && b.id !== where.id) return false;
          if (where?.isActive !== undefined && b.isActive !== where.isActive) return false;
          return true;
        }).length
      ),
    },
    batch: {
      findMany: vi.fn(
        async ({
          where,
        }: {
          where?: { branchId?: string; id?: string | { in: string[] }; isArchived?: boolean; deletedAt?: Date | null };
        } = {}) =>
          state.batches
            .filter((b) => {
              if (where?.branchId && b.branchId !== where.branchId) return false;
              if (typeof where?.id === 'string' && b.id !== where.id) return false;
              if (where?.id && typeof where.id === 'object' && 'in' in where.id) {
                if (!where.id.in.includes(b.id)) return false;
              }
              if (where?.isArchived !== undefined && b.isArchived !== where.isArchived) return false;
              if (where?.deletedAt === null && b.deletedAt !== null) return false;
              return true;
            })
            .map((b) => {
              const batchStudents = state.students.filter((s) => s.batchId === b.id);
              return {
                ...b,
                branch: state.branches.find((br) => br.id === b.branchId)!,
                course: null,
                academicClass: null,
                academicYear: state.academicYears[0],
                teachers: state.teacherBatches
                  .filter((tb) => tb.batchId === b.id)
                  .map((tb) => {
                    const t = state.teachers.find((x) => x.id === tb.teacherId)!;
                    const u = state.users.find((x) => x.id === t.userId)!;
                    return {
                      ...tb,
                      teacher: {
                        ...t,
                        user: { id: u.id, fullName: u.fullName, email: u.email, mobile: u.mobile },
                      },
                    };
                  }),
                students: batchStudents.map((s) => ({
                  id: s.id,
                  status: s.status,
                  isActive: s.isActive,
                  feeAssignments: state.feeAssignments.filter((a) => a.studentId === s.id),
                })),
                _count: { students: batchStudents.length, teachers: 0 },
              };
            })
      ),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; code?: string } }) => {
        const b = where.id
          ? state.batches.find((x) => x.id === where.id)
          : where.code
            ? state.batches.find((x) => x.code === where.code)
            : undefined;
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
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const b = state.batches.find((x) => x.id === where.id);
        if (!b) throw new Error('Batch not found');
        return {
          ...b,
          academicYear: state.academicYears[0],
        };
      }),
      findFirst: vi.fn(async ({ where }: { where?: { branchId?: string; isArchived?: boolean; deletedAt?: Date | null } } = {}) => {
        return (
          state.batches.find((b) => {
            if (where?.branchId && b.branchId !== where.branchId) return false;
            if (where?.isArchived !== undefined && b.isArchived !== where.isArchived) return false;
            if (where?.deletedAt === null && b.deletedAt !== null) return false;
            return true;
          }) ?? null
        );
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const b = state.batches.find((x) => x.id === where.id)!;
        Object.assign(b, data);
        return b;
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id?: string; deletedAt?: Date | null };
          data: Record<string, unknown>;
        }) => {
          let count = 0;
          for (const b of state.batches) {
            if (where.id && b.id !== where.id) continue;
            if (where.deletedAt !== undefined) {
              if (where.deletedAt === null && b.deletedAt !== null) continue;
              if (where.deletedAt !== null) {
                const targetMs = where.deletedAt instanceof Date ? where.deletedAt.getTime() : null;
                const currMs = b.deletedAt instanceof Date ? b.deletedAt.getTime() : null;
                if (targetMs !== currMs) continue;
              }
            }
            Object.assign(b, data);
            count += 1;
          }
          return { count };
        }
      ),
    },
    teacher: {
      count: vi.fn(async () => state.teachers.length),
      findUnique: vi.fn(async ({ where }: { where: { userId?: string; id?: string } }) => {
        const t = where.userId
          ? state.teachers.find((x) => x.userId === where.userId)
          : state.teachers.find((x) => x.id === where.id);
        if (!t) return null;
        return {
          ...t,
          branch: state.branches.find((b) => b.id === t.branchId)!,
          batches: state.teacherBatches
            .filter((tb) => tb.teacherId === t.id)
            .map((tb) => ({
              ...tb,
              batch: state.batches.find((b) => b.id === tb.batchId)!,
            }))
            .filter((tb) => tb.batch && tb.batch.deletedAt === null),
        };
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = {
          id: `tch_${state.teachers.length + 1}`,
          userId: String(data.userId),
          employeeCode: String(data.employeeCode),
          branchId: String(data.branchId),
          subjects: (data.subjects as string[]) ?? [],
          isActive: true,
        };
        state.teachers.push(created);
        return created;
      }),
    },
    teacherBatch: {
      create: vi.fn(async ({ data }: { data: { teacherId: string; batchId: string; subject: string | null } }) => {
        const tb = { id: `tb_${state.teacherBatches.length + 1}`, ...data };
        state.teacherBatches.push(tb);
        return tb;
      }),
      count: vi.fn(async ({ where }: { where?: { batchId?: string } } = {}) =>
        state.teacherBatches.filter((tb) => (where?.batchId ? tb.batchId === where.batchId : true)).length
      ),
    },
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
          userId: (data.userId as string | null) ?? null,
          firstName: (data.firstName as string | null) ?? null,
          fatherName: (data.fatherName as string | null) ?? null,
          surname: (data.surname as string | null) ?? null,
          fullName: String(data.fullName),
          dob: (data.dob as Date | null) ?? null,
          gender: (data.gender as Gender) ?? Gender.OTHER,
          mobile: String(data.mobile),
          alternateMobile: (data.alternateMobile as string | null) ?? null,
          email: (data.email as string | null) ?? null,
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
          status: (data.status as StudentStatus) ?? StudentStatus.ACTIVE,
          isActive: typeof data.isActive === 'boolean' ? data.isActive : true,
          withdrawnAt: null,
          withdrawnReason: null,
          createdAt: new Date(),
        };
        state.students.push(created);
        return created;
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
    parent: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: { fullName: string; mobile: string } }) => ({
        id: `par_1`,
        ...data,
      })),
    },
    studentParent: {
      create: vi.fn(async () => ({ id: 'sp_1' })),
    },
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
            if (where?.feeAssignmentId && p.feeAssignmentId !== where.feeAssignmentId) return false;
            if (where?.status && typeof where.status === 'string' && p.status !== where.status) return false;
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
            feeAssignment: fa
              ? {
                  ...fa,
                  academicYear: state.academicYears[0],
                }
              : null,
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
          className: String(data.className ?? ''),
          courseName: String(data.courseName ?? ''),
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
          issuedBy: String(data.issuedBy ?? ''),
          createdAt: new Date(),
        };
        state.receipts.push(created);
        return created;
      }),
    },
    activityLog: {
      findUnique: vi.fn(async () => null),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => state.activityLogs),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `log_${state.activityLogs.length + 1}`, createdAt: new Date(), ...data };
        state.activityLogs.push(row);
        return row;
      }),
    },
  };

  return { prisma: client };
});

import { createApp } from '../app.js';
import { env } from '../config/env.js';

const app = createApp();

function signToken(userId: string, roleType: RoleType) {
  return jwt.sign({ userId, roleType }, env.jwtSecret, { expiresIn: '1h' });
}

describe('Batch Soft Delete with 60s Undo & Data Preservation', () => {
  let superToken = '';
  let unaiAdminToken = '';
  let chikhliAdminToken = '';
  let staffToken = '';
  let teacherToken = '';
  let studentToken = '';

  beforeEach(() => {
    state.users.length = 0;
    state.branches.length = 0;
    state.batches.length = 0;
    state.students.length = 0;
    state.feeAssignments.length = 0;
    state.payments.length = 0;
    state.receipts.length = 0;
    state.teachers.length = 0;
    state.teacherBatches.length = 0;
    state.activityLogs.length = 0;
    state.seqCounter = 0;

    state.branches.push(
      {
        id: 'br_unai',
        code: 'UNAI',
        name: 'Unai Branch',
        address: 'Near Cricket Ground',
        city: 'Unai',
        state: 'Gujarat',
        pincode: '396590',
        phone: '9876543210',
        email: 'unai@lakshya.test',
        isActive: true,
      },
      {
        id: 'br_chikhli',
        code: 'CHIK',
        name: 'Chikhli Branch',
        address: 'College Road',
        city: 'Chikhli',
        state: 'Gujarat',
        pincode: '396521',
        phone: '9876543211',
        email: 'chikhli@lakshya.test',
        isActive: true,
      }
    );

    state.batches.push(
      {
        id: 'bat_empty',
        code: 'EMP-01',
        name: 'Empty Evening Batch',
        timing: '05:00 PM - 07:00 PM',
        capacity: 30,
        courseId: null,
        classId: null,
        branchId: 'br_unai',
        academicYearId: 'ay_2026',
        defaultFee: 25000,
        isActive: true,
        isArchived: false,
        archivedAt: null,
        deletedAt: null,
        startDate: null,
        endDate: null,
        createdAt: new Date('2026-04-01'),
      },
      {
        id: 'bat_full',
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
        startDate: null,
        endDate: null,
        createdAt: new Date('2026-04-02'),
      },
      {
        id: 'bat_other',
        code: 'CHK-01',
        name: 'Chikhli Foundation',
        timing: '09:00 AM - 11:00 AM',
        capacity: 40,
        courseId: null,
        classId: null,
        branchId: 'br_chikhli',
        academicYearId: 'ay_2026',
        defaultFee: 30000,
        isActive: true,
        isArchived: false,
        archivedAt: null,
        deletedAt: null,
        startDate: null,
        endDate: null,
        createdAt: new Date('2026-04-03'),
      }
    );

    state.students.push({
      id: 'st_1',
      studentCode: 'LA-UNAI-2026-0001',
      rollNumber: '01',
      userId: 'u_student',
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
      batchId: 'bat_full',
      academicYearId: 'ay_2026',
      admissionDate: new Date('2026-06-10'),
      totalCourseFees: 50000,
      discount: 0,
      studentType: StudentType.HOSTELLER,
      status: StudentStatus.ACTIVE,
      isActive: true,
      withdrawnAt: null,
      withdrawnReason: null,
      createdAt: new Date('2026-06-10'),
    });

    state.feeAssignments.push({
      id: 'fa_1',
      studentId: 'st_1',
      academicYearId: 'ay_2026',
      title: 'NEET Dropper Fees',
      baseAmount: 50000,
      additionalCharges: 0,
      discountAmount: 0,
      scholarshipAmount: 0,
      lateFeeAmount: 0,
      totalPayable: 50000,
      paidAmount: 20000,
      remainingAmount: 30000,
      status: FeeStatus.PARTIAL,
      dueDate: new Date('2026-12-30'),
      notes: null,
    });

    state.payments.push({
      id: 'pay_1',
      studentId: 'st_1',
      feeAssignmentId: 'fa_1',
      branchId: 'br_unai',
      amount: 20000,
      paymentDate: new Date('2026-06-15'),
      paymentMethod: PaymentMethod.CASH,
      referenceNumber: 'CASH-1001',
      idempotencyKey: null,
      status: PaymentRecordStatus.VERIFIED,
      notes: 'Initial cash payment',
      recordedByUserId: 'u_super',
      isCorrection: false,
      isRefund: false,
      correctionReason: null,
    });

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
      paymentMethod: PaymentMethod.CASH,
      previousBalance: 50000,
      remainingBalance: 30000,
      transactionRef: 'CASH-1001',
      paymentDate: new Date('2026-06-15'),
      issuedBy: 'Super Admin',
      createdAt: new Date('2026-06-15'),
    });

    state.users.push(
      {
        id: 'u_super',
        email: 'super@test.local',
        mobile: null,
        passwordHash: 'h',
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
        email: 'unai.admin@test.local',
        mobile: null,
        passwordHash: 'h',
        fullName: 'Unai Branch Admin',
        roleId: 'r_ba',
        roleType: RoleType.BRANCH_ADMIN,
        branchId: 'br_unai',
        isActive: true,
        staffPermissions: null,
        branch: state.branches[0],
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
      {
        id: 'u_chikhli_admin',
        email: 'chikhli.admin@test.local',
        mobile: null,
        passwordHash: 'h',
        fullName: 'Chikhli Branch Admin',
        roleId: 'r_ba',
        roleType: RoleType.BRANCH_ADMIN,
        branchId: 'br_chikhli',
        isActive: true,
        staffPermissions: null,
        branch: state.branches[1],
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
      {
        id: 'u_staff',
        email: 'staff@test.local',
        mobile: null,
        passwordHash: 'h',
        fullName: 'Staff User',
        roleId: 'r_staff',
        roleType: RoleType.STAFF,
        branchId: 'br_unai',
        isActive: true,
        staffPermissions: {
          canViewStudents: true,
          canRegisterStudents: true,
          canEditStudents: true,
          canCollectFees: true,
          canApplyDiscounts: true,
          canIssueReceipts: true,
          canImportExcel: true,
          canExportData: true,
          canViewReports: true,
          canManageBatches: true,
        },
        branch: state.branches[0],
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
      {
        id: 'u_teacher',
        email: 'teacher@test.local',
        mobile: null,
        passwordHash: 'h',
        fullName: 'Teacher User',
        roleId: 'r_teacher',
        roleType: RoleType.TEACHER,
        branchId: 'br_unai',
        isActive: true,
        staffPermissions: null,
        branch: state.branches[0],
        studentProfile: null,
        parentProfile: null,
        teacherProfile: {
          id: 'tch_1',
          canViewFees: false,
          canExportData: false,
          batches: [{ batchId: 'bat_full' }],
        },
      },
      {
        id: 'u_student',
        email: 'urmi@test.local',
        mobile: '9876501111',
        passwordHash: 'h',
        fullName: 'Urmi Dilipbhai Patel',
        roleId: 'r_student',
        roleType: RoleType.STUDENT,
        branchId: 'br_unai',
        isActive: true,
        staffPermissions: null,
        branch: state.branches[0],
        studentProfile: { id: 'st_1', studentCode: 'LA-UNAI-2026-0001' },
        parentProfile: null,
        teacherProfile: null,
      }
    );

    state.teachers.push({
      id: 'tch_1',
      userId: 'u_teacher',
      employeeCode: 'TCH-001',
      branchId: 'br_unai',
      subjects: ['Biology'],
      isActive: true,
    });
    state.teacherBatches.push({
      id: 'tb_1',
      teacherId: 'tch_1',
      batchId: 'bat_full',
      subject: 'Biology',
    });

    superToken = signToken('u_super', RoleType.SUPER_ADMIN);
    unaiAdminToken = signToken('u_unai_admin', RoleType.BRANCH_ADMIN);
    chikhliAdminToken = signToken('u_chikhli_admin', RoleType.BRANCH_ADMIN);
    staffToken = signToken('u_staff', RoleType.STAFF);
    teacherToken = signToken('u_teacher', RoleType.TEACHER);
    studentToken = signToken('u_student', RoleType.STUDENT);
  });

  it('1-3: soft-deletes empty and populated batches, hides from active surfaces, and preserves students, payments, receipts, and history', async () => {
    // 1. Delete empty batch
    const emptyDel = await request(app)
      .delete('/api/academics/batches/bat_empty')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(emptyDel.status).toBe(200);
    expect(emptyDel.body).toMatchObject({
      deleted: true,
      id: 'bat_empty',
      name: 'Empty Evening Batch',
      undoWindowSeconds: 60,
      preservedStudentCount: 0,
    });
    expect(state.batches.find((b) => b.id === 'bat_empty')?.deletedAt).toBeInstanceOf(Date);

    // 2. Delete batch with enrolled student, fee assignment, payment, receipt, and teacher assignment
    const fullDel = await request(app)
      .delete('/api/academics/batches/bat_full')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(fullDel.status).toBe(200);
    expect(fullDel.body).toMatchObject({
      deleted: true,
      id: 'bat_full',
      name: 'NEET Dropper 2027',
      code: 'DP27',
      undoWindowSeconds: 60,
      preservedStudentCount: 1,
    });
    expect(state.batches.find((b) => b.id === 'bat_full')?.deletedAt).toBeInstanceOf(Date);
    expect(state.batches.find((b) => b.id === 'bat_full')?.code).toBe('DP27');

    // Hidden from active batch list (even with includeArchived=true), detail, and dashboard summaries
    const listRes = await request(app)
      .get('/api/academics/batches?includeArchived=true')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body).toEqual([]);

    const detailRes = await request(app)
      .get('/api/academics/batches/bat_full')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(detailRes.status).toBe(404);

    const dashRes = await request(app)
      .get('/api/dashboard/admin')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.charts.batchCollection).toEqual([]);
    expect(dashRes.body.kpis.totalFeeCollection).toBe(20000);
    expect(dashRes.body.kpis.totalPendingFees).toBe(0);
    expect(dashRes.body.kpis.totalFeesExpected).toBe(0);
    expect(dashRes.body.kpis.totalStudents).toBe(0);

    const branchesRes = await request(app)
      .get('/api/branches')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(branchesRes.status).toBe(200);
    expect(branchesRes.body[0].stats.batches).toBe(0);

    // 3. Student record, payment history, and receipt remain completely intact and accessible
    const studentRes = await request(app)
      .get('/api/students/st_1')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(studentRes.status).toBe(200);
    expect(studentRes.body.fullName).toBe('Urmi Dilipbhai Patel');
    expect(studentRes.body.studentCode).toBe('LA-UNAI-2026-0001');
    expect(studentRes.body.batch.code).toBe('DP27');

    const paymentsRes = await request(app)
      .get('/api/payments')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(paymentsRes.status).toBe(200);
    expect(paymentsRes.body).toHaveLength(1);
    expect(paymentsRes.body[0].amount).toBe(20000);

    const receiptsRes = await request(app)
      .get('/api/receipts')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(receiptsRes.status).toBe(200);
    expect(receiptsRes.body).toHaveLength(1);
    expect(receiptsRes.body[0].receiptNumber).toBe('LA-UNAI-26-27-0001');

    const receiptPdfRes = await request(app)
      .get('/api/receipts/rcp_1/pdf')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(receiptPdfRes.status).toBe(200);

    // Audit log written
    expect(state.activityLogs.some((l) => l.action === 'BATCH_DELETED' && l.entityId === 'bat_full')).toBe(
      true
    );
  });

  it('4-5: restores batch cleanly on Undo, rejects duplicates/concurrent races, preserves data when Undo not triggered, and keeps Archive separate', async () => {
    // Delete bat_full
    const delRes = await request(app)
      .delete('/api/academics/batches/bat_full')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(delRes.status).toBe(200);

    // Simultaneous/conflicting restore requests: exactly one succeeds (200), duplicate fails safely (409)
    const [r1, r2] = await Promise.all([
      request(app).post('/api/academics/batches/bat_full/restore').set('Authorization', `Bearer ${unaiAdminToken}`),
      request(app).post('/api/academics/batches/bat_full/restore').set('Authorization', `Bearer ${unaiAdminToken}`),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);

    const restoredBatch = state.batches.find((b) => b.id === 'bat_full')!;
    expect(restoredBatch.deletedAt).toBeNull();
    expect(restoredBatch.isArchived).toBe(false);
    expect(restoredBatch.isActive).toBe(true);

    // Batch is visible again in lists, details, dashboard, and accepts operations again
    const listRes = await request(app)
      .get('/api/academics/batches')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.map((b: { id: string }) => b.id)).toContain('bat_full');

    const detailRes = await request(app)
      .get('/api/academics/batches/bat_full')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.students).toHaveLength(1);
    expect(detailRes.body.financials.totalCollected).toBe(20000);

    expect(
      state.activityLogs.some((l) => l.action === 'BATCH_DELETE_UNDONE' && l.entityId === 'bat_full')
    ).toBe(true);

    // Archive/restore must remain independent from soft delete
    const archRes = await request(app)
      .patch('/api/academics/batches/bat_empty/archive')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(archRes.status).toBe(200);
    expect(state.batches.find((b) => b.id === 'bat_empty')?.isArchived).toBe(true);
    expect(state.batches.find((b) => b.id === 'bat_empty')?.deletedAt).toBeNull();

    // Simultaneous delete requests: one succeeds (200), duplicate fails safely (409), record stays intact (not purged)
    const [d1, d2] = await Promise.all([
      request(app).delete('/api/academics/batches/bat_full').set('Authorization', `Bearer ${unaiAdminToken}`),
      request(app).delete('/api/academics/batches/bat_full').set('Authorization', `Bearer ${unaiAdminToken}`),
    ]);
    expect([d1.status, d2.status].sort()).toEqual([200, 409]);
    expect(state.batches.find((b) => b.id === 'bat_full')?.deletedAt).toBeInstanceOf(Date);
    expect(state.students).toHaveLength(1);
    expect(state.payments).toHaveLength(1);
    expect(state.receipts).toHaveLength(1);
  });

  it('6: blocks new enrollments, imports, transfers, withdrawals, teacher assignments, and fee mutations against deleted batches', async () => {
    const delRes = await request(app)
      .delete('/api/academics/batches/bat_full')
      .set('Authorization', `Bearer ${superToken}`);
    expect(delRes.status).toBe(200);

    // Single student admission blocked
    const enrollRes = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        firstName: 'Kiran',
        fatherName: 'Maheshbhai',
        surname: 'Patel',
        rollNumber: '02',
        dob: '2009-04-10',
        gender: Gender.MALE,
        mobile: '9876502222',
        address: 'Unai',
        batchId: 'bat_full',
        studentType: StudentType.TRAVELLING,
        totalCourseFees: 50000,
      });
    expect(enrollRes.status).toBe(409);

    // Batch template / import blocked
    const tplRes = await request(app)
      .get('/api/students/batches/bat_full/import/template?format=csv')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(tplRes.status).toBe(409);

    const commitRes = await request(app)
      .post('/api/students/batches/bat_full/import/commit')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        rows: [
          {
            rowNumber: 2,
            firstName: 'Kiran',
            fatherName: 'Mahesh',
            surname: 'Patel',
            rollNumber: '02',
            mobile: '9876502222',
            dob: '2009-04-10',
            gender: Gender.MALE,
            address: 'Unai',
            studentType: StudentType.TRAVELLING,
          },
        ],
      });
    expect(commitRes.status).toBe(409);

    // Student edits and transfers are blocked while archived via deleted batch (409),
    // and transfers into a deleted batch are also blocked
    const blockedEditRes = await request(app)
      .put('/api/students/st_1')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({ alternateMobile: '9876509999' });
    expect(blockedEditRes.status).toBe(409);

    const blockedTransferRes = await request(app)
      .put('/api/students/st_1')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({ batchId: 'bat_empty' });
    expect(blockedTransferRes.status).toBe(409);

    // Withdrawal on deleted batch blocked
    const withdrawRes = await request(app)
      .post('/api/academics/batches/bat_full/students/st_1/withdraw')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({ reason: 'Left' });
    expect(withdrawRes.status).toBe(409);

    // Fee assignment, adjustment, payment record, correction, and refund blocked
    const assignRes = await request(app)
      .post('/api/fees/assignments')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        studentId: 'st_1',
        title: 'Exam Fee',
        feeType: 'EXAMINATION',
        frequency: 'ONE_TIME',
        baseAmount: 2000,
        dueDate: '2026-12-30',
      });
    expect(assignRes.status).toBe(409);

    const adjustRes = await request(app)
      .patch('/api/fees/assignments/fa_1')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({ discountAmount: 1000 });
    expect(adjustRes.status).toBe(409);

    const payRes = await request(app)
      .post('/api/payments/record')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        studentId: 'st_1',
        feeAssignmentId: 'fa_1',
        amount: 5000,
        paymentMethod: PaymentMethod.CASH,
      });
    expect(payRes.status).toBe(409);

    const corrRes = await request(app)
      .post('/api/payments/correction')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        originalPaymentId: 'pay_1',
        adjustmentAmount: -500,
        reason: 'Receipt adjustment test',
      });
    expect(corrRes.status).toBe(409);

    const refundRes = await request(app)
      .post('/api/payments/refund')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        originalPaymentId: 'pay_1',
        refundAmount: 1000,
        reason: 'Fee refund test',
      });
    expect(refundRes.status).toBe(409);

    // Edit/archive/toggle on deleted batch return 404
    expect(
      (
        await request(app)
          .patch('/api/academics/batches/bat_full/archive')
          .set('Authorization', `Bearer ${unaiAdminToken}`)
      ).status
    ).toBe(404);

    // Teacher assignment to deleted batch rejected
    const teacherCreateRes = await request(app)
      .post('/api/teachers')
      .set('Authorization', `Bearer ${unaiAdminToken}`)
      .send({
        email: 'new.teacher@test.local',
        mobile: '9876508888',
        fullName: 'New Teacher',
        branchId: 'br_unai',
        subjects: ['Physics'],
        batchAssignments: [{ batchId: 'bat_full' }],
      });
    expect(teacherCreateRes.status).toBe(409);
  });

  it('7: enforces RBAC/branch permissions on delete/restore and preserves historical financial reports', async () => {
    // Non-admin roles (Staff even with canManageBatches, Teacher, Student) blocked on delete & restore
    expect(
      (await request(app).delete('/api/academics/batches/bat_full').set('Authorization', `Bearer ${staffToken}`)).status
    ).toBe(403);
    expect(
      (await request(app).delete('/api/academics/batches/bat_full').set('Authorization', `Bearer ${teacherToken}`)).status
    ).toBe(403);
    expect(
      (await request(app).delete('/api/academics/batches/bat_full').set('Authorization', `Bearer ${studentToken}`)).status
    ).toBe(403);

    // Cross-branch admin blocked from deleting or restoring another branch's batch
    expect(
      (
        await request(app)
          .delete('/api/academics/batches/bat_full')
          .set('Authorization', `Bearer ${chikhliAdminToken}`)
      ).status
    ).toBe(403);

    // Delete both empty & populated batches in Unai as Unai Branch Admin
    expect(
      (await request(app).delete('/api/academics/batches/bat_empty').set('Authorization', `Bearer ${unaiAdminToken}`))
        .status
    ).toBe(200);
    expect(
      (await request(app).delete('/api/academics/batches/bat_full').set('Authorization', `Bearer ${unaiAdminToken}`))
        .status
    ).toBe(200);

    // Chikhli admin still blocked on restore for Unai batch, staff blocked on restore
    expect(
      (
        await request(app)
          .post('/api/academics/batches/bat_full/restore')
          .set('Authorization', `Bearer ${chikhliAdminToken}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/academics/batches/bat_full/restore')
          .set('Authorization', `Bearer ${staffToken}`)
      ).status
    ).toBe(403);

    // Historical report preserves bat_full collections while excluding deleted/archived pending dues
    const reportRes = await request(app)
      .get('/api/reports/summary')
      .set('Authorization', `Bearer ${unaiAdminToken}`);
    expect(reportRes.status).toBe(200);
    expect(reportRes.body.totals.totalFilteredCollection).toBe(20000);
    expect(reportRes.body.totals.totalPending).toBe(0);
    expect(reportRes.body.totals.totalExpected).toBe(0);
    const reportBatchIds = (reportRes.body.batchWise as Array<{ batchId: string; collected: number }>).map(
      (b) => b.batchId
    );
    expect(reportBatchIds).toContain('bat_full');
    expect(reportBatchIds).not.toContain('bat_empty');
    const deletedBatchReport = (
      reportRes.body.batchWise as Array<{ batchId: string; collected: number }>
    ).find((b) => b.batchId === 'bat_full');
    expect(deletedBatchReport?.collected).toBe(20000);
  });
});
