import dotenv from 'dotenv';
dotenv.config();

const DEV_JWT_FALLBACK = 'lakshya-academy-dev-jwt-secret-change-in-production-2026';

function parseCsvList(rawValue?: string): string[] {
  if (!rawValue) return [];
  return Array.from(
    new Set(
      rawValue
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
}

function parseAllowedOrigins(): string[] {
  const raw = [process.env.CLIENT_URL, process.env.FRONTEND_URL, process.env.CORS_ORIGINS]
    .filter(Boolean)
    .join(',');

  const list = raw
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (process.env.NODE_ENV !== 'production') {
    list.push(
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://localhost:4173',
      'http://127.0.0.1:4173',
      'http://localhost:8081',
      'http://127.0.0.1:8081',
      'http://localhost:19006'
    );
  } else if (list.length === 0) {
    list.push('http://localhost:5173');
  }

  return Array.from(new Set(list));
}

const nodeEnv = process.env.NODE_ENV || 'development';
const jwtSecret = process.env.JWT_SECRET || DEV_JWT_FALLBACK;
const isNonProdEnv = nodeEnv !== 'production';

if (nodeEnv === 'production') {
  if (!process.env.DATABASE_URL) {
    throw new Error('Missing required environment variable: DATABASE_URL');
  }
  if (!process.env.JWT_SECRET || jwtSecret === DEV_JWT_FALLBACK) {
    throw new Error('Missing or insecure JWT_SECRET in production environment');
  }
}

export const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv,
  databaseUrl: process.env.DATABASE_URL || '',
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
  clientUrl: parseAllowedOrigins()[0],
  allowedOrigins: parseAllowedOrigins(),
  googleClientIds: parseCsvList(process.env.GOOGLE_CLIENT_IDS || process.env.GOOGLE_CLIENT_ID),
  expoAccessToken: process.env.EXPO_ACCESS_TOKEN || '',
  razorpayKeyId: (
    process.env.RAZORPAY_KEY_ID || (isNonProdEnv ? 'rzp_test_lakshya_demo' : '')
  ).trim(),
  razorpayKeySecret: (
    process.env.RAZORPAY_KEY_SECRET || (isNonProdEnv ? 'lakshya_test_secret_key_2026' : '')
  ).trim(),
  razorpayWebhookSecret: (
    process.env.RAZORPAY_WEBHOOK_SECRET || (isNonProdEnv ? 'lakshya_webhook_secret_2026' : '')
  ).trim(),
  razorpayMode: (process.env.RAZORPAY_MODE || 'test').trim().toLowerCase() as 'test' | 'live',
  razorpayAllowSandbox:
    isNonProdEnv && (process.env.RAZORPAY_ALLOW_SANDBOX || 'true').trim().toLowerCase() === 'true',
  msg91AuthKey: (process.env.MSG91_AUTH_KEY || '').trim(),
  msg91WidgetId: (process.env.MSG91_WIDGET_ID || '').trim(),
  msg91VerifyUrl: (
    process.env.MSG91_VERIFY_URL || 'https://control.msg91.com/api/v5/widget/verifyAccessToken'
  ).trim(),
  msg91VerifyTimeoutMs: Number(process.env.MSG91_VERIFY_TIMEOUT_MS || 8000),
  smtpHost: (process.env.SMTP_HOST || '').trim(),
  smtpPort:
    Number.isFinite(Number(process.env.SMTP_PORT)) && Number(process.env.SMTP_PORT) > 0
      ? Number(process.env.SMTP_PORT)
      : 587,
  smtpSecure: (process.env.SMTP_SECURE || '').trim().toLowerCase() === 'true',
  smtpUser: (process.env.SMTP_USER || '').trim(),
  smtpPass: process.env.SMTP_PASS || '',
  smtpFromName: (process.env.SMTP_FROM_NAME || 'Lakshya Academy').trim(),
  smtpFromEmail: (process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER || '').trim(),
  emailOtpExpiryMinutes: (() => {
    const raw = Number(process.env.EMAIL_OTP_EXPIRY_MINUTES || 5);
    return Number.isFinite(raw) && raw >= 1 && raw <= 30 ? Math.floor(raw) : 5;
  })(),
  emailProvider: (() => {
    const explicit = (process.env.EMAIL_PROVIDER || '').trim().toLowerCase();
    if (explicit === 'brevo' || explicit === 'smtp') return explicit as 'brevo' | 'smtp';
    if ((process.env.BREVO_API_KEY || '').trim()) return 'brevo' as const;
    return 'smtp' as const;
  })(),
  brevoApiKey: (process.env.BREVO_API_KEY || '').trim(),
  brevoApiUrl: (process.env.BREVO_API_URL || 'https://api.brevo.com/v3/smtp/email').trim(),
  brevoFromEmail: (process.env.BREVO_FROM_EMAIL || process.env.SMTP_FROM_EMAIL || '').trim(),
  brevoFromName: (process.env.BREVO_FROM_NAME || process.env.SMTP_FROM_NAME || 'Lakshya Academy').trim(),
  brevoTimeoutMs: (() => {
    const raw = Number(process.env.BREVO_TIMEOUT_MS || 10000);
    return Number.isFinite(raw) && raw >= 1000 && raw <= 60000 ? Math.floor(raw) : 10000;
  })(),
  emailLogoUrl: (
    process.env.EMAIL_LOGO_URL ||
    (process.env.RENDER_EXTERNAL_URL
      ? `${process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, '')}/branding/lakshya-logo.jpg`
      : 'https://lakshya-academy-app.onrender.com/branding/lakshya-logo.jpg')
  ).trim(),
  isRenderRuntime: (process.env.RENDER || '').trim().toLowerCase() === 'true',
};
