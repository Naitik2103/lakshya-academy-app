import { FeeFrequency, FeeStatus, FeeType, PaymentRecordStatus, RoleType, StudentStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requirePermission, requireRoles, resolveBranchFilter } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import {
  classifyFeeAssignmentForActiveMetrics,
  hasEnrollmentModel,
  isBatchOperational,
  isBranchOperational,
  isEnrollmentInArchivedScope,
  isEnrollmentOperational,
  isStudentInArchivedScope,
} from '../services/archiveService.js';
import { recordAuditLog } from '../services/auditLog.js';
import { computeFeeLedger, recalculateAssignmentTx } from '../services/feeCalculator.js';
import { createRouter } from '../utils/createRouter.js';
import { buildPaymentMethodPrismaFilter, normalizeStudentTypeFilter } from '../utils/feeClassification.js';
import { buildStudentReferenceFromRelations } from '../utils/studentReference.js';

const router = createRouter();

const feeStructureSchema = z.object({
  name: z.string().min(2),
  feeType: z.nativeEnum(FeeType),
  frequency: z.nativeEnum(FeeFrequency),
  amount: z.coerce.number().positive(),
  lateFeeAmount: z.coerce.number().min(0).default(0),
  dueDayOfMonth: z.coerce.number().int().min(1).max(28).default(10),
  branchId: z.string().nullable().optional(),
  courseId: z.string().nullable().optional(),
  classId: z.string().nullable().optional(),
  academicYearId: z.string().min(1),
});

const assignFeeSchema = z.object({
  studentId: z.string().min(1),
  enrollmentId: z.string().optional().nullable(),
  feeStructureId: z.string().optional().nullable(),
  academicYearId: z.string().optional(),
  title: z.string().min(2),
  feeType: z.nativeEnum(FeeType),
  frequency: z.nativeEnum(FeeFrequency),
  baseAmount: z.coerce.number().min(0),
  additionalCharges: z.coerce.number().min(0).default(0),
  discountAmount: z.coerce.number().min(0).default(0),
  scholarshipAmount: z.coerce.number().min(0).default(0),
  lateFeeAmount: z.coerce.number().min(0).default(0),
  dueDate: z.string(),
  notes: z.string().optional(),
});

const updateAssignmentAdjustmentsSchema = z.object({
  additionalCharges: z.coerce.number().min(0).optional(),
  discountAmount: z.coerce.number().min(0).optional(),
  scholarshipAmount: z.coerce.number().min(0).optional(),
  lateFeeAmount: z.coerce.number().min(0).optional(),
  dueDate: z.string().optional(),
  notes: z.string().optional(),
});

router.get(
  '/structures',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN, RoleType.STAFF),
  async (req, res) => {
    const branchId = resolveBranchFilter(req.user!, req.query.branchId as string | undefined);
    const structures = await prisma.feeStructure.findMany({
      where: branchId ? { OR: [{ branchId }, { branchId: null }] } : {},
      include: {
        branch: { select: { name: true } },
        course: { select: { name: true } },
        academicClass: { select: { name: true } },
        academicYear: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json(structures);
  }
);

router.post(
  '/structures',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  validateBody(feeStructureSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof feeStructureSchema>;
    const branchId =
      req.user!.roleType === RoleType.BRANCH_ADMIN ? req.user!.branchId : body.branchId ?? null;

    const created = await prisma.feeStructure.create({
      data: { ...body, branchId },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId,
      action: 'FEE_STRUCTURE_CREATED',
      entityType: 'FeeStructure',
      entityId: created.id,
      description: `Configured fee structure: ${created.name} (INR ${Number(created.amount)})`,
      ipAddress: req.ip,
    });

    res.status(201).json(created);
  }
);

router.get(
  '/assignments',
  authenticate,
  requirePermission('canCollectFees'),
  async (req, res) => {
    const {
      branchId,
      academicYearId,
      classId,
      batchId,
      studentId,
      enrollmentId,
      studentType,
      paymentMethod,
      status,
      search,
    } = req.query as Record<string, string | undefined>;
    const scopedBranchId = resolveBranchFilter(req.user!, branchId);
    const enrollmentAware = hasEnrollmentModel(prisma);

    const where: Record<string, unknown> = {};
    const andClauses: Record<string, unknown>[] = [];
    if (status && status !== 'ALL') where.status = status;
    if (academicYearId && academicYearId !== 'ALL') where.academicYearId = academicYearId;
    if (studentId && studentId !== 'ALL') where.studentId = studentId;
    if (enrollmentId && enrollmentId !== 'ALL') where.enrollmentId = enrollmentId;

    const methodFilter = buildPaymentMethodPrismaFilter(paymentMethod);
    if (methodFilter) {
      where.payments = {
        some: {
          status: { in: [PaymentRecordStatus.VERIFIED, PaymentRecordStatus.REFUNDED] },
          paymentMethod: methodFilter,
        },
      };
    }

    const parsedStudentType = normalizeStudentTypeFilter(studentType);
    if (parsedStudentType !== undefined) {
      where.student = { studentType: parsedStudentType };
    }

    if (enrollmentAware) {
      if (scopedBranchId) {
        andClauses.push({
          OR: [
            { enrollment: { branchId: scopedBranchId } },
            { enrollmentId: null, student: { branchId: scopedBranchId } },
          ],
        });
      }
      if (classId && classId !== 'ALL') {
        andClauses.push({
          OR: [
            { enrollment: { classId } },
            { enrollmentId: null, student: { classId } },
          ],
        });
      }
      if (batchId && batchId !== 'ALL') {
        andClauses.push({
          OR: [
            { enrollment: { batchId } },
            { enrollmentId: null, student: { batchId } },
          ],
        });
      }
      if (search) {
        andClauses.push({
          OR: [
            { enrollment: { rollNumber: { contains: search, mode: 'insensitive' } } },
            { enrollment: { studentReferenceSnapshot: { contains: search, mode: 'insensitive' } } },
            { enrollment: { batch: { name: { contains: search, mode: 'insensitive' } } } },
            { student: { fullName: { contains: search, mode: 'insensitive' } } },
            { student: { rollNumber: { contains: search, mode: 'insensitive' } } },
            { student: { studentCode: { contains: search, mode: 'insensitive' } } },
            { student: { mobile: { contains: search } } },
            { student: { batch: { name: { contains: search, mode: 'insensitive' } } } },
          ],
        });
      }
    } else {
      const studentFilter: Record<string, unknown> = {
        isArchived: false,
        branch: { isActive: true, isArchived: false },
        batch: { isArchived: false, deletedAt: null },
      };
      if (scopedBranchId) studentFilter.branchId = scopedBranchId;
      if (classId && classId !== 'ALL') studentFilter.classId = classId;
      if (batchId && batchId !== 'ALL') studentFilter.batchId = batchId;
      if (parsedStudentType !== undefined) studentFilter.studentType = parsedStudentType;

      if (search) {
        studentFilter.OR = [
          { fullName: { contains: search, mode: 'insensitive' } },
          { rollNumber: { contains: search, mode: 'insensitive' } },
          { studentCode: { contains: search, mode: 'insensitive' } },
          { mobile: { contains: search } },
          { batch: { name: { contains: search, mode: 'insensitive' } } },
        ];
      }
      if (Object.keys(studentFilter).length > 0) where.student = studentFilter;
    }

    if (andClauses.length > 0) {
      where.AND = andClauses;
    }

    const assignments = await prisma.studentFeeAssignment.findMany({
      where,
      include: {
        student: {
          select: {
            id: true,
            studentCode: true,
            rollNumber: true,
            fullName: true,
            mobile: true,
            studentType: true,
            status: true,
            isActive: true,
            isArchived: true,
            academicYearId: true,
            classId: true,
            branch: { select: { id: true, name: true, isActive: true, isArchived: true } },
            course: { select: { id: true, name: true } },
            academicClass: { select: { id: true, name: true } },
            batch: { select: { id: true, code: true, name: true, isActive: true, isArchived: true, deletedAt: true } },
          },
        },
        enrollment: {
          select: {
            id: true,
            batchId: true,
            branchId: true,
            academicYearId: true,
            rollNumber: true,
            studentReferenceSnapshot: true,
            status: true,
            isActive: true,
            isArchived: true,
            branch: { select: { id: true, name: true, isActive: true, isArchived: true } },
            batch: { select: { id: true, code: true, name: true, isActive: true, isArchived: true, deletedAt: true } },
          },
        },
        academicYear: { select: { id: true, name: true } },
      },
      orderBy: [{ status: 'asc' }, { dueDate: 'asc' }],
    });

    const filteredAssignments =
      status === FeeStatus.CANCELLED
        ? assignments.filter((a) =>
            a.enrollment ? !isEnrollmentInArchivedScope(a.enrollment) : !isStudentInArchivedScope(a.student)
          )
        : assignments.filter((a) => classifyFeeAssignmentForActiveMetrics(a) === 'ACTIVE');

    res.json(
      filteredAssignments.map((a) => {
        const enr = a.enrollment;
        const effectiveBranch = enr?.branch ?? a.student.branch;
        const effectiveBatch = enr?.batch ?? a.student.batch;
        const effectiveRoll = enr?.rollNumber ?? a.student.rollNumber;
        const studentReference =
          enr?.studentReferenceSnapshot ||
          buildStudentReferenceFromRelations({
            studentCode: a.student.studentCode,
            rollNumber: effectiveRoll,
            branch: effectiveBranch,
            batch: effectiveBatch,
          });
        return {
          ...a,
          student: {
            ...a.student,
            rollNumber: effectiveRoll,
            branch: effectiveBranch,
            batch: effectiveBatch,
            studentReference,
          },
        };
      })
    );
  }
);

router.post(
  '/assignments',
  authenticate,
  requirePermission('canApplyDiscounts'),
  validateBody(assignFeeSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof assignFeeSchema>;
    const enrollmentAware = hasEnrollmentModel(prisma);
    const student = await prisma.student.findUniqueOrThrow({
      where: { id: body.studentId },
      include: {
        branch: { select: { id: true, name: true, isActive: true, isArchived: true } },
        batch: { select: { id: true, name: true, isActive: true, isArchived: true, deletedAt: true } },
        enrollments: {
          orderBy: [{ isPrimary: 'desc' }, { admissionDate: 'desc' }],
          include: {
            branch: { select: { id: true, name: true, isActive: true, isArchived: true } },
            batch: { select: { id: true, name: true, isActive: true, isArchived: true, deletedAt: true } },
          },
        },
      },
    });

    const enrollments = student.enrollments ?? [];

    const targetEnrollment = body.enrollmentId
      ? enrollments.find((e) => e.id === body.enrollmentId) ?? null
      : enrollments.find((e) => isEnrollmentOperational(e)) ?? enrollments[0] ?? null;

    if (body.enrollmentId && enrollmentAware && !targetEnrollment) {
      res.status(404).json({ error: 'Selected batch enrollment was not found for this student' });
      return;
    }

    const effectiveBranchId = targetEnrollment?.branchId ?? student.branchId;
    const effectiveBranch = targetEnrollment?.branch ?? student.branch;
    const effectiveBatch = targetEnrollment?.batch ?? student.batch;

    if (req.user!.roleType !== RoleType.SUPER_ADMIN && req.user!.branchId && effectiveBranchId !== req.user!.branchId) {
      res.status(403).json({ error: 'Cannot assign fee to student outside your branch' });
      return;
    }

    if (effectiveBranch && !isBranchOperational(effectiveBranch)) {
      res.status(409).json({
        error: 'Cannot assign a fee to a student in an archived or inactive branch. Restore the branch first.',
      });
      return;
    }

    if (effectiveBatch?.deletedAt || (effectiveBatch && !isBatchOperational(effectiveBatch))) {
      res.status(409).json({
        error: 'Cannot assign a fee to a student in a deleted or archived batch. Restore the batch first.',
      });
      return;
    }

    if (targetEnrollment ? targetEnrollment.isArchived : (student as { isArchived?: boolean | null }).isArchived) {
      res.status(409).json({
        error: 'Cannot assign a fee to an archived enrollment or student. Restore it first.',
      });
      return;
    }

    if (
      targetEnrollment
        ? !isEnrollmentOperational(targetEnrollment)
        : student.status === StudentStatus.LEFT || student.isActive === false
    ) {
      res.status(409).json({
        error: 'Cannot assign a fee to a withdrawn, completed, or inactive enrollment.',
      });
      return;
    }

    const year = body.academicYearId
      ? await prisma.academicYear.findUnique({ where: { id: body.academicYearId } })
      : (targetEnrollment?.academicYearId ?? student.academicYearId)
        ? await prisma.academicYear.findUnique({
            where: { id: (targetEnrollment?.academicYearId ?? student.academicYearId)! },
          })
        : await prisma.academicYear.findFirst({ where: { isCurrent: true } });

    const due = new Date(body.dueDate);
    const computed = computeFeeLedger({
      baseAmount: body.baseAmount,
      additionalCharges: body.additionalCharges,
      discountAmount: body.discountAmount,
      scholarshipAmount: body.scholarshipAmount,
      lateFeeAmount: body.lateFeeAmount,
      verifiedPaymentsTotal: 0,
      dueDate: due,
    });

    const created = await prisma.studentFeeAssignment.create({
      data: {
        studentId: body.studentId,
        ...(targetEnrollment ? { enrollmentId: targetEnrollment.id } : {}),
        feeStructureId: body.feeStructureId ?? null,
        academicYearId: year?.id ?? null,
        title: body.title,
        feeType: body.feeType,
        frequency: body.frequency,
        baseAmount: body.baseAmount,
        additionalCharges: body.additionalCharges,
        discountAmount: body.discountAmount,
        scholarshipAmount: body.scholarshipAmount,
        lateFeeAmount: body.lateFeeAmount,
        totalPayable: computed.totalPayable,
        paidAmount: 0,
        remainingAmount: computed.remainingAmount,
        status: computed.status,
        dueDate: due,
        notes: body.notes ?? null,
      },
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: effectiveBranchId,
      action: 'FEE_ASSIGNED',
      entityType: 'StudentFeeAssignment',
      entityId: created.id,
      description: `Assigned ${created.title} (Payable INR ${computed.totalPayable}) to ${student.fullName}${effectiveBatch?.name ? ` (${effectiveBatch.name})` : ''}`,
      ipAddress: req.ip,
    });

    res.status(201).json(created);
  }
);

router.patch(
  '/assignments/:id',
  authenticate,
  requirePermission('canApplyDiscounts'),
  validateBody(updateAssignmentAdjustmentsSchema),
  async (req, res) => {
    const id = String(req.params.id);
    const body = req.body as z.infer<typeof updateAssignmentAdjustmentsSchema>;
    const existing = await prisma.studentFeeAssignment.findUniqueOrThrow({
      where: { id },
      include: {
        student: {
          include: {
            branch: { select: { id: true, name: true, isActive: true, isArchived: true } },
            batch: { select: { id: true, name: true, isActive: true, isArchived: true, deletedAt: true } },
          },
        },
        enrollment: {
          include: {
            branch: { select: { id: true, name: true, isActive: true, isArchived: true } },
            batch: { select: { id: true, name: true, isActive: true, isArchived: true, deletedAt: true } },
          },
        },
      },
    });

    const existingEnrollment = existing.enrollment;
    const effectiveBranchId = existingEnrollment?.branchId ?? existing.student.branchId;
    const effectiveBranch = existingEnrollment?.branch ?? existing.student.branch;
    const effectiveBatch = existingEnrollment?.batch ?? existing.student.batch;

    if (req.user!.roleType !== RoleType.SUPER_ADMIN && req.user!.branchId && effectiveBranchId !== req.user!.branchId) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    if (effectiveBranch && !isBranchOperational(effectiveBranch)) {
      res.status(409).json({
        error: 'Cannot adjust fees for a student in an archived or inactive branch. Restore the branch first.',
      });
      return;
    }

    if (effectiveBatch?.deletedAt || (effectiveBatch && !isBatchOperational(effectiveBatch))) {
      res.status(409).json({
        error: 'Cannot adjust fees for a student in a deleted or archived batch. Restore the batch first.',
      });
      return;
    }

    if (
      existingEnrollment
        ? existingEnrollment.isArchived
        : (existing.student as { isArchived?: boolean | null }).isArchived
    ) {
      res.status(409).json({
        error: 'Cannot adjust fees for an archived enrollment or student. Restore it first.',
      });
      return;
    }

    if (
      existing.status === FeeStatus.CANCELLED ||
      (existingEnrollment ? existingEnrollment.status === StudentStatus.LEFT : existing.student.status === StudentStatus.LEFT)
    ) {
      res.status(409).json({
        error: 'Cannot adjust a closed fee assignment for a withdrawn student.',
      });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.studentFeeAssignment.update({
        where: { id: existing.id },
        data: {
          additionalCharges: body.additionalCharges ?? undefined,
          discountAmount: body.discountAmount ?? undefined,
          scholarshipAmount: body.scholarshipAmount ?? undefined,
          lateFeeAmount: body.lateFeeAmount ?? undefined,
          dueDate: body.dueDate ? new Date(body.dueDate) : undefined,
          notes: body.notes ?? undefined,
        },
      });
      return recalculateAssignmentTx(tx, existing.id);
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: effectiveBranchId,
      action: 'FEE_ADJUSTMENT_UPDATED',
      entityType: 'StudentFeeAssignment',
      entityId: updated.id,
      description: `Updated discounts/charges/late fee on ${existing.student.fullName}'s fee ledger`,
      ipAddress: req.ip,
    });

    res.json(updated);
  }
);

export default router;
