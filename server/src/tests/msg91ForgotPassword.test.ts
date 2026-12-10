import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../config/env.js';
import {
  buildMsg91TokenReplayId,
  Msg91VerificationError,
  normalizeAuthIdentifier,
  verifyMsg91AccessToken,
} from '../services/msg91Service.js';
import { checkOtpIdentifierRateLimit, OTP_RESEND_COOLDOWN_SECONDS } from '../middleware/rateLimiter.js';

describe('Preserved MSG91 Service Helpers & OTP Rate Limiter Unit Tests', () => {
  beforeEach(() => {
    env.msg91AuthKey = 'test_server_msg91_authkey_only';
  });

  it('normalizes Indian mobile numbers and emails consistently', () => {
    expect(normalizeAuthIdentifier('  Arjun.Mehta@LakshyaAcademy.Edu.In ')).toEqual({
      kind: 'email',
      canonical: 'arjun.mehta@lakshyaacademy.edu.in',
      userLookupValues: ['arjun.mehta@lakshyaacademy.edu.in'],
    });

    const mobileVariants = ['9822011001', '919822011001', '+91 98220-11001', '09822011001'];
    for (const variant of mobileVariants) {
      expect(normalizeAuthIdentifier(variant)).toEqual({
        kind: 'mobile',
        canonical: '919822011001',
        userLookupValues: ['9822011001', '919822011001', '+919822011001'],
      });
    }

    expect(normalizeAuthIdentifier('12')).toBeNull();
  });

  it('verifies MSG91 access token server-side and rejects HTTP 200 error payloads', async () => {
    const okFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ type: 'success', message: '919822011001' }), { status: 200 })
    );

    const verified = await verifyMsg91AccessToken('header.payload.signature_token_123', okFetch);
    expect(verified.normalizedIdentifier.canonical).toBe('919822011001');
    expect(okFetch).toHaveBeenCalledWith(
      env.msg91VerifyUrl,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ authkey: 'test_server_msg91_authkey_only' }),
      })
    );

    const softErrFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ type: 'error', message: 'Invalid Access Token' }), { status: 200 })
    );

    await expect(verifyMsg91AccessToken('header.payload.bad_token_123', softErrFetch)).rejects.toThrow(
      Msg91VerificationError
    );
  });

  it('builds deterministic SHA-256 replay activity IDs without exposing raw tokens', () => {
    const rawToken = 'msg91.sensitive.jwt.token';
    const replay = buildMsg91TokenReplayId(rawToken);
    expect(replay.activityId).toMatch(/^msg91_tok_[a-f0-9]{64}$/);
    expect(replay.activityId).not.toContain(rawToken);
  });

  it('enforces 60s OTP cooldown and max resend limits per identifier', () => {
    const t0 = 1_700_000_000_000;
    const key = '919800001234';
    const stepMs = (OTP_RESEND_COOLDOWN_SECONDS + 1) * 1000;

    expect(OTP_RESEND_COOLDOWN_SECONDS).toBe(60);
    expect(checkOtpIdentifierRateLimit(key, 'request', t0).allowed).toBe(true);

    // Immediate resend within 60s cooldown is blocked
    const earlyResend = checkOtpIdentifierRateLimit(key, 'resend', t0 + 10_000);
    expect(earlyResend.allowed).toBe(false);

    // 3 resends spaced >60s apart succeed, 4th resend fails
    expect(checkOtpIdentifierRateLimit(key, 'resend', t0 + stepMs).allowed).toBe(true);
    expect(checkOtpIdentifierRateLimit(key, 'resend', t0 + stepMs * 2).allowed).toBe(true);
    expect(checkOtpIdentifierRateLimit(key, 'resend', t0 + stepMs * 3).allowed).toBe(true);

    const fourthResend = checkOtpIdentifierRateLimit(key, 'resend', t0 + stepMs * 4);
    expect(fourthResend.allowed).toBe(false);
  });
});
