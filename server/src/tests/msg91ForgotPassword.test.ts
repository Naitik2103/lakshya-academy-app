import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

const state = vi.hoisted(() => {
  type MockUser = {
    id: string;
    email: string;
    mobile: string | null;
    passwordHash: string;
    fullName: string;
    avatarUrl: string | null;
    roleId: string;
    roleType: 'SUPER_ADMIN' | 'BRANCH_ADMIN' | 'STAFF' | 'TEACHER' | 'STUDENT' | 'PARENT';
    branchId: string | null;
    isActive: boolean;
    resetTokenHash: string | null;
    resetTokenExp: Date | null;
    lastLoginAt: Date | null;
    googleSub: string | null;
    staffPermissions: null;
    branch: null;
    studentProfile: null;
    parentProfile: null;
    teacherProfile: null;
  };

  return {
    users: [] as MockUser[],
    sessions: [] as { id: string; userId: string; tokenId: string; revokedAt: Date | null }[],
    activityLogs: [] as { id: string; action: string; entityType: string; entityId: string | null; userId: string | null; description: string }[],
    mockFetch: vi.fn<typeof fetch>(),
  };
});

vi.mock('../config/prisma.js', () => {
  const matchUser = (where: Record<string, unknown>, user: (typeof state.users)[number]) => {
    if (where.id && user.id !== where.id) return false;
    if (typeof where.isActive === 'boolean' && user.isActive !== where.isActive) return false;
    if (where.resetTokenHash && user.resetTokenHash !== where.resetTokenHash) return false;
    if (where.resetTokenExp && typeof where.resetTokenExp === 'object') {
      const gt = (where.resetTokenExp as { gt?: Date }).gt;
      if (gt && (!user.resetTokenExp || user.resetTokenExp <= gt)) return false;
    }
    if (where.OR && Array.isArray(where.OR)) {
      const matchedOr = where.OR.some((clause: Record<string, unknown>) => {
        if (clause.email && typeof clause.email === 'object') {
          const eq = (clause.email as { equals?: string }).equals;
          return eq ? user.email.toLowerCase() === eq.toLowerCase() : false;
        }
        if (typeof clause.mobile === 'string') {
          return user.mobile === clause.mobile;
        }
        return false;
      });
      if (!matchedOr) return false;
    } else {
      if (where.email && typeof where.email === 'object') {
        const eq = (where.email as { equals?: string }).equals;
        if (!eq || user.email.toLowerCase() !== eq.toLowerCase()) return false;
      }
      if (where.mobile && typeof where.mobile === 'object') {
        const inList = (where.mobile as { in?: string[] }).in;
        if (!inList || !user.mobile || !inList.includes(user.mobile)) return false;
      }
    }
    return true;
  };

  const prismaMock = {
    user: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return state.users.find((u) => matchUser(where, u)) ?? null;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const user = state.users.find((u) => u.id === where.id);
        if (!user) throw new Error('User not found');
        Object.assign(user, data);
        return user;
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        let count = 0;
        for (const user of state.users) {
          if (matchUser(where, user)) {
            Object.assign(user, data);
            count += 1;
          }
        }
        return { count };
      }),
    },
    userSession: {
      create: vi.fn(async ({ data }: { data: { userId: string; tokenId: string } }) => {
        const row = { id: `sess_${state.sessions.length + 1}`, userId: data.userId, tokenId: data.tokenId, revokedAt: null };
        state.sessions.push(row);
        return row;
      }),
      updateMany: vi.fn(async ({ where, data }: { where: { userId?: string; revokedAt?: Date | null }; data: { revokedAt: Date } }) => {
        let count = 0;
        for (const s of state.sessions) {
          if ((!where.userId || s.userId === where.userId) && (where.revokedAt === undefined || s.revokedAt === where.revokedAt)) {
            s.revokedAt = data.revokedAt;
            count += 1;
          }
        }
        return { count };
      }),
    },
    activityLog: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return state.activityLogs.find((l) => l.id === where.id) ?? null;
      }),
      create: vi.fn(async ({ data }: { data: { id?: string; action: string; entityType: string; entityId?: string | null; userId?: string | null; description: string } }) => {
        const id = data.id ?? `log_${state.activityLogs.length + 1}`;
        if (state.activityLogs.some((l) => l.id === id)) {
          throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed on id', {
            code: 'P2002',
            clientVersion: '6.19.3',
          });
        }
        const row = {
          id,
          action: data.action,
          entityType: data.entityType,
          entityId: data.entityId ?? null,
          userId: data.userId ?? null,
          description: data.description,
        };
        state.activityLogs.push(row);
        return row;
      }),
    },
    $transaction: vi.fn(async (arg: unknown) => {
      if (typeof arg === 'function') {
        return (arg as (tx: typeof prismaMock) => Promise<unknown>)(prismaMock);
      }
      if (Array.isArray(arg)) {
        const results = [];
        for (const op of arg) {
          results.push(await op);
        }
        return results;
      }
      return [];
    }),
  };

  return { prisma: prismaMock };
});

import { env } from '../config/env.js';
import { createApp } from '../app.js';
import {
  buildMsg91TokenReplayId,
  Msg91VerificationError,
  normalizeAuthIdentifier,
  verifyMsg91AccessToken,
} from '../services/msg91Service.js';
import { checkOtpIdentifierRateLimit } from '../middleware/rateLimiter.js';

const app = createApp();

describe('MSG91 Forgot Password OTP Security & Flow', () => {
  beforeEach(async () => {
    env.msg91AuthKey = 'test_server_msg91_authkey_only';
    vi.stubGlobal('fetch', state.mockFetch);
    state.mockFetch.mockReset();

    const oldHash = await bcrypt.hash('OldPassword@123', 10);
    state.users = [
      {
        id: 'user_super_1',
        email: 'arjun.mehta@lakshyaacademy.edu.in',
        mobile: '9822011001',
        passwordHash: oldHash,
        fullName: 'Arjun Mehta',
        avatarUrl: null,
        roleId: 'role_super',
        roleType: 'SUPER_ADMIN',
        branchId: null,
        isActive: true,
        resetTokenHash: null,
        resetTokenExp: null,
        lastLoginAt: null,
        googleSub: null,
        staffPermissions: null,
        branch: null,
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
      {
        id: 'user_inactive_1',
        email: 'inactive@lakshyaacademy.edu.in',
        mobile: '9822099999',
        passwordHash: oldHash,
        fullName: 'Inactive Staff',
        avatarUrl: null,
        roleId: 'role_staff',
        roleType: 'STAFF',
        branchId: null,
        isActive: false,
        resetTokenHash: null,
        resetTokenExp: null,
        lastLoginAt: null,
        googleSub: null,
        staffPermissions: null,
        branch: null,
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
    ];
    state.sessions = [
      { id: 'sess_existing', userId: 'user_super_1', tokenId: 'tok_old_1', revokedAt: null },
    ];
    state.activityLogs = [];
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

  it('returns identical non-enumerating responses for known and unknown identifiers', async () => {
    const existingRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ identifier: 'arjun.mehta@lakshyaacademy.edu.in' });

    const missingRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ identifier: 'nobody@lakshyaacademy.edu.in' });

    expect(existingRes.status).toBe(200);
    expect(missingRes.status).toBe(200);
    expect(existingRes.body).toEqual(missingRes.body);
    expect(existingRes.body.previewResetCode).toBeUndefined();
  });

  it('completes full mobile OTP verification, enforces replay protection, hashes password, revokes sessions, and allows login', async () => {
    const rawAccessToken = 'msg91.jwt.access.token.mobile.unique_1';
    state.mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ type: 'success', message: '919822011001' }), { status: 200 })
    );

    const verifyRes = await request(app)
      .post('/api/auth/forgot-password/verify-otp')
      .send({ identifier: '9822011001', accessToken: rawAccessToken });

    expect(verifyRes.status).toBe(200);
    expect(typeof verifyRes.body.resetToken).toBe('string');
    expect(verifyRes.body.resetToken.length).toBe(64);

    // Ensure raw accessToken and raw resetToken are NOT persisted in logs or user record
    const { activityId } = buildMsg91TokenReplayId(rawAccessToken);
    const replayLog = state.activityLogs.find((l) => l.id === activityId);
    expect(replayLog).toBeDefined();
    expect(JSON.stringify(replayLog)).not.toContain(rawAccessToken);
    expect(state.users[0].resetTokenHash).toBe(
      crypto.createHash('sha256').update(verifyRes.body.resetToken).digest('hex')
    );

    // Replaying the same MSG91 accessToken must be rejected cleanly
    const replayRes = await request(app)
      .post('/api/auth/forgot-password/verify-otp')
      .send({ identifier: '9822011001', accessToken: rawAccessToken });
    expect(replayRes.status).toBe(401);
    expect(state.mockFetch).toHaveBeenCalledTimes(1);

    // Complete password reset
    const resetRes = await request(app).post('/api/auth/reset-password').send({
      identifier: '+91 9822011001',
      resetToken: verifyRes.body.resetToken,
      newPassword: 'NewStrongPassword@2026',
    });
    expect(resetRes.status).toBe(200);
    expect(state.users[0].resetTokenHash).toBeNull();
    expect(state.users[0].resetTokenExp).toBeNull();
    expect(state.sessions[0].revokedAt).toBeInstanceOf(Date);

    // Single-use: reusing the resetToken fails
    const secondReset = await request(app).post('/api/auth/reset-password').send({
      identifier: '9822011001',
      resetToken: verifyRes.body.resetToken,
      newPassword: 'AnotherPassword@2026',
    });
    expect(secondReset.status).toBe(400);

    // Existing login endpoint works with new password & rejects old password
    const oldLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'arjun.mehta@lakshyaacademy.edu.in', password: 'OldPassword@123' });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'arjun.mehta@lakshyaacademy.edu.in', password: 'NewStrongPassword@2026' });
    expect(newLogin.status).toBe(200);
    expect(newLogin.body.token).toBeTruthy();
  });

  it('rejects verified MSG91 token when identifier does not match requested account and prevents reuse', async () => {
    const mismatchToken = 'msg91.jwt.access.token.mismatch_1';
    state.mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ type: 'success', message: '919899999999' }), { status: 200 })
    );

    const res = await request(app)
      .post('/api/auth/forgot-password/verify-otp')
      .send({ identifier: 'arjun.mehta@lakshyaacademy.edu.in', accessToken: mismatchToken });

    expect(res.status).toBe(400);
    expect(res.body.resetToken).toBeUndefined();
    expect(state.users[0].resetTokenHash).toBeNull();

    // Token was burned even on mismatch so it cannot be re-probed
    const secondAttempt = await request(app)
      .post('/api/auth/forgot-password/verify-otp')
      .send({ identifier: '9899999999', accessToken: mismatchToken });
    expect(secondAttempt.status).toBe(401);
  });

  it('rejects direct /reset-password without valid backend authorization or with expired token', async () => {
    const unverifiedRes = await request(app).post('/api/auth/reset-password').send({
      identifier: 'arjun.mehta@lakshyaacademy.edu.in',
      resetToken: '123456',
      newPassword: 'BypassAttempt@123',
    });
    expect(unverifiedRes.status).toBe(400);

    const expiredToken = crypto.randomBytes(32).toString('hex');
    state.users[0].resetTokenHash = crypto.createHash('sha256').update(expiredToken).digest('hex');
    state.users[0].resetTokenExp = new Date(Date.now() - 60_000);

    const expiredRes = await request(app).post('/api/auth/reset-password').send({
      identifier: 'arjun.mehta@lakshyaacademy.edu.in',
      resetToken: expiredToken,
      newPassword: 'ExpiredAttempt@123',
    });
    expect(expiredRes.status).toBe(400);
  });

  it('handles concurrent accessToken and concurrent resetToken races atomically', async () => {
    const raceAccessToken = 'msg91.jwt.access.token.race_1';
    state.mockFetch.mockImplementation(
      async () => new Response(JSON.stringify({ type: 'success', message: 'arjun.mehta@lakshyaacademy.edu.in' }), { status: 200 })
    );

    const [v1, v2] = await Promise.all([
      request(app)
        .post('/api/auth/forgot-password/verify-otp')
        .send({ identifier: 'arjun.mehta@lakshyaacademy.edu.in', accessToken: raceAccessToken }),
      request(app)
        .post('/api/auth/forgot-password/verify-otp')
        .send({ identifier: 'arjun.mehta@lakshyaacademy.edu.in', accessToken: raceAccessToken }),
    ]);

    const statuses = [v1.status, v2.status].sort();
    expect(statuses).toEqual([200, 401]);
    const validResetToken = v1.status === 200 ? v1.body.resetToken : v2.body.resetToken;

    const [r1, r2] = await Promise.all([
      request(app).post('/api/auth/reset-password').send({
        identifier: 'arjun.mehta@lakshyaacademy.edu.in',
        resetToken: validResetToken,
        newPassword: 'ConcurrentPass1@2026',
      }),
      request(app).post('/api/auth/reset-password').send({
        identifier: 'arjun.mehta@lakshyaacademy.edu.in',
        resetToken: validResetToken,
        newPassword: 'ConcurrentPass2@2026',
      }),
    ]);

    expect([r1.status, r2.status].sort()).toEqual([200, 400]);
  });

  it('enforces OTP cooldown and max resend limits per identifier', () => {
    const t0 = 1_700_000_000_000;
    const key = '919800001234';

    expect(checkOtpIdentifierRateLimit(key, 'request', t0).allowed).toBe(true);
    // Immediate resend within 30s cooldown is blocked
    const earlyResend = checkOtpIdentifierRateLimit(key, 'resend', t0 + 5_000);
    expect(earlyResend.allowed).toBe(false);

    // 3 resends spaced 31s apart succeed, 4th resend fails
    expect(checkOtpIdentifierRateLimit(key, 'resend', t0 + 31_000).allowed).toBe(true);
    expect(checkOtpIdentifierRateLimit(key, 'resend', t0 + 62_000).allowed).toBe(true);
    expect(checkOtpIdentifierRateLimit(key, 'resend', t0 + 93_000).allowed).toBe(true);

    const fourthResend = checkOtpIdentifierRateLimit(key, 'resend', t0 + 124_000);
    expect(fourthResend.allowed).toBe(false);
  });
});
