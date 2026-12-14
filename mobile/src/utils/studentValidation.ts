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

export function normalizeRollNumber(rawValue: string | undefined | null): string {
  return String(rawValue ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
}

export function validateRequiredRollNumber(
  rawValue: string | undefined | null,
  label = 'Roll Number'
): string | null {
  const normalized = normalizeRollNumber(rawValue);
  if (!normalized) {
    return `${label} is required`;
  }
  if (normalized.length > 40) {
    return `${label} must be at most 40 characters`;
  }
  if (!ROLL_NUMBER_REGEX.test(normalized)) {
    return `${label} may contain letters, digits, hyphens, slashes, dots, or spaces only`;
  }
  return null;
}

export function validateRequiredAddress(
  rawValue: string | undefined | null,
  label = 'Address'
): string | null {
  if (typeof rawValue !== 'string' || !rawValue.trim()) {
    return `${label} is required`;
  }
  if (rawValue.trim().length < 3) {
    return `${label} must be at least 3 characters`;
  }
  return null;
}

export function validateRequiredIsoDate(
  rawValue: string | undefined | null,
  label: string,
  options?: { disallowFuture?: boolean; minYear?: number }
): string | null {
  const str = String(rawValue ?? '').trim();
  if (!str) {
    return `${label} is required`;
  }
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) {
    return `${label} must be in YYYY-MM-DD format`;
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return `${label} is not a valid calendar date`;
  }
  if (options?.minYear && year < options.minYear) {
    return `${label} year must be ${options.minYear} or later`;
  }
  if (options?.disallowFuture) {
    const today = new Date();
    const todayEnd = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 23, 59, 59);
    if (d.getTime() > todayEnd) {
      return `${label} cannot be in the future`;
    }
  }
  return null;
}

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

export function splitStudentFullName(
  fullName: string | undefined | null,
  fatherName?: string | null
): {
  firstName: string;
  lastName: string;
} {
  const parts = (fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', lastName: '' };
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  const fatherParts = (fatherName || '').trim().split(/\s+/).filter(Boolean);
  if (
    fatherParts.length > 0 &&
    parts.length > fatherParts.length + 1 &&
    fatherParts.every((fp, i) => parts[i + 1]?.toLowerCase() === fp.toLowerCase())
  ) {
    return {
      firstName: parts[0],
      lastName: parts.slice(1 + fatherParts.length).join(' '),
    };
  }
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' '),
  };
}

export interface EditStudentFormState {
  firstName: string;
  lastName: string;
  fatherName: string;
  motherName?: string;
  rollNumber?: string;
  dob?: string;
  gender?: 'MALE' | 'FEMALE' | 'OTHER';
  address?: string;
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
  rollNumber: string | null;
  dob: string | null;
  address: string | null;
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
    firstNameError = validateRequiredName(current.firstName, 'Student Name');
    // Single-word legacy names (initial lastName === '') stay valid when only Student Name is edited
    if (curLast !== '' || initLast !== '' || current.lastName !== initial.lastName) {
      lastNameError = validateRequiredName(current.lastName, 'Surname');
    }
  }

  const curFather = current.fatherName.trim();
  const initFather = initial.fatherName.trim();
  const fatherChanged =
    curFather !== initFather || (initFather === '' && current.fatherName !== initial.fatherName);
  const fatherNameError = fatherChanged
    ? validateRequiredName(current.fatherName, "Father's Name")
    : null;

  const curMotherRaw = current.motherName ?? '';
  const initMotherRaw = initial.motherName ?? '';
  const curMother = curMotherRaw.trim();
  const initMother = initMotherRaw.trim();
  const motherChanged =
    curMother !== initMother || (initMother === '' && curMotherRaw !== initMotherRaw);
  const motherNameError = motherChanged
    ? validateOptionalName(curMotherRaw, "Mother's name")
    : null;

  const curRoll = normalizeRollNumber(current.rollNumber ?? '');
  const initRoll = normalizeRollNumber(initial.rollNumber ?? '');
  const rollChanged = curRoll !== initRoll;
  const rollNumberError = rollChanged ? validateRequiredRollNumber(current.rollNumber) : null;

  const curDob = (current.dob ?? '').trim();
  const initDob = (initial.dob ?? '').trim();
  const dobChanged = curDob !== initDob;
  const dobError =
    dobChanged && curDob
      ? validateRequiredIsoDate(curDob, 'Date of Birth (DOB)', { disallowFuture: true, minYear: 1950 })
      : null;

  const curAddress = (current.address ?? '').trim();
  const initAddress = (initial.address ?? '').trim();
  const addressChanged = curAddress !== initAddress;
  const addressError = addressChanged ? validateRequiredAddress(current.address, 'Address') : null;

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
    rollNumber: rollNumberError,
    dob: dobError,
    address: addressError,
    mobile: mobileError,
    alternateMobile: alternateMobileError,
  };

  const hasErrors = Object.values(errors).some(Boolean);
  const payload: Record<string, unknown> = {};

  if (!hasErrors) {
    if (nameChanged) {
      payload.firstName = curFirst;
      if (curLast !== '') {
        payload.surname = curLast;
      }
    }
    if (fatherChanged) {
      payload.fatherName = curFather;
    }
    if (nameChanged || fatherChanged) {
      if (curLast === '' && !fatherChanged) {
        payload.fullName = curFirst;
      } else {
        payload.fullName =
          resolveStudentFullName({
            firstName: curFirst,
            fatherName: curFather,
            surname: curLast,
          }) ?? (curLast ? `${curFirst} ${curLast}` : curFirst);
      }
    }
    if (motherChanged) {
      payload.motherName = curMother || null;
    }
    if (rollChanged) {
      payload.rollNumber = curRoll || null;
    }
    if (dobChanged && curDob) {
      payload.dob = curDob;
    }
    if (current.gender !== undefined && current.gender !== initial.gender) {
      payload.gender = current.gender;
    }
    if (addressChanged) {
      payload.address = curAddress;
    }
    if (mobileChanged) {
      payload.mobile = current.mobile;
    }
    if (altMobileChanged) {
      payload.alternateMobile = current.alternateMobile || null;
    }
    if (current.studentType && current.studentType !== initial.studentType) {
      payload.studentType = current.studentType;
    }
    if (current.status !== initial.status) {
      payload.status = current.status;
    }
  }

  return { errors, hasErrors, payload };
}
