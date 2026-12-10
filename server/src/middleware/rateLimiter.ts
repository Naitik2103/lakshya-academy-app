import rateLimit from 'express-rate-limit';

export const apiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment and try again.' },
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' },
});

export const otpRequestRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many OTP requests from this network. Please try again later.' },
});

export const otpVerifyRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many verification attempts. Please wait and try again.' },
});

interface OtpThrottleEntry {
  requests: number[];
  resends: number[];
  lastSentAt: number;
}

const OTP_WINDOW_MS = 15 * 60 * 1000;
const OTP_COOLDOWN_MS = 60 * 1000;
const MAX_OTP_REQUESTS_PER_WINDOW = 5;
const MAX_OTP_RESENDS_PER_WINDOW = 3;
const MAX_THROTTLE_ENTRIES = 5000;
const otpThrottleStore = new Map<string, OtpThrottleEntry>();

export function checkOtpIdentifierRateLimit(
  canonicalIdentifier: string,
  mode: 'request' | 'resend',
  nowMs = Date.now()
): { allowed: true } | { allowed: false; retryAfterSeconds: number; message: string } {
  if (otpThrottleStore.size > MAX_THROTTLE_ENTRIES) {
    const pruneBefore = nowMs - OTP_WINDOW_MS;
    for (const [key, item] of otpThrottleStore.entries()) {
      if (item.lastSentAt < pruneBefore) {
        otpThrottleStore.delete(key);
      }
    }
  }

  const entry = otpThrottleStore.get(canonicalIdentifier) ?? {
    requests: [],
    resends: [],
    lastSentAt: 0,
  };

  const cutoff = nowMs - OTP_WINDOW_MS;
  entry.requests = entry.requests.filter((ts) => ts > cutoff);
  entry.resends = entry.resends.filter((ts) => ts > cutoff);

  const sinceLastMs = nowMs - entry.lastSentAt;
  if (entry.lastSentAt > 0 && sinceLastMs < OTP_COOLDOWN_MS) {
    const retryAfterSeconds = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - sinceLastMs) / 1000));
    otpThrottleStore.set(canonicalIdentifier, entry);
    return {
      allowed: false,
      retryAfterSeconds,
      message: `Please wait ${retryAfterSeconds}s before requesting another OTP.`,
    };
  }

  if (mode === 'resend' && entry.resends.length >= MAX_OTP_RESENDS_PER_WINDOW) {
    const oldest = entry.resends[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + OTP_WINDOW_MS - nowMs) / 1000));
    otpThrottleStore.set(canonicalIdentifier, entry);
    return {
      allowed: false,
      retryAfterSeconds,
      message: 'Maximum OTP resend limit reached. Please try again after 15 minutes.',
    };
  }

  const totalActions = entry.requests.length + entry.resends.length;
  if (totalActions >= MAX_OTP_REQUESTS_PER_WINDOW) {
    const oldest = Math.min(
      entry.requests[0] ?? nowMs,
      entry.resends[0] ?? nowMs
    );
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + OTP_WINDOW_MS - nowMs) / 1000));
    otpThrottleStore.set(canonicalIdentifier, entry);
    return {
      allowed: false,
      retryAfterSeconds,
      message: 'Too many OTP requests for this account. Please try again later.',
    };
  }

  if (mode === 'request') {
    entry.requests.push(nowMs);
  } else {
    entry.resends.push(nowMs);
  }
  entry.lastSentAt = nowMs;
  otpThrottleStore.set(canonicalIdentifier, entry);
  return { allowed: true };
}

export const OTP_RESEND_COOLDOWN_SECONDS = Math.ceil(OTP_COOLDOWN_MS / 1000);
