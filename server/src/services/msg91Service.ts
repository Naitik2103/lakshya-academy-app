import crypto from 'crypto';
import { env } from '../config/env.js';

export type IdentifierKind = 'email' | 'mobile';

export interface NormalizedIdentifier {
  kind: IdentifierKind;
  canonical: string;
  userLookupValues: string[];
}

export interface Msg91VerifyResult {
  normalizedIdentifier: NormalizedIdentifier;
}

export class Msg91VerificationError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'Msg91VerificationError';
    this.status = status;
    this.code = code;
  }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Normalizes an email address or mobile number into a canonical identifier
 * and the candidate formats stored on User records.
 */
export function normalizeAuthIdentifier(raw: string): NormalizedIdentifier | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.includes('@')) {
    const email = trimmed.toLowerCase();
    if (!EMAIL_PATTERN.test(email) || email.length > 254) {
      return null;
    }
    return {
      kind: 'email',
      canonical: email,
      userLookupValues: [email],
    };
  }

  const digits = trimmed.replace(/[^\d]/g, '');
  if (digits.length < 10 || digits.length > 15) {
    return null;
  }

  // Indian mobile numbers in our DB are typically stored as 10 digits (e.g. 9822011001),
  // whereas MSG91 returns country-code-prefixed digits without '+' (e.g. 919822011001).
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    const withCountry = `91${digits}`;
    return {
      kind: 'mobile',
      canonical: withCountry,
      userLookupValues: [digits, withCountry, `+${withCountry}`],
    };
  }

  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) {
    const localTen = digits.slice(2);
    return {
      kind: 'mobile',
      canonical: digits,
      userLookupValues: [localTen, digits, `+${digits}`],
    };
  }

  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits.slice(1))) {
    const localTen = digits.slice(1);
    const withCountry = `91${localTen}`;
    return {
      kind: 'mobile',
      canonical: withCountry,
      userLookupValues: [localTen, withCountry, `+${withCountry}`],
    };
  }

  return {
    kind: 'mobile',
    canonical: digits,
    userLookupValues: [digits, `+${digits}`],
  };
}

/**
 * Builds a deterministic primary-key ID for ActivityLog from an irreversible SHA-256 digest
 * so the raw MSG91 access token is never persisted or logged.
 */
export function buildMsg91TokenReplayId(accessToken: string): {
  digest: string;
  activityId: string;
} {
  const digest = crypto.createHash('sha256').update(accessToken.trim()).digest('hex');
  return {
    digest,
    activityId: `msg91_tok_${digest}`,
  };
}

function extractVerifiedIdentifierCandidate(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;

  if (record.type !== 'success') {
    return null;
  }

  if (typeof record.message === 'string' && record.message.trim()) {
    return record.message.trim();
  }

  const nestedSources = [record.message, record.data];
  for (const source of nestedSources) {
    if (source && typeof source === 'object') {
      const nested = source as Record<string, unknown>;
      for (const key of ['identifier', 'mobile', 'email', 'message']) {
        if (typeof nested[key] === 'string' && nested[key].trim()) {
          return nested[key].trim();
        }
      }
    }
  }

  return null;
}

/**
 * Validates an MSG91 widget JWT access-token server-side using the account's
 * secret AuthKey and returns the verified canonical identifier.
 */
export async function verifyMsg91AccessToken(
  accessToken: string,
  fetchImpl: typeof fetch = fetch
): Promise<Msg91VerifyResult> {
  if (!env.msg91AuthKey) {
    throw new Msg91VerificationError(
      503,
      'MSG91_NOT_CONFIGURED',
      'Password reset OTP verification is not configured on the server.'
    );
  }

  const trimmedToken = accessToken.trim();
  if (!trimmedToken || trimmedToken.length < 16) {
    throw new Msg91VerificationError(
      400,
      'INVALID_ACCESS_TOKEN',
      'Invalid OTP verification token. Please verify again.'
    );
  }

  let response: Response;
  try {
    response = await fetchImpl(env.msg91VerifyUrl, {
      method: 'POST',
      headers: {
        authkey: env.msg91AuthKey,
        'content-type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ 'access-token': trimmedToken }),
      signal: AbortSignal.timeout(env.msg91VerifyTimeoutMs),
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'TimeoutError';
    throw new Msg91VerificationError(
      502,
      isTimeout ? 'MSG91_TIMEOUT' : 'MSG91_NETWORK_ERROR',
      'Unable to reach verification service right now. Please try again.'
    );
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    throw new Msg91VerificationError(
      502,
      'MSG91_INVALID_RESPONSE',
      'Verification service returned an unexpected response. Please try again.'
    );
  }

  // MSG91 v5 API may return HTTP 200 with { type: 'error', message: '...' }
  const candidate = extractVerifiedIdentifierCandidate(payload);
  if (!response.ok || !candidate) {
    throw new Msg91VerificationError(
      401,
      'MSG91_TOKEN_REJECTED',
      'OTP verification failed or expired. Please request a new code.'
    );
  }

  const normalizedIdentifier = normalizeAuthIdentifier(candidate);
  if (!normalizedIdentifier) {
    throw new Msg91VerificationError(
      401,
      'MSG91_IDENTIFIER_UNPARSABLE',
      'OTP verification could not confirm a valid email or mobile number.'
    );
  }

  return { normalizedIdentifier };
}
