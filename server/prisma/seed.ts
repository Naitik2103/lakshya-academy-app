import { PrismaClient, RoleType, Gender, FeeFrequency, FeeType, FeeStatus, PaymentMethod, PaymentRecordStatus, NotificationType } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { resetDemoPaymentStudent } from '../src/scripts/seedDemoPaymentStudent.js';

const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error(
      'Demo seed script cannot run in production. Use `npm run bootstrap:admin` for initial production Super Admin setup.'
    );
  }
  console.log('Seeding Lakshya Academy development database...');

  // Clean existing data in dependency order
  await prisma.activityLog.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.receipt.deleteMany();
  await prisma.paymentTransaction.deleteMany();
  await prisma.feePayment.deleteMany();
  await prisma.studentFeeAssignment.deleteMany();
  await prisma.feeStructure.deleteMany();
  await prisma.studentParent.deleteMany();
  await prisma.parent.deleteMany();
  await prisma.student.deleteMany();
  await prisma.teacherBatch.deleteMany();
  await prisma.teacher.deleteMany();
  await prisma.batch.deleteMany();
  await prisma.academicClass.deleteMany();
  await prisma.course.deleteMany();
  await prisma.academicYear.deleteMany();
  await prisma.user.deleteMany();
  await prisma.branch.deleteMany();
  await prisma.rolePermission.deleteMany();
  await prisma.permission.deleteMany();
  await prisma.role.deleteMany();
  await prisma.academySettings.deleteMany();

  // 1. Academy Settings
  await prisma.academySettings.create({
    data: {
      id: 'default',
      academyName: 'Lakshya Academy',
      tagline: 'Precision Learning & Academic Excellence',
      email: 'admissions@lakshyaacademy.edu.in',
      phone: '+91 20 2553 8400',
      website: 'https://lakshyaacademy.edu.in',
      address: '4th Floor, Academic Chambers, Fergusson College Road, Pune 411004',
      gstNumber: '27AABCL4829K1Z5',
      receiptPrefix: 'LA-RCP',
      receiptFooterNote: 'This is a system-generated official fee receipt from Lakshya Academy. Fees once paid are subject to academy refund policy.',
      authorizedSignatory: 'Controller of Finance & Admissions',
      defaultLateFee: 250,
      reminderDaysBefore: 5,
      reminderOnDueDate: true,
      reminderDaysAfter: 3,
      enableSmsReminders: false,
      enableWhatsappReminders: false,
    },
  });

  // 2. Roles & Permissions
  const permissionsData = [
    { code: 'branches.manage', module: 'Branches', description: 'Create, edit, and deactivate branches' },
    { code: 'students.manage', module: 'Students', description: 'Create, edit, import, and deactivate students' },
    { code: 'students.view', module: 'Students', description: 'View student profiles and academic records' },
    { code: 'teachers.manage', module: 'Teachers', description: 'Manage teachers, subjects, and batch assignments' },
    { code: 'fees.configure', module: 'Fees', description: 'Configure fee structures and discounts' },
    { code: 'payments.record', module: 'Payments', description: 'Record offline payments and corrections' },
    { code: 'payments.online', module: 'Payments', description: 'Initiate online Razorpay fee payments' },
    { code: 'receipts.view', module: 'Receipts', description: 'View and download official PDF receipts' },
    { code: 'reports.view', module: 'Reports', description: 'View financial analytics and export reports' },
    { code: 'settings.manage', module: 'Settings', description: 'Modify academy settings and permissions' },
    { code: 'logs.view', module: 'Activity Logs', description: 'View system-wide audit logs' },
  ];

  const createdPerms: Record<string, string> = {};
  for (const p of permissionsData) {
    const perm = await prisma.permission.create({ data: p });
    createdPerms[p.code] = perm.id;
  }

  const roleDefs: { name: RoleType; label: string; description: string; perms: string[] }[] = [
    {
      name: RoleType.SUPER_ADMIN,
      label: 'Super Admin',
      description: 'Full academy-wide governance across all branches, finance, and settings',
      perms: Object.keys(createdPerms),
    },
    {
      name: RoleType.BRANCH_ADMIN,
      label: 'Branch Admin',
      description: 'Complete operational control within assigned branch',
      perms: ['students.manage', 'students.view', 'teachers.manage', 'fees.configure', 'payments.record', 'receipts.view', 'reports.view', 'logs.view'],
    },
    {
      name: RoleType.TEACHER,
      label: 'Teacher / Faculty',
      description: 'Access to assigned batches, students, and academic schedules',
      perms: ['students.view'],
    },
    {
      name: RoleType.STUDENT,
      label: 'Student',
      description: 'Self-service academic profile, fee ledger, online payments, and receipts',
      perms: ['payments.online', 'receipts.view'],
    },
    {
      name: RoleType.PARENT,
      label: 'Parent / Guardian',
      description: 'Linked children overview, fee tracking, online payments, and receipts',
      perms: ['payments.online', 'receipts.view'],
    },
  ];

  const roles: Record<RoleType, string> = {} as Record<RoleType, string>;
  for (const r of roleDefs) {
    const role = await prisma.role.create({
      data: { name: r.name, label: r.label, description: r.description },
    });
    roles[r.name] = role.id;
    for (const code of r.perms) {
      await prisma.rolePermission.create({
        data: { roleId: role.id, permissionId: createdPerms[code], enabled: true },
      });
    }
  }

  // 3. Branches
  const puneBranch = await prisma.branch.create({
    data: {
      code: 'PUN-01',
      name: 'Pune Main Campus',
      address: '4th Floor, Academic Chambers, FC Road, Shivajinagar',
      city: 'Pune',
      state: 'Maharashtra',
      pincode: '411004',
      phone: '+91 20 2553 8401',
      email: 'pune@lakshyaacademy.edu.in',
      isActive: true,
    },
  });

  const blrBranch = await prisma.branch.create({
    data: {
      code: 'BLR-02',
      name: 'Bengaluru Koramangala',
      address: '80 Feet Road, 4th Block, Koramangala',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560034',
      phone: '+91 80 4112 9200',
      email: 'bengaluru@lakshyaacademy.edu.in',
      isActive: true,
    },
  });

  const delBranch = await prisma.branch.create({
    data: {
      code: 'DEL-03',
      name: 'Delhi South Extension',
      address: 'B-24, South Extension Part II',
      city: 'New Delhi',
      state: 'Delhi',
      pincode: '110049',
      phone: '+91 11 4602 7700',
      email: 'delhi@lakshyaacademy.edu.in',
      isActive: true,
    },
  });

  // 4. Academic Years
  await prisma.academicYear.create({
    data: {
      name: '2025-26',
      startDate: new Date('2025-04-01'),
      endDate: new Date('2026-03-31'),
      isCurrent: false,
      isActive: true,
    },
  });

  const currentYear = await prisma.academicYear.create({
    data: {
      name: '2026-27',
      startDate: new Date('2026-04-01'),
      endDate: new Date('2027-03-31'),
      isCurrent: true,
      isActive: true,
    },
  });

  // 5. Courses, Classes, Batches
  const jeeCourse = await prisma.course.create({
    data: {
      code: 'JEE-ADV',
      name: 'JEE Main & Advanced Integrated',
      description: 'Comprehensive 2-year engineering entrance preparation with weekly rank tests and mentor clinics.',
      durationMonths: 24,
      defaultFee: 145000,
      branchId: null,
      isActive: true,
    },
  });

  const neetCourse = await prisma.course.create({
    data: {
      code: 'NEET-UG',
      name: 'NEET UG Medical Excellence',
      description: 'Intensive Physics, Chemistry, and Biology coaching tailored for medical entrance top ranks.',
      durationMonths: 24,
      defaultFee: 135000,
      branchId: null,
      isActive: true,
    },
  });

  const foundationCourse = await prisma.course.create({
    data: {
      code: 'FOUND-10',
      name: 'Class 10 Board & Olympiad',
      description: 'Strong conceptual foundation for Board exams, NTSE, and Science/Math Olympiads.',
      durationMonths: 12,
      defaultFee: 68000,
      branchId: null,
      isActive: true,
    },
  });

  const caCourse = await prisma.course.create({
    data: {
      code: 'COMM-CA',
      name: 'Commerce & CA Foundation',
      description: 'Structured Accountancy, Business Economics, and Quantitative Aptitude track.',
      durationMonths: 12,
      defaultFee: 76000,
      branchId: null,
      isActive: true,
    },
  });

  const puneClass12Jee = await prisma.academicClass.create({
    data: { name: 'Class 12 Science', level: 'Senior Secondary', courseId: jeeCourse.id, branchId: puneBranch.id },
  });
  const puneClass10 = await prisma.academicClass.create({
    data: { name: 'Class 10 Foundation', level: 'Secondary', courseId: foundationCourse.id, branchId: puneBranch.id },
  });
  const blrClass12Neet = await prisma.academicClass.create({
    data: { name: 'Class 12 Medical', level: 'Senior Secondary', courseId: neetCourse.id, branchId: blrBranch.id },
  });
  const blrClass11Jee = await prisma.academicClass.create({
    data: { name: 'Class 11 Science', level: 'Senior Secondary', courseId: jeeCourse.id, branchId: blrBranch.id },
  });
  const delClass12Comm = await prisma.academicClass.create({
    data: { name: 'Class 12 Commerce', level: 'Senior Secondary', courseId: caCourse.id, branchId: delBranch.id },
  });

  const batchPunJeeA = await prisma.batch.create({
    data: {
      code: 'PUN-JEE-M1',
      name: 'Sankalp Morning Batch',
      timing: '07:30 AM - 11:30 AM',
      capacity: 45,
      courseId: jeeCourse.id,
      classId: puneClass12Jee.id,
      branchId: puneBranch.id,
      academicYearId: currentYear.id,
    },
  });

  const batchPunFdn = await prisma.batch.create({
    data: {
      code: 'PUN-FDN-E1',
      name: 'Udaan Evening Batch',
      timing: '04:30 PM - 07:00 PM',
      capacity: 35,
      courseId: foundationCourse.id,
      classId: puneClass10.id,
      branchId: puneBranch.id,
      academicYearId: currentYear.id,
    },
  });

  const batchBlrNeet = await prisma.batch.create({
    data: {
      code: 'BLR-NEET-M1',
      name: 'Apex Medical Morning',
      timing: '08:00 AM - 12:00 PM',
      capacity: 40,
      courseId: neetCourse.id,
      classId: blrClass12Neet.id,
      branchId: blrBranch.id,
      academicYearId: currentYear.id,
    },
  });

  const batchBlrJee = await prisma.batch.create({
    data: {
      code: 'BLR-JEE-E1',
      name: 'Zenith Evening Batch',
      timing: '04:00 PM - 07:30 PM',
      capacity: 40,
      courseId: jeeCourse.id,
      classId: blrClass11Jee.id,
      branchId: blrBranch.id,
      academicYearId: currentYear.id,
    },
  });

  const batchDelComm = await prisma.batch.create({
    data: {
      code: 'DEL-CA-M1',
      name: 'Artha Commerce Morning',
      timing: '08:30 AM - 11:30 AM',
      capacity: 35,
      courseId: caCourse.id,
      classId: delClass12Comm.id,
      branchId: delBranch.id,
      academicYearId: currentYear.id,
    },
  });

  // 6. Users (Super Admin, Branch Admins, Teachers)
  const passwordHash = await bcrypt.hash('Password@123', 10);

  const superAdmin = await prisma.user.create({
    data: {
      email: 'arjun.mehta@lakshyaacademy.edu.in',
      mobile: '9822011001',
      passwordHash,
      fullName: 'Arjun Mehta',
      roleId: roles.SUPER_ADMIN,
      roleType: RoleType.SUPER_ADMIN,
      branchId: null,
      isActive: true,
    },
  });

  const puneAdmin = await prisma.user.create({
    data: {
      email: 'priya.deshmukh@lakshyaacademy.edu.in',
      mobile: '9822011002',
      passwordHash,
      fullName: 'Priya Deshmukh',
      roleId: roles.BRANCH_ADMIN,
      roleType: RoleType.BRANCH_ADMIN,
      branchId: puneBranch.id,
      isActive: true,
    },
  });

  const blrAdmin = await prisma.user.create({
    data: {
      email: 'karthik.rao@lakshyaacademy.edu.in',
      mobile: '9845011003',
      passwordHash,
      fullName: 'Karthik Rao',
      roleId: roles.BRANCH_ADMIN,
      roleType: RoleType.BRANCH_ADMIN,
      branchId: blrBranch.id,
      isActive: true,
    },
  });

  const delAdmin = await prisma.user.create({
    data: {
      email: 'neha.kapoor@lakshyaacademy.edu.in',
      mobile: '9811011004',
      passwordHash,
      fullName: 'Neha Kapoor',
      roleId: roles.BRANCH_ADMIN,
      roleType: RoleType.BRANCH_ADMIN,
      branchId: delBranch.id,
      isActive: true,
    },
  });

  // Teachers
  const teacherConfigs = [
    {
      email: 'rohit.sharma@lakshyaacademy.edu.in',
      mobile: '9823012001',
      fullName: 'Prof. Rohit Sharma',
      code: 'TCH-PUN-01',
      branchId: puneBranch.id,
      subjects: ['Physics', 'Mechanics'],
      qualification: 'M.Tech, IIT Bombay',
      exp: 9,
      batches: [{ batchId: batchPunJeeA.id, classId: puneClass12Jee.id, subject: 'Physics' }],
    },
    {
      email: 'ananya.iyer@lakshyaacademy.edu.in',
      mobile: '9823012002',
      fullName: 'Dr. Ananya Iyer',
      code: 'TCH-PUN-02',
      branchId: puneBranch.id,
      subjects: ['Chemistry', 'Science Foundation'],
      qualification: 'Ph.D. Organic Chemistry',
      exp: 7,
      batches: [
        { batchId: batchPunJeeA.id, classId: puneClass12Jee.id, subject: 'Chemistry' },
        { batchId: batchPunFdn.id, classId: puneClass10.id, subject: 'Science' },
      ],
    },
    {
      email: 'vikram.nair@lakshyaacademy.edu.in',
      mobile: '9845112003',
      fullName: 'Prof. Vikram Nair',
      code: 'TCH-BLR-01',
      branchId: blrBranch.id,
      subjects: ['Mathematics', 'Calculus'],
      qualification: 'M.Sc. Mathematics, IISc',
      exp: 11,
      batches: [{ batchId: batchBlrJee.id, classId: blrClass11Jee.id, subject: 'Mathematics' }],
    },
    {
      email: 'meera.joshi@lakshyaacademy.edu.in',
      mobile: '9845112004',
      fullName: 'Dr. Meera Joshi',
      code: 'TCH-BLR-02',
      branchId: blrBranch.id,
      subjects: ['Biology', 'Botany & Zoology'],
      qualification: 'MBBS, Academic Mentor',
      exp: 8,
      batches: [{ batchId: batchBlrNeet.id, classId: blrClass12Neet.id, subject: 'Biology' }],
    },
    {
      email: 'kavita.singh@lakshyaacademy.edu.in',
      mobile: '9811212005',
      fullName: 'CA Kavita Singh',
      code: 'TCH-DEL-01',
      branchId: delBranch.id,
      subjects: ['Accountancy', 'Business Economics'],
      qualification: 'Chartered Accountant (FCA)',
      exp: 10,
      batches: [{ batchId: batchDelComm.id, classId: delClass12Comm.id, subject: 'Accountancy' }],
    },
  ];

  for (const t of teacherConfigs) {
    const user = await prisma.user.create({
      data: {
        email: t.email,
        mobile: t.mobile,
        passwordHash,
        fullName: t.fullName,
        roleId: roles.TEACHER,
        roleType: RoleType.TEACHER,
        branchId: t.branchId,
      },
    });
    const teacher = await prisma.teacher.create({
      data: {
        userId: user.id,
        employeeCode: t.code,
        branchId: t.branchId,
        subjects: t.subjects,
        qualification: t.qualification,
        experienceYears: t.exp,
        canManageAttendance: true,
        canViewFees: false,
      },
    });
    for (const tb of t.batches) {
      await prisma.teacherBatch.create({
        data: { teacherId: teacher.id, batchId: tb.batchId, classId: tb.classId, subject: tb.subject },
      });
    }
  }

  // 7. Fee Structures
  const fsJeePune = await prisma.feeStructure.create({
    data: {
      name: 'JEE Integrated Annual Fee 2026-27',
      feeType: FeeType.COURSE,
      frequency: FeeFrequency.QUARTERLY,
      amount: 145000,
      lateFeeAmount: 500,
      dueDayOfMonth: 10,
      branchId: puneBranch.id,
      courseId: jeeCourse.id,
      classId: puneClass12Jee.id,
      academicYearId: currentYear.id,
    },
  });

  const fsFdnPune = await prisma.feeStructure.create({
    data: {
      name: 'Class 10 Foundation Annual Fee',
      feeType: FeeType.COURSE,
      frequency: FeeFrequency.QUARTERLY,
      amount: 68000,
      lateFeeAmount: 250,
      dueDayOfMonth: 10,
      branchId: puneBranch.id,
      courseId: foundationCourse.id,
      classId: puneClass10.id,
      academicYearId: currentYear.id,
    },
  });

  const fsNeetBlr = await prisma.feeStructure.create({
    data: {
      name: 'NEET Medical Integrated Fee',
      feeType: FeeType.COURSE,
      frequency: FeeFrequency.QUARTERLY,
      amount: 135000,
      lateFeeAmount: 500,
      dueDayOfMonth: 10,
      branchId: blrBranch.id,
      courseId: neetCourse.id,
      classId: blrClass12Neet.id,
      academicYearId: currentYear.id,
    },
  });

  const fsCommDel = await prisma.feeStructure.create({
    data: {
      name: 'Commerce & CA Foundation Fee',
      feeType: FeeType.COURSE,
      frequency: FeeFrequency.YEARLY,
      amount: 76000,
      lateFeeAmount: 300,
      dueDayOfMonth: 15,
      branchId: delBranch.id,
      courseId: caCourse.id,
      classId: delClass12Comm.id,
      academicYearId: currentYear.id,
    },
  });

  // 8. Parents (Primary demo parent has 2 children)
  const parentRajeshUser = await prisma.user.create({
    data: {
      email: 'rajesh.kulkarni@gmail.com',
      mobile: '9822900101',
      passwordHash,
      fullName: 'Rajesh Kulkarni',
      roleId: roles.PARENT,
      roleType: RoleType.PARENT,
      branchId: puneBranch.id,
    },
  });

  const parentRajesh = await prisma.parent.create({
    data: {
      userId: parentRajeshUser.id,
      fullName: 'Rajesh Kulkarni',
      mobile: '9822900101',
      email: 'rajesh.kulkarni@gmail.com',
      occupation: 'Senior Engineering Manager',
      address: 'Kothrud, Pune 411038',
    },
  });

  const parentSunitaUser = await prisma.user.create({
    data: {
      email: 'sunita.menon@gmail.com',
      mobile: '9845900202',
      passwordHash,
      fullName: 'Sunita Menon',
      roleId: roles.PARENT,
      roleType: RoleType.PARENT,
      branchId: blrBranch.id,
    },
  });

  const parentSunita = await prisma.parent.create({
    data: {
      userId: parentSunitaUser.id,
      fullName: 'Sunita Menon',
      mobile: '9845900202',
      email: 'sunita.menon@gmail.com',
      occupation: 'Architect',
      address: 'Indiranagar, Bengaluru 560038',
    },
  });

  // 9. Students + Fee Assignments + Real Verified Payments + Receipts
  interface StudentSeed {
    code: string;
    name: string;
    email: string;
    mobile: string;
    gender: Gender;
    branchId: string;
    courseId: string;
    courseName: string;
    classId: string;
    className: string;
    batchId: string;
    feeStructureId: string;
    totalFee: number;
    discount: number;
    additional: number;
    frequency: FeeFrequency;
    admissionDate: string;
    dueDate: string;
    payments: { amount: number; method: PaymentMethod; date: string; ref: string }[];
    parentId?: string;
    parentName: string;
    parentMobile: string;
    city: string;
  }

  const studentSeeds: StudentSeed[] = [
    {
      code: 'LA-2026-0001',
      name: 'Aarav Kulkarni',
      email: 'aarav.kulkarni@student.lakshya.edu.in',
      mobile: '9822801001',
      gender: Gender.MALE,
      branchId: puneBranch.id,
      courseId: jeeCourse.id,
      courseName: jeeCourse.name,
      classId: puneClass12Jee.id,
      className: puneClass12Jee.name,
      batchId: batchPunJeeA.id,
      feeStructureId: fsJeePune.id,
      totalFee: 145000,
      discount: 10000,
      additional: 0,
      frequency: FeeFrequency.QUARTERLY,
      admissionDate: '2026-05-12',
      dueDate: '2026-12-05',
      payments: [
        { amount: 70000, method: PaymentMethod.ONLINE_GATEWAY, date: '2026-06-04', ref: 'pay_RzpJune001' },
        { amount: 35000, method: PaymentMethod.UPI, date: '2026-09-08', ref: 'UPI-4251889012' },
      ],
      parentId: parentRajesh.id,
      parentName: 'Rajesh Kulkarni',
      parentMobile: '9822900101',
      city: 'Kothrud, Pune',
    },
    {
      code: 'LA-2026-0002',
      name: 'Diya Kulkarni',
      email: 'diya.kulkarni@student.lakshya.edu.in',
      mobile: '9822801002',
      gender: Gender.FEMALE,
      branchId: puneBranch.id,
      courseId: foundationCourse.id,
      courseName: foundationCourse.name,
      classId: puneClass10.id,
      className: puneClass10.name,
      batchId: batchPunFdn.id,
      feeStructureId: fsFdnPune.id,
      totalFee: 68000,
      discount: 5000,
      additional: 0,
      frequency: FeeFrequency.QUARTERLY,
      admissionDate: '2026-05-18',
      dueDate: '2026-11-15',
      payments: [
        { amount: 63000, method: PaymentMethod.BANK_TRANSFER, date: '2026-06-15', ref: 'NEFT-HDFC88291' },
      ],
      parentId: parentRajesh.id,
      parentName: 'Rajesh Kulkarni',
      parentMobile: '9822900101',
      city: 'Kothrud, Pune',
    },
    {
      code: 'LA-2026-0003',
      name: 'Ishaan Patwardhan',
      email: 'ishaan.p@student.lakshya.edu.in',
      mobile: '9822801003',
      gender: Gender.MALE,
      branchId: puneBranch.id,
      courseId: jeeCourse.id,
      courseName: jeeCourse.name,
      classId: puneClass12Jee.id,
      className: puneClass12Jee.name,
      batchId: batchPunJeeA.id,
      feeStructureId: fsJeePune.id,
      totalFee: 145000,
      discount: 0,
      additional: 1500,
      frequency: FeeFrequency.QUARTERLY,
      admissionDate: '2026-06-05',
      dueDate: '2026-11-10', // Overdue
      payments: [
        { amount: 50000, method: PaymentMethod.CHEQUE, date: '2026-06-12', ref: 'CHQ-004918' },
      ],
      parentName: 'Milind Patwardhan',
      parentMobile: '9822900303',
      city: 'Deccan, Pune',
    },
    {
      code: 'LA-2026-0004',
      name: 'Saanvi Gokhale',
      email: 'saanvi.g@student.lakshya.edu.in',
      mobile: '9822801004',
      gender: Gender.FEMALE,
      branchId: puneBranch.id,
      courseId: jeeCourse.id,
      courseName: jeeCourse.name,
      classId: puneClass12Jee.id,
      className: puneClass12Jee.name,
      batchId: batchPunJeeA.id,
      feeStructureId: fsJeePune.id,
      totalFee: 145000,
      discount: 15000,
      additional: 0,
      frequency: FeeFrequency.YEARLY,
      admissionDate: '2026-07-02',
      dueDate: '2026-10-10',
      payments: [
        { amount: 130000, method: PaymentMethod.ONLINE_GATEWAY, date: '2026-07-05', ref: 'pay_RzpJuly004' },
      ],
      parentName: 'Prakash Gokhale',
      parentMobile: '9822900404',
      city: 'Aundh, Pune',
    },
    {
      code: 'LA-2026-0005',
      name: 'Rohan Joshi',
      email: 'rohan.joshi@student.lakshya.edu.in',
      mobile: '9822801005',
      gender: Gender.MALE,
      branchId: puneBranch.id,
      courseId: foundationCourse.id,
      courseName: foundationCourse.name,
      classId: puneClass10.id,
      className: puneClass10.name,
      batchId: batchPunFdn.id,
      feeStructureId: fsFdnPune.id,
      totalFee: 68000,
      discount: 0,
      additional: 0,
      frequency: FeeFrequency.QUARTERLY,
      admissionDate: '2026-08-14',
      dueDate: '2026-12-10',
      payments: [
        { amount: 34000, method: PaymentMethod.CASH, date: '2026-08-15', ref: 'CASH-PUN-091' },
      ],
      parentName: 'Deepak Joshi',
      parentMobile: '9822900505',
      city: 'Baner, Pune',
    },
    {
      code: 'LA-2026-0006',
      name: 'Aditi Menon',
      email: 'aditi.menon@student.lakshya.edu.in',
      mobile: '9845802001',
      gender: Gender.FEMALE,
      branchId: blrBranch.id,
      courseId: neetCourse.id,
      courseName: neetCourse.name,
      classId: blrClass12Neet.id,
      className: blrClass12Neet.name,
      batchId: batchBlrNeet.id,
      feeStructureId: fsNeetBlr.id,
      totalFee: 135000,
      discount: 10000,
      additional: 0,
      frequency: FeeFrequency.QUARTERLY,
      admissionDate: '2026-06-08',
      dueDate: '2026-12-03',
      payments: [
        { amount: 65000, method: PaymentMethod.UPI, date: '2026-06-10', ref: 'UPI-BLR-88210' },
        { amount: 30000, method: PaymentMethod.ONLINE_GATEWAY, date: '2026-10-12', ref: 'pay_RzpOct006' },
      ],
      parentId: parentSunita.id,
      parentName: 'Sunita Menon',
      parentMobile: '9845900202',
      city: 'Indiranagar, Bengaluru',
    },
    {
      code: 'LA-2026-0007',
      name: 'Siddhant Hegde',
      email: 'siddhant.h@student.lakshya.edu.in',
      mobile: '9845802002',
      gender: Gender.MALE,
      branchId: blrBranch.id,
      courseId: neetCourse.id,
      courseName: neetCourse.name,
      classId: blrClass12Neet.id,
      className: blrClass12Neet.name,
      batchId: batchBlrNeet.id,
      feeStructureId: fsNeetBlr.id,
      totalFee: 135000,
      discount: 5000,
      additional: 0,
      frequency: FeeFrequency.YEARLY,
      admissionDate: '2026-07-19',
      dueDate: '2026-08-10',
      payments: [
        { amount: 130000, method: PaymentMethod.BANK_TRANSFER, date: '2026-07-22', ref: 'RTGS-ICICI7712' },
      ],
      parentName: 'Raghu Hegde',
      parentMobile: '9845900707',
      city: 'HSR Layout, Bengaluru',
    },
    {
      code: 'LA-2026-0008',
      name: 'Nandini Reddy',
      email: 'nandini.r@student.lakshya.edu.in',
      mobile: '9845802003',
      gender: Gender.FEMALE,
      branchId: blrBranch.id,
      courseId: jeeCourse.id,
      courseName: jeeCourse.name,
      classId: blrClass11Jee.id,
      className: blrClass11Jee.name,
      batchId: batchBlrJee.id,
      feeStructureId: fsJeePune.id,
      totalFee: 145000,
      discount: 0,
      additional: 2000,
      frequency: FeeFrequency.QUARTERLY,
      admissionDate: '2026-08-22',
      dueDate: '2026-11-05', // Overdue
      payments: [
        { amount: 45000, method: PaymentMethod.UPI, date: '2026-08-25', ref: 'UPI-BLR-91022' },
      ],
      parentName: 'Srinivas Reddy',
      parentMobile: '9845900808',
      city: 'Koramangala, Bengaluru',
    },
    {
      code: 'LA-2026-0009',
      name: 'Pranav Shetty',
      email: 'pranav.s@student.lakshya.edu.in',
      mobile: '9845802004',
      gender: Gender.MALE,
      branchId: blrBranch.id,
      courseId: neetCourse.id,
      courseName: neetCourse.name,
      classId: blrClass12Neet.id,
      className: blrClass12Neet.name,
      batchId: batchBlrNeet.id,
      feeStructureId: fsNeetBlr.id,
      totalFee: 135000,
      discount: 0,
      additional: 0,
      frequency: FeeFrequency.QUARTERLY,
      admissionDate: '2026-10-03',
      dueDate: '2026-12-15',
      payments: [
        { amount: 45000, method: PaymentMethod.ONLINE_GATEWAY, date: '2026-11-06', ref: 'pay_RzpNov009' },
      ],
      parentName: 'Harish Shetty',
      parentMobile: '9845900909',
      city: 'Jayanagar, Bengaluru',
    },
    {
      code: 'LA-2026-0010',
      name: 'Kabir Malhotra',
      email: 'kabir.m@student.lakshya.edu.in',
      mobile: '9811803001',
      gender: Gender.MALE,
      branchId: delBranch.id,
      courseId: caCourse.id,
      courseName: caCourse.name,
      classId: delClass12Comm.id,
      className: delClass12Comm.name,
      batchId: batchDelComm.id,
      feeStructureId: fsCommDel.id,
      totalFee: 76000,
      discount: 6000,
      additional: 0,
      frequency: FeeFrequency.YEARLY,
      admissionDate: '2026-09-09',
      dueDate: '2026-10-01',
      payments: [
        { amount: 70000, method: PaymentMethod.ONLINE_GATEWAY, date: '2026-09-12', ref: 'pay_RzpSep010' },
      ],
      parentName: 'Sanjay Malhotra',
      parentMobile: '9811901010',
      city: 'Greater Kailash, New Delhi',
    },
    {
      code: 'LA-2026-0011',
      name: 'Anika Verma',
      email: 'anika.v@student.lakshya.edu.in',
      mobile: '9811803002',
      gender: Gender.FEMALE,
      branchId: delBranch.id,
      courseId: caCourse.id,
      courseName: caCourse.name,
      classId: delClass12Comm.id,
      className: delClass12Comm.name,
      batchId: batchDelComm.id,
      feeStructureId: fsCommDel.id,
      totalFee: 76000,
      discount: 0,
      additional: 0,
      frequency: FeeFrequency.QUARTERLY,
      admissionDate: '2026-10-14',
      dueDate: '2026-12-08',
      payments: [
        { amount: 38000, method: PaymentMethod.UPI, date: '2026-11-11', ref: 'UPI-DEL-33912' },
      ],
      parentName: 'Rajiv Verma',
      parentMobile: '9811901111',
      city: 'Lajpat Nagar, New Delhi',
    },
    {
      code: 'LA-2026-0012',
      name: 'Vivaan Khanna',
      email: 'vivaan.k@student.lakshya.edu.in',
      mobile: '9811803003',
      gender: Gender.MALE,
      branchId: delBranch.id,
      courseId: caCourse.id,
      courseName: caCourse.name,
      classId: delClass12Comm.id,
      className: delClass12Comm.name,
      batchId: batchDelComm.id,
      feeStructureId: fsCommDel.id,
      totalFee: 76000,
      discount: 0,
      additional: 500,
      frequency: FeeFrequency.QUARTERLY,
      admissionDate: '2026-11-02',
      dueDate: '2026-11-20', // Overdue, 0 paid
      payments: [],
      parentName: 'Amit Khanna',
      parentMobile: '9811901212',
      city: 'Defence Colony, New Delhi',
    },
    {
      code: 'LA-2026-0013',
      name: 'Tanvi Deshpande',
      email: 'tanvi.d@student.lakshya.edu.in',
      mobile: '9822801006',
      gender: Gender.FEMALE,
      branchId: puneBranch.id,
      courseId: jeeCourse.id,
      courseName: jeeCourse.name,
      classId: puneClass12Jee.id,
      className: puneClass12Jee.name,
      batchId: batchPunJeeA.id,
      feeStructureId: fsJeePune.id,
      totalFee: 145000,
      discount: 5000,
      additional: 0,
      frequency: FeeFrequency.QUARTERLY,
      admissionDate: '2026-11-10',
      dueDate: '2026-12-20',
      payments: [
        { amount: 75000, method: PaymentMethod.ONLINE_GATEWAY, date: '2026-11-18', ref: 'pay_RzpNov013' },
      ],
      parentName: 'Sunil Deshpande',
      parentMobile: '9822901313',
      city: 'Viman Nagar, Pune',
    },
  ];

  let receiptSeq = 1001;
  const now = new Date('2026-11-29T12:00:00Z');

  for (const s of studentSeeds) {
    const studentUser = await prisma.user.create({
      data: {
        email: s.email,
        mobile: s.mobile,
        passwordHash,
        fullName: s.name,
        roleId: roles.STUDENT,
        roleType: RoleType.STUDENT,
        branchId: s.branchId,
      },
    });

    const student = await prisma.student.create({
      data: {
        studentCode: s.code,
        userId: studentUser.id,
        fullName: s.name,
        dob: new Date('2009-04-14'),
        gender: s.gender,
        mobile: s.mobile,
        email: s.email,
        address: s.city,
        branchId: s.branchId,
        courseId: s.courseId,
        classId: s.classId,
        batchId: s.batchId,
        academicYearId: currentYear.id,
        admissionDate: new Date(s.admissionDate),
        totalCourseFees: s.totalFee,
        discount: s.discount,
        feeFrequency: s.frequency,
      },
    });

    if (s.parentId) {
      await prisma.studentParent.create({
        data: { studentId: student.id, parentId: s.parentId, relation: 'Father / Mother', isPrimary: true },
      });
    } else {
      const p = await prisma.parent.create({
        data: {
          fullName: s.parentName,
          mobile: s.parentMobile,
          address: s.city,
        },
      });
      await prisma.studentParent.create({
        data: { studentId: student.id, parentId: p.id, relation: 'Father', isPrimary: true },
      });
    }

    const totalPayable = Math.max(0, s.totalFee + s.additional - s.discount);
    const totalPaid = s.payments.reduce((acc, p) => acc + p.amount, 0);
    const remaining = Math.max(0, totalPayable - totalPaid);
    const due = new Date(s.dueDate);
    let status: FeeStatus = FeeStatus.PENDING;
    if (remaining <= 0) status = FeeStatus.PAID;
    else if (due < now) status = FeeStatus.OVERDUE;
    else if (totalPaid > 0) status = FeeStatus.PARTIAL;

    const assignment = await prisma.studentFeeAssignment.create({
      data: {
        studentId: student.id,
        feeStructureId: s.feeStructureId,
        academicYearId: currentYear.id,
        title: `${s.courseName} (2026-27)`,
        feeType: FeeType.COURSE,
        frequency: s.frequency,
        baseAmount: s.totalFee,
        additionalCharges: s.additional,
        discountAmount: s.discount,
        scholarshipAmount: 0,
        lateFeeAmount: 0,
        totalPayable,
        paidAmount: totalPaid,
        remainingAmount: remaining,
        status,
        dueDate: due,
      },
    });

    let runningBalance = totalPayable;
    for (const p of s.payments) {
      const prevBal = runningBalance;
      runningBalance = Math.max(0, prevBal - p.amount);

      const payment = await prisma.feePayment.create({
        data: {
          studentId: student.id,
          feeAssignmentId: assignment.id,
          branchId: s.branchId,
          amount: p.amount,
          paymentDate: new Date(p.date),
          paymentMethod: p.method,
          referenceNumber: p.ref,
          status: PaymentRecordStatus.VERIFIED,
          recordedByUserId: superAdmin.id,
        },
      });

      if (p.method === PaymentMethod.ONLINE_GATEWAY) {
        await prisma.paymentTransaction.create({
          data: {
            feePaymentId: payment.id,
            studentId: student.id,
            feeAssignmentId: assignment.id,
            branchId: s.branchId,
            gateway: 'RAZORPAY',
            gatewayOrderId: `order_${p.ref}`,
            gatewayPaymentId: p.ref,
            gatewaySignature: 'verified_seed_hmac',
            amount: p.amount,
            currency: 'INR',
            status: PaymentRecordStatus.VERIFIED,
            methodDetail: 'UPI / NetBanking',
            verifiedAt: new Date(p.date),
          },
        });
      }

      const rcpNo = `LA-RCP-2026-${receiptSeq++}`;
      await prisma.receipt.create({
        data: {
          receiptNumber: rcpNo,
          feePaymentId: payment.id,
          studentId: student.id,
          branchId: s.branchId,
          studentName: s.name,
          studentCode: s.code,
          className: s.className,
          courseName: s.courseName,
          amountPaid: p.amount,
          paymentMethod: p.method,
          previousBalance: prevBal,
          remainingBalance: runningBalance,
          transactionRef: p.ref,
          paymentDate: new Date(p.date),
          issuedBy: 'Arjun Mehta',
        },
      });
    }

    // Notifications for students & linked parent users
    if (status === FeeStatus.OVERDUE) {
      await prisma.notification.create({
        data: {
          userId: studentUser.id,
          studentId: student.id,
          type: NotificationType.OVERDUE_FEE,
          title: 'Fee Installment Overdue',
          message: `An amount of INR ${remaining.toLocaleString('en-IN')} is overdue since ${s.dueDate}. Please clear the balance to avoid late fees.`,
        },
      });
    } else if (status === FeeStatus.PARTIAL) {
      await prisma.notification.create({
        data: {
          userId: studentUser.id,
          studentId: student.id,
          type: NotificationType.UPCOMING_DUE,
          title: 'Upcoming Fee Installment',
          message: `Your next fee balance of INR ${remaining.toLocaleString('en-IN')} is due on ${s.dueDate}.`,
        },
      });
    }
  }

  // Parent & Admin Notifications
  await prisma.notification.createMany({
    data: [
      {
        userId: parentRajeshUser.id,
        type: NotificationType.UPCOMING_DUE,
        title: 'Upcoming Fee Due for Aarav Kulkarni',
        message: 'Balance of INR 30,000 for JEE Main & Advanced Integrated is due on 2026-12-05.',
      },
      {
        userId: parentRajeshUser.id,
        type: NotificationType.RECEIPT_GENERATED,
        title: 'Official Receipt Issued for Diya Kulkarni',
        message: 'Full payment receipt for Class 10 Board & Olympiad (INR 63,000) is available for download.',
      },
      {
        userId: superAdmin.id,
        type: NotificationType.OVERDUE_FEE,
        title: '3 Accounts Marked Overdue',
        message: 'Three student fee accounts across Pune, Bengaluru, and Delhi require follow-up.',
      },
      {
        userId: puneAdmin.id,
        type: NotificationType.ADMIN_UPDATE,
        title: 'New Admission Recorded',
        message: 'Tanvi Deshpande (LA-2026-0013) joined Sankalp Morning Batch with initial payment of INR 75,000.',
      },
    ],
  });

  // Activity Logs
  await prisma.activityLog.createMany({
    data: [
      {
        userId: superAdmin.id,
        userName: 'Arjun Mehta',
        userRole: 'SUPER_ADMIN',
        branchId: puneBranch.id,
        action: 'STUDENT_CREATED',
        entityType: 'Student',
        description: 'Registered Tanvi Deshpande (LA-2026-0013) in Pune Main Campus',
      },
      {
        userId: superAdmin.id,
        userName: 'Arjun Mehta',
        userRole: 'SUPER_ADMIN',
        branchId: puneBranch.id,
        action: 'PAYMENT_RECORDED',
        entityType: 'FeePayment',
        description: 'Verified online payment of INR 75,000 for Tanvi Deshpande (LA-2026-0013)',
      },
      {
        userId: blrAdmin.id,
        userName: 'Karthik Rao',
        userRole: 'BRANCH_ADMIN',
        branchId: blrBranch.id,
        action: 'RECEIPT_GENERATED',
        entityType: 'Receipt',
        description: 'Issued official receipt for Pranav Shetty (INR 45,000)',
      },
      {
        userId: delAdmin.id,
        userName: 'Neha Kapoor',
        userRole: 'BRANCH_ADMIN',
        branchId: delBranch.id,
        action: 'PAYMENT_RECORDED',
        entityType: 'FeePayment',
        description: 'Recorded UPI payment of INR 38,000 for Anika Verma (LA-2026-0011)',
      },
    ],
  });

  // Isolated Razorpay Test Student (local dev/test only)
  if (process.env.NODE_ENV !== 'production') {
    await resetDemoPaymentStudent(prisma);
  }

  console.log('Seed completed successfully.');
}

main()
  .catch((err) => {
    console.error('Seed error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
