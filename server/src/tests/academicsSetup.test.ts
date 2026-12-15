import jwt from 'jsonwebtoken';
import request from 'supertest';
import * as XLSX from 'xlsx';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RoleType } from '@prisma/client';

interface MemBranch {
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
  createdAt: Date;
}

interface MemCourse {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  durationMonths: number;
  defaultFee: number;
  branchId: string | null;
  isActive: boolean;
  createdAt: Date;
}

interface MemClass {
  id: string;
  name: string;
  level?: string | null;
  courseId: string;
  branchId: string;
  isActive: boolean;
  createdAt: Date;
}

interface MemBatch {
  id: string;
  code: string;
  name: string;
  timing: string;
  capacity: number;
  courseId: string | null;
  classId: string | null;
  branchId: string;
  academicYearId: string | null;
  startDate: Date | null;
  endDate: Date | null;
  defaultFee: number | null;
  isActive: boolean;
  isArchived: boolean;
  archivedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
}

interface MemStudent {
  id: string;
  studentCode: string;
  rollNumber: string | null;
  firstName: string | null;
  fatherName: string | null;
  surname: string | null;
  fullName: string;
  mobile: string;
  email: string | null;
  studentType: 'HOSTELLER' | 'TRAVELLING' | null;
  status: 'ACTIVE' | 'INACTIVE' | 'DROPPED' | 'COMPLETED';
  isActive: boolean;
  admissionDate: Date;
  branchId: string;
  batchId: string;
  feeAssignments: Array<{
    id: string;
    totalPayable: number;
    paidAmount: number;
    remainingAmount: number;
    status: string;
    dueDate: Date | null;
  }>;
}

const mem = vi.hoisted(() => ({
  users: new Map<string, Record<string, unknown>>(),
  branches: new Map<string, MemBranch>(),
  courses: new Map<string, MemCourse>(),
  classes: new Map<string, MemClass>(),
  batches: new Map<string, MemBatch>(),
  students: new Map<string, MemStudent>(),
  years: new Map<string, { id: string; name: string; startDate: Date; endDate: Date; isCurrent: boolean }>(),
  batchStudentCounts: new Map<string, number>(),
  batchVerifiedPaymentCounts: new Map<string, number>(),
  batchFeeAssignmentCounts: new Map<string, number>(),
  batchReceiptCounts: new Map<string, number>(),
  batchTeacherCounts: new Map<string, number>(),
  seq: 1,
}));

vi.mock('../services/auditLog.js', () => ({
  recordAuditLog: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../config/prisma.js', () => {
  const nextId = (prefix: string) => `${prefix}_${mem.seq++}`;

  const prismaMock = {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => mem.users.get(where.id) ?? null),
    },
    branch: {
      findMany: vi.fn(async ({ where }: { where?: { id?: string } }) => {
        const all = Array.from(mem.branches.values());
        const filtered = where?.id ? all.filter((b) => b.id === where.id) : all;
        return filtered.map((b) => ({
          ...b,
          users: [],
          _count: { students: 0, teachers: 0, batches: 0 },
        }));
      }),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; code?: string } }) => {
        if (where.id) return mem.branches.get(where.id) ?? null;
        if (where.code) {
          return Array.from(mem.branches.values()).find((b) => b.code === where.code) ?? null;
        }
        return null;
      }),
      create: vi.fn(async ({ data }: { data: Omit<MemBranch, 'id' | 'isActive' | 'createdAt'> & { isActive?: boolean } }) => {
        const created: MemBranch = {
          ...data,
          id: nextId('br'),
          isActive: data.isActive ?? true,
          createdAt: new Date(),
        };
        mem.branches.set(created.id, created);
        return created;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<MemBranch> }) => {
        const curr = mem.branches.get(where.id)!;
        const next = { ...curr, ...data };
        mem.branches.set(where.id, next);
        return next;
      }),
    },
    course: {
      findMany: vi.fn(async () =>
        Array.from(mem.courses.values()).map((c) => ({
          ...c,
          branch: c.branchId ? { id: c.branchId, name: mem.branches.get(c.branchId)?.name ?? '' } : null,
          _count: { students: 0, batches: 0, classes: 0 },
        }))
      ),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; code?: string } }) => {
        if (where.id) return mem.courses.get(where.id) ?? null;
        if (where.code) {
          return Array.from(mem.courses.values()).find((c) => c.code === where.code) ?? null;
        }
        return null;
      }),
      create: vi.fn(async ({ data }: { data: Omit<MemCourse, 'id' | 'isActive' | 'createdAt'> & { isActive?: boolean } }) => {
        const created: MemCourse = {
          ...data,
          id: nextId('crs'),
          isActive: data.isActive ?? true,
          createdAt: new Date(),
        };
        mem.courses.set(created.id, created);
        return created;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<MemCourse> }) => {
        const curr = mem.courses.get(where.id)!;
        const next = { ...curr, ...data };
        mem.courses.set(where.id, next);
        return next;
      }),
    },
    academicClass: {
      findMany: vi.fn(async () =>
        Array.from(mem.classes.values()).map((cl) => ({
          ...cl,
          course: { id: cl.courseId, name: mem.courses.get(cl.courseId)?.name ?? '' },
          branch: { id: cl.branchId, name: mem.branches.get(cl.branchId)?.name ?? '' },
          _count: { batches: 0, students: 0 },
        }))
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => mem.classes.get(where.id) ?? null),
      create: vi.fn(async ({ data }: { data: Omit<MemClass, 'id' | 'isActive' | 'createdAt'> & { isActive?: boolean } }) => {
        const created: MemClass = {
          ...data,
          id: nextId('cls'),
          isActive: data.isActive ?? true,
          createdAt: new Date(),
        };
        mem.classes.set(created.id, created);
        return {
          ...created,
          course: { id: created.courseId, name: mem.courses.get(created.courseId)?.name ?? '' },
          branch: { id: created.branchId, name: mem.branches.get(created.branchId)?.name ?? '' },
          _count: { batches: 0, students: 0 },
        };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<MemClass> }) => {
        const curr = mem.classes.get(where.id)!;
        const next = { ...curr, ...data };
        mem.classes.set(where.id, next);
        return {
          ...next,
          course: { id: next.courseId, name: mem.courses.get(next.courseId)?.name ?? '' },
          branch: { id: next.branchId, name: mem.branches.get(next.branchId)?.name ?? '' },
          _count: { batches: 0, students: 0 },
        };
      }),
    },
    academicYear: {
      findMany: vi.fn(async () => Array.from(mem.years.values())),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => mem.years.get(where.id) ?? null),
    },
    batch: {
      findMany: vi.fn(async ({ where }: { where?: { branchId?: string; isArchived?: boolean; isActive?: boolean; deletedAt?: Date | null } } = {}) => {
        const all = Array.from(mem.batches.values()).filter((b) => {
          if (where?.branchId && b.branchId !== where.branchId) return false;
          if (where?.isArchived !== undefined && b.isArchived !== where.isArchived) return false;
          if (where?.isActive !== undefined && b.isActive !== where.isActive) return false;
          if (where?.deletedAt === null && b.deletedAt !== null) return false;
          return true;
        });
        return all.map((b) => {
          const br = mem.branches.get(b.branchId) ?? null;
          const ay = b.academicYearId ? mem.years.get(b.academicYearId) ?? null : null;
          const batchStudents = Array.from(mem.students.values()).filter((s) => s.batchId === b.id);
          return {
            ...b,
            branch: br ? { id: br.id, name: br.name, code: br.code } : null,
            course: null,
            academicClass: null,
            academicYear: ay ? { id: ay.id, name: ay.name } : null,
            teachers: [],
            students: batchStudents.map((s) => ({
              id: s.id,
              status: s.status,
              isActive: s.isActive,
              feeAssignments: s.feeAssignments,
            })),
            _count: {
              students: mem.batchStudentCounts.get(b.id) ?? batchStudents.length,
              teachers: mem.batchTeacherCounts.get(b.id) ?? 0,
            },
          };
        });
      }),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; code?: string } }) => {
        if (where.id) {
          const b = mem.batches.get(where.id);
          if (!b) return null;
          const br = mem.branches.get(b.branchId) ?? null;
          const ay = b.academicYearId ? mem.years.get(b.academicYearId) ?? null : null;
          const batchStudents = Array.from(mem.students.values()).filter((s) => s.batchId === b.id);
          return {
            ...b,
            branch: br
              ? {
                  id: br.id,
                  name: br.name,
                  code: br.code,
                  address: br.address,
                  city: br.city,
                  state: br.state,
                  pincode: br.pincode,
                  phone: br.phone,
                  email: br.email,
                }
              : null,
            course: null,
            academicClass: null,
            academicYear: ay ? { id: ay.id, name: ay.name } : null,
            teachers: [],
            students: batchStudents,
            _count: {
              students: mem.batchStudentCounts.get(b.id) ?? batchStudents.length,
              teachers: mem.batchTeacherCounts.get(b.id) ?? 0,
            },
          };
        }
        if (where.code) {
          return Array.from(mem.batches.values()).find((b) => b.code === where.code) ?? null;
        }
        return null;
      }),
      create: vi.fn(async ({ data }: { data: Omit<MemBatch, 'id' | 'isArchived' | 'archivedAt' | 'deletedAt' | 'createdAt'> }) => {
        const created: MemBatch = {
          ...data,
          id: nextId('bat'),
          isArchived: false,
          archivedAt: null,
          deletedAt: null,
          createdAt: new Date(),
        };
        mem.batches.set(created.id, created);
        return created;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<MemBatch> }) => {
        const curr = mem.batches.get(where.id)!;
        const next = { ...curr, ...data };
        mem.batches.set(where.id, next);
        return next;
      }),
      updateMany: vi.fn(async ({ where, data }: { where: { id?: string; deletedAt?: Date | null }; data: Partial<MemBatch> }) => {
        let count = 0;
        for (const [id, curr] of mem.batches.entries()) {
          if (where.id && curr.id !== where.id) continue;
          if (where.deletedAt !== undefined) {
            if (where.deletedAt === null && curr.deletedAt !== null) continue;
            if (where.deletedAt !== null) {
              const targetMs = where.deletedAt instanceof Date ? where.deletedAt.getTime() : null;
              const currMs = curr.deletedAt instanceof Date ? curr.deletedAt.getTime() : null;
              if (targetMs !== currMs) continue;
            }
          }
          mem.batches.set(id, { ...curr, ...data });
          count += 1;
        }
        return { count };
      }),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        mem.batches.delete(where.id);
        return { id: where.id };
      }),
    },
    student: {
      count: vi.fn(async ({ where }: { where?: { batchId?: string } }) => {
        const batchId = where?.batchId;
        return batchId ? mem.batchStudentCounts.get(batchId) ?? 0 : 0;
      }),
    },
    feePayment: {
      groupBy: vi.fn(async () => []),
      count: vi.fn(async ({ where }: { where?: { student?: { batchId?: string } } }) => {
        const batchId = where?.student?.batchId;
        return batchId ? mem.batchVerifiedPaymentCounts.get(batchId) ?? 0 : 0;
      }),
    },
    studentFeeAssignment: {
      findMany: vi.fn(async () => []),
      count: vi.fn(async ({ where }: { where?: { student?: { batchId?: string } } }) => {
        const batchId = where?.student?.batchId;
        return batchId ? mem.batchFeeAssignmentCounts.get(batchId) ?? 0 : 0;
      }),
    },
    receipt: {
      count: vi.fn(async ({ where }: { where?: { student?: { batchId?: string } } }) => {
        const batchId = where?.student?.batchId;
        return batchId ? mem.batchReceiptCounts.get(batchId) ?? 0 : 0;
      }),
    },
    teacherBatch: {
      count: vi.fn(async ({ where }: { where?: { batchId?: string } }) => {
        const batchId = where?.batchId;
        return batchId ? mem.batchTeacherCounts.get(batchId) ?? 0 : 0;
      }),
    },
    activityLog: {
      findUnique: vi.fn(async () => null),
    },
    academySettings: {
      findUnique: vi.fn(async () => null),
    },
    $transaction: vi.fn(async (cb: (tx: typeof prismaMock) => Promise<unknown>) => cb(prismaMock)),
  };

  return { prisma: prismaMock };
});

import { createApp } from '../app.js';
import { env } from '../config/env.js';

const app = createApp();

function signToken(userId: string, roleType: RoleType) {
  return jwt.sign({ userId, roleType }, env.jwtSecret, { expiresIn: '1h' });
}

describe('Academic Setup Master Data CRUD & Validation (Mocked Prisma)', () => {
  let superToken = '';
  let branchAdminToken = '';
  let studentToken = '';

  beforeEach(() => {
    mem.users.clear();
    mem.branches.clear();
    mem.courses.clear();
    mem.classes.clear();
    mem.batches.clear();
    mem.students.clear();
    mem.years.clear();
    mem.batchStudentCounts.clear();
    mem.batchVerifiedPaymentCounts.clear();
    mem.batchFeeAssignmentCounts.clear();
    mem.batchReceiptCounts.clear();
    mem.batchTeacherCounts.clear();
    mem.seq = 1;

    mem.years.set('ay_2026', {
      id: 'ay_2026',
      name: '2026-27',
      startDate: new Date('2026-04-01'),
      endDate: new Date('2027-03-31'),
      isCurrent: true,
    });

    mem.users.set('u_super', {
      id: 'u_super',
      email: 'super@test.local',
      fullName: 'Super Admin',
      roleType: RoleType.SUPER_ADMIN,
      branchId: null,
      isActive: true,
      staffPermissions: null,
      studentProfile: null,
      parentProfile: null,
      teacherProfile: null,
    });

    mem.users.set('u_branch', {
      id: 'u_branch',
      email: 'branch@test.local',
      fullName: 'Branch Admin',
      roleType: RoleType.BRANCH_ADMIN,
      branchId: 'br_1',
      isActive: true,
      staffPermissions: null,
      studentProfile: null,
      parentProfile: null,
      teacherProfile: null,
    });

    mem.users.set('u_student', {
      id: 'u_student',
      email: 'student@test.local',
      fullName: 'Student User',
      roleType: RoleType.STUDENT,
      branchId: 'br_1',
      isActive: true,
      staffPermissions: null,
      studentProfile: { id: 'st_1' },
      parentProfile: null,
      teacherProfile: null,
    });

    superToken = signToken('u_super', RoleType.SUPER_ADMIN);
    branchAdminToken = signToken('u_branch', RoleType.BRANCH_ADMIN);
    studentToken = signToken('u_student', RoleType.STUDENT);
  });

  it('enforces role restrictions across master data routes', async () => {
    const branchPayload = {
      code: 'UNAI01',
      name: 'Unai Branch',
      address: 'Main Road Unai',
      city: 'Unai',
      state: 'Gujarat',
      pincode: '396590',
      phone: '9876543210',
      email: 'unai@test.local',
    };

    const stRes = await request(app)
      .post('/api/branches')
      .set('Authorization', `Bearer ${studentToken}`)
      .send(branchPayload);
    expect(stRes.status).toBe(403);

    const baRes = await request(app)
      .post('/api/branches')
      .set('Authorization', `Bearer ${branchAdminToken}`)
      .send(branchPayload);
    expect(baRes.status).toBe(403);
  });

  it('supports Branch -> Course -> Class -> Batch CRUD, status toggling, relational validation, and safe delete guards', async () => {
    // 1. Create Branch 1 & Branch 2
    const b1Res = await request(app)
      .post('/api/branches')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        code: 'unai01',
        name: 'Unai Campus',
        address: 'Station Road, Unai',
        city: 'Unai',
        state: 'Gujarat',
        pincode: '396590',
        phone: '9876543210',
        email: 'unai@test.local',
      });
    expect(b1Res.status).toBe(201);
    expect(b1Res.body.code).toBe('UNAI01');
    const branch1Id = b1Res.body.id as string;

    const dupBranch = await request(app)
      .post('/api/branches')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        code: 'UNAI01',
        name: 'Duplicate Branch',
        address: 'Other Road',
        city: 'Unai',
        state: 'Gujarat',
        pincode: '396590',
        phone: '9876543211',
        email: 'dup@test.local',
      });
    expect(dupBranch.status).toBe(409);

    const b2Res = await request(app)
      .post('/api/branches')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        code: 'VYARA01',
        name: 'Vyara Campus',
        address: 'College Road, Vyara',
        city: 'Vyara',
        state: 'Gujarat',
        pincode: '394650',
        phone: '9876543222',
        email: 'vyara@test.local',
      });
    expect(b2Res.status).toBe(201);
    const branch2Id = b2Res.body.id as string;

    // Update & toggle Branch 2
    const b2Upd = await request(app)
      .put(`/api/branches/${branch2Id}`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ name: 'Vyara Main Campus' });
    expect(b2Upd.status).toBe(200);
    expect(b2Upd.body.name).toBe('Vyara Main Campus');

    const b2Toggle = await request(app)
      .patch(`/api/branches/${branch2Id}/toggle-status`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(b2Toggle.status).toBe(200);
    expect(b2Toggle.body.isActive).toBe(false);

    // 2. Create Course under Branch 1, update & toggle
    const c1Res = await request(app)
      .post('/api/academics/courses')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        code: 'sci-12',
        name: 'Class 12 Science',
        durationMonths: 12,
        defaultFee: 32000,
        branchId: branch1Id,
      });
    expect(c1Res.status).toBe(201);
    expect(c1Res.body.code).toBe('SCI-12');
    const courseId = c1Res.body.id as string;

    const c1Edit = await request(app)
      .put(`/api/academics/courses/${courseId}`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ defaultFee: 34000 });
    expect(c1Edit.status).toBe(200);
    expect(c1Edit.body.defaultFee).toBe(34000);

    // 3. Create Class / Level (reject mismatched branch, then create valid & edit & toggle)
    const badClass = await request(app)
      .post('/api/academics/classes')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        name: '12th Science A',
        courseId,
        branchId: branch2Id,
      });
    expect(badClass.status).toBe(400);

    const clRes = await request(app)
      .post('/api/academics/classes')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        name: 'Standard 12 Science',
        level: 'HSC',
        courseId,
        branchId: branch1Id,
      });
    expect(clRes.status).toBe(201);
    const classId = clRes.body.id as string;

    const clEdit = await request(app)
      .put(`/api/academics/classes/${classId}`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ name: 'Std 12 Science (Board)' });
    expect(clEdit.status).toBe(200);
    expect(clEdit.body.name).toBe('Std 12 Science (Board)');

    const clToggle = await request(app)
      .patch(`/api/academics/classes/${classId}/toggle-status`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(clToggle.status).toBe(200);
    expect(clToggle.body.isActive).toBe(false);

    // Reactivate class before creating batch
    await request(app)
      .patch(`/api/academics/classes/${classId}/toggle-status`)
      .set('Authorization', `Bearer ${superToken}`);

    // 4. Create Batch (reject cross-branch mismatch, then create, edit, toggle-status, protect non-empty delete)
    const badBatch = await request(app)
      .post('/api/academics/batches')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        code: 'BAD-1',
        name: 'Invalid Batch',
        timing: '08:00 AM - 10:00 AM',
        capacity: 40,
        branchId: branch2Id,
        courseId,
        classId,
        academicYearId: 'ay_2026',
      });
    expect(badBatch.status).toBe(400);

    const batRes = await request(app)
      .post('/api/academics/batches')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        code: 'sci12-morn',
        name: 'Morning Science Batch',
        timing: '07:30 AM - 10:00 AM',
        capacity: 45,
        branchId: branch1Id,
        courseId,
        classId,
        academicYearId: 'ay_2026',
        defaultFee: 34000,
      });
    expect(batRes.status).toBe(201);
    expect(batRes.body.code).toBe('SCI12-MORN');
    const batchId = batRes.body.id as string;

    const batToggle = await request(app)
      .patch(`/api/academics/batches/${batchId}/toggle-status`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(batToggle.status).toBe(200);
    expect(batToggle.body.isActive).toBe(false);

    // Simulate linked student: batch still soft-deletes safely and can be restored cleanly
    mem.batchStudentCounts.set(batchId, 1);
    const delInUse = await request(app)
      .delete(`/api/academics/batches/${batchId}`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(delInUse.status).toBe(200);
    expect(delInUse.body.deleted).toBe(true);
    expect(delInUse.body.preservedStudentCount).toBe(1);
    const restoreAfterDel = await request(app)
      .post(`/api/academics/batches/${batchId}/restore`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(restoreAfterDel.status).toBe(200);
    expect(restoreAfterDel.body.restored).toBe(true);

    // Toggle course status
    const c1Toggle = await request(app)
      .patch(`/api/academics/courses/${courseId}/toggle-status`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(c1Toggle.status).toBe(200);
    expect(c1Toggle.body.isActive).toBe(false);
  });

  it('creates and updates a simplified Batch directly under a Branch without Course, Class, or Academic Year', async () => {
    const branchRes = await request(app)
      .post('/api/branches')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        code: 'VNS',
        name: 'Vansda Branch',
        address: 'College Road',
        city: 'Vansda',
        state: 'Gujarat',
        pincode: '396580',
        phone: '9876500001',
        email: 'vansda@lakshya.edu.in',
      });
    expect(branchRes.status).toBe(201);
    const branchId = branchRes.body.id as string;

    const createBatchRes = await request(app)
      .post('/api/academics/batches')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        code: 'neet-27-b1',
        name: 'NEET Rankers Batch',
        timing: '08:00 AM - 11:00 AM',
        capacity: 50,
        branchId,
        defaultFee: 45000,
      });

    expect(createBatchRes.status).toBe(201);
    expect(createBatchRes.body.code).toBe('NEET-27-B1');
    expect(createBatchRes.body.branchId).toBe(branchId);
    expect(createBatchRes.body.courseId).toBeNull();
    expect(createBatchRes.body.classId).toBeNull();
    expect(createBatchRes.body.academicYearId).toBeNull();

    const batchId = createBatchRes.body.id as string;
    const updateBatchRes = await request(app)
      .put(`/api/academics/batches/${batchId}`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        name: 'NEET Rankers Morning',
        timing: '07:30 AM - 10:30 AM',
        capacity: 60,
        defaultFee: 48000,
      });

    expect(updateBatchRes.status).toBe(200);
    expect(updateBatchRes.body.code).toBe('NEET-27-B1');
    expect(updateBatchRes.body.name).toBe('NEET Rankers Morning');
    expect(updateBatchRes.body.capacity).toBe(60);
    expect(updateBatchRes.body.courseId).toBeNull();
    expect(updateBatchRes.body.classId).toBeNull();
    expect(updateBatchRes.body.academicYearId).toBeNull();
  });

  it('auto-generates unique Batch.code when omitted on create and preserves existing code on edit without code', async () => {
    const branchRes = await request(app)
      .post('/api/branches')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        code: 'VNS2',
        name: 'Vansda South',
        address: 'Station Road',
        city: 'Vansda',
        state: 'Gujarat',
        pincode: '396580',
        phone: '9876500002',
        email: 'vansda2@lakshya.edu.in',
      });
    expect(branchRes.status).toBe(201);
    const branchId = branchRes.body.id as string;

    const firstRes = await request(app)
      .post('/api/academics/batches')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        name: 'NEET Rankers Batch',
        timing: '08:00 AM - 11:00 AM',
        capacity: 50,
        branchId,
        defaultFee: 45000,
      });

    expect(firstRes.status).toBe(201);
    expect(firstRes.body.code).toBe('NR-01');
    expect(firstRes.body.name).toBe('NEET Rankers Batch');

    const secondRes = await request(app)
      .post('/api/academics/batches')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        name: 'NEET Rankers Batch',
        timing: '04:00 PM - 07:00 PM',
        capacity: 40,
        branchId,
      });

    expect(secondRes.status).toBe(201);
    expect(secondRes.body.code).toBe('NR-02');
    expect(secondRes.body.code).not.toBe(firstRes.body.code);

    const editRes = await request(app)
      .put(`/api/academics/batches/${firstRes.body.id as string}`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        name: 'NEET Rankers Updated',
        timing: '07:30 AM - 10:30 AM',
        capacity: 55,
      });

    expect(editRes.status).toBe(200);
    expect(editRes.body.name).toBe('NEET Rankers Updated');
    expect(editRes.body.code).toBe('NR-01');
  });

  it('soft-deletes empty and populated batches, preserves records, supports undo restore, and enforces RBAC', async () => {
    const branchRes = await request(app)
      .post('/api/branches')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        code: 'UNA3',
        name: 'Unai Branch',
        address: 'Main Road',
        city: 'Unai',
        state: 'Gujarat',
        pincode: '396590',
        phone: '9876500003',
        email: 'unai3@lakshya.edu.in',
      });
    expect(branchRes.status).toBe(201);
    const branchId = branchRes.body.id as string;

    const otherBranchRes = await request(app)
      .post('/api/branches')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        code: 'VNS3',
        name: 'Vansda Other Branch',
        address: 'Station Road',
        city: 'Vansda',
        state: 'Gujarat',
        pincode: '396580',
        phone: '9876500004',
        email: 'vansda3@lakshya.edu.in',
      });
    expect(otherBranchRes.status).toBe(201);
    const otherBranchId = otherBranchRes.body.id as string;

    const makeBatch = async (name: string, targetBranchId = branchId) => {
      const r = await request(app)
        .post('/api/academics/batches')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          name,
          timing: '08:00 AM - 10:00 AM',
          capacity: 40,
          branchId: targetBranchId,
        });
      expect(r.status).toBe(201);
      return r.body as { id: string; name: string; code: string };
    };

    const emptyBatch = await makeBatch('Empty Demo Batch');
    const otherBranchBatch = await makeBatch('Other Branch Batch', otherBranchId);
    const studentBatch = await makeBatch('Enrolled Student Batch');

    // Unauthorized role (Student) blocked on delete and restore
    const unauthRes = await request(app)
      .delete(`/api/academics/batches/${emptyBatch.id}`)
      .set('Authorization', `Bearer ${studentToken}`);
    expect(unauthRes.status).toBe(403);
    expect(mem.batches.get(emptyBatch.id)?.deletedAt).toBeNull();

    // Cross-branch admin blocked on delete and restore
    const crossBranchRes = await request(app)
      .delete(`/api/academics/batches/${otherBranchBatch.id}`)
      .set('Authorization', `Bearer ${branchAdminToken}`);
    expect(crossBranchRes.status).toBe(403);
    expect(mem.batches.get(otherBranchBatch.id)?.deletedAt).toBeNull();

    // Case A: Empty batch soft-deletes cleanly and disappears from active list
    const deleteEmptyRes = await request(app)
      .delete(`/api/academics/batches/${emptyBatch.id}`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(deleteEmptyRes.status).toBe(200);
    expect(deleteEmptyRes.body).toMatchObject({
      deleted: true,
      id: emptyBatch.id,
      name: 'Empty Demo Batch',
      undoWindowSeconds: 60,
      preservedStudentCount: 0,
    });
    expect(mem.batches.get(emptyBatch.id)?.deletedAt).toBeInstanceOf(Date);
    expect(mem.batches.get(studentBatch.id)?.deletedAt).toBeNull();

    // Duplicate delete fails safely with 409
    const duplicateDeleteRes = await request(app)
      .delete(`/api/academics/batches/${emptyBatch.id}`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(duplicateDeleteRes.status).toBe(409);

    // Case B: Batch with students & financials can be soft-deleted safely without deleting linked data
    mem.batchStudentCounts.set(studentBatch.id, 3);
    mem.batchFeeAssignmentCounts.set(studentBatch.id, 3);
    mem.batchVerifiedPaymentCounts.set(studentBatch.id, 2);
    mem.batchReceiptCounts.set(studentBatch.id, 2);

    const deleteStudentRes = await request(app)
      .delete(`/api/academics/batches/${studentBatch.id}`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(deleteStudentRes.status).toBe(200);
    expect(deleteStudentRes.body).toMatchObject({
      deleted: true,
      id: studentBatch.id,
      name: 'Enrolled Student Batch',
      preservedStudentCount: 3,
    });
    expect(mem.batches.get(studentBatch.id)?.deletedAt).toBeInstanceOf(Date);

    // Active batch list hides both soft-deleted batches
    const activeListRes = await request(app)
      .get('/api/academics/batches?includeArchived=true')
      .set('Authorization', `Bearer ${superToken}`);
    expect(activeListRes.status).toBe(200);
    const activeIds = (activeListRes.body as Array<{ id: string }>).map((b) => b.id);
    expect(activeIds).not.toContain(emptyBatch.id);
    expect(activeIds).not.toContain(studentBatch.id);

    // Undo restore brings the populated batch back cleanly
    const restoreRes = await request(app)
      .post(`/api/academics/batches/${studentBatch.id}/restore`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body).toMatchObject({
      restored: true,
      id: studentBatch.id,
      name: 'Enrolled Student Batch',
    });
    expect(mem.batches.get(studentBatch.id)?.deletedAt).toBeNull();

    // Duplicate restore is rejected cleanly
    const dupRestoreRes = await request(app)
      .post(`/api/academics/batches/${studentBatch.id}/restore`)
      .set('Authorization', `Bearer ${superToken}`);
    expect(dupRestoreRes.status).toBe(409);
  });

  it('returns Batch Summary student counts, register details, Excel/PDF exports, and enforces RBAC', async () => {
    mem.branches.set('br_1', {
      id: 'br_1',
      code: 'UNAI',
      name: 'Unai Branch',
      address: 'Main Road',
      city: 'Unai',
      state: 'Gujarat',
      pincode: '396590',
      phone: '9876543210',
      email: 'unai@lakshya.test',
      isActive: true,
      createdAt: new Date(),
    });
    mem.branches.set('br_2', {
      id: 'br_2',
      code: 'CHIK',
      name: 'Chikhli Branch',
      address: 'College Road',
      city: 'Chikhli',
      state: 'Gujarat',
      pincode: '396521',
      phone: '9876543211',
      email: 'chikhli@lakshya.test',
      isActive: true,
      createdAt: new Date(),
    });

    const batchRes = await request(app)
      .post('/api/academics/batches')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        name: 'NEET Dropper 2027',
        timing: '08:00 AM - 12:00 PM',
        capacity: 50,
        branchId: 'br_1',
      });
    expect(batchRes.status).toBe(201);
    const batchId = (batchRes.body as { id: string }).id;

    const otherBatchRes = await request(app)
      .post('/api/academics/batches')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        name: 'Other Branch Batch',
        timing: '04:00 PM - 06:00 PM',
        capacity: 30,
        branchId: 'br_2',
      });
    expect(otherBatchRes.status).toBe(201);
    const otherBatchId = (otherBatchRes.body as { id: string }).id;

    mem.students.set('st_1', {
      id: 'st_1',
      studentCode: 'LA-UNAI-2026-0001',
      rollNumber: '01',
      firstName: 'Jahanavi',
      fatherName: 'Rajubhai',
      surname: 'Patel',
      fullName: 'Jahanavi Rajubhai Patel',
      mobile: '9876543210',
      email: 'jahanavi@test.local',
      studentType: 'HOSTELLER',
      status: 'ACTIVE',
      isActive: true,
      admissionDate: new Date('2026-06-01'),
      branchId: 'br_1',
      batchId,
      feeAssignments: [
        {
          id: 'fa_1',
          totalPayable: 45000,
          paidAmount: 20000,
          remainingAmount: 25000,
          status: 'PARTIAL',
          dueDate: null,
        },
      ],
    });
    mem.students.set('st_2', {
      id: 'st_2',
      studentCode: 'LA-UNAI-2026-0002',
      rollNumber: '02',
      firstName: 'Kiran',
      fatherName: 'Mahesh',
      surname: 'Desai',
      fullName: 'Kiran Mahesh Desai',
      mobile: '9876500000',
      email: null,
      studentType: 'TRAVELLING',
      status: 'INACTIVE',
      isActive: false,
      admissionDate: new Date('2026-06-02'),
      branchId: 'br_1',
      batchId,
      feeAssignments: [],
    });

    const listRes = await request(app)
      .get('/api/academics/batches')
      .set('Authorization', `Bearer ${branchAdminToken}`);
    expect(listRes.status).toBe(200);
    const listBatches = listRes.body as Array<{
      id: string;
      name: string;
      financials?: { studentCount: number; activeStudentCount?: number; totalPayable: number; totalCollected: number; totalPending: number };
    }>;
    expect(listBatches).toHaveLength(1);
    expect(listBatches[0].id).toBe(batchId);
    expect(listBatches[0].financials).toMatchObject({
      studentCount: 2,
      activeStudentCount: 1,
      totalPayable: 45000,
      totalCollected: 20000,
      totalPending: 25000,
    });

    const detailRes = await request(app)
      .get(`/api/academics/batches/${batchId}`)
      .set('Authorization', `Bearer ${branchAdminToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.financials).toMatchObject({
      studentCount: 2,
      activeStudentCount: 1,
      totalPayable: 45000,
      totalCollected: 20000,
      totalPending: 25000,
    });
    expect(detailRes.body.students).toHaveLength(2);
    expect(detailRes.body.students[0]).toMatchObject({
      id: 'st_1',
      rollNumber: '01',
      fullName: 'Jahanavi Rajubhai Patel',
      feeSummary: {
        totalPayable: 45000,
        paidAmount: 20000,
        remainingAmount: 25000,
        status: 'PARTIAL',
      },
    });

    // Cross-branch admin blocked on detail, XLSX, and PDF
    expect(
      (await request(app).get(`/api/academics/batches/${otherBatchId}`).set('Authorization', `Bearer ${branchAdminToken}`))
        .status
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/academics/batches/${otherBatchId}/summary/export/xlsx`)
          .set('Authorization', `Bearer ${branchAdminToken}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/academics/batches/${otherBatchId}/summary/export/pdf`)
          .set('Authorization', `Bearer ${branchAdminToken}`)
      ).status
    ).toBe(403);

    // Student blocked on exports
    expect(
      (
        await request(app)
          .get(`/api/academics/batches/${batchId}/summary/export/xlsx`)
          .set('Authorization', `Bearer ${studentToken}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/academics/batches/${batchId}/summary/export/pdf`)
          .set('Authorization', `Bearer ${studentToken}`)
      ).status
    ).toBe(403);

    // Valid XLSX download
    const xlsxRes = await request(app)
      .get(`/api/academics/batches/${batchId}/summary/export/xlsx`)
      .set('Authorization', `Bearer ${branchAdminToken}`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    const xlsxBuf = xlsxRes.body as Buffer;
    expect(xlsxBuf.subarray(0, 2).toString()).toBe('PK');
    const wb = XLSX.read(xlsxBuf, { type: 'buffer' });
    expect(wb.SheetNames).toEqual(['Student Register', 'Batch Summary']);
    const registerRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Student Register']);
    expect(registerRows).toHaveLength(2);
    expect(registerRows[0]['Full Name']).toBe('Jahanavi Rajubhai Patel');
    expect(registerRows[0]['Total Fees (INR)']).toBe(45000);
    expect(registerRows[0]['Paid Amount (INR)']).toBe(20000);
    expect(registerRows[0]['Remaining Balance (INR)']).toBe(25000);

    // Valid PDF download
    const pdfRes = await request(app)
      .get(`/api/academics/batches/${batchId}/summary/export/pdf`)
      .set('Authorization', `Bearer ${branchAdminToken}`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    const pdfBuf = pdfRes.body as Buffer;
    expect(pdfBuf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdfBuf.length).toBeGreaterThan(1500);
  });
});
