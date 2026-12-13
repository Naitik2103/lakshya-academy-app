import { PaymentMethod, PaymentRecordStatus, StudentType } from '@prisma/client';
import { z } from 'zod';

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const MANUAL_ALLOWED_METHODS: readonly PaymentMethod[] = [
  PaymentMethod.CASH,
  PaymentMethod.ONLINE_GATEWAY,
];

const ONLINE_FAMILY_METHODS: readonly PaymentMethod[] = [
  PaymentMethod.ONLINE_GATEWAY,
  PaymentMethod.UPI,
  PaymentMethod.BANK_TRANSFER,
  PaymentMethod.CHEQUE,
];

/**
 * Zod schema accepting Cash (`CASH`) or Online (`ONLINE_GATEWAY` / UI alias `ONLINE`).
 * Other gateway/legacy modes are rejected for new payment collections.
 */
export const manualPaymentMethodSchema = z
  .preprocess((raw) => {
    if (typeof raw !== 'string') return raw;
    const normalized = raw.trim().toUpperCase();
    if (normalized === 'ONLINE') return PaymentMethod.ONLINE_GATEWAY;
    return normalized;
  }, z.nativeEnum(PaymentMethod))
  .default(PaymentMethod.CASH)
  .refine((val) => MANUAL_ALLOWED_METHODS.includes(val), {
    message: 'Only Cash and Online payment modes are supported.',
  });

export function isCashPaymentMethod(method: string | PaymentMethod | null | undefined): boolean {
  return method === PaymentMethod.CASH || method === 'CASH';
}

export function isOnlinePaymentMethod(method: string | PaymentMethod | null | undefined): boolean {
  return (
    method === PaymentMethod.ONLINE_GATEWAY ||
    method === PaymentMethod.UPI ||
    method === PaymentMethod.BANK_TRANSFER ||
    method === PaymentMethod.CHEQUE ||
    method === 'ONLINE'
  );
}

export function formatPaymentMethodLabel(method: string | PaymentMethod | null | undefined): string {
  switch (method) {
    case 'CASH':
      return 'Cash';
    case 'ONLINE_GATEWAY':
    case 'ONLINE':
      return 'Online';
    case 'UPI':
      return 'Online (UPI)';
    case 'BANK_TRANSFER':
      return 'Online (Bank Transfer)';
    case 'CHEQUE':
      return 'Online (Cheque)';
    default:
      return String(method ?? 'Unknown').replace(/_/g, ' ');
  }
}

export function formatStudentTypeLabel(studentType: StudentType | string | null | undefined): string {
  if (studentType === StudentType.HOSTELLER || studentType === 'HOSTELLER') {
    return 'Hosteller';
  }
  if (studentType === StudentType.TRAVELLING || studentType === 'TRAVELLING') {
    return 'Travelling';
  }
  return 'Not Classified';
}

export function normalizeStudentTypeFilter(raw: unknown): StudentType | null | undefined {
  if (typeof raw !== 'string') return undefined;
  const upper = raw.trim().toUpperCase();
  if (!upper || upper === 'ALL') return undefined;
  if (upper === StudentType.HOSTELLER) return StudentType.HOSTELLER;
  if (upper === StudentType.TRAVELLING) return StudentType.TRAVELLING;
  if (upper === 'NOT_CLASSIFIED' || upper === 'UNCLASSIFIED') return null;
  return undefined;
}

export function buildPaymentMethodPrismaFilter(raw: unknown):
  | PaymentMethod
  | { in: PaymentMethod[] }
  | undefined {
  if (typeof raw !== 'string') return undefined;
  const upper = raw.trim().toUpperCase();
  if (!upper || upper === 'ALL') return undefined;
  if (upper === 'CASH') return PaymentMethod.CASH;
  if (upper === 'ONLINE' || upper === 'ONLINE_GATEWAY') {
    return { in: [...ONLINE_FAMILY_METHODS] };
  }
  if (upper === 'UPI') return PaymentMethod.UPI;
  if (upper === 'BANK_TRANSFER') return PaymentMethod.BANK_TRANSFER;
  if (upper === 'CHEQUE') return PaymentMethod.CHEQUE;
  return undefined;
}

export function getIstDateKey(date: Date): string {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface IstReportingWindows {
  todayStart: Date;
  todayEnd: Date;
  yesterdayStart: Date;
  yesterdayEnd: Date;
  weekStart: Date;
  weekEnd: Date;
  monthStart: Date;
  monthEnd: Date;
}

/**
 * Computes Asia/Kolkata (UTC+05:30) day, yesterday, Monday-start week,
 * and calendar month boundaries as UTC Date instances.
 */
export function getIstReportingWindows(now: Date = new Date()): IstReportingWindows {
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);
  const y = istNow.getUTCFullYear();
  const m = istNow.getUTCMonth();
  const d = istNow.getUTCDate();

  const todayStart = new Date(Date.UTC(y, m, d) - IST_OFFSET_MS);
  const todayEnd = new Date(todayStart.getTime() + DAY_MS - 1);

  const yesterdayStart = new Date(todayStart.getTime() - DAY_MS);
  const yesterdayEnd = new Date(todayStart.getTime() - 1);

  // Monday = 0 ... Sunday = 6 in ISO week
  const daysSinceMonday = (istNow.getUTCDay() + 6) % 7;
  const weekStart = new Date(todayStart.getTime() - daysSinceMonday * DAY_MS);
  const weekEnd = todayEnd;

  const monthStart = new Date(Date.UTC(y, m, 1) - IST_OFFSET_MS);
  const nextMonthStart = new Date(Date.UTC(y, m + 1, 1) - IST_OFFSET_MS);
  const monthEnd = new Date(nextMonthStart.getTime() - 1);

  return {
    todayStart,
    todayEnd,
    yesterdayStart,
    yesterdayEnd,
    weekStart,
    weekEnd,
    monthStart,
    monthEnd,
  };
}

export interface CashOnlineBreakdown {
  cash: number;
  online: number;
  total: number;
  grossTotal: number;
  refunded: number;
  transactionCount: number;
}

export function summarizePaymentsCashOnline<
  T extends {
    amount: number | string | { toString(): string };
    paymentMethod: PaymentMethod | string;
    status?: PaymentRecordStatus | string;
    isRefund?: boolean;
    paymentDate: Date;
  },
>(payments: readonly T[], start?: Date, end?: Date): CashOnlineBreakdown {
  let cash = 0;
  let online = 0;
  let grossTotal = 0;
  let refunded = 0;
  let transactionCount = 0;

  for (const p of payments) {
    if (start && p.paymentDate < start) continue;
    if (end && p.paymentDate > end) continue;

    const rawAmount = Number(p.amount);
    const isRefund = Boolean(p.isRefund) || p.status === 'REFUNDED' || rawAmount < 0;
    const absAmount = Math.abs(rawAmount);

    if (isRefund) {
      refunded += absAmount;
      if (isCashPaymentMethod(p.paymentMethod)) {
        cash -= absAmount;
      } else {
        online -= absAmount;
      }
      continue;
    }

    if (p.status && p.status !== 'VERIFIED') continue;

    transactionCount += 1;
    grossTotal += absAmount;
    if (isCashPaymentMethod(p.paymentMethod)) {
      cash += absAmount;
    } else {
      online += absAmount;
    }
  }

  return {
    cash,
    online,
    total: cash + online,
    grossTotal,
    refunded,
    transactionCount,
  };
}
