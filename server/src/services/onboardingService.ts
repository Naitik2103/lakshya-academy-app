import { Prisma, RoleType } from '@prisma/client';
import { prisma } from '../config/prisma.js';

export const TEMP_PASSWORD_REQUIRED_ACTION = 'TEMP_PASSWORD_REQUIRED';
export const ONBOARDING_CONTINUE_CHOSEN_ACTION = 'ONBOARDING_CONTINUE_CHOSEN';
export const TEMP_PASSWORD_CLEARED_ACTION = 'TEMP_PASSWORD_CLEARED';

type PrismaLike = Prisma.TransactionClient | typeof prisma;

export function onboardingTempPasswordMarkerId(userId: string): string {
  return `onboarding_pwd_${userId}`;
}

export async function hasPendingOnboardingWelcome(
  userId: string,
  db: PrismaLike = prisma
): Promise<boolean> {
  const marker = await db.activityLog.findUnique({
    where: { id: onboardingTempPasswordMarkerId(userId) },
    select: { action: true },
  });
  return marker?.action === TEMP_PASSWORD_REQUIRED_ACTION;
}

export async function markTemporaryPasswordRequiredTx(
  tx: Prisma.TransactionClient,
  params: {
    userId: string;
    fullName: string;
    roleType: RoleType;
    branchId: string | null;
    ipAddress?: string | null;
  }
): Promise<void> {
  const id = onboardingTempPasswordMarkerId(params.userId);
  const existing = await tx.activityLog.findUnique({
    where: { id },
    select: { id: true },
  });

  if (existing) {
    await tx.activityLog.update({
      where: { id },
      data: {
        action: TEMP_PASSWORD_REQUIRED_ACTION,
        description: 'Temporary onboarding password issued; welcome prompt pending on first login',
        metadata: { showOnboardingWelcome: true },
        ipAddress: params.ipAddress ?? null,
      },
    });
    return;
  }

  await tx.activityLog.create({
    data: {
      id,
      userId: params.userId,
      userName: params.fullName,
      userRole: params.roleType,
      branchId: params.branchId,
      action: TEMP_PASSWORD_REQUIRED_ACTION,
      entityType: 'UserOnboarding',
      entityId: params.userId,
      description: 'Temporary onboarding password issued; welcome prompt pending on first login',
      metadata: { showOnboardingWelcome: true },
      ipAddress: params.ipAddress ?? null,
    },
  });
}

export async function markOnboardingContinueChosen(
  userId: string,
  ipAddress?: string | null
): Promise<void> {
  await prisma.activityLog.updateMany({
    where: {
      id: onboardingTempPasswordMarkerId(userId),
      action: TEMP_PASSWORD_REQUIRED_ACTION,
    },
    data: {
      action: ONBOARDING_CONTINUE_CHOSEN_ACTION,
      description: 'User chose Continue to Dashboard on first-login welcome prompt',
      metadata: { showOnboardingWelcome: false, usingTemporaryPassword: true },
      ...(ipAddress !== undefined ? { ipAddress } : {}),
    },
  });
}

export async function clearTemporaryPasswordMarkerTx(
  tx: Prisma.TransactionClient,
  userId: string
): Promise<void> {
  await tx.activityLog.updateMany({
    where: {
      id: onboardingTempPasswordMarkerId(userId),
      action: { in: [TEMP_PASSWORD_REQUIRED_ACTION, ONBOARDING_CONTINUE_CHOSEN_ACTION] },
    },
    data: {
      action: TEMP_PASSWORD_CLEARED_ACTION,
      description: 'Temporary onboarding password replaced by user',
      metadata: { showOnboardingWelcome: false, usingTemporaryPassword: false },
    },
  });
}
