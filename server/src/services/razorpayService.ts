import crypto from 'crypto';
import Razorpay from 'razorpay';
import { env } from '../config/env.js';

export interface RazorpayOrderResult {
  orderId: string;
  amountPaise: number;
  currency: string;
  keyId: string;
  mode: 'test' | 'live';
}

function isLiveRazorpayConfigured(): boolean {
  return (
    env.razorpayMode === 'live' &&
    Boolean(env.razorpayKeyId) &&
    Boolean(env.razorpayKeySecret) &&
    !env.razorpayKeyId.includes('demo')
  );
}

export async function createRazorpayOrder(params: {
  amountInr: number;
  receiptRef: string;
  notes?: Record<string, string>;
}): Promise<RazorpayOrderResult> {
  const amountPaise = Math.round(params.amountInr * 100);
  if (amountPaise <= 0) {
    throw new Error('Payment amount must be greater than zero');
  }

  if (isLiveRazorpayConfigured()) {
    const client = new Razorpay({
      key_id: env.razorpayKeyId,
      key_secret: env.razorpayKeySecret,
    });
    const order = await client.orders.create({
      amount: amountPaise,
      currency: 'INR',
      receipt: params.receiptRef,
      notes: params.notes,
    });
    return {
      orderId: order.id,
      amountPaise: Number(order.amount),
      currency: order.currency,
      keyId: env.razorpayKeyId,
      mode: 'live',
    };
  }

  // Test mode generates a deterministic Razorpay-compatible order ID; verification still enforces strict HMAC-SHA256
  const randomSuffix = crypto.randomBytes(8).toString('hex');
  return {
    orderId: `order_test_${randomSuffix}`,
    amountPaise,
    currency: 'INR',
    keyId: env.razorpayKeyId,
    mode: 'test',
  };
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
  const receivedBuf = Buffer.from(params.signature, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

export function verifyRazorpayWebhookSignature(rawBody: string | Buffer, signatureHeader: string): boolean {
  if (!signatureHeader || !env.razorpayWebhookSecret) return false;
  const expected = crypto
    .createHmac('sha256', env.razorpayWebhookSecret)
    .update(rawBody)
    .digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}
