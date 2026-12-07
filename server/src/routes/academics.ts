import { FeeStatus, PaymentRecordStatus, RoleType } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requirePermission, requireRoles, resolveBranchFilter } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditLog } from '../services/auditLog.js';
import { createRouter } from '../utils/createRouter.js';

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
});

const batchSchema = z.object({
  code: z.string().min(2).max(24),
  name: z.string().min(2),
  timing: z.string().min(2),
  capacity: z.coerce.number().int().min(1).max(500),
  courseId: z.string().min(1),
  classId: z.string().min(1),
  branchId: z.string().min(1),
  academicYearId: z.string().min(1),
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

    const course = await prisma.course.create({
      data: {
        ...body,
        code: body.code.toUpperCase(),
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
    const updated = await prisma.course.update({
      where: { id },
      data: {
        ...body,
        ...(body.code ? { code: body.code.toUpperCase() } : {}),
      },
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

    const created = await prisma.academicClass.create({
      data: { ...body, branchId },
    });
    res.status(201).json(created);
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
        defaultFee: b.defaultFee !== null ? Number(b.defaultFee) : Number(b.course.defaultFee),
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
        orderBy: { fullName: 'asc' },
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
      fullName: s.fullName,
      mobile: s.mobile,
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
    defaultFee: batch.defaultFee !== null ? Number(batch.defaultFee) : Number(batch.course.defaultFee),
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

    const batch = await prisma.batch.create({
      data: {
        code: body.code.toUpperCase(),
        name: body.name,
        timing: body.timing,
        capacity: body.capacity,
        courseId: body.courseId,
        classId: body.classId,
        branchId,
        academicYearId: body.academicYearId,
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

    const updated = await prisma.batch.update({
      where: { id },
      data: {
        ...body,
        ...(body.code ? { code: body.code.toUpperCase() } : {}),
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
