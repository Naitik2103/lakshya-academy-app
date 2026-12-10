import crypto from 'crypto';

const TEMP_PASSWORD_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const TEMP_PASSWORD_LOWER = 'abcdefghijkmnopqrstuvwxyz';
const TEMP_PASSWORD_DIGITS = '23456789';
const TEMP_PASSWORD_SYMBOLS = '@#$%';
const ALL_TEMP_PASSWORD_CHARS =
  TEMP_PASSWORD_UPPER + TEMP_PASSWORD_LOWER + TEMP_PASSWORD_DIGITS + TEMP_PASSWORD_SYMBOLS;

function pickRandomChar(charset: string): string {
  return charset[crypto.randomInt(0, charset.length)];
}

/**
 * Generates a cryptographically strong, unambiguous random temporary password
 * for newly onboarded portal accounts.
 */
export function generateTemporaryPassword(length = 12): string {
  const targetLength = Math.max(10, length);
  const chars = [
    pickRandomChar(TEMP_PASSWORD_UPPER),
    pickRandomChar(TEMP_PASSWORD_LOWER),
    pickRandomChar(TEMP_PASSWORD_DIGITS),
    pickRandomChar(TEMP_PASSWORD_SYMBOLS),
  ];

  while (chars.length < targetLength) {
    chars.push(pickRandomChar(ALL_TEMP_PASSWORD_CHARS));
  }

  // Fisher-Yates shuffle using crypto.randomInt
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}
