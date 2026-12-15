import { FeeStatus, PaymentRecordStatus, Prisma, RoleType, StudentStatus } from '@prisma/client';
import * as XLSX from 'xlsx';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requirePermission, requireRoles, resolveBranchFilter } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditLog } from '../services/auditLog.js';
import { getAcademySettingsOrDefault } from '../services/pdfDesignSystem.js';
import { buildBatchSummaryPdfBuffer } from '../services/reportPdf.js';
import {
  WithdrawalError,
  withdrawStudentFromBatch,
} from '../services/studentWithdrawalService.js';
import { createRouter } from '../utils/createRouter.js';
import { formatStudentTypeLabel } from '../utils/feeClassification.js';
import { formatStudentReference } from '../utils/studentReference.js';
import {
  buildStudentSearchWhere,
  matchesStudentDirectOrReference,
  summarizeStudentFeeAssignments,
} from '../utils/studentSearch.js';

const router = createRouter();

const courseSchema = z.object({
  code: z.string().min(2).max(24),
  name: z.string().min(2),
  description: z.string().optional(),
  durationMonths: z.coerce.number().int().min(1).max(60),
  defaultFee: z.coerce.number().min(0),
  branchId: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
});

const classSchema = z.object({
  name: z.string().min(2),
  level: z.string().optional(),
  courseId: z.string().min(1),
  branchId: z.string().min(1),
  isActive: z.boolean().optional(),
});

const batchSchema = z.object({
  code: z.string().trim().min(2).max(24).optional(),
  name: z.string().min(2),
  timing: z.string().min(2),
  capacity: z.coerce.number().int().min(1).max(500),
  courseId: z.string().min(1).nullable().optional(),
  classId: z.string().min(1).nullable().optional(),
  branchId: z.string().min(1),
  academicYearId: z.string().min(1).nullable().optional(),
  startDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  defaultFee: z.coerce.number().min(0).optional().nullable(),
  isActive: z.boolean().optional(),
  isArchived: z.boolean().optional(),
});

router.get('/academic-years', authenticate, async (_req, res) => {
  const years = await prisma.academicYear.findMany({ orderBy: { startDate: 'desc' } });
  res.json(years);
});

router.get('/courses', authenticate, async (req, res) => {
  const branchId = resolveBranchFilter(req.user!, req.query.branchId as string | undefined);
  const courses = await prisma.course.findMany({
    where: branchId ? { OR: [{ branchId }, { branchId: null }] } : {},
    include: {
      branch: { select: { id: true, name: true } },
      _count: { select: { students: true, batches: { where: { deletedAt: null } }, classes: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  res.json(courses);
});

router.post(
  '/courses',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  validateBody(courseSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof courseSchema>;
    const branchId =
      req.user!.roleType === RoleType.BRANCH_ADMIN ? req.user!.branchId : body.branchId ?? null;
    const normalizedCode = body.code.trim().toUpperCase();

    const duplicate = await prisma.course.findUnique({ where: { code: normalizedCode } });
    if (duplicate) {
      res.status(409).json({ error: 'Course code already exists' });
      return;
    }

    if (branchId) {
      const branch = await prisma.branch.findUnique({ where: { id: branchId } });
      if (!branch) {
        res.status(404).json({ error: 'Selected branch not found' });
        return;
      }
    }

    const course = await prisma.course.create({
      data: {
        ...body,
        code: normalizedCode,
        name: body.name.trim(),
        branchId,
      },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId,
      action: 'COURSE_CREATED',
      entityType: 'Course',
      entityId: course.id,
      description: `Created course ${course.name} (${course.code})`,
      ipAddress: req.ip,
    });

    res.status(201).json(course);
  }
);

router.put(
  '/courses/:id',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  validateBody(courseSchema.partial()),
  async (req, res) => {
    const id = String(req.params.id);
    const body = req.body as Partial<z.infer<typeof courseSchema>>;

    const existing = await prisma.course.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Course not found' });
      return;
    }

    if (
      req.user!.roleType === RoleType.BRANCH_ADMIN &&
      existing.branchId !== req.user!.branchId
    ) {
      res.status(403).json({ error: 'Cannot edit course outside your assigned branch' });
      return;
    }

    const nextCode = body.code ? body.code.trim().toUpperCase() : undefined;
    if (nextCode && nextCode !== existing.code) {
      const duplicate = await prisma.course.findUnique({ where: { code: nextCode } });
      if (duplicate) {
        res.status(409).json({ error: 'Course code already exists' });
        return;
      }
    }

    const nextBranchId =
      req.user!.roleType === RoleType.BRANCH_ADMIN
        ? existing.branchId
        : body.branchId !== undefined
        ? body.branchId
        : existing.branchId;

    const updated = await prisma.course.update({
      where: { id },
      data: {
        ...body,
        ...(body.name ? { name: body.name.trim() } : {}),
        ...(nextCode ? { code: nextCode } : {}),
        branchId: nextBranchId,
      },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: updated.branchId,
      action: 'COURSE_UPDATED',
      entityType: 'Course',
      entityId: updated.id,
      description: `Updated course ${updated.name} (${updated.code})`,
      ipAddress: req.ip,
    });

    res.json(updated);
  }
);

router.patch(
  '/courses/:id/toggle-status',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    const id = String(req.params.id);
    const existing = await prisma.course.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Course not found' });
      return;
    }

    if (
      req.user!.roleType === RoleType.BRANCH_ADMIN &&
      existing.branchId !== req.user!.branchId
    ) {
      res.status(403).json({ error: 'Cannot modify course outside your assigned branch' });
      return;
    }

    const updated = await prisma.course.update({
      where: { id: existing.id },
      data: { isActive: !existing.isActive },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: updated.branchId,
      action: updated.isActive ? 'COURSE_ACTIVATED' : 'COURSE_DEACTIVATED',
      entityType: 'Course',
      entityId: updated.id,
      description: `${updated.isActive ? 'Activated' : 'Deactivated'} course ${updated.name} (${updated.code})`,
      ipAddress: req.ip,
    });

    res.json(updated);
  }
);

router.get('/classes', authenticate, async (req, res) => {
  const branchId = resolveBranchFilter(req.user!, req.query.branchId as string | undefined);
  const classes = await prisma.academicClass.findMany({
    where: branchId ? { branchId } : {},
    include: {
      course: { select: { id: true, name: true } },
      branch: { select: { id: true, name: true } },
      _count: { select: { batches: { where: { deletedAt: null } }, students: true } },
    },
    orderBy: { name: 'asc' },
  });
  res.json(classes);
});

router.post(
  '/classes',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  validateBody(classSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof classSchema>;
    const branchId =
      req.user!.roleType === RoleType.BRANCH_ADMIN ? req.user!.branchId! : body.branchId;

    const [branch, course] = await Promise.all([
      prisma.branch.findUnique({ where: { id: branchId } }),
      prisma.course.findUnique({ where: { id: body.courseId } }),
    ]);

    if (!branch) {
      res.status(404).json({ error: 'Selected branch not found' });
      return;
    }
    if (!course) {
      res.status(404).json({ error: 'Selected course not found' });
      return;
    }
    if (course.branchId && course.branchId !== branchId) {
      res.status(400).json({ error: 'Selected course belongs to a different branch' });
      return;
    }

    const created = await prisma.academicClass.create({
      data: {
        name: body.name.trim(),
        level: body.level?.trim() || undefined,
        courseId: body.courseId,
        branchId,
        isActive: body.isActive ?? true,
      },
      include: {
        course: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
        _count: { select: { batches: { where: { deletedAt: null } }, students: true } },
      },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId,
      action: 'CLASS_CREATED',
      entityType: 'AcademicClass',
      entityId: created.id,
      description: `Created class ${created.name} under ${course.name}`,
      ipAddress: req.ip,
    });

    res.status(201).json(created);
  }
);

router.put(
  '/classes/:id',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  validateBody(classSchema.partial()),
  async (req, res) => {
    const id = String(req.params.id);
    const body = req.body as Partial<z.infer<typeof classSchema>>;

    const existing = await prisma.academicClass.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Class not found' });
      return;
    }

    if (
      req.user!.roleType === RoleType.BRANCH_ADMIN &&
      existing.branchId !== req.user!.branchId
    ) {
      res.status(403).json({ error: 'Cannot edit class outside your assigned branch' });
      return;
    }

    const nextBranchId =
      req.user!.roleType === RoleType.BRANCH_ADMIN ? existing.branchId : body.branchId ?? existing.branchId;
    const nextCourseId = body.courseId ?? existing.courseId;

    const [branch, course] = await Promise.all([
      prisma.branch.findUnique({ where: { id: nextBranchId } }),
      prisma.course.findUnique({ where: { id: nextCourseId } }),
    ]);

    if (!branch) {
      res.status(404).json({ error: 'Selected branch not found' });
      return;
    }
    if (!course) {
      res.status(404).json({ error: 'Selected course not found' });
      return;
    }
    if (course.branchId && course.branchId !== nextBranchId) {
      res.status(400).json({ error: 'Selected course belongs to a different branch' });
      return;
    }

    const updated = await prisma.academicClass.update({
      where: { id },
      data: {
        ...(body.name !== undefined ? { name: body.name.trim() } : {}),
        ...(body.level !== undefined ? { level: body.level?.trim() || null } : {}),
        ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
        branchId: nextBranchId,
        courseId: nextCourseId,
      },
      include: {
        course: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
        _count: { select: { batches: { where: { deletedAt: null } }, students: true } },
      },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: updated.branchId,
      action: 'CLASS_UPDATED',
      entityType: 'AcademicClass',
      entityId: updated.id,
      description: `Updated class ${updated.name}`,
      ipAddress: req.ip,
    });

    res.json(updated);
  }
);

router.patch(
  '/classes/:id/toggle-status',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    const id = String(req.params.id);
    const existing = await prisma.academicClass.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Class not found' });
      return;
    }

    if (
      req.user!.roleType === RoleType.BRANCH_ADMIN &&
      existing.branchId !== req.user!.branchId
    ) {
      res.status(403).json({ error: 'Cannot modify class outside your assigned branch' });
      return;
    }

    const updated = await prisma.academicClass.update({
      where: { id: existing.id },
      data: { isActive: !existing.isActive },
      include: {
        course: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
        _count: { select: { batches: { where: { deletedAt: null } }, students: true } },
      },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: updated.branchId,
      action: updated.isActive ? 'CLASS_ACTIVATED' : 'CLASS_DEACTIVATED',
      entityType: 'AcademicClass',
      entityId: updated.id,
      description: `${updated.isActive ? 'Activated' : 'Deactivated'} class ${updated.name}`,
      ipAddress: req.ip,
    });

    res.json(updated);
  }
);

router.get('/batches', authenticate, async (req, res) => {
  const branchId = resolveBranchFilter(req.user!, req.query.branchId as string | undefined);
  const includeArchived = req.query.includeArchived === 'true';

  const where: Record<string, unknown> = {
    deletedAt: null,
  };
  if (branchId) where.branchId = branchId;
  if (!includeArchived) where.isArchived = false;

  const batches = await prisma.batch.findMany({
    where,
    include: {
      course: { select: { id: true, name: true, defaultFee: true } },
      academicClass: { select: { id: true, name: true } },
      branch: { select: { id: true, name: true, code: true } },
      academicYear: { select: { id: true, name: true } },
      teachers: {
        include: {
          teacher: {
            include: {
              user: { select: { id: true, fullName: true } },
            },
          },
        },
      },
      students: {
        select: {
          id: true,
          status: true,
          isActive: true,
          feeAssignments: {
            select: {
              totalPayable: true,
              paidAmount: true,
              remainingAmount: true,
              status: true,
            },
          },
        },
      },
      _count: { select: { students: true, teachers: true } },
    },
    orderBy: [{ isArchived: 'asc' }, { createdAt: 'desc' }],
  });

  res.json(
    batches.map((b) => {
      let totalPayable = 0;
      let totalCollected = 0;
      let totalPending = 0;
      let activeStudentCount = 0;
      let nonWithdrawnCount = 0;

      for (const st of b.students) {
        const isWithdrawn = st.status === StudentStatus.LEFT;
        if (!isWithdrawn) {
          nonWithdrawnCount += 1;
        }
        if (st.isActive !== false && (!st.status || st.status === StudentStatus.ACTIVE)) {
          activeStudentCount += 1;
        }
        for (const fa of st.feeAssignments) {
          const paid = Number(fa.paidAmount);
          totalCollected += paid;
          if (isWithdrawn || fa.status === FeeStatus.CANCELLED) {
            totalPayable += paid;
          } else {
            totalPayable += Number(fa.totalPayable);
            totalPending += Number(fa.remainingAmount);
          }
        }
      }

      const displayStudentCount = b.students.length > 0 ? nonWithdrawnCount : b._count.students;

      return {
        id: b.id,
        code: b.code,
        name: b.name,
        timing: b.timing,
        capacity: b.capacity,
        courseId: b.courseId,
        classId: b.classId,
        branchId: b.branchId,
        academicYearId: b.academicYearId,
        startDate: b.startDate,
        endDate: b.endDate,
        defaultFee: b.defaultFee !== null ? Number(b.defaultFee) : Number(b.course?.defaultFee ?? 0),
        isActive: b.isActive,
        isArchived: b.isArchived,
        archivedAt: b.archivedAt,
        createdAt: b.createdAt,
        course: b.course,
        academicClass: b.academicClass,
        branch: b.branch,
        academicYear: b.academicYear,
        _count: {
          ...b._count,
          students: displayStudentCount,
        },
        assignedStaff: b.teachers.map((t) => ({
          teacherId: t.teacherId,
          fullName: t.teacher.user.fullName,
          subject: t.subject,
        })),
        financials: {
          studentCount: displayStudentCount,
          activeStudentCount,
          totalPayable,
          totalCollected,
          totalPending,
        },
      };
    })
  );
});

async function fetchBatchRegisterForUser(
  id: string,
  user: { roleType: RoleType; branchId: string | null }
) {
  const batch = await prisma.batch.findUnique({
    where: { id },
    include: {
      course: true,
      academicClass: true,
      branch: true,
      academicYear: true,
      teachers: {
        include: {
          teacher: {
            include: {
              user: { select: { id: true, fullName: true, email: true, mobile: true } },
            },
          },
        },
      },
      students: {
        orderBy: [{ rollNumber: 'asc' }, { fullName: 'asc' }],
        include: {
          feeAssignments: {
            select: {
              id: true,
              totalPayable: true,
              paidAmount: true,
              remainingAmount: true,
              status: true,
              dueDate: true,
            },
          },
        },
      },
    },
  });

  if (!batch || batch.deletedAt) {
    return { status: 404 as const, error: 'Batch not found' };
  }

  if (
    user.roleType !== RoleType.SUPER_ADMIN &&
    user.branchId &&
    batch.branchId !== user.branchId
  ) {
    return { status: 403 as const, error: 'Access denied to this batch' };
  }

  let totalPayable = 0;
  let totalCollected = 0;
  let totalPending = 0;
  let activeStudentCount = 0;

  const enrolledStudents: Array<{
    id: string;
    studentCode: string;
    studentReference: string;
    rollNumber: string | null;
    firstName: string | null;
    fatherName: string | null;
    surname: string | null;
    fullName: string;
    mobile: string;
    alternateMobile: string | null;
    email: string | null;
    dob: Date | null;
    gender: string;
    address: string | null;
    studentType: (typeof batch.students)[number]['studentType'];
    status: StudentStatus;
    isActive: boolean;
    admissionDate: Date;
    feeSummary: {
      totalPayable: number;
      paidAmount: number;
      remainingAmount: number;
      status: FeeStatus;
    };
  }> = [];

  for (const s of batch.students) {
    const isWithdrawn = s.status === StudentStatus.LEFT;
    for (const fa of s.feeAssignments) {
      const paid = Number(fa.paidAmount);
      totalCollected += paid;
      if (isWithdrawn || fa.status === FeeStatus.CANCELLED) {
        totalPayable += paid;
      } else {
        totalPayable += Number(fa.totalPayable);
        totalPending += Number(fa.remainingAmount);
      }
    }

    if (isWithdrawn) {
      continue;
    }

    const isStudentActive =
      s.isActive !== false && (!s.status || s.status === StudentStatus.ACTIVE);
    if (isStudentActive) {
      activeStudentCount += 1;
    }

    const feeSummary = summarizeStudentFeeAssignments(s.feeAssignments);

    enrolledStudents.push({
      id: s.id,
      studentCode: s.studentCode,
      studentReference: formatStudentReference({
        batchCode: batch.code,
        batchName: batch.name,
        branchName: batch.branch.name,
        rollNumber: s.rollNumber,
        studentCode: s.studentCode,
      }),
      rollNumber: s.rollNumber,
      firstName: s.firstName,
      fatherName: s.fatherName,
      surname: s.surname,
      fullName: s.fullName,
      mobile: s.mobile,
      alternateMobile: s.alternateMobile,
      email: s.email ?? null,
      dob: s.dob,
      gender: s.gender,
      address: s.address,
      studentType: s.studentType,
      status: s.status,
      isActive: s.isActive,
      admissionDate: s.admissionDate,
      feeSummary,
    });
  }

  return {
    status: 200 as const,
    batch,
    enrolledStudents,
    activeStudentCount,
    totalPayable,
    totalCollected,
    totalPending,
  };
}

router.get('/batches/:id', authenticate, async (req, res) => {
  const result = await fetchBatchRegisterForUser(String(req.params.id), {
    roleType: req.user!.roleType,
    branchId: req.user!.branchId,
  });

  if (result.status !== 200) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  const {
    batch,
    enrolledStudents,
    activeStudentCount,
    totalPayable,
    totalCollected,
    totalPending,
  } = result;

  const includeStudents = req.query.includeStudents !== 'false';

  res.json({
    ...batch,
    defaultFee: batch.defaultFee !== null ? Number(batch.defaultFee) : Number(batch.course?.defaultFee ?? 0),
    assignedStaff: batch.teachers.map((t) => ({
      teacherId: t.teacherId,
      fullName: t.teacher.user.fullName,
      email: t.teacher.user.email,
      mobile: t.teacher.user.mobile,
      subject: t.subject,
    })),
    financials: {
      studentCount: enrolledStudents.length,
      activeStudentCount,
      totalPayable,
      totalCollected,
      totalPending,
    },
    students: includeStudents ? enrolledStudents : [],
  });
});

router.get(
  '/batches/:id/students',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN, RoleType.STAFF, RoleType.TEACHER),
  async (req, res) => {
    const batchId = String(req.params.id);
    const {
      search,
      page = '1',
      limit = '20',
    } = req.query as Record<string, string | undefined>;

    const batch = await prisma.batch.findUnique({
      where: { id: batchId },
      include: {
        branch: { select: { id: true, name: true, code: true } },
      },
    });

    if (!batch || batch.deletedAt) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }

    if (
      req.user!.roleType !== RoleType.SUPER_ADMIN &&
      req.user!.branchId &&
      batch.branchId !== req.user!.branchId
    ) {
      res.status(403).json({ error: 'Access denied to this batch' });
      return;
    }

    if (
      req.user!.roleType === RoleType.TEACHER &&
      !req.user!.permissions.canViewStudents &&
      !req.user!.assignedBatchIds.includes(batch.id)
    ) {
      res.status(403).json({ error: 'Access denied to students in this batch' });
      return;
    }

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(50, Math.max(1, Number(limit) || 20));
    const searchSpec = buildStudentSearchWhere(search);

    const andClauses: Prisma.StudentWhereInput[] = [
      { batchId: batch.id },
      { status: StudentStatus.ACTIVE },
      { isActive: true },
    ];
    if (searchSpec.where) {
      andClauses.push(searchSpec.where);
    }
    const where: Prisma.StudentWhereInput = { AND: andClauses };

    const fetchAllForPostFilter = searchSpec.needsReferencePostFilter;
    const [rawTotal, students] = await Promise.all([
      prisma.student.count({ where }),
      prisma.student.findMany({
        where,
        skip: fetchAllForPostFilter ? undefined : (pageNum - 1) * limitNum,
        take: fetchAllForPostFilter ? undefined : limitNum,
        orderBy: [{ rollNumber: 'asc' }, { fullName: 'asc' }],
        include: {
          branch: { select: { id: true, name: true, code: true } },
          batch: { select: { id: true, name: true, code: true } },
          feeAssignments: {
            select: {
              id: true,
              totalPayable: true,
              paidAmount: true,
              remainingAmount: true,
              status: true,
              dueDate: true,
            },
          },
        },
      }),
    ]);

    let mapped = students
      .filter(
        (s) =>
          s.batchId === batch.id &&
          s.status !== StudentStatus.LEFT &&
          s.isActive !== false &&
          (!s.status || s.status === StudentStatus.ACTIVE)
      )
      .map((s) => {
        const studentReference = formatStudentReference({
          batchCode: batch.code,
          batchName: batch.name,
          branchName: batch.branch?.name ?? s.branch?.name,
          rollNumber: s.rollNumber,
          studentCode: s.studentCode,
        });
        return {
          id: s.id,
          studentCode: s.studentCode,
          studentReference,
          rollNumber: s.rollNumber,
          firstName: s.firstName,
          fatherName: s.fatherName,
          surname: s.surname,
          fullName: s.fullName,
          mobile: s.mobile,
          alternateMobile: s.alternateMobile,
          email: s.email ?? null,
          studentType: s.studentType,
          status: s.status,
          isActive: s.isActive,
          admissionDate: s.admissionDate,
          feeSummary: summarizeStudentFeeAssignments(s.feeAssignments),
        };
      });

    if (fetchAllForPostFilter) {
      mapped = mapped.filter((st) =>
        matchesStudentDirectOrReference(
          {
            ...st,
            batch: { code: batch.code, name: batch.name },
            branch: { name: batch.branch?.name },
          },
          searchSpec.trimmed
        )
      );
    }

    const total = fetchAllForPostFilter ? mapped.length : rawTotal;
    if (fetchAllForPostFilter) {
      mapped = mapped.slice((pageNum - 1) * limitNum, pageNum * limitNum);
    }

    res.json({
      batch: {
        id: batch.id,
        code: batch.code,
        name: batch.name,
      },
      data: mapped,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.max(1, Math.ceil(total / limitNum)),
      },
    });
  }
);

const withdrawStudentSchema = z.object({
  reason: z
    .string()
    .trim()
    .max(500, 'Withdrawal reason must be 500 characters or fewer')
    .optional(),
});

router.post(
  '/batches/:batchId/students/:studentId/withdraw',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  validateBody(withdrawStudentSchema),
  async (req, res) => {
    const batchId = String(req.params.batchId);
    const studentId = String(req.params.studentId);
    const body = req.body as z.infer<typeof withdrawStudentSchema>;

    try {
      const result = await withdrawStudentFromBatch({
        prisma,
        batchId,
        studentId,
        reason: body.reason,
        actor: {
          id: req.user!.id,
          fullName: req.user!.fullName,
          roleType: req.user!.roleType,
          branchId: req.user!.branchId,
          ipAddress: req.ip,
        },
      });
      res.json(result);
    } catch (err) {
      if (err instanceof WithdrawalError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  }
);

router.get(
  '/batches/:id/summary/export/xlsx',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN, RoleType.STAFF),
  async (req, res) => {
    const result = await fetchBatchRegisterForUser(String(req.params.id), {
      roleType: req.user!.roleType,
      branchId: req.user!.branchId,
    });
    if (result.status !== 200) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    const {
      batch,
      enrolledStudents,
      activeStudentCount,
      totalPayable,
      totalCollected,
      totalPending,
    } = result;

    const studentRows = enrolledStudents.map((s) => ({
      'Roll Number': s.rollNumber || '',
      'Student Reference': s.studentReference,
      'Student ID': s.studentCode,
      'Full Name': s.fullName,
      'Student Name': s.firstName || '',
      "Father's Name": s.fatherName || '',
      Surname: s.surname || '',
      Mobile: s.mobile,
      'Alternate Mobile': s.alternateMobile || '',
      Email: s.email || '',
      Gender: s.gender || '',
      'Date of Birth': s.dob ? new Date(s.dob).toISOString().slice(0, 10) : '',
      'Student Type': formatStudentTypeLabel(s.studentType),
      'Student Status': s.status,
      'Total Fees (INR)': s.feeSummary.totalPayable,
      'Paid Amount (INR)': s.feeSummary.paidAmount,
      'Remaining Balance (INR)': s.feeSummary.remainingAmount,
      'Fee Status': s.feeSummary.status,
    }));

    const summaryRows = [
      {
        'Batch Name': batch.name,
        'Batch Code': batch.code,
        Branch: batch.branch.name,
        Timing: batch.timing,
        Capacity: batch.capacity,
        'Active Students': activeStudentCount,
        'Total Enrolled': enrolledStudents.length,
        'Total Fees (INR)': totalPayable,
        'Total Paid (INR)': totalCollected,
        'Remaining Balance (INR)': totalPending,
      },
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(studentRows), 'Student Register');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Batch Summary');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const safeName = batch.name.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || batch.code;
    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Lakshya_Academy_${safeName}_Summary_${dateTag}.xlsx"`
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.send(buf);
  }
);

router.get(
  '/batches/:id/summary/export/pdf',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN, RoleType.STAFF),
  async (req, res) => {
    const result = await fetchBatchRegisterForUser(String(req.params.id), {
      roleType: req.user!.roleType,
      branchId: req.user!.branchId,
    });
    if (result.status !== 200) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    const {
      batch,
      enrolledStudents,
      activeStudentCount,
      totalPayable,
      totalCollected,
      totalPending,
    } = result;
    const settings = await getAcademySettingsOrDefault();

    const pdfBuffer = await buildBatchSummaryPdfBuffer({
      batch: {
        code: batch.code,
        name: batch.name,
        timing: batch.timing,
        capacity: batch.capacity,
        isArchived: batch.isArchived,
        branch: batch.branch,
      },
      students: enrolledStudents.map((s) => ({
        rollNumber: s.rollNumber,
        studentCode: s.studentCode,
        studentReference: s.studentReference,
        fullName: s.fullName,
        fatherName: s.fatherName,
        mobile: s.mobile,
        studentType: s.studentType,
        status: s.status,
        totalPayable: s.feeSummary.totalPayable,
        paidAmount: s.feeSummary.paidAmount,
        remainingAmount: s.feeSummary.remainingAmount,
        feeStatus: s.feeSummary.status,
      })),
      activeStudentCount,
      financialTotals: {
        totalPayable,
        totalCollected,
        totalPending,
      },
      settings,
    });

    const safeName = batch.name.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || batch.code;
    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Lakshya_Academy_${safeName}_Summary_${dateTag}.pdf"`
    );
    res.send(pdfBuffer);
  }
);

async function validateBatchRelations(params: {
  branchId: string;
  courseId?: string | null;
  classId?: string | null;
  academicYearId?: string | null;
}): Promise<{ status: number; error: string } | null> {
  const [branch, course, academicClass, academicYear] = await Promise.all([
    prisma.branch.findUnique({ where: { id: params.branchId } }),
    params.courseId ? prisma.course.findUnique({ where: { id: params.courseId } }) : Promise.resolve(null),
    params.classId ? prisma.academicClass.findUnique({ where: { id: params.classId } }) : Promise.resolve(null),
    params.academicYearId
      ? prisma.academicYear.findUnique({ where: { id: params.academicYearId } })
      : Promise.resolve(null),
  ]);

  if (!branch) return { status: 404, error: 'Selected branch not found' };
  if (params.courseId && !course) return { status: 404, error: 'Selected course not found' };
  if (params.classId && !academicClass) return { status: 404, error: 'Selected class not found' };
  if (params.academicYearId && !academicYear) return { status: 404, error: 'Selected academic year not found' };

  if (course?.branchId && course.branchId !== params.branchId) {
    return { status: 400, error: 'Selected course belongs to a different branch' };
  }
  if (academicClass && academicClass.branchId !== params.branchId) {
    return { status: 400, error: 'Selected class belongs to a different branch' };
  }
  if (academicClass && params.courseId && academicClass.courseId !== params.courseId) {
    return { status: 400, error: 'Selected class does not belong to the selected course' };
  }
  return null;
}

async function generateUniqueBatchCode(batchName: string): Promise<string> {
  const words = batchName
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w && w !== 'BATCH');

  let prefix = '';
  if (words.length >= 2) {
    prefix = words
      .map((w) => w[0])
      .join('')
      .slice(0, 6);
  } else if (words.length === 1) {
    prefix = words[0].slice(0, 4);
  }
  if (prefix.length < 2) {
    prefix = 'BAT';
  }

  for (let i = 1; i <= 999; i += 1) {
    const candidate = `${prefix}-${String(i).padStart(2, '0')}`.slice(0, 24);
    const exists = await prisma.batch.findUnique({ where: { code: candidate } });
    if (!exists) return candidate;
  }

  return `${prefix.slice(0, 10)}-${Date.now().toString(36).toUpperCase()}`.slice(0, 24);
}

router.post(
  '/batches',
  authenticate,
  requirePermission('canManageBatches'),
  validateBody(batchSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof batchSchema>;
    const branchId =
      req.user!.roleType === RoleType.BRANCH_ADMIN || (req.user!.roleType === RoleType.STAFF && req.user!.branchId)
        ? req.user!.branchId!
        : body.branchId;
    const explicitCode = body.code?.trim() ? body.code.trim().toUpperCase() : null;

    if (explicitCode) {
      const duplicate = await prisma.batch.findUnique({ where: { code: explicitCode } });
      if (duplicate) {
        res.status(409).json({ error: 'Batch code already exists' });
        return;
      }
    }

    const relationErr = await validateBatchRelations({
      branchId,
      courseId: body.courseId ?? null,
      classId: body.classId ?? null,
      academicYearId: body.academicYearId ?? null,
    });
    if (relationErr) {
      res.status(relationErr.status).json({ error: relationErr.error });
      return;
    }

    let batch;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const resolvedCode = explicitCode ?? (await generateUniqueBatchCode(body.name));
      try {
        batch = await prisma.batch.create({
          data: {
            code: resolvedCode,
            name: body.name.trim(),
            timing: body.timing.trim(),
            capacity: body.capacity,
            courseId: body.courseId ?? null,
            classId: body.classId ?? null,
            branchId,
            academicYearId: body.academicYearId ?? null,
            startDate: body.startDate ? new Date(body.startDate) : null,
            endDate: body.endDate ? new Date(body.endDate) : null,
            defaultFee: body.defaultFee ?? null,
            isActive: body.isActive ?? true,
          },
        });
        break;
      } catch (err) {
        if (
          !explicitCode &&
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002' &&
          attempt < 2
        ) {
          continue;
        }
        throw err;
      }
    }

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId,
      action: 'BATCH_CREATED',
      entityType: 'Batch',
      entityId: batch!.id,
      description: `Created batch ${batch!.name} (${batch!.code})`,
      ipAddress: req.ip,
    });

    res.status(201).json(batch);
  }
);

router.put(
  '/batches/:id',
  authenticate,
  requirePermission('canManageBatches'),
  validateBody(batchSchema.partial()),
  async (req, res) => {
    const id = String(req.params.id);
    const body = req.body as Partial<z.infer<typeof batchSchema>>;
    const existing = await prisma.batch.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }

    if (req.user!.roleType !== RoleType.SUPER_ADMIN && req.user!.branchId && existing.branchId !== req.user!.branchId) {
      res.status(403).json({ error: 'Cannot edit batch outside your branch' });
      return;
    }

    const { code: rawCode, ...restBody } = body;
    const nextCode = rawCode?.trim() ? rawCode.trim().toUpperCase() : undefined;
    if (nextCode && nextCode !== existing.code) {
      const duplicate = await prisma.batch.findUnique({ where: { code: nextCode } });
      if (duplicate) {
        res.status(409).json({ error: 'Batch code already exists' });
        return;
      }
    }

    const nextBranchId =
      req.user!.roleType === RoleType.BRANCH_ADMIN ? existing.branchId : body.branchId ?? existing.branchId;
    const relationErr = await validateBatchRelations({
      branchId: nextBranchId,
      courseId: body.courseId !== undefined ? body.courseId : existing.courseId,
      classId: body.classId !== undefined ? body.classId : existing.classId,
      academicYearId: body.academicYearId !== undefined ? body.academicYearId : existing.academicYearId,
    });
    if (relationErr) {
      res.status(relationErr.status).json({ error: relationErr.error });
      return;
    }

    const updated = await prisma.batch.update({
      where: { id },
      data: {
        ...restBody,
        branchId: nextBranchId,
        ...(body.name ? { name: body.name.trim() } : {}),
        ...(body.timing ? { timing: body.timing.trim() } : {}),
        ...(nextCode ? { code: nextCode } : {}),
        ...(body.startDate !== undefined ? { startDate: body.startDate ? new Date(body.startDate) : null } : {}),
        ...(body.endDate !== undefined ? { endDate: body.endDate ? new Date(body.endDate) : null } : {}),
      },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: updated.branchId,
      action: 'BATCH_UPDATED',
      entityType: 'Batch',
      entityId: updated.id,
      description: `Updated batch ${updated.name} (${updated.code})`,
      ipAddress: req.ip,
    });

    res.json(updated);
  }
);

router.patch(
  '/batches/:id/toggle-status',
  authenticate,
  requirePermission('canManageBatches'),
  async (req, res) => {
    const id = String(req.params.id);
    const existing = await prisma.batch.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }
    if (req.user!.roleType !== RoleType.SUPER_ADMIN && req.user!.branchId && existing.branchId !== req.user!.branchId) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const nextActive = !existing.isActive;
    const updated = await prisma.batch.update({
      where: { id },
      data: {
        isActive: nextActive,
        ...(nextActive && existing.isArchived ? { isArchived: false, archivedAt: null } : {}),
      },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: updated.branchId,
      action: nextActive ? 'BATCH_ACTIVATED' : 'BATCH_DEACTIVATED',
      entityType: 'Batch',
      entityId: updated.id,
      description: `${nextActive ? 'Activated' : 'Deactivated'} batch ${updated.name} (${updated.code})`,
      ipAddress: req.ip,
    });

    res.json(updated);
  }
);

router.patch(
  '/batches/:id/archive',
  authenticate,
  requirePermission('canManageBatches'),
  async (req, res) => {
    const id = String(req.params.id);
    const existing = await prisma.batch.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }
    if (req.user!.roleType !== RoleType.SUPER_ADMIN && req.user!.branchId && existing.branchId !== req.user!.branchId) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const nextArchived = !existing.isArchived;
    const updated = await prisma.batch.update({
      where: { id },
      data: {
        isArchived: nextArchived,
        archivedAt: nextArchived ? new Date() : null,
        isActive: !nextArchived,
      },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: updated.branchId,
      action: nextArchived ? 'BATCH_ARCHIVED' : 'BATCH_RESTORED',
      entityType: 'Batch',
      entityId: updated.id,
      description: `${nextArchived ? 'Archived' : 'Restored'} batch ${updated.name} (${updated.code})`,
      ipAddress: req.ip,
    });

    res.json(updated);
  }
);

function canManageTargetBatch(
  user: { roleType: RoleType; branchId: string | null },
  batch: { branchId: string }
): boolean {
  if (user.roleType === RoleType.SUPER_ADMIN) {
    return true;
  }
  return Boolean(user.branchId) && batch.branchId === user.branchId;
}

router.delete(
  '/batches/:id',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    const id = String(req.params.id);

    const outcome = await prisma.$transaction(async (tx) => {
      const batch = await tx.batch.findUnique({
        where: { id },
        include: {
          _count: { select: { students: true } },
        },
      });
      if (!batch) {
        return {
          status: 404 as const,
          body: { error: 'Batch not found', code: 'BATCH_NOT_FOUND' },
        };
      }

      if (!canManageTargetBatch(req.user!, batch)) {
        return {
          status: 403 as const,
          body: { error: 'Cannot delete batch outside your branch', code: 'FORBIDDEN' },
        };
      }

      if (batch.deletedAt) {
        return {
          status: 409 as const,
          body: { error: 'Batch is already deleted', code: 'BATCH_ALREADY_DELETED' },
        };
      }

      const deletedAt = new Date();
      if (typeof (tx.batch as { updateMany?: unknown }).updateMany === 'function') {
        const updated = await tx.batch.updateMany({
          where: { id, deletedAt: null },
          data: { deletedAt },
        });
        if (updated.count === 0) {
          return {
            status: 409 as const,
            body: {
              error: 'Batch was already deleted by another request.',
              code: 'BATCH_ALREADY_DELETED',
            },
          };
        }
      } else {
        await tx.batch.update({
          where: { id },
          data: { deletedAt },
        });
      }

      const activeStudentCount =
        typeof (tx as { student?: { count?: (args: unknown) => Promise<number> } }).student?.count === 'function'
          ? await (tx as unknown as { student: { count: (args: unknown) => Promise<number> } }).student.count({
              where: { batchId: id, status: { not: StudentStatus.LEFT } },
            })
          : batch._count?.students ?? 0;

      const preservedStudentCount =
        activeStudentCount > 0 ? activeStudentCount : batch._count?.students ?? 0;

      await recordAuditLog(
        {
          userId: req.user!.id,
          userName: req.user!.fullName,
          userRole: req.user!.roleType,
          branchId: batch.branchId,
          action: 'BATCH_DELETED',
          entityType: 'Batch',
          entityId: batch.id,
          description: `Soft-deleted batch ${batch.name} (${batch.code}) with ${preservedStudentCount} enrolled student(s); student records and financial history preserved`,
          metadata: {
            batchId: batch.id,
            batchCode: batch.code,
            batchName: batch.name,
            enrolledStudentCount: preservedStudentCount,
            deletedAt: deletedAt.toISOString(),
            undoWindowSeconds: 60,
          },
          ipAddress: req.ip,
        },
        tx
      );

      return {
        status: 200 as const,
        body: {
          deleted: true,
          id: batch.id,
          name: batch.name,
          code: batch.code,
          deletedAt: deletedAt.toISOString(),
          undoWindowSeconds: 60,
          preservedStudentCount,
        },
      };
    });

    res.status(outcome.status).json(outcome.body);
  }
);

router.post(
  '/batches/:id/restore',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    const id = String(req.params.id);

    const outcome = await prisma.$transaction(async (tx) => {
      const batch = await tx.batch.findUnique({ where: { id } });
      if (!batch) {
        return {
          status: 404 as const,
          body: { error: 'Batch not found', code: 'BATCH_NOT_FOUND' },
        };
      }

      if (!canManageTargetBatch(req.user!, batch)) {
        return {
          status: 403 as const,
          body: { error: 'Cannot restore batch outside your branch', code: 'FORBIDDEN' },
        };
      }

      if (!batch.deletedAt) {
        return {
          status: 409 as const,
          body: {
            error: 'Batch is already active or has already been restored.',
            code: 'BATCH_NOT_DELETED',
          },
        };
      }

      if (typeof (tx.batch as { updateMany?: unknown }).updateMany === 'function') {
        const updated = await tx.batch.updateMany({
          where: { id, deletedAt: batch.deletedAt },
          data: { deletedAt: null },
        });
        if (updated.count === 0) {
          return {
            status: 409 as const,
            body: {
              error: 'Batch restoration conflicted with another request. Please refresh.',
              code: 'BATCH_RESTORE_CONFLICT',
            },
          };
        }
      } else {
        await tx.batch.update({
          where: { id },
          data: { deletedAt: null },
        });
      }

      const restoredAt = new Date();
      const restoredBatch = await tx.batch.findUnique({ where: { id } });

      await recordAuditLog(
        {
          userId: req.user!.id,
          userName: req.user!.fullName,
          userRole: req.user!.roleType,
          branchId: batch.branchId,
          action: 'BATCH_DELETE_UNDONE',
          entityType: 'Batch',
          entityId: batch.id,
          description: `Restored batch ${batch.name} (${batch.code}) from soft delete via undo`,
          metadata: {
            batchId: batch.id,
            batchCode: batch.code,
            batchName: batch.name,
            previousDeletedAt:
              batch.deletedAt instanceof Date
                ? batch.deletedAt.toISOString()
                : String(batch.deletedAt),
            restoredAt: restoredAt.toISOString(),
          },
          ipAddress: req.ip,
        },
        tx
      );

      return {
        status: 200 as const,
        body: {
          restored: true,
          id: batch.id,
          name: batch.name,
          code: batch.code,
          restoredAt: restoredAt.toISOString(),
          batch: restoredBatch,
        },
      };
    });

    res.status(outcome.status).json(outcome.body);
  }
);

export default router;
