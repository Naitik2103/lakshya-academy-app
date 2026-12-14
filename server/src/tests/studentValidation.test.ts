import bcrypt from 'bcryptjs';
import request from 'supertest';
import * as XLSX from 'xlsx';
import { FeeFrequency, RoleType, StudentStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  users: [] as {
    id: string;
    email: string;
    mobile: string | null;
    passwordHash: string;
    fullName: string;
    roleId: string;
    roleType: RoleType;
    branchId: string | null;
    isActive: boolean;
    staffPermissions: null;
    branch: { id: string; name: string; code: string } | null;
    studentProfile: { id: string; studentCode: string } | null;
    parentProfile: null;
    teacherProfile: null;
  }[],
  sessions: [] as {
    id: string;
    userId: string;
    tokenId: string;
    revokedAt: Date | null;
    expiresAt: Date;
  }[],
  students: [] as {
    id: string;
    studentCode: string;
    userId: string | null;
    fullName: string;
    fatherName: string | null;
    motherName: string | null;
    mobile: string;
    alternateMobile: string | null;
    email: string | null;
    address: string | null;
    branchId: string;
    courseId: string | null;
    classId: string | null;
    batchId: string;
    academicYearId: string | null;
    rollNumber?: string | null;
    totalCourseFees: number;
    discount: number;
    feeFrequency: FeeFrequency;
    status: StudentStatus;
    isActive: boolean;
  }[],
  parents: [] as { id: string; userId: string | null; fullName: string; mobile: string; email: string | null }[],
  studentParents: [] as { id: string; studentId: string; parentId: string; relation: string; isPrimary: boolean }[],
  feeAssignments: [] as { id: string; studentId: string; totalPayable: number; remainingAmount: number }[],
  activityLogs: [] as { id: string; action: string }[],
  seqCounter: 0,
}));

vi.mock('../config/prisma.js', () => {
  const matchUser = (where: Record<string, unknown>, u: (typeof state.users)[number]): boolean => {
    if (where.id && typeof where.id === 'string' && u.id !== where.id) return false;
    if (typeof where.isActive === 'boolean' && u.isActive !== where.isActive) return false;
    if (where.OR && Array.isArray(where.OR)) {
      return where.OR.some((clause: Record<string, unknown>) => matchUser(clause, u));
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
      findUnique: vi.fn(async () => ({ id: 'branch_1', name: 'Unai', code: 'UNAI', isActive: true })),
    },
    academicYear: {
      findFirst: vi.fn(async () => ({ id: 'ay_1', name: '2026-27', isCurrent: true })),
      findFirstOrThrow: vi.fn(async () => ({ id: 'ay_1', name: '2026-27', isCurrent: true })),
      findUnique: vi.fn(async () => ({ id: 'ay_1', name: '2026-27', isCurrent: true })),
      findUniqueOrThrow: vi.fn(async () => ({ id: 'ay_1', name: '2026-27', isCurrent: true })),
    },
    academicClass: {
      findUniqueOrThrow: vi.fn(async () => ({ id: 'class_1', name: 'Class 10' })),
    },
    course: {
      findMany: vi.fn(async () => [{ id: 'course_1', code: 'SCI10', name: 'Science 10', defaultFee: 25000 }]),
      findUniqueOrThrow: vi.fn(async () => ({ id: 'course_1', code: 'SCI10', name: 'Science 10', defaultFee: 25000 })),
    },
    batch: {
      findMany: vi.fn(async () => [
        { id: 'batch_1', code: 'B1', name: 'Morning', courseId: 'course_1', classId: 'class_1', branchId: 'branch_1' },
      ]),
      findFirst: vi.fn(async () => ({
        id: 'batch_1',
        code: 'B1',
        name: 'Morning',
        courseId: 'course_1',
        classId: 'class_1',
        branchId: 'branch_1',
      })),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) =>
        where.id === 'batch_simple'
          ? {
              id: 'batch_simple',
              code: 'DP27',
              name: 'NEET Dropper',
              courseId: null,
              classId: null,
              branchId: 'branch_1',
              academicYearId: null,
            }
          : where.id === 'batch_auto'
            ? {
                id: 'batch_auto',
                code: 'NR-01',
                name: 'NEET Rankers',
                courseId: null,
                classId: null,
                branchId: 'branch_1',
                academicYearId: null,
              }
            : {
                id: 'batch_1',
                code: 'B1',
                name: 'Morning',
                courseId: 'course_1',
                classId: 'class_1',
                branchId: 'branch_1',
                academicYearId: 'ay_1',
              }
      ),
    },
    role: {
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { name: RoleType } }) => ({
        id: `role_${where.name.toLowerCase()}`,
        name: where.name,
      })),
    },
    user: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
        state.users.find((u) => matchUser(where, u)) ?? null
      ),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; email?: string } }) => {
        if (where.id) return state.users.find((u) => u.id === where.id) ?? null;
        if (where.email) return state.users.find((u) => u.email.toLowerCase() === where.email!.toLowerCase()) ?? null;
        return null;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const u = state.users.find((x) => x.id === where.id);
        if (!u) throw new Error('User not found');
        Object.assign(u, data);
        return u;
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
      findUnique: vi.fn(async ({ where }: { where: { tokenId: string } }) =>
        state.sessions.find((s) => s.tokenId === where.tokenId) ?? null
      ),
    },
    student: {
      findMany: vi.fn(async () => state.students),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return (
          state.students.find((s) => {
            if (where.OR && Array.isArray(where.OR)) {
              return where.OR.some((clause: Record<string, unknown>) => {
                if (typeof clause.mobile === 'string') return s.mobile === clause.mobile;
                if (typeof clause.studentCode === 'string') return s.studentCode === clause.studentCode;
                return false;
              });
            }
            if (typeof where.batchId === 'string' && where.rollNumber) {
              const targetRoll =
                typeof where.rollNumber === 'object'
                  ? (where.rollNumber as { equals?: string }).equals
                  : String(where.rollNumber);
              return (
                s.branchId === where.branchId &&
                s.batchId === where.batchId &&
                typeof s.rollNumber === 'string' &&
                typeof targetRoll === 'string' &&
                s.rollNumber.toUpperCase() === targetRoll.toUpperCase()
              );
            }
            if (typeof where.mobile === 'string') return s.mobile === where.mobile;
            return false;
          }) ?? null
        );
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const s = state.students.find((x) => x.id === where.id);
        if (!s) return null;
        return {
          ...s,
          branch: { id: s.branchId, name: 'Unai', code: 'UNAI' },
          course: s.courseId ? { id: s.courseId, name: 'Science 10' } : null,
          academicClass: s.classId ? { id: s.classId, name: 'Class 10' } : null,
          batch: { id: s.batchId, name: 'Morning' },
          academicYear: s.academicYearId ? { id: s.academicYearId, name: '2026-27' } : null,
          parents: [],
          feeAssignments: [],
          payments: [],
          receipts: [],
        };
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const student = {
          id: `student_${state.students.length + 1}`,
          studentCode: String(data.studentCode),
          rollNumber: (data.rollNumber as string | null) ?? null,
          userId: (data.userId as string | null) ?? null,
          firstName: (data.firstName as string | null) ?? null,
          fullName: String(data.fullName),
          fatherName: (data.fatherName as string | null) ?? null,
          surname: (data.surname as string | null) ?? null,
          motherName: (data.motherName as string | null) ?? null,
          mobile: String(data.mobile),
          alternateMobile: (data.alternateMobile as string | null) ?? null,
          email: (data.email as string | null) ?? null,
          address: (data.address as string | null) ?? null,
          branchId: String(data.branchId),
          courseId: (data.courseId as string | null) ?? null,
          classId: (data.classId as string | null) ?? null,
          batchId: String(data.batchId),
          academicYearId: (data.academicYearId as string | null) ?? null,
          totalCourseFees: Number(data.totalCourseFees),
          discount: Number(data.discount ?? 0),
          feeFrequency: data.feeFrequency as FeeFrequency,
          status: (data.status as StudentStatus) ?? StudentStatus.ACTIVE,
          isActive: typeof data.isActive === 'boolean' ? data.isActive : true,
        };
        state.students.push(student);
        return student;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const s = state.students.find((x) => x.id === where.id);
        if (!s) throw new Error('Student not found');
        for (const [k, v] of Object.entries(data)) {
          if (v !== undefined) {
            (s as Record<string, unknown>)[k] = v;
          }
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
          id: `parent_${state.parents.length + 1}`,
          userId: null,
          fullName: String(data.fullName),
          mobile: String(data.mobile),
          email: null,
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
          isPrimary: true,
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
    },
    activityLog: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.activityLogs.find((l) => l.id === where.id) ?? null
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: String(data.id ?? `log_${state.activityLogs.length + 1}`), action: String(data.action) };
        state.activityLogs.push(row);
        return row;
      }),
    },
    $transaction: vi.fn(async (arg: unknown) => {
      if (typeof arg === 'function') {
        return (arg as (tx: typeof prismaMock) => Promise<unknown>)(prismaMock);
      }
      return [];
    }),
  };

  return { prisma: prismaMock };
});

vi.mock('../services/sequenceService.js', () => ({
  nextStudentCode: vi.fn(async () => {
    state.seqCounter += 1;
    return `LA-UNAI-2026-000${state.seqCounter}`;
  }),
  nextReceiptNumber: vi.fn(async () => 'LA-UNAI-26-27-0001'),
}));

vi.mock('../services/feeCalculator.js', () => ({
  computeFeeLedger: vi.fn(({ baseAmount, discountAmount }: { baseAmount: number; discountAmount: number }) => ({
    totalPayable: Math.max(0, baseAmount - discountAmount),
    remainingAmount: Math.max(0, baseAmount - discountAmount),
    status: 'PENDING',
  })),
  recalculateAssignmentTx: vi.fn(async (_tx: unknown, id: string) => ({ id, remainingAmount: 10000 })),
  roundMoney: (n: number) => Math.round(n * 100) / 100,
}));

vi.mock('../services/notificationService.js', () => ({
  notifyStudentAndParents: vi.fn(async () => undefined),
}));

import { createApp } from '../app.js';
import {
  validateOptionalMobile,
  validateOptionalName,
  validateRequiredMobile,
  validateRequiredName,
} from '../utils/studentValidation.js';
import {
  type EditStudentFormState,
  evaluateEditStudentForm,
  splitStudentFullName,
} from '../../../mobile/src/utils/studentValidation.js';

const app = createApp();

describe('Student Name & 10-Digit Mobile Validation', () => {
  let adminToken = '';

  beforeEach(async () => {
    state.users = [];
    state.sessions = [];
    state.students = [];
    state.parents = [];
    state.studentParents = [];
    state.feeAssignments = [];
    state.activityLogs = [];
    state.seqCounter = 0;

    const adminHash = await bcrypt.hash('AdminPass@2026', 10);
    state.users.push({
      id: 'admin_1',
      email: 'arjun.mehta@lakshyaacademy.edu.in',
      mobile: '9822000001',
      passwordHash: adminHash,
      fullName: 'Arjun Mehta',
      roleId: 'role_super_admin',
      roleType: RoleType.SUPER_ADMIN,
      branchId: 'branch_1',
      isActive: true,
      staffPermissions: null,
      branch: { id: 'branch_1', name: 'Unai', code: 'UNAI' },
      studentProfile: null,
      parentProfile: null,
      teacherProfile: null,
    });

    const loginRes = await request(app).post('/api/auth/login').send({
      identifier: 'arjun.mehta@lakshyaacademy.edu.in',
      password: 'AdminPass@2026',
    });
    expect(loginRes.status).toBe(200);
    adminToken = loginRes.body.token;
  });

  it('validates names (English, multi-word, Unicode Indian scripts) and rejects digits/symbols/empty', () => {
    for (const valid of ['Raju', 'Patel', 'Mahesh Patel', 'Kiran Patel', '  Mahesh Patel  ', 'રાજુ પટેલ', 'राजू पटेल']) {
      expect(validateRequiredName(valid, 'First name')).toBeNull();
    }

    for (const invalid of ['Raju123', 'Patel@123', 'Mahesh#Patel', '12345', '   ', '', 'Raju_Patel', 'A. Patel']) {
      expect(validateRequiredName(invalid, 'First name')).toBeTruthy();
    }

    expect(validateOptionalName('', "Mother's name")).toBeNull();
    expect(validateOptionalName('   ', "Mother's name")).toBeTruthy();
    expect(validateOptionalName('Sunita@123', "Mother's name")).toBeTruthy();
    expect(validateOptionalName('Sunita Patel', "Mother's name")).toBeNull();
  });

  it('enforces exact 10-digit mobile validation without accepting spaces, +, dashes, or letters', () => {
    expect(validateRequiredMobile('9876543210')).toBeNull();
    expect(validateOptionalMobile('')).toBeNull();
    expect(validateOptionalMobile('9876543211')).toBeNull();

    for (const invalid of ['987654321', '98765432100', '98765abc10', '+919876543210', '98765 43210', '98765-43210', '(98765)43210', '']) {
      expect(validateRequiredMobile(invalid)).toBeTruthy();
    }

    expect(validateOptionalMobile('98765 43210')).toBeTruthy();
    expect(validateOptionalMobile('98765abc10')).toBeTruthy();
  });

  it('rejects invalid names and non-10-digit mobile numbers on POST /api/students with HTTP 400', async () => {
    const basePayload = {
      firstName: 'Mahesh',
      lastName: 'Patel',
      fatherName: 'Ramesh Patel',
      motherName: 'Geeta Patel',
      rollNumber: '01',
      dob: '2009-05-14',
      gender: 'MALE',
      mobile: '9876543210',
      address: 'Main Road Unai',
      branchId: 'branch_1',
      courseId: 'course_1',
      classId: 'class_1',
      batchId: 'batch_1',
      studentType: 'HOSTELLER',
      totalCourseFees: 25000,
    };

    const invalidCases: Array<{ override: Record<string, unknown>; expectedPath: string }> = [
      { override: { firstName: 'Raju123' }, expectedPath: 'firstName' },
      { override: { lastName: 'Patel@123' }, expectedPath: 'lastName' },
      { override: { fatherName: 'Mahesh#Patel' }, expectedPath: 'fatherName' },
      { override: { motherName: '12345' }, expectedPath: 'motherName' },
      { override: { firstName: '   ' }, expectedPath: 'firstName' },
      { override: { mobile: '987654321' }, expectedPath: 'mobile' },
      { override: { mobile: '98765432100' }, expectedPath: 'mobile' },
      { override: { mobile: '98765abc10' }, expectedPath: 'mobile' },
      { override: { mobile: '+919876543210' }, expectedPath: 'mobile' },
      { override: { mobile: '98765 43210' }, expectedPath: 'mobile' },
      { override: { alternateMobile: '98765-43210' }, expectedPath: 'alternateMobile' },
    ];

    for (const tc of invalidCases) {
      const res = await request(app)
        .post('/api/students')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ ...basePayload, ...tc.override });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
      expect(res.body.details.some((d: { path: string }) => d.path === tc.expectedPath)).toBe(true);
    }

    expect(state.students).toHaveLength(0);
  });

  it('accepts valid trimmed names and 10-digit mobile on POST and PUT /api/students', async () => {
    const createRes = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: '  Mahesh  ',
        lastName: '  Patel  ',
        fatherName: '  Kiran Patel  ',
        motherName: '  Rekha Patel  ',
        rollNumber: 'a-01',
        dob: '2009-05-14',
        gender: 'MALE',
        mobile: '9876543210',
        address: 'Station Road, Unai',
        branchId: 'branch_1',
        courseId: 'course_1',
        classId: 'class_1',
        batchId: 'batch_1',
        studentType: 'HOSTELLER',
        totalCourseFees: 25000,
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.fullName).toBe('Mahesh Kiran Patel');
    expect(createRes.body.rollNumber).toBe('A-01');
    expect(createRes.body.fatherName).toBe('Kiran Patel');
    expect(createRes.body.motherName).toBe('Rekha Patel');
    expect(createRes.body.mobile).toBe('9876543210');

    const studentId = createRes.body.id as string;

    const badUpdate = await request(app)
      .put(`/api/students/${studentId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Mahesh',
        lastName: 'Patel@1',
        mobile: '98765 43210',
      });
    expect(badUpdate.status).toBe(400);

    const statusOnlyUpdate = await request(app)
      .put(`/api/students/${studentId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'INACTIVE' });
    expect(statusOnlyUpdate.status).toBe(200);
    expect(statusOnlyUpdate.body.status).toBe('INACTIVE');

    const goodUpdate = await request(app)
      .put(`/api/students/${studentId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: '  Raju  ',
        lastName: '  Desai  ',
        fatherName: '  Narendra Desai  ',
        motherName: '  Meena Desai  ',
        mobile: '9898989898',
        status: 'ACTIVE',
      });
    expect(goodUpdate.status).toBe(200);
    expect(goodUpdate.body.fullName).toBe('Raju Narendra Desai');
    expect(goodUpdate.body.mobile).toBe('9898989898');
  });

  it('rejects invalid Excel import rows in /import/preview and /import/commit without stripping characters', async () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet([
      {
        'Full Name': 'Kiran Patel',
        "Father's Name": 'Suresh Patel',
        "Mother's Name": 'Kavita Patel',
        Mobile: '9876543210',
      },
      {
        'Full Name': 'Raju123',
        "Father's Name": 'Suresh@1',
        Mobile: '+919876543210',
      },
      {
        'Full Name': 'Ramesh Patel',
        "Father's Name": 'Mohan Patel',
        Mobile: '98765 43210',
      },
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Students');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const previewRes = await request(app)
      .post('/api/students/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', buffer, 'students.xlsx');

    expect(previewRes.status).toBe(200);
    expect(previewRes.body.validCount).toBe(1);
    expect(previewRes.body.invalidCount).toBe(2);
    expect(previewRes.body.rows[0].isValid).toBe(true);
    expect(previewRes.body.rows[1].isValid).toBe(false);
    expect(previewRes.body.rows[2].isValid).toBe(false);

    const badCommitRes = await request(app)
      .post('/api/students/import/commit')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        rows: [
          {
            rowNumber: 2,
            fullName: 'Mahesh#Patel',
            fatherName: 'Suresh',
            mobile: '98765 43210',
          },
        ],
      });
    expect(badCommitRes.status).toBe(400);
    expect(badCommitRes.body.error).toBe('Validation failed');
  });

  it('handles backward-compatible dirty-field Edit Student validation and changed-only PUT payloads across all 10 scenarios', async () => {
    const seedLegacyStudent = (overrides: Partial<(typeof state.students)[number]>) => {
      const s = {
        id: `legacy_${state.students.length + 1}`,
        studentCode: `LA-2026-000${state.students.length + 1}`,
        userId: null,
        fullName: 'Raju',
        fatherName: 'Mohanlal',
        motherName: null,
        mobile: '9876543210',
        alternateMobile: null,
        email: null,
        address: 'Main Road',
        branchId: 'branch_1',
        courseId: 'course_1',
        classId: 'class_1',
        batchId: 'batch_1',
        academicYearId: 'ay_1',
        totalCourseFees: 20000,
        discount: 0,
        feeFrequency: FeeFrequency.QUARTERLY,
        status: StudentStatus.ACTIVE,
        isActive: true,
        ...overrides,
      };
      state.students.push(s);
      return s;
    };

    const toInitial = (s: (typeof state.students)[number]): EditStudentFormState => {
      const { firstName, lastName } = splitStudentFullName(s.fullName);
      return {
        firstName,
        lastName,
        fatherName: s.fatherName || '',
        motherName: s.motherName || '',
        mobile: s.mobile || '',
        alternateMobile: s.alternateMobile || '',
        status: s.status,
      };
    };

    // 1 & 8. Existing "Raju" -> change only status -> payload contains only { status } & PUT succeeds
    const raju = seedLegacyStudent({ fullName: 'Raju', fatherName: 'Kishore' });
    const rajuInit = toInitial(raju);
    const scen1 = evaluateEditStudentForm({ ...rajuInit, status: 'INACTIVE' }, rajuInit);
    expect(scen1.hasErrors).toBe(false);
    expect(scen1.payload).toEqual({ status: 'INACTIVE' });
    const res1 = await request(app)
      .put(`/api/students/${raju.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(scen1.payload);
    expect(res1.status).toBe(200);
    expect(res1.body.fullName).toBe('Raju');
    expect(res1.body.status).toBe('INACTIVE');

    // 2 & 9. Existing "Raju" -> change only mobile -> payload contains only { mobile } & PUT succeeds
    const rajuInit2 = toInitial(raju);
    const scen2 = evaluateEditStudentForm({ ...rajuInit2, mobile: '9876500001' }, rajuInit2);
    expect(scen2.hasErrors).toBe(false);
    expect(scen2.payload).toEqual({ mobile: '9876500001' });
    const res2 = await request(app)
      .put(`/api/students/${raju.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(scen2.payload);
    expect(res2.status).toBe(200);
    expect(res2.body.fullName).toBe('Raju');
    expect(res2.body.mobile).toBe('9876500001');

    // 3. Existing "A. Patel" -> change status without modifying name -> succeeds without error
    const aPatel = seedLegacyStudent({ fullName: 'A. Patel', fatherName: 'R. Patel' });
    const aPatelInit = toInitial(aPatel);
    const scen3 = evaluateEditStudentForm({ ...aPatelInit, status: 'COMPLETED' }, aPatelInit);
    expect(scen3.hasErrors).toBe(false);
    expect(scen3.payload).toEqual({ status: 'COMPLETED' });
    const res3 = await request(app)
      .put(`/api/students/${aPatel.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(scen3.payload);
    expect(res3.status).toBe(200);
    expect(res3.body.fullName).toBe('A. Patel');
    expect(res3.body.status).toBe('COMPLETED');

    // 4. Existing student with missing Father's Name -> change mobile -> succeeds without forcing fatherName
    const noFather = seedLegacyStudent({ fullName: 'Kiran Patel', fatherName: null });
    const noFatherInit = toInitial(noFather);
    const scen4 = evaluateEditStudentForm({ ...noFatherInit, mobile: '9876500002' }, noFatherInit);
    expect(scen4.hasErrors).toBe(false);
    expect(scen4.payload).toEqual({ mobile: '9876500002' });
    const res4 = await request(app)
      .put(`/api/students/${noFather.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(scen4.payload);
    expect(res4.status).toBe(200);
    expect(res4.body.mobile).toBe('9876500002');
    expect(res4.body.fatherName).toBeNull();

    // 5. Existing "Mahesh Kumar Patel" -> update another field without changing name
    const mahesh = seedLegacyStudent({ fullName: 'Mahesh Kumar Patel', fatherName: 'Suresh Patel' });
    const maheshInit = toInitial(mahesh);
    expect(maheshInit.firstName).toBe('Mahesh');
    expect(maheshInit.lastName).toBe('Kumar Patel');
    const scen5 = evaluateEditStudentForm({ ...maheshInit, motherName: 'Rekha Patel' }, maheshInit);
    expect(scen5.hasErrors).toBe(false);
    expect(scen5.payload).toEqual({ motherName: 'Rekha Patel' });
    const res5 = await request(app)
      .put(`/api/students/${mahesh.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(scen5.payload);
    expect(res5.status).toBe(200);
    expect(res5.body.fullName).toBe('Mahesh Kumar Patel');
    expect(res5.body.motherName).toBe('Rekha Patel');

    // 6. Change a name to invalid value -> rejected client-side and backend returns HTTP 400
    const scen6 = evaluateEditStudentForm({ ...maheshInit, firstName: 'Mahesh123' }, maheshInit);
    expect(scen6.hasErrors).toBe(true);
    expect(scen6.errors.firstName).toBeTruthy();
    const res6 = await request(app)
      .put(`/api/students/${mahesh.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ firstName: 'Mahesh123', lastName: 'Kumar Patel', fullName: 'Mahesh123 Kumar Patel' });
    expect(res6.status).toBe(400);

    // 7. Change mobile to 9 or 11 digits -> rejected client-side and backend returns HTTP 400
    const scen7a = evaluateEditStudentForm({ ...maheshInit, mobile: '987654321' }, maheshInit);
    const scen7b = evaluateEditStudentForm({ ...maheshInit, mobile: '98765432100' }, maheshInit);
    expect(scen7a.hasErrors).toBe(true);
    expect(scen7a.errors.mobile).toBeTruthy();
    expect(scen7b.hasErrors).toBe(true);
    expect(scen7b.errors.mobile).toBeTruthy();
    const res7a = await request(app)
      .put(`/api/students/${mahesh.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ mobile: '987654321' });
    const res7b = await request(app)
      .put(`/api/students/${mahesh.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ mobile: '98765432100' });
    expect(res7a.status).toBe(400);
    expect(res7b.status).toBe(400);

    // 10. Change first and last name -> saves combined fullName cleanly
    const scen10 = evaluateEditStudentForm(
      { ...maheshInit, firstName: '  Kiran  ', lastName: '  Desai Patel  ' },
      maheshInit
    );
    expect(scen10.hasErrors).toBe(false);
    expect(scen10.payload).toEqual({
      firstName: 'Kiran',
      surname: 'Desai Patel',
      fullName: 'Kiran Suresh Patel Desai Patel',
    });

    // 10b. splitStudentFullName extracts middle fatherName cleanly when present
    expect(splitStudentFullName('Jahanavi Rajubhai Patel', 'Rajubhai')).toEqual({
      firstName: 'Jahanavi',
      lastName: 'Patel',
    });

    // 11. Legacy single-word "Raju" -> change only firstName -> omits empty surname and PUT succeeds
    const scen11 = evaluateEditStudentForm({ ...rajuInit, firstName: 'Rajesh' }, rajuInit);
    expect(scen11.hasErrors).toBe(false);
    expect(scen11.payload).toEqual({
      firstName: 'Rajesh',
      fullName: 'Rajesh',
    });
    expect('surname' in scen11.payload).toBe(false);
    const res11 = await request(app)
      .put(`/api/students/${raju.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(scen11.payload);
    expect(res11.status).toBe(200);
    expect(res11.body.fullName).toBe('Rajesh');
    const res10 = await request(app)
      .put(`/api/students/${mahesh.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(scen10.payload);
    expect(res10.status).toBe(200);
    expect(res10.body.fullName).toBe('Kiran Suresh Patel Desai Patel');
  });

  it('admits student directly to a Batch without branchId, courseId, classId, or academicYearId and enforces batch roll uniqueness', async () => {
    const res1 = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Urmi',
        fatherName: 'Dilipbhai',
        surname: 'Patel',
        rollNumber: '01',
        dob: '2009-04-10',
        gender: 'FEMALE',
        mobile: '9876512345',
        address: 'Near Station, Unai',
        batchId: 'batch_simple',
        studentType: 'TRAVELLING',
        totalCourseFees: 45000,
      });

    expect(res1.status).toBe(201);
    expect(res1.body.fullName).toBe('Urmi Dilipbhai Patel');
    expect(res1.body.branchId).toBe('branch_1');
    expect(res1.body.batchId).toBe('batch_simple');
    expect(res1.body.studentReference).toBe('DP27-NEET-DROPPER-UNAI-01');
    expect(res1.body.courseId).toBeNull();
    expect(res1.body.classId).toBeNull();
    expect(res1.body.academicYearId).toBeNull();

    const autoBatchStudent = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Kavya',
        fatherName: 'Sureshbhai',
        surname: 'Desai',
        rollNumber: '05',
        dob: '2009-03-22',
        gender: 'FEMALE',
        mobile: '9876512349',
        address: 'College Road, Unai',
        batchId: 'batch_auto',
        studentType: 'HOSTELLER',
        totalCourseFees: 48000,
      });

    expect(autoBatchStudent.status).toBe(201);
    expect(autoBatchStudent.body.branchId).toBe('branch_1');
    expect(autoBatchStudent.body.studentReference).toBe('NR-01-NEET-RANKERS-UNAI-05');

    const dupRoll = await request(app)
      .post('/api/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Priya',
        fatherName: 'Rameshbhai',
        surname: 'Patel',
        rollNumber: '01',
        dob: '2009-06-15',
        gender: 'FEMALE',
        mobile: '9876512346',
        address: 'Main Road, Unai',
        batchId: 'batch_simple',
        studentType: 'HOSTELLER',
        totalCourseFees: 45000,
      });

    expect(dupRoll.status).toBe(409);
    expect(dupRoll.body.error).toContain('Roll Number 01 is already assigned in this batch');
  });
});
