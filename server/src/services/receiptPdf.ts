import type { AcademySettings, Branch, PaymentRecordStatus, Receipt } from '@prisma/client';
import QRCode from 'qrcode';
import { amountToIndianWords } from '../utils/numberToWords.js';
import {
  formatIndianCurrency,
  formatPdfDateTime,
  LakshyaPdfBuilder,
  PDF_COLORS,
  PDF_PAGE,
  type PdfMetaItem,
} from './pdfDesignSystem.js';

export interface ReceiptPdfEnrichment {
  feePayment?: {
    status: PaymentRecordStatus;
    isRefund: boolean;
    feeAssignment?: {
      discountAmount: unknown;
      scholarshipAmount: unknown;
      academicYear?: { name: string } | null;
    } | null;
  } | null;
  student?: {
    mobile?: string | null;
    fatherName?: string | null;
    academicYear?: { name: string } | null;
    parents?: { parent: { fullName: string; mobile: string } }[];
  } | null;
  balancePaymentUrl?: string | null;
}

function resolveReceiptStatus(
  receipt: Receipt,
  enrichment?: ReceiptPdfEnrichment
): { label: string; tone: 'paid' | 'partial' | 'overdue' | 'neutral' } {
  const payment = enrichment?.feePayment;
  if (payment?.isRefund || payment?.status === 'REFUNDED' || Number(receipt.amountPaid) < 0) {
    return { label: 'REFUNDED', tone: 'overdue' };
  }
  if (payment?.status === 'FAILED' || payment?.status === 'REVERSED') {
    return { label: payment.status === 'FAILED' ? 'PAYMENT FAILED' : 'REVERSED', tone: 'overdue' };
  }
  if (payment?.status === 'PENDING_VERIFICATION') {
    return { label: 'PENDING VERIFICATION', tone: 'partial' };
  }
  return Number(receipt.remainingBalance) <= 0
    ? { label: 'PAID', tone: 'paid' }
    : { label: 'PARTIALLY PAID', tone: 'partial' };
}

export async function buildReceiptPdfBuffer(params: {
  receipt: Receipt;
  branch?: Branch | null;
  settings: AcademySettings;
  enrichment?: ReceiptPdfEnrichment;
}): Promise<Buffer> {
  const { receipt, branch, settings, enrichment } = params;
  const academyName = settings.academyName || 'Lakshya Academy';
  const statusInfo = resolveReceiptStatus(receipt, enrichment);

  const branchParts = [branch?.name, branch?.address || settings.address, branch?.city, branch?.pincode]
    .filter(Boolean)
    .join(', ');
  const contactParts = [
    branch?.phone || settings.phone ? `Phone: ${branch?.phone || settings.phone}` : null,
    branch?.email || settings.email ? `Email: ${branch?.email || settings.email}` : null,
    settings.gstNumber ? `GSTIN: ${settings.gstNumber}` : null,
  ]
    .filter(Boolean)
    .join('  •  ');

  const academicYear =
    enrichment?.feePayment?.feeAssignment?.academicYear?.name ||
    enrichment?.student?.academicYear?.name ||
    undefined;

  const headerMeta: PdfMetaItem[] = [
    { label: 'Payment Date', value: formatPdfDateTime(receipt.paymentDate) },
    { label: 'Payment Mode', value: receipt.paymentMethod.replace(/_/g, ' ') },
  ];
  if (academicYear) {
    headerMeta.push({ label: 'Academic Year', value: academicYear });
  } else if (branch?.name) {
    headerMeta.push({ label: 'Branch', value: branch.name });
  }

  const builder = new LakshyaPdfBuilder(
    {
      academyName,
      tagline: settings.tagline || 'HERE WE CREATE AWAKENED MINDS',
      branchLine: branchParts || undefined,
      contactLine: contactParts || undefined,
      documentTitle: 'OFFICIAL FEE RECEIPT',
      documentNumber: receipt.receiptNumber,
      statusBadge: statusInfo,
      generatedAt: new Date(),
      metadata: headerMeta,
    },
    `${academyName} - Receipt ${receipt.receiptNumber}`
  );

  const { doc, fonts } = builder;
  const inr = (v: unknown) => formatIndianCurrency(v, fonts.supportsRupee, 2);

  // Student Details (clearly separated identification fields; preserves legacy snapshot values)
  const guardianName =
    enrichment?.student?.fatherName ||
    enrichment?.student?.parents?.[0]?.parent.fullName ||
    undefined;
  const studentMobile =
    enrichment?.student?.mobile ||
    enrichment?.student?.parents?.[0]?.parent.mobile ||
    undefined;

  const studentMeta: PdfMetaItem[] = [
    { label: 'Student Name', value: receipt.studentName },
    { label: 'Student ID', value: receipt.studentCode },
  ];
  if (branch?.name) studentMeta.push({ label: 'Branch', value: branch.name });
  if (receipt.className) studentMeta.push({ label: 'Class', value: receipt.className });
  if (receipt.courseName) studentMeta.push({ label: 'Course', value: receipt.courseName });
  if (receipt.batchName) studentMeta.push({ label: 'Batch', value: receipt.batchName });
  if (guardianName) studentMeta.push({ label: 'Guardian', value: guardianName });
  if (studentMobile) studentMeta.push({ label: 'Mobile', value: studentMobile });

  builder.drawKeyValueCard('Student Details', studentMeta, 2);

  // Payment Details
  builder.drawSectionHeading('Payment Details', 'Verified fee ledger breakdown at receipt issuance');

  const totalCourseFees =
    receipt.totalCourseFees !== null && receipt.totalCourseFees !== undefined
      ? Number(receipt.totalCourseFees)
      : Number(receipt.previousBalance);
  const previouslyPaid =
    receipt.previouslyPaid !== null && receipt.previouslyPaid !== undefined
      ? Number(receipt.previouslyPaid)
      : Math.max(0, totalCourseFees - Number(receipt.previousBalance));
  const discountVal =
    Number(enrichment?.feePayment?.feeAssignment?.discountAmount ?? 0) +
    Number(enrichment?.feePayment?.feeAssignment?.scholarshipAmount ?? 0);

  const rows: { desc: string; detail: string; amount: string; color?: string }[] = [
    {
      desc: 'Total Course Fees (Net Payable)',
      detail: 'Approved fee structure after concessions',
      amount: inr(totalCourseFees),
    },
  ];
  if (discountVal > 0) {
    rows.push({
      desc: 'Discount / Scholarship Applied',
      detail: 'Concession reflected in net payable fee',
      amount: inr(discountVal),
    });
  }
  rows.push(
    {
      desc: 'Previously Paid',
      detail: 'Cumulative verified payments prior to this receipt',
      amount: inr(previouslyPaid),
    },
    {
      desc: 'Balance Before Payment',
      detail: 'Outstanding balance prior to transaction',
      amount: inr(receipt.previousBalance),
    },
    {
      desc: statusInfo.label === 'REFUNDED' ? 'Refunded Amount' : 'Current Payment',
      detail: `${receipt.paymentMethod.replace(/_/g, ' ')} payment verified`,
      amount: inr(Math.abs(Number(receipt.amountPaid))),
      color: statusInfo.label === 'REFUNDED' ? PDF_COLORS.overdue : PDF_COLORS.paid,
    }
  );

  builder.drawTable({
    columns: [
      { key: 'desc', label: 'PARTICULARS', width: 215, bold: true },
      { key: 'detail', label: 'DETAILS', width: 185 },
      { key: 'amount', label: 'AMOUNT', width: 115, align: 'right', bold: true, colorKey: 'color' },
    ],
    rows,
    totalsRow: {
      desc: 'Remaining Balance',
      detail: Number(receipt.remainingBalance) <= 0 ? 'All dues settled' : 'Balance payable in upcoming schedule',
      amount: inr(receipt.remainingBalance),
    },
  });

  // Current Payment & Amount in Words Callout
  builder.ensureSpace(140);
  const x = PDF_PAGE.marginX;
  const calloutY = builder.y;
  const isRefund = statusInfo.label === 'REFUNDED';
  const calloutBg = isRefund ? PDF_COLORS.overdueBg : PDF_COLORS.softTeal;
  const calloutBorder = isRefund ? PDF_COLORS.overdueBorder : PDF_COLORS.tealBorder;
  const calloutText = isRefund ? PDF_COLORS.overdue : PDF_COLORS.primaryDark;

  const words = receipt.amountInWords || amountToIndianWords(Math.abs(Number(receipt.amountPaid)));
  doc.roundedRect(x, calloutY, PDF_PAGE.contentWidth, 54, 6).fillAndStroke(calloutBg, calloutBorder);
  doc.fillColor(PDF_COLORS.muted).font(fonts.bold).fontSize(7.5).text(
    isRefund ? 'REFUNDED AMOUNT' : 'CURRENT PAYMENT RECEIVED',
    x + 14,
    calloutY + 9
  );
  doc.fillColor(calloutText).font(fonts.bold).fontSize(15).text(
    inr(Math.abs(Number(receipt.amountPaid))),
    x + 14,
    calloutY + 21
  );

  doc.fillColor(PDF_COLORS.muted).font(fonts.bold).fontSize(7.5).text('AMOUNT IN INDIAN RUPEES (WORDS)', x + 190, calloutY + 9, {
    width: PDF_PAGE.contentWidth - 204,
  });
  doc.fillColor(PDF_COLORS.charcoal).font(fonts.bold).fontSize(9).text(words, x + 190, calloutY + 22, {
    width: PDF_PAGE.contentWidth - 204,
  });

  builder.y = calloutY + 64;

  // Payment Reference Section (non-overlapping structured metadata)
  const paymentRefMeta: PdfMetaItem[] = [
    { label: 'Payment Mode', value: receipt.paymentMethod.replace(/_/g, ' ') },
    { label: 'Reference ID', value: receipt.transactionRef || receipt.feePaymentId },
    { label: 'Issued By', value: receipt.issuedBy },
    { label: 'Status', value: statusInfo.label },
  ];
  builder.drawKeyValueCard('Payment Reference', paymentRefMeta, 2);

  // Embedded QR Code & Authorized Signature Row
  builder.ensureSpace(96);
  const sigTop = builder.y;

  const hasBalanceLink = Number(receipt.remainingBalance) > 0 && Boolean(enrichment?.balancePaymentUrl);
  const qrPayload = hasBalanceLink
    ? enrichment!.balancePaymentUrl!
    : `LAKSHYA-RECEIPT|NO:${receipt.receiptNumber}|ID:${receipt.studentCode}|PAID:${Number(receipt.amountPaid).toFixed(2)}|BAL:${Number(receipt.remainingBalance).toFixed(2)}|STATUS:${statusInfo.label}`;
  let qrPng: Buffer | null = null;
  try {
    qrPng = await QRCode.toBuffer(qrPayload, { width: 132, margin: 1 });
  } catch {
    qrPng = null;
  }

  const qrBoxW = 304;
  const qrBoxH = 68;
  doc.roundedRect(x, sigTop, qrBoxW, qrBoxH, 6).fillAndStroke(
    hasBalanceLink ? PDF_COLORS.softTeal : PDF_COLORS.paperBg,
    hasBalanceLink ? PDF_COLORS.tealBorder : PDF_COLORS.border
  );
  if (qrPng) {
    doc.roundedRect(x + 8, sigTop + 8, 52, 52, 4).fillAndStroke(PDF_COLORS.white, PDF_COLORS.border);
    doc.image(qrPng, x + 10, sigTop + 10, { width: 48, height: 48 });
  }
  const qrTextX = x + 70;
  const qrTextW = qrBoxW - 82;
  doc
    .fillColor(hasBalanceLink ? PDF_COLORS.primaryDark : PDF_COLORS.charcoal)
    .font(fonts.bold)
    .fontSize(8.2)
    .text(hasBalanceLink ? 'PAY REMAINING BALANCE QR' : 'OFFICIAL RECEIPT VERIFICATION QR', qrTextX, sigTop + 13, {
      width: qrTextW,
    });
  doc
    .fillColor(PDF_COLORS.muted)
    .font(fonts.regular)
    .fontSize(7.6)
    .text(
      hasBalanceLink
        ? `Scan QR to pay remaining ${inr(receipt.remainingBalance)} securely via OTP & Razorpay.`
        : `Scan QR to verify official payment record for Student ID ${receipt.studentCode}.`,
      qrTextX,
      sigTop + 27,
      { width: qrTextW, lineGap: 1.5 }
    );

  const signBoxW = 190;
  const signLineX = PDF_PAGE.width - PDF_PAGE.marginX - signBoxW;
  doc.moveTo(signLineX, sigTop + 34).lineTo(signLineX + signBoxW, sigTop + 34).strokeColor(PDF_COLORS.charcoal).lineWidth(0.9).stroke();
  doc.fillColor(PDF_COLORS.charcoal).font(fonts.bold).fontSize(8.8).text(
    settings.authorizedSignatory || 'Authorized Signatory',
    signLineX,
    sigTop + 40,
    { width: signBoxW, align: 'center' }
  );
  doc.fillColor(PDF_COLORS.muted).font(fonts.regular).fontSize(7.4).text(
    `${academyName} — Accounts & Finance`,
    signLineX,
    sigTop + 52,
    { width: signBoxW, align: 'center' }
  );

  builder.y = sigTop + qrBoxH + 12;
  const rawFooter = (settings.receiptFooterNote || '').trim();
  const noteLine = rawFooter.toLowerCase().includes('system-generated')
    ? rawFooter
    : `${rawFooter ? `${rawFooter} ` : ''}This is a system-generated official fee receipt from ${academyName}.`;
  doc.fillColor(PDF_COLORS.muted).font(fonts.italic).fontSize(7.6).text(
    `Note: ${noteLine}`,
    x,
    builder.y,
    { width: PDF_PAGE.contentWidth, align: 'center' }
  );

  return builder.finalize('Official Fee Payment Receipt');
}
