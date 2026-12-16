import type { AcademySettingsData, OfficialReceiptBranding, ReceiptItem } from '@/types/api';

export const INDIAN_GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
export const OFFICIAL_RECEIPT_EMAIL = 'lakshyaacademyonline12@gmail.com';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface ResolvedReceiptBranding {
  academyName: string;
  tagline: string;
  address: string;
  phone: string;
  email: string;
  gstDisplay: string;
}

/**
 * Resolves receipt header branding consistently across mobile receipt preview,
 * web print HTML, and backend PDF output. Server-resolved `branding` takes priority,
 * with `settings.address` always winning over legacy branch contact fields.
 */
export function resolveReceiptBranding(
  receipt: ReceiptItem,
  settings: AcademySettingsData['settings'],
  serverBranding?: OfficialReceiptBranding | null
): ResolvedReceiptBranding {
  if (serverBranding) {
    return {
      academyName: serverBranding.academyName || 'Lakshya Academy',
      tagline: serverBranding.tagline || 'HERE WE CREATE AWAKENED MINDS',
      address: (serverBranding.address || '').trim(),
      phone: (serverBranding.phone || '').trim(),
      email: serverBranding.email || OFFICIAL_RECEIPT_EMAIL,
      gstDisplay:
        serverBranding.gstDisplay ||
        (serverBranding.gstNumber
          ? `GSTIN: ${serverBranding.gstNumber.trim().toUpperCase()}`
          : 'GSTIN: Not Configured'),
    };
  }

  const academyName = (settings?.academyName || '').trim() || 'Lakshya Academy';
  const tagline = (settings?.tagline || '').trim() || 'HERE WE CREATE AWAKENED MINDS';
  const settingsAddress = (settings?.address || '').trim();
  const branchFallbackAddress = [
    receipt.branch?.name,
    receipt.branch?.address,
    receipt.branch?.city,
    receipt.branch?.pincode,
  ]
    .map((part) => (part || '').trim())
    .filter(Boolean)
    .join(', ');

  const gstTrimmed = (settings?.gstNumber || '').trim().toUpperCase();
  const phone = (settings?.phone || '').trim() || (receipt.branch?.phone || '').trim();

  return {
    academyName,
    tagline,
    address: settingsAddress || branchFallbackAddress,
    phone,
    email: OFFICIAL_RECEIPT_EMAIL,
    gstDisplay: gstTrimmed ? `GSTIN: ${gstTrimmed}` : 'GSTIN: Not Configured',
  };
}

export interface AcademySettingsFormInput {
  academyName: string;
  tagline: string;
  email: string;
  phone: string;
  address: string;
  gstNumber: string;
  receiptPrefix: string;
  receiptFormat: 'ACADEMIC_YEAR_SLASH' | 'LEGACY_DASH';
  authorizedSignatory: string;
  receiptFooterNote: string;
  reminderDaysBefore: string;
  reminderOnDueDate: boolean;
  reminderDaysAfter: string;
}

export type AcademySettingsValidationResult =
  | {
      ok: true;
      payload: {
        academyName: string;
        tagline: string;
        email: string;
        phone: string;
        address: string;
        gstNumber: string | null;
        receiptPrefix: string;
        receiptFormat: 'ACADEMIC_YEAR_SLASH' | 'LEGACY_DASH';
        authorizedSignatory: string;
        receiptFooterNote: string;
        reminderDaysBefore: number;
        reminderOnDueDate: boolean;
        reminderDaysAfter: number;
      };
    }
  | {
      ok: false;
      fieldErrors: {
        academyName?: string;
        email?: string;
        address?: string;
        gstNumber?: string;
        receiptPrefix?: string;
        reminderDaysBefore?: string;
        reminderDaysAfter?: string;
      };
      summaryError: string;
    };

function parseReminderDays(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 0 || num > 30) return null;
  return num;
}

export function validateAcademySettingsForm(
  input: AcademySettingsFormInput
): AcademySettingsValidationResult {
  const fieldErrors: {
    academyName?: string;
    email?: string;
    address?: string;
    gstNumber?: string;
    receiptPrefix?: string;
    reminderDaysBefore?: string;
    reminderDaysAfter?: string;
  } = {};

  const academyName = input.academyName.trim();
  const tagline = input.tagline.trim();
  const email = input.email.trim();
  const phone = input.phone.trim();
  const address = input.address.trim();
  const normalizedGst = input.gstNumber.trim().toUpperCase();
  const receiptPrefix = input.receiptPrefix.trim();
  const authorizedSignatory = input.authorizedSignatory.trim();
  const receiptFooterNote = input.receiptFooterNote.trim();

  if (academyName.length < 2) {
    fieldErrors.academyName = 'Academy name must be at least 2 characters.';
  }
  if (email && !EMAIL_REGEX.test(email)) {
    fieldErrors.email = 'Enter a valid official email address or leave blank.';
  }
  if (address.length < 4) {
    fieldErrors.address = 'Enter the official academy address (at least 4 characters).';
  }
  if (normalizedGst && !INDIAN_GSTIN_REGEX.test(normalizedGst)) {
    fieldErrors.gstNumber = 'Enter a valid 15-character Indian GSTIN or leave blank.';
  }
  if (receiptPrefix.length < 1 || receiptPrefix.length > 15) {
    fieldErrors.receiptPrefix = 'Receipt prefix must be between 1 and 15 characters.';
  }

  const beforeDays = parseReminderDays(input.reminderDaysBefore);
  if (beforeDays === null) {
    fieldErrors.reminderDaysBefore = 'Enter a whole number between 0 and 30.';
  }
  const afterDays = parseReminderDays(input.reminderDaysAfter);
  if (afterDays === null) {
    fieldErrors.reminderDaysAfter = 'Enter a whole number between 0 and 30.';
  }

  const firstError =
    fieldErrors.academyName ||
    fieldErrors.email ||
    fieldErrors.address ||
    fieldErrors.gstNumber ||
    fieldErrors.receiptPrefix ||
    fieldErrors.reminderDaysBefore ||
    fieldErrors.reminderDaysAfter;

  if (firstError || beforeDays === null || afterDays === null) {
    return {
      ok: false,
      fieldErrors,
      summaryError: firstError || 'Please check the highlighted Academy Settings fields.',
    };
  }

  return {
    ok: true,
    payload: {
      academyName,
      tagline,
      email,
      phone,
      address,
      gstNumber: normalizedGst || null,
      receiptPrefix,
      receiptFormat: input.receiptFormat,
      authorizedSignatory,
      receiptFooterNote,
      reminderDaysBefore: beforeDays,
      reminderOnDueDate: input.reminderOnDueDate,
      reminderDaysAfter: afterDays,
    },
  };
}
