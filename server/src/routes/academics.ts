import { FeeStatus, PaymentRecordStatus, Prisma, RoleType, StudentStatus } from '@prisma/client';
import * as XLSX from 'xlsx';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requirePermission, requireRoles, resolveBranchFilter } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import {
  ArchiveError,
  archiveOrDeleteBatchSafely,
  hasEnrollmentModel,
  isBranchOperational,
  restoreBatchSafely,
} from '../services/archiveService.js';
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
  const enrollmentAware = hasEnrollmentModel(prisma);

  const where: Record<string, unknown> = {
    deletedAt: null,
    branch: includeArchived
      ? { isArchived: false }
      : { isActive: true, isArchived: false },
  };
  if (branchId) where.branchId = branchId;
  if (!includeArchived) where.isArchived = false;

  const batchesRaw = await prisma.batch.findMany({
    where,
    include: {
      course: { select: { id: true, name: true, defaultFee: true } },
      academicClass: { select: { id: true, name: true } },
      branch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true } },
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
      enrollments: {
        select: {
          id: true,
          status: true,
          isActive: true,
          isArchived: true,
          student: { select: { isArchived: true } },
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
      students: {
        select: {
          id: true,
          status: true,
          isActive: true,
          isArchived: true,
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

  const batches = batchesRaw.filter((b) => {
    const br = b.branch as { isActive?: boolean; isArchived?: boolean } | null;
    if (!br) return true;
    if (br.isArchived === true) return false;
    return includeArchived ? true : isBranchOperational(br);
  });

  res.json(
    batches.map((b) => {
      let totalPayable = 0;
      let totalCollected = 0;
      let totalPending = 0;
      let activeStudentCount = 0;
      let nonWithdrawnCount = 0;

      const batchEnrollments = (
        b as {
          enrollments?: Array<{
            id: string;
            status: StudentStatus;
            isActive: boolean;
            isArchived: boolean;
            student?: { isArchived: boolean } | null;
            feeAssignments: Array<{
              totalPayable: unknown;
              paidAmount: unknown;
              remainingAmount: unknown;
              status: FeeStatus;
            }>;
          }>;
        }
      ).enrollments;

      if (enrollmentAware && batchEnrollments) {
        for (const enr of batchEnrollments) {
          const isArchivedEntry = enr.isArchived === true || enr.student?.isArchived === true;
          const isWithdrawn = enr.status === StudentStatus.LEFT;
          const isCompletedPromoted =
            enr.status === StudentStatus.COMPLETED ||
            enr.status === StudentStatus.INACTIVE ||
            enr.isActive === false;
          if (!isWithdrawn && !isArchivedEntry && !isCompletedPromoted) {
            nonWithdrawnCount += 1;
            if (enr.status === StudentStatus.ACTIVE && enr.isActive !== false) {
              activeStudentCount += 1;
            }
          }
          for (const fa of enr.feeAssignments) {
            const paid = Number(fa.paidAmount);
            totalCollected += paid;
            if (isArchivedEntry) {
              continue;
            }
            if (isWithdrawn || fa.status === FeeStatus.CANCELLED) {
              totalPayable += paid;
            } else {
              totalPayable += Number(fa.totalPayable);
              totalPending += Number(fa.remainingAmount);
            }
          }
        }
      } else {
        for (const st of b.students) {
          const isArchivedStudent = (st as { isArchived?: boolean | null }).isArchived === true;
          const isWithdrawn = st.status === StudentStatus.LEFT;
          if (!isWithdrawn && !isArchivedStudent) {
            nonWithdrawnCount += 1;
          }
          if (
            !isArchivedStudent &&
            st.isActive !== false &&
            (!st.status || st.status === StudentStatus.ACTIVE)
          ) {
            activeStudentCount += 1;
          }
          for (const fa of st.feeAssignments) {
            const paid = Number(fa.paidAmount);
            totalCollected += paid;
            if (isArchivedStudent) {
              continue;
            }
            if (isWithdrawn || fa.status === FeeStatus.CANCELLED) {
              totalPayable += paid;
            } else {
              totalPayable += Number(fa.totalPayable);
              totalPending += Number(fa.remainingAmount);
            }
          }
        }
      }

      const displayStudentCount =
        enrollmentAware && batchEnrollments
          ? nonWithdrawnCount
          : b.students.length > 0
            ? nonWithdrawnCount
            : b._count.students;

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
  const enrollmentAware = hasEnrollmentModel(prisma);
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
      enrollments: {
        orderBy: [{ rollNumber: 'asc' }, { admissionDate: 'asc' }],
        include: {
          student: true,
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

  if (!batch || batch.deletedAt || (batch.branch as { isArchived?: boolean } | null)?.isArchived) {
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
    enrollmentId?: string;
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

  const batchEnrollments = batch.enrollments;

  if (enrollmentAware && batchEnrollments) {
    for (const enr of batchEnrollments) {
      const s = enr.student;
      const isArchivedEntry = enr.isArchived === true || s.isArchived === true;
      const isWithdrawn = enr.status === StudentStatus.LEFT;
      const isCompletedPromoted =
        enr.status === StudentStatus.COMPLETED ||
        enr.status === StudentStatus.INACTIVE ||
        enr.isActive === false;
      for (const fa of enr.feeAssignments) {
        const paid = Number(fa.paidAmount);
        totalCollected += paid;
        if (isArchivedEntry) {
          continue;
        }
        if (isWithdrawn || fa.status === FeeStatus.CANCELLED) {
          totalPayable += paid;
        } else {
          totalPayable += Number(fa.totalPayable);
          totalPending += Number(fa.remainingAmount);
        }
      }

      if (isWithdrawn || isArchivedEntry || isCompletedPromoted) {
        continue;
      }

      if (enr.isActive !== false && enr.status === StudentStatus.ACTIVE) {
        activeStudentCount += 1;
      }

      const feeSummary = summarizeStudentFeeAssignments(enr.feeAssignments);
      const effectiveRoll = enr.rollNumber ?? s.rollNumber;

      enrolledStudents.push({
        id: s.id,
        enrollmentId: enr.id,
        studentCode: s.studentCode,
        studentReference:
          enr.studentReferenceSnapshot ||
          formatStudentReference({
            batchCode: batch.code,
            batchName: batch.name,
            branchName: batch.branch.name,
            rollNumber: effectiveRoll,
            studentCode: s.studentCode,
          }),
        rollNumber: effectiveRoll,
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
        status: enr.status,
        isActive: enr.isActive,
        admissionDate: enr.admissionDate,
        feeSummary,
      });
    }
  } else {
    for (const s of batch.students) {
      const isArchivedStudent = (s as { isArchived?: boolean | null }).isArchived === true;
      const isWithdrawn = s.status === StudentStatus.LEFT;
      for (const fa of s.feeAssignments) {
        const paid = Number(fa.paidAmount);
        totalCollected += paid;
        if (isArchivedStudent) {
          continue;
        }
        if (isWithdrawn || fa.status === FeeStatus.CANCELLED) {
          totalPayable += paid;
        } else {
          totalPayable += Number(fa.totalPayable);
          totalPending += Number(fa.remainingAmount);
        }
      }

      if (isWithdrawn || isArchivedStudent) {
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
        branch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true } },
      },
    });

    if (!batch || batch.deletedAt || (batch.branch as { isArchived?: boolean } | null)?.isArchived) {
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
    const enrollmentAware = hasEnrollmentModel(prisma);

    if (enrollmentAware) {
      const enrAndClauses: Prisma.StudentBatchEnrollmentWhereInput[] = [
        { batchId: batch.id },
        { isArchived: false },
        { status: StudentStatus.ACTIVE },
        { isActive: true },
        { student: { isArchived: false, isActive: true } },
      ];
      if (searchSpec.where) {
        enrAndClauses.push({
          OR: [
            { rollNumber: { contains: searchSpec.trimmed, mode: 'insensitive' } },
            { studentReferenceSnapshot: { contains: searchSpec.trimmed, mode: 'insensitive' } },
            { student: searchSpec.where },
          ],
        });
      }
      const enrWhere: Prisma.StudentBatchEnrollmentWhereInput = { AND: enrAndClauses };
      const fetchAllForPostFilter = searchSpec.needsReferencePostFilter;
      const [rawTotal, enrollments] = await Promise.all([
        prisma.studentBatchEnrollment.count({ where: enrWhere }),
        prisma.studentBatchEnrollment.findMany({
          where: enrWhere,
          skip: fetchAllForPostFilter ? undefined : (pageNum - 1) * limitNum,
          take: fetchAllForPostFilter ? undefined : limitNum,
          orderBy: [{ rollNumber: 'asc' }, { admissionDate: 'asc' }],
          include: {
            student: true,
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

      let mapped = enrollments.map((enr) => {
        const s = enr.student;
        const effectiveRoll = enr.rollNumber ?? s.rollNumber;
        const studentReference =
          enr.studentReferenceSnapshot ||
          formatStudentReference({
            batchCode: batch.code,
            batchName: batch.name,
            branchName: batch.branch?.name ?? enr.branch?.name,
            rollNumber: effectiveRoll,
            studentCode: s.studentCode,
          });
        return {
          id: s.id,
          enrollmentId: enr.id,
          studentCode: s.studentCode,
          studentReference,
          rollNumber: effectiveRoll,
          firstName: s.firstName,
          fatherName: s.fatherName,
          surname: s.surname,
          fullName: s.fullName,
          mobile: s.mobile,
          alternateMobile: s.alternateMobile,
          email: s.email ?? null,
          studentType: s.studentType,
          status: enr.status,
          isActive: enr.isActive,
          admissionDate: enr.admissionDate,
          feeSummary: summarizeStudentFeeAssignments(enr.feeAssignments),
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
      return;
    }

    const andClauses: Prisma.StudentWhereInput[] = [
      { batchId: batch.id },
      { isArchived: false },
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
          (s as { isArchived?: boolean | null }).isArchived !== true &&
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
  if (!isBranchOperational(branch as { isActive?: boolean; isArchived?: boolean })) {
    return { status: 409, error: 'Cannot create or assign a batch under an archived or inactive branch' };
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
    const existing = await prisma.batch.findUnique({
      where: { id },
      include: { branch: { select: { id: true, name: true, isActive: true, isArchived: true } } },
    });
    if (!existing || existing.deletedAt) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }
    if (req.user!.roleType !== RoleType.SUPER_ADMIN && req.user!.branchId && existing.branchId !== req.user!.branchId) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const nextActive = !existing.isActive;
    if (nextActive && existing.branch && !isBranchOperational(existing.branch)) {
      res.status(409).json({
        error: `Cannot activate batch "${existing.name}" while branch "${existing.branch.name}" is archived or inactive. Restore the branch first.`,
      });
      return;
    }

    if (nextActive && existing.isArchived) {
      try {
        const result = await restoreBatchSafely({
          prisma,
          batchId: id,
          source: 'ARCHIVE',
          actor: {
            id: req.user!.id,
            fullName: req.user!.fullName,
            roleType: req.user!.roleType,
            branchId: req.user!.branchId,
            ipAddress: req.ip,
          },
        });
        res.json(result.batch);
        return;
      } catch (err) {
        if (err instanceof ArchiveError) {
          res.status(err.statusCode).json({ error: err.message, code: err.code });
          return;
        }
        throw err;
      }
    }

    const updated = await prisma.batch.update({
      where: { id },
      data: { isActive: nextActive },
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

    try {
      const actor = {
        id: req.user!.id,
        fullName: req.user!.fullName,
        roleType: req.user!.roleType,
        branchId: req.user!.branchId,
        ipAddress: req.ip,
      };
      if (existing.isArchived) {
        const result = await restoreBatchSafely({
          prisma,
          batchId: id,
          source: 'ARCHIVE',
          actor,
        });
        res.json(result.batch);
        return;
      }
      const reason =
        typeof (req.body as { reason?: unknown } | undefined)?.reason === 'string'
          ? ((req.body as { reason: string }).reason)
          : undefined;
      const result = await archiveOrDeleteBatchSafely({
        prisma,
        batchId: id,
        mode: 'ARCHIVE',
        reason,
        actor,
      });
      res.json(result.batch);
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
  '/batches/:id',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    try {
      const reason =
        typeof (req.body as { reason?: unknown } | undefined)?.reason === 'string'
          ? ((req.body as { reason: string }).reason)
          : undefined;
      const result = await archiveOrDeleteBatchSafely({
        prisma,
        batchId: String(req.params.id),
        mode: 'SOFT_DELETE',
        reason,
        actor: {
          id: req.user!.id,
          fullName: req.user!.fullName,
          roleType: req.user!.roleType,
          branchId: req.user!.branchId,
          ipAddress: req.ip,
        },
      });
      res.status(200).json({
        deleted: true,
        id: result.batch!.id,
        name: result.batch!.name,
        code: result.batch!.code,
        deletedAt: result.timestamp.toISOString(),
        undoWindowSeconds: 60,
        preservedStudentCount: result.preservedStudentCount,
        cascadedStudentCount: result.cascadedStudentCount,
      });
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
  '/batches/:id/restore',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    try {
      const result = await restoreBatchSafely({
        prisma,
        batchId: String(req.params.id),
        source: 'UNDO',
        actor: {
          id: req.user!.id,
          fullName: req.user!.fullName,
          roleType: req.user!.roleType,
          branchId: req.user!.branchId,
          ipAddress: req.ip,
        },
      });
      res.status(200).json(result);
    } catch (err) {
      if (err instanceof ArchiveError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  }
);

export default router;
