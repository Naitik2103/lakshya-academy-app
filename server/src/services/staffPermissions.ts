import { Prisma, RoleType } from '@prisma/client';

export interface StaffPermissions {
  canViewStudents: boolean;
  canRegisterStudents: boolean;
  canEditStudents: boolean;
  canCollectFees: boolean;
  canApplyDiscounts: boolean;
  canIssueReceipts: boolean;
  canImportExcel: boolean;
  canExportData: boolean;
  canViewReports: boolean;
  canManageBatches: boolean;
}

export type StaffPermissionKey = keyof StaffPermissions;

export const DEFAULT_STAFF_PERMISSIONS: StaffPermissions = {
  canViewStudents: true,
  canRegisterStudents: false,
  canEditStudents: false,
  canCollectFees: false,
  canApplyDiscounts: false,
  canIssueReceipts: false,
  canImportExcel: false,
  canExportData: false,
  canViewReports: false,
  canManageBatches: false,
};

export const ADMIN_FULL_PERMISSIONS: StaffPermissions = {
  canViewStudents: true,
  canRegisterStudents: true,
  canEditStudents: true,
  canCollectFees: true,
  canApplyDiscounts: true,
  canIssueReceipts: true,
  canImportExcel: true,
  canExportData: true,
  canViewReports: true,
  canManageBatches: true,
};

export function resolveStaffPermissions(params: {
  roleType: RoleType;
  staffPermissions?: Prisma.JsonValue | null;
  teacherFlags?: {
    canViewFees?: boolean;
    canExportData?: boolean;
  } | null;
}): StaffPermissions {
  if (params.roleType === RoleType.SUPER_ADMIN || params.roleType === RoleType.BRANCH_ADMIN) {
    return { ...ADMIN_FULL_PERMISSIONS };
  }

  const raw =
    params.staffPermissions && typeof params.staffPermissions === 'object' && !Array.isArray(params.staffPermissions)
      ? (params.staffPermissions as Record<string, unknown>)
      : {};

  if (params.roleType === RoleType.STAFF || params.roleType === RoleType.TEACHER) {
    const resolved: StaffPermissions = { ...DEFAULT_STAFF_PERMISSIONS };
    for (const key of Object.keys(DEFAULT_STAFF_PERMISSIONS) as StaffPermissionKey[]) {
      if (typeof raw[key] === 'boolean') {
        resolved[key] = raw[key] as boolean;
      }
    }
    if (params.teacherFlags?.canViewFees) {
      resolved.canCollectFees = resolved.canCollectFees || false;
      resolved.canViewReports = resolved.canViewReports || true;
    }
    if (params.teacherFlags?.canExportData) {
      resolved.canExportData = true;
    }
    return resolved;
  }

  return {
    canViewStudents: false,
    canRegisterStudents: false,
    canEditStudents: false,
    canCollectFees: false,
    canApplyDiscounts: false,
    canIssueReceipts: false,
    canImportExcel: false,
    canExportData: false,
    canViewReports: false,
    canManageBatches: false,
  };
}
