import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_AVATAR_BYTES, parseAndValidateJpegDataUri } from '../utils/avatarValidation.js';

interface MockUserRecord {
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
  lastLoginAt: Date | null;
  googleSub: string | null;
  staffPermissions: Record<string, boolean> | null;
  branch: { id: string; name: string; code: string } | null;
  studentProfile: { id: string; studentCode: string } | null;
  parentProfile: { children: { student: unknown }[] } | null;
  teacherProfile: {
    id: string;
    employeeCode: string;
    subjects: string | null;
    canViewFees: boolean;
    canExportData: boolean;
  } | null;
}

const mockState = vi.hoisted(() => ({
  users: [] as MockUserRecord[],
  sessions: [] as { id: string; userId: string; tokenId: string; revokedAt: Date | null; expiresAt: Date }[],
  auditLogs: [] as { id: string; userId: string | null; action: string; description: string }[],
}));

vi.mock('../config/prisma.js', () => ({
  prisma: {
    $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
    user: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const or = where.OR as Record<string, unknown>[] | undefined;
        if (or) {
          return (
            mockState.users.find((u) =>
              or.some((cond) => {
                const emailCond = cond.email as { equals?: string } | undefined;
                if (emailCond?.equals && u.email.toLowerCase() === emailCond.equals.toLowerCase()) {
                  return true;
                }
                if (typeof cond.mobile === 'string' && u.mobile === cond.mobile) {
                  return true;
                }
                return false;
              })
            ) ?? null
          );
        }
        return mockState.users.find((u) => (where.id ? u.id === where.id : false)) ?? null;
      }),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; email?: string } }) => {
        return (
          mockState.users.find(
            (u) => (where.id && u.id === where.id) || (where.email && u.email === where.email)
          ) ?? null
        );
      }),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Partial<MockUserRecord> }) => {
          const user = mockState.users.find((u) => u.id === where.id);
          if (!user) throw new Error('User not found');
          Object.assign(user, data);
          return user;
        }
      ),
    },
    userSession: {
      findUnique: vi.fn(async ({ where }: { where: { tokenId: string } }) => {
        return mockState.sessions.find((s) => s.tokenId === where.tokenId) ?? null;
      }),
      create: vi.fn(
        async ({
          data,
        }: {
          data: { userId: string; tokenId: string; deviceInfo?: string | null; expiresAt: Date };
        }) => {
          const rec = {
            id: `sess_${mockState.sessions.length + 1}`,
            userId: data.userId,
            tokenId: data.tokenId,
            revokedAt: null,
            expiresAt: data.expiresAt,
          };
          mockState.sessions.push(rec);
          return rec;
        }
      ),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    activityLog: {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async () => null),
      create: vi.fn(
        async ({
          data,
        }: {
          data: { userId?: string | null; action: string; description: string };
        }) => {
          const rec = {
            id: `log_${mockState.auditLogs.length + 1}`,
            userId: data.userId ?? null,
            action: data.action,
            description: data.description,
          };
          mockState.auditLogs.push(rec);
          return rec;
        }
      ),
    },
  },
}));

import { createApp } from '../app.js';
import { env } from '../config/env.js';

function buildMinimalJpeg(width: number, height: number, extraPayloadBytes = 0): string {
  // Valid minimal baseline JPEG: SOI + APP0 + SOF0(width,height) + SOS + extra scan bytes + EOI
  const sof0 = Buffer.from([
    0xff, 0xc0, 0x00, 0x11, 0x08, (height >> 8) & 0xff, height & 0xff, (width >> 8) & 0xff,
    width & 0xff, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
  ]);
  const soi = Buffer.from([0xff, 0xd8]);
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00,
    0x01, 0x00, 0x00,
  ]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00]);
  const scanData = Buffer.alloc(Math.max(4, extraPayloadBytes), 0x12);
  const eoi = Buffer.from([0xff, 0xd9]);
  const raw = Buffer.concat([soi, app0, sof0, sos, scanData, eoi]);
  return `data:image/jpeg;base64,${raw.toString('base64')}`;
}

const app = createApp();

describe('Profile Avatar API & JPEG Validation (PATCH /api/auth/me)', () => {
  let validPasswordHash = '';

  beforeAll(async () => {
    validPasswordHash = await bcrypt.hash('Lakshya@2026', 8);
  });

  beforeEach(() => {
    mockState.users = [
      {
        id: 'user_staff_1',
        email: 'staff@lakshya.in',
        mobile: '9876543210',
        passwordHash: validPasswordHash,
        fullName: 'Patel Naitik',
        avatarUrl: null,
        roleId: 'role_staff',
        roleType: 'STAFF',
        branchId: 'branch_1',
        isActive: true,
        lastLoginAt: new Date('2026-12-11T10:00:00.000Z'),
        googleSub: null,
        staffPermissions: { canViewStudents: true },
        branch: { id: 'branch_1', name: 'Unai Branch', code: 'UNAI' },
        studentProfile: null,
        parentProfile: null,
        teacherProfile: null,
      },
    ];
    mockState.sessions = [
      {
        id: 'sess_1',
        userId: 'user_staff_1',
        tokenId: 'tok_staff_1',
        revokedAt: null,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    ];
    mockState.auditLogs = [];
  });

  function issueStaffJwt() {
    return jwt.sign({ userId: 'user_staff_1', roleType: 'STAFF', jti: 'tok_staff_1' }, env.jwtSecret, {
      expiresIn: '1h',
    });
  }

  it('rejects unauthenticated PATCH /api/auth/me with 401', async () => {
    const res = await request(app).patch('/api/auth/me').send({ avatarUrl: null });
    expect(res.status).toBe(401);
  });

  it('validates compressed JPEG 256x256 photo, persists across logout/re-login, and allows removal to null', async () => {
    const token = issueStaffJwt();
    const validAvatar = buildMinimalJpeg(256, 256, 2048);

    const patchRes = await request(app)
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ avatarUrl: validAvatar });

    expect(patchRes.status).toBe(200);
    expect(patchRes.body.avatarUrl).toBe(validAvatar);
    expect(patchRes.body.isActive).toBe(true);
    expect(patchRes.body.lastLoginAt).toBe('2026-12-11T10:00:00.000Z');
    expect(mockState.auditLogs.some((l) => l.action === 'PROFILE_AVATAR_UPDATED')).toBe(true);

    // Cross-device / fresh session login returns the persisted photo
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'staff@lakshya.in', password: 'Lakshya@2026' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.avatarUrl).toBe(validAvatar);

    // Fetch /api/auth/me using the newly issued token
    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.avatarUrl).toBe(validAvatar);

    // Remove photo -> reverts to null
    const removeRes = await request(app)
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.token}`)
      .send({ avatarUrl: null });
    expect(removeRes.status).toBe(200);
    expect(removeRes.body.avatarUrl).toBeNull();
    expect(mockState.auditLogs.some((l) => l.action === 'PROFILE_AVATAR_REMOVED')).toBe(true);
  });

  it('rejects role, permissions, status, fullName, mobile, or email edits cleanly', async () => {
    const token = issueStaffJwt();
    const validAvatar = buildMinimalJpeg(128, 128);

    for (const badBody of [
      { avatarUrl: validAvatar, roleType: 'SUPER_ADMIN' },
      { avatarUrl: validAvatar, permissions: { canCollectFees: true } },
      { avatarUrl: validAvatar, isActive: false },
      { avatarUrl: validAvatar, fullName: 'Changed Name' },
      { avatarUrl: validAvatar, mobile: '9999999999' },
      { avatarUrl: validAvatar, email: 'hacked@lakshya.in' },
      { avatarUrl: validAvatar, branchId: 'branch_2' },
    ]) {
      const res = await request(app)
        .patch('/api/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .send(badBody);
      expect(res.status).toBe(400);
    }

    expect(mockState.users[0].roleType).toBe('STAFF');
    expect(mockState.users[0].fullName).toBe('Patel Naitik');
    expect(mockState.users[0].avatarUrl).toBeNull();
  });

  it('rejects non-JPEG MIME types, malformed JPEGs, >100 KB payloads, and >256x256 dimensions', async () => {
    const token = issueStaffJwt();

    const pngFake = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64')}`;
    const bogusJpeg = `data:image/jpeg;base64,${crypto.randomBytes(64).toString('base64')}`;
    const oversizedDimensions = buildMinimalJpeg(257, 256);
    const oversizedBytes = buildMinimalJpeg(256, 256, MAX_AVATAR_BYTES + 100);

    for (const payload of [pngFake, bogusJpeg, oversizedDimensions, oversizedBytes, 'https://evil.com/x.jpg']) {
      expect(parseAndValidateJpegDataUri(payload).valid).toBe(false);
      const res = await request(app)
        .patch('/api/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .send({ avatarUrl: payload });
      expect(res.status).toBe(400);
    }
  });
});
