import React, { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import * as Print from 'expo-print';
import { useLocalSearchParams } from 'expo-router';
import { Alert, Image, Platform, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { LakshyaLogo } from '@/components/ui/LakshyaLogo';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { AcademySettingsData, ReceiptItem } from '@/types/api';
import { downloadAndShareBackendFile, downloadBackendFileToCache } from '@/utils/files';
import { formatDateTime, formatINR, formatPaymentMethod } from '@/utils/format';

interface ReceiptDetailResponse {
  receipt: ReceiptItem;
  settings: AcademySettingsData['settings'];
  receiptQrDataUrl?: string | null;
  paymentCommunication?: {
    portalUrl: string;
    deepLinkUrl: string;
    qrDataUrl: string | null;
    communicationMessage: string;
    expiresAt: string;
  } | null;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveReceiptStatusLabel(receipt: ReceiptItem): {
  label: string;
  tone: 'paid' | 'partial' | 'overdue';
} {
  const payStatus = receipt.feePayment?.status;
  if (receipt.feePayment?.isRefund || payStatus === 'REFUNDED' || Number(receipt.amountPaid) < 0) {
    return { label: 'REFUNDED', tone: 'overdue' };
  }
  if (payStatus === 'FAILED' || payStatus === 'REVERSED') {
    return { label: payStatus, tone: 'overdue' };
  }
  if (payStatus === 'PENDING_VERIFICATION') {
    return { label: 'PENDING', tone: 'partial' };
  }
  return Number(receipt.remainingBalance) <= 0
    ? { label: 'PAID', tone: 'paid' }
    : { label: 'PARTIAL', tone: 'partial' };
}

export default function ReceiptDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [sharingPdf, setSharingPdf] = useState(false);
  const [printing, setPrinting] = useState(false);

  const query = useQuery({
    queryKey: ['receipt', id],
    queryFn: () => apiRequest<ReceiptDetailResponse>(`/api/receipts/${id}`),
    enabled: Boolean(id),
  });

  if (query.isLoading) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Official Fee Receipt" showBack />
        <LoadingState message="Loading receipt…" />
      </View>
    );
  }

  if (query.isError || !query.data) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Official Fee Receipt" showBack />
        <ErrorState onRetry={() => void query.refetch()} />
      </View>
    );
  }

  const { receipt, settings, receiptQrDataUrl, paymentCommunication } = query.data;
  const academyName = settings?.academyName || 'Lakshya Academy';
  const tagline = settings?.tagline || 'HERE WE CREATE AWAKENED MINDS';
  const branchAddress = [receipt.branch?.address || settings?.address, receipt.branch?.city]
    .filter(Boolean)
    .join(', ');
  const contactLine = [
    receipt.branch?.phone || settings?.phone,
    receipt.branch?.email || settings?.email,
  ]
    .filter(Boolean)
    .join(' • ');

  const totalCourseFees = Number(receipt.totalCourseFees ?? receipt.previousBalance);
  const previouslyPaid = Number(
    receipt.previouslyPaid ?? Math.max(0, totalCourseFees - Number(receipt.previousBalance))
  );
  const previousBalance = Number(receipt.previousBalance);
  const amountPaidNum = Number(receipt.amountPaid);
  const remainingBalance = Number(receipt.remainingBalance);
  const academicYear =
    receipt.feePayment?.feeAssignment?.academicYear?.name ||
    receipt.student?.academicYear?.name ||
    null;
  const statusInfo = resolveReceiptStatusLabel(receipt);
  const hasBalanceLink = remainingBalance > 0 && Boolean(paymentCommunication);

  const handlePrint = async () => {
    try {
      setPrinting(true);
      const safeName = `Lakshya_Academy_Receipt_${receipt.receiptNumber.replace(/[/\\]/g, '-')}.pdf`;
      if (Platform.OS !== 'web') {
        const localUri = await downloadBackendFileToCache({
          path: `/api/receipts/${receipt.id}/pdf`,
          filename: safeName,
        });
        await Print.printAsync({ uri: localUri });
        return;
      }

      const branchCell = receipt.branch?.name
        ? `<tr><td style="padding:6px 0; color:#737D83; width:34%;">Branch</td><td style="font-weight:700;">${escapeHtml(receipt.branch.name)}</td></tr>`
        : '';
      const batchCell = receipt.batchName
        ? `<tr><td style="padding:6px 0; color:#737D83;">Batch</td><td style="font-weight:700;">${escapeHtml(receipt.batchName)}</td></tr>`
        : '';
      const ayCell = academicYear
        ? `<tr><td style="padding:6px 0; color:#737D83;">Academic Year</td><td style="font-weight:700;">${escapeHtml(academicYear)}</td></tr>`
        : '';

      const html = `
        <html>
          <body style="font-family: Helvetica, Arial, sans-serif; padding: 28px; color: #202A32;">
            <div style="border-top: 6px solid #238C73; padding-top: 16px; display: flex; justify-content: space-between; gap: 16px;">
              <div>
                <div style="font-size:10px; font-weight:700; color:#1A6B57; letter-spacing:0.6px;">ACADEMY DETAILS</div>
                <h1 style="margin:4px 0 0; color:#1A6B57; font-size:20px;">${escapeHtml(academyName)}</h1>
                <p style="margin:3px 0; color:#B87400; font-size:10px; font-weight:700;">${escapeHtml(tagline)}</p>
                ${branchAddress ? `<p style="margin:4px 0; color:#737D83; font-size:12px;">${escapeHtml(branchAddress)}</p>` : ''}
                ${contactLine ? `<p style="margin:2px 0; color:#737D83; font-size:12px;">${escapeHtml(contactLine)}</p>` : ''}
              </div>
              <div style="background:#EAF7F3; border: 1px solid #BCE8DC; padding:12px 16px; border-radius:8px; text-align:right; min-width:190px;">
                <div style="font-size:10px; font-weight:700; color:#1A6B57;">RECEIPT INFORMATION</div>
                <div style="font-size:16px; font-weight:700; color:#202A32; margin-top:4px;">${escapeHtml(receipt.receiptNumber)}</div>
                <div style="font-size:11px; color:#475258; margin-top:3px;">${escapeHtml(formatDateTime(receipt.paymentDate))}</div>
                <div style="font-size:10px; font-weight:700; color:#1A6B57; margin-top:4px;">STATUS: ${escapeHtml(statusInfo.label)}</div>
              </div>
            </div>
            <div style="margin-top:18px; border:1px solid #E3E6E2; border-radius:8px; padding:12px 14px;">
              <div style="font-size:10px; font-weight:700; color:#1A6B57; letter-spacing:0.6px; margin-bottom:8px;">STUDENT DETAILS</div>
              <div style="display:flex; justify-content:space-between; align-items:center; background:#EAF7F3; border:1px solid #BCE8DC; border-radius:6px; padding:10px 12px; margin-bottom:8px;">
                <div>
                  <div style="font-size:10px; color:#737D83; font-weight:700;">STUDENT NAME</div>
                  <div style="font-size:16px; font-weight:700; color:#202A32;">${escapeHtml(receipt.studentName)}</div>
                </div>
                <div style="text-align:right;">
                  <div style="font-size:10px; color:#1A6B57; font-weight:700;">STUDENT ID</div>
                  <div style="font-size:14px; font-weight:700; color:#1A6B57;">${escapeHtml(receipt.studentCode)}</div>
                </div>
              </div>
              <table style="width:100%; font-size:13px; border-collapse:collapse;">
                ${branchCell}
                <tr><td style="padding:6px 0; color:#737D83; width:34%;">Class</td><td style="font-weight:700;">${escapeHtml(receipt.className)}</td></tr>
                <tr><td style="padding:6px 0; color:#737D83;">Course</td><td style="font-weight:700;">${escapeHtml(receipt.courseName)}</td></tr>
                ${batchCell}
                ${ayCell}
              </table>
            </div>
            <table style="width:100%; margin-top:18px; border-collapse:collapse; font-size:13px;">
              <tr style="background:#238C73; color:#fff;"><th style="text-align:left; padding:10px;">Payment Details</th><th style="text-align:right; padding:10px;">Amount</th></tr>
              <tr><td style="padding:10px; border-bottom:1px solid #E3E6E2;">Total Course Fees</td><td style="text-align:right; padding:10px; border-bottom:1px solid #E3E6E2;">${escapeHtml(formatINR(totalCourseFees, true))}</td></tr>
              <tr><td style="padding:10px; border-bottom:1px solid #E3E6E2;">Previously Paid</td><td style="text-align:right; padding:10px; border-bottom:1px solid #E3E6E2;">${escapeHtml(formatINR(previouslyPaid, true))}</td></tr>
              <tr><td style="padding:10px; border-bottom:1px solid #E3E6E2;">Balance Before Payment</td><td style="text-align:right; padding:10px; border-bottom:1px solid #E3E6E2;">${escapeHtml(formatINR(previousBalance, true))}</td></tr>
              <tr><td style="padding:10px; border-bottom:1px solid #E3E6E2; font-weight:700; color:#1E8268;">Current Payment</td><td style="text-align:right; padding:10px; border-bottom:1px solid #E3E6E2; font-weight:700; color:#1E8268;">${escapeHtml(formatINR(amountPaidNum, true))}</td></tr>
              <tr style="background:#F7F8F6;"><td style="padding:10px; font-weight:700;">Remaining Balance</td><td style="text-align:right; padding:10px; font-weight:700;">${escapeHtml(formatINR(remainingBalance, true))}</td></tr>
            </table>
            ${receipt.amountInWords ? `<p style="margin-top:14px; background:#FFF8E6; border:1px solid #FDE09B; padding:10px 12px; font-size:12px;"><strong>Amount in Words:</strong> ${escapeHtml(receipt.amountInWords)}</p>` : ''}
            <div style="margin-top:18px; border:1px solid #E3E6E2; border-radius:8px; padding:12px 14px; font-size:12.5px;">
              <div style="font-size:10px; font-weight:700; color:#1A6B57; letter-spacing:0.6px; margin-bottom:8px;">PAYMENT REFERENCE</div>
              <div><strong>Payment Mode:</strong> ${escapeHtml(formatPaymentMethod(receipt.paymentMethod))}</div>
              <div style="margin-top:4px;"><strong>Reference ID:</strong> ${escapeHtml(receipt.transactionRef || '—')}</div>
              <div style="margin-top:4px;"><strong>Issued By:</strong> ${escapeHtml(receipt.issuedBy)}</div>
            </div>
            <div style="margin-top:36px; text-align:right; font-size:12px;">
              <span style="display:inline-block; border-top:1px solid #202A32; padding-top:6px; color:#202A32; font-weight:700;">${escapeHtml(settings?.authorizedSignatory || 'Authorized Signatory')}</span>
            </div>
          </body>
        </html>
      `;
      await Print.printAsync({ html });
    } catch (err) {
      Alert.alert('Print Error', err instanceof Error ? err.message : 'Unable to print receipt');
    } finally {
      setPrinting(false);
    }
  };

  const handleDownloadAndShare = async () => {
    try {
      setSharingPdf(true);
      const safeName = `Lakshya_Academy_Receipt_${receipt.receiptNumber.replace(/[/\\]/g, '-')}.pdf`;
      await downloadAndShareBackendFile({
        path: `/api/receipts/${receipt.id}/pdf`,
        filename: safeName,
        mimeType: 'application/pdf',
        dialogTitle: `Share Fee Receipt ${receipt.receiptNumber}`,
      });
    } catch (err) {
      Alert.alert('PDF Error', err instanceof Error ? err.message : 'Unable to download PDF receipt');
    } finally {
      setSharingPdf(false);
    }
  };

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Official Fee Receipt" subtitle="Verified Payment Record" showBack />

      <ScrollView contentContainerStyle={styles.body}>
        <EditorialCard accent="primary" style={styles.receiptPaper}>
          {/* 1. ACADEMY DETAILS */}
          <View style={styles.sectionBlockFirst}>
            <Text style={styles.sectionKicker}>ACADEMY DETAILS</Text>
            <View style={styles.brandHead}>
              <LakshyaLogo size={54} bordered borderRadius={8} padding={2} />
              <View style={{ flex: 1 }}>
                <Text style={styles.academyTitle}>{academyName.toUpperCase()}</Text>
                <Text style={styles.tagline}>{tagline.toUpperCase()}</Text>
                {receipt.branch?.name ? (
                  <Text style={styles.academyBranch}>{receipt.branch.name}</Text>
                ) : null}
                {branchAddress ? <Text style={styles.academySub}>{branchAddress}</Text> : null}
                {contactLine ? <Text style={styles.academySub}>{contactLine}</Text> : null}
              </View>
            </View>
          </View>

          <View style={styles.sectionDivider} />

          {/* 2. RECEIPT INFORMATION */}
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionKicker}>RECEIPT INFORMATION</Text>
              <StatusBadge label={statusInfo.label} />
            </View>
            <View style={styles.receiptBanner}>
              <View style={{ flex: 1 }}>
                <Text style={styles.receiptIdLabel}>RECEIPT ID</Text>
                <Text style={[styles.receiptNo, typography.tabular]} selectable>
                  {receipt.receiptNumber}
                </Text>
              </View>
              <View style={styles.receiptDateCol}>
                <Text style={styles.receiptIdLabel}>PAYMENT DATE</Text>
                <Text style={styles.receiptDateVal}>{formatDateTime(receipt.paymentDate)}</Text>
              </View>
            </View>
          </View>

          <View style={styles.sectionDivider} />

          {/* 3. STUDENT DETAILS */}
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionKicker}>STUDENT DETAILS</Text>

            <View style={styles.studentIdentityBox}>
              <View style={styles.studentNameBlock}>
                <Text style={styles.identityCaption}>STUDENT NAME</Text>
                <Text style={styles.studentNamePrimary}>{receipt.studentName}</Text>
              </View>
              <View style={styles.studentIdPill}>
                <Text style={styles.studentIdCaption}>STUDENT ID</Text>
                <Text style={[styles.studentIdValue, typography.tabular]} selectable>
                  {receipt.studentCode}
                </Text>
              </View>
            </View>

            <View style={styles.detailList}>
              {receipt.branch?.name ? (
                <MetaRow label="Branch" value={receipt.branch.name} />
              ) : null}
              {receipt.className ? <MetaRow label="Class" value={receipt.className} /> : null}
              {receipt.courseName ? <MetaRow label="Course" value={receipt.courseName} /> : null}
              {receipt.batchName ? <MetaRow label="Batch" value={receipt.batchName} /> : null}
              {academicYear ? <MetaRow label="Academic Year" value={academicYear} /> : null}
            </View>
          </View>

          <View style={styles.sectionDivider} />

          {/* 4. PAYMENT DETAILS */}
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionKicker}>PAYMENT DETAILS</Text>
            <View style={styles.table}>
              <TableRow label="Total Course Fees" value={formatINR(totalCourseFees, true)} />
              <TableRow label="Previously Paid" value={formatINR(previouslyPaid, true)} />
              <TableRow label="Balance Before Payment" value={formatINR(previousBalance, true)} />
              <TableRow
                label={statusInfo.label === 'REFUNDED' ? 'Refunded Amount' : 'Current Payment'}
                value={formatINR(Math.abs(amountPaidNum), true)}
                highlightColor={statusInfo.label === 'REFUNDED' ? colors.overdue : colors.paid}
                bold
              />
              <TableRow
                label="Remaining Balance"
                value={formatINR(remainingBalance, true)}
                bold
                last
              />
            </View>

            {receipt.amountInWords ? (
              <View style={styles.wordsBox}>
                <Text style={styles.wordsLabel}>AMOUNT IN WORDS</Text>
                <Text style={styles.wordsVal}>{receipt.amountInWords}</Text>
              </View>
            ) : null}
          </View>

          <View style={styles.sectionDivider} />

          {/* 5. PAYMENT REFERENCE */}
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionKicker}>PAYMENT REFERENCE</Text>
            <View style={styles.detailList}>
              <MetaRow label="Payment Mode" value={formatPaymentMethod(receipt.paymentMethod)} />
              <MetaRow label="Reference ID" value={receipt.transactionRef || '—'} selectable />
              <MetaRow label="Issued By" value={receipt.issuedBy} />
            </View>

            <View style={styles.signArea}>
              <View style={styles.sigBlock}>
                <View style={styles.sigLine} />
                <Text style={styles.sigLabel}>
                  {settings?.authorizedSignatory || 'Authorized Signatory'}
                </Text>
                <Text style={styles.sigSubLabel}>{academyName} — Accounts</Text>
              </View>
            </View>
          </View>

          {receiptQrDataUrl ? (
            <View style={[styles.qrRow, hasBalanceLink && styles.qrRowActive]}>
              <Image source={{ uri: receiptQrDataUrl }} style={styles.qrImg} resizeMode="contain" />
              <View style={styles.qrContent}>
                <Text style={styles.qrKicker}>
                  {hasBalanceLink ? 'PAY REMAINING BALANCE QR' : 'OFFICIAL RECEIPT VERIFICATION QR'}
                </Text>
                <Text style={styles.qrDesc}>
                  {hasBalanceLink
                    ? `Scan QR to pay remaining ${formatINR(remainingBalance)} securely via OTP & Razorpay.`
                    : `Scan to verify authenticity for Student ID ${receipt.studentCode}.`}
                </Text>
              </View>
            </View>
          ) : null}
        </EditorialCard>

        <View style={styles.actions}>
          {hasBalanceLink && paymentCommunication ? (
            <Button
              title="Share Balance Payment Link & QR"
              variant="accent"
              icon={<Ionicons name="qr-code-outline" size={18} color={colors.ink} />}
              onPress={() => {
                void Share.share({
                  message: paymentCommunication.communicationMessage,
                  title: `Fee Balance Link - ${receipt.studentCode}`,
                });
              }}
            />
          ) : null}
          <Button
            title="Download / Share PDF (WhatsApp)"
            icon={<Ionicons name="share-social-outline" size={18} color={colors.white} />}
            loading={sharingPdf}
            onPress={() => void handleDownloadAndShare()}
          />
          <Button
            title="Print Receipt"
            variant="secondary"
            icon={<Ionicons name="print-outline" size={18} color={colors.primaryDark} />}
            loading={printing}
            onPress={() => void handlePrint()}
          />
        </View>
      </ScrollView>
    </View>
  );
}

function MetaRow({
  label,
  value,
  selectable = false,
}: {
  label: string;
  value: string;
  selectable?: boolean;
}) {
  return (
    <View style={styles.metaRow}>
      <Text style={styles.metaLabel}>{label}</Text>
      <Text style={styles.metaVal} selectable={selectable}>
        {value}
      </Text>
    </View>
  );
}

function TableRow({
  label,
  value,
  highlightColor,
  bold,
  last,
}: {
  label: string;
  value: string;
  highlightColor?: string;
  bold?: boolean;
  last?: boolean;
}) {
  return (
    <View style={[styles.tRow, last && { borderBottomWidth: 0, backgroundColor: colors.surfaceAlt }]}>
      <Text style={[styles.tLabel, bold && { fontWeight: '700', color: colors.ink }]}>{label}</Text>
      <Text
        style={[
          styles.tVal,
          typography.tabular,
          bold && { fontWeight: '700' },
          highlightColor ? { color: highlightColor } : undefined,
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 36 },
  receiptPaper: { padding: spacing.base },
  sectionBlockFirst: { gap: 10 },
  sectionBlock: { gap: 10 },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionKicker: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.primaryDark,
    letterSpacing: 0.7,
  },
  sectionDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: 14,
  },
  brandHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  academyTitle: { fontSize: 15.5, fontWeight: '700', color: colors.ink },
  tagline: { fontSize: 9.5, fontWeight: '700', color: colors.accentDark, letterSpacing: 0.5, marginTop: 2 },
  academyBranch: { fontSize: 12, fontWeight: '600', color: colors.primaryDark, marginTop: 3 },
  academySub: { fontSize: 11.5, color: colors.slateMuted, marginTop: 2, lineHeight: 16 },
  receiptBanner: {
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.md,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  receiptIdLabel: { fontSize: 9.5, fontWeight: '700', color: colors.primaryDark, letterSpacing: 0.5 },
  receiptNo: { fontSize: 14.5, fontWeight: '700', color: colors.ink, marginTop: 2 },
  receiptDateCol: { alignItems: 'flex-end', flexShrink: 1 },
  receiptDateVal: { fontSize: 12, fontWeight: '600', color: colors.ink, marginTop: 2 },
  studentIdentityBox: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.md,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  studentNameBlock: { flex: 1, minWidth: 150 },
  identityCaption: { fontSize: 9.5, fontWeight: '700', color: colors.slateMuted, letterSpacing: 0.5 },
  studentNamePrimary: { fontSize: 16, fontWeight: '700', color: colors.ink, marginTop: 2 },
  studentIdPill: {
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignItems: 'flex-end',
  },
  studentIdCaption: { fontSize: 9, fontWeight: '700', color: colors.primaryDark, letterSpacing: 0.5 },
  studentIdValue: { fontSize: 12.5, fontWeight: '700', color: colors.primaryDark, marginTop: 1 },
  detailList: { gap: 8, paddingTop: 2 },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
  metaLabel: { fontSize: 12, color: colors.slateMuted, width: 106 },
  metaVal: {
    flex: 1,
    flexShrink: 1,
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.ink,
    textAlign: 'right',
    lineHeight: 18,
  },
  table: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  tRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 10,
  },
  tLabel: { flex: 1, fontSize: 13, color: colors.slate },
  tVal: { fontSize: 13.5, fontWeight: '600', color: colors.ink, textAlign: 'right' },
  wordsBox: {
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    borderRadius: radius.sm,
    padding: 10,
  },
  wordsLabel: { fontSize: 10, fontWeight: '700', color: colors.accentDark },
  wordsVal: { fontSize: 12.5, fontWeight: '600', color: colors.ink, marginTop: 2, lineHeight: 18 },
  signArea: {
    marginTop: 10,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
    alignItems: 'flex-end',
  },
  sigBlock: { alignItems: 'center', maxWidth: '80%' },
  sigLine: { width: 150, height: 1, backgroundColor: colors.ink, marginBottom: 6 },
  sigLabel: { fontSize: 12, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  sigSubLabel: { fontSize: 10.5, color: colors.slateMuted, marginTop: 2, textAlign: 'center' },
  qrRow: {
    marginTop: 16,
    padding: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  qrRowActive: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primaryBorder,
  },
  qrImg: { width: 76, height: 76, borderRadius: 6, backgroundColor: colors.white, flexShrink: 0 },
  qrContent: { flex: 1, flexShrink: 1 },
  qrKicker: { fontSize: 10.5, fontWeight: '700', color: colors.primaryDark, letterSpacing: 0.5 },
  qrDesc: { fontSize: 12, color: colors.slate, marginTop: 4, lineHeight: 17 },
  actions: { marginTop: 16, gap: 10 },
});
