import crypto from 'crypto';
import QRCode from 'qrcode';
import Razorpay from 'razorpay';
import { env } from '../config/env.js';

export type RazorpayGatewayMode = 'razorpay_api' | 'sandbox_simulation';

export class RazorpayConfigurationError extends Error {
  statusCode = 503;
  code = 'RAZORPAY_NOT_CONFIGURED';

  constructor(message: string) {
    super(message);
    this.name = 'RazorpayConfigurationError';
  }
}

export interface RazorpayOrderResult {
  orderId: string;
  amountPaise: number;
  currency: string;
  keyId: string;
  mode: 'test' | 'live';
  gatewayMode: RazorpayGatewayMode;
  qrPayload?: string | null;
  qrDataUrl?: string | null;
  qrCodeId?: string | null;
  qrImageUrl?: string | null;
  qrExpiresAt?: string | null;
  qrFallbackToCheckout?: boolean;
}

export interface GatewayPaymentCheckResult {
  status: 'captured' | 'failed' | 'pending' | 'expired';
  paymentId?: string;
  methodDetail?: string;
  failureReason?: string;
  rawPayload?: Record<string, unknown>;
}

const DEMO_KEY_PATTERNS = ['demo', 'placeholder', 'example', 'changeme'];

export function isPlaceholderRazorpayValue(val: string): boolean {
  const normalized = val.trim();
  if (!normalized) return true;
  const lower = normalized.toLowerCase();
  return (
    DEMO_KEY_PATTERNS.some((p) => lower.includes(p)) ||
    normalized === 'lakshya_test_secret_key_2026' ||
    normalized === 'lakshya_webhook_secret_2026'
  );
}

export function isRazorpayWebhookSecretConfigured(): boolean {
  const secret = env.razorpayWebhookSecret.trim();
  if (!secret) return false;
  if (env.nodeEnv === 'production' && isPlaceholderRazorpayValue(secret)) {
    return false;
  }
  return true;
}

export function getRazorpayRuntimeInfo(): {
  mode: 'test' | 'live';
  gatewayMode: RazorpayGatewayMode;
  hasRealCredentials: boolean;
  keyId: string;
} {
  const mode: 'test' | 'live' = env.razorpayMode === 'live' ? 'live' : 'test';
  const keyId = env.razorpayKeyId.trim();
  const keySecret = env.razorpayKeySecret.trim();

  if (mode !== 'live' && keyId.startsWith('rzp_live_')) {
    throw new RazorpayConfigurationError(
      'Refusing live Razorpay key while RAZORPAY_MODE is not set to "live".'
    );
  }
  if (mode === 'live' && keyId.startsWith('rzp_test_')) {
    throw new RazorpayConfigurationError(
      'Refusing Razorpay test key while RAZORPAY_MODE is set to "live".'
    );
  }

  const hasRealCredentials =
    Boolean(keyId && keySecret) &&
    (keyId.startsWith('rzp_test_') || keyId.startsWith('rzp_live_')) &&
    !isPlaceholderRazorpayValue(keyId) &&
    !isPlaceholderRazorpayValue(keySecret);

  if (mode === 'live' && !hasRealCredentials) {
    throw new RazorpayConfigurationError(
      'RAZORPAY_MODE="live" requires valid live Razorpay credentials.'
    );
  }

  if (env.nodeEnv === 'production' && !hasRealCredentials) {
    throw new RazorpayConfigurationError(
      'Online fee payments are not configured yet. Configure valid Razorpay API credentials on the server.'
    );
  }

  if (!hasRealCredentials && !env.razorpayAllowSandbox) {
    throw new RazorpayConfigurationError(
      'Razorpay credentials are missing and local sandbox simulation is disabled.'
    );
  }

  return {
    mode,
    gatewayMode: hasRealCredentials ? 'razorpay_api' : 'sandbox_simulation',
    hasRealCredentials,
    keyId,
  };
}

let razorpayClientFactory: ((opts: { key_id: string; key_secret: string }) => Razorpay) | null =
  null;

/**
 * Allows automated tests to inject a mocked Razorpay client without touching live APIs.
 */
export function setRazorpayClientFactoryForTests(
  factory: ((opts: { key_id: string; key_secret: string }) => Razorpay) | null
): void {
  razorpayClientFactory = factory;
}

export function getRazorpayClient(): Razorpay {
  const keyId = env.razorpayKeyId.trim();
  const keySecret = env.razorpayKeySecret.trim();
  if (razorpayClientFactory) {
    return razorpayClientFactory({ key_id: keyId, key_secret: keySecret });
  }
  return new Razorpay({
    key_id: keyId,
    key_secret: keySecret,
  });
}

function buildSandboxUpiQrString(params: {
  orderId: string;
  amountInr: number;
  studentCode?: string;
}): string {
  const tr = params.orderId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  const tn = encodeURIComponent(`Lakshya Academy Fee ${params.studentCode || ''}`.trim());
  return `upi://pay?pa=lakshyaacademy@okicici&pn=Lakshya%20Academy&tr=${tr}&tn=${tn}&am=${params.amountInr.toFixed(2)}&cu=INR`;
}

export async function generateQrDataUrl(payload: string): Promise<string | null> {
  try {
    return await QRCode.toDataURL(payload, { width: 280, margin: 1 });
  } catch {
    return null;
  }
}

export async function createRazorpayOrder(params: {
  amountInr: number;
  receiptRef: string;
  studentCode?: string;
  preferredMethod?: string;
  description?: string;
  notes?: Record<string, string>;
}): Promise<RazorpayOrderResult> {
  const runtime = getRazorpayRuntimeInfo();
  const amountPaise = Math.round(params.amountInr * 100);
  if (amountPaise <= 0) {
    throw new Error('Payment amount must be greater than zero');
  }

  if (runtime.gatewayMode === 'razorpay_api') {
    const client = getRazorpayClient();
    const order = await client.orders.create({
      amount: amountPaise,
      currency: 'INR',
      receipt: params.receiptRef.slice(0, 40),
      notes: params.notes,
    });

    let qrCodeId: string | null = null;
    let qrImageUrl: string | null = null;
    let qrExpiresAt: string | null = null;
    let qrFallbackToCheckout = false;

    if (params.preferredMethod === 'UPI_QR') {
      const closeByUnix = Math.floor(Date.now() / 1000) + 30 * 60;
      try {
        const qr = await client.qrCode.create({
          type: 'upi_qr',
          name: `Lakshya Academy ${params.studentCode || ''}`.trim().slice(0, 80),
          usage: 'single_use',
          fixed_amount: true,
          payment_amount: amountPaise,
          description: (params.description || `Fee Payment (${params.studentCode || order.id})`).slice(
            0,
            255
          ),
          close_by: closeByUnix,
          notes: {
            ...(params.notes ?? {}),
            gatewayOrderId: order.id,
          },
        });
        if (qr?.id && qr?.image_url) {
          qrCodeId = qr.id;
          qrImageUrl = qr.image_url;
          qrExpiresAt = new Date((qr.close_by || closeByUnix) * 1000).toISOString();
        } else {
          qrFallbackToCheckout = true;
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'QR Code API unavailable';
        console.warn(`[Razorpay] Dynamic QR Code API unavailable (${errMsg}); using Razorpay Checkout.`);
        qrFallbackToCheckout = true;
      }
    }

    return {
      orderId: order.id,
      amountPaise: Number(order.amount),
      currency: order.currency,
      keyId: runtime.keyId,
      mode: runtime.mode,
      gatewayMode: 'razorpay_api',
      qrPayload: null,
      qrDataUrl: null,
      qrCodeId,
      qrImageUrl,
      qrExpiresAt,
      qrFallbackToCheckout,
    };
  }

  // Non-production local development / Vitest sandbox fallback
  const randomSuffix = crypto.randomBytes(8).toString('hex');
  const orderId = `order_test_${randomSuffix}`;
  const qrPayload = buildSandboxUpiQrString({
    orderId,
    amountInr: amountPaise / 100,
    studentCode: params.studentCode,
  });
  const qrDataUrl = await generateQrDataUrl(qrPayload);

  return {
    orderId,
    amountPaise,
    currency: 'INR',
    keyId: runtime.keyId,
    mode: runtime.mode,
    gatewayMode: 'sandbox_simulation',
    qrPayload,
    qrDataUrl,
    qrCodeId: null,
    qrImageUrl: null,
    qrExpiresAt: null,
    qrFallbackToCheckout: false,
  };
}

export async function closeRazorpayQrCodeBestEffort(qrCodeId: string): Promise<void> {
  try {
    const runtime = getRazorpayRuntimeInfo();
    if (runtime.gatewayMode !== 'razorpay_api' || !qrCodeId) return;
    const client = getRazorpayClient();
    await client.qrCode.close(qrCodeId);
  } catch {
    // Non-fatal: QR may already be closed or paid
  }
}

export async function verifyRazorpayPaymentAtGateway(params: {
  orderId: string;
  paymentId: string;
  expectedAmountPaise: number;
  expectedQrCodeId?: string | null;
  requireOrderMatch?: boolean;
}): Promise<GatewayPaymentCheckResult> {
  const runtime = getRazorpayRuntimeInfo();
  if (runtime.gatewayMode !== 'razorpay_api') {
    return {
      status: 'captured',
      paymentId: params.paymentId,
    };
  }

  const client = getRazorpayClient();
  let payment = await client.payments.fetch(params.paymentId);
  const requireOrderMatch = params.requireOrderMatch ?? true;

  if (requireOrderMatch) {
    if (!payment.order_id || payment.order_id !== params.orderId) {
      return {
        status: 'failed',
        paymentId: params.paymentId,
        failureReason: 'Razorpay payment does not belong to this order ID',
      };
    }
  } else {
    const notes = (payment.notes ?? {}) as Record<string, unknown>;
    const orderMatches = payment.order_id === params.orderId || notes.gatewayOrderId === params.orderId;
    const qrNotesMatch =
      Boolean(params.expectedQrCodeId) &&
      (notes.qrCodeId === params.expectedQrCodeId || orderMatches);
    if (!orderMatches && !qrNotesMatch && !params.expectedQrCodeId) {
      return {
        status: 'failed',
        paymentId: params.paymentId,
        failureReason: 'Standalone QR payment could not be matched to this order',
      };
    }
  }

  if (Number(payment.amount) !== params.expectedAmountPaise || payment.currency !== 'INR') {
    return {
      status: 'failed',
      paymentId: params.paymentId,
      failureReason: 'Payment amount or currency mismatch detected against server-calculated order total',
    };
  }

  if (payment.status === 'authorized') {
    payment = await client.payments.capture(params.paymentId, params.expectedAmountPaise, 'INR');
  }

  const methodDetail = [payment.method, payment.vpa || payment.bank || payment.wallet]
    .filter(Boolean)
    .join(' - ');

  if (payment.status === 'captured') {
    return {
      status: 'captured',
      paymentId: payment.id,
      methodDetail: methodDetail || payment.method || 'Online Gateway',
      rawPayload: payment as unknown as Record<string, unknown>,
    };
  }

  if (payment.status === 'failed' || payment.status === 'refunded') {
    return {
      status: 'failed',
      paymentId: payment.id,
      failureReason:
        payment.error_description || payment.error_reason || `Gateway status: ${payment.status}`,
      rawPayload: payment as unknown as Record<string, unknown>,
    };
  }

  return {
    status: 'pending',
    paymentId: payment.id,
    methodDetail: methodDetail || undefined,
    rawPayload: payment as unknown as Record<string, unknown>,
  };
}

export async function recoverOrderPaymentsFromGateway(params: {
  orderId: string;
  expectedAmountPaise: number;
  qrCodeId?: string | null;
}): Promise<GatewayPaymentCheckResult> {
  const runtime = getRazorpayRuntimeInfo();
  if (runtime.gatewayMode !== 'razorpay_api') {
    return { status: 'pending' };
  }

  const client = getRazorpayClient();
  const paymentsList = await client.orders.fetchPayments(params.orderId);
  const items = paymentsList.items ?? [];

  for (const item of items) {
    if (Number(item.amount) !== params.expectedAmountPaise || item.currency !== 'INR') {
      continue;
    }
    if (item.status === 'captured' || item.status === 'authorized') {
      return verifyRazorpayPaymentAtGateway({
        orderId: params.orderId,
        paymentId: item.id,
        expectedAmountPaise: params.expectedAmountPaise,
        requireOrderMatch: true,
      });
    }
  }

  const latestFailed = items.find((i) => i.status === 'failed');
  if (latestFailed) {
    return {
      status: 'failed',
      paymentId: latestFailed.id,
      failureReason:
        latestFailed.error_description || latestFailed.error_reason || 'Payment failed at gateway',
      rawPayload: latestFailed as unknown as Record<string, unknown>,
    };
  }

  // Check associated Razorpay Dynamic QR Code payments (standalone QR payments have order_id = null)
  if (params.qrCodeId) {
    try {
      const qrPayments = await client.qrCode.fetchAllPayments(params.qrCodeId);
      const qrItems = qrPayments.items ?? [];
      for (const item of qrItems) {
        if (Number(item.amount) !== params.expectedAmountPaise || item.currency !== 'INR') {
          continue;
        }
        if (item.status === 'captured' || item.status === 'authorized') {
          return verifyRazorpayPaymentAtGateway({
            orderId: params.orderId,
            paymentId: item.id,
            expectedAmountPaise: params.expectedAmountPaise,
            expectedQrCodeId: params.qrCodeId,
            requireOrderMatch: false,
          });
        }
      }

      const qrFailed = qrItems.find((i) => i.status === 'failed');
      if (qrFailed) {
        return {
          status: 'failed',
          paymentId: qrFailed.id,
          failureReason:
            qrFailed.error_description || qrFailed.error_reason || 'UPI QR payment failed at gateway',
          rawPayload: qrFailed as unknown as Record<string, unknown>,
        };
      }

      const qrEntity = await client.qrCode.fetch(params.qrCodeId);
      if (
        qrEntity.status === 'closed' &&
        qrEntity.close_reason !== 'paid' &&
        Number(qrEntity.payments_count_received || 0) === 0
      ) {
        return {
          status: 'expired',
          failureReason: 'Razorpay UPI QR code expired or closed before payment was received.',
          rawPayload: qrEntity as unknown as Record<string, unknown>,
        };
      }
    } catch {
      // Fall back cleanly to pending while polling
    }
  }

  return { status: 'pending' };
}

export function generateRazorpaySignature(orderId: string, paymentId: string): string {
  return crypto
    .createHmac('sha256', env.razorpayKeySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

export function verifyRazorpaySignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
}): boolean {
  if (!params.orderId || !params.paymentId || !params.signature) return false;
  if (!env.razorpayKeySecret || (env.nodeEnv === 'production' && isPlaceholderRazorpayValue(env.razorpayKeySecret))) {
    return false;
  }
  const expected = generateRazorpaySignature(params.orderId, params.paymentId);
  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(params.signature.trim(), 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

export function generateRazorpayWebhookSignature(rawBody: string | Buffer): string {
  return crypto
    .createHmac('sha256', env.razorpayWebhookSecret)
    .update(rawBody)
    .digest('hex');
}

export function verifyRazorpayWebhookSignature(rawBody: string | Buffer, signatureHeader: string): boolean {
  if (!signatureHeader || !isRazorpayWebhookSecretConfigured()) return false;
  const expected = generateRazorpayWebhookSignature(rawBody);
  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader.trim(), 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}
