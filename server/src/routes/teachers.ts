import bcrypt from 'bcryptjs';
import { RoleType } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requireRoles, resolveBranchFilter } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditLog } from '../services/auditLog.js';
import { getAcademySettingsOrDefault } from '../services/pdfDesignSystem.js';
import { buildReportPdfFilename, buildStaffReportPdfBuffer } from '../services/reportPdf.js';
import { DEFAULT_STAFF_PERMISSIONS, resolveStaffPermissions } from '../services/staffPermissions.js';
import { createRouter } from '../utils/createRouter.js';
import { generateTemporaryPassword } from '../utils/password.js';

const router = createRouter();

const permissionsSchema = z
  .object({
    canViewStudents: z.boolean().optional(),
    canRegisterStudents: z.boolean().optional(),
    canEditStudents: z.boolean().optional(),
    canCollectFees: z.boolean().optional(),
    canApplyDiscounts: z.boolean().optional(),
    canIssueReceipts: z.boolean().optional(),
    canImportExcel: z.boolean().optional(),
    canExportData: z.boolean().optional(),
    canViewReports: z.boolean().optional(),
    canManageBatches: z.boolean().optional(),
  })
  .optional();

const teacherSchema = z.object({
  fullName: z.string().min(2),
  email: z.string().email(),
  mobile: z.string().min(8),
  branchId: z.string().min(1),
  subjects: z.array(z.string()).default([]),
  qualification: z.string().optional(),
  experienceYears: z.coerce.number().int().min(0).default(0),
  canManageAttendance: z.boolean().default(true),
  canViewFees: z.boolean().default(false),
  canExportData: z.boolean().default(false),
  staffPermissions: permissionsSchema,
  batchAssignments: z
    .array(
      z.object({
        batchId: z.string(),
        classId: z.string().optional(),
        subject: z.string().optional(),
      })
    )
    .default([]),
});

const staffAccountSchema = z.object({
  fullName: z.string().min(2),
  email: z.string().email(),
  mobile: z.string().min(8).optional(),
  password: z.string().min(8).optional(),
  roleType: z.enum([RoleType.BRANCH_ADMIN, RoleType.STAFF, RoleType.TEACHER]).default(RoleType.STAFF),
  branchId: z.string().nullable().optional(),
  staffPermissions: permissionsSchema,
});

// List all Admin/Staff/Teacher accounts for mobile Staff Management
router.get(
  '/accounts',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    const branchId = resolveBranchFilter(req.user!, req.query.branchId as string | undefined);
    const users = await prisma.user.findMany({
      where: {
        roleType: { in: [RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN, RoleType.STAFF, RoleType.TEACHER] },
        ...(branchId ? { branchId } : {}),
      },
      include: {
        branch: { select: { id: true, name: true, code: true } },
        teacherProfile: {
          include: {
            batches: { include: { batch: { select: { id: true, name: true } } } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(
      users.map((u) => ({
        id: u.id,
        fullName: u.fullName,
        email: u.email,
        mobile: u.mobile,
        roleType: u.roleType,
        branch: u.branch,
        isActive: u.isActive,
        lastLoginAt: u.lastLoginAt,
        createdAt: u.createdAt,
        teacherProfile: u.teacherProfile,
        permissions: resolveStaffPermissions({
          roleType: u.roleType,
          staffPermissions: u.staffPermissions,
          teacherFlags: u.teacherProfile
            ? {
                canViewFees: u.teacherProfile.canViewFees,
                canExportData: u.teacherProfile.canExportData,
              }
            : null,
        }),
      }))
    );
  }
);

router.post(
  '/accounts',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  validateBody(staffAccountSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof staffAccountSchema>;
    if (req.user!.roleType === RoleType.BRANCH_ADMIN && body.roleType === RoleType.BRANCH_ADMIN) {
      res.status(403).json({ error: 'Only Super Admin can create Branch Admin accounts' });
      return;
    }

    const branchId =
      req.user!.roleType === RoleType.BRANCH_ADMIN ? req.user!.branchId : body.branchId ?? null;

    const existing = await prisma.user.findFirst({
      where: {
        OR: [
          { email: { equals: body.email.trim(), mode: 'insensitive' } },
          ...(body.mobile ? [{ mobile: body.mobile.trim() }] : []),
        ],
      },
    });
    if (existing) {
      res.status(409).json({ error: 'A user with this email or mobile already exists' });
      return;
    }

    const role = await prisma.role.upsert({
      where: { name: body.roleType },
      update: {},
      create: {
        name: body.roleType,
        label: body.roleType === RoleType.STAFF ? 'Academy Staff' : body.roleType,
      },
    });

    const rawPassword = body.password?.trim() || generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(rawPassword, 10);
    const mergedPerms = { ...DEFAULT_STAFF_PERMISSIONS, ...(body.staffPermissions ?? {}) };

    const created = await prisma.user.create({
      data: {
        fullName: body.fullName.trim(),
        email: body.email.trim().toLowerCase(),
        mobile: body.mobile?.trim() || null,
        passwordHash,
        roleId: role.id,
        roleType: body.roleType,
        branchId,
        staffPermissions: mergedPerms,
      },
      include: { branch: { select: { id: true, name: true, code: true } } },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId,
      action: 'STAFF_ACCOUNT_CREATED',
      entityType: 'User',
      entityId: created.id,
      description: `Created ${body.roleType} account for ${created.fullName} (${created.email})`,
      ipAddress: req.ip,
    });

    res.status(201).json({
      id: created.id,
      fullName: created.fullName,
      email: created.email,
      mobile: created.mobile,
      roleType: created.roleType,
      branch: created.branch,
      isActive: created.isActive,
      permissions: resolveStaffPermissions({ roleType: created.roleType, staffPermissions: created.staffPermissions }),
      ...(body.password ? {} : { temporaryPassword: rawPassword }),
    });
  }
);

router.put(
  '/accounts/:userId',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  validateBody(staffAccountSchema.partial()),
  async (req, res) => {
    const userId = String(req.params.userId);
    const body = req.body as Partial<z.infer<typeof staffAccountSchema>>;
    const target = await prisma.user.findUnique({ where: { id: userId } });

    if (!target) {
      res.status(404).json({ error: 'Staff account not found' });
      return;
    }

    if (req.user!.roleType === RoleType.BRANCH_ADMIN && target.branchId !== req.user!.branchId) {
      res.status(403).json({ error: 'Cannot edit staff outside your branch' });
      return;
    }

    const roleRecord = body.roleType
      ? await prisma.role.upsert({
          where: { name: body.roleType },
          update: {},
          create: { name: body.roleType, label: body.roleType },
        })
      : null;

    const currentPerms =
      target.staffPermissions && typeof target.staffPermissions === 'object' && !Array.isArray(target.staffPermissions)
        ? (target.staffPermissions as Record<string, unknown>)
        : {};

    const nextPerms = body.staffPermissions
      ? { ...DEFAULT_STAFF_PERMISSIONS, ...currentPerms, ...body.staffPermissions }
      : undefined;

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        fullName: body.fullName?.trim(),
        email: body.email?.trim().toLowerCase(),
        mobile: body.mobile?.trim(),
        branchId: req.user!.roleType === RoleType.SUPER_ADMIN ? body.branchId : undefined,
        ...(roleRecord ? { roleId: roleRecord.id, roleType: body.roleType } : {}),
        ...(nextPerms ? { staffPermissions: nextPerms } : {}),
      },
      include: { branch: { select: { id: true, name: true, code: true } } },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: updated.branchId,
      action: 'STAFF_ACCOUNT_UPDATED',
      entityType: 'User',
      entityId: updated.id,
      description: `Updated staff profile/permissions for ${updated.fullName}`,
      metadata: body.staffPermissions ? { permissions: nextPerms } : undefined,
      ipAddress: req.ip,
    });

    res.json({
      id: updated.id,
      fullName: updated.fullName,
      email: updated.email,
      mobile: updated.mobile,
      roleType: updated.roleType,
      branch: updated.branch,
      isActive: updated.isActive,
      permissions: resolveStaffPermissions({ roleType: updated.roleType, staffPermissions: updated.staffPermissions }),
    });
  }
);

router.patch(
  '/accounts/:userId/toggle-status',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    const userId = String(req.params.userId);
    if (userId === req.user!.id) {
      res.status(400).json({ error: 'You cannot deactivate your own active administrator account' });
      return;
    }

    const target = await prisma.user.findUnique({ where: { id: userId } });
    if (!target) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    if (req.user!.roleType === RoleType.BRANCH_ADMIN && target.branchId !== req.user!.branchId) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const nextActive = !target.isActive;
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { isActive: nextActive } });
      await tx.teacher.updateMany({ where: { userId }, data: { isActive: nextActive } });
      if (!nextActive) {
        await tx.userSession.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: target.branchId,
      action: nextActive ? 'STAFF_ACTIVATED' : 'STAFF_DEACTIVATED',
      entityType: 'User',
      entityId: target.id,
      description: `${nextActive ? 'Activated' : 'Deactivated'} account for ${target.fullName}`,
      ipAddress: req.ip,
    });

    res.json({ id: target.id, isActive: nextActive });
  }
);

router.get(
  '/',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    const branchId = resolveBranchFilter(req.user!, req.query.branchId as string | undefined);
    const teachers = await prisma.teacher.findMany({
      where: branchId ? { branchId } : {},
      include: {
        user: { select: { id: true, fullName: true, email: true, mobile: true, isActive: true, staffPermissions: true } },
        branch: { select: { id: true, name: true, code: true } },
        batches: {
          where: {
            batch: { deletedAt: null, isArchived: false, branch: { isActive: true, isArchived: false } },
          },
          include: {
            batch: {
              select: {
                id: true,
                name: true,
                code: true,
                timing: true,
                _count: { select: { students: { where: { isArchived: false } } } },
              },
            },
            academicClass: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(teachers);
  }
);

async function validateTeacherBatchAssignments(
  batchAssignments: Array<{ batchId: string }> | undefined,
  branchId: string
): Promise<string | null> {
  if (!batchAssignments?.length || typeof prisma.batch?.findMany !== 'function') {
    return null;
  }
  const batchIds = Array.from(new Set(batchAssignments.map((b) => b.batchId)));
  const found = await prisma.batch.findMany({
    where: {
      id: { in: batchIds },
      deletedAt: null,
      isArchived: false,
      branch: { isActive: true, isArchived: false },
    },
    select: {
      id: true,
      branchId: true,
      isArchived: true,
      deletedAt: true,
      branch: { select: { isActive: true, isArchived: true } },
    },
  });
  const operationalFound = found.filter(
    (b) =>
      !b.deletedAt &&
      !b.isArchived &&
      (!b.branch || (b.branch.isActive !== false && b.branch.isArchived !== true))
  );
  if (operationalFound.length !== batchIds.length) {
    return 'One or more selected batches are deleted, archived, or unavailable.';
  }
  if (operationalFound.some((b) => b.branchId !== branchId)) {
    return 'Cannot assign batches from a different branch.';
  }
  return null;
}

router.post(
  '/',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  validateBody(teacherSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof teacherSchema>;
    const branchId = req.user!.roleType === RoleType.BRANCH_ADMIN ? req.user!.branchId! : body.branchId;

    const batchErr = await validateTeacherBatchAssignments(body.batchAssignments, branchId);
    if (batchErr) {
      res.status(409).json({ error: batchErr });
      return;
    }

    const existing = await prisma.user.findFirst({
      where: { OR: [{ email: body.email }, { mobile: body.mobile }] },
    });
    if (existing) {
      res.status(409).json({ error: 'A user with this email or mobile already exists' });
      return;
    }

    const role = await prisma.role.findUniqueOrThrow({ where: { name: RoleType.TEACHER } });
    const tempPassword = generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(tempPassword, 10);
    const count = await prisma.teacher.count();
    const employeeCode = `TCH-${String(count + 1).padStart(3, '0')}`;

    const teacher = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: body.email,
          mobile: body.mobile,
          fullName: body.fullName,
          passwordHash,
          roleId: role.id,
          roleType: RoleType.TEACHER,
          branchId,
          staffPermissions: body.staffPermissions ?? undefined,
        },
      });

      const created = await tx.teacher.create({
        data: {
          userId: user.id,
          employeeCode,
          branchId,
          subjects: body.subjects,
          qualification: body.qualification,
          experienceYears: body.experienceYears,
          canManageAttendance: body.canManageAttendance,
          canViewFees: body.canViewFees,
          canExportData: body.canExportData,
        },
      });

      for (const ba of body.batchAssignments) {
        await tx.teacherBatch.create({
          data: {
            teacherId: created.id,
            batchId: ba.batchId,
            classId: ba.classId || null,
            subject: ba.subject || body.subjects[0] || null,
          },
        });
      }

      return created;
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId,
      action: 'TEACHER_CREATED',
      entityType: 'Teacher',
      entityId: teacher.id,
      description: `Added teacher ${body.fullName} (${employeeCode})`,
      ipAddress: req.ip,
    });

    res.status(201).json({ ...teacher, temporaryPassword: tempPassword });
  }
);

router.put(
  '/:id',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  validateBody(teacherSchema.partial()),
  async (req, res) => {
    const id = String(req.params.id);
    const body = req.body as Partial<z.infer<typeof teacherSchema>>;
    const existing = await prisma.teacher.findUniqueOrThrow({ where: { id } });

    if (req.user!.roleType === RoleType.BRANCH_ADMIN && existing.branchId !== req.user!.branchId) {
      res.status(403).json({ error: 'Cannot edit teacher outside your branch' });
      return;
    }

    const nextBranchId =
      req.user!.roleType === RoleType.SUPER_ADMIN && body.branchId ? body.branchId : existing.branchId;
    const batchErr = await validateTeacherBatchAssignments(body.batchAssignments, nextBranchId);
    if (batchErr) {
      res.status(409).json({ error: batchErr });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (body.fullName || body.email || body.mobile || body.branchId || body.staffPermissions) {
        await tx.user.update({
          where: { id: existing.userId },
          data: {
            fullName: body.fullName,
            email: body.email,
            mobile: body.mobile,
            branchId: req.user!.roleType === RoleType.SUPER_ADMIN ? body.branchId : undefined,
            staffPermissions: body.staffPermissions ?? undefined,
          },
        });
      }

      const t = await tx.teacher.update({
        where: { id: existing.id },
        data: {
          branchId: req.user!.roleType === RoleType.SUPER_ADMIN ? body.branchId : undefined,
          subjects: body.subjects,
          qualification: body.qualification,
          experienceYears: body.experienceYears,
          canManageAttendance: body.canManageAttendance,
          canViewFees: body.canViewFees,
          canExportData: body.canExportData,
        },
      });

      if (body.batchAssignments) {
        await tx.teacherBatch.deleteMany({ where: { teacherId: existing.id } });
        for (const ba of body.batchAssignments) {
          await tx.teacherBatch.create({
            data: {
              teacherId: existing.id,
              batchId: ba.batchId,
              classId: ba.classId || null,
              subject: ba.subject || null,
            },
          });
        }
      }

      return t;
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: updated.branchId,
      action: 'TEACHER_UPDATED',
      entityType: 'Teacher',
      entityId: updated.id,
      description: `Updated teacher ${updated.employeeCode} permissions and assignments`,
      ipAddress: req.ip,
    });

    res.json(updated);
  }
);

router.patch(
  '/:id/toggle-status',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    const id = String(req.params.id);
    const existing = await prisma.teacher.findUniqueOrThrow({
      where: { id },
      include: { user: true },
    });
    if (req.user!.roleType === RoleType.BRANCH_ADMIN && existing.branchId !== req.user!.branchId) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const nextActive = !existing.isActive;
    await prisma.$transaction(async (tx) => {
      await tx.teacher.update({ where: { id: existing.id }, data: { isActive: nextActive } });
      await tx.user.update({ where: { id: existing.userId }, data: { isActive: nextActive } });
      if (!nextActive) {
        await tx.userSession.updateMany({
          where: { userId: existing.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: existing.branchId,
      action: nextActive ? 'TEACHER_ACTIVATED' : 'TEACHER_DEACTIVATED',
      entityType: 'Teacher',
      entityId: existing.id,
      description: `${nextActive ? 'Activated' : 'Deactivated'} staff account for ${existing.user.fullName}`,
      ipAddress: req.ip,
    });

    res.json({ id: existing.id, isActive: nextActive });
  }
);

router.get(
  '/export/pdf',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    const scopedBranchId = resolveBranchFilter(req.user!, req.query.branchId as string | undefined);
    const [settings, branch, staff] = await Promise.all([
      getAcademySettingsOrDefault(),
      scopedBranchId ? prisma.branch.findUnique({ where: { id: scopedBranchId } }) : Promise.resolve(null),
      prisma.user.findMany({
        where: {
          roleType: { in: [RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN, RoleType.STAFF, RoleType.TEACHER] },
          ...(scopedBranchId ? { branchId: scopedBranchId } : {}),
        },
        include: {
          branch: { select: { name: true } },
          teacherProfile: {
            include: {
              batches: { include: { batch: { select: { name: true } } } },
            },
          },
        },
        orderBy: [{ roleType: 'asc' }, { fullName: 'asc' }],
      }),
    ]);

    const pdfBuffer = await buildStaffReportPdfBuffer({ staff, settings, branch });
    const filename = buildReportPdfFilename('staff');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(pdfBuffer);
  }
);

export default router;
