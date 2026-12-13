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
  if (rawValue === undefined || rawValue === null || rawValue === '') {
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

export function validateRequiredMobile(
  rawValue: string | undefined | null,
  label = 'Mobile number'
): string | null {
  if (typeof rawValue !== 'string' || rawValue.length === 0) {
    return `${label} is required`;
  }
  if (!MOBILE_TEN_DIGIT_REGEX.test(rawValue)) {
    return `${label} must be exactly 10 digits (digits only)`;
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
    return `${label} must be exactly 10 digits (digits only)`;
  }
  return null;
}

export function splitStudentFullName(fullName: string | undefined | null): {
  firstName: string;
  lastName: string;
} {
  const parts = (fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', lastName: '' };
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' '),
  };
}

export interface EditStudentFormState {
  firstName: string;
  lastName: string;
  fatherName: string;
  motherName: string;
  mobile: string;
  alternateMobile: string;
  studentType?: 'HOSTELLER' | 'TRAVELLING' | null;
  status: string;
}

export interface EditStudentValidationErrors {
  firstName: string | null;
  lastName: string | null;
  fatherName: string | null;
  motherName: string | null;
  mobile: string | null;
  alternateMobile: string | null;
}

export function evaluateEditStudentForm(
  current: EditStudentFormState,
  initial: EditStudentFormState
): {
  errors: EditStudentValidationErrors;
  hasErrors: boolean;
  payload: Record<string, unknown>;
} {
  const curFirst = current.firstName.trim();
  const initFirst = initial.firstName.trim();
  const curLast = current.lastName.trim();
  const initLast = initial.lastName.trim();

  const firstChanged =
    curFirst !== initFirst || (initFirst === '' && current.firstName !== initial.firstName);
  const lastChanged =
    curLast !== initLast || (initLast === '' && current.lastName !== initial.lastName);
  const nameChanged = firstChanged || lastChanged;

  let firstNameError: string | null = null;
  let lastNameError: string | null = null;

  if (nameChanged) {
    firstNameError = validateRequiredName(current.firstName, 'First name');
    // Single-word existing names (initial lastName === '') stay valid when only First Name is edited
    if (curLast !== '' || initLast !== '' || current.lastName !== initial.lastName) {
      lastNameError = validateRequiredName(current.lastName, 'Last name');
    }
  }

  const curFather = current.fatherName.trim();
  const initFather = initial.fatherName.trim();
  const fatherChanged =
    curFather !== initFather || (initFather === '' && current.fatherName !== initial.fatherName);
  const fatherNameError = fatherChanged
    ? validateRequiredName(current.fatherName, "Father's name")
    : null;

  const curMother = current.motherName.trim();
  const initMother = initial.motherName.trim();
  const motherChanged =
    curMother !== initMother || (initMother === '' && current.motherName !== initial.motherName);
  const motherNameError = motherChanged
    ? validateOptionalName(current.motherName, "Mother's name")
    : null;

  const mobileChanged = current.mobile !== initial.mobile;
  const mobileError = mobileChanged
    ? validateRequiredMobile(current.mobile, 'Mobile number')
    : null;

  const altMobileChanged = current.alternateMobile !== initial.alternateMobile;
  const alternateMobileError = altMobileChanged
    ? validateOptionalMobile(current.alternateMobile, 'Alternate mobile number')
    : null;

  const errors: EditStudentValidationErrors = {
    firstName: firstNameError,
    lastName: lastNameError,
    fatherName: fatherNameError,
    motherName: motherNameError,
    mobile: mobileError,
    alternateMobile: alternateMobileError,
  };

  const hasErrors = Object.values(errors).some(Boolean);
  const payload: Record<string, unknown> = {};

  if (!hasErrors) {
    if (nameChanged) {
      const combinedFullName = [curFirst, curLast].filter(Boolean).join(' ');
      if (curLast !== '') {
        payload.firstName = curFirst;
        payload.lastName = curLast;
      }
      payload.fullName = combinedFullName;
    }
    if (fatherChanged) {
      payload.fatherName = curFather;
    }
    if (motherChanged) {
      payload.motherName = curMother || null;
    }
    if (mobileChanged) {
      payload.mobile = current.mobile;
    }
    if (altMobileChanged) {
      payload.alternateMobile = current.alternateMobile || null;
    }
    if (current.status !== initial.status) {
      payload.status = current.status;
    }
    if (current.studentType !== undefined && current.studentType !== initial.studentType) {
      payload.studentType = current.studentType;
    }
  }

  return { errors, hasErrors, payload };
}
