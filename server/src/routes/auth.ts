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
  buildUpdatedOtpAttemptHash,
  createPendingOtpRecord,
  createResetAuthorizationRecord,
  EMAIL_OTP_MAX_ATTEMPTS,
  EmailDeliveryError,
  hashResetAuthorizationToken,
  isEmailDeliveryConfigured,
  normalizeEmailAddress,
  parsePendingOtpRecord,
  sendPasswordResetOtpEmail,
  verifyOtpHashConstantTime,
} from '../services/emailOtpService.js';
import {
  clearTemporaryPasswordMarkerTx,
  hasPendingOnboardingWelcome,
  markOnboardingContinueChosen,
} from '../services/onboardingService.js';
import { resolveStaffPermissions } from '../services/staffPermissions.js';
import { parseAndValidateJpegDataUri } from '../utils/avatarValidation.js';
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

const forgotSchema = z
  .object({
    email: z.string().optional(),
    identifier: z.string().optional(),
  })
  .refine((d) => Boolean((d.email ?? d.identifier)?.trim()), {
    message: 'Registered email address is required',
    path: ['email'],
  });

const verifyOtpSchema = z
  .object({
    email: z.string().optional(),
    identifier: z.string().optional(),
    otp: z
      .string()
      .trim()
      .regex(/^\d{6}$/, 'Enter a valid 6-digit verification code'),
  })
  .refine((d) => Boolean((d.email ?? d.identifier)?.trim()), {
    message: 'Registered email address is required',
    path: ['email'],
  });

const resetSchema = z
  .object({
    email: z.string().optional(),
    identifier: z.string().optional(),
    resetToken: z.string().min(32).optional(),
    token: z.string().min(32).optional(),
    newPassword: z.string().min(8, 'New password must be at least 8 characters'),
  })
  .refine((d) => Boolean((d.email ?? d.identifier)?.trim()), {
    message: 'Registered email address is required',
    path: ['email'],
  })
  .refine((d) => Boolean((d.resetToken ?? d.token)?.trim()), {
    message: 'Valid password reset authorization is required',
    path: ['resetToken'],
  });

const changePasswordSchema = z.object({
  currentPassword: z.string().min(6),
  newPassword: z.string().min(8, 'New password must be at least 8 characters'),
});

const updateMyProfileSchema = z
  .object({
    avatarUrl: z.string().nullable(),
  })
  .strict();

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

function serializeAuthUser(
  user: NonNullable<Awaited<ReturnType<typeof findUserWithProfile>>>,
  showOnboardingWelcome = false
) {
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
    isActive: user.isActive ?? true,
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    showOnboardingWelcome,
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

  const [{ token, expiresAt }, showOnboardingWelcome] = await Promise.all([
    createSessionToken(user.id, user.roleType, deviceInfo),
    hasPendingOnboardingWelcome(user.id),
  ]);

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
    user: serializeAuthUser(user, showOnboardingWelcome),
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

  const [{ token, expiresAt }, showOnboardingWelcome] = await Promise.all([
    createSessionToken(user.id, user.roleType, deviceInfo),
    hasPendingOnboardingWelcome(user.id),
  ]);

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
    user: serializeAuthUser(user, showOnboardingWelcome),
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

  res.json(serializeAuthUser(user, req.user!.showOnboardingWelcome));
});

router.patch('/me', authenticate, validateBody(updateMyProfileSchema), async (req, res) => {
  const { avatarUrl } = req.body as z.infer<typeof updateMyProfileSchema>;
  const parsedAvatar = parseAndValidateJpegDataUri(avatarUrl);
  if (!parsedAvatar.valid) {
    res.status(400).json({ error: parsedAvatar.error });
    return;
  }

  const updated = await prisma.user.update({
    where: { id: req.user!.id },
    data: { avatarUrl: parsedAvatar.value },
    include: userProfileInclude,
  });

  await recordAuditLog({
    userId: req.user!.id,
    userName: updated.fullName,
    userRole: updated.roleType,
    branchId: updated.branchId,
    action: parsedAvatar.value ? 'PROFILE_AVATAR_UPDATED' : 'PROFILE_AVATAR_REMOVED',
    entityType: 'User',
    entityId: req.user!.id,
    description: parsedAvatar.value
      ? `${updated.fullName} updated their profile photo`
      : `${updated.fullName} removed their profile photo`,
    ipAddress: req.ip,
  });

  res.json(serializeAuthUser(updated, req.user!.showOnboardingWelcome));
});

router.post('/onboarding/continue', authenticate, async (req, res) => {
  await markOnboardingContinueChosen(req.user!.id, req.ip ?? null);
  res.json({ showOnboardingWelcome: false });
});

function findActiveUserByEmail(normalizedEmail: string) {
  return prisma.user.findFirst({
    where: {
      email: { equals: normalizedEmail, mode: 'insensitive' },
      isActive: true,
    },
  });
}

async function handleEmailOtpPrecheck(
  mode: 'request' | 'resend',
  emailRaw: string,
  ipAddress: string | undefined,
  res: import('express').Response
) {
  const normalizedEmail = normalizeEmailAddress(emailRaw);
  if (!normalizedEmail) {
    res.status(400).json({ error: 'Enter a valid registered email address.' });
    return;
  }

  if (!isEmailDeliveryConfigured()) {
    res.status(503).json({
      error: 'Email OTP service is not configured on the server.',
    });
    return;
  }

  const quota = checkOtpIdentifierRateLimit(normalizedEmail, mode);
  if (!quota.allowed) {
    res.setHeader('Retry-After', String(quota.retryAfterSeconds));
    res.status(429).json({ error: quota.message, retryAfterSeconds: quota.retryAfterSeconds });
    return;
  }

  const user = await findActiveUserByEmail(normalizedEmail);
  if (user) {
    const otpRecord = createPendingOtpRecord(normalizedEmail, env.emailOtpExpiryMinutes);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: {
          resetTokenHash: otpRecord.storedHash,
          resetTokenExp: otpRecord.expiresAt,
        },
      }),
      prisma.activityLog.create({
        data: {
          userId: user.id,
          userName: user.fullName,
          userRole: user.roleType,
          branchId: user.branchId,
          action: mode === 'request' ? 'PASSWORD_RESET_OTP_REQUESTED' : 'PASSWORD_RESET_OTP_RESENT',
          entityType: 'User',
          entityId: user.id,
          description: `Password reset email OTP ${mode === 'request' ? 'issued' : 're-issued'}`,
          ipAddress: ipAddress ?? null,
        },
      }),
    ]);

    try {
      await sendPasswordResetOtpEmail({
        toEmail: user.email,
        recipientName: user.fullName,
        otp: otpRecord.otp,
        expiryMinutes: env.emailOtpExpiryMinutes,
      });
    } catch (err) {
      await prisma.user.updateMany({
        where: { id: user.id, resetTokenHash: otpRecord.storedHash },
        data: { resetTokenHash: null, resetTokenExp: null },
      });
      if (err instanceof EmailDeliveryError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(502).json({ error: 'Unable to send verification email right now. Please try again.' });
      return;
    }
  }

  // Non-enumerating generic response regardless of whether an active account exists
  res.json({
    message: 'If an active account matches that email address, a 6-digit verification code has been sent.',
    cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
    expiryMinutes: env.emailOtpExpiryMinutes,
  });
}

router.post('/forgot-password', otpRequestRateLimiter, validateBody(forgotSchema), async (req, res) => {
  const { email, identifier } = req.body as z.infer<typeof forgotSchema>;
  await handleEmailOtpPrecheck('request', (email ?? identifier ?? '').trim(), req.ip, res);
});

router.post(
  '/forgot-password/resend',
  otpRequestRateLimiter,
  validateBody(forgotSchema),
  async (req, res) => {
    const { email, identifier } = req.body as z.infer<typeof forgotSchema>;
    await handleEmailOtpPrecheck('resend', (email ?? identifier ?? '').trim(), req.ip, res);
  }
);

router.post(
  '/forgot-password/verify-otp',
  otpVerifyRateLimiter,
  validateBody(verifyOtpSchema),
  async (req, res) => {
    const { email, identifier, otp } = req.body as z.infer<typeof verifyOtpSchema>;
    const normalizedEmail = normalizeEmailAddress(email ?? identifier ?? '');
    if (!normalizedEmail) {
      res.status(400).json({ error: 'Enter a valid registered email address.' });
      return;
    }

    const user = await findActiveUserByEmail(normalizedEmail);
    const pending = parsePendingOtpRecord(user?.resetTokenHash);

    if (!user || !pending || !user.resetTokenHash || !user.resetTokenExp) {
      res.status(400).json({ error: 'Invalid or expired verification code.' });
      return;
    }

    if (user.resetTokenExp <= new Date()) {
      await prisma.user.updateMany({
        where: { id: user.id, resetTokenHash: user.resetTokenHash },
        data: { resetTokenHash: null, resetTokenExp: null },
      });
      res.status(400).json({ error: 'Verification code has expired. Please request a new OTP.' });
      return;
    }

    if (pending.attempts >= EMAIL_OTP_MAX_ATTEMPTS) {
      await prisma.user.updateMany({
        where: { id: user.id, resetTokenHash: user.resetTokenHash },
        data: { resetTokenHash: null, resetTokenExp: null },
      });
      res.status(429).json({
        error: 'Maximum OTP verification attempts exceeded. Please request a new OTP.',
      });
      return;
    }

    const challengeActivityId = `email_otp_used_${pending.challengeId}`;
    const alreadyConsumed = await prisma.activityLog.findUnique({
      where: { id: challengeActivityId },
      select: { id: true },
    });
    if (alreadyConsumed) {
      res.status(401).json({
        error: 'This verification code has already been used. Please request a new OTP.',
      });
      return;
    }

    const otpMatches = verifyOtpHashConstantTime({
      email: normalizedEmail,
      otp,
      record: pending,
    });

    if (!otpMatches) {
      const nextAttempts = pending.attempts + 1;
      const lockedOut = nextAttempts >= EMAIL_OTP_MAX_ATTEMPTS;
      const currentHash = user.resetTokenHash;

      await prisma.user.updateMany({
        where: { id: user.id, resetTokenHash: currentHash },
        data: lockedOut
          ? { resetTokenHash: null, resetTokenExp: null }
          : { resetTokenHash: buildUpdatedOtpAttemptHash(pending, nextAttempts) },
      });

      if (lockedOut) {
        res.status(429).json({
          error: 'Maximum OTP verification attempts exceeded. Please request a new OTP.',
        });
        return;
      }

      res.status(400).json({ error: 'Invalid or expired verification code.' });
      return;
    }

    const currentHash = user.resetTokenHash;
    const resetRecord = createResetAuthorizationRecord();

    try {
      const verified = await prisma.$transaction(async (tx) => {
        await tx.activityLog.create({
          data: {
            id: challengeActivityId,
            userId: user.id,
            userName: user.fullName,
            userRole: user.roleType,
            branchId: user.branchId,
            action: 'EMAIL_OTP_VERIFIED',
            entityType: 'EmailOtpChallenge',
            entityId: pending.challengeId,
            description: 'Email OTP verified for password reset',
            ipAddress: req.ip ?? null,
          },
        });

        const updated = await tx.user.updateMany({
          where: {
            id: user.id,
            isActive: true,
            resetTokenHash: currentHash,
            resetTokenExp: { gt: new Date() },
          },
          data: {
            resetTokenHash: resetRecord.storedHash,
            resetTokenExp: resetRecord.expiresAt,
          },
        });

        if (updated.count !== 1) {
          throw new Error('OTP_ALREADY_CONSUMED');
        }

        return true;
      });

      if (!verified) {
        res.status(401).json({ error: 'This verification code has already been used.' });
        return;
      }
    } catch (err) {
      if (
        (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') ||
        (err instanceof Error && err.message === 'OTP_ALREADY_CONSUMED')
      ) {
        res.status(401).json({
          error: 'This verification code has already been used. Please request a new OTP.',
        });
        return;
      }
      throw err;
    }

    res.json({
      resetToken: resetRecord.resetToken,
      expiresAt: resetRecord.expiresAt.toISOString(),
      message: 'OTP verified. You may now set a new password.',
    });
  }
);

router.post('/reset-password', otpVerifyRateLimiter, validateBody(resetSchema), async (req, res) => {
  const { email, identifier, resetToken, token, newPassword } = req.body as z.infer<
    typeof resetSchema
  >;
  const rawResetToken = (resetToken ?? token ?? '').trim();
  const normalizedEmail = normalizeEmailAddress(email ?? identifier ?? '');

  if (!normalizedEmail || !rawResetToken) {
    res.status(400).json({ error: 'Invalid or expired password reset authorization' });
    return;
  }

  const expectedHash = hashResetAuthorizationToken(rawResetToken);
  const user = await findActiveUserByEmail(normalizedEmail);

  if (
    !user ||
    !user.resetTokenHash ||
    !user.resetTokenExp ||
    user.resetTokenExp <= new Date() ||
    user.resetTokenHash !== expectedHash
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
        resetTokenHash: expectedHash,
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

    await clearTemporaryPasswordMarkerTx(tx, user.id);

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
        description: 'Password reset completed via verified Email OTP',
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

  if (currentPassword === newPassword) {
    res.status(400).json({ error: 'New password must be different from your current password' });
    return;
  }

  const passwordHash = await bcrypt.hash(newPassword, 10);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    await clearTemporaryPasswordMarkerTx(tx, user.id);

    await tx.userSession.updateMany({
      where: {
        userId: user.id,
        revokedAt: null,
        ...(req.user!.tokenId ? { tokenId: { not: req.user!.tokenId } } : {}),
      },
      data: { revokedAt: new Date() },
    });

    await tx.activityLog.create({
      data: {
        userId: user.id,
        userName: user.fullName,
        userRole: user.roleType,
        branchId: user.branchId,
        action: 'PASSWORD_CHANGED',
        entityType: 'User',
        entityId: user.id,
        description: `${user.fullName} updated their password`,
        ipAddress: req.ip ?? null,
      },
    });
  });

  res.json({ message: 'Password updated successfully', showOnboardingWelcome: false });
});

export default router;
