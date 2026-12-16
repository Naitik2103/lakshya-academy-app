import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import {
  ArchiveSource,
  FeeFrequency,
  FeeStatus,
  FeeType,
  Gender,
  NotificationType,
  PaymentMethod,
  PaymentRecordStatus,
  Prisma,
  RoleType,
  StudentStatus,
  StudentType,
} from '@prisma/client';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { canAccessStudent, requirePermission, requireRoles, resolveBranchFilter } from '../middleware/rbac.js';
import { AppError } from '../middleware/errorHandler.js';
import { validateBody } from '../middleware/validate.js';
import {
  ArchiveError,
  archiveStudentIndividually,
  classifyFeeAssignmentForActiveMetrics,
  hasEnrollmentModel,
  isBatchOperational,
  isBranchOperational,
  isEnrollmentInArchivedScope,
  isStudentInArchivedScope,
  restoreArchivedStudentSafely,
  syncStudentPrimaryProjectionTx,
} from '../services/archiveService.js';
import {
  createInitialEnrollmentForStudentTx,
  EnrollmentError,
  enrollExistingStudentSafely,
  findMatchingStudentsForAdmission,
} from '../services/enrollmentService.js';
import { recordAuditLog } from '../services/auditLog.js';
import {
  isEmailDeliveryConfigured,
  normalizeEmailAddress,
  sendStudentWelcomeEmail,
} from '../services/emailOtpService.js';
import { computeFeeLedger, recalculateAssignmentTx, roundMoney } from '../services/feeCalculator.js';
import { notifyStudentAndParents } from '../services/notificationService.js';
import {
  hasPendingOnboardingWelcome,
  markTemporaryPasswordRequiredTx,
  onboardingTempPasswordMarkerId,
} from '../services/onboardingService.js';
import { getAcademySettingsOrDefault } from '../services/pdfDesignSystem.js';
import { buildStudentProfilePdfBuffer } from '../services/reportPdf.js';
import { nextReceiptNumber, nextStudentCode } from '../services/sequenceService.js';
import {
  type BatchImportPreviewRow,
  buildBatchImportTemplateFile,
  buildValidationErrorReportCsv,
  commitBatchStudentImport,
  findDisallowedFinancialHeaders,
  type LockedBatchContext,
  previewBatchStudentImport,
  SpreadsheetValidationError,
} from '../services/studentImportService.js';
import { createRouter } from '../utils/createRouter.js';
import {
  formatStudentTypeLabel,
  manualPaymentMethodSchema,
  normalizeStudentTypeFilter,
} from '../utils/feeClassification.js';
import { amountToIndianWords } from '../utils/numberToWords.js';
import { generateTemporaryPassword } from '../utils/password.js';
import {
  buildStudentReferenceFromRelations,
  formatStudentReference,
  resolveReceiptStudentReference,
} from '../utils/studentReference.js';
import {
  buildStudentSearchWhere,
  matchesStudentDirectOrReference,
  summarizeStudentFeeAssignments,
} from '../utils/studentSearch.js';
import {
  normalizeRollNumber,
  resolveStudentFullName,
  validateOptionalMobile,
  validateOptionalName,
  validateOptionalRollNumber,
  validateRequiredAddress,
  validateRequiredAdmissionDate,
  validateRequiredDob,
  validateRequiredMobile,
  validateRequiredName,
  validateRequiredRollNumber,
} from '../utils/studentValidation.js';

const router = createRouter();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
      'application/msexcel',
      'application/x-msexcel',
      'text/csv',
      'application/csv',
      'text/plain',
      'application/octet-stream',
    ];
    const extOk = /\.(xlsx|xls|csv)$/i.test(file.originalname);
    if (allowed.includes(file.mimetype) || extOk) {
      cb(null, true);
      return;
    }
    cb(new Error('Only .xlsx, .xls, or .csv spreadsheet files are allowed'));
  },
});

function handleSpreadsheetUpload(req: Request, res: Response, next: NextFunction) {
  upload.single('file')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      res.status(400).json({ error: 'Uploaded file exceeds the 10 MB size limit.' });
      return;
    }
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Invalid spreadsheet upload.',
    });
  });
}

async function resolveLockedBatchForImport(req: Request, batchId: string): Promise<LockedBatchContext | null> {
  const batch = await prisma.batch.findUnique({
    where: { id: batchId },
    include: {
      branch: { select: { id: true, code: true, name: true, isActive: true, isArchived: true } },
      course: { select: { id: true, code: true, name: true, defaultFee: true } },
      academicClass: { select: { id: true, name: true, level: true } },
      academicYear: { select: { id: true, name: true } },
    },
  });
  if (!batch) {
    return null;
  }
  if (batch.deletedAt) {
    throw new SpreadsheetValidationError(
      'Cannot access or import students into a deleted batch. Restore the batch first.',
      409
    );
  }
  if (batch.branch && !isBranchOperational(batch.branch)) {
    throw new SpreadsheetValidationError(
      'Cannot access or import students into an archived or inactive branch.',
      409
    );
  }
  if (
    req.user!.roleType !== RoleType.SUPER_ADMIN &&
    req.user!.branchId &&
    batch.branchId !== req.user!.branchId
  ) {
    throw new SpreadsheetValidationError('Access denied to import students into this batch.', 403);
  }
  return batch;
}

const createStudentSchema = z
  .object({
    firstName: z.string().optional(),
    surname: z.string().optional(),
    lastName: z.string().optional(),
    fullName: z.string().optional(),
    fatherName: z.string().optional(),
    motherName: z.string().optional().nullable(),
    rollNumber: z.string({ required_error: 'Roll Number is required' }),
    dob: z.string({ required_error: 'Date of Birth (DOB) is required' }),
    gender: z.nativeEnum(Gender, {
      errorMap: () => ({ message: 'Gender is required (MALE, FEMALE, or OTHER)' }),
    }),
    mobile: z.string({ required_error: 'Mobile number is required' }),
    alternateMobile: z.string().optional().nullable(),
    email: z.string().email().optional().or(z.literal('')),
    avatarUrl: z.string().optional().nullable(),
    address: z.string({ required_error: 'Address is required' }),
    branchId: z.string().min(1).optional(),
    courseId: z.string().min(1).optional().nullable(),
    classId: z.string().min(1).optional().nullable(),
    batchId: z.string().min(1),
    studentType: z.nativeEnum(StudentType, {
      errorMap: () => ({ message: 'Student type (Hosteller or Travelling) is required' }),
    }),
    academicYearId: z.string().optional().nullable(),
    admissionDate: z.string().optional(),
    totalCourseFees: z.coerce.number().min(0),
    discount: z.coerce.number().min(0).default(0),
    feeFrequency: z.nativeEnum(FeeFrequency).default(FeeFrequency.QUARTERLY),
    status: z.nativeEnum(StudentStatus).default(StudentStatus.ACTIVE),
    parentName: z.string().min(2).optional(),
    parentMobile: z.string().min(8).optional(),
    parentEmail: z.string().email().optional().or(z.literal('')),
    parentRelation: z.string().default('Father'),
    dueDate: z.string().optional(),
    confirmSeparateStudent: z.boolean().optional(),
    initialPayment: z
      .object({
        amount: z.coerce.number().positive(),
        paymentMethod: manualPaymentMethodSchema,
        referenceNumber: z.string().optional(),
        notes: z.string().optional(),
      })
      .optional(),
  })
  .superRefine((data, ctx) => {
    const surnameVal = data.surname ?? data.lastName;
    const surnamePath = data.surname === undefined && data.lastName !== undefined ? 'lastName' : 'surname';
    const fnErr = validateRequiredName(data.firstName, 'Student Name');
    if (fnErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['firstName'], message: fnErr });
    const snErr = validateRequiredName(surnameVal, 'Surname');
    if (snErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [surnamePath], message: snErr });

    if (data.fatherName !== undefined) {
      const fatherErr = validateRequiredName(data.fatherName, "Father's Name");
      if (fatherErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fatherName'], message: fatherErr });
    } else if (!data.parentName?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fatherName'], message: "Father's Name is required" });
    }

    const motherErr = validateOptionalName(data.motherName, "Mother's name");
    if (motherErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['motherName'], message: motherErr });

    const rollErr = validateRequiredRollNumber(data.rollNumber, 'Roll Number');
    if (rollErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['rollNumber'], message: rollErr });

    const dobRes = validateRequiredDob(data.dob);
    if (dobRes.error) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['dob'], message: dobRes.error });

    if (data.admissionDate !== undefined) {
      const admRes = validateRequiredAdmissionDate(data.admissionDate);
      if (admRes.error) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['admissionDate'], message: admRes.error });
      }
    }

    const addrErr = validateRequiredAddress(data.address, 'Address');
    if (addrErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['address'], message: addrErr });

    const mobileErr = validateRequiredMobile(data.mobile, 'Mobile number');
    if (mobileErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['mobile'], message: mobileErr });

    const altMobileErr = validateOptionalMobile(data.alternateMobile, 'Alternate mobile number');
    if (altMobileErr) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['alternateMobile'], message: altMobileErr });
    }
  });

const updateStudentSchema = z
  .object({
    firstName: z.string().optional(),
    surname: z.string().optional().nullable(),
    lastName: z.string().optional().nullable(),
    fullName: z.string().optional(),
    fatherName: z.string().optional(),
    motherName: z.string().optional().nullable(),
    rollNumber: z.string().optional().nullable(),
    dob: z.string().optional().nullable(),
    gender: z.nativeEnum(Gender).optional(),
    mobile: z.string().optional(),
    alternateMobile: z.string().optional().nullable(),
    email: z.string().email().optional().or(z.literal('')).nullable(),
    address: z.string().optional().nullable(),
    courseId: z.string().min(1).optional(),
    classId: z.string().min(1).optional(),
    batchId: z.string().min(1).optional(),
    studentType: z.nativeEnum(StudentType).nullable().optional(),
    status: z.nativeEnum(StudentStatus).optional(),
    isActive: z.boolean().optional(),
    totalCourseFees: z.coerce.number().min(0).optional(),
    discount: z.coerce.number().min(0).optional(),
    feeFrequency: z.nativeEnum(FeeFrequency).optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .superRefine((data, ctx) => {
    const surnameVal = data.surname ?? data.lastName;
    if (data.firstName !== undefined) {
      const fnErr = validateRequiredName(data.firstName, 'Student Name');
      if (fnErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['firstName'], message: fnErr });
    }
    if (surnameVal !== undefined && surnameVal !== null && surnameVal.trim() !== '') {
      const snErr = validateRequiredName(surnameVal, 'Surname');
      if (snErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['surname'], message: snErr });
    }
    if (data.fullName !== undefined) {
      const fullErr = validateRequiredName(data.fullName, 'Full name');
      if (fullErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fullName'], message: fullErr });
    }
    if (data.fatherName !== undefined) {
      const fatherErr = validateRequiredName(data.fatherName, "Father's Name");
      if (fatherErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fatherName'], message: fatherErr });
    }
    if (data.motherName !== undefined) {
      const motherErr = validateOptionalName(data.motherName, "Mother's name");
      if (motherErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['motherName'], message: motherErr });
    }
    if (data.rollNumber !== undefined && data.rollNumber !== null) {
      const rollErr = validateOptionalRollNumber(data.rollNumber, 'Roll Number');
      if (rollErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['rollNumber'], message: rollErr });
    }
    if (data.dob !== undefined && data.dob !== null && data.dob !== '') {
      const dobRes = validateRequiredDob(data.dob);
      if (dobRes.error) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['dob'], message: dobRes.error });
    }
    if (data.address !== undefined && data.address !== null) {
      const addrErr = validateRequiredAddress(data.address, 'Address');
      if (addrErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['address'], message: addrErr });
    }
    if (data.mobile !== undefined) {
      const mobileErr = validateRequiredMobile(data.mobile, 'Mobile number');
      if (mobileErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['mobile'], message: mobileErr });
    }
    if (data.alternateMobile !== undefined) {
      const altErr = validateOptionalMobile(data.alternateMobile, 'Alternate mobile number');
      if (altErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['alternateMobile'], message: altErr });
    }
  });

const batchCommitSchema = z.object({
  importIdempotencyKey: z.string().min(4).max(120).optional(),
  rows: z
    .array(
      z.object({
        rowNumber: z.number().int().positive(),
        firstName: z.string().min(1),
        fatherName: z.string().min(1),
        surname: z.string().min(1),
        rollNumber: z.string().min(1),
        mobile: z.string().min(10),
        alternateMobile: z.string().optional(),
        dob: z.string().min(1),
        gender: z.nativeEnum(Gender),
        address: z.string().min(1),
        studentType: z.nativeEnum(StudentType),
        email: z.string().optional(),
        branchName: z.string().optional(),
        courseName: z.string().optional(),
        className: z.string().optional(),
        batchName: z.string().optional(),
        resolutionAction: z
          .enum(['NEW_STUDENT', 'ENROLL_EXISTING', 'CREATE_NEW_STUDENT', 'SKIP'])
          .optional(),
        existingStudentId: z.string().min(1).optional(),
      })
    )
    .min(1),
});

const checkMatchesSchema = z.object({
  studentCode: z.string().optional(),
  mobile: z.string().optional(),
  alternateMobile: z.string().optional(),
  email: z.string().optional(),
  firstName: z.string().optional(),
  fatherName: z.string().optional(),
  surname: z.string().optional(),
  fullName: z.string().optional(),
  dob: z.string().optional(),
  batchId: z.string().optional(),
});

const createEnrollmentSchema = z
  .object({
    batchId: z.string().min(1, 'Target batch is required').optional(),
    targetBatchId: z.string().min(1, 'Target batch is required').optional(),
    rollNumber: z.string({ required_error: 'Roll Number is required' }),
    admissionDate: z.string().optional(),
    totalCourseFees: z.coerce.number().min(0),
    discount: z.coerce.number().min(0).default(0),
    feeFrequency: z.nativeEnum(FeeFrequency).default(FeeFrequency.QUARTERLY),
    dueDate: z.string().optional(),
    studentType: z.nativeEnum(StudentType).optional(),
    mode: z.enum(['ENROLL_NEW_BATCH', 'PROMOTE', 'TRANSFER']).default('ENROLL_NEW_BATCH'),
    closePreviousEnrollmentId: z.string().optional(),
    reason: z.string().trim().max(500).optional(),
    initialPayment: z
      .object({
        amount: z.coerce.number().positive(),
        paymentMethod: manualPaymentMethodSchema,
        referenceNumber: z.string().optional(),
        notes: z.string().optional(),
      })
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.batchId && !data.targetBatchId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['batchId'],
        message: 'Target batch is required',
      });
    }
  });

const commitImportSchema = z.object({
  overwriteExisting: z.boolean().default(false),
  branchId: z.string().optional(),
  batchId: z.string().optional(),
  rows: z
    .array(
      z
        .object({
          rowNumber: z.number().int(),
          studentCode: z.string().optional(),
          firstName: z.string().optional(),
          surname: z.string().optional().nullable(),
          lastName: z.string().optional().nullable(),
          fullName: z.string().optional(),
          fatherName: z.string().optional(),
          motherName: z.string().optional(),
          rollNumber: z.string().optional(),
          dob: z.string().optional(),
          studentType: z.nativeEnum(StudentType).optional(),
          mobile: z.string({ required_error: 'Mobile number is required' }),
          alternateMobile: z.string().optional(),
          email: z.string().optional(),
          gender: z.nativeEnum(Gender).default(Gender.OTHER),
          address: z.string().optional(),
          courseCodeOrName: z.string().optional(),
          batchCodeOrName: z.string().optional(),
          status: z.nativeEnum(StudentStatus).default(StudentStatus.ACTIVE),
        })
        .superRefine((row, ctx) => {
          const surnameVal = row.surname ?? row.lastName;
          const hasSplitNames = row.firstName !== undefined || (surnameVal !== undefined && surnameVal !== null && surnameVal.trim() !== '');
          if (hasSplitNames) {
            if (row.firstName !== undefined) {
              const fnErr = validateRequiredName(row.firstName, 'Student Name');
              if (fnErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['firstName'], message: fnErr });
            }
            if (surnameVal !== undefined && surnameVal !== null && surnameVal.trim() !== '') {
              const snErr = validateRequiredName(surnameVal, 'Surname');
              if (snErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['surname'], message: snErr });
            }
          }
          if (!hasSplitNames || row.fullName !== undefined) {
            const fullErr = validateRequiredName(row.fullName, 'Full name');
            if (fullErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fullName'], message: fullErr });
          }
          const fatherErr = validateOptionalName(row.fatherName, "Father's name");
          if (fatherErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fatherName'], message: fatherErr });
          const motherErr = validateOptionalName(row.motherName, "Mother's name");
          if (motherErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['motherName'], message: motherErr });
          if (row.rollNumber !== undefined) {
            const rnErr = validateOptionalRollNumber(row.rollNumber, 'Roll Number');
            if (rnErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['rollNumber'], message: rnErr });
          }
          const mobileErr = validateRequiredMobile(row.mobile, 'Mobile number');
          if (mobileErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['mobile'], message: mobileErr });
          const altErr = validateOptionalMobile(row.alternateMobile, 'Alternate mobile number');
          if (altErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['alternateMobile'], message: altErr });
        })
    )
    .min(1),
});

interface ParsedImportRow {
  rowNumber: number;
  studentCode?: string;
  firstName?: string;
  surname?: string;
  fullName: string;
  fatherName: string;
  motherName?: string;
  rollNumber?: string;
  dob?: string;
  studentType?: StudentType;
  mobile: string;
  alternateMobile?: string;
  email?: string;
  gender: Gender;
  address?: string;
  courseCodeOrName?: string;
  batchCodeOrName?: string;
  status: StudentStatus;
  isValid: boolean;
  isDuplicate: boolean;
  duplicateReason?: string;
  errors: string[];
}

function normalizePhone(raw: unknown): string {
  return String(raw ?? '').replace(/[\s\-()]/g, '').trim();
}

function parseGender(raw: unknown): Gender {
  const val = String(raw ?? '').trim().toUpperCase();
  if (val === 'MALE' || val === 'M') return Gender.MALE;
  if (val === 'FEMALE' || val === 'F') return Gender.FEMALE;
  return Gender.OTHER;
}

function parseStudentStatus(raw: unknown): StudentStatus {
  const val = String(raw ?? '').trim().toUpperCase();
  if (val === 'INACTIVE') return StudentStatus.INACTIVE;
  if (val === 'COMPLETED') return StudentStatus.COMPLETED;
  if (val === 'LEFT') return StudentStatus.LEFT;
  return StudentStatus.ACTIVE;
}

router.get(
  '/',
  authenticate,
  requirePermission('canViewStudents'),
  async (req, res) => {
    const {
      search,
      branchId,
      courseId,
      batchId,
      studentType,
      status,
      admissionFrom,
      admissionTo,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      page = '1',
      limit = '20',
    } = req.query as Record<string, string | undefined>;

    const scopedBranchId = resolveBranchFilter(req.user!, branchId);
    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 20));

    const enrollmentSupported = hasEnrollmentModel(prisma);
    const andClauses: Record<string, unknown>[] = [];
    const where: Record<string, unknown> = {
      isArchived: false,
      branch: { isActive: true, isArchived: false },
      batch: { isArchived: false, deletedAt: null },
    };
    if (scopedBranchId) {
      if (enrollmentSupported) {
        andClauses.push({
          OR: [
            { branchId: scopedBranchId },
            {
              enrollments: {
                some: {
                  branchId: scopedBranchId,
                  isArchived: false,
                  branch: { isActive: true, isArchived: false },
                  batch: { isArchived: false, deletedAt: null },
                },
              },
            },
          ],
        });
      } else {
        where.branchId = scopedBranchId;
      }
    }
    if (courseId && courseId !== 'ALL') where.courseId = courseId;
    if (batchId && batchId !== 'ALL') {
      if (enrollmentSupported) {
        andClauses.push({
          OR: [
            { batchId },
            { enrollments: { some: { batchId, isArchived: false } } },
          ],
        });
      } else {
        where.batchId = batchId;
      }
    }
    const parsedStudentType = normalizeStudentTypeFilter(studentType);
    if (parsedStudentType !== undefined) where.studentType = parsedStudentType;

    if (req.user!.roleType === RoleType.TEACHER && !req.user!.permissions.canViewStudents) {
      if (enrollmentSupported) {
        andClauses.push({
          OR: [
            { batchId: { in: req.user!.assignedBatchIds } },
            { enrollments: { some: { batchId: { in: req.user!.assignedBatchIds }, isArchived: false } } },
          ],
        });
      } else {
        where.batchId = { in: req.user!.assignedBatchIds };
      }
    }

    if (admissionFrom || admissionTo) {
      const dateRange: { gte?: Date; lte?: Date } = {};
      if (admissionFrom) dateRange.gte = new Date(admissionFrom);
      if (admissionTo) {
        const end = new Date(admissionTo);
        end.setHours(23, 59, 59, 999);
        dateRange.lte = end;
      }
      where.admissionDate = dateRange;
    }

    const searchSpec = buildStudentSearchWhere(search);
    if (searchSpec.where?.OR) {
      andClauses.push({ OR: searchSpec.where.OR as unknown[] });
    }

    const isFeeStatusFilter = Boolean(
      status &&
        status !== 'ALL' &&
        status !== 'ACTIVE' &&
        status !== 'INACTIVE' &&
        status !== 'COMPLETED' &&
        status !== 'LEFT'
    );
    if (status && status !== 'ALL') {
      if (status === 'ACTIVE' || status === 'INACTIVE' || status === 'COMPLETED' || status === 'LEFT') {
        where.status = status;
        if (status === 'ACTIVE') {
          where.isActive = true;
        }
      } else if (enrollmentSupported) {
        andClauses.push({
          feeAssignments: {
            some: {
              status,
              OR: [
                {
                  enrollment: {
                    isArchived: false,
                    isActive: true,
                    status: { not: StudentStatus.LEFT },
                    ...(scopedBranchId ? { branchId: scopedBranchId } : {}),
                    ...(batchId && batchId !== 'ALL' ? { batchId } : {}),
                    branch: { isActive: true, isArchived: false },
                    batch: { isArchived: false, deletedAt: null },
                  },
                },
                {
                  enrollmentId: null,
                  ...(scopedBranchId ? { student: { branchId: scopedBranchId } } : {}),
                },
              ],
            },
          },
        });
        where.status = { not: StudentStatus.LEFT };
      } else {
        where.feeAssignments = { some: { status } };
        where.status = { not: StudentStatus.LEFT };
      }
    }

    if (andClauses.length > 0) {
      where.AND = andClauses;
    }

    const orderDir = sortOrder === 'asc' ? 'asc' : 'desc';
    const orderBy =
      sortBy === 'name'
        ? { fullName: orderDir as 'asc' | 'desc' }
        : sortBy === 'admissionDate'
        ? { admissionDate: orderDir as 'asc' | 'desc' }
        : { createdAt: orderDir as 'asc' | 'desc' };

    const fetchAllForPostProcess =
      sortBy === 'outstandingAmount' || searchSpec.needsReferencePostFilter || isFeeStatusFilter;

    const [rawTotal, students] = await Promise.all([
      prisma.student.count({ where }),
      prisma.student.findMany({
        where,
        skip: fetchAllForPostProcess ? undefined : (pageNum - 1) * limitNum,
        take: fetchAllForPostProcess ? undefined : limitNum,
        orderBy,
        include: {
          branch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true } },
          course: { select: { id: true, name: true } },
          academicClass: { select: { id: true, name: true } },
          batch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true, deletedAt: true } },
          parents: { include: { parent: true } },
          enrollments: {
            orderBy: [{ isPrimary: 'desc' }, { admissionDate: 'desc' }],
            include: {
              branch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true } },
              batch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true, deletedAt: true } },
            },
          },
          feeAssignments: {
            select: {
              id: true,
              enrollmentId: true,
              totalPayable: true,
              paidAmount: true,
              remainingAmount: true,
              status: true,
              dueDate: true,
              enrollment: {
                select: {
                  id: true,
                  branchId: true,
                  batchId: true,
                  isArchived: true,
                  isActive: true,
                  status: true,
                  branch: { select: { isActive: true, isArchived: true } },
                  batch: { select: { isActive: true, isArchived: true, deletedAt: true } },
                },
              },
            },
          },
        },
      }),
    ]);

    const operationalStudents = students.filter((s) => !isStudentInArchivedScope(s));
    const filteredOutCount = students.length - operationalStudents.length;

    let mapped = operationalStudents
      .filter((s) => {
        if (!scopedBranchId) return true;
        const enrollmentsList = s.enrollments ?? [];
        if (enrollmentsList.length === 0) return s.branchId === scopedBranchId;
        return (
          enrollmentsList.some(
            (e) => e.branchId === scopedBranchId && !isEnrollmentInArchivedScope(e)
          ) || s.branchId === scopedBranchId
        );
      })
      .map((s) => {
        const enrollmentsList = s.enrollments ?? [];

        const scopedEnrollment =
          batchId && batchId !== 'ALL'
            ? enrollmentsList.find((e) => e.batchId === batchId && !isEnrollmentInArchivedScope(e))
            : scopedBranchId
              ? enrollmentsList.find(
                  (e) => e.branchId === scopedBranchId && !isEnrollmentInArchivedScope(e)
                ) ?? enrollmentsList.find((e) => !isEnrollmentInArchivedScope(e))
              : enrollmentsList.find((e) => !isEnrollmentInArchivedScope(e));

        const activeAssignments = s.feeAssignments.filter((fa) => {
          if (classifyFeeAssignmentForActiveMetrics({ ...fa, student: s }) !== 'ACTIVE') {
            return false;
          }
          if (batchId && batchId !== 'ALL' && scopedEnrollment) {
            return !fa.enrollmentId || fa.enrollmentId === scopedEnrollment.id;
          }
          if (scopedBranchId) {
            return fa.enrollment
              ? fa.enrollment.branchId === scopedBranchId
              : s.branchId === scopedBranchId;
          }
          return true;
        });
        const summarized = summarizeStudentFeeAssignments(activeAssignments);

        const displayBatch = scopedEnrollment?.batch ?? s.batch;
        const displayBranch = scopedEnrollment?.branch ?? s.branch;
        const displayRoll = scopedEnrollment ? scopedEnrollment.rollNumber : s.rollNumber;

        return {
          ...s,
          rollNumber: displayRoll,
          batch: displayBatch,
          branch: displayBranch,
          activeEnrollmentsCount: enrollmentsList.filter(
            (e) => !isEnrollmentInArchivedScope(e) && e.status === StudentStatus.ACTIVE
          ).length,
          totalEnrollmentsCount: enrollmentsList.length,
          studentReference:
            scopedEnrollment?.studentReferenceSnapshot ||
            buildStudentReferenceFromRelations({
              rollNumber: displayRoll,
              studentCode: s.studentCode,
              batch: displayBatch,
              branch: displayBranch,
            }),
          feeSummary: {
            totalFees: summarized.totalPayable,
            paidFees: summarized.paidAmount,
            pendingFees: summarized.remainingAmount,
            status: summarized.status,
          },
          _matchingFeeStatuses: new Set(activeAssignments.map((fa) => fa.status)),
        };
      });

    let feeFilteredOutCount = 0;
    if (isFeeStatusFilter && status) {
      const beforeFeeFilter = mapped.length;
      mapped = mapped.filter((st) => st._matchingFeeStatuses.has(status as FeeStatus));
      feeFilteredOutCount = beforeFeeFilter - mapped.length;
    }

    if (searchSpec.needsReferencePostFilter) {
      mapped = mapped.filter((st) => matchesStudentDirectOrReference(st, searchSpec.trimmed));
    }

    if (sortBy === 'outstandingAmount') {
      mapped.sort((a, b) =>
        orderDir === 'asc'
          ? a.feeSummary.pendingFees - b.feeSummary.pendingFees
          : b.feeSummary.pendingFees - a.feeSummary.pendingFees
      );
    }

    const total =
      searchSpec.needsReferencePostFilter || filteredOutCount > 0 || feeFilteredOutCount > 0
        ? mapped.length
        : rawTotal;
    if (fetchAllForPostProcess) {
      mapped = mapped.slice((pageNum - 1) * limitNum, pageNum * limitNum);
    }
    const sanitized = mapped.map(({ _matchingFeeStatuses: _omit, ...rest }) => rest);

    res.json({
      data: sanitized,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  }
);

router.get(
  '/batches/:batchId/import/template',
  authenticate,
  requirePermission('canImportExcel'),
  async (req, res) => {
    try {
      const batchId = String(req.params.batchId);
      const batch = await resolveLockedBatchForImport(req, batchId);
      if (!batch) {
        res.status(404).json({ error: 'Selected batch not found' });
        return;
      }

      const rawFormat = String(req.query.format || 'xlsx').trim().toLowerCase();
      const format =
        rawFormat === 'csv'
          ? 'csv'
          : rawFormat === 'csv-instructions'
          ? 'csv-instructions'
          : 'xlsx';

      const file = buildBatchImportTemplateFile({ batch, format });
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      res.setHeader('Content-Type', file.contentType);
      res.send(file.buffer);
    } catch (err) {
      if (err instanceof SpreadsheetValidationError) {
        res.status(err.statusCode).json({ error: err.message, ...err.details });
        return;
      }
      throw err;
    }
  }
);

router.post(
  '/batches/:batchId/import/preview',
  authenticate,
  requirePermission('canImportExcel'),
  handleSpreadsheetUpload,
  async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Please select a .xlsx, .xls, or .csv spreadsheet file' });
      return;
    }

    try {
      const batchId = String(req.params.batchId);
      const batch = await resolveLockedBatchForImport(req, batchId);
      if (!batch) {
        res.status(404).json({ error: 'Selected batch not found' });
        return;
      }

      const preview = await previewBatchStudentImport({
        prisma,
        batch,
        actor: {
          id: req.user!.id,
          roleType: req.user!.roleType,
          branchId: req.user!.branchId,
        },
        file: {
          buffer: req.file.buffer,
          originalname: req.file.originalname,
          mimetype: req.file.mimetype,
        },
      });
      res.json(preview);
    } catch (err) {
      if (err instanceof SpreadsheetValidationError) {
        res.status(err.statusCode).json({ error: err.message, ...err.details });
        return;
      }
      throw err;
    }
  }
);

router.post(
  '/batches/:batchId/import/errors-report',
  authenticate,
  requirePermission('canImportExcel'),
  async (req, res) => {
    try {
      const batchId = String(req.params.batchId);
      const batch = await resolveLockedBatchForImport(req, batchId);
      if (!batch) {
        res.status(404).json({ error: 'Selected batch not found' });
        return;
      }

      const rows = Array.isArray(req.body?.rows) ? (req.body.rows as BatchImportPreviewRow[]) : [];
      const report = buildValidationErrorReportCsv({
        batchName: batch.name,
        batchCode: batch.code,
        rows,
      });
      res.setHeader('Content-Disposition', `attachment; filename="${report.filename}"`);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.send(report.buffer);
    } catch (err) {
      if (err instanceof SpreadsheetValidationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      throw err;
    }
  }
);

router.post(
  '/batches/:batchId/import/commit',
  authenticate,
  requirePermission('canImportExcel'),
  validateBody(batchCommitSchema),
  async (req, res) => {
    try {
      const batchId = String(req.params.batchId);
      const batch = await resolveLockedBatchForImport(req, batchId);
      if (!batch) {
        res.status(404).json({ error: 'Selected batch not found' });
        return;
      }

      const body = req.body as z.infer<typeof batchCommitSchema>;
      const result = await commitBatchStudentImport({
        prisma,
        batch,
        rows: body.rows,
        importIdempotencyKey: body.importIdempotencyKey,
        actor: {
          id: req.user!.id,
          fullName: req.user!.fullName,
          roleType: req.user!.roleType,
          branchId: req.user!.branchId,
          ipAddress: req.ip,
        },
      });
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof SpreadsheetValidationError) {
        res.status(err.statusCode).json({ error: err.message, ...err.details });
        return;
      }
      throw err;
    }
  }
);

router.get(
  '/import/template',
  authenticate,
  requirePermission('canImportExcel'),
  async (req, res) => {
    const requestedBatchId = typeof req.query.batchId === 'string' ? req.query.batchId : undefined;
    const rawFormat = String(req.query.format || 'xlsx').trim().toLowerCase();
    const format =
      rawFormat === 'csv'
        ? 'csv'
        : rawFormat === 'csv-instructions'
        ? 'csv-instructions'
        : 'xlsx';

    const scopedBranchId = resolveBranchFilter(req.user!, undefined);
    const batch = requestedBatchId
      ? await resolveLockedBatchForImport(req, requestedBatchId)
      : await prisma.batch.findFirst({
          where: {
            ...(scopedBranchId ? { branchId: scopedBranchId } : {}),
            isActive: true,
            isArchived: false,
            deletedAt: null,
            branch: { isActive: true, isArchived: false },
          },
          include: {
            branch: { select: { id: true, code: true, name: true } },
            course: { select: { id: true, code: true, name: true, defaultFee: true } },
            academicClass: { select: { id: true, name: true, level: true } },
            academicYear: { select: { id: true, name: true } },
          },
        });

    const file = buildBatchImportTemplateFile({ batch, format });
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Content-Type', file.contentType);
    res.send(file.buffer);
  }
);

router.post(
  '/import/preview',
  authenticate,
  requirePermission('canImportExcel'),
  handleSpreadsheetUpload,
  async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Please upload a .xlsx, .xls, or .csv spreadsheet file' });
      return;
    }

    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const dataSheetName =
      wb.SheetNames.find((n) => /^students?\s*(data|template)?$/i.test(n.trim())) ||
      wb.SheetNames.find((n) => n.trim().toLowerCase() !== 'instructions') ||
      wb.SheetNames[0];
    const firstSheet = wb.Sheets[dataSheetName];
    const headerMatrix = XLSX.utils.sheet_to_json<unknown[]>(firstSheet, { header: 1, defval: '' });
    const firstHeaderRow = (headerMatrix.find((r) => Array.isArray(r) && r.some((c) => String(c ?? '').trim() !== '')) || [])
      .map((h) => String(h ?? '').trim());
    const disallowedFinancialHeaders = findDisallowedFinancialHeaders(firstHeaderRow);
    if (disallowedFinancialHeaders.length > 0) {
      res.status(400).json({
        error: `Unsupported financial column(s) found (${disallowedFinancialHeaders.join(', ')}). Bulk student import uses the 11-column admission template without fee or payment fields; open Batch Details → Import Students from Excel / CSV, and configure fees later in Fees Management.`,
      });
      return;
    }

    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: '' });

    if (!rawRows.length) {
      res.status(400).json({ error: 'Uploaded spreadsheet is empty' });
      return;
    }

    if (rawRows.length > 2000) {
      res.status(400).json({ error: 'Maximum 2,000 rows allowed per import batch' });
      return;
    }

    const [existingStudents, courses, batches] = await Promise.all([
      prisma.student.findMany({
        select: { id: true, studentCode: true, mobile: true, fullName: true },
      }),
      prisma.course.findMany({ select: { id: true, code: true, name: true, defaultFee: true } }),
      prisma.batch.findMany({ select: { id: true, code: true, name: true } }),
    ]);

    const existingMobiles = new Set(existingStudents.map((s) => s.mobile.trim()));
    const existingCodes = new Set(existingStudents.map((s) => s.studentCode.toUpperCase()));
    const seenMobilesInFile = new Set<string>();
    const seenCodesInFile = new Set<string>();

    const parsedRows: ParsedImportRow[] = rawRows.map((r, idx) => {
      const rowNumber = idx + 2;
      const errors: string[] = [];
      const studentCode = String(r['Student ID'] || r['studentCode'] || '').trim().toUpperCase() || undefined;
      const rawFirstName = r['Student Name'] ?? r['First Name'] ?? r['firstName'];
      const rawSurname = r['Surname'] ?? r['surname'] ?? r['Last Name'] ?? r['lastName'];
      const rawFullName = String(r['Full Name'] || r['fullName'] || r['Name'] || '').trim();
      const firstNameStr = rawFirstName !== undefined ? String(rawFirstName).trim() : '';
      const surnameStr = rawSurname !== undefined ? String(rawSurname).trim() : '';
      const fullName =
        firstNameStr || surnameStr
          ? [firstNameStr, surnameStr].filter(Boolean).join(' ')
          : rawFullName;
      const rawFather = String(r["Father's Name"] || r['Father Name'] || r['fatherName'] || '');
      const fatherName = rawFather.trim();
      const rawMother = String(r["Mother's Name"] || r['Mother Name'] || r['motherName'] || '');
      const motherName = rawMother.trim() || undefined;
      const rawRoll = r['Roll Number'] ?? r['Roll No'] ?? r['rollNumber'];
      const rollNumber = normalizeRollNumber(rawRoll) || undefined;
      const rawDob = r['Date of Birth (DOB)'] ?? r['Date of Birth'] ?? r['DOB'] ?? r['dob'];
      const dobCheck = rawDob !== undefined && String(rawDob).trim() !== '' ? validateRequiredDob(rawDob) : null;
      const rawType = String(r['Student Type'] ?? r['studentType'] ?? '').trim().toUpperCase();
      const studentType =
        rawType === StudentType.HOSTELLER
          ? StudentType.HOSTELLER
          : rawType === StudentType.TRAVELLING
          ? StudentType.TRAVELLING
          : undefined;

      const rawMobileVal = r['Mobile Number'] ?? r['Mobile'] ?? r['mobile'];
      const mobile = rawMobileVal === undefined || rawMobileVal === null ? '' : String(rawMobileVal);
      const rawAltVal = r['Alternate Mobile Number'] ?? r['Alternate Mobile'] ?? r['alternateMobile'];
      const alternateMobile =
        rawAltVal === undefined || rawAltVal === null || rawAltVal === '' ? undefined : String(rawAltVal);
      const email = String(r['Email'] || r['email'] || '').trim() || undefined;
      const address = String(r['Address'] || r['address'] || '').trim() || undefined;
      const courseCodeOrName = String(r['Course'] || r['course'] || '').trim() || undefined;
      const batchCodeOrName = String(r['Batch'] || r['batch'] || '').trim() || undefined;

      if (rawFirstName !== undefined && firstNameStr) {
        const fnErr = validateRequiredName(firstNameStr, 'Student Name');
        if (fnErr) errors.push(fnErr);
      }
      if (rawSurname !== undefined && surnameStr) {
        const snErr = validateRequiredName(surnameStr, 'Surname');
        if (snErr) errors.push(snErr);
      }
      const fullNameErr = validateRequiredName(fullName, 'Full name');
      if (fullNameErr) errors.push(fullNameErr);
      if (rawFather !== '') {
        const fatherErr = validateOptionalName(rawFather, "Father's name");
        if (fatherErr) errors.push(fatherErr);
      }
      if (rawMother !== '') {
        const motherErr = validateOptionalName(rawMother, "Mother's name");
        if (motherErr) errors.push(motherErr);
      }
      if (rawRoll !== undefined && String(rawRoll).trim() !== '') {
        const rollErr = validateOptionalRollNumber(rawRoll, 'Roll Number');
        if (rollErr) errors.push(rollErr);
      }
      if (dobCheck?.error) errors.push(dobCheck.error);
      if (rawType && !studentType) {
        errors.push(`Invalid Student Type "${rawType}" (allowed: HOSTELLER, TRAVELLING)`);
      }

      const mobileErr = validateRequiredMobile(mobile, 'Mobile number');
      if (mobileErr) errors.push(mobileErr);
      const altErr = validateOptionalMobile(alternateMobile, 'Alternate mobile number');
      if (altErr) errors.push(altErr);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Invalid email format');

      if (courseCodeOrName) {
        const matchedCourse = courses.find(
          (c) =>
            c.code.toLowerCase() === courseCodeOrName.toLowerCase() ||
            c.name.toLowerCase() === courseCodeOrName.toLowerCase()
        );
        if (!matchedCourse) errors.push(`Unknown Course "${courseCodeOrName}"`);
      }

      if (batchCodeOrName) {
        const matchedBatch = batches.find(
          (b) =>
            b.code.toLowerCase() === batchCodeOrName.toLowerCase() ||
            b.name.toLowerCase() === batchCodeOrName.toLowerCase()
        );
        if (!matchedBatch) errors.push(`Unknown Batch "${batchCodeOrName}"`);
      }

      let isDuplicate = false;
      let duplicateReason: string | undefined;

      if (mobile && seenMobilesInFile.has(mobile)) {
        isDuplicate = true;
        duplicateReason = 'Duplicate mobile within uploaded spreadsheet';
        errors.push(duplicateReason);
      } else if (mobile && existingMobiles.has(mobile)) {
        isDuplicate = true;
        duplicateReason = 'Student with this mobile number already exists in database';
      }

      if (studentCode && seenCodesInFile.has(studentCode)) {
        isDuplicate = true;
        duplicateReason = 'Duplicate Student ID within uploaded spreadsheet';
        errors.push(duplicateReason);
      } else if (studentCode && existingCodes.has(studentCode)) {
        isDuplicate = true;
        duplicateReason = `Student ID ${studentCode} already exists in database`;
      }

      if (mobile) seenMobilesInFile.add(mobile);
      if (studentCode) seenCodesInFile.add(studentCode);

      return {
        rowNumber,
        studentCode,
        firstName: firstNameStr || undefined,
        surname: surnameStr || undefined,
        fullName,
        fatherName,
        motherName,
        rollNumber,
        dob: dobCheck?.isoDate,
        studentType,
        mobile,
        alternateMobile,
        email,
        gender: parseGender(r['Gender'] || r['gender']),
        address,
        courseCodeOrName,
        batchCodeOrName,
        status: parseStudentStatus(r['Status'] || r['status']),
        isValid: errors.length === 0,
        isDuplicate,
        duplicateReason,
        errors,
      };
    });

    const validCount = parsedRows.filter((r) => r.isValid && !r.isDuplicate).length;
    const duplicateCount = parsedRows.filter((r) => r.isDuplicate).length;
    const invalidCount = parsedRows.filter((r) => !r.isValid).length;

    res.json({
      totalRows: parsedRows.length,
      validCount,
      duplicateCount,
      invalidCount,
      rows: parsedRows,
    });
  }
);

router.post(
  '/import/commit',
  authenticate,
  requirePermission('canImportExcel'),
  (req, res, next) => {
    const rawRows = Array.isArray(req.body?.rows) ? (req.body.rows as Record<string, unknown>[]) : [];
    const legacyFinancialKeys = ['totalCourseFees', 'approvedDiscount', 'discount', 'initialPaymentReceived', 'paymentMode'];
    const hasFinancialFields = rawRows.some((r) =>
      r && typeof r === 'object' && legacyFinancialKeys.some((k) => k in r && r[k] !== undefined && r[k] !== '' && r[k] !== null)
    );
    if (hasFinancialFields) {
      res.status(400).json({
        error: 'Financial and payment fields are not supported in bulk student imports. Use Batch Details → Import Students from Excel / CSV with the 11-column template, and configure fees later in Fees Management.',
      });
      return;
    }
    next();
  },
  validateBody(commitImportSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof commitImportSchema>;
    const defaultYear = await prisma.academicYear.findFirst({ where: { isCurrent: true } });
    const scopedBranchId =
      req.user!.roleType === RoleType.BRANCH_ADMIN || (req.user!.roleType === RoleType.STAFF && req.user!.branchId)
        ? req.user!.branchId!
        : body.branchId || (await prisma.branch.findFirst({ where: { isActive: true } }))?.id;

    if (!scopedBranchId) {
      res.status(400).json({ error: 'Active Branch is required before importing' });
      return;
    }

    const [courses, batches, defaultBatch] = await Promise.all([
      prisma.course.findMany(),
      prisma.batch.findMany({ where: { branchId: scopedBranchId, deletedAt: null } }),
      prisma.batch.findFirst({ where: { branchId: scopedBranchId, isArchived: false, deletedAt: null } }),
    ]);

    if (!defaultBatch) {
      res.status(400).json({ error: 'At least one active batch must exist in this branch before importing' });
      return;
    }

    let importedCount = 0;
    let updatedCount = 0;
    const rejectedRows: Array<{ rowNumber: number; fullName: string; mobile: string; reason: string }> = [];

    for (const row of body.rows) {
      const resolvedRowName = resolveStudentFullName(row)!;
      try {
        const matchedBatch = row.batchCodeOrName
          ? batches.find(
              (b) =>
                b.code.toLowerCase() === row.batchCodeOrName!.toLowerCase() ||
                b.name.toLowerCase() === row.batchCodeOrName!.toLowerCase()
            ) ?? defaultBatch
          : defaultBatch;

        const matchedCourse = row.courseCodeOrName
          ? courses.find(
              (c) =>
                c.code.toLowerCase() === row.courseCodeOrName!.toLowerCase() ||
                c.name.toLowerCase() === row.courseCodeOrName!.toLowerCase()
            )
          : matchedBatch.courseId
            ? courses.find((c) => c.id === matchedBatch.courseId)
            : undefined;

        const courseId = matchedCourse?.id ?? matchedBatch.courseId ?? null;
        const classId = matchedBatch.classId ?? null;
        const academicYearId = matchedBatch.academicYearId ?? defaultYear?.id ?? null;
        const defaultCourseFee = Number(matchedBatch.defaultFee ?? matchedCourse?.defaultFee ?? 0);

        const existingStudent = await prisma.student.findFirst({
          where: {
            OR: [
              ...(row.studentCode ? [{ studentCode: row.studentCode }] : []),
              { mobile: row.mobile },
            ],
          },
        });

        if (existingStudent && !body.overwriteExisting) {
          rejectedRows.push({
            rowNumber: row.rowNumber,
            fullName: resolvedRowName,
            mobile: row.mobile,
            reason: `Duplicate student (${existingStudent.studentCode}) skipped without overwrite confirmation`,
          });
          continue;
        }

        if (existingStudent && body.overwriteExisting) {
          await prisma.student.update({
            where: { id: existingStudent.id },
            data: {
              fullName: resolvedRowName,
              fatherName: row.fatherName?.trim() || existingStudent.fatherName,
              motherName: row.motherName?.trim() || existingStudent.motherName,
              alternateMobile: row.alternateMobile || existingStudent.alternateMobile,
              email: row.email || existingStudent.email,
              address: row.address ?? existingStudent.address,
              gender: row.gender,
              status: row.status,
              isActive: row.status === StudentStatus.ACTIVE,
            },
          });
          updatedCount++;
          continue;
        }

        await prisma.$transaction(async (tx) => {
          const studentCode =
            row.studentCode || (await nextStudentCode(tx, { branchId: scopedBranchId }));
          const normalizedRowEmail = row.email ? normalizeEmailAddress(row.email) : null;

          const st = await tx.student.create({
            data: {
              studentCode,
              rollNumber: row.rollNumber ? normalizeRollNumber(row.rollNumber) : null,
              userId: null,
              firstName: row.firstName?.trim() || null,
              fullName: resolvedRowName,
              fatherName: row.fatherName?.trim() || null,
              surname: (row.surname ?? row.lastName)?.trim() || null,
              motherName: row.motherName?.trim() || null,
              dob: row.dob ? validateRequiredDob(row.dob).date ?? null : null,
              mobile: row.mobile,
              alternateMobile: row.alternateMobile || null,
              email: normalizedRowEmail,
              gender: row.gender,
              address: row.address || null,
              branchId: scopedBranchId,
              courseId,
              classId,
              batchId: matchedBatch.id,
              studentType: row.studentType ?? null,
              academicYearId,
              admissionDate: new Date(),
              totalCourseFees: defaultCourseFee,
              discount: 0,
              feeFrequency: FeeFrequency.QUARTERLY,
              status: row.status,
              isActive: row.status === StudentStatus.ACTIVE,
            },
          });

          const due = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
          const ledger = computeFeeLedger({
            baseAmount: defaultCourseFee,
            additionalCharges: 0,
            discountAmount: 0,
            verifiedPaymentsTotal: 0,
            dueDate: due,
          });

          await tx.studentFeeAssignment.create({
            data: {
              studentId: st.id,
              academicYearId,
              title: matchedBatch.name,
              feeType: FeeType.COURSE,
              frequency: FeeFrequency.QUARTERLY,
              baseAmount: defaultCourseFee,
              discountAmount: 0,
              totalPayable: ledger.totalPayable,
              paidAmount: 0,
              remainingAmount: ledger.remainingAmount,
              status: ledger.status,
              dueDate: due,
            },
          });
        });

        importedCount++;
      } catch (err) {
        rejectedRows.push({
          rowNumber: row.rowNumber,
          fullName: resolvedRowName,
          mobile: row.mobile,
          reason: (err as Error).message,
        });
      }
    }

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: scopedBranchId,
      action: 'STUDENTS_IMPORTED',
      entityType: 'Student',
      description: `Imported ${importedCount} and updated ${updatedCount} students (${rejectedRows.length} rejected)`,
      ipAddress: req.ip,
    });

    res.json({
      importedCount,
      updatedCount,
      rejectedCount: rejectedRows.length,
      rejectedRows,
    });
  }
);

router.get(
  '/export/xlsx',
  authenticate,
  requirePermission('canExportData'),
  async (req, res) => {
    const { branchId, batchId, courseId, status, search, mode = 'all' } = req.query as Record<
      string,
      string | undefined
    >;
    const scopedBranchId = resolveBranchFilter(req.user!, branchId);

    const where: Record<string, unknown> = {
      isArchived: false,
      branch: { isActive: true, isArchived: false },
      batch: { isArchived: false, deletedAt: null },
    };
    if (scopedBranchId) where.branchId = scopedBranchId;
    if (batchId && batchId !== 'ALL') where.batchId = batchId;
    if (courseId && courseId !== 'ALL') where.courseId = courseId;
    if (status && status !== 'ALL') {
      if (status === 'ACTIVE' || status === 'INACTIVE' || status === 'COMPLETED' || status === 'LEFT') {
        where.status = status;
        if (status === 'ACTIVE') {
          where.isActive = true;
        }
      } else {
        where.feeAssignments = { some: { status } };
        where.status = { not: StudentStatus.LEFT };
      }
    }
    if (search) {
      where.OR = [
        { fullName: { contains: search, mode: 'insensitive' } },
        { firstName: { contains: search, mode: 'insensitive' } },
        { fatherName: { contains: search, mode: 'insensitive' } },
        { surname: { contains: search, mode: 'insensitive' } },
        { rollNumber: { contains: search, mode: 'insensitive' } },
        { studentCode: { contains: search, mode: 'insensitive' } },
        { mobile: { contains: search } },
      ];
    }

    const rawStudents = await prisma.student.findMany({
      where,
      include: {
        branch: true,
        course: true,
        academicClass: true,
        batch: true,
        parents: { include: { parent: true } },
        feeAssignments: true,
      },
      orderBy: { studentCode: 'asc' },
    });
    const students = rawStudents.filter((s) => !isStudentInArchivedScope(s));

    let rows = students.map((s) => {
      const summary = summarizeStudentFeeAssignments(s.feeAssignments);
      const totalPayable = summary.totalPayable;
      const discount = s.feeAssignments.reduce(
        (a, f) => a + Number(f.discountAmount) + Number(f.scholarshipAmount),
        0
      );
      const paid = summary.paidAmount;
      const remaining = s.status === StudentStatus.LEFT ? 0 : summary.remainingAmount;
      return {
        'Student Reference': buildStudentReferenceFromRelations(s),
        'Roll Number': s.rollNumber || '',
        'Student Name': s.firstName || '',
        "Father's Name": s.fatherName || s.parents[0]?.parent.fullName || '',
        Surname: s.surname || '',
        'Full Name': s.fullName,
        'Date of Birth': s.dob ? s.dob.toISOString().slice(0, 10) : '',
        Gender: s.gender,
        'Student Type': formatStudentTypeLabel(s.studentType),
        Mobile: s.mobile,
        'Alternate Mobile': s.alternateMobile || '',
        Email: s.email || '',
        Address: s.address || '',
        Branch: s.branch.name,
        Batch: s.batch.name,
        'Course Fee (INR)': Number(s.totalCourseFees),
        'Discount (INR)': discount,
        'Total Payable (INR)': totalPayable,
        'Paid (INR)': paid,
        'Pending (INR)': remaining,
        Status: s.status,
      };
    });

    if (mode === 'pending') {
      rows = rows.filter((r) => r['Pending (INR)'] > 0);
    }

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, mode === 'pending' ? 'Pending Fees' : 'Students');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    res.setHeader('Content-Disposition', 'attachment; filename="lakshya-students.xlsx"');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buf);
  }
);

// Keep legacy /import route working cleanly for backwards compatibility
router.post(
  '/import',
  authenticate,
  requirePermission('canImportExcel'),
  upload.single('file'),
  async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Please upload a CSV or Excel (.xlsx) file' });
      return;
    }

    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet);

    if (!rows.length) {
      res.status(400).json({ error: 'Uploaded spreadsheet is empty' });
      return;
    }

    const defaultYear = await prisma.academicYear.findFirst({ where: { isCurrent: true } });
    const defaultBranchId =
      req.user!.roleType === RoleType.BRANCH_ADMIN
        ? req.user!.branchId!
        : (req.body.branchId as string) ||
          (await prisma.branch.findFirst({ where: { isActive: true, isArchived: false } }))?.id;
    const defaultBatch = await prisma.batch.findFirst({
      where: defaultBranchId
        ? {
            branchId: defaultBranchId,
            isActive: true,
            isArchived: false,
            deletedAt: null,
            branch: { isActive: true, isArchived: false },
          }
        : {
            isActive: true,
            isArchived: false,
            deletedAt: null,
            branch: { isActive: true, isArchived: false },
          },
    });

    if (!defaultBranchId || !defaultBatch) {
      res.status(400).json({ error: 'Branch and Batch must exist before importing students' });
      return;
    }

    let importedCount = 0;
    const errors: string[] = [];

    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const fullName = String(r['Full Name'] || r['fullName'] || r['Name'] || '').trim();
      const rawFather = String(r["Father's Name"] || r['Father Name'] || r['fatherName'] || '');
      const rawMother = String(r["Mother's Name"] || r['Mother Name'] || r['motherName'] || '');
      const rawMobile = r['Mobile'] ?? r['mobile'];
      const mobile = rawMobile === undefined || rawMobile === null ? '' : String(rawMobile);
      const nameErr = validateRequiredName(fullName, 'Full name');
      const fatherErr = rawFather ? validateOptionalName(rawFather, "Father's name") : null;
      const motherErr = rawMother ? validateOptionalName(rawMother, "Mother's name") : null;
      const mobileErr = validateRequiredMobile(mobile, 'Mobile number');
      const rowErr = nameErr || fatherErr || motherErr || mobileErr;
      if (rowErr) {
        errors.push(`Row ${idx + 2}: ${rowErr}`);
        continue;
      }

      const totalFee = Number(r['Total Fees'] || r['totalCourseFees'] || 68000);
      const discount = Number(r['Discount'] || r['discount'] || 0);

      try {
        await prisma.$transaction(async (tx) => {
          const studentCode = await nextStudentCode(tx, { branchId: defaultBranchId });
          const rawImportEmail = String(r['Email'] || r['email'] || '').trim();
          const normalizedImportEmail = rawImportEmail ? normalizeEmailAddress(rawImportEmail) : null;
          const academicYearId = defaultBatch.academicYearId ?? defaultYear?.id ?? null;

          const st = await tx.student.create({
            data: {
              studentCode,
              userId: null,
              fullName,
              fatherName: rawFather.trim() || null,
              motherName: rawMother.trim() || null,
              mobile,
              email: normalizedImportEmail,
              address: String(r['Address'] || ''),
              branchId: defaultBranchId,
              courseId: defaultBatch.courseId ?? null,
              classId: defaultBatch.classId ?? null,
              batchId: defaultBatch.id,
              academicYearId,
              totalCourseFees: totalFee,
              discount,
              feeFrequency: FeeFrequency.QUARTERLY,
            },
          });

          const initialEnrollment = await createInitialEnrollmentForStudentTx(tx, {
            studentId: st.id,
            studentCode,
            branchId: defaultBranchId,
            batchId: defaultBatch.id,
            batchCode: defaultBatch.code,
            batchName: defaultBatch.name,
            academicYearId,
            courseId: defaultBatch.courseId ?? null,
            classId: defaultBatch.classId ?? null,
            rollNumber: null,
            admissionDate: st.admissionDate ?? new Date(),
            totalCourseFees: totalFee,
            discount,
            feeFrequency: FeeFrequency.QUARTERLY,
          });

          const due = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
          const ledger = computeFeeLedger({
            baseAmount: totalFee,
            additionalCharges: 0,
            discountAmount: discount,
            verifiedPaymentsTotal: 0,
            dueDate: due,
          });

          await tx.studentFeeAssignment.create({
            data: {
              studentId: st.id,
              enrollmentId: initialEnrollment?.id ?? null,
              academicYearId,
              title: defaultBatch.name,
              feeType: FeeType.COURSE,
              frequency: FeeFrequency.QUARTERLY,
              baseAmount: totalFee,
              discountAmount: discount,
              totalPayable: ledger.totalPayable,
              paidAmount: 0,
              remainingAmount: ledger.remainingAmount,
              status: ledger.status,
              dueDate: due,
            },
          });
        });
        importedCount++;
      } catch (e) {
        errors.push(`Row ${idx + 2}: ${(e as Error).message}`);
      }
    }

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: defaultBranchId,
      action: 'STUDENTS_IMPORTED',
      entityType: 'Student',
      description: `Imported ${importedCount} students from spreadsheet`,
      ipAddress: req.ip,
    });

    res.json({ importedCount, totalRows: rows.length, errors });
  }
);

router.post(
  '/check-matches',
  authenticate,
  requirePermission('canRegisterStudents'),
  validateBody(checkMatchesSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof checkMatchesSchema>;
    const matches = await findMatchingStudentsForAdmission({
      prisma,
      actor: {
        id: req.user!.id,
        fullName: req.user!.fullName,
        roleType: req.user!.roleType,
        branchId: req.user!.branchId,
        ipAddress: req.ip,
      },
      studentCode: body.studentCode,
      mobile: body.mobile,
      alternateMobile: body.alternateMobile,
      email: body.email,
      firstName: body.firstName,
      fatherName: body.fatherName,
      surname: body.surname,
      fullName: body.fullName,
      dob: body.dob,
      targetBatchId: body.batchId,
    });

    res.json({
      hasMatches: matches.length > 0,
      matches,
    });
  }
);

router.get('/:id', authenticate, async (req, res) => {
  const id = String(req.params.id);
  const allowed = await canAccessStudent(req.user!, id);
  if (!allowed) {
    res.status(403).json({ error: 'Access denied to this student profile' });
    return;
  }

  const enrollmentSupported = hasEnrollmentModel(prisma);
  const student = await prisma.student.findUnique({
    where: { id },
    include: {
      branch: true,
      course: true,
      academicClass: true,
      batch: true,
      academicYear: true,
      parents: { include: { parent: true } },
      ...(enrollmentSupported
        ? {
            enrollments: {
              orderBy: [{ isPrimary: 'desc' }, { admissionDate: 'desc' }, { createdAt: 'desc' }],
              include: {
                branch: true,
                batch: true,
                academicYear: true,
                feeAssignments: { orderBy: { dueDate: 'asc' } },
                payments: {
                  orderBy: { paymentDate: 'desc' },
                  include: { receipt: true },
                },
              },
            },
          }
        : {}),
      feeAssignments: {
        orderBy: { dueDate: 'asc' },
        ...(enrollmentSupported
          ? {
              include: {
                enrollment: {
                  select: {
                    id: true,
                    branchId: true,
                    batchId: true,
                    rollNumber: true,
                    status: true,
                    isActive: true,
                    isArchived: true,
                    studentReferenceSnapshot: true,
                    branch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true } },
                    batch: { select: { id: true, name: true, code: true, isActive: true, isArchived: true, deletedAt: true } },
                  },
                },
              },
            }
          : {}),
      },
      payments: {
        orderBy: { paymentDate: 'desc' },
        include: {
          recordedBy: { select: { fullName: true } },
          receipt: true,
          transaction: true,
          enrollment: {
            select: {
              id: true,
              batchId: true,
              rollNumber: true,
              studentReferenceSnapshot: true,
              batch: { select: { id: true, name: true, code: true } },
              branch: { select: { id: true, name: true, code: true } },
            },
          },
        },
      },
      receipts: {
        orderBy: { paymentDate: 'desc' },
        include: {
          branch: { select: { id: true, name: true, code: true } },
          enrollment: {
            select: {
              id: true,
              batchId: true,
              rollNumber: true,
              studentReferenceSnapshot: true,
              batch: { select: { id: true, name: true, code: true } },
              branch: { select: { id: true, name: true, code: true } },
            },
          },
        },
      },
    },
  });

  if (!student) {
    res.status(404).json({ error: 'Student not found' });
    return;
  }

  const studentReference = buildStudentReferenceFromRelations(student);

  if (req.user!.roleType === RoleType.TEACHER && !req.user!.teacherCanViewFees && !req.user!.permissions.canCollectFees) {
    res.json({
      ...student,
      studentReference,
      feeAssignments: [],
      payments: [],
      receipts: [],
    });
    return;
  }

  const rawEnrollments = ((student as { enrollments?: Array<Record<string, unknown>> }).enrollments ?? []) as Array<{
    id: string;
    studentId: string;
    branchId: string;
    batchId: string;
    rollNumber: string | null;
    studentReferenceSnapshot?: string | null;
    admissionDate: Date;
    totalCourseFees: unknown;
    discount: unknown;
    feeFrequency: FeeFrequency;
    status: StudentStatus;
    isActive: boolean;
    isPrimary: boolean;
    isArchived: boolean;
    archivedAt?: Date | null;
    archiveSource?: ArchiveSource | null;
    archiveReason?: string | null;
    withdrawnAt?: Date | null;
    withdrawnReason?: string | null;
    completedAt?: Date | null;
    branch: { id: string; name: string; code: string; isActive?: boolean; isArchived?: boolean };
    batch: {
      id: string;
      name: string;
      code: string;
      timing?: string;
      isActive?: boolean;
      isArchived?: boolean;
      deletedAt?: Date | null;
    };
    academicYear?: { id: string; name: string } | null;
    feeAssignments: Array<{
      id: string;
      totalPayable: unknown;
      paidAmount: unknown;
      remainingAmount: unknown;
      status: FeeStatus;
      dueDate: Date;
    }>;
  }>;

  const formattedEnrollments = rawEnrollments.map((enr) => {
    const enrSummary = summarizeStudentFeeAssignments(enr.feeAssignments);
    const archivedScope = isEnrollmentInArchivedScope(enr);
    const isOperational = !archivedScope && enr.isActive !== false && enr.status !== StudentStatus.LEFT;
    return {
      ...enr,
      isArchivedScope: archivedScope,
      isOperational,
      studentReference:
        enr.studentReferenceSnapshot ||
        buildStudentReferenceFromRelations({
          rollNumber: enr.rollNumber,
          studentCode: student.studentCode,
          batch: enr.batch,
          branch: enr.branch,
        }),
      feeSummary: {
        totalPayable: enrSummary.totalPayable,
        totalPaid: enrSummary.paidAmount,
        totalRemaining:
          archivedScope || enr.status === StudentStatus.LEFT ? 0 : enrSummary.remainingAmount,
        rawRemaining: enrSummary.remainingAmount,
        status: enrSummary.status,
      },
    };
  });

  const activeOperationalAssignments = student.feeAssignments.filter(
    (fa) => classifyFeeAssignmentForActiveMetrics({ ...fa, student }) === 'ACTIVE'
  );
  const historicalAssignments = student.feeAssignments.filter(
    (fa) => classifyFeeAssignmentForActiveMetrics({ ...fa, student }) !== 'ACTIVE'
  );

  const hasActiveOperational = activeOperationalAssignments.length > 0 || !isStudentInArchivedScope(student);
  const summarySource = hasActiveOperational && formattedEnrollments.some((e) => e.isOperational)
    ? activeOperationalAssignments
    : student.feeAssignments;
  const summarized = summarizeStudentFeeAssignments(summarySource);
  const historicalSummarized = summarizeStudentFeeAssignments(historicalAssignments);

  const enrichedReceipts = student.receipts.map((r) => {
    const recEnr = (r as {
      enrollment?: {
        rollNumber?: string | null;
        studentReferenceSnapshot?: string | null;
        batch?: { id: string; name: string; code: string } | null;
        branch?: { id: string; name: string; code: string } | null;
      } | null;
      branch?: { id: string; name: string; code: string } | null;
      rollNumberSnapshot?: string | null;
      studentReferenceSnapshot?: string | null;
      enrollmentId?: string | null;
    });
    const batchLabel =
      r.batchName || recEnr.enrollment?.batch?.name || (!recEnr.enrollmentId ? student.batch.name : '');
    return {
      ...r,
      batchName: batchLabel,
      studentReference: resolveReceiptStudentReference({
        studentCode: r.studentCode,
        batchName: r.batchName,
        rollNumberSnapshot: recEnr.rollNumberSnapshot ?? null,
        studentReferenceSnapshot: recEnr.studentReferenceSnapshot ?? null,
        enrollmentId: recEnr.enrollmentId ?? null,
        branch: recEnr.branch ?? null,
        enrollment: recEnr.enrollment ?? null,
        student,
      }),
    };
  });

  res.json({
    ...student,
    studentReference,
    enrollments: formattedEnrollments,
    receipts: enrichedReceipts,
    feeSummary: {
      totalPayable: summarized.totalPayable,
      totalPaid: summarized.paidAmount,
      totalRemaining: summarized.remainingAmount,
    },
    historicalFeeSummary: {
      totalPayable: historicalSummarized.totalPayable,
      totalPaid: historicalSummarized.paidAmount,
      totalRemaining: historicalSummarized.remainingAmount,
    },
  });
});

router.get('/:id/pdf', authenticate, async (req, res) => {
  const id = String(req.params.id);
  const allowed = await canAccessStudent(req.user!, id);
  if (!allowed) {
    res.status(403).json({ error: 'Access denied to this student profile' });
    return;
  }

  const student = await prisma.student.findUnique({
    where: { id },
    include: {
      branch: true,
      course: true,
      academicClass: true,
      batch: true,
      academicYear: true,
      parents: { include: { parent: true } },
      enrollments: {
        orderBy: [{ admissionDate: 'desc' }, { createdAt: 'desc' }],
        include: {
          branch: { select: { name: true } },
          batch: { select: { name: true, code: true, timing: true } },
        },
      },
      feeAssignments: {
        orderBy: { dueDate: 'asc' },
        include: { enrollment: { select: { batch: { select: { name: true } } } } },
      },
      payments: {
        orderBy: { paymentDate: 'desc' },
        include: {
          receipt: { select: { receiptNumber: true } },
          enrollment: { select: { batch: { select: { name: true } } } },
        },
      },
    },
  });

  if (!student) {
    res.status(404).json({ error: 'Student not found' });
    return;
  }

  const hideFeesForTeacher =
    req.user!.roleType === RoleType.TEACHER &&
    !req.user!.teacherCanViewFees &&
    !req.user!.permissions.canCollectFees;

  const settings = await getAcademySettingsOrDefault();
  const pdfBuffer = await buildStudentProfilePdfBuffer({
    student: hideFeesForTeacher ? { ...student, feeAssignments: [], payments: [] } : student,
    settings,
  });

  const safeCode = student.studentCode.replace(/[^A-Za-z0-9_-]/g, '-');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="Lakshya_Academy_Student_${safeCode}.pdf"`
  );
  res.send(pdfBuffer);
});

type OnboardingStatus =
  | 'EMAIL_SENT'
  | 'EMAIL_FAILED'
  | 'ALTERNATIVE_ONBOARDING_REQUIRED';

interface OnboardingResult {
  status: OnboardingStatus;
  emailSent: boolean;
  loginEnabled: boolean;
  showOnboardingWelcome: boolean;
  message: string;
}

async function sendWelcomeEmailAndFinalizeStudentPortal(params: {
  student: { id: string; studentCode: string; fullName: string; branchId: string; status: StudentStatus };
  pendingUserId: string;
  studentEmail: string;
  temporaryPassword: string;
  adminUser: { id: string; fullName: string; roleType: RoleType };
  ipAddress?: string;
}): Promise<OnboardingResult> {
  const { student, pendingUserId, studentEmail, temporaryPassword, adminUser, ipAddress } = params;

  try {
    await sendStudentWelcomeEmail({
      toEmail: studentEmail,
      studentName: student.fullName,
      studentCode: student.studentCode,
      temporaryPassword,
    });

    const shouldActivateLogin = student.status === StudentStatus.ACTIVE;
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: pendingUserId },
        data: { isActive: shouldActivateLogin },
      });
      await tx.activityLog.create({
        data: {
          userId: adminUser.id,
          userName: adminUser.fullName,
          userRole: adminUser.roleType,
          branchId: student.branchId,
          action: 'STUDENT_WELCOME_EMAIL_SENT',
          entityType: 'Student',
          entityId: student.id,
          description: `Sent onboarding welcome email for student ${student.studentCode}`,
          ipAddress: ipAddress ?? null,
        },
      });
    });

    return {
      status: 'EMAIL_SENT',
      emailSent: true,
      loginEnabled: shouldActivateLogin,
      showOnboardingWelcome: true,
      message: shouldActivateLogin
        ? 'Welcome email with temporary login credentials sent to the student.'
        : 'Welcome email sent. Portal login remains disabled while student status is not ACTIVE.',
    };
  } catch {
    await prisma.$transaction(async (tx) => {
      await tx.activityLog.deleteMany({
        where: { id: onboardingTempPasswordMarkerId(pendingUserId) },
      });
      await tx.student.update({
        where: { id: student.id },
        data: { userId: null },
      });
      await tx.user.delete({
        where: { id: pendingUserId },
      });
      await tx.activityLog.create({
        data: {
          userId: adminUser.id,
          userName: adminUser.fullName,
          userRole: adminUser.roleType,
          branchId: student.branchId,
          action: 'STUDENT_WELCOME_EMAIL_FAILED',
          entityType: 'Student',
          entityId: student.id,
          description: `Welcome email delivery failed for ${student.studentCode}; portal login removed safely`,
          ipAddress: ipAddress ?? null,
        },
      });
    });

    return {
      status: 'EMAIL_FAILED',
      emailSent: false,
      loginEnabled: false,
      showOnboardingWelcome: false,
      message:
        'Student admission was saved, but the welcome email failed to send. Portal login is disabled until welcome email onboarding is retried.',
    };
  }
}

router.post(
  '/',
  authenticate,
  requirePermission('canRegisterStudents'),
  validateBody(createStudentSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof createStudentSchema>;
    const batch = await (typeof prisma.batch.findUnique === 'function'
      ? prisma.batch.findUnique({
          where: { id: body.batchId },
          include: {
            academicYear: { select: { id: true, name: true } },
            branch: { select: { id: true, name: true, isActive: true, isArchived: true } },
          },
        })
      : prisma.batch.findUniqueOrThrow({
          where: { id: body.batchId },
          include: {
            academicYear: { select: { id: true, name: true } },
            branch: { select: { id: true, name: true, isActive: true, isArchived: true } },
          },
        }));

    if (!batch) {
      res.status(404).json({ error: 'Selected batch not found' });
      return;
    }

    if (batch.deletedAt) {
      res.status(409).json({
        error: 'Cannot admit student into a deleted batch. Restore the batch first.',
      });
      return;
    }

    const batchBranch = (batch as { branch?: { isActive?: boolean; isArchived?: boolean } | null }).branch;
    if (batchBranch && !isBranchOperational(batchBranch)) {
      res.status(409).json({
        error: 'Cannot admit student into an archived or inactive branch. Restore the branch first.',
      });
      return;
    }

    if (batch.isArchived === true || batch.isActive === false) {
      res.status(409).json({
        error: 'Cannot admit student into an archived or inactive batch. Restore the batch first.',
      });
      return;
    }

    if (
      (req.user!.roleType === RoleType.BRANCH_ADMIN || (req.user!.roleType === RoleType.STAFF && req.user!.branchId)) &&
      batch.branchId !== req.user!.branchId
    ) {
      res.status(403).json({ error: 'Cannot admit student into a batch from another branch' });
      return;
    }

    const branchId =
      req.user!.roleType === RoleType.BRANCH_ADMIN || (req.user!.roleType === RoleType.STAFF && req.user!.branchId)
        ? req.user!.branchId!
        : batch.branchId;

    const resolvedFullName = resolveStudentFullName({
      firstName: body.firstName,
      fatherName: body.fatherName ?? body.parentName,
      surname: body.surname ?? body.lastName,
      fullName: body.fullName,
    })!;
    const normalizedFirstName = body.firstName?.trim() || null;
    const normalizedSurname = (body.surname ?? body.lastName)?.trim() || null;
    const normalizedRollNumber = normalizeRollNumber(body.rollNumber)!;
    const parsedDob = validateRequiredDob(body.dob).date!;
    const parsedAdmissionDate = body.admissionDate
      ? (validateRequiredAdmissionDate(body.admissionDate).date ?? new Date())
      : new Date();
    const normalizedAddress = body.address.trim();
    const normalizedMobile = body.mobile;
    const rawEmail = body.email?.trim() || '';
    const normalizedEmail = rawEmail ? normalizeEmailAddress(rawEmail) : null;
    if (rawEmail && !normalizedEmail) {
      res.status(400).json({ error: 'Enter a valid student email address' });
      return;
    }

    const enrollmentSupported = hasEnrollmentModel(prisma);
    const normalizedAltMobile = body.alternateMobile?.trim() || null;
    const identityClauses: Prisma.StudentWhereInput[] = [
      { mobile: normalizedMobile },
      { alternateMobile: normalizedMobile },
      ...(normalizedAltMobile
        ? [{ mobile: normalizedAltMobile }, { alternateMobile: normalizedAltMobile }]
        : []),
      ...(normalizedEmail ? [{ email: { equals: normalizedEmail, mode: 'insensitive' as const } }] : []),
      ...(resolvedFullName
        ? [{ fullName: { equals: resolvedFullName, mode: 'insensitive' as const } }]
        : []),
    ];
    const branchScopeClause: Prisma.StudentWhereInput | null =
      req.user!.roleType === RoleType.SUPER_ADMIN || !req.user!.branchId
        ? null
        : {
            OR: [
              { branchId: req.user!.branchId },
              ...(enrollmentSupported
                ? [{ enrollments: { some: { branchId: req.user!.branchId } } }]
                : []),
            ],
          };
    const rawMatchCandidates =
      typeof prisma.student.findMany === 'function'
        ? await prisma.student.findMany({
            where: branchScopeClause
              ? { AND: [branchScopeClause, { OR: identityClauses }] }
              : { OR: identityClauses },
            take: 10,
            select: {
              id: true,
              studentCode: true,
              fullName: true,
              mobile: true,
              alternateMobile: true,
              email: true,
              branchId: true,
            },
          })
        : [];
    const matchedExistingStudents = rawMatchCandidates.filter((c) => {
      if (
        req.user!.roleType !== RoleType.SUPER_ADMIN &&
        req.user!.branchId &&
        c.branchId !== req.user!.branchId
      ) {
        return false;
      }
      const mobileHit =
        c.mobile === normalizedMobile ||
        c.alternateMobile === normalizedMobile ||
        (normalizedAltMobile != null &&
          (c.mobile === normalizedAltMobile || c.alternateMobile === normalizedAltMobile));
      const emailHit = Boolean(
        normalizedEmail && c.email && c.email.trim().toLowerCase() === normalizedEmail.toLowerCase()
      );
      const nameHit = Boolean(
        resolvedFullName && c.fullName.trim().toLowerCase() === resolvedFullName.trim().toLowerCase()
      );
      return mobileHit || emailHit || nameHit;
    });
    const sharedContactStudent = matchedExistingStudents[0] ?? null;

    if (!body.confirmSeparateStudent && matchedExistingStudents.length > 0 && sharedContactStudent) {
      res.status(409).json({
        error: `Existing student match found: ${sharedContactStudent.fullName} (${sharedContactStudent.studentCode}). Enroll the existing student into the batch instead, or confirm creating a separate student.`,
        code: 'EXISTING_STUDENT_MATCH_FOUND',
        matches: matchedExistingStudents,
      });
      return;
    }

    let portalEmailTaken = false;
    let portalMobileTaken = false;
    if (normalizedEmail) {
      const [existingEmailUser, existingMobileUser] = await Promise.all([
        prisma.user.findFirst({
          where: { email: { equals: normalizedEmail, mode: 'insensitive' } },
          select: { id: true },
        }),
        prisma.user.findFirst({
          where: { mobile: normalizedMobile },
          select: { id: true },
        }),
      ]);
      portalEmailTaken = Boolean(existingEmailUser);
      portalMobileTaken = Boolean(existingMobileUser);
    }

    const fatherName = (body.fatherName || body.parentName || '').trim();
    if (!fatherName) {
      res.status(400).json({ error: "Father's / Guardian's name is required" });
      return;
    }

    const parentMobile = normalizePhone(body.parentMobile || normalizedMobile);

    const academicYearId = body.academicYearId ?? batch.academicYearId ?? null;
    const resolvedAcademicYear = academicYearId
      ? await prisma.academicYear.findUnique({ where: { id: academicYearId }, select: { id: true, name: true } })
      : null;

    const duplicateRoll = enrollmentSupported
      ? await prisma.studentBatchEnrollment.findFirst({
          where: {
            branchId,
            batchId: body.batchId,
            rollNumber: { equals: normalizedRollNumber, mode: 'insensitive' },
          },
          select: {
            id: true,
            rollNumber: true,
            student: { select: { id: true, studentCode: true, fullName: true } },
          },
        })
      : await prisma.student.findFirst({
          where: {
            branchId,
            batchId: body.batchId,
            rollNumber: { equals: normalizedRollNumber, mode: 'insensitive' },
          },
          select: { id: true, studentCode: true, fullName: true, rollNumber: true },
        });

    if (duplicateRoll) {
      const dupStudent =
        (duplicateRoll as { student?: { fullName: string; studentCode: string } }).student ??
        (duplicateRoll as { fullName: string; studentCode: string });
      res.status(409).json({
        error: `Roll Number ${normalizedRollNumber} is already assigned in this batch (${dupStudent.fullName} • ${dupStudent.studentCode}).`,
      });
      return;
    }

    const [studentRole, parentRole] = await Promise.all([
      prisma.role.findUniqueOrThrow({ where: { name: RoleType.STUDENT } }),
      prisma.role.findUniqueOrThrow({ where: { name: RoleType.PARENT } }),
    ]);
    const branchRecord =
      typeof prisma.branch?.findUnique === 'function'
        ? await prisma.branch.findUnique({ where: { id: branchId }, select: { name: true } }).catch(() => null)
        : null;

    const emailServiceReady = isEmailDeliveryConfigured();
    const shouldProvisionEmailPortal = Boolean(normalizedEmail && emailServiceReady && !portalEmailTaken);
    const studentTempPassword = shouldProvisionEmailPortal ? generateTemporaryPassword() : null;
    const studentPasswordHash = studentTempPassword
      ? await bcrypt.hash(studentTempPassword, 10)
      : null;
    const parentPasswordHash = body.parentEmail
      ? await bcrypt.hash(generateTemporaryPassword(), 10)
      : null;
    const dueDate = body.dueDate ? new Date(body.dueDate) : new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);

    const admissionYear = parsedAdmissionDate.getUTCFullYear();

    let created;
    try {
      created = await prisma.$transaction(async (tx) => {
        if (typeof (tx as { batch?: { findUnique?: unknown } }).batch?.findUnique === 'function') {
          const liveBatch = await tx.batch.findUnique({
            where: { id: body.batchId },
            select: {
              deletedAt: true,
              isArchived: true,
              isActive: true,
              branch: { select: { isActive: true, isArchived: true } },
            },
          });
          if (!liveBatch || liveBatch.deletedAt) {
            throw new AppError(
              409,
              'Cannot admit student into a deleted batch. Restore the batch first.'
            );
          }
          const liveBranch = (liveBatch as { branch?: { isActive?: boolean; isArchived?: boolean } | null }).branch;
          if (liveBranch && !isBranchOperational(liveBranch)) {
            throw new AppError(
              409,
              'Cannot admit student into an archived or inactive branch. Restore the branch first.'
            );
          }
          if (liveBatch.isArchived || liveBatch.isActive === false) {
            throw new AppError(
              409,
              'Cannot admit student into an archived or inactive batch. Restore the batch first.'
            );
          }
        }

        const studentCode = await nextStudentCode(tx, {
          branchId,
          year: Number.isFinite(admissionYear) ? admissionYear : new Date().getFullYear(),
        });

        let pendingStudentUserId: string | null = null;
        if (shouldProvisionEmailPortal && normalizedEmail && studentPasswordHash) {
          const studentUser = await tx.user.create({
            data: {
              email: normalizedEmail,
              mobile: portalMobileTaken ? null : normalizedMobile,
              fullName: resolvedFullName,
              avatarUrl: body.avatarUrl ?? null,
              passwordHash: studentPasswordHash,
              roleId: studentRole.id,
              roleType: RoleType.STUDENT,
              branchId,
              // Kept disabled until welcome email delivery is confirmed by provider
              isActive: false,
            },
          });
          pendingStudentUserId = studentUser.id;
          await markTemporaryPasswordRequiredTx(tx, {
            userId: studentUser.id,
            fullName: studentUser.fullName,
            roleType: RoleType.STUDENT,
            branchId,
            ipAddress: req.ip ?? null,
          });
        }

        const student = await tx.student.create({
          data: {
            studentCode,
            rollNumber: normalizedRollNumber,
            userId: pendingStudentUserId,
            firstName: normalizedFirstName,
            fullName: resolvedFullName,
            fatherName,
            surname: normalizedSurname,
            motherName: body.motherName?.trim() || null,
            dob: parsedDob,
            gender: body.gender,
            mobile: normalizedMobile,
            alternateMobile: body.alternateMobile || null,
            email: normalizedEmail,
            avatarUrl: body.avatarUrl ?? null,
            address: normalizedAddress,
            branchId,
            courseId: body.courseId ?? batch.courseId ?? null,
            classId: body.classId ?? batch.classId ?? null,
            batchId: body.batchId,
            studentType: body.studentType,
            academicYearId,
            admissionDate: parsedAdmissionDate,
            totalCourseFees: body.totalCourseFees,
            discount: body.discount,
            feeFrequency: body.feeFrequency,
            status: body.status,
            isActive: body.status === StudentStatus.ACTIVE,
          },
        });

        const initialEnrollment = await createInitialEnrollmentForStudentTx(tx, {
          studentId: student.id,
          studentCode,
          branchId,
          branchName: branchRecord?.name,
          batchId: body.batchId,
          batchCode: batch.code,
          batchName: batch.name,
          academicYearId,
          courseId: body.courseId ?? batch.courseId ?? null,
          classId: body.classId ?? batch.classId ?? null,
          rollNumber: normalizedRollNumber,
          admissionDate: parsedAdmissionDate,
          totalCourseFees: body.totalCourseFees,
          discount: body.discount,
          feeFrequency: body.feeFrequency,
          status: body.status,
          isActive: body.status === StudentStatus.ACTIVE,
        });

      let parentPortalSkippedReason: string | null = null;
      let parentPortalMobileOmitted = false;
      let parent = await tx.parent.findUnique({ where: { mobile: parentMobile } });
      if (!parent) {
        let parentUserId: string | null = null;
        if (body.parentEmail && parentPasswordHash) {
          const normalizedParentEmail = normalizeEmailAddress(body.parentEmail);
          if (normalizedParentEmail) {
            const existingParentEmailUser =
              typeof tx.user?.findFirst === 'function'
                ? await tx.user.findFirst({
                    where: { email: { equals: normalizedParentEmail, mode: 'insensitive' } },
                    select: { id: true },
                  })
                : await tx.user.findUnique({ where: { email: normalizedParentEmail } });
            const existingParentMobileUser =
              typeof tx.user?.findFirst === 'function'
                ? await tx.user.findFirst({
                    where: { mobile: parentMobile },
                    select: { id: true },
                  })
                : null;
            if (!existingParentEmailUser) {
              const pu = await tx.user.create({
                data: {
                  email: normalizedParentEmail,
                  mobile: existingParentMobileUser ? null : parentMobile,
                  fullName: fatherName,
                  passwordHash: parentPasswordHash,
                  roleId: parentRole.id,
                  roleType: RoleType.PARENT,
                  branchId,
                },
              });
              parentUserId = pu.id;
              parentPortalMobileOmitted = Boolean(existingParentMobileUser);
            } else {
              // Never overwrite or silently link an existing unrelated portal account
              parentPortalSkippedReason =
                'Parent portal email already belongs to an existing user account; saved guardian link without overwriting portal login';
            }
          }
        }
        parent = await tx.parent.create({
          data: {
            userId: parentUserId,
            fullName: fatherName,
            mobile: parentMobile,
            email: body.parentEmail ? normalizeEmailAddress(body.parentEmail) : null,
            address: body.address || null,
          },
        });
      }

      await tx.studentParent.create({
        data: {
          studentId: student.id,
          parentId: parent.id,
          relation: body.parentRelation,
          isPrimary: true,
        },
      });

      const ledger = computeFeeLedger({
        baseAmount: body.totalCourseFees,
        additionalCharges: 0,
        discountAmount: body.discount,
        verifiedPaymentsTotal: 0,
        dueDate,
      });

      const feeAssignment = await tx.studentFeeAssignment.create({
        data: {
          studentId: student.id,
          enrollmentId: initialEnrollment?.id ?? null,
          academicYearId,
          title: resolvedAcademicYear?.name
            ? `${batch.name} (${resolvedAcademicYear.name})`
            : batch.name,
          feeType: FeeType.COURSE,
          frequency: body.feeFrequency,
          baseAmount: body.totalCourseFees,
          discountAmount: body.discount,
          totalPayable: ledger.totalPayable,
          paidAmount: 0,
          remainingAmount: ledger.remainingAmount,
          status: ledger.status,
          dueDate,
        },
      });

      const studentReferenceSnapshot = formatStudentReference({
        batchCode: batch.code,
        batchName: batch.name,
        branchName: branchRecord?.name,
        rollNumber: normalizedRollNumber,
        studentCode: student.studentCode,
      });

      let initialReceipt = null;
      if (body.initialPayment && body.initialPayment.amount > 0) {
        if (body.initialPayment.amount > ledger.totalPayable) {
          throw new Error('Initial payment cannot exceed total payable fees');
        }
        const paymentDate = new Date();
        const payment = await tx.feePayment.create({
          data: {
            studentId: student.id,
            enrollmentId: initialEnrollment?.id ?? null,
            feeAssignmentId: feeAssignment.id,
            branchId,
            amount: roundMoney(body.initialPayment.amount),
            paymentDate,
            paymentMethod: body.initialPayment.paymentMethod,
            referenceNumber:
              body.initialPayment.referenceNumber?.trim() ||
              `${body.initialPayment.paymentMethod === PaymentMethod.CASH ? 'CASH' : 'ONLINE'}-${Date.now()}`,
            status: PaymentRecordStatus.VERIFIED,
            notes: body.initialPayment.notes ?? 'Initial admission payment',
            recordedByUserId: req.user!.id,
          },
        });

        const updatedLedger = await recalculateAssignmentTx(tx, feeAssignment.id);
        const receiptNumber = await nextReceiptNumber(tx, {
          branchId,
          academicYearId,
          paymentDate,
        });
        initialReceipt = await tx.receipt.create({
          data: {
            receiptNumber,
            feePaymentId: payment.id,
            studentId: student.id,
            enrollmentId: initialEnrollment?.id ?? null,
            branchId,
            studentName: student.fullName,
            studentCode: student.studentCode,
            className: '',
            courseName: '',
            batchName: batch.name,
            rollNumberSnapshot: normalizedRollNumber,
            studentReferenceSnapshot,
            totalCourseFees: ledger.totalPayable,
            previouslyPaid: 0,
            amountPaid: roundMoney(body.initialPayment.amount),
            amountInWords: amountToIndianWords(body.initialPayment.amount),
            paymentMethod: body.initialPayment.paymentMethod,
            previousBalance: ledger.totalPayable,
            remainingBalance: Number(updatedLedger.remainingAmount),
            transactionRef: payment.referenceNumber,
            paymentDate,
            issuedBy: req.user!.fullName,
          },
        });
      }

      await notifyStudentAndParents(
        {
          studentId: student.id,
          type: NotificationType.ADMISSION_CONFIRMED,
          title: `Admission Confirmed — ${student.fullName}`,
          message: `${student.fullName} (${student.studentCode}) admitted to ${batch.name}.`,
          includeAdmins: true,
        },
        tx
      );

      return {
        student,
        initialEnrollment,
        initialReceipt,
        pendingStudentUserId,
        parentPortalSkippedReason,
        parentPortalMobileOmitted,
      };
    });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        res.status(409).json({
          error: `Roll Number ${normalizedRollNumber} or Student ID is already assigned in this batch.`,
        });
        return;
      }
      throw err;
    }

    const auditMetadata: Record<string, Prisma.InputJsonValue> = {};
    if (sharedContactStudent) {
      auditMetadata.sharedWithStudentId = sharedContactStudent.id;
      auditMetadata.sharedWithStudentCode = sharedContactStudent.studentCode;
      auditMetadata.confirmSeparateStudent = Boolean(body.confirmSeparateStudent);
    }
    if (created.parentPortalSkippedReason) {
      auditMetadata.parentPortalSkippedReason = created.parentPortalSkippedReason;
    }
    if (created.parentPortalMobileOmitted) {
      auditMetadata.parentPortalMobileOmittedDueToCollision = true;
    }

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId,
      action:
        body.confirmSeparateStudent || sharedContactStudent
          ? 'SEPARATE_STUDENT_CREATED_SHARED_CONTACT'
          : 'STUDENT_CREATED',
      entityType: 'Student',
      entityId: created.student.id,
      description:
        body.confirmSeparateStudent || sharedContactStudent
          ? `Registered separate student ${created.student.fullName} (${created.student.studentCode}) sharing contact with ${sharedContactStudent?.studentCode || 'guardian'}`
          : `Registered student ${created.student.fullName} (${created.student.studentCode})`,
      metadata: Object.keys(auditMetadata).length > 0 ? auditMetadata : undefined,
      ipAddress: req.ip,
    });

    const studentReference = formatStudentReference({
      batchCode: batch.code,
      batchName: batch.name,
      branchName: branchRecord?.name,
      rollNumber: created.student.rollNumber,
      studentCode: created.student.studentCode,
    });
    let onboarding: OnboardingResult;
    let studentResponse: typeof created.student & { studentReference: string } = {
      ...created.student,
      studentReference,
    };

    if (!normalizedEmail) {
      onboarding = {
        status: 'ALTERNATIVE_ONBOARDING_REQUIRED',
        emailSent: false,
        loginEnabled: false,
        showOnboardingWelcome: false,
        message:
          'Student registered without an email address. Portal login requires an email address or an alternative onboarding method.',
      };
    } else if (portalEmailTaken) {
      onboarding = {
        status: 'ALTERNATIVE_ONBOARDING_REQUIRED',
        emailSent: false,
        loginEnabled: false,
        showOnboardingWelcome: false,
        message:
          'Student registered cleanly using shared guardian email. An individual portal account requires a unique email address.',
      };
    } else if (!emailServiceReady || !created.pendingStudentUserId || !studentTempPassword) {
      onboarding = {
        status: 'EMAIL_FAILED',
        emailSent: false,
        loginEnabled: false,
        showOnboardingWelcome: false,
        message:
          'Student admission was saved, but portal login was not enabled because email delivery is not configured on the server.',
      };
    } else {
      onboarding = await sendWelcomeEmailAndFinalizeStudentPortal({
        student: created.student,
        pendingUserId: created.pendingStudentUserId,
        studentEmail: normalizedEmail,
        temporaryPassword: studentTempPassword,
        adminUser: req.user!,
        ipAddress: req.ip,
      });
      if (onboarding.status === 'EMAIL_FAILED') {
        studentResponse = { ...created.student, studentReference, userId: null };
      }
    }

    res.status(201).json({
      ...studentResponse,
      enrollment: created.initialEnrollment,
      initialReceipt: created.initialReceipt,
      onboarding,
    });
  }
);

router.post(
  '/:id/enrollments',
  authenticate,
  validateBody(createEnrollmentSchema),
  async (req, res) => {
    const canOperate =
      req.user!.roleType === RoleType.SUPER_ADMIN ||
      req.user!.roleType === RoleType.BRANCH_ADMIN ||
      req.user!.permissions.canRegisterStudents ||
      req.user!.permissions.canEditStudents;
    if (!canOperate) {
      res.status(403).json({ error: 'You do not have permission to enroll or promote students' });
      return;
    }

    try {
      const body = req.body as z.infer<typeof createEnrollmentSchema>;
      const result = await enrollExistingStudentSafely({
        prisma,
        studentId: String(req.params.id),
        targetBatchId: (body.batchId || body.targetBatchId)!,
        rollNumber: body.rollNumber,
        admissionDate: body.admissionDate,
        totalCourseFees: body.totalCourseFees,
        discount: body.discount,
        feeFrequency: body.feeFrequency,
        dueDate: body.dueDate,
        studentType: body.studentType,
        mode: body.mode,
        closePreviousEnrollmentId: body.closePreviousEnrollmentId,
        reason: body.reason,
        initialPayment: body.initialPayment,
        actor: {
          id: req.user!.id,
          fullName: req.user!.fullName,
          roleType: req.user!.roleType,
          branchId: req.user!.branchId,
          ipAddress: req.ip,
        },
      });
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof EnrollmentError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      throw err;
    }
  }
);

router.post(
  '/:id/retry-onboarding',
  authenticate,
  requirePermission('canRegisterStudents'),
  async (req, res) => {
    const id = String(req.params.id);
    const allowed = await canAccessStudent(req.user!, id);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied to this student profile' });
      return;
    }

    const student = await prisma.student.findUnique({
      where: { id },
      include: { user: { select: { id: true, isActive: true } } },
    });
    if (!student) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }

    const normalizedEmail = student.email ? normalizeEmailAddress(student.email) : null;
    if (!normalizedEmail) {
      res.status(400).json({
        error: 'This student has no valid email address. Update the email or use an alternative onboarding method.',
      });
      return;
    }

    if (student.userId && student.user?.isActive) {
      res.status(409).json({ error: 'Portal login account is already active for this student.' });
      return;
    }

    if (!isEmailDeliveryConfigured()) {
      res.status(503).json({ error: 'Email delivery service is not configured on the server.' });
      return;
    }

    const normalizedMobile = normalizePhone(student.mobile);
    const [conflictingEmailUser, conflictingMobileUser] = await Promise.all([
      prisma.user.findFirst({
        where: {
          ...(student.userId ? { id: { not: student.userId } } : {}),
          email: { equals: normalizedEmail, mode: 'insensitive' },
        },
        select: { id: true },
      }),
      prisma.user.findFirst({
        where: {
          ...(student.userId ? { id: { not: student.userId } } : {}),
          mobile: normalizedMobile,
        },
        select: { id: true },
      }),
    ]);
    if (conflictingEmailUser) {
      res.status(409).json({
        error: 'An account with this login email already exists.',
      });
      return;
    }

    const studentRole = await prisma.role.findUniqueOrThrow({ where: { name: RoleType.STUDENT } });
    const tempPassword = generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(tempPassword, 10);

    const pendingUser = await prisma.$transaction(async (tx) => {
      const user = student.userId
        ? await tx.user.update({
            where: { id: student.userId },
            data: {
              email: normalizedEmail,
              mobile: conflictingMobileUser ? null : normalizedMobile,
              fullName: student.fullName,
              passwordHash,
              isActive: false,
            },
          })
        : await tx.user.create({
            data: {
              email: normalizedEmail,
              mobile: conflictingMobileUser ? null : normalizedMobile,
              fullName: student.fullName,
              passwordHash,
              roleId: studentRole.id,
              roleType: RoleType.STUDENT,
              branchId: student.branchId,
              isActive: false,
            },
          });

      await tx.student.update({
        where: { id: student.id },
        data: { userId: user.id, email: normalizedEmail },
      });

      await markTemporaryPasswordRequiredTx(tx, {
        userId: user.id,
        fullName: user.fullName,
        roleType: RoleType.STUDENT,
        branchId: student.branchId,
        ipAddress: req.ip ?? null,
      });

      return user;
    });

    const onboarding = await sendWelcomeEmailAndFinalizeStudentPortal({
      student,
      pendingUserId: pendingUser.id,
      studentEmail: normalizedEmail,
      temporaryPassword: tempPassword,
      adminUser: req.user!,
      ipAddress: req.ip,
    });

    if (onboarding.status === 'EMAIL_FAILED') {
      res.status(502).json({ error: onboarding.message, onboarding });
      return;
    }

    res.json({ onboarding });
  }
);

router.put(
  '/:id',
  authenticate,
  requirePermission('canEditStudents'),
  validateBody(updateStudentSchema),
  async (req, res) => {
    const id = String(req.params.id);
    const allowed = await canAccessStudent(req.user!, id);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const enrollmentSupported = hasEnrollmentModel(prisma);
    const body = req.body as z.infer<typeof updateStudentSchema>;
    const existing = await prisma.student.findUnique({
      where: { id },
      select: {
        id: true,
        studentCode: true,
        branchId: true,
        academicYearId: true,
        batchId: true,
        rollNumber: true,
        firstName: true,
        fatherName: true,
        surname: true,
        fullName: true,
        feeFrequency: true,
        isArchived: true,
        branch: { select: { id: true, name: true, isActive: true, isArchived: true } },
        batch: { select: { id: true, code: true, name: true, isArchived: true, deletedAt: true } },
      },
    });
    if (!existing) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }

    if (isStudentInArchivedScope(existing)) {
      res.status(409).json({
        error:
          'Cannot edit or transfer an archived student or a student under an archived branch or batch. Restore the archived record first.',
      });
      return;
    }

    const surnameVal = body.surname ?? body.lastName;
    const isNameFieldUpdated =
      body.firstName !== undefined || body.fatherName !== undefined || surnameVal !== undefined;
    const existingFullTokens = existing.fullName.trim().split(/\s+/).filter(Boolean);
    const baseFirstName = existing.firstName?.trim() || existingFullTokens[0] || '';
    const baseFatherName = existing.fatherName?.trim() || '';
    let baseSurname = existing.surname?.trim() || '';
    if (!baseSurname && !existing.firstName && !existing.surname && existingFullTokens.length > 1) {
      let remainder = existingFullTokens.slice(1);
      const fatherTokens = baseFatherName.split(/\s+/).filter(Boolean);
      if (
        fatherTokens.length > 0 &&
        remainder.length > fatherTokens.length &&
        fatherTokens.every((tok, idx) => remainder[idx].toLowerCase() === tok.toLowerCase())
      ) {
        remainder = remainder.slice(fatherTokens.length);
      }
      baseSurname = remainder.join(' ');
    }

    let nextFirstName: string | undefined = undefined;
    let nextSurname: string | null | undefined = undefined;
    let resolvedFullName: string | undefined = undefined;

    if (isNameFieldUpdated) {
      const mergedFirst = body.firstName !== undefined ? body.firstName.trim() : baseFirstName;
      const mergedFather = body.fatherName !== undefined ? body.fatherName.trim() : baseFatherName;
      const incomingSurname = surnameVal !== undefined && surnameVal !== null ? surnameVal.trim() : '';
      const mergedSurname = incomingSurname !== '' ? incomingSurname : baseSurname;
      if (body.firstName !== undefined) {
        nextFirstName = mergedFirst;
      } else if (existing.firstName) {
        nextFirstName = existing.firstName;
      }
      if (incomingSurname !== '') {
        nextSurname = incomingSurname;
      }
      if (
        body.fatherName === undefined &&
        incomingSurname === '' &&
        baseSurname === '' &&
        !existing.firstName &&
        !existing.surname
      ) {
        resolvedFullName = mergedFirst || undefined;
      } else {
        resolvedFullName =
          resolveStudentFullName({
            firstName: mergedFirst,
            fatherName: mergedFather,
            surname: mergedSurname,
          }) ?? undefined;
      }
    } else if (body.fullName !== undefined) {
      resolvedFullName = resolveStudentFullName({ fullName: body.fullName }) ?? undefined;
    }

    const batchChanged = body.batchId !== undefined && body.batchId !== existing.batchId;
    let targetBatchRecord: {
      id: string;
      branchId: string;
      deletedAt?: Date | null;
      isArchived?: boolean;
      isActive?: boolean;
      branch?: { name?: string; isActive?: boolean; isArchived?: boolean } | null;
    } | null = null;

    if (batchChanged) {
      targetBatchRecord = await (typeof prisma.batch.findUnique === 'function'
        ? prisma.batch.findUnique({
            where: { id: body.batchId! },
            select: {
              id: true,
              branchId: true,
              deletedAt: true,
              isArchived: true,
              isActive: true,
              branch: { select: { name: true, isActive: true, isArchived: true } },
            },
          })
        : prisma.batch.findUniqueOrThrow({
            where: { id: body.batchId! },
            select: {
              id: true,
              branchId: true,
              deletedAt: true,
              isArchived: true,
              isActive: true,
              branch: { select: { name: true, isActive: true, isArchived: true } },
            },
          }));
      if (!targetBatchRecord) {
        res.status(404).json({ error: 'Selected batch not found' });
        return;
      }
      if (targetBatchRecord.deletedAt || !isBatchOperational(targetBatchRecord)) {
        res.status(409).json({
          error: 'Cannot transfer student into a deleted or archived batch. Restore the batch first.',
        });
        return;
      }
      if (targetBatchRecord.branchId !== existing.branchId && req.user!.roleType !== RoleType.SUPER_ADMIN) {
        res.status(400).json({ error: 'Selected batch belongs to a different branch.' });
        return;
      }
    }

    if (batchChanged && enrollmentSupported && targetBatchRecord) {
      try {
        const hasPersonalUpdates =
          nextFirstName !== undefined ||
          nextSurname !== undefined ||
          resolvedFullName !== undefined ||
          body.fatherName !== undefined ||
          body.motherName !== undefined ||
          body.dob !== undefined ||
          body.gender !== undefined ||
          body.mobile !== undefined ||
          body.alternateMobile !== undefined ||
          body.email !== undefined ||
          body.address !== undefined ||
          body.studentType !== undefined;

        if (hasPersonalUpdates) {
          await prisma.student.update({
            where: { id },
            data: {
              firstName: nextFirstName,
              surname: nextSurname,
              fullName: resolvedFullName,
              fatherName: body.fatherName !== undefined ? body.fatherName.trim() : undefined,
              motherName:
                body.motherName !== undefined ? (body.motherName?.trim() || null) : undefined,
              dob: body.dob ? validateRequiredDob(body.dob).date ?? new Date(body.dob) : undefined,
              gender: body.gender,
              mobile: body.mobile,
              alternateMobile:
                body.alternateMobile !== undefined ? (body.alternateMobile || null) : undefined,
              email: body.email || undefined,
              address: body.address !== undefined ? (body.address?.trim() || null) : undefined,
              studentType: body.studentType !== undefined ? body.studentType : undefined,
            },
          });
        }

        const prevEnrollment = await prisma.studentBatchEnrollment.findFirst({
          where: { studentId: id, batchId: existing.batchId },
          select: { id: true },
        });
        const nextRoll =
          body.rollNumber !== undefined
            ? normalizeRollNumber(body.rollNumber)
            : existing.rollNumber;

        const transferred = await enrollExistingStudentSafely({
          prisma,
          studentId: id,
          targetBatchId: body.batchId!,
          rollNumber: nextRoll || existing.studentCode,
          totalCourseFees: body.totalCourseFees ?? 0,
          discount: body.discount ?? 0,
          feeFrequency: body.feeFrequency ?? existing.feeFrequency,
          studentType: body.studentType ?? undefined,
          mode: targetBatchRecord.branchId !== existing.branchId ? 'TRANSFER' : 'PROMOTE',
          closePreviousEnrollmentId: prevEnrollment?.id,
          reason: body.reason,
          actor: {
            id: req.user!.id,
            fullName: req.user!.fullName,
            roleType: req.user!.roleType,
            branchId: req.user!.branchId,
            ipAddress: req.ip,
          },
        });

        res.json({
          ...transferred.student,
          enrollment: transferred.enrollment,
          studentReference: transferred.studentReference,
        });
        return;
      } catch (err) {
        if (err instanceof EnrollmentError) {
          res.status(err.statusCode).json({ error: err.message, code: err.code });
          return;
        }
        if (err instanceof AppError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        throw err;
      }
    }

    let normalizedRoll: string | null | undefined = undefined;
    if (body.rollNumber !== undefined || body.batchId !== undefined) {
      const nextRoll =
        body.rollNumber !== undefined ? normalizeRollNumber(body.rollNumber) : existing.rollNumber;
      const nextBatchId = body.batchId ?? existing.batchId;
      const targetBranchId = targetBatchRecord?.branchId ?? existing.branchId;
      if (body.rollNumber !== undefined) {
        normalizedRoll = nextRoll;
      }
      if (nextRoll) {
        const duplicateRoll = enrollmentSupported
          ? await prisma.studentBatchEnrollment.findFirst({
              where: {
                studentId: { not: id },
                branchId: targetBranchId,
                batchId: nextBatchId,
                rollNumber: { equals: nextRoll, mode: 'insensitive' },
              },
              select: { student: { select: { studentCode: true, fullName: true } } },
            })
          : await prisma.student.findFirst({
              where: {
                id: { not: id },
                branchId: targetBranchId,
                batchId: nextBatchId,
                rollNumber: { equals: nextRoll, mode: 'insensitive' },
              },
              select: { studentCode: true, fullName: true },
            });
        if (duplicateRoll) {
          const dupStudent =
            (duplicateRoll as { student?: { fullName: string; studentCode: string } }).student ??
            (duplicateRoll as { fullName: string; studentCode: string });
          res.status(409).json({
            error: `Roll Number ${nextRoll} is already assigned in this batch (${dupStudent.fullName} • ${dupStudent.studentCode}).`,
          });
          return;
        }
      }
    }

    const nextStatus =
      body.status ?? (body.isActive !== undefined ? (body.isActive ? StudentStatus.ACTIVE : StudentStatus.INACTIVE) : undefined);

    let updated;
    try {
      updated = await prisma.student.update({
        where: { id },
        data: {
          firstName: nextFirstName,
          surname: nextSurname,
          fullName: resolvedFullName,
          fatherName: body.fatherName !== undefined ? body.fatherName.trim() : undefined,
          motherName:
            body.motherName !== undefined ? (body.motherName?.trim() || null) : undefined,
          rollNumber: normalizedRoll,
          dob: body.dob ? validateRequiredDob(body.dob).date ?? new Date(body.dob) : undefined,
          gender: body.gender,
          mobile: body.mobile,
          alternateMobile:
            body.alternateMobile !== undefined ? (body.alternateMobile || null) : undefined,
          email: body.email || undefined,
          address: body.address !== undefined ? (body.address?.trim() || null) : undefined,
          branchId: targetBatchRecord?.branchId,
          courseId: body.courseId,
          classId: body.classId,
          batchId: body.batchId,
          studentType: body.studentType !== undefined ? body.studentType : undefined,
          status: nextStatus,
          isActive: nextStatus ? nextStatus === StudentStatus.ACTIVE : body.isActive,
        },
        include: {
          branch: { select: { name: true } },
          batch: { select: { code: true, name: true } },
        },
      });

      if (enrollmentSupported) {
        const currentEnrollment = await prisma.studentBatchEnrollment.findFirst({
          where: { studentId: id, batchId: updated.batchId },
          select: { id: true, rollNumber: true },
        });
        if (currentEnrollment) {
          const nextEnrRoll = normalizedRoll !== undefined ? normalizedRoll : currentEnrollment.rollNumber;
          const nextEnrRef = formatStudentReference({
            batchCode: updated.batch?.code,
            batchName: updated.batch?.name,
            branchName: updated.branch?.name,
            rollNumber: nextEnrRoll,
            studentCode: updated.studentCode,
          });
          await prisma.studentBatchEnrollment.update({
            where: { id: currentEnrollment.id },
            data: {
              rollNumber: nextEnrRoll,
              studentReferenceSnapshot: nextEnrRef,
              ...(nextStatus ? { status: nextStatus, isActive: nextStatus === StudentStatus.ACTIVE } : {}),
              ...(body.isActive !== undefined && !nextStatus ? { isActive: body.isActive } : {}),
            },
          });
          await syncStudentPrimaryProjectionTx(prisma, id);
        }
      }
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        res.status(409).json({ error: 'Duplicate Roll Number already exists in this batch.' });
        return;
      }
      throw err;
    }

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: updated.branchId,
      action: 'STUDENT_UPDATED',
      entityType: 'Student',
      entityId: updated.id,
      description: `Updated profile for ${updated.fullName} (${updated.studentCode})`,
      ipAddress: req.ip,
    });

    res.json({
      ...updated,
      studentReference: buildStudentReferenceFromRelations(updated),
    });
  }
);

router.patch(
  '/:id/deactivate',
  authenticate,
  requirePermission('canEditStudents'),
  async (req, res) => {
    const id = String(req.params.id);
    const allowed = await canAccessStudent(req.user!, id);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const body = (req.body as { enrollmentId?: unknown; batchId?: unknown } | undefined) ?? {};
    const targetEnrollmentId =
      typeof body.enrollmentId === 'string' && body.enrollmentId.trim()
        ? body.enrollmentId.trim()
        : undefined;
    const targetBatchId =
      typeof body.batchId === 'string' && body.batchId.trim()
        ? body.batchId.trim()
        : undefined;

    const current = await prisma.student.findUnique({ where: { id } });
    if (!current) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }

    if (!targetEnrollmentId && !targetBatchId) {
      if ((current as { isArchived?: boolean | null }).isArchived) {
        res.status(409).json({
          error: 'Archived student cannot be toggled via deactivate. Restore from Archive instead.',
        });
        return;
      }
      if (current.status === StudentStatus.LEFT) {
        res.status(409).json({
          error: 'Withdrawn student cannot be toggled via deactivate; historical records are preserved.',
        });
        return;
      }
    }

    try {
      const outcome = await prisma.$transaction(async (tx) => {
        const enrollmentAware = hasEnrollmentModel(tx);
        let targetedEnrollmentIdUsed: string | null = null;
        let targetedBatchIdUsed: string | null = null;
        let toggledActiveState = !current.isActive;
        let updatedStudent = current;

        if (enrollmentAware) {
          if (targetEnrollmentId || targetBatchId) {
            const targetEnr = await tx.studentBatchEnrollment.findFirst({
              where: {
                studentId: current.id,
                ...(targetEnrollmentId ? { id: targetEnrollmentId } : { batchId: targetBatchId }),
              },
            });
            if (!targetEnr) {
              throw new AppError(404, 'Enrollment not found for this student.');
            }
            if (
              req.user!.roleType !== RoleType.SUPER_ADMIN &&
              req.user!.branchId &&
              targetEnr.branchId !== req.user!.branchId
            ) {
              throw new AppError(403, 'Access denied: cannot update enrollment outside your branch.');
            }
            if (targetEnr.isArchived) {
              throw new AppError(
                409,
                'Archived enrollment cannot be toggled via deactivate. Restore from Archive instead.'
              );
            }
            if (targetEnr.status === StudentStatus.LEFT) {
              throw new AppError(
                409,
                'Withdrawn enrollment cannot be toggled via deactivate; historical records are preserved.'
              );
            }
            if (targetEnr.status === StudentStatus.COMPLETED) {
              throw new AppError(
                409,
                'Completed / promoted enrollment cannot be toggled via deactivate.'
              );
            }

            toggledActiveState = !targetEnr.isActive;
            targetedEnrollmentIdUsed = targetEnr.id;
            targetedBatchIdUsed = targetEnr.batchId;
            await tx.studentBatchEnrollment.update({
              where: { id: targetEnr.id },
              data: {
                isActive: toggledActiveState,
                status: toggledActiveState ? StudentStatus.ACTIVE : StudentStatus.INACTIVE,
              },
            });
          } else {
            toggledActiveState = !current.isActive;
            if (toggledActiveState === false) {
              await tx.studentBatchEnrollment.updateMany({
                where: {
                  studentId: current.id,
                  isArchived: false,
                  status: StudentStatus.ACTIVE,
                },
                data: {
                  isActive: false,
                  status: StudentStatus.INACTIVE,
                },
              });
            } else {
              await tx.studentBatchEnrollment.updateMany({
                where: {
                  studentId: current.id,
                  isArchived: false,
                  status: StudentStatus.INACTIVE,
                },
                data: {
                  isActive: true,
                  status: StudentStatus.ACTIVE,
                },
              });
            }
          }

          const sync = await syncStudentPrimaryProjectionTx(tx, current.id);
          if (!sync) {
            updatedStudent = await tx.student.update({
              where: { id: current.id },
              data: {
                isActive: toggledActiveState,
                status: toggledActiveState ? StudentStatus.ACTIVE : StudentStatus.INACTIVE,
              },
            });
          } else {
            updatedStudent =
              (await tx.student.findUnique({ where: { id: current.id } })) ?? current;
          }

          if (current.userId) {
            const shouldPortalBeActive = sync
              ? sync.anyOperationalNonLeft
              : updatedStudent.isActive;
            if (shouldPortalBeActive) {
              const pendingWelcome = await hasPendingOnboardingWelcome(current.userId, tx);
              if (!pendingWelcome) {
                await tx.user.update({
                  where: { id: current.userId },
                  data: { isActive: true },
                });
              }
            } else {
              await tx.user.update({
                where: { id: current.userId },
                data: { isActive: false },
              });
            }
          }
        } else {
          updatedStudent = await tx.student.update({
            where: { id: current.id },
            data: {
              isActive: toggledActiveState,
              status: toggledActiveState ? StudentStatus.ACTIVE : StudentStatus.INACTIVE,
            },
          });
          if (current.userId) {
            if (updatedStudent.isActive) {
              const pendingWelcome = await hasPendingOnboardingWelcome(current.userId, tx);
              if (!pendingWelcome) {
                await tx.user.update({
                  where: { id: current.userId },
                  data: { isActive: true },
                });
              }
            } else {
              await tx.user.update({
                where: { id: current.userId },
                data: { isActive: false },
              });
            }
          }
        }

        return {
          updatedStudent,
          toggledActiveState,
          targetedEnrollmentIdUsed,
          targetedBatchIdUsed,
        };
      });

      const actionActive =
        outcome.targetedEnrollmentIdUsed != null
          ? outcome.toggledActiveState
          : outcome.updatedStudent.isActive;

      await recordAuditLog({
        userId: req.user!.id,
        userName: req.user!.fullName,
        userRole: req.user!.roleType,
        branchId: outcome.updatedStudent.branchId,
        action: actionActive ? 'STUDENT_ACTIVATED' : 'STUDENT_DEACTIVATED',
        entityType: 'Student',
        entityId: outcome.updatedStudent.id,
        description: `${actionActive ? 'Activated' : 'Deactivated'} ${outcome.updatedStudent.fullName} (${outcome.updatedStudent.studentCode})${
          outcome.targetedBatchIdUsed ? ` for batch ${outcome.targetedBatchIdUsed}` : ''
        }`,
        metadata: outcome.targetedEnrollmentIdUsed
          ? {
              enrollmentId: outcome.targetedEnrollmentIdUsed,
              batchId: outcome.targetedBatchIdUsed,
              enrollmentIsActive: outcome.toggledActiveState,
              studentIsActive: outcome.updatedStudent.isActive,
            }
          : undefined,
        ipAddress: req.ip,
      });

      res.json(outcome.updatedStudent);
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      throw err;
    }
  }
);

const studentArchiveSchema = z
  .object({
    reason: z.string().trim().max(500, 'Archive reason must be 500 characters or fewer').optional(),
    enrollmentId: z.string().min(1).optional(),
  })
  .optional();

router.post(
  '/:id/archive',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  validateBody(studentArchiveSchema),
  async (req, res) => {
    try {
      const body = (req.body as { reason?: string; enrollmentId?: string } | undefined) ?? {};
      const result = await archiveStudentIndividually({
        prisma,
        studentId: String(req.params.id),
        enrollmentId: body.enrollmentId,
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
      if (err instanceof ArchiveError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  }
);

router.delete(
  '/:id',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    try {
      const body = (req.body as { reason?: string; enrollmentId?: string } | undefined) ?? {};
      const result = await archiveStudentIndividually({
        prisma,
        studentId: String(req.params.id),
        enrollmentId: body.enrollmentId,
        reason: body.reason || 'Archived individually by administrator',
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
  '/:id/restore',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    try {
      const body = (req.body as { enrollmentId?: string } | undefined) ?? {};
      const result = await restoreArchivedStudentSafely({
        prisma,
        studentId: String(req.params.id),
        enrollmentId: body.enrollmentId,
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
