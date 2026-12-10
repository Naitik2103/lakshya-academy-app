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

  type SentMail = {
    from?: string;
    to?: string;
    subject?: string;
    text?: string;
    html?: string;
    attachments?: Array<{
      filename?: string;
      path?: string;
      cid?: string;
      contentDisposition?: string;
      contentType?: string;
    }>;
  };

  type BrevoCapturedRequest = {
    url: string;
    headers: Record<string, string>;
    body: {
      sender: { name: string; email: string };
      to: Array<{ email: string; name?: string }>;
      subject: string;
      htmlContent: string;
      textContent: string;
    };
  };

  return {
    users: [] as MockUser[],
    sessions: [] as { id: string; userId: string; tokenId: string; revokedAt: Date | null }[],
    activityLogs: [] as {
      id: string;
      action: string;
      entityType: string;
      entityId: string | null;
      userId: string | null;
      description: string;
    }[],
    sentMails: [] as SentMail[],
    brevoRequests: [] as BrevoCapturedRequest[],
    mockSendMail: vi.fn(async (mail: SentMail) => {
      return { messageId: `mock_msg_${Date.now()}`, accepted: [mail.to] };
    }),
    mockFetch: vi.fn<typeof fetch>(),
  };
});

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({
      sendMail: async (mail: {
        from?: string;
        to?: string;
        subject?: string;
        text?: string;
        html?: string;
        attachments?: Array<{
          filename?: string;
          path?: string;
          cid?: string;
          contentDisposition?: string;
          contentType?: string;
        }>;
      }) => {
        state.sentMails.push(mail);
        return state.mockSendMail(mail);
      },
    })),
  },
}));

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
    } else if (where.email && typeof where.email === 'object') {
      const eq = (where.email as { equals?: string }).equals;
      if (!eq || user.email.toLowerCase() !== eq.toLowerCase()) return false;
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
        const row = {
          id: `sess_${state.sessions.length + 1}`,
          userId: data.userId,
          tokenId: data.tokenId,
          revokedAt: null,
        };
        state.sessions.push(row);
        return row;
      }),
      updateMany: vi.fn(
        async ({ where, data }: { where: { userId?: string; revokedAt?: Date | null }; data: { revokedAt: Date } }) => {
          let count = 0;
          for (const s of state.sessions) {
            if (
              (!where.userId || s.userId === where.userId) &&
              (where.revokedAt === undefined || s.revokedAt === where.revokedAt)
            ) {
              s.revokedAt = data.revokedAt;
              count += 1;
            }
          }
          return { count };
        }
      ),
    },
    activityLog: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return state.activityLogs.find((l) => l.id === where.id) ?? null;
      }),
      create: vi.fn(
        async ({
          data,
        }: {
          data: {
            id?: string;
            action: string;
            entityType: string;
            entityId?: string | null;
            userId?: string | null;
            description: string;
          };
        }) => {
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
        }
      ),
      updateMany: vi.fn(async () => ({ count: 0 })),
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
  buildPasswordResetOtpEmail,
  createPendingOtpRecord,
  EMAIL_OTP_MAX_ATTEMPTS,
  hashResetAuthorizationToken,
  isEmailDeliveryConfigured,
  parsePendingOtpRecord,
  resolveActiveEmailProvider,
  resolveEmailLogoAsset,
  sendPasswordResetOtpEmail,
  verifyOtpHashConstantTime,
} from '../services/emailOtpService.js';
import { checkOtpIdentifierRateLimit } from '../middleware/rateLimiter.js';

const app = createApp();

function extractOtpFromLastEmail(): string {
  const latestBrevo = state.brevoRequests[state.brevoRequests.length - 1];
  const latestText = latestBrevo?.body.textContent ?? state.sentMails[state.sentMails.length - 1]?.text;
  const match = latestText?.match(/\b(\d{6})\b/);
  if (!match) {
    throw new Error('No 6-digit OTP found in mocked sent email');
  }
  return match[1];
}

describe('Brevo HTTPS & Branded Email OTP Forgot Password Security & Flow', () => {
  beforeEach(async () => {
    env.emailProvider = 'brevo';
    env.brevoApiKey = 'xkeysib_mock_test_key_only';
    env.brevoApiUrl = 'https://api.brevo.com/v3/smtp/email';
    env.brevoFromEmail = 'patelnaitik7838@gmail.com';
    env.brevoFromName = 'Lakshya Academy';
    env.brevoTimeoutMs = 10000;
    env.emailLogoUrl = 'https://lakshya-academy-app.onrender.com/branding/lakshya-logo.jpg';
    env.isRenderRuntime = false;

    env.smtpHost = 'smtp.gmail.com';
    env.smtpPort = 587;
    env.smtpSecure = false;
    env.smtpUser = 'patelnaitik7838@gmail.com';
    env.smtpPass = 'mock_gmail_app_password';
    env.smtpFromName = 'Lakshya Academy';
    env.smtpFromEmail = 'patelnaitik7838@gmail.com';
    env.emailOtpExpiryMinutes = 5;

    state.sentMails = [];
    state.brevoRequests = [];
    state.mockSendMail.mockClear();

    state.mockFetch.mockReset();
    state.mockFetch.mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      const headers = (init?.headers ?? {}) as Record<string, string>;
      state.brevoRequests.push({ url, headers, body });
      state.sentMails.push({
        from: `"${body.sender?.name}" <${body.sender?.email}>`,
        to: body.to?.[0]?.email,
        subject: body.subject,
        text: body.textContent,
        html: body.htmlContent,
      });
      return new Response(JSON.stringify({ messageId: '<mock-brevo-message-id>' }), { status: 201 });
    });
    vi.stubGlobal('fetch', state.mockFetch);

    const oldHash = await bcrypt.hash('OldPassword@123', 10);
    state.users = [
      {
        id: 'user_admin_1',
        email: 'admin1@lakshyaacademy.edu.in',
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
        id: 'user_admin_2',
        email: 'admin2@lakshyaacademy.edu.in',
        mobile: '9822011002',
        passwordHash: oldHash,
        fullName: 'Priya Shah',
        avatarUrl: null,
        roleId: 'role_branch',
        roleType: 'BRANCH_ADMIN',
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
        id: 'user_admin_3',
        email: 'admin3@lakshyaacademy.edu.in',
        mobile: '9822011003',
        passwordHash: oldHash,
        fullName: 'Rohan Patel',
        avatarUrl: null,
        roleId: 'role_branch',
        roleType: 'BRANCH_ADMIN',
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
        id: 'user_admin_4',
        email: 'admin4@lakshyaacademy.edu.in',
        mobile: '9822011004',
        passwordHash: oldHash,
        fullName: 'Kavita Desai',
        avatarUrl: null,
        roleId: 'role_staff',
        roleType: 'STAFF',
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
        id: 'user_admin_5',
        email: 'admin5@lakshyaacademy.edu.in',
        mobile: '9822011005',
        passwordHash: oldHash,
        fullName: 'Neha Joshi',
        avatarUrl: null,
        roleId: 'role_staff',
        roleType: 'STAFF',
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
        id: 'user_admin_6',
        email: 'admin6@lakshyaacademy.edu.in',
        mobile: '9822011006',
        passwordHash: oldHash,
        fullName: 'Vikram Rana',
        avatarUrl: null,
        roleId: 'role_staff',
        roleType: 'STAFF',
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
        id: 'user_admin_7',
        email: 'admin7@lakshyaacademy.edu.in',
        mobile: '9822011007',
        passwordHash: oldHash,
        fullName: 'Meera Nair',
        avatarUrl: null,
        roleId: 'role_staff',
        roleType: 'STAFF',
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
        id: 'user_admin_8',
        email: 'admin8@lakshyaacademy.edu.in',
        mobile: '9822011008',
        passwordHash: oldHash,
        fullName: 'Siddharth Rao',
        avatarUrl: null,
        roleId: 'role_staff',
        roleType: 'STAFF',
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
      { id: 'sess_1', userId: 'user_admin_1', tokenId: 'tok_old_1', revokedAt: null },
      { id: 'sess_2', userId: 'user_admin_1', tokenId: 'tok_old_2', revokedAt: null },
    ];
    state.activityLogs = [];
  });

  it('generates 6-digit numeric OTP and stores only a salted SHA-256 hash', () => {
    const email = 'admin1@lakshyaacademy.edu.in';
    const created = createPendingOtpRecord(email, 5);

    expect(created.otp).toMatch(/^\d{6}$/);
    expect(created.storedHash).toMatch(/^otp:v1:[a-f0-9]{32}:0:[a-f0-9]{32}:[a-f0-9]{64}$/);
    expect(created.storedHash).not.toContain(created.otp);

    const parsed = parsePendingOtpRecord(created.storedHash);
    expect(parsed).not.toBeNull();
    expect(
      verifyOtpHashConstantTime({
        email,
        otp: created.otp,
        record: parsed!,
      })
    ).toBe(true);
    expect(
      verifyOtpHashConstantTime({
        email,
        otp: created.otp === '123456' ? '654321' : '123456',
        record: parsed!,
      })
    ).toBe(false);
  });

  it('protects against email enumeration and sends branded email only for active registered users', async () => {
    const activeRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'ADMIN1@lakshyaacademy.edu.in' });

    const missingRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'doesnotexist@lakshyaacademy.edu.in' });

    const inactiveRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'inactive@lakshyaacademy.edu.in' });

    expect(activeRes.status).toBe(200);
    expect(missingRes.status).toBe(200);
    expect(inactiveRes.status).toBe(200);
    expect(activeRes.body).toEqual(missingRes.body);
    expect(activeRes.body).toEqual(inactiveRes.body);
    expect(JSON.stringify(activeRes.body)).not.toContain('resetToken');

    // Only the active registered account triggered a Brevo HTTPS API call (never SMTP)
    expect(state.mockSendMail).not.toHaveBeenCalled();
    expect(state.brevoRequests).toHaveLength(1);
    const reqPayload = state.brevoRequests[0];
    expect(reqPayload.url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(reqPayload.headers['api-key']).toBe('xkeysib_mock_test_key_only');
    expect(reqPayload.body.sender).toEqual({
      name: 'Lakshya Academy',
      email: 'patelnaitik7838@gmail.com',
    });
    expect(reqPayload.body.to[0].email).toBe('admin1@lakshyaacademy.edu.in');

    const mail = state.sentMails[0];
    expect(mail.from).toContain('patelnaitik7838@gmail.com');
    expect(mail.to).toBe('admin1@lakshyaacademy.edu.in');
    expect(mail.subject).toBe('Password Reset OTP – Lakshya Academy');
    expect(mail.text).toContain('Password Reset Request');
    expect(mail.text).toContain('Hello Arjun Mehta,');
    expect(mail.text).toContain('5 minutes');
    expect(mail.text).toContain('Never share this OTP with anyone');
    expect(mail.text).toContain('Lakshya Academy Team');
    expect(mail.text).toContain('automated security email');

    // HTML matches app theme colors (teal/saffron/white) and uses HTTPS logo URL for Brevo
    expect(mail.html).toContain('role="presentation"');
    expect(mail.html).toContain('#F7F8F6');
    expect(mail.html).toContain('#238C73');
    expect(mail.html).toContain('#4BBE9D');
    expect(mail.html).toContain('#F5A600');
    expect(mail.html).toContain('#EAF7F3');
    expect(mail.html).toContain('#FFF8E6');
    expect(mail.html).toContain('Password Reset Request');
    expect(mail.html).toContain('src="https://lakshya-academy-app.onrender.com/branding/lakshya-logo.jpg"');
    expect(mail.html).toContain('width="88"');
    expect(mail.html).toContain('height="88"');
    expect(mail.html).toContain('Lakshya Academy Team');
    expect(mail.html).not.toMatch(/C:\\|file:\/\/|\/assets\/lakshya/i);
    expect(state.users[0].resetTokenHash).not.toContain(extractOtpFromLastEmail());
  });

  it('builds Gmail-safe email template referencing official logo asset without local paths in markup', () => {
    const logo = resolveEmailLogoAsset();
    expect(logo).not.toBeNull();
    expect(logo?.filePath).toMatch(/lakshya-(logo\.jpg|academy-logo\.png)$/i);

    const rendered = buildPasswordResetOtpEmail({
      recipientName: 'Arjun <Admin>',
      otp: '739104',
      expiryMinutes: 5,
      logoAsset: logo,
    });

    expect(rendered.subject).toBe('Password Reset OTP – Lakshya Academy');
    expect(rendered.html).toContain('Hello Arjun &lt;Admin&gt;,');
    expect(rendered.html).toContain('739104');
    expect(rendered.html).toContain('5 minutes');
    expect(rendered.html).toContain('Lakshya Academy Team');
    expect(rendered.html).not.toContain('<style');
    expect(rendered.html).not.toContain('C:\\');
    expect(rendered.attachments?.[0]?.cid).toBe('lakshya-academy-logo');
  });

  it('completes full email OTP verification, resets password, revokes sessions, and allows login with new password', async () => {
    const sendRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'admin2@lakshyaacademy.edu.in' });
    expect(sendRes.status).toBe(200);
    const otp = extractOtpFromLastEmail();

    const verifyRes = await request(app)
      .post('/api/auth/forgot-password/verify-otp')
      .send({ email: 'admin2@lakshyaacademy.edu.in', otp });
    expect(verifyRes.status).toBe(200);
    expect(typeof verifyRes.body.resetToken).toBe('string');
    expect(verifyRes.body.resetToken.length).toBe(64);
    expect(state.users[1].resetTokenHash).toBe(hashResetAuthorizationToken(verifyRes.body.resetToken));
    expect(state.users[1].resetTokenHash).not.toBe(verifyRes.body.resetToken);

    // Replaying the same OTP fails cleanly and does not issue another reset token
    const replayRes = await request(app)
      .post('/api/auth/forgot-password/verify-otp')
      .send({ email: 'admin2@lakshyaacademy.edu.in', otp });
    expect([400, 401]).toContain(replayRes.status);
    expect(replayRes.body.resetToken).toBeUndefined();
    expect(
      state.activityLogs.some(
        (log) => log.action === 'EMAIL_OTP_VERIFIED' && log.id.startsWith('email_otp_used_')
      )
    ).toBe(true);

    // Add a session for user_admin_2 to confirm session revocation
    state.sessions.push({
      id: 'sess_admin_2',
      userId: 'user_admin_2',
      tokenId: 'tok_admin_2',
      revokedAt: null,
    });

    const resetRes = await request(app).post('/api/auth/reset-password').send({
      email: 'admin2@lakshyaacademy.edu.in',
      resetToken: verifyRes.body.resetToken,
      newPassword: 'NewStrongPassword@2026',
    });
    expect(resetRes.status).toBe(200);
    expect(state.users[1].resetTokenHash).toBeNull();
    expect(state.users[1].resetTokenExp).toBeNull();
    expect(state.sessions.find((s) => s.id === 'sess_admin_2')?.revokedAt).toBeInstanceOf(Date);

    // Single-use reset token: second use fails
    const secondReset = await request(app).post('/api/auth/reset-password').send({
      email: 'admin2@lakshyaacademy.edu.in',
      resetToken: verifyRes.body.resetToken,
      newPassword: 'AnotherPassword@2026',
    });
    expect(secondReset.status).toBe(400);

    // Old password rejected, new password accepted
    const oldLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'admin2@lakshyaacademy.edu.in', password: 'OldPassword@123' });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'admin2@lakshyaacademy.edu.in', password: 'NewStrongPassword@2026' });
    expect(newLogin.status).toBe(200);
    expect(newLogin.body.token).toBeTruthy();
  });

  it('rejects incorrect OTP, enforces maximum 5 attempt lockout, and invalidates previous OTP on reissue', async () => {
    const email = 'admin3@lakshyaacademy.edu.in';
    const firstPending = createPendingOtpRecord(email, 5);
    state.users[2].resetTokenHash = firstPending.storedHash;
    state.users[2].resetTokenExp = firstPending.expiresAt;

    // Issue a newer OTP manually -> previous OTP must no longer work
    const newerPending = createPendingOtpRecord(email, 5);
    state.users[2].resetTokenHash = newerPending.storedHash;
    state.users[2].resetTokenExp = newerPending.expiresAt;

    if (firstPending.otp !== newerPending.otp) {
      const oldOtpRes = await request(app)
        .post('/api/auth/forgot-password/verify-otp')
        .send({ email, otp: firstPending.otp });
      expect(oldOtpRes.status).toBe(400);
    } else {
      // Trigger an incorrect attempt manually if randomly equal
      const wrongOtpRes = await request(app)
        .post('/api/auth/forgot-password/verify-otp')
        .send({ email, otp: '000000' });
      expect(wrongOtpRes.status).toBe(400);
    }

    // Complete 4 more wrong attempts up to EMAIL_OTP_MAX_ATTEMPTS (5)
    const wrongOtp = newerPending.otp === '000000' ? '111111' : '000000';
    for (let attempt = 2; attempt < EMAIL_OTP_MAX_ATTEMPTS; attempt += 1) {
      const res = await request(app)
        .post('/api/auth/forgot-password/verify-otp')
        .send({ email, otp: wrongOtp });
      expect(res.status).toBe(400);
    }

    // 5th failed attempt locks out and clears challenge
    const lockoutRes = await request(app)
      .post('/api/auth/forgot-password/verify-otp')
      .send({ email, otp: wrongOtp });
    expect(lockoutRes.status).toBe(429);
    expect(state.users[2].resetTokenHash).toBeNull();

    // Even the real OTP fails after lockout
    const afterLockout = await request(app)
      .post('/api/auth/forgot-password/verify-otp')
      .send({ email, otp: newerPending.otp });
    expect(afterLockout.status).toBe(400);
  });

  it('rejects expired OTP and expired resetToken', async () => {
    const email = 'admin4@lakshyaacademy.edu.in';
    const expiredOtp = createPendingOtpRecord(email, -1);
    state.users[3].resetTokenHash = expiredOtp.storedHash;
    state.users[3].resetTokenExp = new Date(Date.now() - 60_000);

    const expiredOtpRes = await request(app)
      .post('/api/auth/forgot-password/verify-otp')
      .send({ email, otp: expiredOtp.otp });
    expect(expiredOtpRes.status).toBe(400);

    const rawResetToken = 'a'.repeat(64);
    state.users[3].resetTokenHash = hashResetAuthorizationToken(rawResetToken);
    state.users[3].resetTokenExp = new Date(Date.now() - 60_000);

    const expiredResetRes = await request(app).post('/api/auth/reset-password').send({
      email,
      resetToken: rawResetToken,
      newPassword: 'ExpiredAttempt@123',
    });
    expect(expiredResetRes.status).toBe(400);
  });

  it('handles concurrent OTP verification and concurrent password reset races atomically', async () => {
    const email = 'admin4@lakshyaacademy.edu.in';
    const pending = createPendingOtpRecord(email, 5);
    state.users[3].resetTokenHash = pending.storedHash;
    state.users[3].resetTokenExp = pending.expiresAt;

    const [v1, v2] = await Promise.all([
      request(app).post('/api/auth/forgot-password/verify-otp').send({ email, otp: pending.otp }),
      request(app).post('/api/auth/forgot-password/verify-otp').send({ email, otp: pending.otp }),
    ]);

    const sortedStatuses = [v1.status, v2.status].sort((a, b) => a - b);
    expect(sortedStatuses[0]).toBe(200);
    expect([400, 401]).toContain(sortedStatuses[1]);
    const validResetToken = v1.status === 200 ? v1.body.resetToken : v2.body.resetToken;

    const [r1, r2] = await Promise.all([
      request(app).post('/api/auth/reset-password').send({
        email,
        resetToken: validResetToken,
        newPassword: 'ConcurrentPass1@2026',
      }),
      request(app).post('/api/auth/reset-password').send({
        email,
        resetToken: validResetToken,
        newPassword: 'ConcurrentPass2@2026',
      }),
    ]);

    expect([r1.status, r2.status].sort()).toEqual([200, 400]);
  });

  it('enforces 60s resend cooldown via HTTP 429 and per-email rate limits', async () => {
    const email = 'admin3@lakshyaacademy.edu.in';
    const first = await request(app).post('/api/auth/forgot-password').send({ email });
    expect(first.status).toBe(200);
    expect(first.body.cooldownSeconds).toBe(60);

    const immediateResend = await request(app)
      .post('/api/auth/forgot-password/resend')
      .send({ email });
    expect(immediateResend.status).toBe(429);
    expect(immediateResend.headers['retry-after']).toBeDefined();
    expect(state.sentMails).toHaveLength(1);

    // Direct quota window check for max requests per 15m window
    const t0 = 1_800_000_000_000;
    const quotaEmail = 'quota-test@lakshyaacademy.edu.in';
    for (let i = 0; i < 5; i += 1) {
      expect(checkOtpIdentifierRateLimit(quotaEmail, 'request', t0 + i * 61_000).allowed).toBe(true);
    }
    const sixth = checkOtpIdentifierRateLimit(quotaEmail, 'request', t0 + 5 * 61_000);
    expect(sixth.allowed).toBe(false);
  });

  it('rolls back pending OTP hash when Brevo API returns an HTTP error and never leaks API key', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'unauthorized', message: 'Invalid api-key' }), { status: 401 })
    );

    const res = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'admin5@lakshyaacademy.edu.in' });

    expect(res.status).toBe(502);
    expect(res.body.error).toBe('Unable to send verification email right now. Please try again shortly.');
    const user = state.users.find((u) => u.id === 'user_admin_5')!;
    expect(user.resetTokenHash).toBeNull();
    expect(user.resetTokenExp).toBeNull();
    expect(errSpy).toHaveBeenCalled();
    const logged = errSpy.mock.calls.flat().join(' ');
    expect(logged).not.toContain(env.brevoApiKey);
    expect(logged).toContain('401');
    errSpy.mockRestore();
  });

  it('handles Brevo API request timeout via AbortController and rolls back pending OTP hash', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    env.brevoTimeoutMs = 20;

    state.mockFetch.mockImplementationOnce((_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal as AbortSignal | undefined;
        if (signal) {
          signal.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted.');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        }
      });
    });

    const res = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'admin6@lakshyaacademy.edu.in' });

    expect(res.status).toBe(502);
    expect(res.body.error).toBe('Unable to send verification email right now. Please try again shortly.');
    const user = state.users.find((u) => u.id === 'user_admin_6')!;
    expect(user.resetTokenHash).toBeNull();
    expect(user.resetTokenExp).toBeNull();
    const logged = errSpy.mock.calls.flat().join(' ');
    expect(logged).toContain('timed out');
    expect(logged).not.toContain(env.brevoApiKey);
    errSpy.mockRestore();
  });

  it('returns 503 when Brevo credentials are missing and never uses SMTP on Render runtime', async () => {
    env.isRenderRuntime = true;
    env.emailProvider = 'smtp';
    expect(resolveActiveEmailProvider()).toBe('brevo');

    env.brevoApiKey = '';
    expect(isEmailDeliveryConfigured()).toBe(false);

    const res = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'admin5@lakshyaacademy.edu.in' });

    expect(res.status).toBe(503);
    expect(state.mockSendMail).not.toHaveBeenCalled();
  });

  it('supports optional local SMTP fallback outside Render and serves official logo endpoint over HTTP', async () => {
    env.isRenderRuntime = false;
    env.emailProvider = 'smtp';
    expect(resolveActiveEmailProvider()).toBe('smtp');

    await sendPasswordResetOtpEmail({
      toEmail: 'admin1@lakshyaacademy.edu.in',
      recipientName: 'Arjun Mehta',
      otp: '123456',
    });
    expect(state.mockSendMail).toHaveBeenCalledTimes(1);

    const logoRes = await request(app).get('/branding/lakshya-logo.jpg');
    expect(logoRes.status).toBe(200);
    expect(logoRes.headers['content-type']).toMatch(/^image\/(jpeg|png)/);
  });

  it('rejects Brevo 2xx responses without messageId acceptance and rolls back OTP state', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 201 }));

    const res = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'admin7@lakshyaacademy.edu.in' });

    expect(res.status).toBe(502);
    expect(res.body.error).toBe('Unable to send verification email right now. Please try again shortly.');
    const user = state.users.find((u) => u.id === 'user_admin_7')!;
    expect(user.resetTokenHash).toBeNull();
    expect(user.resetTokenExp).toBeNull();
    errSpy.mockRestore();
  });

  it('prevents duplicate emails on concurrent /forgot-password double-taps for the same email', async () => {
    const [r1, r2] = await Promise.all([
      request(app).post('/api/auth/forgot-password').send({ email: 'admin8@lakshyaacademy.edu.in' }),
      request(app).post('/api/auth/forgot-password').send({ email: 'admin8@lakshyaacademy.edu.in' }),
    ]);

    expect([r1.status, r2.status].sort((a, b) => a - b)).toEqual([200, 429]);
    expect(state.brevoRequests).toHaveLength(1);
    const user = state.users.find((u) => u.id === 'user_admin_8')!;
    expect(user.resetTokenHash).toMatch(/^otp:v1:/);
  });

  it('enforces express IP rate limiter after threshold on /forgot-password', async () => {
    let sawRateLimit = false;
    for (let i = 0; i < 35; i += 1) {
      const res = await request(app)
        .post('/api/auth/forgot-password')
        .send({ email: `ipcheck-${i}@lakshyaacademy.edu.in` });
      if (res.status === 429) {
        sawRateLimit = true;
        break;
      }
    }
    expect(sawRateLimit).toBe(true);
  });
});
