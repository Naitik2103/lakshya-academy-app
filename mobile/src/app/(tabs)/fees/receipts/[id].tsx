import React, { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import * as Print from 'expo-print';
import { useLocalSearchParams } from 'expo-router';
import { Alert, Image, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { API_BASE_URL, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { LakshyaLogo } from '@/components/ui/LakshyaLogo';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { AcademySettingsData, ReceiptItem } from '@/types/api';
import { downloadAndShareBackendFile, downloadBackendFileToCache } from '@/utils/files';
import { formatDateTime, formatINR, formatPaymentMethod, formatStudentType } from '@/utils/format';
import { formatStudentReference } from '@/utils/studentReference';

interface ReceiptDetailResponse {
  receipt: ReceiptItem;
  settings: AcademySettingsData['settings'];
}

const FOUNDER_SIGNATURE = require('../../../../../assets/branding/founder-signature.png');
const OFFICIAL_RECEIPT_EMAIL = 'lakshyaacademyonline12@gmail.com';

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

  const { receipt, settings } = query.data;
  const academyName = settings?.academyName || 'Lakshya Academy';
  const tagline = settings?.tagline || 'HERE WE CREATE AWAKENED MINDS';
  const gstDisplay = settings?.gstNumber?.trim()
    ? `GSTIN: ${settings.gstNumber.trim().toUpperCase()}`
    : 'GSTIN: Not Configured';
  const branchAddress = [receipt.branch?.address || settings?.address, receipt.branch?.city]
    .filter(Boolean)
    .join(', ');
  const phoneDisplay = (receipt.branch?.phone || settings?.phone || '').trim();
  const emailDisplay = `Email: ${OFFICIAL_RECEIPT_EMAIL}`;

  const totalCourseFees = Number(receipt.totalCourseFees ?? receipt.previousBalance);
  const previouslyPaid = Number(
    receipt.previouslyPaid ?? Math.max(0, totalCourseFees - Number(receipt.previousBalance))
  );
  const amountPaidNum = Number(receipt.amountPaid);
  const remainingBalance = Number(receipt.remainingBalance);
  const academicYear =
    receipt.feePayment?.feeAssignment?.academicYear?.name ||
    receipt.student?.academicYear?.name ||
    null;
  const statusInfo = resolveReceiptStatusLabel(receipt);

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
      const rawSigRef =
        typeof FOUNDER_SIGNATURE === 'string'
          ? FOUNDER_SIGNATURE
          : typeof FOUNDER_SIGNATURE === 'object' &&
            FOUNDER_SIGNATURE !== null &&
            'uri' in FOUNDER_SIGNATURE &&
            typeof (FOUNDER_SIGNATURE as { uri?: unknown }).uri === 'string'
          ? (FOUNDER_SIGNATURE as { uri: string }).uri
          : Image.resolveAssetSource?.(FOUNDER_SIGNATURE)?.uri ||
            `${API_BASE_URL}/branding/founder-signature.png`;
      const resolvedUrl =
        rawSigRef.startsWith('http') || rawSigRef.startsWith('data:')
          ? rawSigRef
          : typeof window !== 'undefined' && window.location?.origin
          ? new URL(rawSigRef, window.location.origin).href
          : `${API_BASE_URL}/branding/founder-signature.png`;
      let sigSrc = resolvedUrl;
      if (!resolvedUrl.startsWith('data:') && typeof fetch === 'function' && typeof FileReader !== 'undefined') {
        try {
          const resp = await fetch(resolvedUrl);
          if (resp.ok) {
            const blob = await resp.blob();
            sigSrc = await new Promise<string>((resolve) => {
              const reader = new FileReader();
              reader.onloadend = () =>
                resolve(typeof reader.result === 'string' ? reader.result : resolvedUrl);
              reader.onerror = () => resolve(resolvedUrl);
              reader.readAsDataURL(blob);
            });
          }
        } catch {
          // Keep resolvedUrl fallback if fetch/FileReader fails
        }
      }
      const receiverSignatureBlock = `<div style="text-align:center; min-width:190px;">
        <div style="height:42px;"></div>
        <div style="border-top:1px solid #CFD5D1; padding-top:5px;">
          <div style="color:#202A32; font-size:12.5px; font-weight:700;">Receiver's / Payer's Signature</div>
        </div>
      </div>`;

      const html = `
        <html>
          <body style="font-family: Helvetica, Arial, sans-serif; padding: 28px; color: #202A32;">
            <div style="border-top: 6px solid #238C73; padding-top: 16px; display: flex; justify-content: space-between; gap: 16px;">
              <div style="flex: 1; min-width: 220px;">
                <div style="font-size:10px; font-weight:700; color:#1A6B57; letter-spacing:0.6px;">ACADEMY DETAILS</div>
                <h1 style="margin:4px 0 0; color:#1A6B57; font-size:20px;">${escapeHtml(academyName)}</h1>
                <p style="margin:3px 0 6px; color:#B87400; font-size:10px; font-weight:700;">${escapeHtml(tagline)}</p>
                ${branchAddress ? `<p style="margin:2px 0; color:#475258; font-size:12px;">${escapeHtml(branchAddress)}</p>` : ''}
                ${phoneDisplay ? `<p style="margin:2px 0; color:#737D83; font-size:12px;">Phone: ${escapeHtml(phoneDisplay)}</p>` : ''}
                <p style="margin:2px 0; color:#737D83; font-size:12px; white-space:nowrap;">${escapeHtml(emailDisplay)}</p>
                <p style="margin:3px 0 0; color:#202A32; font-size:12px; font-weight:700;">${escapeHtml(gstDisplay)}</p>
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
                  <div style="font-size:10px; color:#1A6B57; font-weight:700;">STUDENT REFERENCE</div>
                  <div style="font-size:14px; font-weight:700; color:#1A6B57;">${escapeHtml(
                    receipt.studentReference ||
                      formatStudentReference({
                        batchCode: receipt.student?.batch?.code,
                        batchName: receipt.student?.batch?.name ?? receipt.batchName,
                        branchName: receipt.student?.branch?.name ?? receipt.branch?.name,
                        rollNumber: receipt.student?.rollNumber,
                        studentCode: receipt.studentCode,
                      })
                  )}</div>
                </div>
              </div>
              <table style="width:100%; font-size:13px; border-collapse:collapse;">
                ${receipt.student?.rollNumber ? `<tr><td style="padding:6px 0; color:#737D83; width:34%;">Roll Number</td><td style="font-weight:700;">${escapeHtml(receipt.student.rollNumber)}</td></tr>` : ''}
                ${branchCell}
                <tr><td style="padding:6px 0; color:#737D83; width:34%;">Class</td><td style="font-weight:700;">${escapeHtml(receipt.className)}</td></tr>
                <tr><td style="padding:6px 0; color:#737D83;">Course</td><td style="font-weight:700;">${escapeHtml(receipt.courseName)}</td></tr>
                ${batchCell}
                ${receipt.student?.studentType ? `<tr><td style="padding:6px 0; color:#737D83;">Student Type</td><td style="font-weight:700;">${escapeHtml(formatStudentType(receipt.student.studentType))}</td></tr>` : ''}
                ${ayCell}
              </table>
            </div>
            <table style="width:100%; margin-top:18px; border-collapse:collapse; font-size:13px;">
              <tr style="background:#238C73; color:#fff;"><th style="text-align:left; padding:10px;">Payment Details</th><th style="text-align:right; padding:10px;">Amount</th></tr>
              <tr><td style="padding:10px; border-bottom:1px solid #E3E6E2;">Total Course Fees (Net Payable)</td><td style="text-align:right; padding:10px; border-bottom:1px solid #E3E6E2;">${escapeHtml(formatINR(totalCourseFees, true))}</td></tr>
              <tr><td style="padding:10px; border-bottom:1px solid #E3E6E2;">Previously Paid</td><td style="text-align:right; padding:10px; border-bottom:1px solid #E3E6E2;">${escapeHtml(formatINR(previouslyPaid, true))}</td></tr>
              <tr><td style="padding:10px; border-bottom:1px solid #E3E6E2; font-weight:700; color:#1E8268;">${statusInfo.label === 'REFUNDED' ? 'Refunded Amount' : 'Current Payment'}</td><td style="text-align:right; padding:10px; border-bottom:1px solid #E3E6E2; font-weight:700; color:#1E8268;">${escapeHtml(formatINR(Math.abs(amountPaidNum), true))}</td></tr>
              <tr style="background:#F7F8F6;"><td style="padding:10px; font-weight:700;">Remaining Balance</td><td style="text-align:right; padding:10px; font-weight:700;">${escapeHtml(formatINR(remainingBalance, true))}</td></tr>
            </table>
            ${receipt.amountInWords ? `<p style="margin-top:14px; background:#FFF8E6; border:1px solid #FDE09B; padding:10px 12px; font-size:12px;"><strong>Amount in Words:</strong> ${escapeHtml(receipt.amountInWords)}</p>` : ''}
            <div style="margin-top:18px; border:1px solid #E3E6E2; border-radius:8px; padding:12px 14px; font-size:12.5px;">
              <div style="font-size:10px; font-weight:700; color:#1A6B57; letter-spacing:0.6px; margin-bottom:8px;">PAYMENT REFERENCE</div>
              <div><strong>Payment Mode:</strong> ${escapeHtml(formatPaymentMethod(receipt.paymentMethod))}</div>
              <div style="margin-top:4px;"><strong>Reference ID:</strong> ${escapeHtml(receipt.transactionRef || '—')}</div>
              <div style="margin-top:4px;"><strong>Issued By:</strong> ${escapeHtml(receipt.issuedBy)}</div>
            </div>
            <div style="margin-top:24px; display:flex; justify-content:space-between; align-items:flex-start; gap:18px;">
              ${receiverSignatureBlock}
              <div style="text-align:center; min-width:190px;">
                <div style="height:42px; display:flex; align-items:flex-end; justify-content:center; padding-bottom:4px;">
                  <img src="${escapeHtml(sigSrc)}" alt="Founder Signature" style="width:140px; height:auto; max-height:38px; object-fit:contain; display:block;" />
                </div>
                <div style="border-top:1px solid #CFD5D1; padding-top:5px;">
                  <div style="color:#202A32; font-size:12.5px; font-weight:700;">Jignesh Chaudhari</div>
                  <div style="color:#737D83; font-size:11px; margin-top:2px;">Founder, Lakshya Academy</div>
                </div>
              </div>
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
              <View style={styles.brandTextCol}>
                <Text style={styles.academyTitle}>{academyName.toUpperCase()}</Text>
                <Text style={styles.tagline}>{tagline.toUpperCase()}</Text>
                {receipt.branch?.name ? (
                  <Text style={styles.academyBranch}>{receipt.branch.name}</Text>
                ) : null}
                {branchAddress ? <Text style={styles.academySub}>{branchAddress}</Text> : null}
                {phoneDisplay ? (
                  <Text style={styles.academySub}>Phone: {phoneDisplay}</Text>
                ) : null}
                <Text
                  style={styles.academyEmail}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.82}
                >
                  {emailDisplay}
                </Text>
                <Text style={[styles.academySub, { fontWeight: '700', color: colors.ink }]}>{gstDisplay}</Text>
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
                <Text style={styles.studentIdCaption}>STUDENT REFERENCE</Text>
                <Text style={[styles.studentIdValue, typography.tabular]} selectable>
                  {receipt.studentReference ||
                    formatStudentReference({
                      batchCode: receipt.student?.batch?.code,
                      batchName: receipt.student?.batch?.name ?? receipt.batchName,
                      branchName: receipt.student?.branch?.name ?? receipt.branch?.name,
                      rollNumber: receipt.student?.rollNumber,
                      studentCode: receipt.studentCode,
                    })}
                </Text>
              </View>
            </View>

            <View style={styles.detailList}>
              {receipt.student?.rollNumber ? (
                <MetaRow label="Roll Number" value={receipt.student.rollNumber} />
              ) : null}
              {receipt.branch?.name ? (
                <MetaRow label="Branch" value={receipt.branch.name} />
              ) : null}
              {receipt.className ? <MetaRow label="Class" value={receipt.className} /> : null}
              {receipt.courseName ? <MetaRow label="Course" value={receipt.courseName} /> : null}
              {receipt.batchName ? <MetaRow label="Batch" value={receipt.batchName} /> : null}
              {receipt.student?.studentType ? (
                <MetaRow label="Student Type" value={formatStudentType(receipt.student.studentType)} />
              ) : null}
              {academicYear ? <MetaRow label="Academic Year" value={academicYear} /> : null}
            </View>
          </View>

          <View style={styles.sectionDivider} />

          {/* 4. PAYMENT DETAILS */}
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionKicker}>PAYMENT DETAILS</Text>
            <View style={styles.table}>
              <TableRow label="Total Course Fees (Net Payable)" value={formatINR(totalCourseFees, true)} />
              <TableRow label="Previously Paid" value={formatINR(previouslyPaid, true)} />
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
          </View>

          <View style={styles.signArea}>
            <View style={styles.sigBlock}>
              <View style={styles.sigBlankBox} />
              <View style={styles.sigLine} />
              <Text style={styles.sigLabel}>Receiver&apos;s / Payer&apos;s Signature</Text>
            </View>
            <View style={styles.sigBlock}>
              <View style={styles.sigImageBox}>
                <Image
                  source={FOUNDER_SIGNATURE}
                  style={styles.sigImage}
                  resizeMode="contain"
                  accessibilityLabel="Signature of Jignesh Chaudhari, Founder, Lakshya Academy"
                />
              </View>
              <View style={styles.sigLine} />
              <Text style={styles.sigLabel}>Jignesh Chaudhari</Text>
              <Text style={styles.sigSubLabel}>Founder, Lakshya Academy</Text>
            </View>
          </View>
        </EditorialCard>

        <View style={styles.actions}>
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
  brandHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  brandTextCol: { flex: 1, minWidth: 0 },
  academyTitle: { fontSize: 15.5, fontWeight: '700', color: colors.ink },
  tagline: { fontSize: 9.5, fontWeight: '700', color: colors.accentDark, letterSpacing: 0.5, marginTop: 2 },
  academyBranch: { fontSize: 12, fontWeight: '600', color: colors.primaryDark, marginTop: 3 },
  academySub: { fontSize: 11.5, color: colors.slateMuted, marginTop: 2, lineHeight: 16 },
  academyEmail: { fontSize: 11.5, color: colors.slateMuted, marginTop: 2, lineHeight: 16 },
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
    marginTop: 18,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 14,
    width: '100%',
  },
  sigBlock: {
    flex: 1,
    alignItems: 'center',
    maxWidth: 176,
    overflow: 'hidden',
  },
  sigBlankBox: {
    width: '100%',
    height: 44,
    marginBottom: 4,
  },
  sigImageBox: {
    width: '100%',
    maxWidth: 164,
    height: 44,
    maxHeight: 48,
    alignItems: 'center',
    justifyContent: 'flex-end',
    overflow: 'hidden',
    marginBottom: 4,
  },
  sigImage: {
    width: 156,
    height: 36,
    maxWidth: '100%',
    maxHeight: 44,
  },
  sigLine: {
    width: '100%',
    maxWidth: 164,
    height: 1,
    backgroundColor: colors.borderStrong,
    marginBottom: 6,
  },
  sigLabel: { fontSize: 12, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  sigSubLabel: { fontSize: 10.5, color: colors.slateMuted, marginTop: 2, textAlign: 'center' },
  qrKicker: { fontSize: 10.5, fontWeight: '700', color: colors.primaryDark, letterSpacing: 0.5 },
  qrDesc: { fontSize: 12, color: colors.slate, marginTop: 4, lineHeight: 17 },
  actions: { marginTop: 16, gap: 10 },
});
