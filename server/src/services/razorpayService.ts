import crypto from 'crypto';
import QRCode from 'qrcode';
import Razorpay from 'razorpay';
import { env } from '../config/env.js';

export type RazorpayGatewayMode = 'razorpay_api' | 'sandbox_simulation';

export interface RazorpayOrderResult {
  orderId: string;
  amountPaise: number;
  currency: string;
  keyId: string;
  mode: 'test' | 'live';
  gatewayMode: RazorpayGatewayMode;
  qrPayload?: string | null;
  qrDataUrl?: string | null;
}

export interface GatewayPaymentCheckResult {
  status: 'captured' | 'failed' | 'pending';
  paymentId?: string;
  methodDetail?: string;
  failureReason?: string;
  rawPayload?: Record<string, unknown>;
}

const DEMO_KEY_PATTERNS = ['demo', 'placeholder', 'example', 'changeme'];

function isPlaceholderCredential(val: string): boolean {
  const lower = val.toLowerCase();
  return DEMO_KEY_PATTERNS.some((p) => lower.includes(p)) || val === 'lakshya_test_secret_key_2026';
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
    throw new Error('Refusing live Razorpay key while RAZORPAY_MODE is not set to "live".');
  }

  const hasRealCredentials =
    Boolean(keyId && keySecret) &&
    (keyId.startsWith('rzp_test_') || keyId.startsWith('rzp_live_')) &&
    !isPlaceholderCredential(keyId) &&
    !isPlaceholderCredential(keySecret);

  if (mode === 'live' && !hasRealCredentials) {
    throw new Error('RAZORPAY_MODE="live" requires non-demo live Razorpay credentials.');
  }

  return {
    mode,
    gatewayMode: hasRealCredentials ? 'razorpay_api' : 'sandbox_simulation',
    hasRealCredentials,
    keyId,
  };
}

function getRazorpayClient(): Razorpay {
  return new Razorpay({
    key_id: env.razorpayKeyId.trim(),
    key_secret: env.razorpayKeySecret.trim(),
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
    return {
      orderId: order.id,
      amountPaise: Number(order.amount),
      currency: order.currency,
      keyId: runtime.keyId,
      mode: runtime.mode,
      gatewayMode: 'razorpay_api',
      qrPayload: null,
      qrDataUrl: null,
    };
  }

  // Sandbox Simulation mode: creates Razorpay-compatible test order; HMAC & ledger invariants remain strict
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
  };
}

export async function verifyRazorpayPaymentAtGateway(params: {
  orderId: string;
  paymentId: string;
  expectedAmountPaise: number;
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

  if (payment.order_id && payment.order_id !== params.orderId) {
    return {
      status: 'failed',
      paymentId: params.paymentId,
      failureReason: 'Razorpay payment does not belong to this order ID',
    };
  }

  if (Number(payment.amount) !== params.expectedAmountPaise || payment.currency !== 'INR') {
    return {
      status: 'failed',
      paymentId: params.paymentId,
      failureReason: 'Payment amount mismatch detected against server-calculated order total',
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
  if (!signatureHeader || !env.razorpayWebhookSecret) return false;
  const expected = generateRazorpayWebhookSignature(rawBody);
  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader.trim(), 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}
