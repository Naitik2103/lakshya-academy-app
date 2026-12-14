import { FeeStatus, PaymentRecordStatus, RoleType } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requirePermission, requireRoles, resolveBranchFilter } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditLog } from '../services/auditLog.js';
import { createRouter } from '../utils/createRouter.js';
import { formatStudentReference } from '../utils/studentReference.js';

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
  code: z.string().min(2).max(24),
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
      _count: { select: { students: true, batches: true, classes: true } },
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
      _count: { select: { batches: true, students: true } },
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
        _count: { select: { batches: true, students: true } },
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
        _count: { select: { batches: true, students: true } },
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
        _count: { select: { batches: true, students: true } },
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

  const where: Record<string, unknown> = {};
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
          feeAssignments: {
            select: {
              totalPayable: true,
              paidAmount: true,
              remainingAmount: true,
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

      for (const st of b.students) {
        for (const fa of st.feeAssignments) {
          totalPayable += Number(fa.totalPayable);
          totalCollected += Number(fa.paidAmount);
          totalPending += Number(fa.remainingAmount);
        }
      }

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
        _count: b._count,
        assignedStaff: b.teachers.map((t) => ({
          teacherId: t.teacherId,
          fullName: t.teacher.user.fullName,
          subject: t.subject,
        })),
        financials: {
          studentCount: b._count.students,
          totalPayable,
          totalCollected,
          totalPending,
        },
      };
    })
  );
});

router.get('/batches/:id', authenticate, async (req, res) => {
  const id = String(req.params.id);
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

  if (!batch) {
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

  let totalPayable = 0;
  let totalCollected = 0;
  let totalPending = 0;

  const enrolledStudents = batch.students.map((s) => {
    const payable = s.feeAssignments.reduce((acc, f) => acc + Number(f.totalPayable), 0);
    const paid = s.feeAssignments.reduce((acc, f) => acc + Number(f.paidAmount), 0);
    const pending = s.feeAssignments.reduce((acc, f) => acc + Number(f.remainingAmount), 0);
    totalPayable += payable;
    totalCollected += paid;
    totalPending += pending;

    const feeStatus =
      s.feeAssignments.find((f) => f.status === FeeStatus.OVERDUE)?.status ||
      s.feeAssignments.find((f) => f.status === FeeStatus.PARTIAL)?.status ||
      s.feeAssignments.find((f) => f.status === FeeStatus.PENDING)?.status ||
      (payable > 0 ? FeeStatus.PAID : FeeStatus.PENDING);

    return {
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
      dob: s.dob,
      gender: s.gender,
      address: s.address,
      studentType: s.studentType,
      status: s.status,
      isActive: s.isActive,
      admissionDate: s.admissionDate,
      feeSummary: {
        totalPayable: payable,
        paidAmount: paid,
        remainingAmount: pending,
        status: feeStatus,
      },
    };
  });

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
      totalPayable,
      totalCollected,
      totalPending,
    },
    students: enrolledStudents,
  });
});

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
    const normalizedCode = body.code.trim().toUpperCase();

    const duplicate = await prisma.batch.findUnique({ where: { code: normalizedCode } });
    if (duplicate) {
      res.status(409).json({ error: 'Batch code already exists' });
      return;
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

    const batch = await prisma.batch.create({
      data: {
        code: normalizedCode,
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

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId,
      action: 'BATCH_CREATED',
      entityType: 'Batch',
      entityId: batch.id,
      description: `Created batch ${batch.name} (${batch.code})`,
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
    if (!existing) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }

    if (req.user!.roleType !== RoleType.SUPER_ADMIN && req.user!.branchId && existing.branchId !== req.user!.branchId) {
      res.status(403).json({ error: 'Cannot edit batch outside your branch' });
      return;
    }

    const nextCode = body.code ? body.code.trim().toUpperCase() : undefined;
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
        ...body,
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
    if (!existing) {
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
    if (!existing) {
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

router.delete(
  '/batches/:id',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    const id = String(req.params.id);
    const batch = await prisma.batch.findUnique({
      where: { id },
      include: {
        _count: { select: { students: true } },
      },
    });
    if (!batch) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }

    const paymentCount = await prisma.feePayment.count({
      where: { student: { batchId: id }, status: PaymentRecordStatus.VERIFIED },
    });

    if (batch._count.students > 0 || paymentCount > 0) {
      res.status(409).json({
        error: 'Cannot delete a batch that has student or financial records. Please archive the batch instead.',
      });
      return;
    }

    await prisma.batch.delete({ where: { id } });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: batch.branchId,
      action: 'BATCH_DELETED',
      entityType: 'Batch',
      entityId: batch.id,
      description: `Deleted empty batch ${batch.name} (${batch.code})`,
      ipAddress: req.ip,
    });

    res.json({ deleted: true });
  }
);

export default router;
