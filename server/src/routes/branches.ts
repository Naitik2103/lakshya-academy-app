import bcrypt from 'bcryptjs';
import { FeeStatus, PaymentRecordStatus, RoleType, StudentStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requireRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditLog } from '../services/auditLog.js';
import { createRouter } from '../utils/createRouter.js';
import { generateTemporaryPassword } from '../utils/password.js';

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
  const where =
    req.user!.roleType === RoleType.SUPER_ADMIN
      ? {}
      : req.user!.branchId
      ? { id: req.user!.branchId }
      : { id: '__none__' };

  const branches = await prisma.branch.findMany({
    where,
    orderBy: { createdAt: 'asc' },
    include: {
      users: {
        where: { roleType: RoleType.BRANCH_ADMIN, isActive: true },
        select: { id: true, fullName: true, email: true, mobile: true },
      },
      _count: {
        select: {
          students: { where: { isActive: true, status: { not: StudentStatus.LEFT } } },
          teachers: true,
          batches: { where: { deletedAt: null } },
        },
      },
    },
  });

  const payments = await prisma.feePayment.groupBy({
    by: ['branchId'],
    where: { status: PaymentRecordStatus.VERIFIED },
    _sum: { amount: true },
  });

  const assignments = await prisma.studentFeeAssignment.findMany({
    select: {
      remainingAmount: true,
      status: true,
      student: { select: { branchId: true, status: true, isActive: true } },
    },
  });

  const collectedMap = new Map(payments.map((p) => [p.branchId, Number(p._sum.amount ?? 0)]));
  const pendingMap = new Map<string, number>();
  for (const a of assignments) {
    if (
      a.status === FeeStatus.CANCELLED ||
      a.student.status === StudentStatus.LEFT ||
      a.student.isActive === false
    ) {
      continue;
    }
    pendingMap.set(a.student.branchId, (pendingMap.get(a.student.branchId) ?? 0) + Number(a.remainingAmount));
  }

  res.json(
    branches.map((b) => ({
      ...b,
      branchAdmins: b.users,
      stats: {
        students: b._count.students,
        teachers: b._count.teachers,
        batches: b._count.batches,
        totalCollected: collectedMap.get(b.id) ?? 0,
        totalPending: pendingMap.get(b.id) ?? 0,
      },
    }))
  );
});

router.get('/:id', authenticate, async (req, res) => {
  const id = String(req.params.id);
  if (req.user!.roleType !== RoleType.SUPER_ADMIN && req.user!.branchId !== id) {
    res.status(403).json({ error: 'Access denied to this branch' });
    return;
  }

  const branch = await prisma.branch.findUnique({
    where: { id },
    include: {
      users: {
        where: { roleType: RoleType.BRANCH_ADMIN },
        select: { id: true, fullName: true, email: true, mobile: true, isActive: true },
      },
      students: {
        include: {
          course: { select: { name: true } },
          academicClass: { select: { name: true } },
          batch: { select: { name: true } },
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
        where: { deletedAt: null },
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

  const activeStudents = branch.students.filter(
    (st) => st.status !== StudentStatus.LEFT && st.isActive !== false
  );
  const pendingTotal = activeStudents.reduce(
    (sum, st) =>
      sum +
      st.feeAssignments
        .filter((fa) => fa.status !== FeeStatus.CANCELLED)
        .reduce((s, fa) => s + Number(fa.remainingAmount), 0),
    0
  );

  res.json({
    ...branch,
    stats: {
      totalCollected: Number(verifiedSum._sum.amount ?? 0),
      totalPending: pendingTotal,
      studentCount: activeStudents.length,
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
