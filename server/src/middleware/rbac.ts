import { NextFunction, Request, Response } from 'express';
import { RoleType } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import type { AuthUser } from './auth.js';
import type { StaffPermissionKey } from '../services/staffPermissions.js';

export function requireRoles(...allowedRoles: RoleType[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowedRoles.includes(req.user.roleType)) {
      res.status(403).json({ error: 'You do not have permission to access this resource' });
      return;
    }
    next();
  };
}

/**
 * Allows Super Admin / Branch Admin always, and permits Staff / Teacher only when
 * the requested granular permission flag is enabled on their account.
 */
export function requirePermission(permission: StaffPermissionKey) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.user.roleType === RoleType.SUPER_ADMIN || req.user.roleType === RoleType.BRANCH_ADMIN) {
      next();
      return;
    }
    if (
      (req.user.roleType === RoleType.STAFF || req.user.roleType === RoleType.TEACHER) &&
      req.user.permissions[permission]
    ) {
      next();
      return;
    }
    res.status(403).json({ error: 'You do not have permission to perform this action' });
  };
}

export function resolveBranchFilter(user: AuthUser, requestedBranchId?: string): string | undefined {
  if (user.roleType === RoleType.SUPER_ADMIN) {
    return requestedBranchId && requestedBranchId !== 'ALL' ? requestedBranchId : undefined;
  }
  if (user.roleType === RoleType.STAFF && !user.branchId) {
    return requestedBranchId && requestedBranchId !== 'ALL' ? requestedBranchId : undefined;
  }
  return user.branchId ?? undefined;
}

export async function canAccessStudent(user: AuthUser, studentId: string): Promise<boolean> {
  if (user.roleType === RoleType.SUPER_ADMIN) return true;
  if (user.roleType === RoleType.STUDENT) return user.studentId === studentId;
  if (user.roleType === RoleType.PARENT) return user.linkedStudentIds.includes(studentId);

  const hasEnrollments =
    typeof (prisma as { studentBatchEnrollment?: { findMany?: unknown } }).studentBatchEnrollment
      ?.findMany === 'function';

  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: {
      branchId: true,
      batchId: true,
      ...(hasEnrollments
        ? {
            enrollments: {
              select: { branchId: true, batchId: true },
            },
          }
        : {}),
    },
  });
  if (!student) return false;

  const enrollmentList =
    ((student as { enrollments?: Array<{ branchId: string; batchId: string }> }).enrollments ?? []);

  if (user.roleType === RoleType.BRANCH_ADMIN) {
    return Boolean(
      user.branchId &&
        (student.branchId === user.branchId ||
          enrollmentList.some((e) => e.branchId === user.branchId))
    );
  }
  if (user.roleType === RoleType.STAFF) {
    return user.branchId
      ? student.branchId === user.branchId ||
          enrollmentList.some((e) => e.branchId === user.branchId)
      : true;
  }
  if (user.roleType === RoleType.TEACHER) {
    return (
      user.assignedBatchIds.includes(student.batchId) ||
      enrollmentList.some((e) => user.assignedBatchIds.includes(e.batchId)) ||
      user.permissions.canViewStudents
    );
  }
  return false;
}
