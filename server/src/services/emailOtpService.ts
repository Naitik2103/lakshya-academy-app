import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import nodemailer, { type SendMailOptions, type Transporter } from 'nodemailer';
import { env } from '../config/env.js';

const LOGO_CID = 'lakshya-academy-logo';

export const EMAIL_OTP_MAX_ATTEMPTS = 5;
export const RESET_TOKEN_EXPIRY_MINUTES = 10;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_PREFIX = 'otp:v1:';
const RESET_PREFIX = 'rst:v1:';

export class EmailDeliveryError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'EmailDeliveryError';
    this.status = status;
    this.code = code;
  }
}

export interface PendingOtpRecord {
  challengeId: string;
  attempts: number;
  salt: string;
  otpDigest: string;
}

export function normalizeEmailAddress(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    return null;
  }
  return email;
}

export function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashEmailOtp(params: { email: string; otp: string; salt: string }): string {
  return crypto
    .createHash('sha256')
    .update(`${params.salt}:${params.otp}:${params.email}`)
    .digest('hex');
}

export function createPendingOtpRecord(email: string, expiryMinutes = env.emailOtpExpiryMinutes) {
  const otp = generateSixDigitOtp();
  const challengeId = crypto.randomBytes(16).toString('hex');
  const salt = crypto.randomBytes(16).toString('hex');
  const otpDigest = hashEmailOtp({ email, otp, salt });
  const storedHash = `${OTP_PREFIX}${challengeId}:0:${salt}:${otpDigest}`;
  const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000);

  return {
    otp,
    challengeId,
    storedHash,
    expiresAt,
  };
}

export function parsePendingOtpRecord(stored: string | null | undefined): PendingOtpRecord | null {
  if (!stored || !stored.startsWith(OTP_PREFIX)) {
    return null;
  }
  const rest = stored.slice(OTP_PREFIX.length);
  const parts = rest.split(':');
  if (parts.length !== 4) return null;

  const [challengeId, attemptsRaw, salt, otpDigest] = parts;
  const attempts = Number(attemptsRaw);
  if (
    !/^[a-f0-9]{32}$/.test(challengeId) ||
    !Number.isInteger(attempts) ||
    attempts < 0 ||
    !/^[a-f0-9]{32}$/.test(salt) ||
    !/^[a-f0-9]{64}$/.test(otpDigest)
  ) {
    return null;
  }

  return { challengeId, attempts, salt, otpDigest };
}

export function buildUpdatedOtpAttemptHash(record: PendingOtpRecord, nextAttempts: number): string {
  return `${OTP_PREFIX}${record.challengeId}:${nextAttempts}:${record.salt}:${record.otpDigest}`;
}

export function verifyOtpHashConstantTime(params: {
  email: string;
  otp: string;
  record: PendingOtpRecord;
}): boolean {
  const candidateDigest = hashEmailOtp({
    email: params.email,
    otp: params.otp.trim(),
    salt: params.record.salt,
  });

  const expectedBuf = Buffer.from(params.record.otpDigest, 'hex');
  const actualBuf = Buffer.from(candidateDigest, 'hex');
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function createResetAuthorizationRecord() {
  const resetToken = crypto.randomBytes(32).toString('hex');
  const storedHash = hashResetAuthorizationToken(resetToken);
  const expiresAt = new Date(Date.now() + RESET_TOKEN_EXPIRY_MINUTES * 60 * 1000);
  return { resetToken, storedHash, expiresAt };
}

export function hashResetAuthorizationToken(resetToken: string): string {
  const digest = crypto.createHash('sha256').update(resetToken.trim()).digest('hex');
  return `${RESET_PREFIX}${digest}`;
}

export function isSmtpConfigured(): boolean {
  return Boolean(env.smtpHost && env.smtpPort > 0 && env.smtpUser && env.smtpPass && env.smtpFromEmail);
}

export function isBrevoConfigured(): boolean {
  return Boolean(
    env.brevoApiKey &&
      normalizeEmailAddress(env.brevoFromEmail) &&
      env.brevoApiUrl.startsWith('https://')
  );
}

export function resolveActiveEmailProvider(): 'brevo' | 'smtp' {
  if (env.emailProvider === 'brevo') return 'brevo';
  if (env.emailProvider === 'smtp' && !env.isRenderRuntime) return 'smtp';
  if (env.isRenderRuntime) return 'brevo';
  return isBrevoConfigured() ? 'brevo' : 'smtp';
}

export function isEmailDeliveryConfigured(): boolean {
  return resolveActiveEmailProvider() === 'brevo' ? isBrevoConfigured() : isSmtpConfigured();
}

let cachedTransport: Transporter | null = null;
let cachedTransportKey = '';

function getSmtpTransporter(): Transporter {
  if (!isSmtpConfigured()) {
    throw new EmailDeliveryError(
      503,
      'SMTP_NOT_CONFIGURED',
      'Email OTP service is not configured on the server.'
    );
  }

  const key = `${env.smtpHost}:${env.smtpPort}:${env.smtpSecure}:${env.smtpUser}:${env.smtpPass.length}`;
  if (!cachedTransport || cachedTransportKey !== key) {
    cachedTransport = nodemailer.createTransport({
      host: env.smtpHost,
      port: env.smtpPort,
      secure: env.smtpSecure,
      auth: {
        user: env.smtpUser,
        pass: env.smtpPass,
      },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
    cachedTransportKey = key;
  }

  return cachedTransport;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolveEmailLogoAsset(): { filePath: string; contentType: string } | null {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const candidates: Array<{ filePath: string; contentType: string }> = [
    { filePath: path.resolve(process.cwd(), 'assets/lakshya-logo.jpg'), contentType: 'image/jpeg' },
    { filePath: path.resolve(dir, '../../assets/lakshya-logo.jpg'), contentType: 'image/jpeg' },
    { filePath: path.resolve(process.cwd(), '../mobile/assets/branding/lakshya-logo.jpg'), contentType: 'image/jpeg' },
    { filePath: path.resolve(process.cwd(), 'assets/lakshya-academy-logo.png'), contentType: 'image/png' },
    { filePath: path.resolve(dir, '../../assets/lakshya-academy-logo.png'), contentType: 'image/png' },
  ];

  return candidates.find((candidate) => fs.existsSync(candidate.filePath)) ?? null;
}

function resolveLogoOptions(params: {
  logoMode?: 'cid' | 'url' | 'none';
  logoAsset?: { filePath: string; contentType: string } | null;
  logoUrl?: string | null;
}) {
  const logoMode = params.logoMode ?? 'cid';
  const logoAsset =
    logoMode === 'cid'
      ? params.logoAsset === undefined
        ? resolveEmailLogoAsset()
        : params.logoAsset
      : null;
  const rawLogoUrl = logoMode === 'url' ? (params.logoUrl ?? env.emailLogoUrl).trim() : '';
  const safeLogoUrl = rawLogoUrl.startsWith('https://') ? escapeHtml(rawLogoUrl) : '';
  const logoSrc = logoMode === 'cid' && logoAsset ? `cid:${LOGO_CID}` : safeLogoUrl;

  const attachments: SendMailOptions['attachments'] = logoAsset
    ? [
        {
          filename: path.basename(logoAsset.filePath),
          path: logoAsset.filePath,
          cid: LOGO_CID,
          contentDisposition: 'inline',
          contentType: logoAsset.contentType,
        },
      ]
    : undefined;

  return { logoSrc, attachments };
}

function wrapBrandedEmailHtml(params: {
  subject: string;
  logoSrc: string;
  bodyHtml: string;
  footerNote: string;
}) {
  const logoMarkup = params.logoSrc
    ? `<tr>
                  <td align="center" style="padding: 28px 28px 16px 28px; background-color: #FFFFFF;">
                    <img
                      src="${params.logoSrc}"
                      alt="Lakshya Academy"
                      width="88"
                      height="88"
                      style="display: block; width: 88px; height: 88px; max-width: 100%; border: 0; outline: none; text-decoration: none; background-color: #FFFFFF;"
                    />
                  </td>
                </tr>`
    : `<tr>
                  <td align="center" style="padding: 28px 28px 12px 28px; background-color: #FFFFFF;">
                    <span style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 20px; font-weight: 700; color: #202A32;">Lakshya Academy</span>
                  </td>
                </tr>`;

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta http-equiv="X-UA-Compatible" content="IE=edge" />
    <title>${escapeHtml(params.subject)}</title>
  </head>
  <body style="margin: 0; padding: 0; background-color: #F7F8F6; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #F7F8F6; width: 100%; margin: 0; padding: 0;">
      <tr>
        <td align="center" style="padding: 28px 14px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: 540px; width: 100%; background-color: #FFFFFF; border: 1px solid #E3E6E2; border-radius: 14px; overflow: hidden;">
            <!-- Subtle Teal Top Accent Strip -->
            <tr>
              <td height="4" style="background-color: #238C73; font-size: 0; line-height: 0;">&nbsp;</td>
            </tr>
            <!-- Header Logo (Exact Brand Asset on Clean White Surface) -->
            <tr>
              <td style="padding: 0; background-color: #FFFFFF;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  ${logoMarkup}
                  <!-- App Login Screen Signature Divider (#4BBE9D + #F5A600) -->
                  <tr>
                    <td style="padding: 0 28px 8px 28px;">
                      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                        <tr>
                          <td width="44%" style="border-bottom: 1px solid #E3E6E2; font-size: 0; line-height: 0;">&nbsp;</td>
                          <td width="12%" align="center" style="padding: 0 8px;">
                            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                              <tr>
                                <td width="24" height="3" style="background-color: #4BBE9D; border-radius: 2px; font-size: 0; line-height: 0;">&nbsp;</td>
                                <td width="5" style="font-size: 0; line-height: 0;">&nbsp;</td>
                                <td width="6" height="6" style="background-color: #F5A600; border-radius: 3px; font-size: 0; line-height: 0;">&nbsp;</td>
                              </tr>
                            </table>
                          </td>
                          <td width="44%" style="border-bottom: 1px solid #E3E6E2; font-size: 0; line-height: 0;">&nbsp;</td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <!-- Main Content -->
            <tr>
              <td style="padding: 16px 28px 24px 28px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #202A32;">
                ${params.bodyHtml}
              </td>
            </tr>
            <!-- Automated Email Disclaimer Footer -->
            <tr>
              <td style="background-color: #F7F8F6; border-top: 1px solid #E3E6E2; padding: 14px 28px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 11.5px; line-height: 17px; color: #737D83; text-align: center;">
                ${escapeHtml(params.footerNote)}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function buildPasswordResetOtpEmail(params: {
  recipientName: string;
  otp: string;
  expiryMinutes?: number;
  logoMode?: 'cid' | 'url' | 'none';
  logoAsset?: { filePath: string; contentType: string } | null;
  logoUrl?: string | null;
}) {
  const expiryMinutes = params.expiryMinutes ?? env.emailOtpExpiryMinutes;
  const recipientDisplay = params.recipientName?.trim() || 'User';
  const safeName = escapeHtml(recipientDisplay);
  const safeOtp = escapeHtml(params.otp);
  const { logoSrc, attachments } = resolveLogoOptions(params);

  const subject = 'Password Reset OTP – Lakshya Academy';

  const text = [
    'Lakshya Academy',
    'Password Reset Request',
    '',
    `Hello ${recipientDisplay},`,
    '',
    `We received a request to reset the password for your Lakshya Academy account.`,
    `Your 6-digit verification code (OTP) is: ${params.otp}`,
    '',
    `This OTP is valid for ${expiryMinutes} minutes.`,
    'Security Warning: Never share this OTP with anyone. Lakshya Academy staff and administrators will never ask you for this code.',
    '',
    'If you did not request a password reset, you can safely ignore this email.',
    '',
    'Regards,',
    'Lakshya Academy Team',
    '',
    '---',
    'This is an automated security email from Lakshya Academy. Please do not reply directly to this message.',
  ].join('\n');

  const bodyHtml = `
                <h1 style="margin: 0 0 12px 0; font-size: 21px; line-height: 28px; font-weight: 700; color: #202A32; letter-spacing: -0.25px; text-align: center;">
                  Password Reset Request
                </h1>
                <p style="margin: 0 0 10px 0; font-size: 14px; line-height: 21px; color: #202A32;">
                  Hello ${safeName},
                </p>
                <p style="margin: 0 0 20px 0; font-size: 14px; line-height: 21px; color: #475258;">
                  We received a request to reset the password for your Lakshya Academy account. Enter the following 6-digit One-Time Password (OTP) in the app to continue:
                </p>
                <!-- Highlighted OTP Box -->
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 18px 0;">
                  <tr>
                    <td align="center" style="background-color: #EAF7F3; border: 1px solid #BCE8DC; border-radius: 10px; padding: 18px 16px;">
                      <div style="font-size: 11px; line-height: 14px; font-weight: 700; letter-spacing: 0.8px; text-transform: uppercase; color: #1A6B57; margin: 0 0 6px 0;">
                        One-Time Verification Code
                      </div>
                      <div style="font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace, Arial; font-size: 32px; line-height: 38px; font-weight: 700; letter-spacing: 8px; color: #1A6B57;">
                        ${safeOtp}
                      </div>
                    </td>
                  </tr>
                </table>
                <p style="margin: 0 0 16px 0; font-size: 13.5px; line-height: 20px; color: #202A32; text-align: center;">
                  This code expires in <strong style="color: #1A6B57;">${expiryMinutes} minutes</strong>.
                </p>
                <!-- Amber Security Warning Callout -->
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 20px 0;">
                  <tr>
                    <td style="background-color: #FFF8E6; border: 1px solid #FDE09B; border-radius: 8px; padding: 12px 14px; font-size: 13px; line-height: 19px; color: #B87400;">
                      <strong style="color: #B87400;">Security Notice:</strong> Never share this OTP with anyone. Lakshya Academy administrators and support staff will never ask you for this code.
                    </td>
                  </tr>
                </table>
                <p style="margin: 0 0 16px 0; font-size: 13px; line-height: 19px; color: #737D83;">
                  If you did not request a password reset, you can safely ignore this email — your current password will remain unchanged.
                </p>
                <p style="margin: 0; font-size: 13.5px; line-height: 20px; color: #202A32;">
                  Warm regards,<br />
                  <strong style="color: #1A6B57;">Lakshya Academy Team</strong>
                </p>`;

  const html = wrapBrandedEmailHtml({
    subject,
    logoSrc,
    bodyHtml,
    footerNote:
      'This is an automated security email from Lakshya Academy. Please do not reply to this message.',
  });

  return {
    subject,
    text,
    html,
    attachments,
  };
}

export function buildStudentWelcomeEmail(params: {
  studentName: string;
  studentCode: string;
  loginEmail: string;
  temporaryPassword: string;
  logoMode?: 'cid' | 'url' | 'none';
  logoAsset?: { filePath: string; contentType: string } | null;
  logoUrl?: string | null;
}) {
  const displayName = params.studentName?.trim() || 'Student';
  const safeName = escapeHtml(displayName);
  const safeCode = escapeHtml(params.studentCode);
  const safeLoginEmail = escapeHtml(params.loginEmail);
  const safeTempPassword = escapeHtml(params.temporaryPassword);
  const { logoSrc, attachments } = resolveLogoOptions(params);

  const subject = 'Welcome to Lakshya Academy – Student Portal Login Details';

  const text = [
    'Lakshya Academy',
    'Welcome to the Student Portal',
    '',
    `Hello ${displayName},`,
    '',
    `Your Lakshya Academy student account (${params.studentCode}) has been created.`,
    '',
    `Login Email: ${params.loginEmail}`,
    `Temporary Password: ${params.temporaryPassword}`,
    '',
    'First-Login Instructions:',
    '1. Open the Lakshya Academy mobile app and sign in with your Login Email and Temporary Password.',
    '2. On your first login, you can choose to change your password right away or continue directly to your dashboard.',
    '3. Your temporary password remains valid until you change it in More -> Change Password or reset it via Forgot Password.',
    '',
    'Security Warning: Do not share your temporary password with anyone. Lakshya Academy staff will never ask you for your password.',
    '',
    'Regards,',
    'Lakshya Academy Team',
    '',
    '---',
    'This is an automated onboarding email from Lakshya Academy. Please do not reply directly to this message.',
  ].join('\n');

  const bodyHtml = `
                <h1 style="margin: 0 0 12px 0; font-size: 21px; line-height: 28px; font-weight: 700; color: #202A32; letter-spacing: -0.25px; text-align: center;">
                  Welcome to Lakshya Academy
                </h1>
                <p style="margin: 0 0 10px 0; font-size: 14px; line-height: 21px; color: #202A32;">
                  Hello ${safeName},
                </p>
                <p style="margin: 0 0 18px 0; font-size: 14px; line-height: 21px; color: #475258;">
                  Your student admission (<strong style="color: #202A32;">${safeCode}</strong>) is complete. Use the credentials below to sign in to your Lakshya Academy student portal:
                </p>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 18px 0;">
                  <tr>
                    <td style="background-color: #EAF7F3; border: 1px solid #BCE8DC; border-radius: 10px; padding: 16px 18px;">
                      <div style="font-size: 11px; line-height: 14px; font-weight: 700; letter-spacing: 0.7px; text-transform: uppercase; color: #1A6B57; margin: 0 0 4px 0;">
                        Login Identifier
                      </div>
                      <div style="font-size: 14px; line-height: 20px; font-weight: 600; color: #202A32; margin: 0 0 14px 0; word-break: break-all;">
                        ${safeLoginEmail}
                      </div>
                      <div style="font-size: 11px; line-height: 14px; font-weight: 700; letter-spacing: 0.7px; text-transform: uppercase; color: #1A6B57; margin: 0 0 6px 0;">
                        Temporary Password
                      </div>
                      <div style="font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace, Arial; font-size: 22px; line-height: 28px; font-weight: 700; letter-spacing: 2px; color: #1A6B57;">
                        ${safeTempPassword}
                      </div>
                    </td>
                  </tr>
                </table>
                <p style="margin: 0 0 8px 0; font-size: 13.5px; line-height: 20px; font-weight: 700; color: #202A32;">
                  How to get started:
                </p>
                <p style="margin: 0 0 16px 0; font-size: 13.5px; line-height: 21px; color: #475258;">
                  1. Open the Lakshya Academy mobile app and sign in with your login email and temporary password.<br />
                  2. On your first login, you can choose to set your own personal password or continue directly to your dashboard.<br />
                  3. Your temporary password remains valid until you update it anytime in More &rarr; Change Password or reset it via Forgot Password.
                </p>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 18px 0;">
                  <tr>
                    <td style="background-color: #FFF8E6; border: 1px solid #FDE09B; border-radius: 8px; padding: 12px 14px; font-size: 13px; line-height: 19px; color: #B87400;">
                      <strong style="color: #B87400;">Security Notice:</strong> Never share your temporary password with anyone. For account safety, we recommend setting a personal password when convenient.
                    </td>
                  </tr>
                </table>
                <p style="margin: 0; font-size: 13.5px; line-height: 20px; color: #202A32;">
                  Warm regards,<br />
                  <strong style="color: #1A6B57;">Lakshya Academy Team</strong>
                </p>`;

  const html = wrapBrandedEmailHtml({
    subject,
    logoSrc,
    bodyHtml,
    footerNote:
      'This is an automated onboarding email from Lakshya Academy. Please do not reply to this message.',
  });

  return {
    subject,
    text,
    html,
    attachments,
  };
}

export interface SendEmailOtpOptions {
  transporterOverride?: Pick<Transporter, 'sendMail'>;
  fetchImpl?: typeof fetch;
}

async function deliverTransactionalEmail(
  params: {
    toEmail: string;
    recipientName: string;
    buildPayload: (logoMode: 'cid' | 'url' | 'none') => {
      subject: string;
      text: string;
      html: string;
      attachments?: SendMailOptions['attachments'];
    };
    logTag: string;
    deliveryErrorMessage: string;
  },
  transporterOrOptions?: Pick<Transporter, 'sendMail'> | SendEmailOtpOptions
): Promise<void> {
  const options: SendEmailOtpOptions =
    transporterOrOptions && 'sendMail' in transporterOrOptions
      ? { transporterOverride: transporterOrOptions }
      : (transporterOrOptions ?? {});

  const provider = options.transporterOverride ? 'smtp' : resolveActiveEmailProvider();
  if (provider === 'brevo') {
    const normalizedSenderEmail = normalizeEmailAddress(env.brevoFromEmail);
    if (!isBrevoConfigured() || !normalizedSenderEmail) {
      throw new EmailDeliveryError(
        503,
        'EMAIL_NOT_CONFIGURED',
        'Email delivery service is not configured on the server.'
      );
    }

    const emailPayload = params.buildPayload(
      env.emailLogoUrl.startsWith('https://') ? 'url' : 'none'
    );
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), env.brevoTimeoutMs);

    let response: Response;
    let parsedBody: unknown = null;
    try {
      const fetchImpl = options.fetchImpl ?? fetch;
      response = await fetchImpl(env.brevoApiUrl, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'api-key': env.brevoApiKey,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          sender: {
            name: env.brevoFromName || 'Lakshya Academy',
            email: normalizedSenderEmail,
          },
          to: [
            {
              email: params.toEmail,
              name: params.recipientName?.trim() || 'Academy User',
            },
          ],
          subject: emailPayload.subject,
          htmlContent: emailPayload.html,
          textContent: emailPayload.text,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        console.error(
          `[${params.logTag}] Brevo API delivery failed with HTTP status ${response.status}.`
        );
        throw new EmailDeliveryError(502, 'EMAIL_DELIVERY_FAILED', params.deliveryErrorMessage);
      }

      try {
        parsedBody = await response.json();
      } catch {
        parsedBody = null;
      }
    } catch (err) {
      if (err instanceof EmailDeliveryError) {
        throw err;
      }
      const isAbort =
        err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
      console.error(
        isAbort
          ? `[${params.logTag}] Brevo API request timed out.`
          : `[${params.logTag}] Brevo API network request failed.`
      );
      throw new EmailDeliveryError(502, 'EMAIL_DELIVERY_FAILED', params.deliveryErrorMessage);
    } finally {
      clearTimeout(timeoutId);
    }

    const messageId =
      parsedBody && typeof parsedBody === 'object' && 'messageId' in parsedBody
        ? (parsedBody as { messageId?: unknown }).messageId
        : null;

    if (typeof messageId !== 'string' || !messageId.trim()) {
      console.error(`[${params.logTag}] Brevo API returned 2xx without messageId acceptance.`);
      throw new EmailDeliveryError(502, 'EMAIL_DELIVERY_FAILED', params.deliveryErrorMessage);
    }
    return;
  }

  const transporter = options.transporterOverride ?? getSmtpTransporter();
  const safeFromName = env.smtpFromName || 'Lakshya Academy';
  const emailPayload = params.buildPayload('cid');

  try {
    await transporter.sendMail({
      from: `"${safeFromName.replace(/"/g, '')}" <${env.smtpFromEmail}>`,
      to: params.toEmail,
      subject: emailPayload.subject,
      text: emailPayload.text,
      html: emailPayload.html,
      attachments: emailPayload.attachments,
    });
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
        ? err.code
        : 'UNKNOWN';
    console.error(`[${params.logTag}] SMTP transport delivery failed (${code}).`);
    throw new EmailDeliveryError(502, 'EMAIL_DELIVERY_FAILED', params.deliveryErrorMessage);
  }
}

export async function sendPasswordResetOtpEmail(
  params: {
    toEmail: string;
    recipientName: string;
    otp: string;
    expiryMinutes?: number;
  },
  transporterOrOptions?: Pick<Transporter, 'sendMail'> | SendEmailOtpOptions
): Promise<void> {
  await deliverTransactionalEmail(
    {
      toEmail: params.toEmail,
      recipientName: params.recipientName,
      logTag: 'EmailOTP',
      deliveryErrorMessage: 'Unable to send verification email right now. Please try again shortly.',
      buildPayload: (logoMode) =>
        buildPasswordResetOtpEmail({
          recipientName: params.recipientName,
          otp: params.otp,
          expiryMinutes: params.expiryMinutes,
          logoMode,
          logoUrl: env.emailLogoUrl,
        }),
    },
    transporterOrOptions
  );
}

export async function sendStudentWelcomeEmail(
  params: {
    toEmail: string;
    studentName: string;
    studentCode: string;
    temporaryPassword: string;
  },
  transporterOrOptions?: Pick<Transporter, 'sendMail'> | SendEmailOtpOptions
): Promise<void> {
  await deliverTransactionalEmail(
    {
      toEmail: params.toEmail,
      recipientName: params.studentName,
      logTag: 'StudentOnboardingEmail',
      deliveryErrorMessage:
        'Unable to send student welcome email right now. Please retry onboarding.',
      buildPayload: (logoMode) =>
        buildStudentWelcomeEmail({
          studentName: params.studentName,
          studentCode: params.studentCode,
          loginEmail: params.toEmail,
          temporaryPassword: params.temporaryPassword,
          logoMode,
          logoUrl: env.emailLogoUrl,
        }),
    },
    transporterOrOptions
  );
}
