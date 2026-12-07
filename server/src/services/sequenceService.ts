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

async function incrementSequence(
  tx: Prisma.TransactionClient,
  key: string,
  initialFloor: number
): Promise<number> {
  const existing = await tx.codeSequence.findUnique({ where: { key } });
  if (!existing) {
    const startVal = initialFloor + 1;
    await tx.codeSequence.create({
      data: { key, currentValue: startVal },
    });
    return startVal;
  }

  const nextBase = Math.max(existing.currentValue, initialFloor);
  const updated = await tx.codeSequence.update({
    where: { key },
    data: { currentValue: nextBase + 1 },
  });
  return updated.currentValue;
}

/**
 * Generates a unique, race-safe Student ID in LA-YYYY-0001 format.
 */
export async function nextStudentCode(
  tx: Prisma.TransactionClient,
  year = new Date().getFullYear()
): Promise<string> {
  const prefix = `LA-${year}-`;
  const lastStudent = await tx.student.findFirst({
    where: { studentCode: { startsWith: prefix } },
    orderBy: { studentCode: 'desc' },
    select: { studentCode: true },
  });
  const maxExisting = lastStudent ? Number(lastStudent.studentCode.split('-')[2] || 0) : 0;
  const seq = await incrementSequence(tx, `STUDENT:${year}`, Number.isFinite(maxExisting) ? maxExisting : 0);
  return `${prefix}${String(seq).padStart(4, '0')}`;
}

/**
 * Generates a unique, race-safe Receipt Number.
 * Default format: LA/2026-27/0001 (configurable via AcademySettings).
 */
export async function nextReceiptNumber(tx: Prisma.TransactionClient): Promise<string> {
  const [settings, activeYear] = await Promise.all([
    tx.academySettings.findUnique({ where: { id: 'default' } }),
    tx.academicYear.findFirst({ where: { isCurrent: true }, select: { name: true } }),
  ]);

  const rawPrefix = (settings?.receiptPrefix || 'LA').trim();
  const format = settings?.receiptFormat || 'ACADEMIC_YEAR_SLASH';

  if (format === 'LEGACY_DASH') {
    const year = new Date().getFullYear();
    const prefix = `${rawPrefix}-${year}-`;
    const lastReceipt = await tx.receipt.findFirst({
      where: { receiptNumber: { startsWith: prefix } },
      orderBy: { receiptNumber: 'desc' },
      select: { receiptNumber: true },
    });
    const maxExisting = lastReceipt ? Number(lastReceipt.receiptNumber.split('-').pop() || 1000) : 1000;
    const seq = await incrementSequence(tx, `RECEIPT:${prefix}`, Math.max(1000, maxExisting));
    return `${prefix}${String(seq).padStart(4, '0')}`;
  }

  const normalizedPrefix = rawPrefix === 'LA-RCP' ? 'LA' : rawPrefix;
  const aySegment = resolveAcademicYearSegment(activeYear?.name);
  const fullPrefix = `${normalizedPrefix}/${aySegment}/`;

  const lastReceipt = await tx.receipt.findFirst({
    where: { receiptNumber: { startsWith: fullPrefix } },
    orderBy: { receiptNumber: 'desc' },
    select: { receiptNumber: true },
  });
  const maxExisting = lastReceipt ? Number(lastReceipt.receiptNumber.split('/').pop() || 0) : 0;
  const seq = await incrementSequence(tx, `RECEIPT:${fullPrefix}`, Number.isFinite(maxExisting) ? maxExisting : 0);
  return `${fullPrefix}${String(seq).padStart(4, '0')}`;
}
