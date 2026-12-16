import type { AcademySettings, Branch, PaymentRecordStatus, Receipt, StudentType } from '@prisma/client';
import { formatPaymentMethodLabel, formatStudentTypeLabel } from '../utils/feeClassification.js';
import { amountToIndianWords } from '../utils/numberToWords.js';
import {
  resolveReceiptRollNumber,
  resolveReceiptStudentReference,
} from '../utils/studentReference.js';
import {
  formatGstinDisplay,
  formatIndianCurrency,
  formatPdfDateTime,
  LakshyaPdfBuilder,
  OFFICIAL_RECEIPT_EMAIL,
  PDF_COLORS,
  PDF_PAGE,
  resolveFounderSignaturePath,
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
    rollNumber?: string | null;
    mobile?: string | null;
    fatherName?: string | null;
    studentType?: StudentType | null;
    batch?: { code?: string | null; name?: string | null } | null;
    branch?: { name?: string | null } | null;
    academicYear?: { name: string } | null;
    parents?: { parent: { fullName: string; mobile: string } }[];
  } | null;
  enrollment?: {
    rollNumber?: string | null;
    studentReferenceSnapshot?: string | null;
    branch?: { name?: string | null } | null;
    batch?: { code?: string | null; name?: string | null } | null;
  } | null;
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
  const phoneVal = (branch?.phone || settings.phone || '').trim();
  const contactLines = [
    phoneVal ? `Phone: ${phoneVal}` : null,
    `Email: ${OFFICIAL_RECEIPT_EMAIL}`,
    formatGstinDisplay(settings.gstNumber),
  ].filter((line): line is string => Boolean(line));

  const paymentModeLabel = formatPaymentMethodLabel(receipt.paymentMethod);

  const headerMeta: PdfMetaItem[] = [
    { label: 'Payment Date', value: formatPdfDateTime(receipt.paymentDate) },
    { label: 'Payment Mode', value: paymentModeLabel },
  ];
  if (branch?.name) {
    headerMeta.push({ label: 'Branch', value: branch.name });
  }

  const builder = new LakshyaPdfBuilder(
    {
      academyName,
      tagline: settings.tagline || 'HERE WE CREATE AWAKENED MINDS',
      branchLine: branchParts || undefined,
      contactLines,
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

  const receiptWithSnapshots = receipt as Receipt & {
    rollNumberSnapshot?: string | null;
    studentReferenceSnapshot?: string | null;
    enrollmentId?: string | null;
  };
  const refSource = {
    studentCode: receipt.studentCode,
    batchName: receipt.batchName,
    rollNumberSnapshot: receiptWithSnapshots.rollNumberSnapshot ?? null,
    studentReferenceSnapshot: receiptWithSnapshots.studentReferenceSnapshot ?? null,
    enrollmentId: receiptWithSnapshots.enrollmentId ?? null,
    branch,
    enrollment: enrichment?.enrollment ?? null,
    student: enrichment?.student ?? null,
  };
  const resolvedRollNumber = resolveReceiptRollNumber(refSource);
  const studentReference = resolveReceiptStudentReference(refSource);

  const studentMeta: PdfMetaItem[] = [
    { label: 'Student Name', value: receipt.studentName },
    { label: 'Student Reference', value: studentReference },
  ];
  if (resolvedRollNumber) {
    studentMeta.push({ label: 'Roll Number', value: resolvedRollNumber });
  }
  const receiptBranchName = enrichment?.enrollment?.branch?.name || branch?.name;
  if (receiptBranchName) {
    studentMeta.push({ label: 'Branch', value: receiptBranchName });
  }
  if (receipt.batchName) studentMeta.push({ label: 'Batch', value: receipt.batchName });
  if (enrichment?.student?.studentType) {
    studentMeta.push({ label: 'Student Type', value: formatStudentTypeLabel(enrichment.student.studentType) });
  }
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
      desc: statusInfo.label === 'REFUNDED' ? 'Refunded Amount' : 'Current Payment',
      detail: `${paymentModeLabel} payment verified`,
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
    { label: 'Payment Mode', value: paymentModeLabel },
    { label: 'Reference ID', value: receipt.transactionRef || receipt.feePaymentId },
    { label: 'Issued By', value: receipt.issuedBy },
    { label: 'Status', value: statusInfo.label },
  ];
  builder.drawKeyValueCard('Payment Reference', paymentRefMeta, 2);

  // Bottom Signature Row: Manual Receiver's / Payer's Signature (left) & Founder Signature (right)
  builder.ensureSpace(100);
  const sigTop = builder.y;

  const sigRowH = 74;
  const receiverBoxW = 190;
  doc
    .moveTo(x + 12, sigTop + 40)
    .lineTo(x + receiverBoxW - 12, sigTop + 40)
    .strokeColor(PDF_COLORS.borderStrong)
    .lineWidth(0.75)
    .stroke();
  doc.fillColor(PDF_COLORS.charcoal).font(fonts.bold).fontSize(9).text(
    "Receiver's / Payer's Signature",
    x,
    sigTop + 45,
    { width: receiverBoxW, align: 'center' }
  );

  const signBoxW = 190;
  const signLineX = PDF_PAGE.width - PDF_PAGE.marginX - signBoxW;
  const founderSigPath = resolveFounderSignaturePath();
  if (founderSigPath) {
    const sigImgW = 134;
    const sigImgH = 32;
    const sigImgX = signLineX + (signBoxW - sigImgW) / 2;
    doc.image(founderSigPath, sigImgX, sigTop + 4, {
      fit: [sigImgW, sigImgH],
      align: 'center',
      valign: 'bottom',
    });
  }

  doc
    .moveTo(signLineX + 20, sigTop + 40)
    .lineTo(signLineX + signBoxW - 20, sigTop + 40)
    .strokeColor(PDF_COLORS.borderStrong)
    .lineWidth(0.75)
    .stroke();
  doc.fillColor(PDF_COLORS.charcoal).font(fonts.bold).fontSize(9).text(
    'Jignesh Chaudhari',
    signLineX,
    sigTop + 45,
    { width: signBoxW, align: 'center' }
  );
  doc.fillColor(PDF_COLORS.muted).font(fonts.regular).fontSize(7.8).text(
    'Founder, Lakshya Academy',
    signLineX,
    sigTop + 57,
    { width: signBoxW, align: 'center' }
  );

  builder.y = sigTop + sigRowH + 12;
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
