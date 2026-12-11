export const STUDENT_NAME_REGEX = /^\p{L}[\p{L}\p{M}]*(?: +\p{L}[\p{L}\p{M}]*)*$/u;
export const MOBILE_TEN_DIGIT_REGEX = /^\d{10}$/;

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

export function resolveStudentFullName(params: {
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
}): string | null {
  const fn = params.firstName?.trim() || '';
  const ln = params.lastName?.trim() || '';
  if (fn || ln) {
    return [fn, ln].filter(Boolean).join(' ');
  }
  const full = params.fullName?.trim() || '';
  return full || null;
}
