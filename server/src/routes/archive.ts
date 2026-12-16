import { ArchiveSource, Prisma, RoleType, StudentStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requireRoles } from '../middleware/rbac.js';
import {
  ArchiveError,
  hasEnrollmentModel,
  isBranchOperational,
  restoreArchivedStudentSafely,
  restoreBatchSafely,
  restoreBranchSafely,
} from '../services/archiveService.js';
import { createRouter } from '../utils/createRouter.js';
import { buildStudentReferenceFromRelations, formatStudentReference } from '../utils/studentReference.js';
import { matchesStudentDirectOrReference, summarizeStudentFeeAssignments } from '../utils/studentSearch.js';

const router = createRouter();

function resolveArchiveScope(
  user: NonNullable<Express.Request['user']>,
  requestedBranchId?: string
): { branchId?: string; forbidden?: boolean } {
  if (user.roleType === RoleType.SUPER_ADMIN) {
    return {
      branchId: requestedBranchId && requestedBranchId !== 'ALL' ? requestedBranchId : undefined,
    };
  }
  if (!user.branchId) {
    return { forbidden: true };
  }
  if (requestedBranchId && requestedBranchId !== 'ALL' && requestedBranchId !== user.branchId) {
    return { forbidden: true };
  }
  return { branchId: user.branchId };
}

router.get(
  '/',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    const { branchId, search, source } = req.query as Record<string, string | undefined>;
    const scope = resolveArchiveScope(req.user!, branchId);
    if (scope.forbidden) {
      res.status(403).json({ error: 'Access denied to archive records outside your branch.' });
      return;
    }

    const isSuperAdmin = req.user!.roleType === RoleType.SUPER_ADMIN;
    const cleanSearch = (search || '').trim().toLowerCase();
    const normalizedSource = source?.trim().toUpperCase();

    const branchWhere: Prisma.BranchWhereInput = {
      isArchived: true,
      ...(scope.branchId ? { id: scope.branchId } : {}),
    };

    const batchWhere: Prisma.BatchWhereInput = {
      OR: [{ isArchived: true }, { deletedAt: { not: null } }],
      ...(scope.branchId ? { branchId: scope.branchId } : {}),
    };

    const studentWhere: Prisma.StudentWhereInput = {
      isArchived: true,
      ...(scope.branchId ? { branchId: scope.branchId } : {}),
      ...(normalizedSource &&
      normalizedSource !== 'ALL' &&
      (normalizedSource === ArchiveSource.MANUAL ||
        normalizedSource === ArchiveSource.BRANCH_CASCADE ||
        normalizedSource === ArchiveSource.BATCH_CASCADE)
        ? { archiveSource: normalizedSource }
        : {}),
    };

    const enrollmentAware = hasEnrollmentModel(prisma);
    const enrollmentWhere: Prisma.StudentBatchEnrollmentWhereInput = {
      isArchived: true,
      ...(scope.branchId ? { branchId: scope.branchId } : {}),
      ...(normalizedSource &&
      normalizedSource !== 'ALL' &&
      (normalizedSource === ArchiveSource.MANUAL ||
        normalizedSource === ArchiveSource.BRANCH_CASCADE ||
        normalizedSource === ArchiveSource.BATCH_CASCADE)
        ? { archiveSource: normalizedSource }
        : {}),
    };

    const [branchesRaw, batchesRaw, studentsRaw, archivedEnrollmentsRaw] = await Promise.all([
      isSuperAdmin
        ? prisma.branch.findMany({
            where: branchWhere,
            orderBy: [{ archivedAt: 'desc' }, { updatedAt: 'desc' }],
            include: {
              _count: {
                select: {
                  students: { where: { isArchived: true } },
                  batches: { where: { OR: [{ isArchived: true }, { deletedAt: { not: null } }] } },
                },
              },
            },
          })
        : Promise.resolve([]),
      prisma.batch.findMany({
        where: batchWhere,
        orderBy: [{ deletedAt: 'desc' }, { archivedAt: 'desc' }, { createdAt: 'desc' }],
        include: {
          branch: {
            select: { id: true, code: true, name: true, isActive: true, isArchived: true },
          },
          _count: {
            select: {
              students: { where: { status: { not: StudentStatus.LEFT } } },
              enrollments: { where: { status: { not: StudentStatus.LEFT } } },
            },
          },
        },
      }),
      prisma.student.findMany({
        where: studentWhere,
        orderBy: [{ archivedAt: 'desc' }, { updatedAt: 'desc' }],
        include: {
          branch: {
            select: { id: true, code: true, name: true, isActive: true, isArchived: true },
          },
          batch: {
            select: {
              id: true,
              code: true,
              name: true,
              isActive: true,
              isArchived: true,
              deletedAt: true,
            },
          },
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
      enrollmentAware
        ? prisma.studentBatchEnrollment.findMany({
            where: enrollmentWhere,
            orderBy: [{ archivedAt: 'desc' }, { updatedAt: 'desc' }],
            include: {
              student: {
                select: {
                  id: true,
                  studentCode: true,
                  fullName: true,
                  mobile: true,
                  studentType: true,
                  status: true,
                },
              },
              branch: {
                select: { id: true, code: true, name: true, isActive: true, isArchived: true },
              },
              batch: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                  isActive: true,
                  isArchived: true,
                  deletedAt: true,
                },
              },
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
          })
        : Promise.resolve([]),
    ]);

    const batchArchivedCounts = new Map<string, number>();
    if (enrollmentAware && archivedEnrollmentsRaw.length > 0) {
      for (const enr of archivedEnrollmentsRaw) {
        batchArchivedCounts.set(enr.batchId, (batchArchivedCounts.get(enr.batchId) ?? 0) + 1);
      }
    } else {
      for (const st of studentsRaw) {
        if (st.batchId) {
          batchArchivedCounts.set(st.batchId, (batchArchivedCounts.get(st.batchId) ?? 0) + 1);
        }
      }
    }

    const mappedBranches = branchesRaw
      .filter((b) => b.isArchived === true)
      .filter((b) => {
        if (!cleanSearch) return true;
        return (
          b.name.toLowerCase().includes(cleanSearch) ||
          b.code.toLowerCase().includes(cleanSearch) ||
          (b.city || '').toLowerCase().includes(cleanSearch) ||
          (b.archiveReason || '').toLowerCase().includes(cleanSearch)
        );
      })
      .map((b) => ({
        id: b.id,
        code: b.code,
        name: b.name,
        city: b.city,
        state: b.state,
        phone: b.phone,
        email: b.email,
        isActive: b.isActive,
        isArchived: b.isArchived,
        archivedAt: b.archivedAt,
        archiveReason: b.archiveReason,
        archivedStudentCount: b._count?.students ?? 0,
        archivedBatchCount: b._count?.batches ?? 0,
      }));

    const mappedBatches = batchesRaw
      .filter((b) => b.isArchived === true || b.deletedAt != null)
      .filter((b) => {
        if (!cleanSearch) return true;
        return (
          b.name.toLowerCase().includes(cleanSearch) ||
          b.code.toLowerCase().includes(cleanSearch) ||
          b.branch.name.toLowerCase().includes(cleanSearch) ||
          (b.archiveReason || '').toLowerCase().includes(cleanSearch)
        );
      })
      .map((b) => {
        const branchOk = isBranchOperational(b.branch);
        return {
          id: b.id,
          code: b.code,
          name: b.name,
          timing: b.timing,
          branchId: b.branchId,
          branch: b.branch,
          isActive: b.isActive,
          isArchived: b.isArchived,
          deletedAt: b.deletedAt,
          archivedAt: b.archivedAt ?? b.deletedAt,
          archiveSource: b.archiveSource ?? null,
          archiveReason:
            b.archiveReason ||
            (b.deletedAt ? 'Batch deleted by administrator' : 'Batch archived by administrator'),
          archivedStudentCount:
            (batchArchivedCounts.get(b.id) ?? 0) ||
            ((b._count as { enrollments?: number; students?: number }).enrollments ?? b._count?.students ?? 0),
          totalStudentCount:
            (b._count as { enrollments?: number; students?: number }).enrollments ?? b._count?.students ?? 0,
          canRestoreDirectly: branchOk,
          restoreBlocker: branchOk
            ? null
            : `Restore branch "${b.branch.name}" first before restoring this batch.`,
        };
      });

    const mappedEnrollmentStudents = archivedEnrollmentsRaw.map((enr) => {
      const st = enr.student;
      const studentReference =
        enr.studentReferenceSnapshot ||
        formatStudentReference({
          batchCode: enr.batch?.code,
          batchName: enr.batch?.name,
          branchName: enr.branch?.name,
          rollNumber: enr.rollNumber,
          studentCode: st.studentCode,
        });
      const summarized = summarizeStudentFeeAssignments(enr.feeAssignments);
      const branchBlocked = !isBranchOperational(enr.branch);
      const batchBlocked =
        !enr.batch || enr.batch.isArchived === true || enr.batch.deletedAt != null || !enr.batch.isActive;
      const restoreBlocker = branchBlocked
        ? `Restore branch "${enr.branch?.name ?? 'Unknown'}" first.`
        : batchBlocked
        ? enr.batch?.isArchived || enr.batch?.deletedAt
          ? `Restore batch "${enr.batch?.name ?? 'Unknown'}" first.`
          : `Activate batch "${enr.batch?.name ?? 'Unknown'}" first.`
        : null;

      return {
        id: st.id,
        enrollmentId: enr.id,
        studentCode: st.studentCode,
        studentReference,
        rollNumber: enr.rollNumber,
        fullName: st.fullName,
        mobile: st.mobile,
        studentType: st.studentType,
        status: enr.status,
        isArchived: enr.isArchived,
        archivedAt: enr.archivedAt,
        archiveSource: enr.archiveSource ?? ArchiveSource.MANUAL,
        archiveReason: enr.archiveReason,
        branchId: enr.branchId,
        batchId: enr.batchId,
        branch: enr.branch,
        batch: enr.batch,
        canRestoreDirectly: !restoreBlocker,
        restoreBlocker,
        feeSummary: {
          totalPayable: summarized.totalPayable,
          paidAmount: summarized.paidAmount,
          remainingAmount: summarized.remainingAmount,
          status: summarized.status,
        },
      };
    });

    const enrollmentStudentBatchKeys = new Set(
      mappedEnrollmentStudents.map((e) => `${e.id}:${e.batchId}`)
    );

    const mappedLegacyStudents = studentsRaw
      .filter((st) => st.isArchived === true && !enrollmentStudentBatchKeys.has(`${st.id}:${st.batchId}`))
      .filter((st) => {
        if (!normalizedSource || normalizedSource === 'ALL') return true;
        return st.archiveSource === normalizedSource;
      })
      .map((st) => {
        const studentReference = buildStudentReferenceFromRelations(st);
        const summarized = summarizeStudentFeeAssignments(st.feeAssignments);
        const branchBlocked = !isBranchOperational(st.branch);
        const batchBlocked =
          !st.batch || st.batch.isArchived === true || st.batch.deletedAt != null || !st.batch.isActive;
        const restoreBlocker = branchBlocked
          ? `Restore branch "${st.branch?.name ?? 'Unknown'}" first.`
          : batchBlocked
          ? st.batch?.isArchived || st.batch?.deletedAt
            ? `Restore batch "${st.batch?.name ?? 'Unknown'}" first.`
            : `Activate batch "${st.batch?.name ?? 'Unknown'}" first.`
          : null;

        return {
          id: st.id,
          studentCode: st.studentCode,
          studentReference,
          rollNumber: st.rollNumber,
          fullName: st.fullName,
          mobile: st.mobile,
          studentType: st.studentType,
          status: st.status,
          isArchived: st.isArchived,
          archivedAt: st.archivedAt,
          archiveSource: st.archiveSource ?? ArchiveSource.MANUAL,
          archiveReason: st.archiveReason,
          branchId: st.branchId,
          batchId: st.batchId,
          branch: st.branch,
          batch: st.batch,
          canRestoreDirectly: !restoreBlocker,
          restoreBlocker,
          feeSummary: {
            totalPayable: summarized.totalPayable,
            paidAmount: summarized.paidAmount,
            remainingAmount: summarized.remainingAmount,
            status: summarized.status,
          },
        };
      });

    const mappedStudents = [...mappedEnrollmentStudents, ...mappedLegacyStudents].filter((st) => {
      if (!cleanSearch) return true;
      return (
        matchesStudentDirectOrReference(st, (search || '').trim()) ||
        (st.archiveReason || '').toLowerCase().includes(cleanSearch)
      );
    });

    res.json({
      permissions: {
        canManageBranches: isSuperAdmin,
      },
      counts: {
        branches: mappedBranches.length,
        students: mappedStudents.length,
        batches: mappedBatches.length,
      },
      archivedBranches: mappedBranches,
      archivedStudents: mappedStudents,
      archivedBatches: mappedBatches,
    });
  }
);

router.post(
  '/branches/:id/restore',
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
  '/batches/:id/restore',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    try {
      const result = await restoreBatchSafely({
        prisma,
        batchId: String(req.params.id),
        source: 'ARCHIVE',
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
  '/students/:id/restore',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    try {
      const enrollmentId =
        ((req.body as { enrollmentId?: string } | undefined)?.enrollmentId ??
          (req.query.enrollmentId as string | undefined)) ||
        undefined;
      const result = await restoreArchivedStudentSafely({
        prisma,
        studentId: String(req.params.id),
        enrollmentId,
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

export default router;
