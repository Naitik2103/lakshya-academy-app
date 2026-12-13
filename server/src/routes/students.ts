import bcrypt from 'bcryptjs';
import {
  FeeFrequency,
  FeeType,
  Gender,
  NotificationType,
  PaymentMethod,
  PaymentRecordStatus,
  RoleType,
  StudentStatus,
  StudentType,
} from '@prisma/client';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { canAccessStudent, requirePermission, resolveBranchFilter } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditLog } from '../services/auditLog.js';
import {
  isEmailDeliveryConfigured,
  normalizeEmailAddress,
  sendStudentWelcomeEmail,
} from '../services/emailOtpService.js';
import { computeFeeLedger, recalculateAssignmentTx, roundMoney } from '../services/feeCalculator.js';
import { notifyStudentAndParents } from '../services/notificationService.js';
import {
  markTemporaryPasswordRequiredTx,
  onboardingTempPasswordMarkerId,
} from '../services/onboardingService.js';
import { getAcademySettingsOrDefault } from '../services/pdfDesignSystem.js';
import { buildStudentProfilePdfBuffer } from '../services/reportPdf.js';
import { nextReceiptNumber, nextStudentCode } from '../services/sequenceService.js';
import { createRouter } from '../utils/createRouter.js';
import { manualPaymentMethodSchema, normalizeStudentTypeFilter } from '../utils/feeClassification.js';
import { amountToIndianWords } from '../utils/numberToWords.js';
import { generateTemporaryPassword } from '../utils/password.js';
import {
  resolveStudentFullName,
  validateOptionalMobile,
  validateOptionalName,
  validateRequiredMobile,
  validateRequiredName,
} from '../utils/studentValidation.js';

const router = createRouter();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
      'text/csv',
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

const createStudentSchema = z
  .object({
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    fullName: z.string().optional(),
    fatherName: z.string().optional(),
    motherName: z.string().optional().nullable(),
    dob: z.string().optional().nullable(),
    gender: z.nativeEnum(Gender).default(Gender.OTHER),
    mobile: z.string({ required_error: 'Mobile number is required' }),
    alternateMobile: z.string().optional().nullable(),
    email: z.string().email().optional().or(z.literal('')),
    avatarUrl: z.string().optional().nullable(),
    address: z.string().optional(),
    branchId: z.string().min(1),
    courseId: z.string().min(1),
    classId: z.string().min(1),
    batchId: z.string().min(1),
    studentType: z.nativeEnum(StudentType, {
      errorMap: () => ({ message: 'Student type (Hosteller or Travelling) is required' }),
    }),
    academicYearId: z.string().optional(),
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
    const hasSplitNames = data.firstName !== undefined || data.lastName !== undefined;
    if (hasSplitNames) {
      const fnErr = validateRequiredName(data.firstName, 'First name');
      if (fnErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['firstName'], message: fnErr });
      const lnErr = validateRequiredName(data.lastName, 'Last name');
      if (lnErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lastName'], message: lnErr });
    }
    if (!hasSplitNames || data.fullName !== undefined) {
      const fullErr = validateRequiredName(data.fullName, 'Full name');
      if (fullErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fullName'], message: fullErr });
    }

    if (data.fatherName !== undefined) {
      const fatherErr = validateRequiredName(data.fatherName, "Father's name");
      if (fatherErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fatherName'], message: fatherErr });
    } else if (!data.parentName?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fatherName'], message: "Father's name is required" });
    }

    const motherErr = validateOptionalName(data.motherName, "Mother's name");
    if (motherErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['motherName'], message: motherErr });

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
    lastName: z.string().optional(),
    fullName: z.string().optional(),
    fatherName: z.string().optional(),
    motherName: z.string().optional().nullable(),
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
  })
  .superRefine((data, ctx) => {
    const hasSplitNames = data.firstName !== undefined || data.lastName !== undefined;
    if (hasSplitNames) {
      const fnErr = validateRequiredName(data.firstName, 'First name');
      if (fnErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['firstName'], message: fnErr });
      const lnErr = validateRequiredName(data.lastName, 'Last name');
      if (lnErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lastName'], message: lnErr });
    }
    if (data.fullName !== undefined) {
      const fullErr = validateRequiredName(data.fullName, 'Full name');
      if (fullErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fullName'], message: fullErr });
    }
    if (data.fatherName !== undefined) {
      const fatherErr = validateRequiredName(data.fatherName, "Father's name");
      if (fatherErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fatherName'], message: fatherErr });
    }
    if (data.motherName !== undefined) {
      const motherErr = validateOptionalName(data.motherName, "Mother's name");
      if (motherErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['motherName'], message: motherErr });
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

const commitImportSchema = z.object({
  overwriteExisting: z.boolean().default(false),
  branchId: z.string().optional(),
  rows: z
    .array(
      z
        .object({
          rowNumber: z.number().int(),
          studentCode: z.string().optional(),
          firstName: z.string().optional(),
          lastName: z.string().optional(),
          fullName: z.string().optional(),
          fatherName: z.string().optional(),
          motherName: z.string().optional(),
          mobile: z.string({ required_error: 'Mobile number is required' }),
          alternateMobile: z.string().optional(),
          email: z.string().optional(),
          gender: z.nativeEnum(Gender).default(Gender.OTHER),
          address: z.string().optional(),
          courseCodeOrName: z.string().optional(),
          batchCodeOrName: z.string().optional(),
          totalCourseFees: z.coerce.number().min(0),
          discount: z.coerce.number().min(0).default(0),
          status: z.nativeEnum(StudentStatus).default(StudentStatus.ACTIVE),
        })
        .superRefine((row, ctx) => {
          const hasSplitNames = row.firstName !== undefined || row.lastName !== undefined;
          if (hasSplitNames) {
            const fnErr = validateRequiredName(row.firstName, 'First name');
            if (fnErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['firstName'], message: fnErr });
            const lnErr = validateRequiredName(row.lastName, 'Last name');
            if (lnErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lastName'], message: lnErr });
          }
          if (!hasSplitNames || row.fullName !== undefined) {
            const fullErr = validateRequiredName(row.fullName, 'Full name');
            if (fullErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fullName'], message: fullErr });
          }
          const fatherErr = validateOptionalName(row.fatherName, "Father's name");
          if (fatherErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fatherName'], message: fatherErr });
          const motherErr = validateOptionalName(row.motherName, "Mother's name");
          if (motherErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['motherName'], message: motherErr });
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
  fullName: string;
  fatherName: string;
  motherName?: string;
  mobile: string;
  alternateMobile?: string;
  email?: string;
  gender: Gender;
  address?: string;
  courseCodeOrName?: string;
  batchCodeOrName?: string;
  totalCourseFees: number;
  discount: number;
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

    const where: Record<string, unknown> = {};
    if (scopedBranchId) where.branchId = scopedBranchId;
    if (courseId && courseId !== 'ALL') where.courseId = courseId;
    if (batchId && batchId !== 'ALL') where.batchId = batchId;
    const parsedStudentType = normalizeStudentTypeFilter(studentType);
    if (parsedStudentType !== undefined) where.studentType = parsedStudentType;

    if (req.user!.roleType === RoleType.TEACHER && !req.user!.permissions.canViewStudents) {
      where.batchId = { in: req.user!.assignedBatchIds };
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

    if (search) {
      where.OR = [
        { fullName: { contains: search, mode: 'insensitive' } },
        { fatherName: { contains: search, mode: 'insensitive' } },
        { studentCode: { contains: search, mode: 'insensitive' } },
        { mobile: { contains: search } },
        { email: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (status && status !== 'ALL') {
      if (status === 'ACTIVE' || status === 'INACTIVE' || status === 'COMPLETED' || status === 'LEFT') {
        where.status = status;
      } else {
        where.feeAssignments = { some: { status } };
      }
    }

    const orderDir = sortOrder === 'asc' ? 'asc' : 'desc';
    const orderBy =
      sortBy === 'name'
        ? { fullName: orderDir as 'asc' | 'desc' }
        : sortBy === 'admissionDate'
        ? { admissionDate: orderDir as 'asc' | 'desc' }
        : { createdAt: orderDir as 'asc' | 'desc' };

    const [total, students] = await Promise.all([
      prisma.student.count({ where }),
      prisma.student.findMany({
        where,
        skip: sortBy === 'outstandingAmount' ? undefined : (pageNum - 1) * limitNum,
        take: sortBy === 'outstandingAmount' ? undefined : limitNum,
        orderBy,
        include: {
          branch: { select: { id: true, name: true, code: true } },
          course: { select: { id: true, name: true } },
          academicClass: { select: { id: true, name: true } },
          batch: { select: { id: true, name: true, code: true } },
          parents: { include: { parent: true } },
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

    let mapped = students.map((s) => {
      const totalFees = s.feeAssignments.reduce((acc, f) => acc + Number(f.totalPayable), 0);
      const paidFees = s.feeAssignments.reduce((acc, f) => acc + Number(f.paidAmount), 0);
      const pendingFees = s.feeAssignments.reduce((acc, f) => acc + Number(f.remainingAmount), 0);
      const primaryStatus =
        s.feeAssignments.find((f) => f.status === 'OVERDUE')?.status ||
        s.feeAssignments.find((f) => f.status === 'PARTIAL')?.status ||
        s.feeAssignments.find((f) => f.status === 'PENDING')?.status ||
        (totalFees > 0 ? 'PAID' : 'PENDING');

      return {
        ...s,
        feeSummary: {
          totalFees,
          paidFees,
          pendingFees,
          status: primaryStatus,
        },
      };
    });

    if (sortBy === 'outstandingAmount') {
      mapped.sort((a, b) =>
        orderDir === 'asc'
          ? a.feeSummary.pendingFees - b.feeSummary.pendingFees
          : b.feeSummary.pendingFees - a.feeSummary.pendingFees
      );
      mapped = mapped.slice((pageNum - 1) * limitNum, pageNum * limitNum);
    }

    res.json({
      data: mapped,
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
  '/import/template',
  authenticate,
  requirePermission('canImportExcel'),
  async (_req, res) => {
    const sampleRows = [
      {
        'Student ID': '',
        'Full Name': 'Rohan Deshmukh',
        "Father's Name": 'Suresh Deshmukh',
        "Mother's Name": 'Sunita Deshmukh',
        Mobile: '9822001122',
        'Alternate Mobile': '9822001123',
        Email: 'rohan.deshmukh@example.com',
        Gender: 'MALE',
        Address: 'Kothrud, Pune 411038',
        Course: 'JEE Advanced Foundation',
        Batch: 'JEE-MORNING-A',
        'Total Fees': 75000,
        Discount: 5000,
        Status: 'ACTIVE',
      },
    ];

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(sampleRows);
    XLSX.utils.book_append_sheet(wb, ws, 'Students Template');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    res.setHeader('Content-Disposition', 'attachment; filename="lakshya-students-import-template.xlsx"');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buf);
  }
);

router.post(
  '/import/preview',
  authenticate,
  requirePermission('canImportExcel'),
  upload.single('file'),
  async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Please upload a .xlsx, .xls, or .csv spreadsheet file' });
      return;
    }

    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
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
      const rawFirstName = r['First Name'] ?? r['firstName'];
      const rawLastName = r['Last Name'] ?? r['lastName'];
      const rawFullName = String(r['Full Name'] || r['fullName'] || r['Name'] || '').trim();
      const firstNameStr = rawFirstName !== undefined ? String(rawFirstName).trim() : '';
      const lastNameStr = rawLastName !== undefined ? String(rawLastName).trim() : '';
      const fullName =
        firstNameStr || lastNameStr
          ? [firstNameStr, lastNameStr].filter(Boolean).join(' ')
          : rawFullName;
      const rawFather = String(r["Father's Name"] || r['Father Name'] || r['fatherName'] || '');
      const fatherName = rawFather.trim();
      const rawMother = String(r["Mother's Name"] || r['Mother Name'] || r['motherName'] || '');
      const motherName = rawMother.trim() || undefined;
      const rawMobileVal = r['Mobile'] ?? r['mobile'];
      const mobile = rawMobileVal === undefined || rawMobileVal === null ? '' : String(rawMobileVal);
      const rawAltVal = r['Alternate Mobile'] ?? r['alternateMobile'];
      const alternateMobile =
        rawAltVal === undefined || rawAltVal === null || rawAltVal === '' ? undefined : String(rawAltVal);
      const email = String(r['Email'] || r['email'] || '').trim() || undefined;
      const address = String(r['Address'] || r['address'] || '').trim() || undefined;
      const courseCodeOrName = String(r['Course'] || r['course'] || '').trim() || undefined;
      const batchCodeOrName = String(r['Batch'] || r['batch'] || '').trim() || undefined;
      const rawTotal = r['Total Fees'] ?? r['Total Course Fees'] ?? r['totalCourseFees'];
      const totalCourseFees = rawTotal === '' || rawTotal === undefined ? 0 : Number(rawTotal);
      const discount = Number(r['Discount'] || r['discount'] || 0);

      if (rawFirstName !== undefined && firstNameStr) {
        const fnErr = validateRequiredName(firstNameStr, 'First name');
        if (fnErr) errors.push(fnErr);
      }
      if (rawLastName !== undefined && lastNameStr) {
        const lnErr = validateRequiredName(lastNameStr, 'Last name');
        if (lnErr) errors.push(lnErr);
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
      const mobileErr = validateRequiredMobile(mobile, 'Mobile number');
      if (mobileErr) errors.push(mobileErr);
      const altErr = validateOptionalMobile(alternateMobile, 'Alternate mobile number');
      if (altErr) errors.push(altErr);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Invalid email format');
      if (Number.isNaN(totalCourseFees) || totalCourseFees < 0) errors.push('Total Fees must be a valid non-negative number');
      if (Number.isNaN(discount) || discount < 0 || discount > totalCourseFees) {
        errors.push('Discount must be between 0 and Total Fees');
      }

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
        fullName,
        fatherName,
        motherName,
        mobile,
        alternateMobile,
        email,
        gender: parseGender(r['Gender'] || r['gender']),
        address,
        courseCodeOrName,
        batchCodeOrName,
        totalCourseFees: Number.isNaN(totalCourseFees) ? 0 : totalCourseFees,
        discount: Number.isNaN(discount) ? 0 : discount,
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
  validateBody(commitImportSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof commitImportSchema>;
    const defaultYear = await prisma.academicYear.findFirst({ where: { isCurrent: true } });
    const scopedBranchId =
      req.user!.roleType === RoleType.BRANCH_ADMIN || (req.user!.roleType === RoleType.STAFF && req.user!.branchId)
        ? req.user!.branchId!
        : body.branchId || (await prisma.branch.findFirst({ where: { isActive: true } }))?.id;

    if (!defaultYear || !scopedBranchId) {
      res.status(400).json({ error: 'Active Branch and Academic Year are required before importing' });
      return;
    }

    const [courses, batches, defaultBatch, studentRole] = await Promise.all([
      prisma.course.findMany(),
      prisma.batch.findMany({ where: { branchId: scopedBranchId } }),
      prisma.batch.findFirst({ where: { branchId: scopedBranchId, isArchived: false } }),
      prisma.role.findUniqueOrThrow({ where: { name: RoleType.STUDENT } }),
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
          : courses.find((c) => c.id === matchedBatch.courseId);

        const courseId = matchedCourse?.id ?? matchedBatch.courseId;
        const classId = matchedBatch.classId;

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
              userId: null,
              fullName: resolvedRowName,
              fatherName: row.fatherName?.trim() || null,
              motherName: row.motherName?.trim() || null,
              mobile: row.mobile,
              alternateMobile: row.alternateMobile || null,
              email: normalizedRowEmail,
              gender: row.gender,
              address: row.address || null,
              branchId: scopedBranchId,
              courseId,
              classId,
              batchId: matchedBatch.id,
              academicYearId: defaultYear.id,
              totalCourseFees: row.totalCourseFees,
              discount: row.discount,
              feeFrequency: FeeFrequency.QUARTERLY,
              status: row.status,
              isActive: row.status === StudentStatus.ACTIVE,
            },
          });

          const due = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
          const ledger = computeFeeLedger({
            baseAmount: row.totalCourseFees,
            additionalCharges: 0,
            discountAmount: row.discount,
            verifiedPaymentsTotal: 0,
            dueDate: due,
          });

          await tx.studentFeeAssignment.create({
            data: {
              studentId: st.id,
              academicYearId: defaultYear.id,
              title: `${matchedCourse?.name ?? 'Course'} (${defaultYear.name})`,
              feeType: FeeType.COURSE,
              frequency: FeeFrequency.QUARTERLY,
              baseAmount: row.totalCourseFees,
              discountAmount: row.discount,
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

    const where: Record<string, unknown> = {};
    if (scopedBranchId) where.branchId = scopedBranchId;
    if (batchId && batchId !== 'ALL') where.batchId = batchId;
    if (courseId && courseId !== 'ALL') where.courseId = courseId;
    if (status && status !== 'ALL') {
      if (status === 'ACTIVE' || status === 'INACTIVE' || status === 'COMPLETED' || status === 'LEFT') {
        where.status = status;
      } else {
        where.feeAssignments = { some: { status } };
      }
    }
    if (search) {
      where.OR = [
        { fullName: { contains: search, mode: 'insensitive' } },
        { studentCode: { contains: search, mode: 'insensitive' } },
        { mobile: { contains: search } },
      ];
    }

    const students = await prisma.student.findMany({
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

    let rows = students.map((s) => {
      const totalPayable = s.feeAssignments.reduce((a, f) => a + Number(f.totalPayable), 0);
      const discount = s.feeAssignments.reduce(
        (a, f) => a + Number(f.discountAmount) + Number(f.scholarshipAmount),
        0
      );
      const paid = s.feeAssignments.reduce((a, f) => a + Number(f.paidAmount), 0);
      const remaining = s.feeAssignments.reduce((a, f) => a + Number(f.remainingAmount), 0);
      return {
        'Student ID': s.studentCode,
        'Full Name': s.fullName,
        "Father's Name": s.fatherName || s.parents[0]?.parent.fullName || '',
        Mobile: s.mobile,
        Email: s.email || '',
        Branch: s.branch.name,
        Course: s.course.name,
        Class: s.academicClass.name,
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
        : (req.body.branchId as string) || (await prisma.branch.findFirst())?.id;
    const defaultBatch = await prisma.batch.findFirst({
      where: defaultBranchId ? { branchId: defaultBranchId } : {},
    });

    if (!defaultYear || !defaultBranchId || !defaultBatch) {
      res.status(400).json({ error: 'Branch, Academic Year, and Batch must exist before importing students' });
      return;
    }

    const studentRole = await prisma.role.findUniqueOrThrow({ where: { name: RoleType.STUDENT } });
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

      const duplicate = await prisma.student.findFirst({ where: { mobile } });
      if (duplicate) {
        errors.push(`Row ${idx + 2}: Duplicate mobile ${mobile} (${duplicate.studentCode})`);
        continue;
      }

      const totalFee = Number(r['Total Fees'] || r['totalCourseFees'] || 68000);
      const discount = Number(r['Discount'] || r['discount'] || 0);

      try {
        await prisma.$transaction(async (tx) => {
          const studentCode = await nextStudentCode(tx, { branchId: defaultBranchId });
          const rawImportEmail = String(r['Email'] || r['email'] || '').trim();
          const normalizedImportEmail = rawImportEmail ? normalizeEmailAddress(rawImportEmail) : null;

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
              courseId: defaultBatch.courseId,
              classId: defaultBatch.classId,
              batchId: defaultBatch.id,
              academicYearId: defaultYear.id,
              totalCourseFees: totalFee,
              discount,
              feeFrequency: FeeFrequency.QUARTERLY,
            },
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
              academicYearId: defaultYear.id,
              title: 'Course Fee Assignment',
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

router.get('/:id', authenticate, async (req, res) => {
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
      feeAssignments: { orderBy: { dueDate: 'asc' } },
      payments: {
        orderBy: { paymentDate: 'desc' },
        include: {
          recordedBy: { select: { fullName: true } },
          receipt: true,
          transaction: true,
        },
      },
      receipts: { orderBy: { paymentDate: 'desc' } },
    },
  });

  if (!student) {
    res.status(404).json({ error: 'Student not found' });
    return;
  }

  if (req.user!.roleType === RoleType.TEACHER && !req.user!.teacherCanViewFees && !req.user!.permissions.canCollectFees) {
    res.json({
      ...student,
      feeAssignments: [],
      payments: [],
      receipts: [],
    });
    return;
  }

  const totalPayable = student.feeAssignments.reduce((s, a) => s + Number(a.totalPayable), 0);
  const totalPaid = student.feeAssignments.reduce((s, a) => s + Number(a.paidAmount), 0);
  const totalRemaining = student.feeAssignments.reduce((s, a) => s + Number(a.remainingAmount), 0);

  res.json({
    ...student,
    feeSummary: {
      totalPayable,
      totalPaid,
      totalRemaining,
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
      feeAssignments: { orderBy: { dueDate: 'asc' } },
      payments: {
        orderBy: { paymentDate: 'desc' },
        include: { receipt: { select: { receiptNumber: true } } },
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
    const branchId =
      req.user!.roleType === RoleType.BRANCH_ADMIN || (req.user!.roleType === RoleType.STAFF && req.user!.branchId)
        ? req.user!.branchId!
        : body.branchId;

    const resolvedFullName = resolveStudentFullName(body)!;
    const normalizedMobile = body.mobile;
    const rawEmail = body.email?.trim() || '';
    const normalizedEmail = rawEmail ? normalizeEmailAddress(rawEmail) : null;
    if (rawEmail && !normalizedEmail) {
      res.status(400).json({ error: 'Enter a valid student email address' });
      return;
    }

    const duplicateStudent = await prisma.student.findFirst({
      where: {
        OR: [
          { mobile: normalizedMobile },
          ...(normalizedEmail ? [{ email: { equals: normalizedEmail, mode: 'insensitive' as const } }] : []),
        ],
      },
      select: { id: true, studentCode: true, fullName: true, mobile: true },
    });

    if (duplicateStudent) {
      res.status(409).json({
        error: `A student with this mobile/email already exists (${duplicateStudent.fullName} • ${duplicateStudent.studentCode})`,
      });
      return;
    }

    if (normalizedEmail) {
      const existingPortalUser = await prisma.user.findFirst({
        where: {
          OR: [
            { email: { equals: normalizedEmail, mode: 'insensitive' } },
            { mobile: normalizedMobile },
          ],
        },
        select: { id: true },
      });
      if (existingPortalUser) {
        res.status(409).json({
          error: 'An account with this student email or mobile number already exists.',
        });
        return;
      }
    }

    const fatherName = (body.fatherName || body.parentName || '').trim();
    if (!fatherName) {
      res.status(400).json({ error: "Father's / Guardian's name is required" });
      return;
    }

    const parentMobile = normalizePhone(body.parentMobile || normalizedMobile);

    const academicYear = body.academicYearId
      ? await prisma.academicYear.findUniqueOrThrow({ where: { id: body.academicYearId } })
      : await prisma.academicYear.findFirstOrThrow({ where: { isCurrent: true } });

    const [studentRole, parentRole, course, batch] = await Promise.all([
      prisma.role.findUniqueOrThrow({ where: { name: RoleType.STUDENT } }),
      prisma.role.findUniqueOrThrow({ where: { name: RoleType.PARENT } }),
      prisma.course.findUniqueOrThrow({ where: { id: body.courseId } }),
      prisma.batch.findUniqueOrThrow({ where: { id: body.batchId } }),
    ]);

    const emailServiceReady = isEmailDeliveryConfigured();
    const shouldProvisionEmailPortal = Boolean(normalizedEmail && emailServiceReady);
    const studentTempPassword = shouldProvisionEmailPortal ? generateTemporaryPassword() : null;
    const studentPasswordHash = studentTempPassword
      ? await bcrypt.hash(studentTempPassword, 10)
      : null;
    const parentPasswordHash = body.parentEmail
      ? await bcrypt.hash(generateTemporaryPassword(), 10)
      : null;
    const dueDate = body.dueDate ? new Date(body.dueDate) : new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);

    const admissionYear = body.admissionDate
      ? new Date(body.admissionDate).getFullYear()
      : new Date().getFullYear();

    const created = await prisma.$transaction(async (tx) => {
      const studentCode = await nextStudentCode(tx, {
        branchId,
        year: Number.isFinite(admissionYear) ? admissionYear : new Date().getFullYear(),
      });

      let pendingStudentUserId: string | null = null;
      if (shouldProvisionEmailPortal && normalizedEmail && studentPasswordHash) {
        const studentUser = await tx.user.create({
          data: {
            email: normalizedEmail,
            mobile: normalizedMobile,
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
          userId: pendingStudentUserId,
          fullName: resolvedFullName,
          fatherName,
          motherName: body.motherName?.trim() || null,
          dob: body.dob ? new Date(body.dob) : null,
          gender: body.gender,
          mobile: normalizedMobile,
          alternateMobile: body.alternateMobile || null,
          email: normalizedEmail,
          avatarUrl: body.avatarUrl ?? null,
          address: body.address ?? null,
          branchId,
          courseId: body.courseId,
          classId: body.classId,
          batchId: body.batchId,
          studentType: body.studentType,
          academicYearId: academicYear.id,
          admissionDate: body.admissionDate ? new Date(body.admissionDate) : new Date(),
          totalCourseFees: body.totalCourseFees,
          discount: body.discount,
          feeFrequency: body.feeFrequency,
          status: body.status,
          isActive: body.status === StudentStatus.ACTIVE,
        },
      });

      let parent = await tx.parent.findUnique({ where: { mobile: parentMobile } });
      if (!parent) {
        let parentUserId: string | null = null;
        if (body.parentEmail && parentPasswordHash) {
          const normalizedParentEmail = normalizeEmailAddress(body.parentEmail);
          if (normalizedParentEmail) {
            const existingParentUser = await tx.user.findUnique({ where: { email: normalizedParentEmail } });
            if (!existingParentUser) {
              const pu = await tx.user.create({
                data: {
                  email: normalizedParentEmail,
                  mobile: parentMobile,
                  fullName: fatherName,
                  passwordHash: parentPasswordHash,
                  roleId: parentRole.id,
                  roleType: RoleType.PARENT,
                  branchId,
                },
              });
              parentUserId = pu.id;
            } else {
              parentUserId = existingParentUser.id;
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
          academicYearId: academicYear.id,
          title: `${course.name} (${academicYear.name})`,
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

      let initialReceipt = null;
      if (body.initialPayment && body.initialPayment.amount > 0) {
        if (body.initialPayment.amount > ledger.totalPayable) {
          throw new Error('Initial payment cannot exceed total payable fees');
        }
        const paymentDate = new Date();
        const payment = await tx.feePayment.create({
          data: {
            studentId: student.id,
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
          academicYearId: body.academicYearId,
          paymentDate,
        });
        initialReceipt = await tx.receipt.create({
          data: {
            receiptNumber,
            feePaymentId: payment.id,
            studentId: student.id,
            branchId,
            studentName: student.fullName,
            studentCode: student.studentCode,
            className: (await tx.academicClass.findUniqueOrThrow({ where: { id: body.classId } })).name,
            courseName: course.name,
            batchName: batch.name,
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
          message: `${student.fullName} (${student.studentCode}) admitted to ${course.name} • ${batch.name}.`,
          includeAdmins: true,
        },
        tx
      );

      return { student, initialReceipt, pendingStudentUserId };
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId,
      action: 'STUDENT_CREATED',
      entityType: 'Student',
      entityId: created.student.id,
      description: `Registered student ${created.student.fullName} (${created.student.studentCode})`,
      ipAddress: req.ip,
    });

    let onboarding: OnboardingResult;
    let studentResponse = created.student;

    if (!normalizedEmail) {
      onboarding = {
        status: 'ALTERNATIVE_ONBOARDING_REQUIRED',
        emailSent: false,
        loginEnabled: false,
        showOnboardingWelcome: false,
        message:
          'Student registered without an email address. Portal login requires an email address or an alternative onboarding method.',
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
        studentResponse = { ...created.student, userId: null };
      }
    }

    res.status(201).json({
      ...studentResponse,
      initialReceipt: created.initialReceipt,
      onboarding,
    });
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
    const conflictingUser = await prisma.user.findFirst({
      where: {
        ...(student.userId ? { id: { not: student.userId } } : {}),
        OR: [
          { email: { equals: normalizedEmail, mode: 'insensitive' } },
          { mobile: normalizedMobile },
        ],
      },
      select: { id: true },
    });
    if (conflictingUser) {
      res.status(409).json({
        error: 'An account with this email or mobile number already exists.',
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
              mobile: normalizedMobile,
              fullName: student.fullName,
              passwordHash,
              isActive: false,
            },
          })
        : await tx.user.create({
            data: {
              email: normalizedEmail,
              mobile: normalizedMobile,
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

    const body = req.body as z.infer<typeof updateStudentSchema>;
    const resolvedFullName =
      body.firstName !== undefined || body.lastName !== undefined || body.fullName !== undefined
        ? resolveStudentFullName(body) ?? undefined
        : undefined;

    const nextStatus =
      body.status ?? (body.isActive !== undefined ? (body.isActive ? StudentStatus.ACTIVE : StudentStatus.INACTIVE) : undefined);

    const updated = await prisma.student.update({
      where: { id },
      data: {
        fullName: resolvedFullName,
        fatherName: body.fatherName !== undefined ? body.fatherName.trim() : undefined,
        motherName:
          body.motherName !== undefined ? (body.motherName?.trim() || null) : undefined,
        dob: body.dob ? new Date(body.dob) : undefined,
        gender: body.gender,
        mobile: body.mobile,
        alternateMobile:
          body.alternateMobile !== undefined ? (body.alternateMobile || null) : undefined,
        email: body.email || undefined,
        address: body.address,
        courseId: body.courseId,
        classId: body.classId,
        batchId: body.batchId,
        studentType: body.studentType !== undefined ? body.studentType : undefined,
        status: nextStatus,
        isActive: nextStatus ? nextStatus === StudentStatus.ACTIVE : body.isActive,
      },
    });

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

    res.json(updated);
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

    const current = await prisma.student.findUniqueOrThrow({ where: { id } });
    const nextActive = !current.isActive;
    const updated = await prisma.student.update({
      where: { id: current.id },
      data: {
        isActive: nextActive,
        status: nextActive ? StudentStatus.ACTIVE : StudentStatus.INACTIVE,
      },
    });

    if (updated.userId) {
      await prisma.user.update({
        where: { id: updated.userId },
        data: { isActive: updated.isActive },
      });
    }

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleType,
      branchId: updated.branchId,
      action: updated.isActive ? 'STUDENT_ACTIVATED' : 'STUDENT_DEACTIVATED',
      entityType: 'Student',
      entityId: updated.id,
      description: `${updated.isActive ? 'Activated' : 'Deactivated'} ${updated.fullName} (${updated.studentCode})`,
      ipAddress: req.ip,
    });

    res.json(updated);
  }
);

export default router;
