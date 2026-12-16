import {
  ArchiveSource,
  FeeStatus,
  PaymentLinkStatus,
  PaymentRecordStatus,
  Prisma,
  RoleType,
  StudentStatus,
} from '@prisma/client';
import { prisma as defaultPrisma } from '../config/prisma.js';
import { formatStudentReference } from '../utils/studentReference.js';
import { recordAuditLog } from './auditLog.js';

export class ArchiveError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'ArchiveError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface ArchiveActor {
  id: string;
  fullName: string;
  roleType: RoleType;
  branchId: string | null;
  ipAddress?: string;
}

/**
 * Operational predicate helpers shared across Dashboard, Branches, Batches,
 * Students, Fees, Payments, Reports, and Reminder services.
 */
export function isBranchOperational(branch?: {
  isActive?: boolean | null;
  isArchived?: boolean | null;
} | null): boolean {
  if (!branch) return false;
  return branch.isActive !== false && branch.isArchived !== true;
}

export function isBatchOperational(batch?: {
  isActive?: boolean | null;
  isArchived?: boolean | null;
  deletedAt?: Date | null;
  branch?: { isActive?: boolean | null; isArchived?: boolean | null } | null;
} | null): boolean {
  if (!batch) return false;
  if (batch.isArchived === true || batch.deletedAt != null) return false;
  if (batch.branch && !isBranchOperational(batch.branch)) return false;
  return true;
}

export function isStudentOperational(student?: {
  isArchived?: boolean | null;
  isActive?: boolean | null;
  status?: StudentStatus | null;
  branch?: { isActive?: boolean | null; isArchived?: boolean | null } | null;
  batch?: {
    isActive?: boolean | null;
    isArchived?: boolean | null;
    deletedAt?: Date | null;
  } | null;
} | null): boolean {
  if (!student) return false;
  if (student.isArchived === true) return false;
  if (student.isActive === false) return false;
  if (student.status === StudentStatus.LEFT) return false;
  if (student.branch && !isBranchOperational(student.branch)) return false;
  if (student.batch && !isBatchOperational(student.batch)) return false;
  return true;
}

export function isStudentInArchivedScope(student?: {
  isArchived?: boolean | null;
  branch?: { isActive?: boolean | null; isArchived?: boolean | null } | null;
  batch?: { isArchived?: boolean | null; deletedAt?: Date | null } | null;
} | null): boolean {
  if (!student) return true;
  if (student.isArchived === true) return true;
  if (student.branch && !isBranchOperational(student.branch)) return true;
  if (student.batch && (student.batch.isArchived === true || student.batch.deletedAt != null)) {
    return true;
  }
  return false;
}

export interface EnrollmentOperationalLike {
  id?: string;
  branchId?: string;
  batchId?: string;
  academicYearId?: string | null;
  courseId?: string | null;
  classId?: string | null;
  rollNumber?: string | null;
  isArchived?: boolean | null;
  isActive?: boolean | null;
  isPrimary?: boolean | null;
  status?: StudentStatus | null;
  admissionDate?: Date;
  createdAt?: Date;
  archivedAt?: Date | null;
  archiveSource?: ArchiveSource | null;
  archiveReason?: string | null;
  archivedByUserId?: string | null;
  archivedByBranchId?: string | null;
  archivedByBatchId?: string | null;
  preArchiveStatus?: StudentStatus | null;
  branch?: { isActive?: boolean | null; isArchived?: boolean | null } | null;
  batch?: {
    isActive?: boolean | null;
    isArchived?: boolean | null;
    deletedAt?: Date | null;
  } | null;
}

export function hasEnrollmentModel(client: unknown): boolean {
  const candidate = client as { studentBatchEnrollment?: { findMany?: unknown; create?: unknown } } | null;
  return Boolean(
    candidate?.studentBatchEnrollment &&
      typeof candidate.studentBatchEnrollment.findMany === 'function'
  );
}

export function isEnrollmentOperational(enrollment?: EnrollmentOperationalLike | null): boolean {
  if (!enrollment) return false;
  if (enrollment.isArchived === true) return false;
  if (enrollment.isActive === false) return false;
  if (enrollment.status === StudentStatus.LEFT) return false;
  if (enrollment.branch && !isBranchOperational(enrollment.branch)) return false;
  if (enrollment.batch && !isBatchOperational(enrollment.batch)) return false;
  return true;
}

export function isEnrollmentInArchivedScope(enrollment?: EnrollmentOperationalLike | null): boolean {
  if (!enrollment) return true;
  if (enrollment.isArchived === true) return true;
  if (enrollment.branch && !isBranchOperational(enrollment.branch)) return true;
  if (enrollment.batch && (enrollment.batch.isArchived === true || enrollment.batch.deletedAt != null)) {
    return true;
  }
  return false;
}

export function pickPrimaryEnrollment<T extends EnrollmentOperationalLike>(enrollments: T[]): T | null {
  if (!enrollments.length) return null;
  const rank = (e: T): number => {
    const activeOp = isEnrollmentOperational(e) && e.status === StudentStatus.ACTIVE;
    if (activeOp) return e.isPrimary ? 5 : 4;
    if (isEnrollmentOperational(e)) return 3;
    if (!isEnrollmentInArchivedScope(e)) return 2;
    return e.isArchived ? 0 : 1;
  };
  return [...enrollments].sort((a, b) => {
    const rDiff = rank(b) - rank(a);
    if (rDiff !== 0) return rDiff;
    const admDiff = (b.admissionDate?.getTime() ?? 0) - (a.admissionDate?.getTime() ?? 0);
    if (admDiff !== 0) return admDiff;
    return (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0);
  })[0];
}

export async function syncStudentPrimaryProjectionTx(
  tx: Prisma.TransactionClient,
  studentId: string
) {
  if (!hasEnrollmentModel(tx)) {
    return null;
  }

  const enrollments = await tx.studentBatchEnrollment.findMany({
    where: { studentId },
    include: {
      branch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true } },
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
    },
    orderBy: [{ isPrimary: 'desc' }, { admissionDate: 'desc' }, { createdAt: 'desc' }],
  });

  if (!enrollments.length) {
    return null;
  }

  const primary = pickPrimaryEnrollment(enrollments)!;
  const anyActiveOperational = enrollments.some(
    (e) => isEnrollmentOperational(e) && e.status === StudentStatus.ACTIVE
  );
  const anyOperationalNonLeft = enrollments.some((e) => isEnrollmentOperational(e));
  const anyNonArchived = enrollments.some((e) => !isEnrollmentInArchivedScope(e));

  for (const enr of enrollments) {
    const shouldBePrimary = enr.id === primary.id;
    if (enr.isPrimary !== shouldBePrimary) {
      await tx.studentBatchEnrollment.update({
        where: { id: enr.id },
        data: { isPrimary: shouldBePrimary },
      });
    }
  }

  const nextStatus = anyActiveOperational ? StudentStatus.ACTIVE : primary.status;
  const nextIsActive = anyActiveOperational
    ? true
    : anyOperationalNonLeft
      ? primary.isActive
      : false;
  const allArchived = !anyNonArchived;

  await tx.student.update({
    where: { id: studentId },
    data: {
      branchId: primary.branchId,
      batchId: primary.batchId,
      academicYearId: primary.academicYearId ?? null,
      courseId: primary.courseId ?? null,
      classId: primary.classId ?? null,
      rollNumber: primary.rollNumber ?? null,
      status: nextStatus,
      isActive: nextIsActive,
      isArchived: allArchived,
      ...(allArchived
        ? {
            archivedAt: primary.archivedAt ?? new Date(),
            archiveSource: primary.archiveSource ?? ArchiveSource.MANUAL,
            archiveReason: primary.archiveReason ?? null,
            archivedByUserId: primary.archivedByUserId ?? null,
            archivedByBranchId: primary.archivedByBranchId ?? null,
            archivedByBatchId: primary.archivedByBatchId ?? null,
            preArchiveStatus: primary.preArchiveStatus ?? primary.status,
          }
        : {
            archivedAt: null,
            archiveSource: null,
            archiveReason: null,
            archivedByUserId: null,
            archivedByBranchId: null,
            archivedByBatchId: null,
            preArchiveStatus: null,
          }),
    },
  });

  return {
    primary,
    enrollments,
    anyActiveOperational,
    anyOperationalNonLeft,
    anyNonArchived,
  };
}

/**
 * Classifies a fee assignment for active dashboard and reporting totals:
 * - ACTIVE: contributes to expected, pending, and overdue dues.
 * - WITHDRAWN_SETTLED: permanently withdrawn (LEFT) or CANCELLED within an active branch & batch;
 *   contributes settled paidAmount to expected totals and zero to pending/overdue.
 * - ARCHIVED_EXCLUDED: belongs to an archived branch, archived/deleted batch, or archived enrollment/student;
 *   excluded from all active expected, pending, and overdue totals while FeePayment rows stay preserved.
 */
export function classifyFeeAssignmentForActiveMetrics(assignment: {
  status: FeeStatus;
  enrollment?: EnrollmentOperationalLike | null;
  student: {
    isArchived?: boolean | null;
    isActive?: boolean | null;
    status?: StudentStatus | null;
    branch?: { isActive?: boolean | null; isArchived?: boolean | null } | null;
    batch?: {
      isActive?: boolean | null;
      isArchived?: boolean | null;
      deletedAt?: Date | null;
    } | null;
  };
}): 'ACTIVE' | 'WITHDRAWN_SETTLED' | 'ARCHIVED_EXCLUDED' {
  if (assignment.enrollment) {
    const enrollmentWithBranch: EnrollmentOperationalLike = {
      ...assignment.enrollment,
      branch: assignment.enrollment.branch ?? assignment.student.branch,
    };
    if (isEnrollmentInArchivedScope(enrollmentWithBranch)) {
      return 'ARCHIVED_EXCLUDED';
    }
    if (
      assignment.status === FeeStatus.CANCELLED ||
      assignment.enrollment.status === StudentStatus.LEFT ||
      assignment.enrollment.isActive === false
    ) {
      return 'WITHDRAWN_SETTLED';
    }
    return 'ACTIVE';
  }

  if (isStudentInArchivedScope(assignment.student)) {
    return 'ARCHIVED_EXCLUDED';
  }
  if (
    assignment.status === FeeStatus.CANCELLED ||
    assignment.student.status === StudentStatus.LEFT ||
    assignment.student.isActive === false
  ) {
    return 'WITHDRAWN_SETTLED';
  }
  return 'ACTIVE';
}

export function buildActiveBranchWhere(branchId?: string): Prisma.BranchWhereInput {
  return {
    ...(branchId ? { id: branchId } : {}),
    isActive: true,
    isArchived: false,
  };
}

export function buildActiveBatchWhere(branchId?: string): Prisma.BatchWhereInput {
  return {
    ...(branchId ? { branchId } : {}),
    isArchived: false,
    deletedAt: null,
    branch: {
      isActive: true,
      isArchived: false,
    },
  };
}

export function buildActiveStudentWhere(branchId?: string): Prisma.StudentWhereInput {
  return {
    ...(branchId ? { branchId } : {}),
    isArchived: false,
    isActive: true,
    status: { not: StudentStatus.LEFT },
    branch: {
      isActive: true,
      isArchived: false,
    },
    batch: {
      isArchived: false,
      deletedAt: null,
    },
  };
}

async function disableStudentPortalsAndRevokeSessionsTx(
  tx: Prisma.TransactionClient,
  userIds: string[],
  revokedAt: Date
) {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  if (typeof tx.user?.updateMany === 'function') {
    await tx.user.updateMany({
      where: { id: { in: uniqueIds } },
      data: { isActive: false },
    });
  } else if (typeof tx.user?.update === 'function') {
    for (const userId of uniqueIds) {
      await tx.user.update({ where: { id: userId }, data: { isActive: false } });
    }
  }

  if (typeof tx.userSession?.updateMany === 'function') {
    await tx.userSession.updateMany({
      where: { userId: { in: uniqueIds }, revokedAt: null },
      data: { revokedAt },
    });
  }
}

async function restoreStudentPortalsTx(tx: Prisma.TransactionClient, userIds: string[]) {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  if (typeof tx.user?.updateMany === 'function') {
    await tx.user.updateMany({
      where: { id: { in: uniqueIds } },
      data: { isActive: true },
    });
  } else if (typeof tx.user?.update === 'function') {
    for (const userId of uniqueIds) {
      await tx.user.update({ where: { id: userId }, data: { isActive: true } });
    }
  }
}

async function revokeActivePaymentLinksForStudentsTx(
  tx: Prisma.TransactionClient,
  studentIds: string[],
  enrollmentIds?: string[]
) {
  if (typeof tx.paymentLink?.updateMany !== 'function') return;

  if (enrollmentIds && enrollmentIds.length > 0) {
    const uniqueEnrollmentIds = Array.from(new Set(enrollmentIds.filter(Boolean)));
    if (uniqueEnrollmentIds.length > 0 && typeof tx.studentFeeAssignment?.findMany === 'function') {
      const targetAssignments = await tx.studentFeeAssignment.findMany({
        where: { enrollmentId: { in: uniqueEnrollmentIds } },
        select: { id: true },
      });
      const assignmentIds = targetAssignments.map((a) => a.id);
      if (assignmentIds.length > 0) {
        await tx.paymentLink.updateMany({
          where: { feeAssignmentId: { in: assignmentIds }, status: PaymentLinkStatus.ACTIVE },
          data: { status: PaymentLinkStatus.REVOKED },
        });
      }
      return;
    }
  }

  const uniqueIds = Array.from(new Set(studentIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  await tx.paymentLink.updateMany({
    where: { studentId: { in: uniqueIds }, status: PaymentLinkStatus.ACTIVE },
    data: { status: PaymentLinkStatus.REVOKED },
  });
}

export async function archiveBranchSafely(params: {
  prisma?: typeof defaultPrisma;
  branchId: string;
  reason?: string;
  actor: ArchiveActor;
}) {
  const client = params.prisma ?? defaultPrisma;
  const { branchId, actor } = params;

  if (actor.roleType !== RoleType.SUPER_ADMIN) {
    throw new ArchiveError(403, 'FORBIDDEN_ROLE', 'Only Super Admins can archive branches.');
  }

  const now = new Date();
  const cleanReason =
    params.reason?.trim() || 'Branch archived by administrator';

  return client.$transaction(async (tx) => {
    const branch = await tx.branch.findUnique({ where: { id: branchId } });
    if (!branch) {
      throw new ArchiveError(404, 'BRANCH_NOT_FOUND', 'Branch not found.');
    }
    if (branch.isArchived) {
      throw new ArchiveError(
        409,
        'BRANCH_ALREADY_ARCHIVED',
        `Branch "${branch.name}" is already archived.`
      );
    }

    if (typeof tx.branch.updateMany === 'function') {
      const cas = await tx.branch.updateMany({
        where: { id: branch.id, isArchived: false },
        data: {
          isArchived: true,
          isActive: false,
          archivedAt: now,
          archiveReason: cleanReason,
          archivedByUserId: actor.id,
        },
      });
      if (cas.count === 0) {
        throw new ArchiveError(
          409,
          'BRANCH_ALREADY_ARCHIVED',
          `Branch "${branch.name}" was already archived by another request.`
        );
      }
    } else {
      await tx.branch.update({
        where: { id: branch.id },
        data: {
          isArchived: true,
          isActive: false,
          archivedAt: now,
          archiveReason: cleanReason,
          archivedByUserId: actor.id,
        },
      });
    }

    // Cascade only currently non-archived, non-deleted batches in this branch.
    // Batches previously archived manually or soft-deleted retain their own provenance.
    let cascadedBatchCount = 0;
    if (typeof tx.batch?.findMany === 'function') {
      const activeBatches = await tx.batch.findMany({
        where: {
          branchId: branch.id,
          isArchived: false,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (activeBatches.length > 0) {
        cascadedBatchCount = activeBatches.length;
        const batchIds = activeBatches.map((b) => b.id);
        const batchData = {
          isArchived: true,
          isActive: false,
          archivedAt: now,
          archiveSource: ArchiveSource.BRANCH_CASCADE,
          archiveReason: `Branch archived: ${cleanReason}`,
          archivedByUserId: actor.id,
          archivedByBranchId: branch.id,
        };
        if (typeof tx.batch.updateMany === 'function') {
          await tx.batch.updateMany({
            where: { id: { in: batchIds }, isArchived: false, deletedAt: null },
            data: batchData,
          });
        } else {
          for (const bId of batchIds) {
            await tx.batch.update({ where: { id: bId }, data: batchData });
          }
        }
      }
    }

    // Cascade only currently non-archived, non-LEFT students/enrollments in this branch.
    // Individually archived, batch-archived, or LEFT records retain their original archive status & reason.
    let cascadedStudentCount = 0;
    const studentPortalUserIds: string[] = [];
    const cascadedStudentIds: string[] = [];
    const cascadedEnrollmentIds: string[] = [];

    if (hasEnrollmentModel(tx)) {
      const candidateEnrollments = await tx.studentBatchEnrollment.findMany({
        where: {
          branchId: branch.id,
          isArchived: false,
          status: { not: StudentStatus.LEFT },
        },
        select: {
          id: true,
          studentId: true,
          status: true,
          student: {
            select: {
              id: true,
              userId: true,
              user: { select: { isActive: true } },
            },
          },
        },
      });

      const affectedStudents = new Map<string, { userId: string | null; portalActive: boolean }>();
      for (const enr of candidateEnrollments) {
        cascadedEnrollmentIds.push(enr.id);
        await tx.studentBatchEnrollment.update({
          where: { id: enr.id },
          data: {
            isArchived: true,
            isActive: false,
            archivedAt: now,
            archiveSource: ArchiveSource.BRANCH_CASCADE,
            archiveReason: `Branch "${branch.name}" archived: ${cleanReason}`,
            archivedByUserId: actor.id,
            archivedByBranchId: branch.id,
            archivedByBatchId: null,
            preArchiveStatus: enr.status,
          },
        });
        if (!affectedStudents.has(enr.studentId)) {
          affectedStudents.set(enr.studentId, {
            userId: enr.student.userId ?? null,
            portalActive: Boolean(enr.student.userId && enr.student.user?.isActive !== false),
          });
        }
      }

      for (const [stId, meta] of affectedStudents.entries()) {
        cascadedStudentIds.push(stId);
        cascadedStudentCount += 1;
        const sync = await syncStudentPrimaryProjectionTx(tx, stId);
        if (!sync?.anyOperationalNonLeft && meta.portalActive && meta.userId) {
          await tx.student.update({
            where: { id: stId },
            data: { preArchivePortalActive: true },
          });
          studentPortalUserIds.push(meta.userId);
        }
      }
    } else if (typeof tx.student?.findMany === 'function') {
      const candidateStudents = await tx.student.findMany({
        where: {
          branchId: branch.id,
          isArchived: false,
          status: { not: StudentStatus.LEFT },
        },
        select: {
          id: true,
          status: true,
          isActive: true,
          userId: true,
          user: { select: { isActive: true } },
        },
      });

      for (const st of candidateStudents) {
        cascadedStudentIds.push(st.id);
        const portalActive = Boolean(st.userId && st.user?.isActive !== false);
        if (portalActive && st.userId) {
          studentPortalUserIds.push(st.userId);
        }
        await tx.student.update({
          where: { id: st.id },
          data: {
            isArchived: true,
            isActive: false,
            archivedAt: now,
            archiveSource: ArchiveSource.BRANCH_CASCADE,
            archiveReason: `Branch "${branch.name}" archived: ${cleanReason}`,
            archivedByUserId: actor.id,
            archivedByBranchId: branch.id,
            archivedByBatchId: null,
            preArchiveStatus: st.status,
            preArchivePortalActive: portalActive,
          },
        });
        cascadedStudentCount += 1;
      }
    }

    await disableStudentPortalsAndRevokeSessionsTx(tx, studentPortalUserIds, now);
    await revokeActivePaymentLinksForStudentsTx(
      tx,
      cascadedStudentIds,
      cascadedEnrollmentIds.length > 0 ? cascadedEnrollmentIds : undefined
    );

    await recordAuditLog(
      {
        userId: actor.id,
        userName: actor.fullName,
        userRole: actor.roleType,
        branchId: branch.id,
        action: 'BRANCH_ARCHIVED',
        entityType: 'Branch',
        entityId: branch.id,
        description: `Archived branch ${branch.name} (${branch.code}) with ${cascadedBatchCount} active batch(es) and ${cascadedStudentCount} active student(s). Historical financial records preserved. Reason: ${cleanReason}`,
        metadata: {
          branchId: branch.id,
          branchCode: branch.code,
          branchName: branch.name,
          archivedAt: now.toISOString(),
          archiveReason: cleanReason,
          cascadedBatchCount,
          cascadedStudentCount,
        },
        ipAddress: actor.ipAddress,
      },
      tx
    );

    const updatedBranch = await tx.branch.findUnique({ where: { id: branch.id } });
    return {
      archived: true,
      branch: updatedBranch,
      cascadedBatchCount,
      cascadedStudentCount,
    };
  });
}

export async function restoreBranchSafely(params: {
  prisma?: typeof defaultPrisma;
  branchId: string;
  actor: ArchiveActor;
}) {
  const client = params.prisma ?? defaultPrisma;
  const { branchId, actor } = params;

  if (actor.roleType !== RoleType.SUPER_ADMIN) {
    throw new ArchiveError(403, 'FORBIDDEN_ROLE', 'Only Super Admins can restore branches.');
  }

  const now = new Date();

  return client.$transaction(async (tx) => {
    const branch = await tx.branch.findUnique({ where: { id: branchId } });
    if (!branch) {
      throw new ArchiveError(404, 'BRANCH_NOT_FOUND', 'Branch not found.');
    }
    if (!branch.isArchived && branch.isActive) {
      throw new ArchiveError(409, 'BRANCH_NOT_ARCHIVED', `Branch "${branch.name}" is already active.`);
    }

    if (typeof tx.branch.updateMany === 'function' && branch.isArchived) {
      const cas = await tx.branch.updateMany({
        where: { id: branch.id, isArchived: true },
        data: {
          isArchived: false,
          isActive: true,
          archivedAt: null,
          archiveReason: null,
          archivedByUserId: null,
        },
      });
      if (cas.count === 0) {
        throw new ArchiveError(
          409,
          'BRANCH_RESTORE_CONFLICT',
          `Branch "${branch.name}" was already restored by another request.`
        );
      }
    } else {
      await tx.branch.update({
        where: { id: branch.id },
        data: {
          isArchived: false,
          isActive: true,
          archivedAt: null,
          archiveReason: null,
          archivedByUserId: null,
        },
      });
    }

    // Restore only batches that were cascade-archived by THIS branch (and not soft-deleted).
    let restoredBatchCount = 0;
    if (typeof tx.batch?.findMany === 'function') {
      const branchCascadedBatches = await tx.batch.findMany({
        where: {
          branchId: branch.id,
          isArchived: true,
          deletedAt: null,
          archiveSource: ArchiveSource.BRANCH_CASCADE,
          archivedByBranchId: branch.id,
        },
        select: { id: true },
      });
      if (branchCascadedBatches.length > 0) {
        restoredBatchCount = branchCascadedBatches.length;
        const batchIds = branchCascadedBatches.map((b) => b.id);
        const batchData = {
          isArchived: false,
          isActive: true,
          archivedAt: null,
          archiveSource: null,
          archiveReason: null,
          archivedByUserId: null,
          archivedByBranchId: null,
        };
        if (typeof tx.batch.updateMany === 'function') {
          await tx.batch.updateMany({
            where: {
              id: { in: batchIds },
              archiveSource: ArchiveSource.BRANCH_CASCADE,
              archivedByBranchId: branch.id,
            },
            data: batchData,
          });
        } else {
          for (const bId of batchIds) {
            await tx.batch.update({ where: { id: bId }, data: batchData });
          }
        }
      }
    }

    // Re-query operational batch IDs in this branch so a student whose batch was independently
    // archived or deleted is never accidentally restored unless their batch is active.
    const activeBatchIdSet = new Set<string>();
    if (typeof tx.batch?.findMany === 'function') {
      const operationalBatches = await tx.batch.findMany({
        where: { branchId: branch.id, isArchived: false, deletedAt: null },
        select: { id: true },
      });
      for (const b of operationalBatches) activeBatchIdSet.add(b.id);
    }

    let restoredStudentCount = 0;
    const portalUserIdsToRestore: string[] = [];

    if (hasEnrollmentModel(tx)) {
      const branchCascadedEnrollments = await tx.studentBatchEnrollment.findMany({
        where: {
          branchId: branch.id,
          isArchived: true,
          archiveSource: ArchiveSource.BRANCH_CASCADE,
          archivedByBranchId: branch.id,
          status: { not: StudentStatus.LEFT },
        },
        select: {
          id: true,
          studentId: true,
          batchId: true,
          preArchiveStatus: true,
          student: {
            select: {
              id: true,
              userId: true,
              preArchivePortalActive: true,
            },
          },
        },
      });

      const restoredStudentIds = new Set<string>();
      for (const enr of branchCascadedEnrollments) {
        if (activeBatchIdSet.size > 0 && !activeBatchIdSet.has(enr.batchId)) {
          continue;
        }
        const restoredStatus =
          enr.preArchiveStatus && enr.preArchiveStatus !== StudentStatus.LEFT
            ? enr.preArchiveStatus
            : StudentStatus.ACTIVE;
        await tx.studentBatchEnrollment.update({
          where: { id: enr.id },
          data: {
            isArchived: false,
            status: restoredStatus,
            isActive: restoredStatus !== StudentStatus.INACTIVE,
            archivedAt: null,
            archiveSource: null,
            archiveReason: null,
            archivedByUserId: null,
            archivedByBranchId: null,
            archivedByBatchId: null,
            preArchiveStatus: null,
          },
        });
        if (enr.student.preArchivePortalActive && enr.student.userId) {
          portalUserIdsToRestore.push(enr.student.userId);
        }
        restoredStudentIds.add(enr.studentId);
      }

      for (const stId of restoredStudentIds) {
        await syncStudentPrimaryProjectionTx(tx, stId);
        restoredStudentCount += 1;
      }
      if (restoredStudentIds.size > 0 && typeof tx.student?.updateMany === 'function') {
        await tx.student.updateMany({
          where: { id: { in: Array.from(restoredStudentIds) }, preArchivePortalActive: true },
          data: { preArchivePortalActive: null },
        });
      }
    } else if (typeof tx.student?.findMany === 'function') {
      const branchCascadedStudents = await tx.student.findMany({
        where: {
          branchId: branch.id,
          isArchived: true,
          archiveSource: ArchiveSource.BRANCH_CASCADE,
          archivedByBranchId: branch.id,
          status: { not: StudentStatus.LEFT },
        },
        select: {
          id: true,
          batchId: true,
          preArchiveStatus: true,
          preArchivePortalActive: true,
          userId: true,
        },
      });

      for (const st of branchCascadedStudents) {
        if (activeBatchIdSet.size > 0 && !activeBatchIdSet.has(st.batchId)) {
          continue;
        }
        const restoredStatus =
          st.preArchiveStatus && st.preArchiveStatus !== StudentStatus.LEFT
            ? st.preArchiveStatus
            : StudentStatus.ACTIVE;
        await tx.student.update({
          where: { id: st.id },
          data: {
            isArchived: false,
            status: restoredStatus,
            isActive: restoredStatus !== StudentStatus.INACTIVE,
            archivedAt: null,
            archiveSource: null,
            archiveReason: null,
            archivedByUserId: null,
            archivedByBranchId: null,
            archivedByBatchId: null,
            preArchiveStatus: null,
            preArchivePortalActive: null,
          },
        });
        if (st.preArchivePortalActive && st.userId) {
          portalUserIdsToRestore.push(st.userId);
        }
        restoredStudentCount += 1;
      }
    }

    await restoreStudentPortalsTx(tx, portalUserIdsToRestore);

    await recordAuditLog(
      {
        userId: actor.id,
        userName: actor.fullName,
        userRole: actor.roleType,
        branchId: branch.id,
        action: 'BRANCH_RESTORED',
        entityType: 'Branch',
        entityId: branch.id,
        description: `Restored branch ${branch.name} (${branch.code}); restored ${restoredBatchCount} batch(es) and ${restoredStudentCount} branch-archived student(s). Individually archived students remain archived.`,
        metadata: {
          branchId: branch.id,
          branchCode: branch.code,
          branchName: branch.name,
          restoredAt: now.toISOString(),
          restoredBatchCount,
          restoredStudentCount,
        },
        ipAddress: actor.ipAddress,
      },
      tx
    );

    const restoredBranch = await tx.branch.findUnique({ where: { id: branch.id } });
    return {
      restored: true,
      branch: restoredBranch,
      restoredBatchCount,
      restoredStudentCount,
    };
  });
}

function canManageBranchScopedRecord(actor: ArchiveActor, branchId: string): boolean {
  if (actor.roleType === RoleType.SUPER_ADMIN) return true;
  return Boolean(actor.branchId) && actor.branchId === branchId;
}

/**
 * Safely archives or soft-deletes a batch and cascades BATCH_CASCADE archival
 * to currently non-archived, non-LEFT students in that batch without touching
 * pre-existing individually archived or branch-archived students.
 */
export async function archiveOrDeleteBatchSafely(params: {
  prisma?: typeof defaultPrisma;
  batchId: string;
  mode: 'ARCHIVE' | 'SOFT_DELETE';
  reason?: string;
  actor: ArchiveActor;
}) {
  const client = params.prisma ?? defaultPrisma;
  const { batchId, mode, actor } = params;

  if (
    actor.roleType !== RoleType.SUPER_ADMIN &&
    actor.roleType !== RoleType.BRANCH_ADMIN &&
    mode === 'SOFT_DELETE'
  ) {
    throw new ArchiveError(
      403,
      'FORBIDDEN',
      'Only Super Admins and Branch Admins can delete batches.'
    );
  }

  const now = new Date();
  const cleanReason =
    params.reason?.trim() ||
    (mode === 'SOFT_DELETE'
      ? 'Batch deleted by administrator'
      : 'Batch archived by administrator');

  return client.$transaction(async (tx) => {
    const batch = await tx.batch.findUnique({
      where: { id: batchId },
      include: {
        _count: { select: { students: true } },
      },
    });
    if (!batch) {
      throw new ArchiveError(404, 'BATCH_NOT_FOUND', 'Batch not found');
    }
    if (!canManageBranchScopedRecord(actor, batch.branchId)) {
      throw new ArchiveError(
        403,
        'FORBIDDEN',
        mode === 'SOFT_DELETE'
          ? 'Cannot delete batch outside your branch'
          : 'Access denied'
      );
    }

    if (mode === 'SOFT_DELETE') {
      if (batch.deletedAt) {
        throw new ArchiveError(409, 'BATCH_ALREADY_DELETED', 'Batch is already deleted');
      }
      const updateData = {
        deletedAt: now,
        isActive: false,
        archiveSource: batch.archiveSource ?? ArchiveSource.MANUAL,
        archiveReason: batch.archiveReason ?? cleanReason,
        archivedByUserId: batch.archivedByUserId ?? actor.id,
        archivedByBranchId: null,
      };
      if (typeof tx.batch.updateMany === 'function') {
        const cas = await tx.batch.updateMany({
          where: { id: batchId, deletedAt: null },
          data: updateData,
        });
        if (cas.count === 0) {
          throw new ArchiveError(
            409,
            'BATCH_ALREADY_DELETED',
            'Batch was already deleted by another request.'
          );
        }
      } else {
        await tx.batch.update({ where: { id: batchId }, data: updateData });
      }
    } else {
      if (batch.deletedAt) {
        throw new ArchiveError(404, 'BATCH_NOT_FOUND', 'Batch not found');
      }
      if (batch.isArchived) {
        throw new ArchiveError(409, 'BATCH_ALREADY_ARCHIVED', 'Batch is already archived.');
      }
      await tx.batch.update({
        where: { id: batchId },
        data: {
          isArchived: true,
          archivedAt: now,
          isActive: false,
          archiveSource: ArchiveSource.MANUAL,
          archiveReason: cleanReason,
          archivedByUserId: actor.id,
          archivedByBranchId: null,
        },
      });
    }

    let cascadedStudentCount = 0;
    const studentPortalUserIds: string[] = [];
    const cascadedStudentIds: string[] = [];
    const cascadedEnrollmentIds: string[] = [];

    if (hasEnrollmentModel(tx)) {
      const activeEnrollments = await tx.studentBatchEnrollment.findMany({
        where: {
          batchId: batch.id,
          isArchived: false,
          status: { not: StudentStatus.LEFT },
        },
        select: {
          id: true,
          studentId: true,
          status: true,
          student: {
            select: {
              id: true,
              userId: true,
              user: { select: { isActive: true } },
            },
          },
        },
      });

      for (const enr of activeEnrollments) {
        cascadedEnrollmentIds.push(enr.id);
        cascadedStudentIds.push(enr.studentId);
        await tx.studentBatchEnrollment.update({
          where: { id: enr.id },
          data: {
            isArchived: true,
            isActive: false,
            archivedAt: now,
            archiveSource: ArchiveSource.BATCH_CASCADE,
            archiveReason:
              mode === 'SOFT_DELETE'
                ? `Batch "${batch.name}" deleted: ${cleanReason}`
                : `Batch "${batch.name}" archived: ${cleanReason}`,
            archivedByUserId: actor.id,
            archivedByBranchId: batch.branchId,
            archivedByBatchId: batch.id,
            preArchiveStatus: enr.status,
          },
        });
        const sync = await syncStudentPrimaryProjectionTx(tx, enr.studentId);
        const portalActive = Boolean(enr.student.userId && enr.student.user?.isActive !== false);
        if (!sync?.anyOperationalNonLeft && portalActive && enr.student.userId) {
          await tx.student.update({
            where: { id: enr.studentId },
            data: { preArchivePortalActive: true },
          });
          studentPortalUserIds.push(enr.student.userId);
        }
        cascadedStudentCount += 1;
      }
    } else if (typeof tx.student?.findMany === 'function') {
      const activeStudents = await tx.student.findMany({
        where: {
          batchId: batch.id,
          isArchived: false,
          status: { not: StudentStatus.LEFT },
        },
        select: {
          id: true,
          status: true,
          userId: true,
          user: { select: { isActive: true } },
        },
      });

      for (const st of activeStudents) {
        cascadedStudentIds.push(st.id);
        const portalActive = Boolean(st.userId && st.user?.isActive !== false);
        if (portalActive && st.userId) {
          studentPortalUserIds.push(st.userId);
        }
        await tx.student.update({
          where: { id: st.id },
          data: {
            isArchived: true,
            isActive: false,
            archivedAt: now,
            archiveSource: ArchiveSource.BATCH_CASCADE,
            archiveReason:
              mode === 'SOFT_DELETE'
                ? `Batch "${batch.name}" deleted: ${cleanReason}`
                : `Batch "${batch.name}" archived: ${cleanReason}`,
            archivedByUserId: actor.id,
            archivedByBranchId: batch.branchId,
            archivedByBatchId: batch.id,
            preArchiveStatus: st.status,
            preArchivePortalActive: portalActive,
          },
        });
        cascadedStudentCount += 1;
      }
    }

    await disableStudentPortalsAndRevokeSessionsTx(tx, studentPortalUserIds, now);
    await revokeActivePaymentLinksForStudentsTx(
      tx,
      cascadedStudentIds,
      cascadedEnrollmentIds.length > 0 ? cascadedEnrollmentIds : undefined
    );

    const preservedStudentCount =
      cascadedStudentCount > 0 ? cascadedStudentCount : batch._count?.students ?? 0;

    await recordAuditLog(
      {
        userId: actor.id,
        userName: actor.fullName,
        userRole: actor.roleType,
        branchId: batch.branchId,
        action: mode === 'SOFT_DELETE' ? 'BATCH_DELETED' : 'BATCH_ARCHIVED',
        entityType: 'Batch',
        entityId: batch.id,
        description:
          mode === 'SOFT_DELETE'
            ? `Soft-deleted batch ${batch.name} (${batch.code}) with ${preservedStudentCount} enrolled student(s); student records and financial history preserved`
            : `Archived batch ${batch.name} (${batch.code}) with ${cascadedStudentCount} active student(s); historical records preserved`,
        metadata: {
          batchId: batch.id,
          batchCode: batch.code,
          batchName: batch.name,
          enrolledStudentCount: preservedStudentCount,
          cascadedStudentCount,
          archiveReason: cleanReason,
          ...(mode === 'SOFT_DELETE'
            ? { deletedAt: now.toISOString(), undoWindowSeconds: 60 }
            : { archivedAt: now.toISOString() }),
        },
        ipAddress: actor.ipAddress,
      },
      tx
    );

    const updatedBatch = await tx.batch.findUnique({ where: { id: batch.id } });
    return {
      batch: updatedBatch,
      cascadedStudentCount,
      preservedStudentCount,
      timestamp: now,
    };
  });
}

/**
 * Restores a soft-deleted and/or archived batch if its parent branch is operational.
 * Restores ONLY students whose archive provenance is BATCH_CASCADE for this batch;
 * never reactivates MANUAL or BRANCH_CASCADE or LEFT students.
 */
export async function restoreBatchSafely(params: {
  prisma?: typeof defaultPrisma;
  batchId: string;
  actor: ArchiveActor;
  source?: 'UNDO' | 'ARCHIVE';
}) {
  const client = params.prisma ?? defaultPrisma;
  const { batchId, actor } = params;
  const now = new Date();

  return client.$transaction(async (tx) => {
    const batch = await tx.batch.findUnique({
      where: { id: batchId },
      include: {
        branch: {
          select: { id: true, name: true, code: true, isActive: true, isArchived: true },
        },
      },
    });
    if (!batch) {
      throw new ArchiveError(404, 'BATCH_NOT_FOUND', 'Batch not found');
    }

    if (!canManageBranchScopedRecord(actor, batch.branchId)) {
      throw new ArchiveError(403, 'FORBIDDEN', 'Cannot restore batch outside your branch');
    }

    if (!batch.deletedAt && !batch.isArchived) {
      throw new ArchiveError(
        409,
        'BATCH_NOT_DELETED',
        'Batch is already active or has already been restored.'
      );
    }

    if (batch.branch && !isBranchOperational(batch.branch)) {
      throw new ArchiveError(
        409,
        'BRANCH_ARCHIVED',
        `Cannot restore batch "${batch.name}" because branch "${batch.branch.name}" is archived or inactive. Restore the branch first.`
      );
    }

    const previousDeletedAt = batch.deletedAt;

    if (batch.deletedAt && typeof tx.batch.updateMany === 'function') {
      const cas = await tx.batch.updateMany({
        where: { id: batch.id, deletedAt: batch.deletedAt },
        data: {
          deletedAt: null,
          isArchived: false,
          isActive: true,
          archivedAt: null,
          archiveSource: null,
          archiveReason: null,
          archivedByUserId: null,
          archivedByBranchId: null,
        },
      });
      if (cas.count === 0) {
        throw new ArchiveError(
          409,
          'BATCH_RESTORE_CONFLICT',
          'Batch restoration conflicted with another request. Please refresh.'
        );
      }
    } else if (batch.isArchived && typeof tx.batch.updateMany === 'function') {
      const cas = await tx.batch.updateMany({
        where: { id: batch.id, isArchived: true, deletedAt: null },
        data: {
          deletedAt: null,
          isArchived: false,
          isActive: true,
          archivedAt: null,
          archiveSource: null,
          archiveReason: null,
          archivedByUserId: null,
          archivedByBranchId: null,
        },
      });
      if (cas.count === 0) {
        throw new ArchiveError(
          409,
          'BATCH_RESTORE_CONFLICT',
          'Batch restoration conflicted with another request. Please refresh.'
        );
      }
    } else {
      await tx.batch.update({
        where: { id: batch.id },
        data: {
          deletedAt: null,
          isArchived: false,
          isActive: true,
          archivedAt: null,
          archiveSource: null,
          archiveReason: null,
          archivedByUserId: null,
          archivedByBranchId: null,
        },
      });
    }

    let restoredStudentCount = 0;
    const portalUserIdsToRestore: string[] = [];

    if (hasEnrollmentModel(tx)) {
      const batchCascadedEnrollments = await tx.studentBatchEnrollment.findMany({
        where: {
          batchId: batch.id,
          isArchived: true,
          archiveSource: ArchiveSource.BATCH_CASCADE,
          archivedByBatchId: batch.id,
          status: { not: StudentStatus.LEFT },
        },
        select: {
          id: true,
          studentId: true,
          preArchiveStatus: true,
          student: {
            select: {
              id: true,
              userId: true,
              preArchivePortalActive: true,
            },
          },
        },
      });

      const restoredStudentIds = new Set<string>();
      for (const enr of batchCascadedEnrollments) {
        const restoredStatus =
          enr.preArchiveStatus && enr.preArchiveStatus !== StudentStatus.LEFT
            ? enr.preArchiveStatus
            : StudentStatus.ACTIVE;
        await tx.studentBatchEnrollment.update({
          where: { id: enr.id },
          data: {
            isArchived: false,
            status: restoredStatus,
            isActive: restoredStatus !== StudentStatus.INACTIVE,
            archivedAt: null,
            archiveSource: null,
            archiveReason: null,
            archivedByUserId: null,
            archivedByBranchId: null,
            archivedByBatchId: null,
            preArchiveStatus: null,
          },
        });
        if (enr.student.preArchivePortalActive && enr.student.userId) {
          portalUserIdsToRestore.push(enr.student.userId);
        }
        restoredStudentIds.add(enr.studentId);
      }

      for (const stId of restoredStudentIds) {
        await syncStudentPrimaryProjectionTx(tx, stId);
        restoredStudentCount += 1;
      }
      if (restoredStudentIds.size > 0 && typeof tx.student?.updateMany === 'function') {
        await tx.student.updateMany({
          where: { id: { in: Array.from(restoredStudentIds) }, preArchivePortalActive: true },
          data: { preArchivePortalActive: null },
        });
      }
    } else if (typeof tx.student?.findMany === 'function') {
      const batchCascadedStudents = await tx.student.findMany({
        where: {
          batchId: batch.id,
          isArchived: true,
          archiveSource: ArchiveSource.BATCH_CASCADE,
          archivedByBatchId: batch.id,
          status: { not: StudentStatus.LEFT },
        },
        select: {
          id: true,
          preArchiveStatus: true,
          preArchivePortalActive: true,
          userId: true,
        },
      });

      for (const st of batchCascadedStudents) {
        const restoredStatus =
          st.preArchiveStatus && st.preArchiveStatus !== StudentStatus.LEFT
            ? st.preArchiveStatus
            : StudentStatus.ACTIVE;
        await tx.student.update({
          where: { id: st.id },
          data: {
            isArchived: false,
            status: restoredStatus,
            isActive: restoredStatus !== StudentStatus.INACTIVE,
            archivedAt: null,
            archiveSource: null,
            archiveReason: null,
            archivedByUserId: null,
            archivedByBranchId: null,
            archivedByBatchId: null,
            preArchiveStatus: null,
            preArchivePortalActive: null,
          },
        });
        if (st.preArchivePortalActive && st.userId) {
          portalUserIdsToRestore.push(st.userId);
        }
        restoredStudentCount += 1;
      }
    }

    await restoreStudentPortalsTx(tx, portalUserIdsToRestore);

    const restoredBatch = await tx.batch.findUnique({ where: { id: batch.id } });
    const auditAction =
      previousDeletedAt && params.source !== 'ARCHIVE' ? 'BATCH_DELETE_UNDONE' : 'BATCH_RESTORED';

    await recordAuditLog(
      {
        userId: actor.id,
        userName: actor.fullName,
        userRole: actor.roleType,
        branchId: batch.branchId,
        action: auditAction,
        entityType: 'Batch',
        entityId: batch.id,
        description: `Restored batch ${batch.name} (${batch.code}) with ${restoredStudentCount} batch-archived student(s); individually archived students remain archived.`,
        metadata: {
          batchId: batch.id,
          batchCode: batch.code,
          batchName: batch.name,
          ...(previousDeletedAt
            ? {
                previousDeletedAt:
                  previousDeletedAt instanceof Date
                    ? previousDeletedAt.toISOString()
                    : String(previousDeletedAt),
              }
            : {}),
          restoredAt: now.toISOString(),
          restoredStudentCount,
        },
        ipAddress: actor.ipAddress,
      },
      tx
    );

    return {
      restored: true,
      id: batch.id,
      name: batch.name,
      code: batch.code,
      restoredAt: now.toISOString(),
      restoredStudentCount,
      batch: restoredBatch,
    };
  });
}

export async function archiveStudentIndividually(params: {
  prisma?: typeof defaultPrisma;
  studentId: string;
  enrollmentId?: string;
  reason?: string;
  actor: ArchiveActor;
}) {
  const client = params.prisma ?? defaultPrisma;
  const { studentId, enrollmentId, actor } = params;

  if (actor.roleType !== RoleType.SUPER_ADMIN && actor.roleType !== RoleType.BRANCH_ADMIN) {
    throw new ArchiveError(
      403,
      'FORBIDDEN_ROLE',
      'Only Super Admins and authorized Branch Admins can archive students.'
    );
  }

  const cleanReason =
    params.reason?.trim() || 'Archived individually by administrator';
  const now = new Date();

  return client.$transaction(async (tx) => {
    const student = await tx.student.findUnique({
      where: { id: studentId },
      include: {
        branch: { select: { id: true, name: true, code: true } },
        batch: { select: { id: true, code: true, name: true } },
        user: { select: { id: true, isActive: true } },
        feeAssignments: {
          select: { id: true, enrollmentId: true, remainingAmount: true, paidAmount: true, status: true },
        },
        payments: {
          where: { status: { in: [PaymentRecordStatus.VERIFIED, PaymentRecordStatus.REFUNDED] } },
          select: { id: true, enrollmentId: true, amount: true },
        },
        receipts: { select: { id: true, enrollmentId: true } },
      },
    });

    if (!student) {
      throw new ArchiveError(404, 'STUDENT_NOT_FOUND', 'Student not found.');
    }

    if (!canManageBranchScopedRecord(actor, student.branchId)) {
      throw new ArchiveError(
        403,
        'CROSS_BRANCH_FORBIDDEN',
        'Access denied: cannot archive a student outside your assigned branch.'
      );
    }

    if (student.isArchived && !enrollmentId) {
      throw new ArchiveError(
        409,
        'ALREADY_ARCHIVED',
        `${student.fullName} is already archived.`
      );
    }

    if (student.status === StudentStatus.LEFT && !enrollmentId) {
      throw new ArchiveError(
        409,
        'ALREADY_WITHDRAWN',
        `${student.fullName} has already been withdrawn (LEFT); historical records are preserved.`
      );
    }

    const portalActive = Boolean(student.userId && student.user?.isActive !== false);
    const archivedEnrollmentIds: string[] = [];

    if (hasEnrollmentModel(tx)) {
      const targetEnrollments = await tx.studentBatchEnrollment.findMany({
        where: {
          studentId: student.id,
          ...(enrollmentId ? { id: enrollmentId } : {}),
        },
        include: {
          branch: { select: { id: true, name: true, code: true } },
          batch: { select: { id: true, code: true, name: true } },
        },
      });

      if (enrollmentId && targetEnrollments.length === 0) {
        throw new ArchiveError(404, 'ENROLLMENT_NOT_FOUND', 'Enrollment not found for this student.');
      }

      const eligible = targetEnrollments.filter(
        (e) => !e.isArchived && e.status !== StudentStatus.LEFT
      );

      if (eligible.length === 0) {
        if (targetEnrollments.some((e) => e.isArchived)) {
          throw new ArchiveError(409, 'ALREADY_ARCHIVED', `${student.fullName} is already archived.`);
        }
        throw new ArchiveError(
          409,
          'ALREADY_WITHDRAWN',
          `${student.fullName} has already been withdrawn (LEFT); historical records are preserved.`
        );
      }

      for (const enr of eligible) {
        if (!canManageBranchScopedRecord(actor, enr.branchId)) {
          throw new ArchiveError(
            403,
            'CROSS_BRANCH_FORBIDDEN',
            'Access denied: cannot archive an enrollment outside your assigned branch.'
          );
        }
        await tx.studentBatchEnrollment.update({
          where: { id: enr.id },
          data: {
            isArchived: true,
            isActive: false,
            archivedAt: now,
            archiveSource: ArchiveSource.MANUAL,
            archiveReason: cleanReason,
            archivedByUserId: actor.id,
            archivedByBranchId: null,
            archivedByBatchId: null,
            preArchiveStatus: enr.status,
          },
        });
        archivedEnrollmentIds.push(enr.id);
      }

      const sync = await syncStudentPrimaryProjectionTx(tx, student.id);
      if (!sync?.anyOperationalNonLeft && portalActive && student.userId) {
        await tx.student.update({
          where: { id: student.id },
          data: { preArchivePortalActive: true },
        });
        await disableStudentPortalsAndRevokeSessionsTx(tx, [student.userId], now);
      }
      await revokeActivePaymentLinksForStudentsTx(tx, [student.id], archivedEnrollmentIds);
    } else {
      if (typeof tx.student.updateMany === 'function') {
        const cas = await tx.student.updateMany({
          where: {
            id: student.id,
            isArchived: false,
            status: { not: StudentStatus.LEFT },
          },
          data: {
            isArchived: true,
            isActive: false,
            archivedAt: now,
            archiveSource: ArchiveSource.MANUAL,
            archiveReason: cleanReason,
            archivedByUserId: actor.id,
            archivedByBranchId: null,
            archivedByBatchId: null,
            preArchiveStatus: student.status,
            preArchivePortalActive: portalActive,
          },
        });
        if (cas.count === 0) {
          throw new ArchiveError(
            409,
            'ALREADY_ARCHIVED',
            `${student.fullName} was already archived.`
          );
        }
      } else {
        await tx.student.update({
          where: { id: student.id },
          data: {
            isArchived: true,
            isActive: false,
            archivedAt: now,
            archiveSource: ArchiveSource.MANUAL,
            archiveReason: cleanReason,
            archivedByUserId: actor.id,
            archivedByBranchId: null,
            archivedByBatchId: null,
            preArchiveStatus: student.status,
            preArchivePortalActive: portalActive,
          },
        });
      }

      if (portalActive && student.userId) {
        await disableStudentPortalsAndRevokeSessionsTx(tx, [student.userId], now);
      }
      await revokeActivePaymentLinksForStudentsTx(tx, [student.id]);
    }

    const relevantAssignments =
      archivedEnrollmentIds.length > 0
        ? student.feeAssignments.filter(
            (fa) => fa.enrollmentId && archivedEnrollmentIds.includes(fa.enrollmentId)
          )
        : student.feeAssignments;
    const relevantPayments =
      archivedEnrollmentIds.length > 0
        ? student.payments.filter(
            (p) => p.enrollmentId && archivedEnrollmentIds.includes(p.enrollmentId)
          )
        : student.payments;
    const relevantReceipts =
      archivedEnrollmentIds.length > 0
        ? student.receipts.filter(
            (r) => r.enrollmentId && archivedEnrollmentIds.includes(r.enrollmentId)
          )
        : student.receipts;

    const preservedPaidAmount = relevantAssignments.reduce(
      (sum, fa) => sum + Number(fa.paidAmount),
      0
    );
    const excludedOutstandingAmount = relevantAssignments
      .filter((fa) => fa.status !== FeeStatus.CANCELLED)
      .reduce((sum, fa) => sum + Number(fa.remainingAmount), 0);

    const studentReference = formatStudentReference({
      batchCode: student.batch?.code,
      batchName: student.batch?.name,
      branchName: student.branch?.name,
      rollNumber: student.rollNumber,
      studentCode: student.studentCode,
    });

    await recordAuditLog(
      {
        userId: actor.id,
        userName: actor.fullName,
        userRole: actor.roleType,
        branchId: student.branchId,
        action: 'STUDENT_ARCHIVED',
        entityType: 'Student',
        entityId: student.id,
        description: `Archived student ${student.fullName} (${studentReference}). Excluded unpaid dues: INR ${excludedOutstandingAmount.toLocaleString('en-IN')}; preserved payments/receipts. Reason: ${cleanReason}`,
        metadata: {
          studentId: student.id,
          enrollmentId: enrollmentId ?? archivedEnrollmentIds[0] ?? null,
          archivedEnrollmentIds,
          studentCode: student.studentCode,
          studentReference,
          fullName: student.fullName,
          batchId: student.batchId,
          branchId: student.branchId,
          archiveSource: ArchiveSource.MANUAL,
          archivedAt: now.toISOString(),
          archiveReason: cleanReason,
          preservedPaidAmount,
          excludedOutstandingAmount,
          preservedPaymentCount: relevantPayments.length,
          preservedReceiptCount: relevantReceipts.length,
        },
        ipAddress: actor.ipAddress,
      },
      tx
    );

    const updated = await tx.student.findUnique({ where: { id: student.id } });
    return {
      archived: true,
      student: updated,
      studentReference,
      financialSummary: {
        preservedPaidAmount,
        excludedOutstandingAmount,
        preservedPaymentCount: relevantPayments.length,
        preservedReceiptCount: relevantReceipts.length,
      },
    };
  });
}

export async function restoreArchivedStudentSafely(params: {
  prisma?: typeof defaultPrisma;
  studentId: string;
  enrollmentId?: string;
  actor: ArchiveActor;
}) {
  const client = params.prisma ?? defaultPrisma;
  const { studentId, enrollmentId, actor } = params;

  if (actor.roleType !== RoleType.SUPER_ADMIN && actor.roleType !== RoleType.BRANCH_ADMIN) {
    throw new ArchiveError(
      403,
      'FORBIDDEN_ROLE',
      'Only Super Admins and authorized Branch Admins can restore archived students.'
    );
  }

  const now = new Date();

  return client.$transaction(async (tx) => {
    const student = await tx.student.findUnique({
      where: { id: studentId },
      include: {
        branch: {
          select: { id: true, name: true, code: true, isActive: true, isArchived: true },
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
      },
    });

    if (!student) {
      throw new ArchiveError(404, 'STUDENT_NOT_FOUND', 'Student not found.');
    }

    if (!canManageBranchScopedRecord(actor, student.branchId)) {
      throw new ArchiveError(
        403,
        'CROSS_BRANCH_FORBIDDEN',
        'Access denied: cannot restore a student outside your assigned branch.'
      );
    }

    let previousArchiveSource = student.archiveSource;
    let studentReference = formatStudentReference({
      batchCode: student.batch?.code,
      batchName: student.batch?.name,
      branchName: student.branch?.name,
      rollNumber: student.rollNumber,
      studentCode: student.studentCode,
    });

    if (hasEnrollmentModel(tx)) {
      const enrollments = await tx.studentBatchEnrollment.findMany({
        where: {
          studentId: student.id,
          ...(enrollmentId ? { id: enrollmentId } : {}),
        },
        include: {
          branch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true } },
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
        },
        orderBy: [{ isPrimary: 'desc' }, { archivedAt: 'desc' }, { createdAt: 'desc' }],
      });

      if (enrollmentId && enrollments.length === 0) {
        throw new ArchiveError(404, 'ENROLLMENT_NOT_FOUND', 'Archived enrollment not found.');
      }

      const archivedList = enrollments.filter((e) => e.isArchived);
      if (archivedList.length === 0) {
        if (student.status === StudentStatus.LEFT || enrollments.some((e) => e.status === StudentStatus.LEFT)) {
          throw new ArchiveError(
            409,
            'STUDENT_WITHDRAWN',
            `${student.fullName} was formally withdrawn (LEFT) with cancelled fee ledgers and cannot be restored from Archive.`
          );
        }
        throw new ArchiveError(409, 'STUDENT_NOT_ARCHIVED', `${student.fullName} is already active.`);
      }

      // Unless restoring a specific enrollmentId, prefer MANUAL-archived enrollments first
      // so BATCH_CASCADE / BRANCH_CASCADE enrollments stay untouched when a student has multiple.
      const manualArchived = archivedList.filter((e) => e.archiveSource === ArchiveSource.MANUAL);
      const targetsToRestore = enrollmentId
        ? archivedList
        : manualArchived.length > 0
          ? manualArchived
          : [archivedList[0]];

      for (const target of targetsToRestore) {
        if (!canManageBranchScopedRecord(actor, target.branchId)) {
          throw new ArchiveError(
            403,
            'CROSS_BRANCH_FORBIDDEN',
            'Access denied: cannot restore an enrollment outside your assigned branch.'
          );
        }
        if (target.branch && (target.branch.isArchived || !target.branch.isActive)) {
          throw new ArchiveError(
            409,
            'PARENT_BRANCH_ARCHIVED',
            `Cannot restore ${student.fullName} while branch "${target.branch.name}" is archived or inactive. Restore the branch first.`
          );
        }
        if (target.batch && (target.batch.isArchived || target.batch.deletedAt != null)) {
          throw new ArchiveError(
            409,
            'PARENT_BATCH_ARCHIVED',
            `Cannot restore ${student.fullName} while batch "${target.batch.name}" is archived or deleted. Restore the batch first.`
          );
        }
        if (target.batch && !target.batch.isActive) {
          throw new ArchiveError(
            409,
            'PARENT_BATCH_INACTIVE',
            `Cannot restore ${student.fullName} while batch "${target.batch.name}" is inactive. Activate the batch first.`
          );
        }

        const restoredStatus =
          target.preArchiveStatus && target.preArchiveStatus !== StudentStatus.LEFT
            ? target.preArchiveStatus
            : StudentStatus.ACTIVE;

        await tx.studentBatchEnrollment.update({
          where: { id: target.id },
          data: {
            isArchived: false,
            status: restoredStatus,
            isActive: restoredStatus !== StudentStatus.INACTIVE,
            archivedAt: null,
            archiveSource: null,
            archiveReason: null,
            archivedByUserId: null,
            archivedByBranchId: null,
            archivedByBatchId: null,
            preArchiveStatus: null,
          },
        });

        previousArchiveSource = target.archiveSource;
        studentReference =
          target.studentReferenceSnapshot ||
          formatStudentReference({
            batchCode: target.batch?.code,
            batchName: target.batch?.name,
            branchName: target.branch?.name,
            rollNumber: target.rollNumber,
            studentCode: student.studentCode,
          });
      }

      const wasPortalActive = Boolean(student.preArchivePortalActive && student.userId);
      await syncStudentPrimaryProjectionTx(tx, student.id);
      if (wasPortalActive && student.userId) {
        await tx.student.update({
          where: { id: student.id },
          data: { preArchivePortalActive: null },
        });
        await restoreStudentPortalsTx(tx, [student.userId]);
      }
    } else {
      if (!student.isArchived) {
        if (student.status === StudentStatus.LEFT) {
          throw new ArchiveError(
            409,
            'STUDENT_WITHDRAWN',
            `${student.fullName} was formally withdrawn (LEFT) with cancelled fee ledgers and cannot be restored from Archive.`
          );
        }
        throw new ArchiveError(409, 'STUDENT_NOT_ARCHIVED', `${student.fullName} is already active.`);
      }

      if (student.branch && (student.branch.isArchived || !student.branch.isActive)) {
        throw new ArchiveError(
          409,
          'PARENT_BRANCH_ARCHIVED',
          `Cannot restore ${student.fullName} while branch "${student.branch.name}" is archived or inactive. Restore the branch first.`
        );
      }

      if (student.batch && (student.batch.isArchived || student.batch.deletedAt != null)) {
        throw new ArchiveError(
          409,
          'PARENT_BATCH_ARCHIVED',
          `Cannot restore ${student.fullName} while batch "${student.batch.name}" is archived or deleted. Restore the batch first.`
        );
      }

      if (student.batch && !student.batch.isActive) {
        throw new ArchiveError(
          409,
          'PARENT_BATCH_INACTIVE',
          `Cannot restore ${student.fullName} while batch "${student.batch.name}" is inactive. Activate the batch first.`
        );
      }

      const restoredStatus =
        student.preArchiveStatus && student.preArchiveStatus !== StudentStatus.LEFT
          ? student.preArchiveStatus
          : StudentStatus.ACTIVE;

      if (typeof tx.student.updateMany === 'function') {
        const cas = await tx.student.updateMany({
          where: { id: student.id, isArchived: true },
          data: {
            isArchived: false,
            status: restoredStatus,
            isActive: restoredStatus !== StudentStatus.INACTIVE,
            archivedAt: null,
            archiveSource: null,
            archiveReason: null,
            archivedByUserId: null,
            archivedByBranchId: null,
            archivedByBatchId: null,
            preArchiveStatus: null,
            preArchivePortalActive: null,
          },
        });
        if (cas.count === 0) {
          throw new ArchiveError(
            409,
            'STUDENT_RESTORE_CONFLICT',
            `${student.fullName} was already restored by another request.`
          );
        }
      } else {
        await tx.student.update({
          where: { id: student.id },
          data: {
            isArchived: false,
            status: restoredStatus,
            isActive: restoredStatus !== StudentStatus.INACTIVE,
            archivedAt: null,
            archiveSource: null,
            archiveReason: null,
            archivedByUserId: null,
            archivedByBranchId: null,
            archivedByBatchId: null,
            preArchiveStatus: null,
            preArchivePortalActive: null,
          },
        });
      }

      if (student.preArchivePortalActive && student.userId) {
        await restoreStudentPortalsTx(tx, [student.userId]);
      }
    }

    await recordAuditLog(
      {
        userId: actor.id,
        userName: actor.fullName,
        userRole: actor.roleType,
        branchId: student.branchId,
        action: 'STUDENT_RESTORED',
        entityType: 'Student',
        entityId: student.id,
        description: `Restored student ${student.fullName} (${studentReference}) to active enrollment. Eligible fee balances recalculated from preserved ledger without duplicating payments or receipts.`,
        metadata: {
          studentId: student.id,
          enrollmentId: enrollmentId ?? null,
          studentCode: student.studentCode,
          studentReference,
          previousArchiveSource,
          restoredAt: now.toISOString(),
        },
        ipAddress: actor.ipAddress,
      },
      tx
    );

    const restored = await tx.student.findUnique({ where: { id: student.id } });
    return {
      restored: true,
      student: restored,
      studentReference,
    };
  });
}
