import { FeeStatus, type Prisma } from '@prisma/client';

export function buildStudentNameClauses(term: string): Prisma.StudentWhereInput[] {
  return [
    { fullName: { contains: term, mode: 'insensitive' } },
    { firstName: { contains: term, mode: 'insensitive' } },
    { fatherName: { contains: term, mode: 'insensitive' } },
    { surname: { contains: term, mode: 'insensitive' } },
  ];
}

export function buildStudentReferenceTokenClauses(term: string): Prisma.StudentWhereInput[] {
  return [
    { batch: { code: { contains: term, mode: 'insensitive' } } },
    { batch: { name: { contains: term, mode: 'insensitive' } } },
    { branch: { name: { contains: term, mode: 'insensitive' } } },
    { rollNumber: { contains: term, mode: 'insensitive' } },
  ];
}

export function buildStudentTermClauses(term: string): Prisma.StudentWhereInput[] {
  return [
    ...buildStudentNameClauses(term),
    { rollNumber: { contains: term, mode: 'insensitive' } },
    { studentCode: { contains: term, mode: 'insensitive' } },
    { batch: { code: { contains: term, mode: 'insensitive' } } },
    { batch: { name: { contains: term, mode: 'insensitive' } } },
    { branch: { name: { contains: term, mode: 'insensitive' } } },
    { mobile: { contains: term } },
    { alternateMobile: { contains: term } },
    { email: { contains: term, mode: 'insensitive' } },
  ];
}

export function normalizeStudentSearchQuery(rawSearch?: string): string {
  return (rawSearch || '').trim().replace(/\s+/g, ' ');
}

export function buildStudentSearchWhere(rawSearch?: string): {
  where?: Prisma.StudentWhereInput;
  needsReferencePostFilter: boolean;
  trimmed: string;
} {
  const trimmed = normalizeStudentSearchQuery(rawSearch);
  if (!trimmed) {
    return { needsReferencePostFilter: false, trimmed: '' };
  }

  const orClauses: Prisma.StudentWhereInput[] = buildStudentTermClauses(trimmed);
  const compactDigits = trimmed.replace(/[\s-]+/g, '');
  if (compactDigits !== trimmed && /^\d{4,}$/.test(compactDigits)) {
    orClauses.push({ mobile: { contains: compactDigits } });
    orClauses.push({ alternateMobile: { contains: compactDigits } });
  }

  const hasHyphen = trimmed.includes('-');
  if (hasHyphen) {
    const refTokens = trimmed
      .split(/[\s-]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    if (refTokens.length > 1) {
      orClauses.push({
        AND: refTokens.map((token) => ({
          OR: buildStudentReferenceTokenClauses(token),
        })),
      });
    }
    return {
      where: { OR: orClauses },
      needsReferencePostFilter: true,
      trimmed,
    };
  }

  const spaceTokens = trimmed
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (spaceTokens.length > 1) {
    orClauses.push({
      AND: spaceTokens.map((token) => ({
        OR: buildStudentNameClauses(token),
      })),
    });
  }

  return {
    where: { OR: orClauses },
    needsReferencePostFilter: false,
    trimmed,
  };
}

export function matchesStudentDirectOrReference(
  student: {
    fullName: string;
    firstName?: string | null;
    fatherName?: string | null;
    surname?: string | null;
    rollNumber?: string | null;
    studentCode: string;
    mobile: string;
    alternateMobile?: string | null;
    email?: string | null;
    batch?: { code?: string | null; name?: string | null } | null;
    branch?: { name?: string | null } | null;
    studentReference: string;
  },
  trimmedQuery: string
): boolean {
  const q = trimmedQuery.toLowerCase();
  const compactDigits = trimmedQuery.replace(/[\s-]+/g, '');
  const fields = [
    student.studentReference,
    student.fullName,
    student.firstName,
    student.fatherName,
    student.surname,
    student.rollNumber,
    student.studentCode,
    student.mobile,
    student.alternateMobile,
    student.email,
    student.batch?.code,
    student.batch?.name,
    student.branch?.name,
  ];
  if (fields.some((val) => val && val.toLowerCase().includes(q))) {
    return true;
  }
  if (/^\d{4,}$/.test(compactDigits)) {
    if (student.mobile.includes(compactDigits) || (student.alternateMobile || '').includes(compactDigits)) {
      return true;
    }
  }
  return false;
}

/**
 * Summarizes a student's fee assignments while preserving already-paid amounts
 * and excluding CANCELLED remaining unpaid balances from open due totals.
 */
export function summarizeStudentFeeAssignments(
  assignments: Array<{
    totalPayable: unknown;
    paidAmount: unknown;
    remainingAmount: unknown;
    status: FeeStatus;
  }>
) {
  let totalPayable = 0;
  let paidAmount = 0;
  let remainingAmount = 0;

  for (const fa of assignments) {
    const paid = Number(fa.paidAmount);
    paidAmount += paid;
    if (fa.status === FeeStatus.CANCELLED) {
      totalPayable += paid;
    } else {
      totalPayable += Number(fa.totalPayable);
      remainingAmount += Number(fa.remainingAmount);
    }
  }

  const activeAssignments = assignments.filter((f) => f.status !== FeeStatus.CANCELLED);
  const feeStatus =
    activeAssignments.find((f) => f.status === FeeStatus.OVERDUE)?.status ||
    activeAssignments.find((f) => f.status === FeeStatus.PARTIAL)?.status ||
    activeAssignments.find((f) => f.status === FeeStatus.PENDING)?.status ||
    (activeAssignments.some((f) => f.status === FeeStatus.PAID) && remainingAmount <= 0
      ? FeeStatus.PAID
      : assignments.some((f) => f.status === FeeStatus.CANCELLED)
      ? FeeStatus.CANCELLED
      : totalPayable > 0
      ? FeeStatus.PAID
      : FeeStatus.PENDING);

  return {
    totalPayable,
    paidAmount,
    remainingAmount,
    status: feeStatus,
  };
}
