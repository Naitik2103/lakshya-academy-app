export interface StudentReferenceInput {
  batchCode?: string | null;
  batchName?: string | null;
  branchName?: string | null;
  rollNumber?: string | null;
  studentCode?: string | null;
}

function normalizeSegmentTokens(
  raw: string | null | undefined,
  ignoredWords: Set<string>,
  stripTrailingYear = false
): string[] {
  const tokens = (raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((token) => Boolean(token) && !ignoredWords.has(token));

  if (stripTrailingYear && tokens.length > 1 && /^20\d{2}$/.test(tokens[tokens.length - 1])) {
    tokens.pop();
  }
  return tokens;
}

/**
 * Generates a meaningful display Student Reference:
 * `<BATCH_CODE>-<BATCH_NAME>-<BRANCH_NAME>-<ROLL_NUMBER>`
 * (e.g. DP27-NEET-DROPPER-UNAI-01), falling back safely to `studentCode`
 * for legacy students that do not yet have a roll number assigned.
 */
export function formatStudentReference(input: StudentReferenceInput): string {
  const rollPart = (input.rollNumber || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');

  if (!rollPart) {
    return (input.studentCode || '').trim() || 'Roll Pending';
  }

  const batchCodePart = normalizeSegmentTokens(input.batchCode, new Set()).join('-');
  const batchNamePart = normalizeSegmentTokens(input.batchName, new Set(['BATCH']), true).join('-');
  const branchPart = normalizeSegmentTokens(input.branchName, new Set(['BRANCH'])).join('-');

  const segments = [batchCodePart, batchNamePart, branchPart, rollPart].filter(Boolean);
  return segments.join('-') || (input.studentCode || '').trim() || 'Roll Pending';
}

export function buildStudentReferenceFromRelations(student: {
  rollNumber?: string | null;
  studentCode?: string | null;
  batch?: { code?: string | null; name?: string | null } | null;
  branch?: { name?: string | null } | null;
}): string {
  return formatStudentReference({
    batchCode: student.batch?.code,
    batchName: student.batch?.name,
    branchName: student.branch?.name,
    rollNumber: student.rollNumber,
    studentCode: student.studentCode,
  });
}

export interface ReceiptReferenceSource {
  studentCode: string;
  batchName?: string | null;
  rollNumberSnapshot?: string | null;
  studentReferenceSnapshot?: string | null;
  branch?: { name?: string | null } | null;
  enrollmentId?: string | null;
  enrollment?: {
    rollNumber?: string | null;
    studentReferenceSnapshot?: string | null;
    branch?: { name?: string | null } | null;
    batch?: { code?: string | null; name?: string | null } | null;
  } | null;
  student?: {
    rollNumber?: string | null;
    studentCode?: string;
    branch?: { name?: string | null } | null;
    batch?: { code?: string | null; name?: string | null } | null;
  } | null;
}

export function resolveReceiptRollNumber(r: ReceiptReferenceSource): string | null {
  const legacySameBatch =
    !r.enrollmentId && (!r.batchName || r.student?.batch?.name === r.batchName);
  return (
    r.rollNumberSnapshot ??
    r.enrollment?.rollNumber ??
    (legacySameBatch ? r.student?.rollNumber : undefined) ??
    null
  );
}

/**
 * Resolves the canonical historical Student Reference for a receipt without
 * reconstructing fields from the student's newer post-promotion enrollment.
 */
export function resolveReceiptStudentReference(r: ReceiptReferenceSource): string {
  if (r.studentReferenceSnapshot) return r.studentReferenceSnapshot;
  if (r.enrollment?.studentReferenceSnapshot) return r.enrollment.studentReferenceSnapshot;
  const legacySameBatch =
    !r.enrollmentId && (!r.batchName || r.student?.batch?.name === r.batchName);
  return formatStudentReference({
    batchCode: r.enrollment?.batch?.code ?? (legacySameBatch ? r.student?.batch?.code : undefined),
    batchName: r.enrollment?.batch?.name ?? r.batchName ?? (legacySameBatch ? r.student?.batch?.name : undefined),
    branchName:
      r.enrollment?.branch?.name ??
      r.branch?.name ??
      (legacySameBatch ? r.student?.branch?.name : undefined),
    rollNumber: resolveReceiptRollNumber(r),
    studentCode: r.studentCode,
  });
}
