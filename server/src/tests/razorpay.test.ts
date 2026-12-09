import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../config/prisma.js';
import { resetDemoPaymentStudent } from '../scripts/seedDemoPaymentStudent.js';
import {
  generateRazorpaySignature,
  generateRazorpayWebhookSignature,
} from '../services/razorpayService.js';

const app = createApp();

async function login(identifier: string) {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ identifier, password: 'Password@123' });
  expect(res.status).toBe(200);
  return res.body as { token: string; user: { id: string; roleType: string } };
}

describe('Razorpay Fee Collection & Demo Student (LA-TEST-0001) Lifecycle', () => {
  let adminToken = '';
  let demoStudentToken = '';
  let otherStudentToken = '';
  let demoStudentId = '';
  let demoAssignmentId = '';
  let otherReceiptId = '';

  beforeAll(async () => {
    await resetDemoPaymentStudent(prisma);

    const [adminAuth, demoAuth, otherAuth] = await Promise.all([
      login('arjun.mehta@lakshyaacademy.edu.in'),
      login('demo.student@student.lakshya.edu.in'),
      login('aarav.kulkarni@student.lakshya.edu.in'),
    ]);

    adminToken = adminAuth.token;
    demoStudentToken = demoAuth.token;
    otherStudentToken = otherAuth.token;

    const studentDash = await request(app)
      .get('/api/dashboard/student')
      .set('Authorization', `Bearer ${demoStudentToken}`);
    expect(studentDash.status).toBe(200);

    demoStudentId = studentDash.body.student.id;
    demoAssignmentId = studentDash.body.student.feeAssignments[0].id;

    expect(studentDash.body.student.studentCode).toBe('LA-TEST-0001');
    expect(studentDash.body.student.fullName).toBe('Demo Student');
    expect(studentDash.body.student.batch.name).toBe('Demo Batch');
    expect(studentDash.body.feeOverview.totalFees).toBe(20000);
    expect(studentDash.body.feeOverview.paidFees).toBe(5000);
    expect(studentDash.body.feeOverview.pendingFees).toBe(15000);

    const otherDash = await request(app)
      .get('/api/dashboard/student')
      .set('Authorization', `Bearer ${otherStudentToken}`);
    otherReceiptId = otherDash.body.student.receipts[0]?.id ?? '';
  });

  afterAll(async () => {
    // Restore clean ₹20,000 / ₹5,000 paid / ₹15,000 pending baseline for manual phone inspection
    await resetDemoPaymentStudent(prisma);
  });

  it('rejects cross-student access and over-balance amounts', async () => {
    const crossOrder = await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${otherStudentToken}`)
      .send({
        studentId: demoStudentId,
        feeAssignmentId: demoAssignmentId,
        paymentOption: 'PARTIAL',
        amount: 1000,
      });
    expect(crossOrder.status).toBe(403);

    const overpayOrder = await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${demoStudentToken}`)
      .send({
        studentId: demoStudentId,
        feeAssignmentId: demoAssignmentId,
        paymentOption: 'PARTIAL',
        amount: 15001,
      });
    expect(overpayOrder.status).toBe(400);
  });

  it('handles partial ₹1,000 payment, duplicate callback protection, and PDF receipt', async () => {
    const orderRes = await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${demoStudentToken}`)
      .send({
        studentId: demoStudentId,
        feeAssignmentId: demoAssignmentId,
        paymentOption: 'PARTIAL',
        amount: 1000,
        preferredMethod: 'UPI',
      });
    expect(orderRes.status).toBe(201);
    expect(orderRes.body.amountInr).toBe(1000);
    expect(orderRes.body.amountPaise).toBe(100000);
    const orderId = orderRes.body.orderId as string;

    const payId = `pay_demo_1000_${Date.now()}`;
    const validSig = generateRazorpaySignature(orderId, payId);

    // Invalid signature rejected
    const badVerify = await request(app)
      .post('/api/payments/razorpay/verify')
      .set('Authorization', `Bearer ${demoStudentToken}`)
      .send({ orderId, paymentId: payId, signature: 'tampered_sig' });
    expect(badVerify.status).toBe(400);

    // Valid signature credits ledger + issues official receipt
    const verifyRes = await request(app)
      .post('/api/payments/razorpay/verify')
      .set('Authorization', `Bearer ${demoStudentToken}`)
      .send({ orderId, paymentId: payId, signature: validSig, methodDetail: 'UPI' });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verified).toBe(true);
    expect(verifyRes.body.alreadyProcessed).toBe(false);
    expect(Number(verifyRes.body.assignment.paidAmount)).toBe(6000);
    expect(Number(verifyRes.body.assignment.remainingAmount)).toBe(14000);

    // Duplicate callback returns existing receipt without double-charging
    const dupRes = await request(app)
      .post('/api/payments/razorpay/verify')
      .set('Authorization', `Bearer ${demoStudentToken}`)
      .send({ orderId, paymentId: payId, signature: validSig, methodDetail: 'UPI' });
    expect(dupRes.status).toBe(200);
    expect(dupRes.body.alreadyProcessed).toBe(true);
    expect(dupRes.body.receipt.id).toBe(verifyRes.body.receipt.id);

    // Download receipt PDF
    const pdfRes = await request(app)
      .get(`/api/receipts/${verifyRes.body.receipt.id}/pdf`)
      .set('Authorization', `Bearer ${demoStudentToken}`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.body.slice(0, 4).toString()).toBe('%PDF');
  });

  it('never issues receipt or updates ledger on failed or cancelled checkouts', async () => {
    const receiptsBefore = await prisma.receipt.count({ where: { studentId: demoStudentId } });

    // 1. Failed payment via signed payment.failed webhook
    const failOrderRes = await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        studentId: demoStudentId,
        feeAssignmentId: demoAssignmentId,
        paymentOption: 'PARTIAL',
        amount: 2000,
      });
    expect(failOrderRes.status).toBe(201);
    const failOrderId = failOrderRes.body.orderId as string;

    const failWebhookBody = JSON.stringify({
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: `pay_fail_${Date.now()}`,
            order_id: failOrderId,
            method: 'upi',
            status: 'failed',
            error_description: 'UPI collect expired',
          },
        },
      },
    });
    const failSig = generateRazorpayWebhookSignature(failWebhookBody);
    const failHookRes = await request(app)
      .post('/api/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', failSig)
      .send(failWebhookBody);
    expect(failHookRes.status).toBe(200);

    const failStatus = await request(app)
      .get(`/api/payments/razorpay/order/${failOrderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(failStatus.status).toBe(200);
    expect(failStatus.body.status).toBe('FAILED');
    expect(failStatus.body.receipt).toBeNull();

    // 2. Cancelled checkout via /cancel endpoint
    const cancelOrderRes = await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        studentId: demoStudentId,
        feeAssignmentId: demoAssignmentId,
        paymentOption: 'PARTIAL',
        amount: 2000,
      });
    expect(cancelOrderRes.status).toBe(201);
    const cancelOrderId = cancelOrderRes.body.orderId as string;

    const cancelRes = await request(app)
      .post('/api/payments/razorpay/cancel')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderId: cancelOrderId, reason: 'User pressed back' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.status).toBe('CANCELLED');

    const cancelStatus = await request(app)
      .get(`/api/payments/razorpay/order/${cancelOrderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(cancelStatus.body.status).toBe('CANCELLED');
    expect(cancelStatus.body.receipt).toBeNull();

    const receiptsAfter = await prisma.receipt.count({ where: { studentId: demoStudentId } });
    expect(receiptsAfter).toBe(receiptsBefore);
  });

  it('recovers delayed payment via signed order.paid webhook and settles full remaining balance via OTP payment link', async () => {
    // 1. Delayed order.paid webhook for INR 4,000 (leaves 10,000 remaining)
    const delayedOrderRes = await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        studentId: demoStudentId,
        feeAssignmentId: demoAssignmentId,
        paymentOption: 'PARTIAL',
        amount: 4000,
      });
    expect(delayedOrderRes.status).toBe(201);
    const delayedOrderId = delayedOrderRes.body.orderId as string;
    const payId = `pay_delayed_order_${Date.now()}`;

    const badHook = await request(app)
      .post('/api/payments/razorpay/webhook')
      .set('x-razorpay-signature', 'bad_sig')
      .send({ event: 'order.paid' });
    expect(badHook.status).toBe(400);

    const orderPaidBody = JSON.stringify({
      event: 'order.paid',
      payload: {
        order: {
          entity: { id: delayedOrderId, status: 'paid', amount: 400000, amount_paid: 400000 },
        },
        payment: {
          entity: { id: payId, order_id: delayedOrderId, amount: 400000, method: 'netbanking', status: 'captured' },
        },
      },
    });
    const orderPaidSig = generateRazorpayWebhookSignature(orderPaidBody);
    const hookRes = await request(app)
      .post('/api/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', orderPaidSig)
      .send(orderPaidBody);
    expect(hookRes.status).toBe(200);

    // Also send duplicate payment.captured webhook for same order -> no duplicate receipt
    const capturedBody = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: { id: payId, order_id: delayedOrderId, amount: 400000, method: 'netbanking', status: 'captured' },
        },
      },
    });
    const capturedHook = await request(app)
      .post('/api/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', generateRazorpayWebhookSignature(capturedBody))
      .send(capturedBody);
    expect(capturedHook.status).toBe(200);

    const statusRecovery = await request(app)
      .get(`/api/payments/razorpay/order/${delayedOrderId}/status`)
      .set('Authorization', `Bearer ${demoStudentToken}`);
    expect(statusRecovery.status).toBe(200);
    expect(statusRecovery.body.status).toBe('VERIFIED');
    expect(statusRecovery.body.receipt.receiptNumber).toBeTruthy();
    expect(statusRecovery.body.assignment.remainingAmount).toBe(10000);

    // Partial receipt includes balance payment link QR + communication payload
    const partialReceiptDetail = await request(app)
      .get(`/api/receipts/${statusRecovery.body.receipt.id}`)
      .set('Authorization', `Bearer ${demoStudentToken}`);
    expect(partialReceiptDetail.status).toBe(200);
    expect(partialReceiptDetail.body.receiptQrDataUrl).toContain('data:image/png;base64,');
    expect(partialReceiptDetail.body.paymentCommunication.portalUrl).toContain('/pay/');
    expect(partialReceiptDetail.body.paymentCommunication.communicationMessage).toContain('LA-TEST-0001');

    // 2. OTP-protected Payment Link flow for remaining full pending INR 10,000
    const createLinkRes = await request(app)
      .post('/api/payment-links')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ studentId: demoStudentId, feeAssignmentId: demoAssignmentId, allowPartial: true });
    expect(createLinkRes.status).toBe(201);
    expect(createLinkRes.body.qrDataUrl).toContain('data:image/png;base64,');
    expect(createLinkRes.body.portalUrl).toContain('/pay/');
    expect(createLinkRes.body.deepLinkUrl).toContain('lakshya-academy://pay-link?token=');
    expect(createLinkRes.body.communicationMessage).toContain('LA-TEST-0001');
    const linkToken = createLinkRes.body.token as string;

    const qrPngRes = await request(app).get(`/api/payment-links/public/${linkToken}/qr`);
    expect(qrPngRes.status).toBe(200);
    expect(qrPngRes.headers['content-type']).toContain('image/png');
    expect(qrPngRes.body.slice(0, 4).toString('hex')).toBe('89504e47');

    // Public link endpoint leaks ZERO student PII or financial balances
    const preOtpRes = await request(app).get(`/api/payment-links/public/${linkToken}`);
    expect(preOtpRes.status).toBe(200);
    expect(preOtpRes.body.requiresOtp).toBe(true);
    expect(preOtpRes.body.student).toBeUndefined();
    expect(JSON.stringify(preOtpRes.body)).not.toContain('LA-TEST-0001');

    // Wrong student identifier rejected
    const wrongIdentRes = await request(app)
      .post(`/api/payment-links/public/${linkToken}/request-otp`)
      .send({ identifier: 'LA-2026-0001' });
    expect(wrongIdentRes.status).toBe(403);

    // Request & verify OTP for Demo Student
    const otpReqRes = await request(app)
      .post(`/api/payment-links/public/${linkToken}/request-otp`)
      .send({ identifier: 'LA-TEST-0001' });
    expect(otpReqRes.status).toBe(200);
    expect(otpReqRes.body.devOtpPreview).toMatch(/^\d{6}$/);

    const otpVerifyRes = await request(app)
      .post(`/api/payment-links/public/${linkToken}/verify-otp`)
      .send({ otp: otpReqRes.body.devOtpPreview });
    expect(otpVerifyRes.status).toBe(200);
    const paymentSessionToken = otpVerifyRes.body.paymentSessionToken as string;
    expect(otpVerifyRes.body.portal.assignment.remainingAmount).toBe(10000);

    // Create FULL server-calculated order via payment link (even if client passes wrong amount with FULL option, server uses 10,000!)
    const linkOrderRes = await request(app)
      .post(`/api/payment-links/public/${linkToken}/order`)
      .set('Authorization', `Bearer ${paymentSessionToken}`)
      .send({ paymentOption: 'FULL', amount: 1, preferredMethod: 'UPI_QR' });
    expect(linkOrderRes.status).toBe(201);
    expect(linkOrderRes.body.amountInr).toBe(10000);
    expect(linkOrderRes.body.qrDataUrl).toContain('data:image/png;base64,');

    const linkPayId = `pay_link_full_${Date.now()}`;
    const linkSig = generateRazorpaySignature(linkOrderRes.body.orderId, linkPayId);
    const linkVerifyRes = await request(app)
      .post(`/api/payment-links/public/${linkToken}/verify`)
      .set('Authorization', `Bearer ${paymentSessionToken}`)
      .send({
        orderId: linkOrderRes.body.orderId,
        paymentId: linkPayId,
        signature: linkSig,
        methodDetail: 'UPI QR',
      });
    expect(linkVerifyRes.status).toBe(200);
    expect(Number(linkVerifyRes.body.assignment.paidAmount)).toBe(20000);
    expect(Number(linkVerifyRes.body.assignment.remainingAmount)).toBe(0);
    expect(linkVerifyRes.body.assignment.status).toBe('PAID');

    // Link receipt PDF downloads cleanly, while another student's receipt is blocked (403)
    const linkPdfRes = await request(app)
      .get(`/api/payment-links/public/${linkToken}/receipts/${linkVerifyRes.body.receipt.id}/pdf`)
      .set('Authorization', `Bearer ${paymentSessionToken}`);
    expect(linkPdfRes.status).toBe(200);
    expect(linkPdfRes.body.slice(0, 4).toString()).toBe('%PDF');

    if (otherReceiptId) {
      const crossPdfRes = await request(app)
        .get(`/api/payment-links/public/${linkToken}/receipts/${otherReceiptId}/pdf`)
        .set('Authorization', `Bearer ${paymentSessionToken}`);
      expect(crossPdfRes.status).toBe(403);
    }
  });
});
