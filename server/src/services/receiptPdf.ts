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

  const builder = new LakshyaPdfBuilder(
    {
      academyName,
      tagline: settings.tagline || 'HERE WE CREATE AWAKENED MINDS',
      branchLine: branchParts || undefined,
      contactLine: contactParts || undefined,
      documentTitle: 'FEE PAYMENT RECEIPT',
      documentNumber: receipt.receiptNumber,
      statusBadge: statusInfo,
      generatedAt: new Date(),
      metadata: [
        { label: 'Payment Date', value: formatPdfDateTime(receipt.paymentDate) },
        { label: 'Payment Mode', value: receipt.paymentMethod.replace(/_/g, ' ') },
        { label: 'Reference ID', value: receipt.transactionRef || receipt.feePaymentId.slice(0, 14) },
      ],
    },
    `${academyName} - Receipt ${receipt.receiptNumber}`
  );

  const { doc, fonts } = builder;
  const inr = (v: unknown) => formatIndianCurrency(v, fonts.supportsRupee, 2);

  // Student Information (snapshot values preserved; optional guardian/mobile/year only when present)
  const guardianName =
    enrichment?.student?.fatherName ||
    enrichment?.student?.parents?.[0]?.parent.fullName ||
    undefined;
  const studentMobile =
    enrichment?.student?.mobile ||
    enrichment?.student?.parents?.[0]?.parent.mobile ||
    undefined;
  const academicYear =
    enrichment?.feePayment?.feeAssignment?.academicYear?.name ||
    enrichment?.student?.academicYear?.name ||
    undefined;

  const studentMeta: PdfMetaItem[] = [
    { label: 'Student Name', value: receipt.studentName },
    { label: 'Student ID', value: receipt.studentCode },
    { label: 'Class / Course', value: `${receipt.courseName} (${receipt.className})` },
    { label: 'Batch', value: receipt.batchName || receipt.className },
  ];
  if (guardianName) studentMeta.push({ label: 'Parent / Guardian', value: guardianName });
  if (studentMobile) studentMeta.push({ label: 'Mobile Number', value: studentMobile });
  if (academicYear) studentMeta.push({ label: 'Academic Year', value: academicYear });
  if (branch?.name) studentMeta.push({ label: 'Branch', value: branch.name });

  builder.drawKeyValueCard('Student & Enrolment Details', studentMeta, 2);

  // Financial Breakdown
  builder.drawSectionHeading('Fee Payment Breakdown', 'Verified ledger snapshot at time of receipt issuance');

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
      desc: 'Previous Payments',
      detail: 'Cumulative verified payments prior to this receipt',
      amount: inr(previouslyPaid),
    },
    {
      desc: 'Balance Before This Payment',
      detail: 'Outstanding balance prior to transaction',
      amount: inr(receipt.previousBalance),
    },
    {
      desc: statusInfo.label === 'REFUNDED' ? 'Refunded Amount' : 'Current Payment',
      detail: `${receipt.paymentMethod.replace(/_/g, ' ')} • Ref: ${receipt.transactionRef || '—'}`,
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
      desc: 'Remaining Pending Amount',
      detail: Number(receipt.remainingBalance) <= 0 ? 'All dues settled' : 'Balance payable in upcoming schedule',
      amount: inr(receipt.remainingBalance),
    },
  });

  // Prominent Current Payment & Amount in Words Callout
  builder.ensureSpace(150);
  const x = PDF_PAGE.marginX;
  const calloutY = builder.y;
  const isRefund = statusInfo.label === 'REFUNDED';
  const calloutBg = isRefund ? PDF_COLORS.overdueBg : PDF_COLORS.softTeal;
  const calloutBorder = isRefund ? PDF_COLORS.overdueBorder : PDF_COLORS.tealBorder;
  const calloutText = isRefund ? PDF_COLORS.overdue : PDF_COLORS.primaryDark;

  const words = receipt.amountInWords || amountToIndianWords(Math.abs(Number(receipt.amountPaid)));
  doc.roundedRect(x, calloutY, PDF_PAGE.contentWidth, 56, 6).fillAndStroke(calloutBg, calloutBorder);
  doc.fillColor(PDF_COLORS.muted).font(fonts.bold).fontSize(7.5).text(
    isRefund ? 'REFUNDED AMOUNT' : 'CURRENT PAYMENT RECEIVED',
    x + 14,
    calloutY + 10
  );
  doc.fillColor(calloutText).font(fonts.bold).fontSize(15).text(
    inr(Math.abs(Number(receipt.amountPaid))),
    x + 14,
    calloutY + 22
  );

  doc.fillColor(PDF_COLORS.muted).font(fonts.bold).fontSize(7.5).text('AMOUNT IN INDIAN RUPEES (WORDS)', x + 190, calloutY + 10, {
    width: PDF_PAGE.contentWidth - 204,
  });
  doc.fillColor(PDF_COLORS.charcoal).font(fonts.bold).fontSize(9.2).text(words, x + 190, calloutY + 23, {
    width: PDF_PAGE.contentWidth - 204,
  });

  builder.y = calloutY + 70;

  // Confirmation, Official QR Code & Authorized Signature Section
  builder.ensureSpace(96);
  const sigTop = builder.y;

  const stampBg =
    statusInfo.tone === 'paid'
      ? PDF_COLORS.paidBg
      : statusInfo.tone === 'overdue'
      ? PDF_COLORS.overdueBg
      : PDF_COLORS.saffronSoft;
  const stampBorder =
    statusInfo.tone === 'paid'
      ? PDF_COLORS.paidBorder
      : statusInfo.tone === 'overdue'
      ? PDF_COLORS.overdueBorder
      : PDF_COLORS.saffronBorder;
  const stampColor =
    statusInfo.tone === 'paid'
      ? PDF_COLORS.paid
      : statusInfo.tone === 'overdue'
      ? PDF_COLORS.overdue
      : PDF_COLORS.saffronDark;

  doc.roundedRect(x, sigTop + 4, 178, 56, 6).fillAndStroke(PDF_COLORS.paperBg, PDF_COLORS.border);
  doc.roundedRect(x + 10, sigTop + 13, 134, 17, 4).fillAndStroke(stampBg, stampBorder);
  doc.fillColor(stampColor).font(fonts.bold).fontSize(7.8).text(`STATUS: ${statusInfo.label}`, x + 10, sigTop + 17, {
    width: 134,
    align: 'center',
  });
  doc.fillColor(PDF_COLORS.muted).font(fonts.regular).fontSize(7.6).text(
    `Issued by: ${receipt.issuedBy}`,
    x + 10,
    sigTop + 37,
    { width: 158, ellipsis: true }
  );

  // Embedded QR Code (Balance OTP Payment Link for partial dues, or Official Receipt Verification QR)
  const hasBalanceLink = Number(receipt.remainingBalance) > 0 && Boolean(enrichment?.balancePaymentUrl);
  const qrPayload = hasBalanceLink
    ? enrichment!.balancePaymentUrl!
    : `LAKSHYA-RECEIPT|NO:${receipt.receiptNumber}|ID:${receipt.studentCode}|PAID:${Number(receipt.amountPaid).toFixed(2)}|BAL:${Number(receipt.remainingBalance).toFixed(2)}|STATUS:${statusInfo.label}`;
  let qrPng: Buffer | null = null;
  try {
    qrPng = await QRCode.toBuffer(qrPayload, { width: 120, margin: 1 });
  } catch {
    qrPng = null;
  }

  const qrBoxX = x + 188;
  const qrBoxW = 152;
  doc.roundedRect(qrBoxX, sigTop + 4, qrBoxW, 56, 6).fillAndStroke(
    hasBalanceLink ? PDF_COLORS.softTeal : PDF_COLORS.paperBg,
    hasBalanceLink ? PDF_COLORS.tealBorder : PDF_COLORS.border
  );
  if (qrPng) {
    doc.image(qrPng, qrBoxX + 6, sigTop + 10, { width: 44, height: 44 });
  }
  doc
    .fillColor(hasBalanceLink ? PDF_COLORS.primaryDark : PDF_COLORS.charcoal)
    .font(fonts.bold)
    .fontSize(6.8)
    .text(hasBalanceLink ? 'PAY BALANCE QR' : 'RECEIPT VERIFY QR', qrBoxX + 55, sigTop + 11, {
      width: qrBoxW - 60,
    });
  doc
    .fillColor(PDF_COLORS.muted)
    .font(fonts.regular)
    .fontSize(6.6)
    .text(
      hasBalanceLink
        ? `Scan to pay remaining ${inr(receipt.remainingBalance)} securely via OTP.`
        : `Ref ${receipt.receiptNumber} (${receipt.studentCode}) verified.`,
      qrBoxX + 55,
      sigTop + 22,
      { width: qrBoxW - 60, lineGap: 1 }
    );

  const signLineX = PDF_PAGE.width - PDF_PAGE.marginX - 164;
  doc.moveTo(signLineX, sigTop + 36).lineTo(signLineX + 164, sigTop + 36).strokeColor(PDF_COLORS.charcoal).lineWidth(0.9).stroke();
  doc.fillColor(PDF_COLORS.charcoal).font(fonts.bold).fontSize(8.8).text(
    settings.authorizedSignatory || 'Authorized Signatory',
    signLineX,
    sigTop + 42,
    { width: 164, align: 'center' }
  );
  doc.fillColor(PDF_COLORS.muted).font(fonts.regular).fontSize(7.4).text(
    `${academyName} — Accounts & Finance`,
    signLineX,
    sigTop + 53,
    { width: 164, align: 'center' }
  );

  builder.y = sigTop + 74;
  const rawFooter = (settings.receiptFooterNote || '').trim();
  const noteLine = rawFooter.toLowerCase().includes('system-generated')
    ? rawFooter
    : `${rawFooter ? `${rawFooter} ` : ''}This is a system-generated official fee receipt from ${academyName}.`;
  doc.fillColor(PDF_COLORS.muted).font(fonts.italic).fontSize(7.8).text(
    `Note: ${noteLine}`,
    x,
    builder.y,
    { width: PDF_PAGE.contentWidth, align: 'center' }
  );

  return builder.finalize('Official Fee Payment Receipt');
}
