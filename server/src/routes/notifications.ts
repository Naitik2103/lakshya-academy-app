import { NotificationType, RoleType } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requireRoles } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { evaluateFeeDueReminders, sendExpoPushNotifications } from '../services/notificationService.js';
import { createRouter } from '../utils/createRouter.js';

const router = createRouter();

const broadcastSchema = z.object({
  title: z.string().min(3),
  message: z.string().min(5),
  targetRole: z.nativeEnum(RoleType).optional(),
  branchId: z.string().optional(),
});

const pushTokenSchema = z.object({
  expoPushToken: z.string().min(10),
  platform: z.enum(['android', 'ios', 'web']).default('android'),
});

router.get('/', authenticate, async (req, res) => {
  const notifications = await prisma.notification.findMany({
    where: { userId: req.user!.id },
    orderBy: { createdAt: 'desc' },
    take: 60,
  });

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  res.json({ notifications, unreadCount });
});

router.post('/push-token', authenticate, validateBody(pushTokenSchema), async (req, res) => {
  const { expoPushToken, platform } = req.body as z.infer<typeof pushTokenSchema>;
  const saved = await prisma.devicePushToken.upsert({
    where: { expoPushToken },
    update: { userId: req.user!.id, platform, isActive: true },
    create: { userId: req.user!.id, expoPushToken, platform, isActive: true },
  });
  res.status(201).json(saved);
});

router.delete('/push-token', authenticate, async (req, res) => {
  const token = (req.body as { expoPushToken?: string })?.expoPushToken;
  if (token) {
    await prisma.devicePushToken.updateMany({
      where: { userId: req.user!.id, expoPushToken: token },
      data: { isActive: false },
    });
  }
  res.json({ success: true });
});

router.patch('/:id/read', authenticate, async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.notification.findUnique({ where: { id } });
  if (!existing || existing.userId !== req.user!.id) {
    res.status(404).json({ error: 'Notification not found' });
    return;
  }

  const updated = await prisma.notification.update({
    where: { id: existing.id },
    data: { isRead: true, readAt: new Date() },
  });
  res.json(updated);
});

router.post('/mark-all-read', authenticate, async (req, res) => {
  await prisma.notification.updateMany({
    where: { userId: req.user!.id, isRead: false },
    data: { isRead: true, readAt: new Date() },
  });
  res.json({ success: true });
});

router.post(
  '/evaluate-reminders',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (_req, res) => {
    const result = await evaluateFeeDueReminders();
    res.json(result);
  }
);

router.post(
  '/broadcast',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  validateBody(broadcastSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof broadcastSchema>;
    const branchScope = req.user!.roleType === RoleType.BRANCH_ADMIN ? req.user!.branchId : body.branchId;

    const users = await prisma.user.findMany({
      where: {
        isActive: true,
        ...(body.targetRole ? { roleType: body.targetRole } : {}),
        ...(branchScope ? { branchId: branchScope } : {}),
      },
      select: { id: true },
    });

    if (users.length > 0) {
      await prisma.notification.createMany({
        data: users.map((u) => ({
          userId: u.id,
          type: NotificationType.ADMIN_UPDATE,
          title: body.title,
          message: body.message,
        })),
      });
      void sendExpoPushNotifications({
        userIds: users.map((u) => u.id),
        title: body.title,
        body: body.message,
        data: { type: NotificationType.ADMIN_UPDATE },
      });
    }

    res.status(201).json({ sentTo: users.length });
  }
);

export default router;
