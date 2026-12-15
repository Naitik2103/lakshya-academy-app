import jwt from 'jsonwebtoken';
import request from 'supertest';
import {
  FeeStatus,
  Gender,
  PaymentLinkStatus,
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
    sessions: [] as Array<{
      id: string;
      userId: string;
      tokenId: string;
      revokedAt: Date | null;
      expiresAt: Date;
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
    paymentLinks: [] as Array<{
      id: string;
      studentId: string;
      status: PaymentLinkStatus;
    }>,
    activityLogs: [] as Array<Record<string, unknown>>,
    settings: {
      id: 'default',
      academyName: 'Lakshya Academy',
      tagline: 'HERE WE CREATE AWAKENED MINDS',
      logoUrl: null,
      email: 'lakshyaacademyonline12@gmail.com',
      phone: '9313400529',
      website: '',
      address: 'Near Cricket Ground, Unai 396590',
      gstNumber: null,
      defaultCurrency: 'INR',
      receiptPrefix: 'LA',
      receiptFormat: 'ACADEMIC_YEAR_SLASH',
      receiptFooterNote: 'This is a system-generated official fee receipt from Lakshya Academy.',
      authorizedSignatory: 'Jignesh Chaudhari',
      defaultLateFee: 0,
      reminderDaysBefore: 5,
      reminderOnDueDate: true,
      reminderDaysAfter: 3,
      enableSmsReminders: false,
      enableWhatsappReminders: false,
      updatedAt: new Date(),
    },
  };
});

vi.mock('../config/prisma.js', () => {
  const matchStudent = (
    where: Record<string, unknown> | undefined,
    s: (typeof state.students)[number]
  ): boolean => {
    if (!where) return true;
    if (where.AND && Array.isArray(where.AND)) {
      if (!where.AND.every((c: Record<string, unknown>) => matchStudent(c, s))) return false;
    }
    if (where.OR && Array.isArray(where.OR)) {
      if (!where.OR.some((c: Record<string, unknown>) => matchStudent(c, s))) return false;
    }
    if (typeof where.branchId === 'string' && s.branchId !== where.branchId) return false;
    if (typeof where.batchId === 'string' && s.batchId !== where.batchId) return false;
    if (typeof where.isActive === 'boolean' && s.isActive !== where.isActive) return false;
    if (where.status) {
      if (typeof where.status === 'string' && s.status !== where.status) return false;
      if (typeof where.status === 'object' && 'not' in where.status) {
        if (s.status === (where.status as { not: StudentStatus }).not) return false;
      }
    }
    if (where.fullName && typeof where.fullName === 'object' && 'contains' in where.fullName) {
      if (!s.fullName.toLowerCase().includes(String(where.fullName.contains).toLowerCase())) {
        return false;
      }
    }
    if (where.firstName && typeof where.firstName === 'object' && 'contains' in where.firstName) {
      if (!(s.firstName || '').toLowerCase().includes(String(where.firstName.contains).toLowerCase())) {
        return false;
      }
    }
    if (where.fatherName && typeof where.fatherName === 'object' && 'contains' in where.fatherName) {
      if (!(s.fatherName || '').toLowerCase().includes(String(where.fatherName.contains).toLowerCase())) {
        return false;
      }
    }
    if (where.surname && typeof where.surname === 'object' && 'contains' in where.surname) {
      if (!(s.surname || '').toLowerCase().includes(String(where.surname.contains).toLowerCase())) {
        return false;
      }
    }
    if (where.rollNumber && typeof where.rollNumber === 'object' && 'contains' in where.rollNumber) {
      if (!(s.rollNumber || '').toLowerCase().includes(String(where.rollNumber.contains).toLowerCase())) {
        return false;
      }
    }
    if (where.studentCode && typeof where.studentCode === 'object' && 'contains' in where.studentCode) {
      if (!s.studentCode.toLowerCase().includes(String(where.studentCode.contains).toLowerCase())) {
        return false;
      }
    }
    if (where.mobile && typeof where.mobile === 'object' && 'contains' in where.mobile) {
      if (!s.mobile.includes(String(where.mobile.contains))) return false;
    }
    if (where.alternateMobile && typeof where.alternateMobile === 'object' && 'contains' in where.alternateMobile) {
      if (!(s.alternateMobile || '').includes(String(where.alternateMobile.contains))) return false;
    }
    if (where.email && typeof where.email === 'object' && 'contains' in where.email) {
      if (!(s.email || '').toLowerCase().includes(String(where.email.contains).toLowerCase())) {
        return false;
      }
    }
    if (where.batch && typeof where.batch === 'object') {
      const b = state.batches.find((x) => x.id === s.batchId);
      const bWhere = where.batch as { code?: { contains?: string }; name?: { contains?: string } };
      if (bWhere.code?.contains) {
        if (!b || !b.code.toLowerCase().includes(bWhere.code.contains.toLowerCase())) return false;
      }
      if (bWhere.name?.contains) {
        if (!b || !b.name.toLowerCase().includes(bWhere.name.contains.toLowerCase())) return false;
      }
    }
    if (where.branch && typeof where.branch === 'object') {
      const br = state.branches.find((x) => x.id === s.branchId);
      const brWhere = where.branch as { name?: { contains?: string } };
      if (brWhere.name?.contains) {
        if (!br || !br.name.toLowerCase().includes(brWhere.name.contains.toLowerCase())) return false;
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
    academicYear: null,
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
      findUnique: vi.fn(async () => ({ ...state.settings })),
    },
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const u = state.users.find((x) => x.id === where.id);
        if (!u) return null;
        return {
          ...u,
          role: { id: u.roleId, name: u.roleType, label: u.roleType, permissions: [] },
          parentProfile: null,
        };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const u = state.users.find((x) => x.id === where.id)!;
        Object.assign(u, data);
        return u;
      }),
    },
    userSession: {
      findUnique: vi.fn(async ({ where }: { where: { tokenId: string } }) =>
        state.sessions.find((s) => s.tokenId === where.tokenId) ?? null
      ),
      updateMany: vi.fn(async ({ where, data }: { where: { userId?: string; revokedAt?: null }; data: { revokedAt: Date } }) => {
        let count = 0;
        for (const sess of state.sessions) {
          if (where.userId && sess.userId !== where.userId) continue;
          if (where.revokedAt === null && sess.revokedAt !== null) continue;
          sess.revokedAt = data.revokedAt;
          count += 1;
        }
        return { count };
      }),
    },
    branch: {
      count: vi.fn(async ({ where }: { where?: { id?: string; isActive?: boolean } } = {}) =>
        state.branches.filter((b) => {
          if (where?.id && b.id !== where.id) return false;
          if (where?.isActive !== undefined && b.isActive !== where.isActive) return false;
          return true;
        }).length
      ),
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
              batches: state.batches.filter((bat) => bat.branchId === b.id).length,
            },
          }))
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const br = state.branches.find((b) => b.id === where.id);
        if (!br) return null;
        return {
          ...br,
          users: [],
          students: state.students
            .filter((s) => s.branchId === br.id)
            .map((s) => ({
              ...s,
              course: null,
              academicClass: null,
              batch: state.batches.find((b) => b.id === s.batchId)!,
              feeAssignments: state.feeAssignments.filter((a) => a.studentId === s.id),
            })),
          teachers: [],
          batches: state.batches.filter((b) => b.branchId === br.id),
        };
      }),
    },
    teacher: {
      count: vi.fn(async () => 0),
    },
    batch: {
      findMany: vi.fn(async ({ where }: { where?: { branchId?: string; id?: string; isArchived?: boolean } } = {}) =>
        state.batches
          .filter((b) => {
            if (where?.branchId && b.branchId !== where.branchId) return false;
            if (where?.id && b.id !== where.id) return false;
            if (where?.isArchived !== undefined && b.isArchived !== where.isArchived) return false;
            return true;
          })
          .map((b) => {
            const students = state.students.filter((s) => s.batchId === b.id);
            return {
              ...b,
              branch: state.branches.find((br) => br.id === b.branchId)!,
              course: null,
              academicClass: null,
              academicYear: null,
              teachers: [],
              students: students.map((s) => ({
                id: s.id,
                status: s.status,
                isActive: s.isActive,
                feeAssignments: state.feeAssignments.filter((a) => a.studentId === s.id),
              })),
              _count: { students: students.length, teachers: 0 },
            };
          })
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const b = state.batches.find((x) => x.id === where.id);
        if (!b) return null;
        const students = state.students
          .filter((s) => s.batchId === b.id)
          .sort((a, c) => (a.rollNumber || '').localeCompare(c.rollNumber || '') || a.fullName.localeCompare(c.fullName));
        return {
          ...b,
          branch: state.branches.find((br) => br.id === b.branchId)!,
          course: null,
          academicClass: null,
          academicYear: null,
          teachers: [],
          students: students.map((s) => ({
            ...s,
            feeAssignments: state.feeAssignments.filter((a) => a.studentId === s.id),
          })),
        };
      }),
    },
    student: {
      count: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.students.filter((s) => matchStudent(where, s)).length
      ),
      findMany: vi.fn(
        async ({
          where,
          skip = 0,
          take,
        }: {
          where?: Record<string, unknown>;
          skip?: number;
          take?: number;
        } = {}) => {
          const matching = state.students
            .filter((s) => matchStudent(where, s))
            .sort((a, b) => (a.rollNumber || '').localeCompare(b.rollNumber || '') || a.fullName.localeCompare(b.fullName));
          const sliced = take !== undefined ? matching.slice(skip, skip + take) : matching.slice(skip);
          return sliced.map(enrichStudent);
        }
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const s = state.students.find((x) => x.id === where.id);
        return s ? enrichStudent(s) : null;
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; batchId?: string; status?: { not?: StudentStatus } };
          data: Record<string, unknown>;
        }) => {
          let count = 0;
          for (const st of state.students) {
            if (st.id !== where.id) continue;
            if (where.batchId && st.batchId !== where.batchId) continue;
            if (where.status?.not && st.status === where.status.not) continue;
            Object.assign(st, data);
            count += 1;
          }
          return { count };
        }
      ),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const s = state.students.find((x) => x.id === where.id)!;
        Object.assign(s, data);
        return enrichStudent(s);
      }),
    },
    studentFeeAssignment: {
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
        state.feeAssignments
          .filter((a) => {
            const st = state.students.find((s) => s.id === a.studentId)!;
            if (where?.status && typeof where.status === 'string' && a.status !== where.status) {
              return false;
            }
            if (where?.student && !matchStudent(where.student as Record<string, unknown>, st)) {
              return false;
            }
            return true;
          })
          .map((a) => ({
            ...a,
            student: enrichStudent(state.students.find((s) => s.id === a.studentId)!),
            academicYear: null,
          }))
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const a = state.feeAssignments.find((x) => x.id === where.id);
        return a ? { ...a, student: enrichStudent(state.students.find((s) => s.id === a.studentId)!) } : null;
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const a = state.feeAssignments.find((x) => x.id === where.id)!;
        return { ...a, payments: state.payments.filter((p) => p.feeAssignmentId === a.id) };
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
            if (where?.status && typeof where.status === 'string' && p.status !== where.status) {
              return false;
            }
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
          feePayment: pay
            ? {
                feeAssignmentId: pay.feeAssignmentId,
                status: pay.status,
                isRefund: pay.isRefund,
                feeAssignment: fa
                  ? {
                      id: fa.id,
                      remainingAmount: fa.remainingAmount,
                      discountAmount: fa.discountAmount,
                      scholarshipAmount: fa.scholarshipAmount,
                      academicYear: { name: '2026-27' },
                    }
                  : null,
              }
            : null,
        };
      }),
    },
    paymentLink: {
      updateMany: vi.fn(
        async ({ where, data }: { where: { studentId: string; status: PaymentLinkStatus }; data: { status: PaymentLinkStatus } }) => {
          let count = 0;
          for (const pl of state.paymentLinks) {
            if (pl.studentId === where.studentId && pl.status === where.status) {
              pl.status = data.status;
              count += 1;
            }
          }
          return { count };
        }
      ),
    },
    activityLog: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const entry = {
          id: `log_${state.activityLogs.length + 1}`,
          createdAt: new Date(),
          ...data,
        };
        state.activityLogs.push(entry);
        return entry;
      }),
      findMany: vi.fn(async () => state.activityLogs),
    },
  };

  return { prisma: client };
});

import { createApp } from '../app.js';
import { env } from '../config/env.js';

const app = createApp();

function signToken(userId: string, tokenId: string) {
  return jwt.sign({ userId, tokenId }, env.jwtSecret, { expiresIn: '1h' });
}

describe('Batch Details Searchable Students & Safe Student Withdrawal', () => {
  beforeEach(() => {
    state.branches = [
      {
        id: 'br_unai',
        code: 'UNAI',
        name: 'Unai',
        address: 'Near Cricket Ground',
        city: 'Unai',
        state: 'Gujarat',
        pincode: '396590',
        phone: '9313400529',
        email: 'unai@lakshya.edu.in',
        isActive: true,
      },
      {
        id: 'br_surat',
        code: 'SURAT',
        name: 'Surat',
        address: 'Ring Road',
        city: 'Surat',
        state: 'Gujarat',
        pincode: '395002',
        phone: '9876543219',
        email: 'surat@lakshya.edu.in',
        isActive: true,
      },
    ];

    state.batches = [
      {
        id: 'bat_dp27',
        code: 'DP27',
        name: 'NEET Dropper',
        timing: '08:00 AM - 12:00 PM',
        capacity: 2,
        courseId: null,
        classId: null,
        branchId: 'br_unai',
        academicYearId: null,
        defaultFee: 50000,
        isActive: true,
        isArchived: false,
        archivedAt: null,
        startDate: null,
        endDate: null,
        createdAt: new Date('2026-04-01'),
      },
      {
        id: 'bat_jee',
        code: 'JEE27',
        name: 'JEE Foundation',
        timing: '02:00 PM - 05:00 PM',
        capacity: 30,
        courseId: null,
        classId: null,
        branchId: 'br_unai',
        academicYearId: null,
        defaultFee: 45000,
        isActive: true,
        isArchived: false,
        archivedAt: null,
        startDate: null,
        endDate: null,
        createdAt: new Date('2026-04-02'),
      },
      {
        id: 'bat_surat',
        code: 'SRT27',
        name: 'Surat Medical',
        timing: '09:00 AM - 01:00 PM',
        capacity: 40,
        courseId: null,
        classId: null,
        branchId: 'br_surat',
        academicYearId: null,
        defaultFee: 55000,
        isActive: true,
        isArchived: false,
        archivedAt: null,
        startDate: null,
        endDate: null,
        createdAt: new Date('2026-04-03'),
      },
    ];

    state.users = [
      {
        id: 'u_super',
        email: 'super@lakshya.edu.in',
        mobile: '9800000001',
        fullName: 'Super Admin',
        roleId: 'role_super',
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
        id: 'u_branch_unai',
        email: 'unai.admin@lakshya.edu.in',
        mobile: '9800000002',
        fullName: 'Unai Branch Admin',
        roleId: 'role_ba',
        roleType: RoleType.BRANCH_ADMIN,
        branchId: 'br_unai',
        isActive: true,
        staffPermissions: null,
        branch: { id: 'br_unai', name: 'Unai', code: 'UNAI' },
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
      {
        id: 'u_branch_surat',
        email: 'surat.admin@lakshya.edu.in',
        mobile: '9800000003',
        fullName: 'Surat Branch Admin',
        roleId: 'role_ba',
        roleType: RoleType.BRANCH_ADMIN,
        branchId: 'br_surat',
        isActive: true,
        staffPermissions: null,
        branch: { id: 'br_surat', name: 'Surat', code: 'SURAT' },
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
      {
        id: 'u_staff',
        email: 'staff@lakshya.edu.in',
        mobile: '9800000004',
        fullName: 'Counter Staff',
        roleId: 'role_staff',
        roleType: RoleType.STAFF,
        branchId: 'br_unai',
        isActive: true,
        staffPermissions: { canViewStudents: true, canEditStudents: true, canCollectFees: true },
        branch: { id: 'br_unai', name: 'Unai', code: 'UNAI' },
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
      {
        id: 'u_teacher',
        email: 'teacher@lakshya.edu.in',
        mobile: '9800000005',
        fullName: 'Physics Faculty',
        roleId: 'role_teacher',
        roleType: RoleType.TEACHER,
        branchId: 'br_unai',
        isActive: true,
        staffPermissions: { canViewStudents: true },
        branch: { id: 'br_unai', name: 'Unai', code: 'UNAI' },
        studentProfile: null,
        parentProfile: null,
        teacherProfile: {
          id: 'tch_1',
          canViewFees: false,
          canExportData: false,
          batches: [{ batchId: 'bat_dp27' }],
        },
      },
      {
        id: 'u_stu_1',
        email: 'urmi@student.edu.in',
        mobile: '9825001101',
        fullName: 'Urmi Dilipbhai Patel',
        roleId: 'role_stu',
        roleType: RoleType.STUDENT,
        branchId: 'br_unai',
        isActive: true,
        staffPermissions: null,
        branch: { id: 'br_unai', name: 'Unai', code: 'UNAI' },
        studentProfile: { id: 'st_urmi', studentCode: 'LA-UNAI-2026-0001' },
        parentProfile: null,
        teacherProfile: null,
      },
    ];

    state.sessions = [
      { id: 's_super', userId: 'u_super', tokenId: 't_super', revokedAt: null, expiresAt: new Date(Date.now() + 3600_000) },
      { id: 's_ba_unai', userId: 'u_branch_unai', tokenId: 't_ba_unai', revokedAt: null, expiresAt: new Date(Date.now() + 3600_000) },
      { id: 's_ba_surat', userId: 'u_branch_surat', tokenId: 't_ba_surat', revokedAt: null, expiresAt: new Date(Date.now() + 3600_000) },
      { id: 's_staff', userId: 'u_staff', tokenId: 't_staff', revokedAt: null, expiresAt: new Date(Date.now() + 3600_000) },
      { id: 's_teacher', userId: 'u_teacher', tokenId: 't_teacher', revokedAt: null, expiresAt: new Date(Date.now() + 3600_000) },
      { id: 's_stu_1', userId: 'u_stu_1', tokenId: 't_stu_1', revokedAt: null, expiresAt: new Date(Date.now() + 3600_000) },
    ];

    state.students = [
      {
        id: 'st_urmi',
        studentCode: 'LA-UNAI-2026-0001',
        rollNumber: '01',
        userId: 'u_stu_1',
        firstName: 'Urmi',
        fatherName: 'Dilipbhai',
        surname: 'Patel',
        fullName: 'Urmi Dilipbhai Patel',
        dob: new Date('2008-05-14'),
        gender: Gender.FEMALE,
        mobile: '9825001101',
        alternateMobile: null,
        email: 'urmi@student.edu.in',
        address: 'Unai',
        branchId: 'br_unai',
        courseId: null,
        classId: null,
        batchId: 'bat_dp27',
        academicYearId: null,
        admissionDate: new Date('2026-06-01'),
        totalCourseFees: 50000,
        discount: 0,
        studentType: StudentType.HOSTELLER,
        status: StudentStatus.ACTIVE,
        isActive: true,
        withdrawnAt: null,
        withdrawnReason: null,
        createdAt: new Date('2026-06-01'),
      },
      {
        id: 'st_aarav',
        studentCode: 'LA-UNAI-2026-0002',
        rollNumber: '12B',
        userId: null,
        firstName: 'Aarav',
        fatherName: 'Maheshbhai',
        surname: 'Desai',
        fullName: 'Aarav Maheshbhai Desai',
        dob: new Date('2008-09-10'),
        gender: Gender.MALE,
        mobile: '9825009988',
        alternateMobile: null,
        email: null,
        address: 'Bansda',
        branchId: 'br_unai',
        courseId: null,
        classId: null,
        batchId: 'bat_dp27',
        academicYearId: null,
        admissionDate: new Date('2026-06-02'),
        totalCourseFees: 50000,
        discount: 0,
        studentType: StudentType.TRAVELLING,
        status: StudentStatus.ACTIVE,
        isActive: true,
        withdrawnAt: null,
        withdrawnReason: null,
        createdAt: new Date('2026-06-02'),
      },
      {
        id: 'st_other_batch',
        studentCode: 'LA-UNAI-2026-0003',
        rollNumber: '01',
        userId: null,
        firstName: 'Urmi',
        fatherName: 'Kishorbhai',
        surname: 'Shah',
        fullName: 'Urmi Kishorbhai Shah',
        dob: new Date('2008-03-20'),
        gender: Gender.FEMALE,
        mobile: '9825007777',
        alternateMobile: null,
        email: null,
        address: 'Navsari',
        branchId: 'br_unai',
        courseId: null,
        classId: null,
        batchId: 'bat_jee',
        academicYearId: null,
        admissionDate: new Date('2026-06-03'),
        totalCourseFees: 45000,
        discount: 0,
        studentType: StudentType.HOSTELLER,
        status: StudentStatus.ACTIVE,
        isActive: true,
        withdrawnAt: null,
        withdrawnReason: null,
        createdAt: new Date('2026-06-03'),
      },
      {
        id: 'st_surat',
        studentCode: 'LA-SURAT-2026-0001',
        rollNumber: '01',
        userId: null,
        firstName: 'Karan',
        fatherName: 'Ramesh',
        surname: 'Joshi',
        fullName: 'Karan Ramesh Joshi',
        dob: new Date('2008-01-11'),
        gender: Gender.MALE,
        mobile: '9876511111',
        alternateMobile: null,
        email: null,
        address: 'Surat',
        branchId: 'br_surat',
        courseId: null,
        classId: null,
        batchId: 'bat_surat',
        academicYearId: null,
        admissionDate: new Date('2026-06-04'),
        totalCourseFees: 55000,
        discount: 0,
        studentType: StudentType.TRAVELLING,
        status: StudentStatus.ACTIVE,
        isActive: true,
        withdrawnAt: null,
        withdrawnReason: null,
        createdAt: new Date('2026-06-04'),
      },
    ];

    state.feeAssignments = [
      {
        id: 'fa_urmi',
        studentId: 'st_urmi',
        academicYearId: null,
        title: 'NEET Dropper',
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
      },
      {
        id: 'fa_aarav',
        studentId: 'st_aarav',
        academicYearId: null,
        title: 'NEET Dropper',
        baseAmount: 50000,
        additionalCharges: 0,
        discountAmount: 0,
        scholarshipAmount: 0,
        lateFeeAmount: 0,
        totalPayable: 50000,
        paidAmount: 10000,
        remainingAmount: 40000,
        status: FeeStatus.PARTIAL,
        dueDate: new Date('2026-12-30'),
        notes: null,
      },
      {
        id: 'fa_other_batch',
        studentId: 'st_other_batch',
        academicYearId: null,
        title: 'JEE Foundation',
        baseAmount: 45000,
        additionalCharges: 0,
        discountAmount: 0,
        scholarshipAmount: 0,
        lateFeeAmount: 0,
        totalPayable: 45000,
        paidAmount: 45000,
        remainingAmount: 0,
        status: FeeStatus.PAID,
        dueDate: new Date('2026-12-30'),
        notes: null,
      },
    ];

    state.payments = [
      {
        id: 'pay_urmi_1',
        studentId: 'st_urmi',
        feeAssignmentId: 'fa_urmi',
        branchId: 'br_unai',
        amount: 20000,
        paymentDate: new Date('2026-06-05T10:00:00Z'),
        paymentMethod: PaymentMethod.CASH,
        referenceNumber: 'CASH-1001',
        idempotencyKey: null,
        status: PaymentRecordStatus.VERIFIED,
        notes: 'Initial cash payment',
        recordedByUserId: 'u_super',
        isCorrection: false,
        isRefund: false,
        correctionReason: null,
      },
      {
        id: 'pay_aarav_1',
        studentId: 'st_aarav',
        feeAssignmentId: 'fa_aarav',
        branchId: 'br_unai',
        amount: 10000,
        paymentDate: new Date('2026-06-06T11:00:00Z'),
        paymentMethod: PaymentMethod.CASH,
        referenceNumber: 'CASH-1002',
        idempotencyKey: null,
        status: PaymentRecordStatus.VERIFIED,
        notes: 'Admission installment',
        recordedByUserId: 'u_super',
        isCorrection: false,
        isRefund: false,
        correctionReason: null,
      },
      {
        id: 'pay_other_1',
        studentId: 'st_other_batch',
        feeAssignmentId: 'fa_other_batch',
        branchId: 'br_unai',
        amount: 45000,
        paymentDate: new Date('2026-06-07T12:00:00Z'),
        paymentMethod: PaymentMethod.CASH,
        referenceNumber: 'CASH-1003',
        idempotencyKey: null,
        status: PaymentRecordStatus.VERIFIED,
        notes: 'Full payment',
        recordedByUserId: 'u_super',
        isCorrection: false,
        isRefund: false,
        correctionReason: null,
      },
    ];

    state.receipts = [
      {
        id: 'rcpt_urmi_1',
        receiptNumber: 'LA-UNAI-26-27-0001',
        feePaymentId: 'pay_urmi_1',
        studentId: 'st_urmi',
        branchId: 'br_unai',
        studentName: 'Urmi Dilipbhai Patel',
        studentCode: 'LA-UNAI-2026-0001',
        className: '',
        courseName: '',
        batchName: 'NEET Dropper',
        totalCourseFees: 50000,
        previouslyPaid: 0,
        amountPaid: 20000,
        amountInWords: 'Rupees Twenty Thousand Only',
        paymentMethod: 'CASH',
        previousBalance: 50000,
        remainingBalance: 30000,
        transactionRef: 'CASH-1001',
        paymentDate: new Date('2026-06-05T10:00:00Z'),
        issuedBy: 'Super Admin',
        createdAt: new Date('2026-06-05T10:00:00Z'),
      },
    ];

    state.paymentLinks = [
      { id: 'pl_urmi_1', studentId: 'st_urmi', status: PaymentLinkStatus.ACTIVE },
    ];
    state.activityLogs = [];
  });

  const superToken = () => signToken('u_super', 't_super');
  const unaiAdminToken = () => signToken('u_branch_unai', 't_ba_unai');
  const suratAdminToken = () => signToken('u_branch_surat', 't_ba_surat');
  const staffToken = () => signToken('u_staff', 't_staff');
  const teacherToken = () => signToken('u_teacher', 't_teacher');
  const studentToken = () => signToken('u_stu_1', 't_stu_1');

  it('supports paginated search in Batch Details by full/partial name, roll number, full Student Reference, mobile, and stays restricted to selected batch', async () => {
    // 1. Search by full & partial student name
    const fullNameRes = await request(app)
      .get('/api/academics/batches/bat_dp27/students?search=Urmi%20Dilipbhai%20Patel')
      .set('Authorization', `Bearer ${unaiAdminToken()}`);
    expect(fullNameRes.status).toBe(200);
    expect(fullNameRes.body.data).toHaveLength(1);
    expect(fullNameRes.body.data[0].id).toBe('st_urmi');

    // 5. Partial name 'Urmi' exists in both bat_dp27 and bat_jee -> must stay restricted to bat_dp27!
    const partialNameRes = await request(app)
      .get('/api/academics/batches/bat_dp27/students?search=Urm')
      .set('Authorization', `Bearer ${unaiAdminToken()}`);
    expect(partialNameRes.status).toBe(200);
    expect(partialNameRes.body.data).toHaveLength(1);
    expect(partialNameRes.body.data[0].id).toBe('st_urmi');
    expect(partialNameRes.body.pagination.total).toBe(1);

    // 2. Partial roll number search ('12' -> matches '12B' only)
    const partialRollRes = await request(app)
      .get('/api/academics/batches/bat_dp27/students?search=12')
      .set('Authorization', `Bearer ${unaiAdminToken()}`);
    expect(partialRollRes.status).toBe(200);
    expect(partialRollRes.body.data).toHaveLength(1);
    expect(partialRollRes.body.data[0].id).toBe('st_aarav');

    // Roll '01' exists in multiple batches -> only bat_dp27 student returned
    const rollRes = await request(app)
      .get('/api/academics/batches/bat_dp27/students?search=01')
      .set('Authorization', `Bearer ${unaiAdminToken()}`);
    expect(rollRes.status).toBe(200);
    expect(rollRes.body.data).toHaveLength(1);
    expect(rollRes.body.data[0].id).toBe('st_urmi');

    // 3. Full Student Reference search
    const refRes = await request(app)
      .get('/api/academics/batches/bat_dp27/students?search=DP27-NEET-DROPPER-UNAI-01')
      .set('Authorization', `Bearer ${unaiAdminToken()}`);
    expect(refRes.status).toBe(200);
    expect(refRes.body.data).toHaveLength(1);
    expect(refRes.body.data[0].studentReference).toBe('DP27-NEET-DROPPER-UNAI-01');

    // 4. Mobile number search
    const mobileRes = await request(app)
      .get('/api/academics/batches/bat_dp27/students?search=9825009988')
      .set('Authorization', `Bearer ${unaiAdminToken()}`);
    expect(mobileRes.status).toBe(200);
    expect(mobileRes.body.data).toHaveLength(1);
    expect(mobileRes.body.data[0].id).toBe('st_aarav');

    // Backend pagination check (page=1&limit=1, page=2&limit=1)
    const page1Res = await request(app)
      .get('/api/academics/batches/bat_dp27/students?page=1&limit=1')
      .set('Authorization', `Bearer ${unaiAdminToken()}`);
    expect(page1Res.status).toBe(200);
    expect(page1Res.body.data).toHaveLength(1);
    expect(page1Res.body.pagination).toEqual({ total: 2, page: 1, limit: 1, totalPages: 2 });

    const page2Res = await request(app)
      .get('/api/academics/batches/bat_dp27/students?page=2&limit=1')
      .set('Authorization', `Bearer ${unaiAdminToken()}`);
    expect(page2Res.status).toBe(200);
    expect(page2Res.body.data).toHaveLength(1);
    expect(page2Res.body.data[0].id).not.toBe(page1Res.body.data[0].id);

    // Cross-batch search blocked for Surat branch admin
    const crossBranchSearch = await request(app)
      .get('/api/academics/batches/bat_dp27/students')
      .set('Authorization', `Bearer ${suratAdminToken()}`);
    expect(crossBranchSearch.status).toBe(403);
  });

  it('safely withdraws a student, preserves payments/receipts, excludes remaining dues, creates audit log, and blocks unauthorized & cross-branch access', async () => {
    // 10. Unauthorized users blocked (Staff even with canEditStudents, Teacher, Student)
    expect(
      (
        await request(app)
          .post('/api/academics/batches/bat_dp27/students/st_urmi/withdraw')
          .set('Authorization', `Bearer ${staffToken()}`)
          .send({ reason: 'Unauthorized attempt' })
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/academics/batches/bat_dp27/students/st_urmi/withdraw')
          .set('Authorization', `Bearer ${teacherToken()}`)
          .send({ reason: 'Unauthorized attempt' })
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/academics/batches/bat_dp27/students/st_urmi/withdraw')
          .set('Authorization', `Bearer ${studentToken()}`)
          .send({ reason: 'Unauthorized attempt' })
      ).status
    ).toBe(403);

    // 11. Cross-branch admin blocked
    const crossWithdraw = await request(app)
      .post('/api/academics/batches/bat_dp27/students/st_urmi/withdraw')
      .set('Authorization', `Bearer ${suratAdminToken()}`)
      .send({ reason: 'Cross branch attempt' });
    expect(crossWithdraw.status).toBe(403);

    // Wrong batch relationship blocked
    const wrongBatchRes = await request(app)
      .post('/api/academics/batches/bat_jee/students/st_urmi/withdraw')
      .set('Authorization', `Bearer ${superToken()}`)
      .send({ reason: 'Wrong batch' });
    expect(wrongBatchRes.status).toBe(400);

    // Verify student NOT withdrawn yet
    expect(state.students[0].status).toBe(StudentStatus.ACTIVE);

    // 6. Authorized Branch Admin withdraws st_urmi from bat_dp27
    const withdrawRes = await request(app)
      .post('/api/academics/batches/bat_dp27/students/st_urmi/withdraw')
      .set('Authorization', `Bearer ${unaiAdminToken()}`)
      .send({ reason: 'Relocated to Ahmedabad' });

    expect(withdrawRes.status).toBe(200);
    expect(withdrawRes.body.withdrawn).toBe(true);
    expect(withdrawRes.body.student).toMatchObject({
      id: 'st_urmi',
      status: 'LEFT',
      isActive: false,
      withdrawnReason: 'Relocated to Ahmedabad',
    });
    expect(withdrawRes.body.financialSummary).toEqual({
      preservedPaidAmount: 20000,
      cancelledUnpaidAmount: 30000,
      cancelledAssignmentCount: 1,
      preservedPaymentCount: 1,
      preservedReceiptCount: 1,
    });

    // Portal login disabled, active sessions revoked, open payment link revoked
    expect(state.users.find((u) => u.id === 'u_stu_1')?.isActive).toBe(false);
    expect(state.sessions.find((s) => s.id === 's_stu_1')?.revokedAt).toBeTruthy();
    expect(state.paymentLinks[0].status).toBe(PaymentLinkStatus.REVOKED);

    // Assignment closed as CANCELLED with 0 remaining & preserved paidAmount (NOT marked PAID!)
    const closedAssign = state.feeAssignments.find((a) => a.id === 'fa_urmi')!;
    expect(closedAssign.status).toBe(FeeStatus.CANCELLED);
    expect(closedAssign.remainingAmount).toBe(0);
    expect(closedAssign.paidAmount).toBe(20000);

    // Duplicate withdrawal prevented
    const dupRes = await request(app)
      .post('/api/academics/batches/bat_dp27/students/st_urmi/withdraw')
      .set('Authorization', `Bearer ${unaiAdminToken()}`)
      .send({ reason: 'Second attempt' });
    expect(dupRes.status).toBe(409);

    // Collecting new cash payment against withdrawn student is blocked
    const collectBlocked = await request(app)
      .post('/api/payments/record')
      .set('Authorization', `Bearer ${unaiAdminToken()}`)
      .send({
        studentId: 'st_urmi',
        feeAssignmentId: 'fa_urmi',
        amount: 5000,
        paymentMethod: 'CASH',
      });
    expect(collectBlocked.status).toBe(409);

    // Audit log recorded with student, batch, admin, timestamp, and reason
    const auditEntry = state.activityLogs.find((l) => l.action === 'STUDENT_WITHDRAWN') as {
      entityId: string;
      userId: string;
      description: string;
      metadata: Record<string, unknown>;
    };
    expect(auditEntry).toBeDefined();
    expect(auditEntry.entityId).toBe('st_urmi');
    expect(auditEntry.userId).toBe('u_branch_unai');
    expect(auditEntry.description).toContain('Relocated to Ahmedabad');
    expect(auditEntry.metadata).toMatchObject({
      studentId: 'st_urmi',
      batchId: 'bat_dp27',
      withdrawnByUserId: 'u_branch_unai',
      withdrawalReason: 'Relocated to Ahmedabad',
      preservedPaidAmount: 20000,
      cancelledUnpaidAmount: 30000,
    });

    // 7. Student disappears from active batch register & active batch capacity drops (2 -> 1)
    const batchStudentsAfter = await request(app)
      .get('/api/academics/batches/bat_dp27/students')
      .set('Authorization', `Bearer ${unaiAdminToken()}`);
    expect(batchStudentsAfter.status).toBe(200);
    expect(batchStudentsAfter.body.data).toHaveLength(1);
    expect(batchStudentsAfter.body.data[0].id).toBe('st_aarav');
    expect(batchStudentsAfter.body.pagination.total).toBe(1);

    const batchDetailAfter = await request(app)
      .get('/api/academics/batches/bat_dp27')
      .set('Authorization', `Bearer ${unaiAdminToken()}`);
    expect(batchDetailAfter.status).toBe(200);
    expect(batchDetailAfter.body.students).toHaveLength(1);
    expect(batchDetailAfter.body.students[0].id).toBe('st_aarav');
    expect(batchDetailAfter.body.financials).toMatchObject({
      studentCount: 1,
      activeStudentCount: 1,
      totalCollected: 30000, // 20k historical Urmi + 10k Aarav preserved
      totalPending: 40000, // Only Aarav's 40k remaining; Urmi's 30k unpaid excluded!
      totalPayable: 70000, // 20k settled historical + 50k active Aarav
    });

    const batchesListAfter = await request(app)
      .get('/api/academics/batches')
      .set('Authorization', `Bearer ${unaiAdminToken()}`);
    expect(batchesListAfter.status).toBe(200);
    const dp27Summary = (batchesListAfter.body as Array<{ id: string; financials: Record<string, number> }>).find(
      (b) => b.id === 'bat_dp27'
    )!;
    expect(dp27Summary.financials).toMatchObject({
      studentCount: 1,
      activeStudentCount: 1,
      totalCollected: 30000,
      totalPending: 40000,
    });

    // 8. Outstanding dues in /api/fees/assignments, /api/dashboard/admin, and /api/reports/summary exclude Urmi's unpaid ₹30,000
    const feeAssignmentsRes = await request(app)
      .get('/api/fees/assignments')
      .set('Authorization', `Bearer ${unaiAdminToken()}`);
    expect(feeAssignmentsRes.status).toBe(200);
    expect((feeAssignmentsRes.body as Array<{ studentId: string }>).map((a) => a.studentId)).not.toContain('st_urmi');

    const dashRes = await request(app)
      .get('/api/dashboard/admin')
      .set('Authorization', `Bearer ${unaiAdminToken()}`);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.kpis).toMatchObject({
      totalStudents: 2, // Aarav + st_other_batch (Urmi excluded; Surat excluded by branch filter)
      totalFeeCollection: 75000, // 20k + 10k + 45k preserved!
      totalPendingFees: 40000, // Only Aarav's remaining 40k; Urmi's 30k excluded!
      totalFeesExpected: 115000, // 20k settled + 50k Aarav + 45k other batch
    });

    // 9 & 12. Historical reports & receipts remain intact and accessible
    const reportsRes = await request(app)
      .get('/api/reports/summary')
      .set('Authorization', `Bearer ${unaiAdminToken()}`);
    expect(reportsRes.status).toBe(200);
    expect(reportsRes.body.totals).toMatchObject({
      totalFilteredCollection: 75000, // All historical cash receipts preserved
      cashCollection: 75000,
      totalPending: 40000, // Only Aarav's 40k open balance
      transactionCount: 3,
    });
    expect(
      (reportsRes.body.pendingReport as Array<{ studentId: string }>).map((r) => r.studentId)
    ).toEqual(['st_aarav']);
    expect(reportsRes.body.transactions).toHaveLength(3);

    const receiptsRes = await request(app)
      .get('/api/receipts')
      .set('Authorization', `Bearer ${unaiAdminToken()}`);
    expect(receiptsRes.status).toBe(200);
    expect(receiptsRes.body).toHaveLength(1);
    expect(receiptsRes.body[0]).toMatchObject({
      id: 'rcpt_urmi_1',
      receiptNumber: 'LA-UNAI-26-27-0001',
      amountPaid: 20000,
      studentReference: 'DP27-NEET-DROPPER-UNAI-01',
    });

    const receiptPdfRes = await request(app)
      .get('/api/receipts/rcpt_urmi_1/pdf')
      .set('Authorization', `Bearer ${unaiAdminToken()}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(receiptPdfRes.status).toBe(200);
    expect(receiptPdfRes.headers['content-type']).toContain('application/pdf');
    expect((receiptPdfRes.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });
});
