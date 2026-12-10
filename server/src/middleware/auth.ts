import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { RoleType } from '@prisma/client';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { hasPendingOnboardingWelcome } from '../services/onboardingService.js';
import { resolveStaffPermissions, type StaffPermissions } from '../services/staffPermissions.js';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  roleType: RoleType;
  branchId: string | null;
  tokenId?: string;
  showOnboardingWelcome: boolean;
  studentId: string | null;
  parentId: string | null;
  linkedStudentIds: string[];
  teacherId: string | null;
  assignedBatchIds: string[];
  teacherCanViewFees: boolean;
  permissions: StaffPermissions;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const token = header.slice(7).trim();
    let decoded: { userId: string; roleType: RoleType; jti?: string };
    try {
      decoded = jwt.verify(token, env.jwtSecret) as { userId: string; roleType: RoleType; jti?: string };
    } catch {
      res.status(401).json({ error: 'Invalid or expired authentication token' });
      return;
    }

    if (decoded.jti) {
      const session = await prisma.userSession.findUnique({
        where: { tokenId: decoded.jti },
        select: { revokedAt: true, expiresAt: true },
      });
      if (!session || session.revokedAt || session.expiresAt < new Date()) {
        res.status(401).json({ error: 'Session has expired or been signed out. Please log in again.' });
        return;
      }
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      include: {
        studentProfile: { select: { id: true } },
        parentProfile: {
          include: {
            children: { select: { studentId: true } },
          },
        },
        teacherProfile: {
          include: {
            batches: { select: { batchId: true } },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      res.status(401).json({ error: 'Account is inactive or not found' });
      return;
    }

    const showOnboardingWelcome = await hasPendingOnboardingWelcome(user.id);

    const permissions = resolveStaffPermissions({
      roleType: user.roleType,
      staffPermissions: user.staffPermissions,
      teacherFlags: user.teacherProfile
        ? {
            canViewFees: user.teacherProfile.canViewFees,
            canExportData: user.teacherProfile.canExportData,
          }
        : null,
    });

    req.user = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      roleType: user.roleType,
      branchId: user.branchId,
      tokenId: decoded.jti,
      showOnboardingWelcome,
      studentId: user.studentProfile?.id ?? null,
      parentId: user.parentProfile?.id ?? null,
      linkedStudentIds: user.parentProfile?.children.map((c) => c.studentId) ?? [],
      teacherId: user.teacherProfile?.id ?? null,
      assignedBatchIds: user.teacherProfile?.batches.map((b) => b.batchId) ?? [],
      teacherCanViewFees: user.teacherProfile?.canViewFees ?? false,
      permissions,
    };

    next();
  } catch (err) {
    next(err);
  }
}
