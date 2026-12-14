export const STUDENT_NAME_REGEX = /^\p{L}[\p{L}\p{M}]*(?: +\p{L}[\p{L}\p{M}]*)*$/u;
export const MOBILE_TEN_DIGIT_REGEX = /^\d{10}$/;
export const ROLL_NUMBER_REGEX = /^[A-Z0-9](?:[A-Z0-9\-/_. ]*[A-Z0-9])?$/;

export function validateRequiredName(rawValue: string | undefined | null, label: string): string | null {
  if (typeof rawValue !== 'string') {
    return `${label} is required`;
  }
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return `${label} is required`;
  }
  if (!STUDENT_NAME_REGEX.test(trimmed)) {
    return `${label} must contain letters and spaces only`;
  }
  return null;
}

export function validateOptionalName(rawValue: string | undefined | null, label: string): string | null {
  if (rawValue === undefined || rawValue === null) {
    return null;
  }
  // Empty string means omitted optional field, whereas whitespace-only or invalid chars must be rejected
  if (rawValue === '') {
    return null;
  }
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return `${label} cannot be blank spaces`;
  }
  if (!STUDENT_NAME_REGEX.test(trimmed)) {
    return `${label} must contain letters and spaces only`;
  }
  return null;
}

export function validateRequiredMobile(rawValue: string | undefined | null, label = 'Mobile number'): string | null {
  if (typeof rawValue !== 'string' || rawValue.length === 0) {
    return `${label} is required`;
  }
  if (!MOBILE_TEN_DIGIT_REGEX.test(rawValue)) {
    return `${label} must be exactly 10 digits (numbers only, no spaces or symbols)`;
  }
  return null;
}

export function validateOptionalMobile(
  rawValue: string | undefined | null,
  label = 'Alternate mobile number'
): string | null {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return null;
  }
  if (!MOBILE_TEN_DIGIT_REGEX.test(rawValue)) {
    return `${label} must be exactly 10 digits (numbers only, no spaces or symbols)`;
  }
  return null;
}

export function normalizeRollNumber(rawValue: unknown): string | null {
  if (rawValue === undefined || rawValue === null) {
    return null;
  }
  const normalized = String(rawValue).trim().replace(/\s+/g, ' ').toUpperCase();
  return normalized || null;
}

export function validateRequiredRollNumber(rawValue: unknown, label = 'Roll Number'): string | null {
  const normalized = normalizeRollNumber(rawValue);
  if (!normalized) {
    return `${label} is required`;
  }
  if (normalized.length > 40) {
    return `${label} must be at most 40 characters`;
  }
  if (!ROLL_NUMBER_REGEX.test(normalized)) {
    return `${label} must contain letters, digits, hyphens, slashes, dots, or spaces only`;
  }
  return null;
}

export function validateOptionalRollNumber(rawValue: unknown, label = 'Roll Number'): string | null {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return null;
  }
  if (typeof rawValue === 'string' && !rawValue.trim()) {
    return `${label} cannot be blank spaces`;
  }
  return validateRequiredRollNumber(rawValue, label);
}

export function validateRequiredAddress(rawValue: string | undefined | null, label = 'Address'): string | null {
  if (typeof rawValue !== 'string') {
    return `${label} is required`;
  }
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return `${label} is required`;
  }
  if (trimmed.length < 3) {
    return `${label} must be at least 3 characters`;
  }
  return null;
}

function buildValidatedUtcDate(year: number, month: number, day: number): { date: Date; isoDate: string } | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  const isoDate = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { date, isoDate };
}

export function parseFlexibleDateInput(raw: unknown): { date: Date; isoDate: string } | null {
  if (raw === undefined || raw === null || raw === '') return null;

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return buildValidatedUtcDate(raw.getUTCFullYear(), raw.getUTCMonth() + 1, raw.getUTCDate());
  }

  // Excel 1900 date serial numbers (e.g., 40000 => 2009-07-06)
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 1 && raw <= 90000) {
    const excelEpochMs = Date.UTC(1899, 11, 30);
    const ms = excelEpochMs + Math.round(raw) * 24 * 60 * 60 * 1000;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return null;
    return buildValidatedUtcDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }

  const str = String(raw).trim();
  if (!str) return null;

  if (/^\d{4,5}(?:\.\d+)?$/.test(str)) {
    const serial = Number(str);
    if (Number.isFinite(serial) && serial >= 1 && serial <= 90000) {
      const excelEpochMs = Date.UTC(1899, 11, 30);
      const ms = excelEpochMs + Math.round(serial) * 24 * 60 * 60 * 1000;
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) {
        return buildValidatedUtcDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
      }
    }
  }

  const isoPrefix = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (isoPrefix) {
    return buildValidatedUtcDate(Number(isoPrefix[1]), Number(isoPrefix[2]), Number(isoPrefix[3]));
  }

  const slashIso = str.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (slashIso) {
    return buildValidatedUtcDate(Number(slashIso[1]), Number(slashIso[2]), Number(slashIso[3]));
  }

  // DD/MM/YYYY or DD-MM-YYYY common in Indian Excel / Sheets locales
  const dmyMatch = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    return buildValidatedUtcDate(Number(dmyMatch[3]), Number(dmyMatch[2]), Number(dmyMatch[1]));
  }

  return null;
}

export function validateRequiredDob(raw: unknown): { date?: Date; isoDate?: string; error?: string } {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { error: 'Date of Birth (DOB) is required' };
  }
  const parsed = parseFlexibleDateInput(raw);
  if (!parsed) {
    return { error: 'Date of Birth (DOB) must be a valid date (YYYY-MM-DD)' };
  }
  const year = parsed.date.getUTCFullYear();
  if (year < 1950) {
    return { error: 'Date of Birth (DOB) year is out of range' };
  }
  const todayUtc = new Date();
  const todayEndUtc = Date.UTC(
    todayUtc.getUTCFullYear(),
    todayUtc.getUTCMonth(),
    todayUtc.getUTCDate(),
    23,
    59,
    59,
    999
  );
  if (parsed.date.getTime() > todayEndUtc) {
    return { error: 'Date of Birth (DOB) cannot be in the future' };
  }
  return parsed;
}

export function validateRequiredAdmissionDate(raw: unknown): { date?: Date; isoDate?: string; error?: string } {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { error: 'Admission Date is required' };
  }
  const parsed = parseFlexibleDateInput(raw);
  if (!parsed) {
    return { error: 'Admission Date must be a valid date (YYYY-MM-DD)' };
  }
  const year = parsed.date.getUTCFullYear();
  const maxYear = new Date().getUTCFullYear() + 1;
  if (year < 1990 || year > maxYear) {
    return { error: 'Admission Date year is out of valid academic range' };
  }
  return parsed;
}

/**
 * Generates the student's full display name as "<Student Name> <Father's Name> <Surname>"
 * while preserving each field separately in DB, collapsing spaces, and avoiding adjacent duplicates.
 */
export function resolveStudentFullName(params: {
  firstName?: string | null;
  fatherName?: string | null;
  surname?: string | null;
  lastName?: string | null;
  fullName?: string | null;
}): string | null {
  const clean = (raw?: string | null) => raw?.trim().replace(/\s+/g, ' ') || '';
  const fn = clean(params.firstName);
  const fa = clean(params.fatherName);
  const sn = clean(params.surname ?? params.lastName);
  if (fn || fa || sn) {
    const words: string[] = [];
    for (const segment of [fn, fa, sn]) {
      if (!segment) continue;
      const segWords = segment.split(' ');
      if (
        words.length >= segWords.length &&
        segWords.every((w, i) => words[words.length - segWords.length + i].toLowerCase() === w.toLowerCase())
      ) {
        continue;
      }
      const startIdx =
        words.length > 0 && words[words.length - 1].toLowerCase() === segWords[0].toLowerCase() ? 1 : 0;
      words.push(...segWords.slice(startIdx));
    }
    return words.join(' ') || null;
  }
  const full = clean(params.fullName);
  return full || null;
}
