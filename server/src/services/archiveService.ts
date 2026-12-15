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

/**
 * Classifies a fee assignment for active dashboard and reporting totals:
 * - ACTIVE: contributes to expected, pending, and overdue dues.
 * - WITHDRAWN_SETTLED: permanently withdrawn (LEFT) or CANCELLED within an active branch & batch;
 *   contributes settled paidAmount to expected totals and zero to pending/overdue.
 * - ARCHIVED_EXCLUDED: belongs to an archived branch, archived/deleted batch, or archived student;
 *   excluded from all active expected, pending, and overdue totals while FeePayment rows stay preserved.
 */
export function classifyFeeAssignmentForActiveMetrics(assignment: {
  status: FeeStatus;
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
  studentIds: string[]
) {
  const uniqueIds = Array.from(new Set(studentIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  if (typeof tx.paymentLink?.updateMany === 'function') {
    await tx.paymentLink.updateMany({
      where: { studentId: { in: uniqueIds }, status: PaymentLinkStatus.ACTIVE },
      data: { status: PaymentLinkStatus.REVOKED },
    });
  }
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

    // Cascade only currently non-archived, non-LEFT students in this branch.
    // Individually archived, batch-archived, or LEFT students retain their original archive status & reason.
    let cascadedStudentCount = 0;
    const studentPortalUserIds: string[] = [];
    const cascadedStudentIds: string[] = [];

    if (typeof tx.student?.findMany === 'function') {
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
    await revokeActivePaymentLinksForStudentsTx(tx, cascadedStudentIds);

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

    if (typeof tx.student?.findMany === 'function') {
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

    if (typeof tx.student?.findMany === 'function') {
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
    await revokeActivePaymentLinksForStudentsTx(tx, cascadedStudentIds);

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

    if (typeof tx.student?.findMany === 'function') {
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
  reason?: string;
  actor: ArchiveActor;
}) {
  const client = params.prisma ?? defaultPrisma;
  const { studentId, actor } = params;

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
          select: { remainingAmount: true, paidAmount: true, status: true },
        },
        payments: {
          where: { status: { in: [PaymentRecordStatus.VERIFIED, PaymentRecordStatus.REFUNDED] } },
          select: { id: true, amount: true },
        },
        receipts: { select: { id: true } },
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

    if (student.isArchived) {
      throw new ArchiveError(
        409,
        'ALREADY_ARCHIVED',
        `${student.fullName} is already archived.`
      );
    }

    if (student.status === StudentStatus.LEFT) {
      throw new ArchiveError(
        409,
        'ALREADY_WITHDRAWN',
        `${student.fullName} has already been withdrawn (LEFT); historical records are preserved.`
      );
    }

    const portalActive = Boolean(student.userId && student.user?.isActive !== false);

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

    const preservedPaidAmount = student.feeAssignments.reduce(
      (sum, fa) => sum + Number(fa.paidAmount),
      0
    );
    const excludedOutstandingAmount = student.feeAssignments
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
          preservedPaymentCount: student.payments.length,
          preservedReceiptCount: student.receipts.length,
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
        preservedPaymentCount: student.payments.length,
        preservedReceiptCount: student.receipts.length,
      },
    };
  });
}

export async function restoreArchivedStudentSafely(params: {
  prisma?: typeof defaultPrisma;
  studentId: string;
  actor: ArchiveActor;
}) {
  const client = params.prisma ?? defaultPrisma;
  const { studentId, actor } = params;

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
        action: 'STUDENT_RESTORED',
        entityType: 'Student',
        entityId: student.id,
        description: `Restored student ${student.fullName} (${studentReference}) to active enrollment. Eligible fee balances recalculated from preserved ledger without duplicating payments or receipts.`,
        metadata: {
          studentId: student.id,
          studentCode: student.studentCode,
          studentReference,
          previousArchiveSource: student.archiveSource,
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
