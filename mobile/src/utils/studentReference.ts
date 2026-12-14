export interface StudentReferenceInput {
  batchCode?: string | null;
  batchName?: string | null;
  branchName?: string | null;
  rollNumber?: string | null;
  studentCode?: string | null;
  studentReference?: string | null;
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
 * for legacy students without a roll number.
 */
export function formatStudentReference(input: StudentReferenceInput): string {
  if (input.studentReference?.trim()) {
    return input.studentReference.trim();
  }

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

export function getStudentDisplayReference(student?: {
  studentReference?: string | null;
  rollNumber?: string | null;
  studentCode?: string | null;
  batch?: { code?: string | null; name?: string | null } | null;
  branch?: { name?: string | null } | null;
} | null): string {
  if (!student) return '—';
  return formatStudentReference({
    studentReference: student.studentReference,
    batchCode: student.batch?.code,
    batchName: student.batch?.name,
    branchName: student.branch?.name,
    rollNumber: student.rollNumber,
    studentCode: student.studentCode,
  });
}
