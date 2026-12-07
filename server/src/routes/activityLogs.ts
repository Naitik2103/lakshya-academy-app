import { createRouter } from '../utils/createRouter.js';
import { RoleType } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { requireRoles, resolveBranchFilter } from '../middleware/rbac.js';

const router = createRouter();

router.get(
  '/',
  authenticate,
  requireRoles(RoleType.SUPER_ADMIN, RoleType.BRANCH_ADMIN),
  async (req, res) => {
    const { branchId, action, entityType, page = '1', limit = '30' } = req.query as Record<
      string,
      string | undefined
    >;
    const scopedBranchId = resolveBranchFilter(req.user!, branchId);
    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 30));

    const where: Record<string, unknown> = {};
    if (scopedBranchId) where.branchId = scopedBranchId;
    if (action && action !== 'ALL') where.action = { contains: action, mode: 'insensitive' };
    if (entityType && entityType !== 'ALL') where.entityType = entityType;

    const [total, logs] = await Promise.all([
      prisma.activityLog.count({ where }),
      prisma.activityLog.findMany({
        where,
        include: {
          branch: { select: { name: true, code: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (pageNum - 1) * limitNum,
        take: limitNum,
      }),
    ]);

    res.json({
      data: logs,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  }
);

export default router;
