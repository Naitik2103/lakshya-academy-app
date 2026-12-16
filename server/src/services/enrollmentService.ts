import {
  FeeFrequency,
  FeeType,
  NotificationType,
  PaymentMethod,
  PaymentRecordStatus,
  Prisma,
  RoleType,
  StudentStatus,
  StudentType,
} from '@prisma/client';
import { prisma as defaultPrisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { amountToIndianWords } from '../utils/numberToWords.js';
import { formatStudentReference } from '../utils/studentReference.js';
import {
  normalizeRollNumber,
  resolveStudentFullName,
  validateRequiredAdmissionDate,
  validateRequiredRollNumber,
} from '../utils/studentValidation.js';
import {
  hasEnrollmentModel,
  isBatchOperational,
  isBranchOperational,
  isEnrollmentInArchivedScope,
  isEnrollmentOperational,
  pickPrimaryEnrollment,
  syncStudentPrimaryProjectionTx,
  type EnrollmentOperationalLike,
} from './archiveService.js';
import { recordAuditLog } from './auditLog.js';
import { normalizeEmailAddress } from './emailOtpService.js';
import { computeFeeLedger, recalculateAssignmentTx, roundMoney } from './feeCalculator.js';
import { notifyStudentAndParents } from './notificationService.js';
import { hasPendingOnboardingWelcome } from './onboardingService.js';
import { nextReceiptNumber } from './sequenceService.js';

export class EnrollmentError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'EnrollmentError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface EnrollmentActor {
  id: string;
  fullName: string;
  roleType: RoleType;
  branchId: string | null;
  ipAddress?: string;
}

export {
  hasEnrollmentModel,
  isEnrollmentOperational,
  isEnrollmentInArchivedScope,
  pickPrimaryEnrollment,
  syncStudentPrimaryProjectionTx,
  type EnrollmentOperationalLike,
};

export async function createInitialEnrollmentForStudentTx(
  tx: Prisma.TransactionClient,
  params: {
    studentId: string;
    studentCode: string;
    branchId: string;
    branchName?: string | null;
    batchId: string;
    batchCode?: string | null;
    batchName?: string | null;
    academicYearId?: string | null;
    courseId?: string | null;
    classId?: string | null;
    rollNumber?: string | null;
    admissionDate: Date;
    totalCourseFees: number;
    discount: number;
    feeFrequency?: FeeFrequency;
    status?: StudentStatus;
    isActive?: boolean;
  }
) {
  if (!hasEnrollmentModel(tx)) {
    return null;
  }

  const studentReferenceSnapshot = formatStudentReference({
    batchCode: params.batchCode,
    batchName: params.batchName,
    branchName: params.branchName,
    rollNumber: params.rollNumber,
    studentCode: params.studentCode,
  });

  const existing = await tx.studentBatchEnrollment.findFirst({
    where: { studentId: params.studentId, batchId: params.batchId },
  });
  if (existing) {
    return existing;
  }

  return tx.studentBatchEnrollment.create({
    data: {
      studentId: params.studentId,
      branchId: params.branchId,
      batchId: params.batchId,
      academicYearId: params.academicYearId ?? null,
      courseId: params.courseId ?? null,
      classId: params.classId ?? null,
      rollNumber: params.rollNumber ?? null,
      studentReferenceSnapshot,
      admissionDate: params.admissionDate,
      totalCourseFees: params.totalCourseFees,
      discount: params.discount,
      feeFrequency: params.feeFrequency ?? FeeFrequency.QUARTERLY,
      status: params.status ?? StudentStatus.ACTIVE,
      isActive: params.isActive ?? (params.status ?? StudentStatus.ACTIVE) === StudentStatus.ACTIVE,
      isPrimary: true,
    },
  });
}

export interface StudentMatchEnrollmentSummary {
  id: string;
  batchId: string;
  batchName: string;
  batchCode: string;
  branchId: string;
  branchName: string;
  academicYearName: string | null;
  rollNumber: string | null;
  studentReference: string;
  admissionDate: Date;
  status: StudentStatus;
  isActive: boolean;
  isArchived: boolean;
  isOperational: boolean;
}

export interface StudentMatchItem {
  id: string;
  studentCode: string;
  fullName: string;
  firstName: string | null;
  fatherName: string | null;
  surname: string | null;
  mobile: string;
  alternateMobile: string | null;
  email: string | null;
  branchId: string;
  branchName: string;
  currentBatchId: string;
  currentBatchName: string;
  currentBatchCode: string;
  currentRollNumber: string | null;
  status: StudentStatus;
  isActive: boolean;
  isArchived: boolean;
  alreadyEnrolledInTargetBatch: boolean;
  targetBatchEnrollmentStatus: string | null;
  matchReasons: string[];
  recommendedAction: 'BLOCK_DUPLICATE_BATCH' | 'PROMOTE_OR_ENROLL' | 'ENROLL_NEW_BATCH' | 'SEPARATE_SIBLING_ALLOWED';
  enrollments: StudentMatchEnrollmentSummary[];
}

export async function findMatchingStudentsForAdmission(params: {
  prisma?: typeof defaultPrisma;
  actor: EnrollmentActor;
  studentCode?: string;
  mobile?: string;
  alternateMobile?: string;
  email?: string;
  firstName?: string;
  fatherName?: string;
  surname?: string;
  fullName?: string;
  dob?: string;
  targetBatchId?: string;
}): Promise<StudentMatchItem[]> {
  const client = params.prisma ?? defaultPrisma;

  const cleanCode = params.studentCode?.trim().toUpperCase() || '';
  const cleanMobile = params.mobile?.trim() || '';
  const cleanAltMobile = params.alternateMobile?.trim() || '';
  const cleanEmail = params.email?.trim() ? normalizeEmailAddress(params.email.trim()) || '' : '';
  const resolvedName = resolveStudentFullName({
    firstName: params.firstName,
    fatherName: params.fatherName,
    surname: params.surname,
    fullName: params.fullName,
  });
  const cleanFirst = params.firstName?.trim() || '';
  const cleanSurname = params.surname?.trim() || '';

  const orClauses: Prisma.StudentWhereInput[] = [];
  if (cleanCode) {
    orClauses.push({ studentCode: { equals: cleanCode, mode: 'insensitive' } });
  }
  if (cleanMobile.length >= 6) {
    orClauses.push({ mobile: cleanMobile });
    orClauses.push({ alternateMobile: cleanMobile });
  }
  if (cleanAltMobile.length >= 6) {
    orClauses.push({ mobile: cleanAltMobile });
    orClauses.push({ alternateMobile: cleanAltMobile });
  }
  if (cleanEmail) {
    orClauses.push({ email: { equals: cleanEmail, mode: 'insensitive' } });
  }
  if (resolvedName && resolvedName.trim().length >= 3) {
    orClauses.push({ fullName: { equals: resolvedName.trim(), mode: 'insensitive' } });
  }
  if (cleanFirst.length >= 2 && cleanSurname.length >= 2) {
    orClauses.push({
      AND: [
        { firstName: { equals: cleanFirst, mode: 'insensitive' } },
        { surname: { equals: cleanSurname, mode: 'insensitive' } },
      ],
    });
  }

  if (orClauses.length === 0) {
    return [];
  }

  const branchScopeWhere: Prisma.StudentWhereInput =
    params.actor.roleType === RoleType.SUPER_ADMIN || !params.actor.branchId
      ? {}
      : {
          OR: [
            { branchId: params.actor.branchId },
            ...(hasEnrollmentModel(client)
              ? [{ enrollments: { some: { branchId: params.actor.branchId } } }]
              : []),
          ],
        };

  const where: Prisma.StudentWhereInput =
    Object.keys(branchScopeWhere).length > 0
      ? { AND: [branchScopeWhere, { OR: orClauses }] }
      : { OR: orClauses };

  const candidates = await client.student.findMany({
    where,
    take: 15,
    orderBy: [{ createdAt: 'desc' }],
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
      academicYear: { select: { id: true, name: true } },
      ...(hasEnrollmentModel(client)
        ? {
            enrollments: {
              orderBy: [{ admissionDate: 'desc' }, { createdAt: 'desc' }],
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
                academicYear: { select: { id: true, name: true } },
              },
            },
          }
        : {}),
    },
  });

  const parsedTargetDob = params.dob?.trim() ? new Date(params.dob.trim()) : null;
  const targetDobKey =
    parsedTargetDob && !Number.isNaN(parsedTargetDob.getTime())
      ? parsedTargetDob.toISOString().slice(0, 10)
      : null;

  return candidates.map((st) => {
    const matchReasons: string[] = [];
    if (cleanCode && st.studentCode.toUpperCase() === cleanCode) {
      matchReasons.push('STUDENT_CODE_MATCH');
    }
    if (
      cleanMobile &&
      (st.mobile === cleanMobile || (st.alternateMobile && st.alternateMobile === cleanMobile))
    ) {
      matchReasons.push('MOBILE_MATCH');
    }
    if (
      cleanAltMobile &&
      (st.mobile === cleanAltMobile || (st.alternateMobile && st.alternateMobile === cleanAltMobile))
    ) {
      matchReasons.push('ALTERNATE_MOBILE_MATCH');
    }
    if (cleanEmail && st.email && st.email.trim().toLowerCase() === cleanEmail.toLowerCase()) {
      matchReasons.push('EMAIL_MATCH');
    }
    if (resolvedName && st.fullName.trim().toLowerCase() === resolvedName.trim().toLowerCase()) {
      matchReasons.push('NAME_MATCH');
    } else if (
      cleanFirst &&
      cleanSurname &&
      st.firstName?.trim().toLowerCase() === cleanFirst.toLowerCase() &&
      st.surname?.trim().toLowerCase() === cleanSurname.toLowerCase()
    ) {
      matchReasons.push('NAME_MATCH');
    }
    if (targetDobKey && st.dob && new Date(st.dob).toISOString().slice(0, 10) === targetDobKey) {
      matchReasons.push('DOB_MATCH');
    }

    const rawEnrollments = ((st as { enrollments?: Array<Record<string, unknown>> }).enrollments ??
      []) as Array<{
      id: string;
      branchId: string;
      batchId: string;
      rollNumber: string | null;
      studentReferenceSnapshot?: string | null;
      admissionDate: Date;
      status: StudentStatus;
      isActive: boolean;
      isArchived: boolean;
      branch: { id: string; name: string; code: string; isActive?: boolean; isArchived?: boolean };
      batch: {
        id: string;
        code: string;
        name: string;
        isActive?: boolean;
        isArchived?: boolean;
        deletedAt?: Date | null;
      };
      academicYear?: { id: string; name: string } | null;
    }>;

    const enrollments: StudentMatchEnrollmentSummary[] =
      rawEnrollments.length > 0
        ? rawEnrollments.map((enr) => {
            const operational = isEnrollmentOperational(enr);
            return {
              id: enr.id,
              batchId: enr.batchId,
              batchName: enr.batch.name,
              batchCode: enr.batch.code,
              branchId: enr.branchId,
              branchName: enr.branch.name,
              academicYearName: enr.academicYear?.name ?? null,
              rollNumber: enr.rollNumber,
              studentReference:
                enr.studentReferenceSnapshot ||
                formatStudentReference({
                  batchCode: enr.batch.code,
                  batchName: enr.batch.name,
                  branchName: enr.branch.name,
                  rollNumber: enr.rollNumber,
                  studentCode: st.studentCode,
                }),
              admissionDate: enr.admissionDate,
              status: enr.status,
              isActive: enr.isActive,
              isArchived: enr.isArchived || isEnrollmentInArchivedScope(enr),
              isOperational: operational,
            };
          })
        : [
            {
              id: `legacy_${st.id}`,
              batchId: st.batchId,
              batchName: st.batch.name,
              batchCode: st.batch.code,
              branchId: st.branchId,
              branchName: st.branch.name,
              academicYearName: st.academicYear?.name ?? null,
              rollNumber: st.rollNumber,
              studentReference: formatStudentReference({
                batchCode: st.batch.code,
                batchName: st.batch.name,
                branchName: st.branch.name,
                rollNumber: st.rollNumber,
                studentCode: st.studentCode,
              }),
              admissionDate: st.admissionDate,
              status: st.status,
              isActive: st.isActive,
              isArchived: st.isArchived || isEnrollmentInArchivedScope(st),
              isOperational: isEnrollmentOperational(st),
            },
          ];

    const targetEnrollment = params.targetBatchId
      ? enrollments.find((e) => e.batchId === params.targetBatchId)
      : undefined;
    const alreadyEnrolledInTargetBatch = Boolean(targetEnrollment);
    const targetBatchEnrollmentStatus = targetEnrollment
      ? targetEnrollment.isArchived
        ? 'ARCHIVED'
        : targetEnrollment.status
      : null;

    const hasOperationalActive = enrollments.some((e) => e.isOperational && e.status === StudentStatus.ACTIVE);
    const sameNameOrCode =
      matchReasons.includes('STUDENT_CODE_MATCH') || matchReasons.includes('NAME_MATCH');

    const recommendedAction: StudentMatchItem['recommendedAction'] = alreadyEnrolledInTargetBatch
      ? 'BLOCK_DUPLICATE_BATCH'
      : sameNameOrCode && hasOperationalActive
        ? 'PROMOTE_OR_ENROLL'
        : sameNameOrCode
          ? 'ENROLL_NEW_BATCH'
          : 'SEPARATE_SIBLING_ALLOWED';

    return {
      id: st.id,
      studentCode: st.studentCode,
      fullName: st.fullName,
      firstName: st.firstName,
      fatherName: st.fatherName,
      surname: st.surname,
      mobile: st.mobile,
      alternateMobile: st.alternateMobile,
      email: st.email,
      branchId: st.branchId,
      branchName: st.branch.name,
      currentBatchId: st.batchId,
      currentBatchName: st.batch.name,
      currentBatchCode: st.batch.code,
      currentRollNumber: st.rollNumber,
      status: st.status,
      isActive: st.isActive,
      isArchived: st.isArchived,
      alreadyEnrolledInTargetBatch,
      targetBatchEnrollmentStatus,
      matchReasons,
      recommendedAction,
      enrollments,
    };
  });
}

export interface EnrollExistingStudentInput {
  prisma?: typeof defaultPrisma;
  studentId: string;
  targetBatchId: string;
  rollNumber: string;
  admissionDate?: string;
  totalCourseFees: number;
  discount?: number;
  feeFrequency?: FeeFrequency;
  dueDate?: string;
  studentType?: StudentType;
  mode?: 'ENROLL_NEW_BATCH' | 'PROMOTE' | 'TRANSFER';
  closePreviousEnrollmentId?: string;
  reason?: string;
  enforceCapacity?: boolean;
  initialPayment?: {
    amount: number;
    paymentMethod: PaymentMethod;
    referenceNumber?: string;
    notes?: string;
  };
  actor: EnrollmentActor;
}

export async function enrollExistingStudentInTx(
  tx: Prisma.TransactionClient,
  input: Omit<EnrollExistingStudentInput, 'prisma'>
) {
  const normalizedRoll = normalizeRollNumber(input.rollNumber);
  const rollErr = validateRequiredRollNumber(input.rollNumber, 'Roll Number');
  if (rollErr || !normalizedRoll) {
    throw new EnrollmentError(400, 'INVALID_ROLL_NUMBER', rollErr || 'Roll Number is required');
  }

  let parsedAdmissionDate = new Date();
  if (input.admissionDate) {
    const dateCheck = validateRequiredAdmissionDate(input.admissionDate);
    if (dateCheck.error || !dateCheck.date) {
      throw new EnrollmentError(400, 'INVALID_ADMISSION_DATE', dateCheck.error || 'Invalid admission date');
    }
    parsedAdmissionDate = dateCheck.date;
  }

  const mode = input.mode ?? 'ENROLL_NEW_BATCH';
  const discount = Number(input.discount ?? 0);
  const totalCourseFees = Number(input.totalCourseFees ?? 0);
  if (!Number.isFinite(totalCourseFees) || totalCourseFees < 0) {
    throw new EnrollmentError(400, 'INVALID_FEE', 'Total course fees must be zero or greater');
  }
  if (!Number.isFinite(discount) || discount < 0 || discount > totalCourseFees) {
    throw new EnrollmentError(400, 'INVALID_DISCOUNT', 'Discount must be between 0 and total course fees');
  }

  const dueDate = input.dueDate
    ? new Date(input.dueDate)
    : new Date(parsedAdmissionDate.getTime() + 15 * 24 * 60 * 60 * 1000);
  const now = new Date();

  const [student, targetBatch] = await Promise.all([
      tx.student.findUnique({
        where: { id: input.studentId },
        include: {
          branch: { select: { id: true, name: true, code: true } },
          batch: { select: { id: true, name: true, code: true } },
          user: { select: { id: true, isActive: true } },
          ...(hasEnrollmentModel(tx)
            ? {
                enrollments: {
                  orderBy: [{ admissionDate: 'desc' }, { createdAt: 'desc' }],
                  include: {
                    branch: { select: { id: true, name: true, code: true } },
                    batch: { select: { id: true, name: true, code: true } },
                  },
                },
              }
            : {}),
        },
      }),
      tx.batch.findUnique({
        where: { id: input.targetBatchId },
        include: {
          branch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true } },
          academicYear: { select: { id: true, name: true } },
        },
      }),
    ]);

    if (!student) {
      throw new EnrollmentError(404, 'STUDENT_NOT_FOUND', 'Existing student not found');
    }
    if (!targetBatch) {
      throw new EnrollmentError(404, 'BATCH_NOT_FOUND', 'Target batch not found');
    }

    if (targetBatch.deletedAt || targetBatch.isArchived || targetBatch.isActive === false) {
      throw new EnrollmentError(
        409,
        'TARGET_BATCH_UNAVAILABLE',
        'Cannot enroll student into an archived, deleted, or inactive batch. Restore or activate the batch first.'
      );
    }
    if (targetBatch.branch && !isBranchOperational(targetBatch.branch)) {
      throw new EnrollmentError(
        409,
        'TARGET_BRANCH_UNAVAILABLE',
        'Cannot enroll student into an archived or inactive branch. Restore the branch first.'
      );
    }

    // Strict RBAC & branch isolation:
    // - SUPER_ADMIN can enroll/promote within or across branches.
    // - BRANCH_ADMIN and branch-scoped STAFF can operate ONLY when BOTH target batch
    //   AND student's authorized branch match actor.branchId.
    if (
      input.actor.roleType !== RoleType.SUPER_ADMIN &&
      input.actor.branchId
    ) {
      if (targetBatch.branchId !== input.actor.branchId) {
        throw new EnrollmentError(
          403,
          'CROSS_BRANCH_FORBIDDEN',
          'Access denied: cannot enroll or transfer a student into a batch from another branch.'
        );
      }
      const studentEnrollments = ((student as { enrollments?: Array<{ branchId: string }> }).enrollments ?? []);
      const studentTouchesActorBranch =
        student.branchId === input.actor.branchId ||
        studentEnrollments.some((e) => e.branchId === input.actor.branchId);
      if (!studentTouchesActorBranch) {
        throw new EnrollmentError(
          403,
          'CROSS_BRANCH_FORBIDDEN',
          'Access denied: cannot enroll or promote a student belonging to another branch.'
        );
      }
    }

    if (!hasEnrollmentModel(tx)) {
      throw new EnrollmentError(
        500,
        'ENROLLMENT_MODEL_UNAVAILABLE',
        'StudentBatchEnrollment model is not available in this database client.'
      );
    }

    const existingBatchEnrollment = await tx.studentBatchEnrollment.findFirst({
      where: {
        studentId: student.id,
        batchId: targetBatch.id,
      },
      include: {
        batch: { select: { name: true, code: true } },
      },
    });
    if (existingBatchEnrollment) {
      const stateLabel = existingBatchEnrollment.isArchived
        ? 'archived'
        : existingBatchEnrollment.status === StudentStatus.LEFT
          ? 'withdrawn (LEFT)'
          : existingBatchEnrollment.status.toLowerCase();
      throw new EnrollmentError(
        409,
        'DUPLICATE_BATCH_ENROLLMENT',
        `${student.fullName} (${student.studentCode}) already has an enrollment record (${stateLabel}) in "${targetBatch.name}". Duplicate admission in the same batch is not allowed.`
      );
    }

    const duplicateRoll = await tx.studentBatchEnrollment.findFirst({
      where: {
        branchId: targetBatch.branchId,
        batchId: targetBatch.id,
        rollNumber: { equals: normalizedRoll, mode: 'insensitive' },
      },
      include: {
        student: { select: { studentCode: true, fullName: true } },
      },
    });
    if (duplicateRoll) {
      throw new EnrollmentError(
        409,
        'DUPLICATE_ROLL_NUMBER',
        `Roll Number ${normalizedRoll} is already assigned in batch ${targetBatch.name} (${duplicateRoll.student.fullName} • ${duplicateRoll.student.studentCode}).`
      );
    }

    if (input.enforceCapacity) {
      const activeEnrollmentCount = await tx.studentBatchEnrollment.count({
        where: {
          batchId: targetBatch.id,
          isArchived: false,
          isActive: true,
          status: { not: StudentStatus.LEFT },
        },
      });
      if (activeEnrollmentCount >= targetBatch.capacity) {
        throw new EnrollmentError(
          400,
          'BATCH_CAPACITY_EXCEEDED',
          `Batch ${targetBatch.name} has reached its capacity (${targetBatch.capacity}).`
        );
      }
    }

    // Close source enrollment when explicitly promoting or transferring from it,
    // or auto-resolve the active operational non-target enrollment when omitted.
    let promotedFromEnrollmentId: string | null = null;
    let sourceBatchSummary: { id: string; code: string; name: string; rollNumber: string | null } | null = null;

    if (mode === 'PROMOTE' || mode === 'TRANSFER') {
      const sourceEnrollment = input.closePreviousEnrollmentId
        ? await tx.studentBatchEnrollment.findFirst({
            where: {
              id: input.closePreviousEnrollmentId,
              studentId: student.id,
            },
            include: {
              batch: { select: { id: true, code: true, name: true } },
            },
          })
        : await tx.studentBatchEnrollment.findFirst({
            where: {
              studentId: student.id,
              batchId: { not: targetBatch.id },
              isArchived: false,
              isActive: true,
              status: StudentStatus.ACTIVE,
            },
            orderBy: [{ isPrimary: 'desc' }, { admissionDate: 'desc' }, { createdAt: 'desc' }],
            include: {
              batch: { select: { id: true, code: true, name: true } },
            },
          });

      if (input.closePreviousEnrollmentId && !sourceEnrollment) {
        throw new EnrollmentError(404, 'SOURCE_ENROLLMENT_NOT_FOUND', 'Source enrollment not found for promotion.');
      }

      if (sourceEnrollment) {
        if (
          input.actor.roleType !== RoleType.SUPER_ADMIN &&
          input.actor.branchId &&
          sourceEnrollment.branchId !== input.actor.branchId
        ) {
          throw new EnrollmentError(
            403,
            'CROSS_BRANCH_FORBIDDEN',
            'Access denied: cannot promote a student from an enrollment outside your branch.'
          );
        }

        promotedFromEnrollmentId = sourceEnrollment.id;
        sourceBatchSummary = {
          id: sourceEnrollment.batch.id,
          code: sourceEnrollment.batch.code,
          name: sourceEnrollment.batch.name,
          rollNumber: sourceEnrollment.rollNumber,
        };

        if (!sourceEnrollment.isArchived && sourceEnrollment.status !== StudentStatus.LEFT) {
          await tx.studentBatchEnrollment.update({
            where: { id: sourceEnrollment.id },
            data: {
              status: StudentStatus.COMPLETED,
              isActive: false,
              isPrimary: false,
              completedAt: now,
            },
          });
        }
      }
    }

    const studentReferenceSnapshot = formatStudentReference({
      batchCode: targetBatch.code,
      batchName: targetBatch.name,
      branchName: targetBatch.branch.name,
      rollNumber: normalizedRoll,
      studentCode: student.studentCode,
    });

    const newEnrollment = await tx.studentBatchEnrollment.create({
      data: {
        studentId: student.id,
        branchId: targetBatch.branchId,
        batchId: targetBatch.id,
        academicYearId: targetBatch.academicYearId ?? null,
        courseId: targetBatch.courseId ?? null,
        classId: targetBatch.classId ?? null,
        rollNumber: normalizedRoll,
        studentReferenceSnapshot,
        admissionDate: parsedAdmissionDate,
        totalCourseFees,
        discount,
        feeFrequency: input.feeFrequency ?? student.feeFrequency ?? FeeFrequency.QUARTERLY,
        status: StudentStatus.ACTIVE,
        isActive: true,
        isPrimary: true,
        promotedFromEnrollmentId,
      },
      include: {
        branch: { select: { id: true, name: true, code: true } },
        batch: { select: { id: true, code: true, name: true, timing: true } },
        academicYear: { select: { id: true, name: true } },
      },
    });

    // Preserve permanent studentCode & personal details; only update optional studentType if passed.
    if (input.studentType && input.studentType !== student.studentType) {
      await tx.student.update({
        where: { id: student.id },
        data: { studentType: input.studentType },
      });
    }

    // Create fresh independent fee assignment attached strictly to newEnrollment.id
    const ledger = computeFeeLedger({
      baseAmount: totalCourseFees,
      additionalCharges: 0,
      discountAmount: discount,
      verifiedPaymentsTotal: 0,
      dueDate,
    });

    const feeAssignment = await tx.studentFeeAssignment.create({
      data: {
        studentId: student.id,
        enrollmentId: newEnrollment.id,
        academicYearId: targetBatch.academicYearId ?? null,
        title: targetBatch.academicYear?.name
          ? `${targetBatch.name} (${targetBatch.academicYear.name})`
          : targetBatch.name,
        feeType: FeeType.COURSE,
        frequency: input.feeFrequency ?? student.feeFrequency ?? FeeFrequency.QUARTERLY,
        baseAmount: totalCourseFees,
        discountAmount: discount,
        totalPayable: ledger.totalPayable,
        paidAmount: 0,
        remainingAmount: ledger.remainingAmount,
        status: ledger.status,
        dueDate,
      },
    });

    let initialReceipt = null;
    if (input.initialPayment && input.initialPayment.amount > 0) {
      if (input.initialPayment.amount > ledger.totalPayable) {
        throw new AppError(400, 'Initial payment cannot exceed total payable fees for this new enrollment');
      }
      const paymentDate = parsedAdmissionDate;
      const payment = await tx.feePayment.create({
        data: {
          studentId: student.id,
          enrollmentId: newEnrollment.id,
          feeAssignmentId: feeAssignment.id,
          branchId: targetBatch.branchId,
          amount: roundMoney(input.initialPayment.amount),
          paymentDate,
          paymentMethod: input.initialPayment.paymentMethod,
          referenceNumber:
            input.initialPayment.referenceNumber?.trim() ||
            `${input.initialPayment.paymentMethod === PaymentMethod.CASH ? 'CASH' : 'ONLINE'}-${Date.now()}`,
          status: PaymentRecordStatus.VERIFIED,
          notes: input.initialPayment.notes ?? `Initial payment for ${targetBatch.name}`,
          recordedByUserId: input.actor.id,
        },
      });

      const updatedLedger = await recalculateAssignmentTx(tx, feeAssignment.id);
      const receiptNumber = await nextReceiptNumber(tx, {
        branchId: targetBatch.branchId,
        academicYearId: targetBatch.academicYearId,
        paymentDate,
      });

      initialReceipt = await tx.receipt.create({
        data: {
          receiptNumber,
          feePaymentId: payment.id,
          studentId: student.id,
          enrollmentId: newEnrollment.id,
          branchId: targetBatch.branchId,
          studentName: student.fullName,
          studentCode: student.studentCode,
          className: '',
          courseName: '',
          batchName: targetBatch.name,
          rollNumberSnapshot: normalizedRoll,
          studentReferenceSnapshot,
          totalCourseFees: ledger.totalPayable,
          previouslyPaid: 0,
          amountPaid: roundMoney(input.initialPayment.amount),
          amountInWords: amountToIndianWords(input.initialPayment.amount),
          paymentMethod: input.initialPayment.paymentMethod,
          previousBalance: ledger.totalPayable,
          remainingBalance: Number(updatedLedger.remainingAmount),
          transactionRef: payment.referenceNumber,
          paymentDate,
          issuedBy: input.actor.fullName,
        },
      });
    }

    // Sync Student primary projection after new enrollment is inserted
    await syncStudentPrimaryProjectionTx(tx, student.id);

    // Ensure portal remains/becomes active if student has a provisioned User that completed onboarding
    if (student.userId) {
      const pendingOnboarding = await hasPendingOnboardingWelcome(student.userId, tx);
      if (!pendingOnboarding) {
        await tx.user.update({
          where: { id: student.userId },
          data: {
            isActive: true,
            branchId: targetBatch.branchId,
          },
        });
      }
    }

    const actionType =
      mode === 'PROMOTE'
        ? sourceBatchSummary && sourceBatchSummary.id !== targetBatch.id
          ? 'STUDENT_PROMOTED'
          : 'STUDENT_PROMOTED'
        : mode === 'TRANSFER'
          ? 'STUDENT_TRANSFERRED'
          : 'STUDENT_ENROLLED_NEW_BATCH';

    const description =
      mode === 'PROMOTE' && sourceBatchSummary
        ? `Promoted ${student.fullName} (${student.studentCode}) from ${sourceBatchSummary.name} (Roll ${sourceBatchSummary.rollNumber || 'N/A'}) to ${targetBatch.name} (Roll ${normalizedRoll}). Old fee ledger and payments preserved.${input.reason ? ` Note: ${input.reason}` : ''}`
        : mode === 'TRANSFER' && sourceBatchSummary
          ? `Transferred ${student.fullName} (${student.studentCode}) from ${sourceBatchSummary.name} (Roll ${sourceBatchSummary.rollNumber || 'N/A'}) to ${targetBatch.name} (Roll ${normalizedRoll}). Old ledger preserved.${input.reason ? ` Reason: ${input.reason}` : ''}`
          : `Enrolled existing student ${student.fullName} (${student.studentCode}) into ${targetBatch.name} with Roll ${normalizedRoll} (${studentReferenceSnapshot}) and independent fee ledger.`;

    await recordAuditLog(
      {
        userId: input.actor.id,
        userName: input.actor.fullName,
        userRole: input.actor.roleType,
        branchId: targetBatch.branchId,
        action: actionType,
        entityType: 'Student',
        entityId: student.id,
        description,
        metadata: {
          studentId: student.id,
          studentCode: student.studentCode,
          enrollmentId: newEnrollment.id,
          targetBatchId: targetBatch.id,
          targetBatchCode: targetBatch.code,
          targetBatchName: targetBatch.name,
          targetBranchId: targetBatch.branchId,
          newRollNumber: normalizedRoll,
          studentReference: studentReferenceSnapshot,
          totalPayable: ledger.totalPayable,
          promotedFromEnrollmentId,
          sourceBatch: sourceBatchSummary,
          mode,
        },
        ipAddress: input.actor.ipAddress,
      },
      tx
    );

    await notifyStudentAndParents(
      {
        studentId: student.id,
        type: NotificationType.ADMISSION_CONFIRMED,
        title:
          mode === 'PROMOTE'
            ? `Promoted to ${targetBatch.name} — ${student.fullName}`
            : `Enrolled in ${targetBatch.name} — ${student.fullName}`,
        message: `${student.fullName} (${student.studentCode}) enrolled in ${targetBatch.name} (Roll ${normalizedRoll}).`,
        includeAdmins: true,
      },
      tx
    );

    const refreshedStudent = await tx.student.findUnique({
      where: { id: student.id },
      include: {
        branch: true,
        batch: true,
      },
    });

    return {
      student: refreshedStudent,
      enrollment: newEnrollment,
      studentReference: studentReferenceSnapshot,
      feeAssignment,
      initialReceipt,
    };
}

export async function enrollExistingStudentSafely(input: EnrollExistingStudentInput) {
  const client = input.prisma ?? defaultPrisma;
  const { prisma: _ignored, ...txInput } = input;
  return client.$transaction((tx) => enrollExistingStudentInTx(tx, txInput));
}
