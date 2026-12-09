import 'dotenv/config';
import {
  FeeFrequency,
  FeeStatus,
  FeeType,
  Gender,
  PaymentMethod,
  PaymentRecordStatus,
  PrismaClient,
  RoleType,
  StudentStatus,
} from '@prisma/client';
import bcrypt from 'bcryptjs';
import { amountToIndianWords } from '../utils/numberToWords.js';

export function assertLocalDevEnvironment(dbUrl = process.env.DATABASE_URL || '') {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Demo payment student LA-TEST-0001 cannot be seeded in production.');
  }
  const lower = dbUrl.toLowerCase();
  const looksLocal =
    lower.includes('localhost') || lower.includes('127.0.0.1') || lower.includes('::1');
  if (!looksLocal || lower.includes('neon.tech') || lower.includes('supabase')) {
    throw new Error(
      'Refusing to seed LA-TEST-0001: DATABASE_URL must point to a local development PostgreSQL database.'
    );
  }
}

export async function resetDemoPaymentStudent(prisma: PrismaClient) {
  assertLocalDevEnvironment();

  const [branch, currentYear, studentRole, parentRole, superAdmin] = await Promise.all([
    prisma.branch.findFirstOrThrow({ where: { isActive: true }, orderBy: { createdAt: 'asc' } }),
    prisma.academicYear.findFirstOrThrow({ where: { isCurrent: true } }),
    prisma.role.findUniqueOrThrow({ where: { name: RoleType.STUDENT } }),
    prisma.role.findUniqueOrThrow({ where: { name: RoleType.PARENT } }),
    prisma.user.findFirst({ where: { roleType: RoleType.SUPER_ADMIN }, orderBy: { createdAt: 'asc' } }),
  ]);

  const passwordHash = await bcrypt.hash('Password@123', 10);

  const demoCourse = await prisma.course.upsert({
    where: { code: 'DEMO-RZP' },
    update: { name: 'Demo Razorpay Course', defaultFee: 20000, isActive: true },
    create: {
      code: 'DEMO-RZP',
      name: 'Demo Razorpay Course',
      description: 'Isolated demo course for Razorpay payment lifecycle testing',
      durationMonths: 12,
      defaultFee: 20000,
      branchId: branch.id,
      isActive: true,
    },
  });

  let demoClass = await prisma.academicClass.findFirst({
    where: { courseId: demoCourse.id, branchId: branch.id, name: 'Demo Batch Class' },
  });
  if (!demoClass) {
    demoClass = await prisma.academicClass.create({
      data: {
        name: 'Demo Batch Class',
        level: 'Test & Demo',
        courseId: demoCourse.id,
        branchId: branch.id,
      },
    });
  }

  const demoBatch = await prisma.batch.upsert({
    where: { code: 'DEMO-BATCH-01' },
    update: {
      name: 'Demo Batch',
      courseId: demoCourse.id,
      classId: demoClass.id,
      branchId: branch.id,
      academicYearId: currentYear.id,
      defaultFee: 20000,
      isActive: true,
      isArchived: false,
    },
    create: {
      code: 'DEMO-BATCH-01',
      name: 'Demo Batch',
      timing: '10:00 AM - 12:00 PM',
      capacity: 30,
      courseId: demoCourse.id,
      classId: demoClass.id,
      branchId: branch.id,
      academicYearId: currentYear.id,
      defaultFee: 20000,
    },
  });

  const demoStudentUser = await prisma.user.upsert({
    where: { email: 'demo.student@student.lakshya.edu.in' },
    update: {
      mobile: '9999900001',
      fullName: 'Demo Student',
      passwordHash,
      roleId: studentRole.id,
      roleType: RoleType.STUDENT,
      branchId: branch.id,
      isActive: true,
    },
    create: {
      email: 'demo.student@student.lakshya.edu.in',
      mobile: '9999900001',
      passwordHash,
      fullName: 'Demo Student',
      roleId: studentRole.id,
      roleType: RoleType.STUDENT,
      branchId: branch.id,
    },
  });

  const demoParentUser = await prisma.user.upsert({
    where: { email: 'demo.parent@gmail.com' },
    update: {
      mobile: '9999900002',
      fullName: 'Demo Parent',
      passwordHash,
      roleId: parentRole.id,
      roleType: RoleType.PARENT,
      branchId: branch.id,
      isActive: true,
    },
    create: {
      email: 'demo.parent@gmail.com',
      mobile: '9999900002',
      passwordHash,
      fullName: 'Demo Parent',
      roleId: parentRole.id,
      roleType: RoleType.PARENT,
      branchId: branch.id,
    },
  });

  const demoParent = await prisma.parent.upsert({
    where: { mobile: '9999900002' },
    update: {
      userId: demoParentUser.id,
      fullName: 'Demo Parent',
      email: 'demo.parent@gmail.com',
    },
    create: {
      userId: demoParentUser.id,
      fullName: 'Demo Parent',
      mobile: '9999900002',
      email: 'demo.parent@gmail.com',
      occupation: 'Test Guardian',
      address: 'Demo Campus, Pune',
    },
  });

  const student = await prisma.student.upsert({
    where: { studentCode: 'LA-TEST-0001' },
    update: {
      userId: demoStudentUser.id,
      fullName: 'Demo Student',
      fatherName: 'Demo Parent',
      mobile: '9999900001',
      email: 'demo.student@student.lakshya.edu.in',
      branchId: branch.id,
      courseId: demoCourse.id,
      classId: demoClass.id,
      batchId: demoBatch.id,
      academicYearId: currentYear.id,
      totalCourseFees: 20000,
      discount: 0,
      feeFrequency: FeeFrequency.ONE_TIME,
      status: StudentStatus.ACTIVE,
      isActive: true,
    },
    create: {
      studentCode: 'LA-TEST-0001',
      userId: demoStudentUser.id,
      fullName: 'Demo Student',
      fatherName: 'Demo Parent',
      gender: Gender.OTHER,
      mobile: '9999900001',
      email: 'demo.student@student.lakshya.edu.in',
      address: 'Demo Campus, Pune 411004',
      branchId: branch.id,
      courseId: demoCourse.id,
      classId: demoClass.id,
      batchId: demoBatch.id,
      academicYearId: currentYear.id,
      admissionDate: new Date('2026-06-01'),
      totalCourseFees: 20000,
      discount: 0,
      feeFrequency: FeeFrequency.ONE_TIME,
      status: StudentStatus.ACTIVE,
    },
  });

  await prisma.studentParent.upsert({
    where: { studentId_parentId: { studentId: student.id, parentId: demoParent.id } },
    update: { relation: 'Parent', isPrimary: true },
    create: { studentId: student.id, parentId: demoParent.id, relation: 'Parent', isPrimary: true },
  });

  // Reset ONLY LA-TEST-0001 ledgers/transactions/receipts so Demo Student starts cleanly at 20,000 / 5,000 paid / 15,000 pending
  await prisma.$transaction(async (tx) => {
    await tx.notification.deleteMany({ where: { studentId: student.id } });
    await tx.paymentLink.deleteMany({ where: { studentId: student.id } });
    await tx.receipt.deleteMany({ where: { studentId: student.id } });
    await tx.paymentTransaction.deleteMany({ where: { studentId: student.id } });
    await tx.feePayment.deleteMany({ where: { studentId: student.id } });
    await tx.studentFeeAssignment.deleteMany({ where: { studentId: student.id } });

    const dueDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const assignment = await tx.studentFeeAssignment.create({
      data: {
        studentId: student.id,
        academicYearId: currentYear.id,
        title: `Demo Batch Course Fee (${currentYear.name})`,
        feeType: FeeType.COURSE,
        frequency: FeeFrequency.ONE_TIME,
        baseAmount: 20000,
        additionalCharges: 0,
        discountAmount: 0,
        scholarshipAmount: 0,
        lateFeeAmount: 0,
        totalPayable: 20000,
        paidAmount: 5000,
        remainingAmount: 15000,
        status: FeeStatus.PARTIAL,
        dueDate,
        notes: 'Isolated Razorpay test student fee ledger',
      },
    });

    const initialPaymentDate = new Date('2026-06-05T10:30:00Z');
    const payment = await tx.feePayment.create({
      data: {
        studentId: student.id,
        feeAssignmentId: assignment.id,
        branchId: branch.id,
        amount: 5000,
        paymentDate: initialPaymentDate,
        paymentMethod: PaymentMethod.UPI,
        referenceNumber: 'UPI-DEMO-5000-INIT',
        idempotencyKey: 'demo-student-initial-5000',
        status: PaymentRecordStatus.VERIFIED,
        notes: 'Previously paid baseline amount for Demo Student',
        recordedByUserId: superAdmin?.id ?? null,
      },
    });

    await tx.receipt.create({
      data: {
        receiptNumber: `LA/${currentYear.name}/T0001`,
        feePaymentId: payment.id,
        studentId: student.id,
        branchId: branch.id,
        studentName: student.fullName,
        studentCode: student.studentCode,
        className: demoClass.name,
        courseName: demoCourse.name,
        batchName: demoBatch.name,
        totalCourseFees: 20000,
        previouslyPaid: 0,
        amountPaid: 5000,
        amountInWords: amountToIndianWords(5000),
        paymentMethod: PaymentMethod.UPI,
        previousBalance: 20000,
        remainingBalance: 15000,
        transactionRef: 'UPI-DEMO-5000-INIT',
        paymentDate: initialPaymentDate,
        issuedBy: superAdmin?.fullName || 'Arjun Mehta',
      },
    });
  });

  return student;
}

const isDirectRun = process.argv[1]?.includes('seedDemoPaymentStudent');
if (isDirectRun) {
  const prisma = new PrismaClient();
  resetDemoPaymentStudent(prisma)
    .then((st) => {
      console.log(
        `Demo payment student ready: ${st.fullName} (${st.studentCode}) | Total INR 20,000 | Paid INR 5,000 | Pending INR 15,000`
      );
    })
    .catch((err) => {
      console.error('Failed to seed demo payment student:', err);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
