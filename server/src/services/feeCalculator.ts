import { FeeStatus, PaymentRecordStatus, Prisma } from '@prisma/client';

export interface FeeFormulaInput {
  baseAmount: number;
  additionalCharges: number;
  discountAmount: number;
  scholarshipAmount?: number;
  lateFeeAmount?: number;
  verifiedPaymentsTotal: number;
  hasRefunds?: boolean;
  dueDate: Date;
  now?: Date;
}

export interface FeeFormulaResult {
  totalPayable: number;
  paidAmount: number;
  remainingAmount: number;
  status: FeeStatus;
}

export function roundMoney(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

/**
 * Computes payable, paid, remaining balance, and fee status using integer paise precision
 * internally to avoid floating-point drift on financial ledger calculations.
 *
 * Total Payable = Base + Additional + Late Fee - Discounts - Scholarships
 * Outstanding   = Total Payable - Net Verified Payments
 */
export function computeFeeLedger(input: FeeFormulaInput): FeeFormulaResult {
  const toPaise = (v?: number) => Math.round(Number(v || 0) * 100);
  const basePaise = toPaise(input.baseAmount);
  const additionalPaise = toPaise(input.additionalCharges);
  const lateFeePaise = toPaise(input.lateFeeAmount);
  const discountPaise = toPaise(input.discountAmount);
  const scholarshipPaise = toPaise(input.scholarshipAmount);
  const paidPaise = Math.max(0, toPaise(input.verifiedPaymentsTotal));

  const totalPayablePaise = Math.max(
    0,
    basePaise + additionalPaise + lateFeePaise - discountPaise - scholarshipPaise
  );
  const remainingPaise = Math.max(0, totalPayablePaise - paidPaise);

  const totalPayable = totalPayablePaise / 100;
  const paidAmount = paidPaise / 100;
  const remainingAmount = remainingPaise / 100;
  const now = input.now ?? new Date();

  let status: FeeStatus = FeeStatus.PENDING;
  if (input.hasRefunds && paidPaise === 0 && totalPayablePaise > 0) {
    status = FeeStatus.REFUNDED;
  } else if (remainingPaise <= 0) {
    status = FeeStatus.PAID;
  } else if (input.dueDate < now) {
    status = FeeStatus.OVERDUE;
  } else if (paidPaise > 0) {
    status = FeeStatus.PARTIAL;
  }

  return {
    totalPayable,
    paidAmount,
    remainingAmount,
    status,
  };
}

export async function recalculateAssignmentTx(
  tx: Prisma.TransactionClient,
  feeAssignmentId: string
) {
  const assignment = await tx.studentFeeAssignment.findUniqueOrThrow({
    where: { id: feeAssignmentId },
    include: {
      payments: {
        where: {
          status: { in: [PaymentRecordStatus.VERIFIED, PaymentRecordStatus.REFUNDED] },
        },
        select: { amount: true, status: true, isRefund: true },
      },
    },
  });

  const netVerifiedTotal = assignment.payments.reduce((sum, p) => sum + Number(p.amount), 0);
  const hasRefunds = assignment.payments.some((p) => p.isRefund || p.status === PaymentRecordStatus.REFUNDED);

  const computed = computeFeeLedger({
    baseAmount: Number(assignment.baseAmount),
    additionalCharges: Number(assignment.additionalCharges),
    discountAmount: Number(assignment.discountAmount),
    scholarshipAmount: Number(assignment.scholarshipAmount),
    lateFeeAmount: Number(assignment.lateFeeAmount),
    verifiedPaymentsTotal: netVerifiedTotal,
    hasRefunds,
    dueDate: assignment.dueDate,
  });

  if (assignment.status === FeeStatus.CANCELLED) {
    return tx.studentFeeAssignment.update({
      where: { id: feeAssignmentId },
      data: {
        totalPayable: computed.totalPayable,
        paidAmount: computed.paidAmount,
        remainingAmount: 0,
        status: FeeStatus.CANCELLED,
      },
    });
  }

  return tx.studentFeeAssignment.update({
    where: { id: feeAssignmentId },
    data: {
      totalPayable: computed.totalPayable,
      paidAmount: computed.paidAmount,
      remainingAmount: computed.remainingAmount,
      status: computed.status,
    },
  });
}
