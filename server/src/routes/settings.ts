import type { NextFunction, Request, Response } from 'express';
import { RoleType } from '@prisma/client';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requireRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditLog } from '../services/auditLog.js';
import { getAcademySettingsOrDefault, INDIAN_GSTIN_REGEX } from '../services/pdfDesignSystem.js';
import { createRouter } from '../utils/createRouter.js';

const router = createRouter();

const trimOptionalString = (val: unknown) => (typeof val === 'string' ? val.trim() : val);

const gstNumberSchema = z
  .preprocess(
    (val) => {
      if (val === null || val === undefined) return null;
      if (typeof val === 'string') {
        const trimmed = val.trim().toUpperCase();
        return trimmed === '' ? null : trimmed;
      }
      return val;
    },
    z
      .string()
      .regex(
        INDIAN_GSTIN_REGEX,
        'Enter a valid 15-character Indian GSTIN (2 state digits, 5 letters, 4 digits, 1 letter, 1 entity code, Z, 1 checksum character) or leave blank.'
      )
      .nullable()
  )
  .optional();

const settingsSchema = z.object({
  academyName: z.preprocess(trimOptionalString, z.string().min(2, 'Academy name must be at least 2 characters')).optional(),
  tagline: z.preprocess(trimOptionalString, z.string().max(200)).optional(),
  logoUrl: z.string().nullable().optional(),
  email: z.preprocess(
    trimOptionalString,
    z.union([z.string().email('Enter a valid email address'), z.literal('')])
  ).optional(),
  phone: z.preprocess(trimOptionalString, z.string().max(30)).optional(),
  website: z.preprocess(trimOptionalString, z.string().max(200)).optional(),
  address: z
    .preprocess(
      trimOptionalString,
      z.string().min(1, 'Academy address cannot be empty').max(300, 'Academy address is too long')
    )
    .optional(),
  gstNumber: gstNumberSchema,
  defaultCurrency: z.preprocess(
    (val) => (typeof val === 'string' ? val.trim().toUpperCase() : val),
    z.string().min(3).max(6)
  ).optional(),
  receiptPrefix: z.preprocess(trimOptionalString, z.string().min(1).max(15)).optional(),
  receiptFormat: z.enum(['ACADEMIC_YEAR_SLASH', 'LEGACY_DASH']).optional(),
  receiptFooterNote: z.preprocess(trimOptionalString, z.string().max(300)).optional(),
  authorizedSignatory: z.preprocess(trimOptionalString, z.string().max(150)).optional(),
  defaultLateFee: z.coerce.number().min(0).optional(),
  reminderDaysBefore: z.coerce.number().int().min(0).max(30).optional(),
  reminderOnDueDate: z.boolean().optional(),
  reminderDaysAfter: z.coerce.number().int().min(0).max(30).optional(),
  enableSmsReminders: z.boolean().optional(),
  enableWhatsappReminders: z.boolean().optional(),
});

const academicYearSchema = z.object({
  name: z.string().min(4),
  startDate: z.string(),
  endDate: z.string(),
  isCurrent: z.boolean().default(false),
});

router.get('/', authenticate, async (_req, res) => {
  const [settings, academicYears, roles] = await Promise.all([
    getAcademySettingsOrDefault(),
    prisma.academicYear.findMany({ orderBy: { startDate: 'desc' } }),
    prisma.role.findMany({
      include: {
        permissions: { include: { permission: true } },
      },
    }),
  ]);

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    settings,
    academicYears,
    roles,
    integrations: {
      googleSignInConfigured: env.googleClientIds.length > 0,
      cashCollectionOnly: true,
      gstConfigured: Boolean(settings.gstNumber?.trim()),
      pushNotificationsConfigured: true,
    },
  });
});

async function handleSettingsUpdate(req: Request, res: Response, _next: NextFunction) {
  const body = req.body as z.infer<typeof settingsSchema>;
  const updated = await prisma.academySettings.upsert({
    where: { id: 'default' },
    update: body,
    create: { id: 'default', ...body },
  });

  await recordAuditLog({
    userId: req.user!.id,
    userName: req.user!.fullName,
    userRole: req.user!.roleType,
    action: 'SETTINGS_UPDATED',
    entityType: 'AcademySettings',
    entityId: 'default',
    description: 'Updated Lakshya Academy system settings & receipt preferences',
    ipAddress: req.ip,
  });

  res.setHeader('Cache-Control', 'no-store');
  res.json(updated);
}

router.put(
  '/',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN),
  validateBody(settingsSchema),
  handleSettingsUpdate
);

router.patch(
  '/',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN),
  validateBody(settingsSchema),
  handleSettingsUpdate
);

router.post(
  '/academic-years',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN),
  validateBody(academicYearSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof academicYearSchema>;
    const created = await prisma.$transaction(async (tx) => {
      if (body.isCurrent) {
        await tx.academicYear.updateMany({ data: { isCurrent: false } });
      }
      return tx.academicYear.create({
        data: {
          name: body.name,
          startDate: new Date(body.startDate),
          endDate: new Date(body.endDate),
          isCurrent: body.isCurrent,
        },
      });
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      action: 'ACADEMIC_YEAR_CREATED',
      entityType: 'AcademicYear',
      entityId: created.id,
      description: `Created academic year ${created.name}`,
      ipAddress: req.ip,
    });

    res.status(201).json(created);
  }
);

router.patch(
  '/permissions/:rolePermissionId',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN),
  async (req, res) => {
    const id = String(req.params.rolePermissionId);
    const { enabled } = req.body as { enabled: boolean };
    const updated = await prisma.rolePermission.update({
      where: { id },
      data: { enabled: Boolean(enabled) },
      include: { role: true, permission: true },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      action: 'PERMISSION_CHANGED',
      entityType: 'RolePermission',
      entityId: updated.id,
      description: `${updated.enabled ? 'Enabled' : 'Disabled'} ${updated.permission.code} for ${updated.role.label}`,
      ipAddress: req.ip,
    });

    res.json(updated);
  }
);

router.get(
  '/backup',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN),
  async (req, res) => {
    const [branches, courses, students, feeAssignments, payments, receipts, settings] = await Promise.all([
      prisma.branch.findMany(),
      prisma.course.findMany(),
      prisma.student.findMany(),
      prisma.studentFeeAssignment.findMany(),
      prisma.feePayment.findMany(),
      prisma.receipt.findMany(),
      prisma.academySettings.findMany(),
    ]);

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      action: 'DATABASE_BACKUP_EXPORTED',
      entityType: 'System',
      description: 'Exported full academy JSON backup snapshot',
      ipAddress: req.ip,
    });

    res.setHeader('Content-Disposition', `attachment; filename="lakshya-backup-${Date.now()}.json"`);
    res.json({
      exportedAt: new Date().toISOString(),
      academy: 'Lakshya Academy',
      counts: {
        branches: branches.length,
        courses: courses.length,
        students: students.length,
        feeAssignments: feeAssignments.length,
        payments: payments.length,
        receipts: receipts.length,
      },
      data: { branches, courses, students, feeAssignments, payments, receipts, settings },
    });
  }
);

export default router;
