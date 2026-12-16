import { FeeStatus, NotificationType, Prisma, RoleType, StudentStatus } from '@prisma/client';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { hasEnrollmentModel, isEnrollmentOperational, isStudentOperational } from './archiveService.js';

export async function sendExpoPushNotifications(params: {
  userIds: string[];
  title: string;
  body: string;
  data?: Record<string, unknown>;
}) {
  if (!params.userIds.length) return { sent: 0 };

  const tokens = await prisma.devicePushToken.findMany({
    where: {
      userId: { in: params.userIds },
      isActive: true,
    },
    select: { id: true, expoPushToken: true },
  });

  if (!tokens.length) return { sent: 0 };

  const messages = tokens.map((t) => ({
    to: t.expoPushToken,
    sound: 'default',
    title: params.title,
    body: params.body,
    data: params.data ?? {},
  }));

  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
    if (env.expoAccessToken) {
      headers.Authorization = `Bearer ${env.expoAccessToken}`;
    }

    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers,
      body: JSON.stringify(messages),
    });

    if (res.ok) {
      const json = (await res.json()) as {
        data?: Array<{ status?: string; details?: { error?: string } }>;
      };
      if (Array.isArray(json.data)) {
        const deadIds: string[] = [];
        json.data.forEach((ticket, idx) => {
          if (ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') {
            if (tokens[idx]) deadIds.push(tokens[idx].id);
          }
        });
        if (deadIds.length > 0) {
          await prisma.devicePushToken.updateMany({
            where: { id: { in: deadIds } },
            data: { isActive: false },
          });
        }
      }
    }
    return { sent: messages.length };
  } catch {
    // Push delivery failure must never break transactional fee or admission flows
    return { sent: 0 };
  }
}

export async function createNotificationSafe(
  data: {
    userId: string;
    studentId?: string | null;
    type: NotificationType;
    title: string;
    message: string;
    dedupeKey?: string;
    metadata?: Prisma.InputJsonValue;
  },
  tx?: Prisma.TransactionClient
): Promise<boolean> {
  const client = tx ?? prisma;

  if (data.dedupeKey) {
    const existing = await client.notification.findUnique({
      where: { dedupeKey: data.dedupeKey },
      select: { id: true },
    });
    if (existing) return false;
  }

  await client.notification.create({
    data: {
      userId: data.userId,
      studentId: data.studentId ?? null,
      type: data.type,
      title: data.title,
      message: data.message,
      dedupeKey: data.dedupeKey ?? null,
      metadata: data.metadata ?? undefined,
    },
  });
  return true;
}

export async function notifyStudentAndParents(
  params: {
    studentId: string;
    type: NotificationType;
    title: string;
    message: string;
    dedupeKeyBase?: string;
    includeAdmins?: boolean;
    metadata?: Prisma.InputJsonValue;
  },
  tx?: Prisma.TransactionClient
) {
  const client = tx ?? prisma;
  const student = await client.student.findUnique({
    where: { id: params.studentId },
    include: {
      parents: {
        include: { parent: true },
      },
    },
  });

  if (!student) return 0;

  const targetUserIds = new Set<string>();
  if (student.userId) targetUserIds.add(student.userId);
  for (const sp of student.parents) {
    if (sp.parent.userId) targetUserIds.add(sp.parent.userId);
  }

  if (params.includeAdmins) {
    const admins = await client.user.findMany({
      where: {
        isActive: true,
        OR: [
          { roleType: RoleType.SUPER_ADMIN },
          { roleType: RoleType.BRANCH_ADMIN, branchId: student.branchId },
        ],
      },
      select: { id: true },
    });
    for (const a of admins) targetUserIds.add(a.id);
  }

  let created = 0;
  const newlyNotifiedUserIds: string[] = [];

  for (const userId of targetUserIds) {
    const dedupeKey = params.dedupeKeyBase ? `${params.dedupeKeyBase}:${userId}` : undefined;
    const ok = await createNotificationSafe(
      {
        userId,
        studentId: student.id,
        type: params.type,
        title: params.title,
        message: params.message,
        dedupeKey,
        metadata: params.metadata,
      },
      client
    );
    if (ok) {
      created++;
      newlyNotifiedUserIds.push(userId);
    }
  }

  if (!tx && newlyNotifiedUserIds.length > 0) {
    void sendExpoPushNotifications({
      userIds: newlyNotifiedUserIds,
      title: params.title,
      body: params.message,
      data: {
        studentId: student.id,
        type: params.type,
      },
    });
  }

  return created;
}

export async function evaluateFeeDueReminders() {
  const settings = await prisma.academySettings.findUnique({ where: { id: 'default' } });
  const daysBefore = settings?.reminderDaysBefore ?? 5;
  const onDueDate = settings?.reminderOnDueDate ?? true;
  const daysAfter = settings?.reminderDaysAfter ?? 3;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayKey = today.toISOString().slice(0, 10);

  const enrollmentAware = hasEnrollmentModel(prisma);
  const assignments = await prisma.studentFeeAssignment.findMany({
    where: {
      remainingAmount: { gt: 0 },
      status: { in: [FeeStatus.PENDING, FeeStatus.PARTIAL, FeeStatus.OVERDUE] },
      ...(enrollmentAware
        ? {
            OR: [
              {
                enrollment: {
                  isArchived: false,
                  isActive: true,
                  status: { not: StudentStatus.LEFT },
                  branch: { isActive: true, isArchived: false },
                  batch: { isArchived: false, deletedAt: null },
                },
              },
              {
                enrollmentId: null,
                student: {
                  isArchived: false,
                  isActive: true,
                  status: { not: StudentStatus.LEFT },
                  branch: { isActive: true, isArchived: false },
                  batch: { isArchived: false, deletedAt: null },
                },
              },
            ],
          }
        : {
            student: {
              isArchived: false,
              isActive: true,
              status: { not: StudentStatus.LEFT },
              branch: { isActive: true, isArchived: false },
              batch: { isArchived: false, deletedAt: null },
            },
          }),
    },
    include: {
      student: {
        include: {
          branch: { select: { isActive: true, isArchived: true } },
          batch: { select: { isActive: true, isArchived: true, deletedAt: true } },
        },
      },
      enrollment: {
        include: {
          branch: { select: { isActive: true, isArchived: true } },
          batch: { select: { isActive: true, isArchived: true, deletedAt: true } },
        },
      },
    },
  });

  let createdCount = 0;

  for (const a of assignments) {
    if (a.enrollment ? !isEnrollmentOperational(a.enrollment) : !isStudentOperational(a.student)) {
      continue;
    }
    const due = new Date(a.dueDate);
    due.setHours(0, 0, 0, 0);
    const diffDays = Math.round((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

    let type: NotificationType | null = null;
    let title = '';
    let message = '';

    if (diffDays === daysBefore) {
      type = NotificationType.UPCOMING_DUE;
      title = `Fee Due in ${daysBefore} Days — ${a.student.fullName}`;
      message = `INR ${Number(a.remainingAmount).toLocaleString('en-IN')} for ${a.title} is due on ${due.toISOString().slice(0, 10)}.`;
    } else if (onDueDate && diffDays === 0) {
      type = NotificationType.PENDING_FEE;
      title = `Fee Due Today — ${a.student.fullName}`;
      message = `INR ${Number(a.remainingAmount).toLocaleString('en-IN')} for ${a.title} is due today.`;
    } else if (diffDays === -daysAfter || (diffDays < 0 && a.status === FeeStatus.OVERDUE)) {
      type = NotificationType.OVERDUE_FEE;
      title = `Overdue Fee Reminder — ${a.student.fullName}`;
      message = `INR ${Number(a.remainingAmount).toLocaleString('en-IN')} for ${a.title} is overdue since ${due.toISOString().slice(0, 10)}.`;
    }

    if (type) {
      const sent = await notifyStudentAndParents({
        studentId: a.studentId,
        type,
        title,
        message,
        dedupeKeyBase: `due:${a.id}:${type}:${todayKey}`,
        includeAdmins: true,
        metadata: { feeAssignmentId: a.id, diffDays },
      });
      if (sent > 0) createdCount++;
    }
  }

  return { evaluated: assignments.length, notificationsSent: createdCount };
}
