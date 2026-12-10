import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { Prisma } from '@prisma/client';
import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import {
  authRateLimiter,
  checkOtpIdentifierRateLimit,
  OTP_RESEND_COOLDOWN_SECONDS,
  otpRequestRateLimiter,
  otpVerifyRateLimiter,
} from '../middleware/rateLimiter.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditLog } from '../services/auditLog.js';
import {
  buildMsg91TokenReplayId,
  Msg91VerificationError,
  normalizeAuthIdentifier,
  type NormalizedIdentifier,
  verifyMsg91AccessToken,
} from '../services/msg91Service.js';
import { resolveStaffPermissions } from '../services/staffPermissions.js';
import { createRouter } from '../utils/createRouter.js';

const router = createRouter();
const googleClient = new OAuth2Client();

const loginSchema = z.object({
  identifier: z.string().min(3, 'Email or mobile number is required'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  deviceInfo: z.string().max(180).optional(),
});

const googleLoginSchema = z.object({
  idToken: z.string().min(10, 'Valid Google ID token is required'),
  deviceInfo: z.string().max(180).optional(),
});

const forgotSchema = z.object({
  identifier: z.string().min(3, 'Email or mobile number is required'),
});

const verifyOtpSchema = z.object({
  identifier: z.string().min(3, 'Email or mobile number is required'),
  accessToken: z.string().min(16, 'Valid OTP verification token is required'),
});

const resetSchema = z
  .object({
    identifier: z.string().min(3, 'Email or mobile number is required'),
    resetToken: z.string().min(32).optional(),
    token: z.string().min(32).optional(),
    newPassword: z.string().min(8, 'New password must be at least 8 characters'),
  })
  .refine((data) => Boolean((data.resetToken ?? data.token)?.trim()), {
    message: 'Valid password reset authorization is required',
    path: ['resetToken'],
  });

const changePasswordSchema = z.object({
  currentPassword: z.string().min(6),
  newPassword: z.string().min(8, 'New password must be at least 8 characters'),
});

const userProfileInclude = {
  branch: { select: { id: true, name: true, code: true } },
  studentProfile: { select: { id: true, studentCode: true } },
  parentProfile: {
    include: {
      children: {
        include: {
          student: {
            select: {
              id: true,
              studentCode: true,
              fullName: true,
              branch: { select: { name: true } },
              course: { select: { name: true } },
              academicClass: { select: { name: true } },
            },
          },
        },
      },
    },
  },
  teacherProfile: {
    select: { id: true, employeeCode: true, subjects: true, canViewFees: true, canExportData: true },
  },
} as const;

function parseSessionExpiryMs(expiresIn: string): number {
  const match = /^(\d+)([smhd])$/i.exec(expiresIn.trim());
  if (!match) return 12 * 60 * 60 * 1000;
  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (unit === 's') return value * 1000;
  if (unit === 'm') return value * 60 * 1000;
  if (unit === 'h') return value * 60 * 60 * 1000;
  return value * 24 * 60 * 60 * 1000;
}

async function createSessionToken(userId: string, roleType: string, deviceInfo?: string) {
  const tokenId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + parseSessionExpiryMs(env.jwtExpiresIn));

  await prisma.userSession.create({
    data: {
      userId,
      tokenId,
      deviceInfo: deviceInfo ?? null,
      expiresAt,
    },
  });

  const token = jwt.sign(
    { userId, roleType, jti: tokenId },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn as jwt.SignOptions['expiresIn'] }
  );

  return { token, expiresAt };
}

function serializeAuthUser(user: NonNullable<Awaited<ReturnType<typeof findUserWithProfile>>>) {
  const permissions = resolveStaffPermissions({
    roleType: user.roleType,
    staffPermissions: user.staffPermissions,
    teacherFlags: user.teacherProfile
      ? {
          canViewFees: user.teacherProfile.canViewFees,
          canExportData: user.teacherProfile.canExportData,
        }
      : null,
  });

  return {
    id: user.id,
    email: user.email,
    mobile: user.mobile,
    fullName: user.fullName,
    avatarUrl: user.avatarUrl,
    roleType: user.roleType,
    branch: user.branch,
    permissions,
    studentProfile: user.studentProfile,
    teacherProfile: user.teacherProfile,
    linkedChildren: user.parentProfile?.children.map((c) => c.student) ?? [],
  };
}

function findUserWithProfile(where: Prisma.UserWhereInput) {
  return prisma.user.findFirst({
    where,
    include: userProfileInclude,
  });
}

router.post('/login', authRateLimiter, validateBody(loginSchema), async (req, res) => {
  const { identifier, password, deviceInfo } = req.body as z.infer<typeof loginSchema>;
  const trimmed = identifier.trim();

  const user = await findUserWithProfile({
    OR: [{ email: { equals: trimmed, mode: 'insensitive' } }, { mobile: trimmed }],
  });

  if (!user || !user.isActive) {
    res.status(401).json({ error: 'Invalid credentials or account inactive' });
    return;
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: 'Invalid email/mobile or password' });
    return;
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });

  const { token, expiresAt } = await createSessionToken(user.id, user.roleType, deviceInfo);

  await recordAuditLog({
    userId: user.id,
    userName: user.fullName,
    userRole: user.roleType,
    branchId: user.branchId,
    action: 'USER_LOGIN',
    entityType: 'User',
    entityId: user.id,
    description: `${user.fullName} signed in`,
    ipAddress: req.ip,
  });

  res.json({
    token,
    expiresAt,
    user: serializeAuthUser(user),
  });
});

router.post('/google', authRateLimiter, validateBody(googleLoginSchema), async (req, res) => {
  const { idToken, deviceInfo } = req.body as z.infer<typeof googleLoginSchema>;

  if (env.googleClientIds.length === 0) {
    res.status(503).json({
      error: 'Google Sign-In is not configured on the server yet. Please use email/mobile login or configure GOOGLE_CLIENT_IDS.',
    });
    return;
  }

  let payload: { sub?: string; email?: string; email_verified?: boolean; picture?: string } | undefined;
  try {
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: env.googleClientIds,
    });
    payload = ticket.getPayload();
  } catch {
    res.status(401).json({ error: 'Google ID token verification failed' });
    return;
  }

  if (!payload?.sub || !payload?.email || !payload.email_verified) {
    res.status(401).json({ error: 'Google account email is not verified' });
    return;
  }

  const user = await findUserWithProfile({
    OR: [
      { googleSub: payload.sub },
      { email: { equals: payload.email.trim(), mode: 'insensitive' } },
    ],
  });

  // Strict requirement: No public registration; only pre-authorized accounts may sign in.
  if (!user) {
    res.status(403).json({
      error: 'This Google account is not authorized for Lakshya Academy. Contact an administrator to create your account.',
    });
    return;
  }

  if (!user.isActive) {
    res.status(403).json({ error: 'Your Lakshya Academy account has been deactivated.' });
    return;
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      googleSub: user.googleSub ?? payload.sub,
      avatarUrl: user.avatarUrl ?? payload.picture ?? null,
      lastLoginAt: new Date(),
    },
  });

  const { token, expiresAt } = await createSessionToken(user.id, user.roleType, deviceInfo);

  await recordAuditLog({
    userId: user.id,
    userName: user.fullName,
    userRole: user.roleType,
    branchId: user.branchId,
    action: 'USER_GOOGLE_LOGIN',
    entityType: 'User',
    entityId: user.id,
    description: `${user.fullName} signed in with Google`,
    ipAddress: req.ip,
  });

  res.json({
    token,
    expiresAt,
    user: serializeAuthUser(user),
  });
});

router.post('/logout', authenticate, async (req, res) => {
  if (req.user?.tokenId) {
    await prisma.userSession.updateMany({
      where: { tokenId: req.user.tokenId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  await recordAuditLog({
    userId: req.user!.id,
    userName: req.user!.fullName,
    userRole: req.user!.roleType,
    branchId: req.user!.branchId,
    action: 'USER_LOGOUT',
    entityType: 'User',
    entityId: req.user!.id,
    description: `${req.user!.fullName} signed out`,
    ipAddress: req.ip,
  });

  res.json({ success: true, message: 'Signed out successfully' });
});

router.get('/me', authenticate, async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.id },
    include: userProfileInclude,
  });

  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  res.json(serializeAuthUser(user));
});

function findUserByNormalizedIdentifier(normalized: NormalizedIdentifier) {
  if (normalized.kind === 'email') {
    return prisma.user.findFirst({
      where: {
        email: { equals: normalized.canonical, mode: 'insensitive' },
        isActive: true,
      },
    });
  }
  return prisma.user.findFirst({
    where: {
      mobile: { in: normalized.userLookupValues },
      isActive: true,
    },
  });
}

async function handleOtpPrecheck(
  mode: 'request' | 'resend',
  identifierRaw: string,
  ipAddress: string | undefined,
  res: import('express').Response
) {
  const normalized = normalizeAuthIdentifier(identifierRaw);
  if (!normalized) {
    res.status(400).json({ error: 'Enter a valid registered email address or mobile number.' });
    return;
  }

  const quota = checkOtpIdentifierRateLimit(normalized.canonical, mode);
  if (!quota.allowed) {
    res.setHeader('Retry-After', String(quota.retryAfterSeconds));
    res.status(429).json({ error: quota.message, retryAfterSeconds: quota.retryAfterSeconds });
    return;
  }

  const user = await findUserByNormalizedIdentifier(normalized);
  if (user) {
    await recordAuditLog({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleType,
      branchId: user.branchId,
      action: mode === 'request' ? 'PASSWORD_RESET_OTP_REQUESTED' : 'PASSWORD_RESET_OTP_RESENT',
      entityType: 'User',
      entityId: user.id,
      description: `Password reset OTP ${mode === 'request' ? 'initiated' : 'resent'} via ${normalized.kind}`,
      ipAddress,
    });
  }

  // Non-enumerating generic response regardless of whether an active account exists
  res.json({
    message:
      mode === 'request'
        ? 'If an active account matches that email or mobile, an OTP verification step will continue.'
        : 'If an active account matches that email or mobile, a new OTP may be requested.',
    channel: normalized.kind,
    cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
  });
}

router.post('/forgot-password', otpRequestRateLimiter, validateBody(forgotSchema), async (req, res) => {
  const { identifier } = req.body as z.infer<typeof forgotSchema>;
  await handleOtpPrecheck('request', identifier, req.ip, res);
});

router.post(
  '/forgot-password/resend',
  otpRequestRateLimiter,
  validateBody(forgotSchema),
  async (req, res) => {
    const { identifier } = req.body as z.infer<typeof forgotSchema>;
    await handleOtpPrecheck('resend', identifier, req.ip, res);
  }
);

router.post(
  '/forgot-password/verify-otp',
  otpVerifyRateLimiter,
  validateBody(verifyOtpSchema),
  async (req, res) => {
    const { identifier, accessToken } = req.body as z.infer<typeof verifyOtpSchema>;
    const requested = normalizeAuthIdentifier(identifier);
    if (!requested) {
      res.status(400).json({ error: 'Enter a valid registered email address or mobile number.' });
      return;
    }

    const { digest, activityId } = buildMsg91TokenReplayId(accessToken);

    // Fast durable replay check before outbound verification call
    const alreadyConsumed = await prisma.activityLog.findUnique({
      where: { id: activityId },
      select: { id: true },
    });
    if (alreadyConsumed) {
      res.status(401).json({
        error: 'This OTP verification token has already been used. Please request a new OTP.',
      });
      return;
    }

    let verifiedResult: Awaited<ReturnType<typeof verifyMsg91AccessToken>>;
    try {
      verifiedResult = await verifyMsg91AccessToken(accessToken);
    } catch (err) {
      if (err instanceof Msg91VerificationError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(502).json({ error: 'Unable to verify OTP right now. Please try again.' });
      return;
    }

    const verified = verifiedResult.normalizedIdentifier;
    const identifiersMatch =
      verified.kind === requested.kind && verified.canonical === requested.canonical;
    const user = identifiersMatch ? await findUserByNormalizedIdentifier(verified) : null;

    if (!identifiersMatch || !user) {
      // Consume verified MSG91 token even on mismatch/unknown/inactive account so it cannot be re-probed
      try {
        await prisma.activityLog.create({
          data: {
            id: activityId,
            action: 'PASSWORD_RESET_OTP_REJECTED',
            entityType: 'Msg91AccessToken',
            entityId: digest,
            description: identifiersMatch
              ? 'MSG91 OTP verified for unregistered or inactive identifier'
              : 'MSG91 verified identifier did not match requested account',
            metadata: { channel: verified.kind, reason: identifiersMatch ? 'no_active_user' : 'mismatch' },
            ipAddress: req.ip ?? null,
          },
        });
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          res.status(401).json({
            error: 'This OTP verification token has already been used. Please request a new OTP.',
          });
          return;
        }
        throw err;
      }

      res.status(400).json({
        error: 'Unable to verify reset request. Please check your details and try again.',
      });
      return;
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetTokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');
    const resetTokenExp = new Date(Date.now() + 10 * 60 * 1000);

    try {
      await prisma.$transaction([
        prisma.activityLog.create({
          data: {
            id: activityId,
            userId: user.id,
            userName: user.fullName,
            userRole: user.roleType,
            branchId: user.branchId,
            action: 'PASSWORD_RESET_OTP_VERIFIED',
            entityType: 'Msg91AccessToken',
            entityId: digest,
            description: `MSG91 ${verified.kind} OTP verified for password reset`,
            metadata: { channel: verified.kind },
            ipAddress: req.ip ?? null,
          },
        }),
        prisma.user.update({
          where: { id: user.id },
          data: { resetTokenHash, resetTokenExp },
        }),
      ]);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        res.status(401).json({
          error: 'This OTP verification token has already been used. Please request a new OTP.',
        });
        return;
      }
      throw err;
    }

    res.json({
      resetToken,
      expiresAt: resetTokenExp.toISOString(),
      channel: verified.kind,
      message: 'OTP verified. You may now set a new password.',
    });
  }
);

router.post('/reset-password', otpVerifyRateLimiter, validateBody(resetSchema), async (req, res) => {
  const { identifier, resetToken, token, newPassword } = req.body as z.infer<typeof resetSchema>;
  const rawResetToken = (resetToken ?? token ?? '').trim();
  const normalized = normalizeAuthIdentifier(identifier);

  if (!normalized || !rawResetToken) {
    res.status(400).json({ error: 'Invalid or expired password reset authorization' });
    return;
  }

  const tokenHash = crypto.createHash('sha256').update(rawResetToken).digest('hex');
  const user = await findUserByNormalizedIdentifier(normalized);

  if (
    !user ||
    !user.resetTokenHash ||
    !user.resetTokenExp ||
    user.resetTokenExp <= new Date() ||
    user.resetTokenHash !== tokenHash
  ) {
    res.status(400).json({ error: 'Invalid or expired password reset authorization' });
    return;
  }

  const passwordHash = await bcrypt.hash(newPassword, 10);

  const consumed = await prisma.$transaction(async (tx) => {
    const updated = await tx.user.updateMany({
      where: {
        id: user.id,
        isActive: true,
        resetTokenHash: tokenHash,
        resetTokenExp: { gt: new Date() },
      },
      data: {
        passwordHash,
        resetTokenHash: null,
        resetTokenExp: null,
      },
    });

    if (updated.count !== 1) {
      return false;
    }

    await tx.userSession.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    await tx.activityLog.create({
      data: {
        userId: user.id,
        userName: user.fullName,
        userRole: user.roleType,
        branchId: user.branchId,
        action: 'PASSWORD_RESET_COMPLETED',
        entityType: 'User',
        entityId: user.id,
        description: `Password reset completed via verified OTP for ${user.email}`,
        ipAddress: req.ip ?? null,
      },
    });

    return true;
  });

  if (!consumed) {
    res.status(400).json({ error: 'Invalid or expired password reset authorization' });
    return;
  }

  res.json({ message: 'Password updated successfully. You may now sign in.' });
});

router.post('/change-password', authenticate, validateBody(changePasswordSchema), async (req, res) => {
  const { currentPassword, newPassword } = req.body as z.infer<typeof changePasswordSchema>;
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  const valid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!valid) {
    res.status(400).json({ error: 'Current password is incorrect' });
    return;
  }

  const passwordHash = await bcrypt.hash(newPassword, 10);
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash },
  });

  await recordAuditLog({
    userId: user.id,
    userName: user.fullName,
    userRole: user.roleType,
    branchId: user.branchId,
    action: 'PASSWORD_CHANGED',
    entityType: 'User',
    entityId: user.id,
    description: `${user.fullName} updated their password`,
    ipAddress: req.ip,
  });

  res.json({ message: 'Password updated successfully' });
});

export default router;
