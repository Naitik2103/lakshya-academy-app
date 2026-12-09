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
        <ScreenHeader title="Fee Receipt" showBack />
        <LoadingState message="Loading receipt…" />
      </View>
    );
  }

  if (query.isError || !query.data) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Fee Receipt" showBack />
        <ErrorState onRetry={() => void query.refetch()} />
      </View>
    );
  }

  const { receipt, settings, receiptQrDataUrl, paymentCommunication } = query.data;
  const academyName = settings?.academyName || 'Lakshya Academy';
  const totalCourseFees = Number(receipt.totalCourseFees ?? receipt.previousBalance);
  const previouslyPaid = Number(
    receipt.previouslyPaid ?? Math.max(0, totalCourseFees - Number(receipt.previousBalance))
  );
  const hasBalanceLink = Number(receipt.remainingBalance) > 0 && Boolean(paymentCommunication);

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

      const html = `
        <html>
          <body style="font-family: Helvetica, Arial, sans-serif; padding: 32px; color: #202A32;">
            <div style="border-top: 6px solid #238C73; padding-top: 16px; display: flex; justify-content: space-between;">
              <div>
                <h1 style="margin:0; color:#1A6B57; font-size:20px;">${academyName}</h1>
                <p style="margin:3px 0; color:#B87400; font-size:10px; font-weight:700;">HERE WE CREATE AWAKENED MINDS</p>
                <p style="margin:4px 0; color:#737D83; font-size:12px;">${receipt.branch?.name || ''} • ${receipt.branch?.address || settings?.address || ''}</p>
                <p style="margin:2px 0; color:#737D83; font-size:12px;">${receipt.branch?.phone || settings?.phone || ''} • ${receipt.branch?.email || settings?.email || ''}</p>
              </div>
              <div style="background:#EAF7F3; border: 1px solid #BCE8DC; padding:12px 16px; border-radius:6px; text-align:right;">
                <div style="font-size:10px; font-weight:700; color:#1A6B57;">FEE PAYMENT RECEIPT</div>
                <div style="font-size:16px; font-weight:700; color:#202A32; margin-top:4px;">${receipt.receiptNumber}</div>
                <div style="font-size:11px; color:#475258; margin-top:2px;">${formatDateTime(receipt.paymentDate)}</div>
              </div>
            </div>
            <hr style="margin: 20px 0; border: 1px solid #E3E6E2;" />
            <table style="width:100%; font-size:13px; border-collapse:collapse;">
              <tr><td style="padding:6px 0; color:#737D83;">Student Name</td><td style="font-weight:700;">${receipt.studentName}</td><td style="color:#737D83;">Student ID</td><td style="font-weight:700;">${receipt.studentCode}</td></tr>
              <tr><td style="padding:6px 0; color:#737D83;">Course</td><td style="font-weight:700;">${receipt.courseName}</td><td style="color:#737D83;">Batch</td><td style="font-weight:700;">${receipt.batchName || receipt.className}</td></tr>
              <tr><td style="padding:6px 0; color:#737D83;">Payment Method</td><td style="font-weight:700;">${formatPaymentMethod(receipt.paymentMethod)}</td><td style="color:#737D83;">Reference ID</td><td style="font-weight:700;">${receipt.transactionRef || '—'}</td></tr>
            </table>
            <table style="width:100%; margin-top:20px; border-collapse:collapse; font-size:13px;">
              <tr style="background:#238C73; color:#fff;"><th style="text-align:left; padding:10px;">Description</th><th style="text-align:right; padding:10px;">Amount</th></tr>
              <tr><td style="padding:10px; border-bottom:1px solid #E3E6E2;">Total Course Fees</td><td style="text-align:right; padding:10px; border-bottom:1px solid #E3E6E2;">${formatINR(totalCourseFees, true)}</td></tr>
              <tr><td style="padding:10px; border-bottom:1px solid #E3E6E2;">Previously Paid</td><td style="text-align:right; padding:10px; border-bottom:1px solid #E3E6E2;">${formatINR(previouslyPaid, true)}</td></tr>
              <tr><td style="padding:10px; border-bottom:1px solid #E3E6E2; font-weight:700; color:#1E8268;">Current Payment</td><td style="text-align:right; padding:10px; border-bottom:1px solid #E3E6E2; font-weight:700; color:#1E8268;">${formatINR(receipt.amountPaid, true)}</td></tr>
              <tr style="background:#F7F8F6;"><td style="padding:10px; font-weight:700;">Remaining Balance</td><td style="text-align:right; padding:10px; font-weight:700;">${formatINR(receipt.remainingBalance, true)}</td></tr>
            </table>
            <p style="margin-top:16px; background:#FFF8E6; border:1px solid #FDE09B; padding:10px 12px; font-size:12px;"><strong>Amount in Words:</strong> ${receipt.amountInWords || ''}</p>
            <div style="margin-top:52px; display:flex; justify-content:space-between; font-size:12px; color:#737D83;">
              <span>Issued by: ${receipt.issuedBy}</span>
              <span style="border-top:1px solid #202A32; padding-top:6px; color:#202A32; font-weight:700;">${settings?.authorizedSignatory || 'Authorized Signatory'}</span>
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
      <ScreenHeader title="Official Receipt" subtitle={receipt.receiptNumber} showBack />

      <ScrollView contentContainerStyle={styles.body}>
        <EditorialCard accent="primary" style={styles.receiptPaper}>
          <View style={styles.brandHead}>
            <LakshyaLogo size={52} bordered borderRadius={8} padding={2} />
            <View style={{ flex: 1 }}>
              <Text style={styles.academyTitle}>{academyName.toUpperCase()}</Text>
              <Text style={styles.academySub}>
                {receipt.branch?.name || ''} • {receipt.branch?.phone || settings?.phone || ''}
              </Text>
              <Text style={styles.academySub}>{receipt.branch?.address || settings?.address || ''}</Text>
            </View>
          </View>

          <View style={styles.badgeBox}>
            <Text style={styles.badgeOver}>OFFICIAL FEE RECEIPT</Text>
            <Text style={styles.receiptNo}>{receipt.receiptNumber}</Text>
          </View>

          <View style={styles.metaGrid}>
            <MetaRow label="Student Name" value={receipt.studentName} />
            <MetaRow label="Student ID" value={receipt.studentCode} />
            <MetaRow label="Batch & Course" value={`${receipt.batchName || receipt.className} • ${receipt.courseName}`} />
            <MetaRow label="Payment Date" value={formatDateTime(receipt.paymentDate)} />
            <MetaRow label="Payment Mode" value={formatPaymentMethod(receipt.paymentMethod)} />
            <MetaRow label="Reference ID" value={receipt.transactionRef || '—'} />
          </View>

          <View style={styles.table}>
            <TableRow label="Total Course Fees" value={formatINR(totalCourseFees, true)} />
            <TableRow label="Previously Paid" value={formatINR(previouslyPaid, true)} />
            <TableRow
              label="Current Payment"
              value={formatINR(receipt.amountPaid, true)}
              highlightColor={colors.paid}
              bold
            />
            <TableRow
              label="Remaining Balance"
              value={formatINR(receipt.remainingBalance, true)}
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

          <View style={styles.signRow}>
            <Text style={styles.issuedBy}>Issued by: {receipt.issuedBy}</Text>
            <View style={styles.sigBlock}>
              <View style={styles.sigLine} />
              <Text style={styles.sigLabel}>
                {settings?.authorizedSignatory || 'Authorized Signatory'}
              </Text>
            </View>
          </View>

          {receiptQrDataUrl ? (
            <View style={[styles.qrRow, hasBalanceLink && styles.qrRowActive]}>
              <Image source={{ uri: receiptQrDataUrl }} style={styles.qrImg} />
              <View style={{ flex: 1 }}>
                <Text style={styles.qrKicker}>
                  {hasBalanceLink ? 'PAY REMAINING BALANCE QR' : 'OFFICIAL RECEIPT VERIFICATION QR'}
                </Text>
                <Text style={styles.qrDesc}>
                  {hasBalanceLink
                    ? `Scan QR to pay remaining ${formatINR(receipt.remainingBalance)} securely via OTP & Razorpay.`
                    : `Scan to verify receipt ${receipt.receiptNumber} (${receipt.studentCode}).`}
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

function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metaRow}>
      <Text style={styles.metaLabel}>{label}</Text>
      <Text style={styles.metaVal}>{value}</Text>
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
  brandHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  academyTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  academySub: { fontSize: 11.5, color: colors.slateMuted, marginTop: 1 },
  badgeBox: {
    marginTop: 14,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.md,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  badgeOver: { fontSize: 11, fontWeight: '700', color: colors.primaryDark },
  receiptNo: { fontSize: 14, fontWeight: '700', color: colors.ink },
  metaGrid: { marginTop: 14, gap: 6 },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  metaLabel: { fontSize: 12, color: colors.slateMuted, width: 105 },
  metaVal: { flex: 1, fontSize: 12.5, fontWeight: '600', color: colors.ink, textAlign: 'right' },
  table: {
    marginTop: 16,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  tRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  tLabel: { fontSize: 13, color: colors.slate },
  tVal: { fontSize: 13.5, fontWeight: '600', color: colors.ink },
  wordsBox: {
    marginTop: 12,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    borderRadius: radius.sm,
    padding: 10,
  },
  wordsLabel: { fontSize: 10, fontWeight: '700', color: colors.accentDark },
  wordsVal: { fontSize: 12.5, fontWeight: '600', color: colors.ink, marginTop: 2 },
  signRow: {
    marginTop: 24,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
  },
  issuedBy: { fontSize: 11.5, color: colors.slateMuted },
  sigBlock: { alignItems: 'center' },
  sigLine: { width: 130, height: 1, backgroundColor: colors.ink, marginBottom: 4 },
  sigLabel: { fontSize: 11.5, fontWeight: '600', color: colors.ink },
  qrRow: {
    marginTop: 18,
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
  qrImg: { width: 72, height: 72, borderRadius: 6, backgroundColor: colors.white },
  qrKicker: { fontSize: 10.5, fontWeight: '700', color: colors.primaryDark, letterSpacing: 0.5 },
  qrDesc: { fontSize: 12, color: colors.slate, marginTop: 3, lineHeight: 17 },
  actions: { marginTop: 16, gap: 10 },
});
