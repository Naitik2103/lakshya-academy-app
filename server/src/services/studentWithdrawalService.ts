import {
  FeeStatus,
  PaymentLinkStatus,
  PaymentRecordStatus,
  RoleType,
  StudentStatus,
} from '@prisma/client';
import { prisma as defaultPrisma } from '../config/prisma.js';
import {
  hasEnrollmentModel,
  isBranchOperational,
  syncStudentPrimaryProjectionTx,
} from './archiveService.js';
import { recordAuditLog } from './auditLog.js';
import { roundMoney } from './feeCalculator.js';
import { formatStudentReference } from '../utils/studentReference.js';

export class WithdrawalError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'WithdrawalError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface WithdrawStudentActor {
  id: string;
  fullName: string;
  roleType: RoleType;
  branchId: string | null;
  ipAddress?: string;
}

export interface WithdrawStudentResult {
  withdrawn: true;
  student: {
    id: string;
    studentCode: string;
    studentReference: string;
    rollNumber: string | null;
    fullName: string;
    batchId: string;
    branchId: string;
    status: StudentStatus;
    isActive: boolean;
    withdrawnAt: Date;
    withdrawnReason: string;
  };
  batch: {
    id: string;
    code: string;
    name: string;
  };
  financialSummary: {
    preservedPaidAmount: number;
    cancelledUnpaidAmount: number;
    cancelledAssignmentCount: number;
    preservedPaymentCount: number;
    preservedReceiptCount: number;
  };
}

/**
 * Safely withdraws a student from an active batch inside a single atomic transaction:
 * - Marks Student as LEFT (`isActive = false`) and stores timestamp/reason.
 * - Disables student portal login & revokes active sessions (if provisioned).
 * - Closes open FeeAssignments (`FeeStatus.CANCELLED`, `remainingAmount = 0`) without marking them PAID.
 * - Preserves all historical FeePayment and Receipt records, paid amounts, and dates untouched.
 * - Writes an auditable ActivityLog entry.
 */
export async function withdrawStudentFromBatch(params: {
  prisma?: typeof defaultPrisma;
  batchId: string;
  studentId: string;
  reason?: string;
  actor: WithdrawStudentActor;
}): Promise<WithdrawStudentResult> {
  const client = params.prisma ?? defaultPrisma;
  const { batchId, studentId, actor } = params;

  if (actor.roleType !== RoleType.SUPER_ADMIN && actor.roleType !== RoleType.BRANCH_ADMIN) {
    throw new WithdrawalError(
      403,
      'FORBIDDEN_ROLE',
      'Only Super Admins and authorized Branch Admins can withdraw students.'
    );
  }

  const cleanReason =
    params.reason?.trim() || 'Withdrawn from active batch by administrator';
  const now = new Date();

  return client.$transaction(async (tx) => {
    const batch = await tx.batch.findUnique({
      where: { id: batchId },
      include: {
        branch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true } },
      },
    });
    if (!batch || batch.deletedAt) {
      throw new WithdrawalError(
        batch?.deletedAt ? 409 : 404,
        batch?.deletedAt ? 'BATCH_DELETED' : 'BATCH_NOT_FOUND',
        batch?.deletedAt ? 'Cannot withdraw a student from a deleted batch.' : 'Batch not found.'
      );
    }
    if (batch.isArchived || !isBranchOperational(batch.branch)) {
      throw new WithdrawalError(
        409,
        'PARENT_ARCHIVED',
        batch.isArchived
          ? 'Cannot withdraw a student from an archived batch.'
          : 'Cannot withdraw a student from an archived or inactive branch.'
      );
    }

    if (
      actor.roleType !== RoleType.SUPER_ADMIN &&
      (!actor.branchId || batch.branchId !== actor.branchId)
    ) {
      throw new WithdrawalError(
        403,
        'CROSS_BRANCH_FORBIDDEN',
        'Access denied: cannot withdraw a student from a batch outside your branch.'
      );
    }

    const student = await tx.student.findUnique({
      where: { id: studentId },
      include: {
        branch: { select: { id: true, name: true } },
        batch: { select: { id: true, code: true, name: true } },
        feeAssignments: true,
        payments: {
          where: { status: { in: [PaymentRecordStatus.VERIFIED, PaymentRecordStatus.REFUNDED] } },
          select: { id: true, enrollmentId: true, amount: true },
        },
        receipts: {
          select: { id: true, enrollmentId: true, receiptNumber: true },
        },
      },
    });

    if (!student) {
      throw new WithdrawalError(404, 'STUDENT_NOT_FOUND', 'Student not found.');
    }

    let targetEnrollmentId: string | null = null;
    let enrollmentRollNumber: string | null = student.rollNumber;
    let shouldDisablePortal = Boolean(student.userId);

    if (hasEnrollmentModel(tx)) {
      const enrollment = await tx.studentBatchEnrollment.findFirst({
        where: { studentId: student.id, batchId: batch.id },
      });

      if (!enrollment) {
        throw new WithdrawalError(
          400,
          'STUDENT_NOT_IN_BATCH',
          `Student ${student.fullName} does not belong to batch "${batch.name}".`
        );
      }
      if (
        actor.roleType !== RoleType.SUPER_ADMIN &&
        (!actor.branchId || enrollment.branchId !== actor.branchId)
      ) {
        throw new WithdrawalError(
          403,
          'CROSS_BRANCH_FORBIDDEN',
          'Access denied: cannot withdraw a student outside your assigned branch.'
        );
      }
      if (enrollment.isArchived) {
        throw new WithdrawalError(
          409,
          'ALREADY_ARCHIVED',
          `${student.fullName} is currently archived in "${batch.name}".`
        );
      }
      if (
        enrollment.status === StudentStatus.LEFT ||
        (enrollment.isActive === false && enrollment.withdrawnAt != null)
      ) {
        throw new WithdrawalError(
          409,
          'ALREADY_WITHDRAWN',
          `${student.fullName} has already been withdrawn from "${batch.name}".`
        );
      }

      targetEnrollmentId = enrollment.id;
      enrollmentRollNumber = enrollment.rollNumber;

      if (typeof tx.studentBatchEnrollment.updateMany === 'function') {
        const cas = await tx.studentBatchEnrollment.updateMany({
          where: { id: enrollment.id, status: { not: StudentStatus.LEFT } },
          data: {
            status: StudentStatus.LEFT,
            isActive: false,
            withdrawnAt: now,
            withdrawnReason: cleanReason,
          },
        });
        if (cas.count === 0) {
          throw new WithdrawalError(
            409,
            'ALREADY_WITHDRAWN',
            `${student.fullName} has already been withdrawn from "${batch.name}".`
          );
        }
      } else {
        await tx.studentBatchEnrollment.update({
          where: { id: enrollment.id },
          data: {
            status: StudentStatus.LEFT,
            isActive: false,
            withdrawnAt: now,
            withdrawnReason: cleanReason,
          },
        });
      }

      const sync = await syncStudentPrimaryProjectionTx(tx, student.id);
      shouldDisablePortal = Boolean(student.userId && !sync?.anyOperationalNonLeft);
    } else {
      if (
        actor.roleType !== RoleType.SUPER_ADMIN &&
        (!actor.branchId || student.branchId !== actor.branchId)
      ) {
        throw new WithdrawalError(
          403,
          'CROSS_BRANCH_FORBIDDEN',
          'Access denied: cannot withdraw a student outside your assigned branch.'
        );
      }

      if (student.batchId !== batch.id) {
        throw new WithdrawalError(
          400,
          'STUDENT_NOT_IN_BATCH',
          `Student ${student.fullName} does not belong to batch "${batch.name}".`
        );
      }

      if ((student as { isArchived?: boolean | null }).isArchived) {
        throw new WithdrawalError(
          409,
          'ALREADY_ARCHIVED',
          `${student.fullName} is currently archived.`
        );
      }

      if (
        student.status === StudentStatus.LEFT ||
        (student.isActive === false && student.withdrawnAt != null)
      ) {
        throw new WithdrawalError(
          409,
          'ALREADY_WITHDRAWN',
          `${student.fullName} has already been withdrawn from "${batch.name}".`
        );
      }

      if (typeof tx.student.updateMany === 'function') {
        const cas = await tx.student.updateMany({
          where: {
            id: student.id,
            batchId: batch.id,
            status: { not: StudentStatus.LEFT },
          },
          data: {
            status: StudentStatus.LEFT,
            isActive: false,
            withdrawnAt: now,
            withdrawnReason: cleanReason,
          },
        });
        if (cas.count === 0) {
          throw new WithdrawalError(
            409,
            'ALREADY_WITHDRAWN',
            `${student.fullName} has already been withdrawn from "${batch.name}".`
          );
        }
      } else {
        await tx.student.update({
          where: { id: student.id },
          data: {
            status: StudentStatus.LEFT,
            isActive: false,
            withdrawnAt: now,
            withdrawnReason: cleanReason,
          },
        });
      }
    }

    if (shouldDisablePortal && student.userId) {
      await tx.user.update({
        where: { id: student.userId },
        data: { isActive: false },
      });
      if (typeof tx.userSession?.updateMany === 'function') {
        await tx.userSession.updateMany({
          where: { userId: student.userId, revokedAt: null },
          data: { revokedAt: now },
        });
      }
    }

    const relevantAssignments = targetEnrollmentId
      ? student.feeAssignments.filter(
          (fa) => fa.enrollmentId === targetEnrollmentId || (!fa.enrollmentId && student.batchId === batch.id)
        )
      : student.feeAssignments;
    const relevantPayments = targetEnrollmentId
      ? student.payments.filter((p) => p.enrollmentId === targetEnrollmentId || !p.enrollmentId)
      : student.payments;
    const relevantReceipts = targetEnrollmentId
      ? student.receipts.filter((r) => r.enrollmentId === targetEnrollmentId || !r.enrollmentId)
      : student.receipts;

    let preservedPaidAmount = 0;
    let cancelledUnpaidAmount = 0;
    let cancelledAssignmentCount = 0;
    const cancelledSnapshots: Array<{
      feeAssignmentId: string;
      title: string;
      previousStatus: FeeStatus;
      totalPayable: number;
      paidAmount: number;
      cancelledRemainingAmount: number;
    }> = [];

    for (const fa of relevantAssignments) {
      const paid = roundMoney(Number(fa.paidAmount));
      const remaining = roundMoney(Number(fa.remainingAmount));
      const payable = roundMoney(Number(fa.totalPayable));
      preservedPaidAmount = roundMoney(preservedPaidAmount + paid);

      if (
        fa.status !== FeeStatus.CANCELLED &&
        (remaining > 0 || (payable === 0 && paid === 0 && fa.status !== FeeStatus.PAID))
      ) {
        cancelledUnpaidAmount = roundMoney(cancelledUnpaidAmount + remaining);
        cancelledAssignmentCount += 1;
        cancelledSnapshots.push({
          feeAssignmentId: fa.id,
          title: fa.title,
          previousStatus: fa.status,
          totalPayable: payable,
          paidAmount: paid,
          cancelledRemainingAmount: remaining,
        });

        const closureNote = `[WITHDRAWN ${now.toISOString().slice(0, 10)}] Closed fee assignment. Cancelled unpaid balance: INR ${remaining.toLocaleString('en-IN')}. Preserved paid amount: INR ${paid.toLocaleString('en-IN')}. Reason: ${cleanReason}`;
        const updatedNotes = fa.notes?.trim()
          ? `${fa.notes.trim()} | ${closureNote}`
          : closureNote;

        await tx.studentFeeAssignment.update({
          where: { id: fa.id },
          data: {
            status: FeeStatus.CANCELLED,
            remainingAmount: 0,
            notes: updatedNotes,
          },
        });
      }
    }

    if (typeof tx.paymentLink?.updateMany === 'function') {
      const relevantAssignmentIds = relevantAssignments.map((fa) => fa.id);
      if (targetEnrollmentId && relevantAssignmentIds.length > 0) {
        await tx.paymentLink.updateMany({
          where: { feeAssignmentId: { in: relevantAssignmentIds }, status: PaymentLinkStatus.ACTIVE },
          data: { status: PaymentLinkStatus.REVOKED },
        });
      } else if (!targetEnrollmentId) {
        await tx.paymentLink.updateMany({
          where: { studentId: student.id, status: PaymentLinkStatus.ACTIVE },
          data: { status: PaymentLinkStatus.REVOKED },
        });
      }
    }

    const studentReference = formatStudentReference({
      batchCode: batch.code,
      batchName: batch.name,
      branchName: batch.branch?.name ?? student.branch?.name,
      rollNumber: enrollmentRollNumber,
      studentCode: student.studentCode,
    });

    await recordAuditLog(
      {
        userId: actor.id,
        userName: actor.fullName,
        userRole: actor.roleType,
        branchId: batch.branchId,
        action: 'STUDENT_WITHDRAWN',
        entityType: 'Student',
        entityId: student.id,
        description: `Withdrew ${student.fullName} (Roll ${enrollmentRollNumber || 'N/A'}, ${studentReference}) from batch ${batch.name} (${batch.code}). Cancelled unpaid dues: INR ${cancelledUnpaidAmount.toLocaleString('en-IN')}; preserved paid amount: INR ${preservedPaidAmount.toLocaleString('en-IN')}. Reason: ${cleanReason}`,
        metadata: {
          studentId: student.id,
          enrollmentId: targetEnrollmentId,
          studentCode: student.studentCode,
          studentReference,
          studentName: student.fullName,
          rollNumber: enrollmentRollNumber,
          batchId: batch.id,
          batchCode: batch.code,
          batchName: batch.name,
          branchId: batch.branchId,
          withdrawnByUserId: actor.id,
          withdrawnByName: actor.fullName,
          withdrawnByRole: actor.roleType,
          withdrawnAt: now.toISOString(),
          withdrawalReason: cleanReason,
          preservedPaidAmount,
          cancelledUnpaidAmount,
          cancelledAssignments: cancelledSnapshots,
          preservedPaymentCount: relevantPayments.length,
          preservedReceiptCount: relevantReceipts.length,
        },
        ipAddress: actor.ipAddress,
      },
      tx
    );

    return {
      withdrawn: true,
      enrollmentId: targetEnrollmentId,
      student: {
        id: student.id,
        studentCode: student.studentCode,
        studentReference,
        rollNumber: enrollmentRollNumber,
        fullName: student.fullName,
        batchId: batch.id,
        branchId: batch.branchId,
        status: StudentStatus.LEFT,
        isActive: false,
        withdrawnAt: now,
        withdrawnReason: cleanReason,
      },
      batch: {
        id: batch.id,
        code: batch.code,
        name: batch.name,
      },
      financialSummary: {
        preservedPaidAmount,
        cancelledUnpaidAmount,
        cancelledAssignmentCount,
        preservedPaymentCount: relevantPayments.length,
        preservedReceiptCount: relevantReceipts.length,
      },
    };
  });
}
