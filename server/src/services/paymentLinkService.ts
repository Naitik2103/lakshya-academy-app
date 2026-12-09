import crypto from 'crypto';
import { PaymentLinkStatus, type PaymentLink } from '@prisma/client';
import type { Request } from 'express';
import QRCode from 'qrcode';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { generateQrDataUrl } from './razorpayService.js';

function getAesKey(): Buffer {
  return crypto.createHash('sha256').update(`payment-link:${env.jwtSecret}`).digest();
}

export function hashLinkToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function encryptLinkToken(rawToken: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getAesKey(), iv);
  const encrypted = Buffer.concat([cipher.update(rawToken, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptLinkToken(payload?: string | null): string | null {
  if (!payload) return null;
  const parts = payload.split('.');
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getAesKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function resolveRequestBaseUrl(req?: Request): string {
  if (req) {
    const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
    const proto = forwardedProto || req.protocol || 'http';
    const host = req.get('host');
    if (host) return `${proto}://${host}`;
  }
  return env.clientUrl.replace(/\/+$/, '');
}

export function buildPaymentLinkUrls(rawToken: string, baseUrl?: string) {
  const cleanBase = (baseUrl || env.clientUrl).replace(/\/+$/, '');
  const urlPath = `/pay/${encodeURIComponent(rawToken)}`;
  const portalUrl = `${cleanBase}${urlPath}`;
  const deepLinkUrl = `lakshya-academy://pay-link?token=${encodeURIComponent(rawToken)}`;
  return { urlPath, portalUrl, deepLinkUrl };
}

export async function generateQrPngBuffer(payload: string): Promise<Buffer> {
  return QRCode.toBuffer(payload, { width: 260, margin: 1 });
}

export function buildPaymentCommunicationMessage(params: {
  studentName: string;
  studentCode: string;
  pendingAmount: number;
  portalUrl: string;
  deepLinkUrl: string;
  expiresAt: Date;
}): string {
  const amountFmt = `INR ${params.pendingAmount.toLocaleString('en-IN')}`;
  const expiryFmt = params.expiresAt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  return [
    `Lakshya Academy — Fee Payment Link`,
    `Student: ${params.studentName} (${params.studentCode})`,
    `Pending Balance: ${amountFmt}`,
    `Pay securely via UPI, QR, Card or NetBanking (OTP required):`,
    `Web Portal: ${params.portalUrl}`,
    `App Link: ${params.deepLinkUrl}`,
    `Valid until: ${expiryFmt}`,
  ].join('\n');
}

export async function ensureActivePaymentLinkForAssignment(params: {
  studentId: string;
  feeAssignmentId: string;
  branchId: string;
  createdByUserId?: string;
  suggestedAmount?: number | null;
  allowPartial?: boolean;
  expiresInHours?: number;
  baseUrl?: string;
}): Promise<{
  link: PaymentLink;
  rawToken: string;
  urlPath: string;
  portalUrl: string;
  deepLinkUrl: string;
  qrDataUrl: string | null;
  isNew: boolean;
}> {
  const now = new Date();
  const existing = await prisma.paymentLink.findFirst({
    where: {
      studentId: params.studentId,
      feeAssignmentId: params.feeAssignmentId,
      status: PaymentLinkStatus.ACTIVE,
      expiresAt: { gt: new Date(now.getTime() + 60 * 60 * 1000) },
      encryptedToken: { not: null },
    },
    orderBy: { createdAt: 'desc' },
  });

  if (existing) {
    const recoveredToken = decryptLinkToken(existing.encryptedToken);
    if (recoveredToken) {
      const urls = buildPaymentLinkUrls(recoveredToken, params.baseUrl);
      const qrDataUrl = await generateQrDataUrl(urls.portalUrl);
      return { link: existing, rawToken: recoveredToken, ...urls, qrDataUrl, isNew: false };
    }
  }

  const rawToken = crypto.randomBytes(24).toString('base64url');
  const expiresAt = new Date(Date.now() + (params.expiresInHours ?? 72) * 60 * 60 * 1000);

  const link = await prisma.paymentLink.create({
    data: {
      tokenHash: hashLinkToken(rawToken),
      encryptedToken: encryptLinkToken(rawToken),
      studentId: params.studentId,
      feeAssignmentId: params.feeAssignmentId,
      branchId: params.branchId,
      createdByUserId: params.createdByUserId ?? null,
      suggestedAmount: params.suggestedAmount ?? null,
      allowPartial: params.allowPartial ?? true,
      expiresAt,
    },
  });

  const urls = buildPaymentLinkUrls(rawToken, params.baseUrl);
  const qrDataUrl = await generateQrDataUrl(urls.portalUrl);
  return { link, rawToken, ...urls, qrDataUrl, isNew: true };
}
