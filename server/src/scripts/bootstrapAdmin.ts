import { PrismaClient, RoleType } from '@prisma/client';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config();

const prisma = new PrismaClient();

const PERMISSIONS_DATA = [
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

const ROLE_DEFS: { name: RoleType; label: string; description: string; perms: string[] }[] = [
  {
    name: RoleType.SUPER_ADMIN,
    label: 'Super Admin',
    description: 'Full academy-wide governance across all branches, finance, and settings',
    perms: PERMISSIONS_DATA.map((p) => p.code),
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

async function bootstrapProductionAdmin() {
  const email = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  const fullName = (process.env.SUPER_ADMIN_NAME || '').trim();
  const mobile = (process.env.SUPER_ADMIN_MOBILE || '').trim() || null;
  const password = process.env.SUPER_ADMIN_PASSWORD || '';

  if (!email || !fullName || !password) {
    throw new Error(
      'Missing required environment variables: SUPER_ADMIN_EMAIL, SUPER_ADMIN_NAME, and SUPER_ADMIN_PASSWORD must be set.'
    );
  }
  if (password.length < 10 || password === 'Password@123') {
    throw new Error(
      'SUPER_ADMIN_PASSWORD must be at least 10 characters and cannot use the development demo password.'
    );
  }

  // 1. Idempotently ensure AcademySettings (preserve existing records; never use Pune defaults or Super Admin email)
  const academyName = (process.env.ACADEMY_NAME || '').trim() || 'Lakshya Academy';
  const academyTagline = (process.env.ACADEMY_TAGLINE || '').trim() || 'HERE WE CREATE AWAKENED MINDS';
  const academyEmail = (process.env.ACADEMY_EMAIL || '').trim().toLowerCase();
  const academyPhone = (process.env.ACADEMY_PHONE || '').trim();
  const academyWebsite = (process.env.ACADEMY_WEBSITE || '').trim();
  const academyAddress = (process.env.ACADEMY_ADDRESS || '').trim() || '18-24, Madhuram Complex, Unai';

  await prisma.academySettings.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      academyName,
      tagline: academyTagline,
      email: academyEmail,
      phone: academyPhone,
      website: academyWebsite,
      address: academyAddress,
    },
  });

  // 2. Idempotently ensure Permissions & Roles
  const permIds: Record<string, string> = {};
  for (const p of PERMISSIONS_DATA) {
    const perm = await prisma.permission.upsert({
      where: { code: p.code },
      update: {},
      create: p,
    });
    permIds[p.code] = perm.id;
  }

  let superAdminRoleId = '';
  for (const r of ROLE_DEFS) {
    const role = await prisma.role.upsert({
      where: { name: r.name },
      update: {},
      create: { name: r.name, label: r.label, description: r.description },
    });
    if (r.name === RoleType.SUPER_ADMIN) {
      superAdminRoleId = role.id;
    }
    for (const code of r.perms) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: permIds[code] } },
        update: {},
        create: { roleId: role.id, permissionId: permIds[code], enabled: true },
      });
    }
  }

  // 3. Ensure at least one active Academic Year exists
  const existingYear = await prisma.academicYear.findFirst({ where: { isCurrent: true } });
  if (!existingYear) {
    await prisma.academicYear.upsert({
      where: { name: '2026-27' },
      update: { isCurrent: true },
      create: {
        name: '2026-27',
        startDate: new Date('2026-04-01'),
        endDate: new Date('2027-03-31'),
        isCurrent: true,
        isActive: true,
      },
    });
  }

  // 4. Create initial Super Admin if none exists with that email or role
  const existingAdmin = await prisma.user.findFirst({
    where: {
      OR: [{ email }, { roleType: RoleType.SUPER_ADMIN }],
    },
  });

  if (existingAdmin) {
    console.log(`Super Admin already exists (${existingAdmin.email}). Preserving existing user data.`);
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const created = await prisma.user.create({
    data: {
      email,
      mobile,
      fullName,
      passwordHash,
      roleId: superAdminRoleId,
      roleType: RoleType.SUPER_ADMIN,
      isActive: true,
    },
  });

  console.log(`Initial Super Admin created successfully: ${created.email} (${created.id})`);
}

bootstrapProductionAdmin()
  .catch((err) => {
    console.error('Bootstrap error:', err instanceof Error ? err.message : err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
