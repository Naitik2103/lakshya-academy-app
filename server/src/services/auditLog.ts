import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';

export interface AuditEntryInput {
  userId?: string | null;
  userName?: string | null;
  userRole?: string | null;
  branchId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  description: string;
  metadata?: Prisma.InputJsonValue;
  ipAddress?: string | null;
}

export async function recordAuditLog(entry: AuditEntryInput, tx?: Prisma.TransactionClient) {
  const client = tx ?? prisma;
  try {
    await client.activityLog.create({
      data: {
        userId: entry.userId ?? null,
        userName: entry.userName ?? null,
        userRole: entry.userRole ?? null,
        branchId: entry.branchId ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        description: entry.description,
        metadata: entry.metadata ?? undefined,
        ipAddress: entry.ipAddress ?? null,
      },
    });
  } catch (err) {
    console.error('Audit log error (non-blocking):', err);
  }
}
