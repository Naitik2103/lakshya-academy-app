import bcrypt from 'bcryptjs';
import { PaymentRecordStatus, RoleType, StudentStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requireRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import {
  ArchiveError,
  archiveBranchSafely,
  classifyFeeAssignmentForActiveMetrics,
  hasEnrollmentModel,
  isStudentOperational,
  restoreBranchSafely,
} from '../services/archiveService.js';
import { recordAuditLog } from '../services/auditLog.js';
import { createRouter } from '../utils/createRouter.js';
import { generateTemporaryPassword } from '../utils/password.js';

const branchArchiveSchema = z
  .object({
    reason: z.string().trim().max(500, 'Archive reason must be 500 characters or fewer').optional(),
  })
  .optional();

const router = createRouter();

const branchSchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(2),
  address: z.string().min(4),
  city: z.string().min(2),
  state: z.string().min(2),
  pincode: z.string().min(4).max(12),
  phone: z.string().min(7),
  email: z.string().email(),
  isActive: z.boolean().optional(),
});

const assignAdminSchema = z.object({
  userId: z.string().optional(),
  fullName: z.string().min(2).optional(),
  email: z.string().email().optional(),
  mobile: z.string().min(8).optional(),
  password: z.string().min(8).optional(),
});

router.get('/', authenticate, async (req, res) => {
  const includeArchived = req.query.includeArchived === 'true';
  const where: Record<string, unknown> =
    req.user!.roleType === RoleType.SUPER_ADMIN
      ? {}
      : req.user!.branchId
      ? { id: req.user!.branchId }
      : { id: '__none__' };
  if (!includeArchived) {
    where.isArchived = false;
  }

  const enrollmentAware = hasEnrollmentModel(prisma);
  const branchesRaw = await prisma.branch.findMany({
    where,
    orderBy: { createdAt: 'asc' },
    include: {
      users: {
        where: { roleType: RoleType.BRANCH_ADMIN, isActive: true },
        select: { id: true, fullName: true, email: true, mobile: true },
      },
      enrollments: {
        where: {
          isArchived: false,
          isActive: true,
          status: { not: StudentStatus.LEFT },
          batch: { isArchived: false, deletedAt: null },
        },
        select: { studentId: true },
      },
      _count: {
        select: {
          students: {
            where: {
              isArchived: false,
              isActive: true,
              status: { not: StudentStatus.LEFT },
              batch: { isArchived: false, deletedAt: null },
            },
          },
          teachers: true,
          batches: { where: { isArchived: false, deletedAt: null } },
        },
      },
    },
  });

  const branches = branchesRaw.filter((b) =>
    includeArchived ? true : (b as { isArchived?: boolean | null }).isArchived !== true
  );

  const payments = await prisma.feePayment.groupBy({
    by: ['branchId'],
    where: { status: PaymentRecordStatus.VERIFIED },
    _sum: { amount: true },
  });

  const assignments = await prisma.studentFeeAssignment.findMany({
    select: {
      remainingAmount: true,
      status: true,
      enrollment: {
        select: {
          branchId: true,
          status: true,
          isActive: true,
          isArchived: true,
          branch: { select: { isActive: true, isArchived: true } },
          batch: { select: { isActive: true, isArchived: true, deletedAt: true } },
        },
      },
      student: {
        select: {
          branchId: true,
          status: true,
          isActive: true,
          isArchived: true,
          branch: { select: { isActive: true, isArchived: true } },
          batch: { select: { isActive: true, isArchived: true, deletedAt: true } },
        },
      },
    },
  });

  const collectedMap = new Map(payments.map((p) => [p.branchId, Number(p._sum.amount ?? 0)]));
  const pendingMap = new Map<string, number>();
  for (const a of assignments) {
    if (classifyFeeAssignmentForActiveMetrics(a) !== 'ACTIVE') {
      continue;
    }
    const effectiveBranchId = a.enrollment?.branchId ?? a.student.branchId;
    pendingMap.set(effectiveBranchId, (pendingMap.get(effectiveBranchId) ?? 0) + Number(a.remainingAmount));
  }

  res.json(
    branches.map((b) => {
      const enrs = enrollmentAware ? b.enrollments : undefined;
      const studentCount = enrs && enrs.length > 0
        ? new Set(enrs.map((e) => e.studentId)).size
        : b._count.students;
      return {
        ...b,
        branchAdmins: b.users,
        stats: {
          students: studentCount,
          teachers: b._count.teachers,
          batches: b._count.batches,
          totalCollected: collectedMap.get(b.id) ?? 0,
          totalPending: pendingMap.get(b.id) ?? 0,
        },
      };
    })
  );
});

router.get('/:id', authenticate, async (req, res) => {
  const id = String(req.params.id);
  if (req.user!.roleType !== RoleType.SUPER_ADMIN && req.user!.branchId !== id) {
    res.status(403).json({ error: 'Access denied to this branch' });
    return;
  }

  const enrollmentAware = hasEnrollmentModel(prisma);
  const branch = await prisma.branch.findUnique({
    where: { id },
    include: {
      users: {
        where: { roleType: RoleType.BRANCH_ADMIN },
        select: { id: true, fullName: true, email: true, mobile: true, isActive: true },
      },
      enrollments: {
        include: {
          student: { select: { id: true, fullName: true, isArchived: true } },
          batch: { select: { id: true, name: true, isActive: true, isArchived: true, deletedAt: true } },
          feeAssignments: { select: { totalPayable: true, paidAmount: true, remainingAmount: true, status: true } },
        },
      },
      students: {
        include: {
          course: { select: { name: true } },
          academicClass: { select: { name: true } },
          batch: { select: { name: true, isActive: true, isArchived: true, deletedAt: true } },
          feeAssignments: { select: { totalPayable: true, paidAmount: true, remainingAmount: true, status: true } },
        },
        orderBy: { createdAt: 'desc' },
      },
      teachers: {
        include: {
          user: { select: { fullName: true, email: true, mobile: true, isActive: true } },
          batches: { include: { batch: { select: { name: true } } } },
        },
      },
      batches: {
        where: { isArchived: false, deletedAt: null },
        include: { course: { select: { name: true } }, academicClass: { select: { name: true } } },
      },
    },
  });

  if (!branch) {
    res.status(404).json({ error: 'Branch not found' });
    return;
  }

  const verifiedSum = await prisma.feePayment.aggregate({
    where: { branchId: id, status: PaymentRecordStatus.VERIFIED },
    _sum: { amount: true },
  });

  const branchEnrollments = enrollmentAware ? branch.enrollments : undefined;

  let activeStudentCount = 0;
  let pendingTotal = 0;

  if (branchEnrollments && branchEnrollments.length > 0) {
    const activeEnrIds = new Set<string>();
    for (const enr of branchEnrollments) {
      if (enr.student.isArchived) continue;
      for (const fa of enr.feeAssignments) {
        if (
          classifyFeeAssignmentForActiveMetrics({
            status: fa.status,
            enrollment: { ...enr, branch },
            student: { status: enr.status, isActive: enr.isActive, isArchived: enr.student.isArchived, branch, batch: enr.batch },
          }) === 'ACTIVE'
        ) {
          pendingTotal += Number(fa.remainingAmount);
        }
      }
      if (
        enr.status !== StudentStatus.LEFT &&
        enr.status !== StudentStatus.INACTIVE &&
        enr.isActive !== false &&
        !enr.isArchived &&
        branch.isActive &&
        !branch.isArchived &&
        enr.batch.isActive &&
        !enr.batch.isArchived &&
        !enr.batch.deletedAt
      ) {
        activeEnrIds.add(enr.studentId);
      }
    }
    activeStudentCount = activeEnrIds.size;
  } else {
    const activeStudents = branch.students.filter((st) =>
      isStudentOperational({
        ...st,
        branch,
      })
    );
    activeStudentCount = activeStudents.length;
    pendingTotal = activeStudents.reduce(
      (sum, st) =>
        sum +
        st.feeAssignments
          .filter((fa) =>
            classifyFeeAssignmentForActiveMetrics({
              status: fa.status,
              student: { ...st, branch },
            }) === 'ACTIVE'
          )
          .reduce((s, fa) => s + Number(fa.remainingAmount), 0),
      0
    );
  }

  res.json({
    ...branch,
    stats: {
      totalCollected: Number(verifiedSum._sum.amount ?? 0),
      totalPending: pendingTotal,
      studentCount: activeStudentCount,
      teacherCount: branch.teachers.length,
    },
  });
});

router.post(
  '/',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN),
  validateBody(branchSchema),
  async (req, res) => {
    const data = req.body as z.infer<typeof branchSchema>;
    const existing = await prisma.branch.findUnique({ where: { code: data.code.toUpperCase() } });
    if (existing) {
      res.status(409).json({ error: 'Branch code already exists' });
      return;
    }

    const branch = await prisma.branch.create({
      data: { ...data, code: data.code.toUpperCase() },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: branch.id,
      action: 'BRANCH_CREATED',
      entityType: 'Branch',
      entityId: branch.id,
      description: `Created branch ${branch.name} (${branch.code})`,
      ipAddress: req.ip,
    });

    res.status(201).json(branch);
  }
);

router.put(
  '/:id',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN),
  validateBody(branchSchema.partial()),
  async (req, res) => {
    const id = String(req.params.id);
    const data = req.body as Partial<z.infer<typeof branchSchema>>;

    const current = await prisma.branch.findUnique({ where: { id } });
    if (!current) {
      res.status(404).json({ error: 'Branch not found' });
      return;
    }

    const nextCode = data.code ? data.code.toUpperCase() : undefined;
    if (nextCode && nextCode !== current.code) {
      const duplicate = await prisma.branch.findUnique({ where: { code: nextCode } });
      if (duplicate) {
        res.status(409).json({ error: 'Branch code already exists' });
        return;
      }
    }

    const branch = await prisma.branch.update({
      where: { id },
      data: {
        ...data,
        ...(nextCode ? { code: nextCode } : {}),
      },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: branch.id,
      action: 'BRANCH_UPDATED',
      entityType: 'Branch',
      entityId: branch.id,
      description: `Updated branch ${branch.name}`,
      ipAddress: req.ip,
    });

    res.json(branch);
  }
);

router.patch(
  '/:id/toggle-status',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN),
  async (req, res) => {
    const id = String(req.params.id);
    const current = await prisma.branch.findUnique({ where: { id } });
    if (!current) {
      res.status(404).json({ error: 'Branch not found' });
      return;
    }
    if ((current as { isArchived?: boolean | null }).isArchived) {
      res.status(409).json({
        error: 'Branch is archived. Restore it from More → Archive instead.',
      });
      return;
    }

    const updated = await prisma.branch.update({
      where: { id: current.id },
      data: { isActive: !current.isActive },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: updated.id,
      action: updated.isActive ? 'BRANCH_ACTIVATED' : 'BRANCH_DEACTIVATED',
      entityType: 'Branch',
      entityId: updated.id,
      description: `${updated.isActive ? 'Activated' : 'Deactivated'} branch ${updated.name}`,
      ipAddress: req.ip,
    });

    res.json(updated);
  }
);

router.post(
  '/:id/archive',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN),
  validateBody(branchArchiveSchema),
  async (req, res) => {
    try {
      const body = (req.body as { reason?: string } | undefined) ?? {};
      const result = await archiveBranchSafely({
        prisma,
        branchId: String(req.params.id),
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
      if (err instanceof ArchiveError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  }
);

router.delete(
  '/:id',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN),
  async (req, res) => {
    try {
      const body = (req.body as { reason?: string } | undefined) ?? {};
      const result = await archiveBranchSafely({
        prisma,
        branchId: String(req.params.id),
        reason: body.reason || 'Deleted branch by administrator',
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
      if (err instanceof ArchiveError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  }
);

router.post(
  '/:id/restore',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN),
  async (req, res) => {
    try {
      const result = await restoreBranchSafely({
        prisma,
        branchId: String(req.params.id),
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
      if (err instanceof ArchiveError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  }
);

router.post(
  '/:id/assign-admin',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN),
  validateBody(assignAdminSchema),
  async (req, res) => {
    const branchId = String(req.params.id);
    const body = req.body as z.infer<typeof assignAdminSchema>;

    if (body.userId) {
      const updated = await prisma.user.update({
        where: { id: body.userId },
        data: { branchId },
        select: { id: true, fullName: true, email: true, mobile: true, branchId: true },
      });
      res.json(updated);
      return;
    }

    if (!body.fullName || !body.email) {
      res.status(400).json({ error: 'Full name and email are required to create a Branch Admin' });
      return;
    }

    const role = await prisma.role.findUniqueOrThrow({ where: { name: RoleType.BRANCH_ADMIN } });
    const rawPassword = body.password?.trim() || generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(rawPassword, 10);

    const user = await prisma.user.create({
      data: {
        fullName: body.fullName,
        email: body.email,
        mobile: body.mobile,
        passwordHash,
        roleId: role.id,
        roleType: RoleType.BRANCH_ADMIN,
        branchId,
      },
      select: { id: true, fullName: true, email: true, mobile: true, branchId: true },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId,
      action: 'BRANCH_ADMIN_ASSIGNED',
      entityType: 'User',
      entityId: user.id,
      description: `Assigned ${user.fullName} as Branch Admin`,
      ipAddress: req.ip,
    });

    res.status(201).json({
      ...user,
      ...(body.password ? {} : { temporaryPassword: rawPassword }),
    });
  }
);

export default router;
