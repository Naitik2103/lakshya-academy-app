import { Prisma } from '@prisma/client';

/**
 * Computes the Indian financial/academic year label (e.g. "2026-27") from a date
 * or uses the active AcademicYear name if present.
 */
export function resolveAcademicYearSegment(academicYearName?: string | null, date = new Date()): string {
  if (academicYearName && /^\d{4}-\d{2,4}$/.test(academicYearName.trim())) {
    const [start, end] = academicYearName.trim().split('-');
    return `${start}-${end.slice(-2)}`;
  }
  const month = date.getMonth(); // 0=Jan ... 3=Apr
  const startYear = month >= 3 ? date.getFullYear() : date.getFullYear() - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endShort}`;
}

/**
 * Computes the compact academic year label (e.g. "26-27") for receipt IDs.
 */
export function resolveShortAcademicYearSegment(
  academicYearName?: string | null,
  date = new Date()
): string {
  const full = resolveAcademicYearSegment(academicYearName, date);
  const [start, end] = full.split('-');
  return `${start.slice(-2)}-${end.slice(-2)}`;
}

function normalizeBranchSegment(rawCode?: string | null): string | null {
  if (!rawCode) return null;
  const cleaned = rawCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '');
  return cleaned || null;
}

async function resolveBranchSegment(
  tx: Prisma.TransactionClient,
  branchId?: string | null,
  branchCode?: string | null
): Promise<string | null> {
  const explicit = normalizeBranchSegment(branchCode);
  if (explicit) return explicit;
  if (!branchId) return null;
  const branch = await tx.branch.findUnique({
    where: { id: branchId },
    select: { code: true },
  });
  return normalizeBranchSegment(branch?.code) ?? (normalizeBranchSegment(branchId.slice(-4)) || null);
}

async function incrementSequence(
  tx: Prisma.TransactionClient,
  key: string,
  initialFloor: number
): Promise<number> {
  const existing = await tx.codeSequence.findUnique({ where: { key } });
  if (!existing) {
    const startVal = initialFloor + 1;
    try {
      await tx.codeSequence.create({
        data: { key, currentValue: startVal },
      });
      return startVal;
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) {
        throw err;
      }
      const raced = await tx.codeSequence.findUnique({ where: { key } });
      const racedBase = Math.max(raced?.currentValue ?? 0, initialFloor);
      const updated = await tx.codeSequence.update({
        where: { key },
        data: { currentValue: racedBase + 1 },
      });
      return updated.currentValue;
    }
  }

  const nextBase = Math.max(existing.currentValue, initialFloor);
  const updated = await tx.codeSequence.update({
    where: { key },
    data: { currentValue: nextBase + 1 },
  });
  return updated.currentValue;
}

/**
 * Generates a unique, permanent, branch-scoped Student ID in LA-<BRANCH>-YYYY-0001 format
 * (falling back to LA-YYYY-0001 when no branch context is supplied).
 */
export async function nextStudentCode(
  tx: Prisma.TransactionClient,
  yearOrOptions:
    | number
    | {
        year?: number;
        branchId?: string | null;
        branchCode?: string | null;
      } = new Date().getFullYear()
): Promise<string> {
  const opts = typeof yearOrOptions === 'number' ? { year: yearOrOptions } : yearOrOptions;
  const year = opts.year ?? new Date().getFullYear();
  const branchSeg = await resolveBranchSegment(tx, opts.branchId, opts.branchCode);
  const prefix = branchSeg ? `LA-${branchSeg}-${year}-` : `LA-${year}-`;

  const lastStudent = await tx.student.findFirst({
    where: { studentCode: { startsWith: prefix } },
    orderBy: { studentCode: 'desc' },
    select: { studentCode: true },
  });
  const maxExisting = lastStudent ? Number(lastStudent.studentCode.split('-').pop() || 0) : 0;
  const seqKey = branchSeg ? `STUDENT:${branchSeg}:${year}` : `STUDENT:${year}`;
  const seq = await incrementSequence(tx, seqKey, Number.isFinite(maxExisting) ? maxExisting : 0);
  return `${prefix}${String(seq).padStart(4, '0')}`;
}

/**
 * Generates a unique, race-safe, branch-scoped Receipt ID.
 * Default branch-aware format: LA-<BRANCH>-YY-YY-0001 (e.g. LA-UNAI-26-27-0001).
 * Preserves compatibility with existing records and settings.
 */
export async function nextReceiptNumber(
  tx: Prisma.TransactionClient,
  options?: {
    branchId?: string | null;
    branchCode?: string | null;
    academicYearId?: string | null;
    academicYearName?: string | null;
    paymentDate?: Date;
  }
): Promise<string> {
  const [settings, targetYear, currentYear, branchSeg] = await Promise.all([
    tx.academySettings.findUnique({ where: { id: 'default' } }),
    options?.academicYearId
      ? tx.academicYear.findUnique({
          where: { id: options.academicYearId },
          select: { name: true },
        })
      : Promise.resolve(null),
    tx.academicYear.findFirst({ where: { isCurrent: true }, select: { name: true } }),
    resolveBranchSegment(tx, options?.branchId, options?.branchCode),
  ]);

  const rawPrefix = (settings?.receiptPrefix || 'LA').trim();
  const format = settings?.receiptFormat || 'ACADEMIC_YEAR_SLASH';
  const resolvedYearName = options?.academicYearName || targetYear?.name || currentYear?.name;
  const refDate = options?.paymentDate ?? new Date();

  if (format === 'LEGACY_DASH') {
    const year = refDate.getFullYear();
    const prefix = branchSeg ? `${rawPrefix}-${branchSeg}-${year}-` : `${rawPrefix}-${year}-`;
    const lastReceipt = await tx.receipt.findFirst({
      where: { receiptNumber: { startsWith: prefix } },
      orderBy: { receiptNumber: 'desc' },
      select: { receiptNumber: true },
    });
    const maxExisting = lastReceipt ? Number(lastReceipt.receiptNumber.split('-').pop() || 1000) : 1000;
    const seq = await incrementSequence(
      tx,
      `RECEIPT:${prefix}`,
      Math.max(1000, Number.isFinite(maxExisting) ? maxExisting : 1000)
    );
    return `${prefix}${String(seq).padStart(4, '0')}`;
  }

  const normalizedPrefix = rawPrefix === 'LA-RCP' ? 'LA' : rawPrefix;
  const fullPrefix = branchSeg
    ? `${normalizedPrefix}-${branchSeg}-${resolveShortAcademicYearSegment(resolvedYearName, refDate)}-`
    : `${normalizedPrefix}/${resolveAcademicYearSegment(resolvedYearName, refDate)}/`;

  const lastReceipt = await tx.receipt.findFirst({
    where: { receiptNumber: { startsWith: fullPrefix } },
    orderBy: { receiptNumber: 'desc' },
    select: { receiptNumber: true },
  });
  const maxExisting = lastReceipt ? Number(lastReceipt.receiptNumber.split(/[-/]/).pop() || 0) : 0;
  const seq = await incrementSequence(
    tx,
    `RECEIPT:${fullPrefix}`,
    Number.isFinite(maxExisting) ? maxExisting : 0
  );
  return `${fullPrefix}${String(seq).padStart(4, '0')}`;
}
