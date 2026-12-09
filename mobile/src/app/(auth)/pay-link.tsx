import React, { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { FormField } from '@/components/ui/FormField';
import { LakshyaLogo } from '@/components/ui/LakshyaLogo';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { RazorpayOrderResponse, ReceiptItem } from '@/types/api';
import { downloadAndShareBackendFile } from '@/utils/files';
import { formatINR } from '@/utils/format';

interface PortalSnapshot {
  linkId: string;
  allowPartial: boolean;
  suggestedAmount: number | null;
  student: {
    id: string;
    studentCode: string;
    fullName: string;
    batchName: string;
    courseName: string;
    academicYear: string;
  };
  assignment: {
    id: string;
    title: string;
    totalPayable: number;
    paidAmount: number;
    remainingAmount: number;
    status: string;
  };
  recentReceipts: ReceiptItem[];
}

function extractToken(raw: string): string {
  const trimmed = raw.trim();
  const match = /\/pay\/([^/?#]+)/i.exec(trimmed);
  return match ? decodeURIComponent(match[1]) : trimmed;
}

export default function OtpPaymentLinkScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ token?: string }>();

  const [rawLinkInput, setRawLinkInput] = useState(params.token || '');
  const [identifier, setIdentifier] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSentInfo, setOtpSentInfo] = useState<string | null>(null);
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [sessionToken, setSessionToken] = useState('');
  const [portal, setPortal] = useState<PortalSnapshot | null>(null);

  const [payAmount, setPayAmount] = useState('');
  const [preferredMethod, setPreferredMethod] = useState<'UPI' | 'UPI_QR' | 'CARD' | 'NETBANKING'>('UPI');
  const [activeOrder, setActiveOrder] = useState<RazorpayOrderResponse | null>(null);
  const [verifiedReceipt, setVerifiedReceipt] = useState<ReceiptItem | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ tone: 'ok' | 'err' | 'warn'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const linkToken = extractToken(rawLinkInput);

  const handleRequestOtp = async () => {
    if (!linkToken || !identifier.trim()) {
      setStatusMessage({ tone: 'err', text: 'Enter both your Payment Link token and Student ID or Mobile/Email.' });
      return;
    }
    try {
      setBusy(true);
      setStatusMessage(null);
      const res = await apiRequest<{
        sent: boolean;
        maskedTarget: string;
        devOtpPreview?: string;
      }>(`/api/payment-links/public/${encodeURIComponent(linkToken)}/request-otp`, {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({ identifier: identifier.trim() }),
      });
      setOtpSentInfo(`OTP sent for ${res.maskedTarget}`);
      setDevOtpHint(res.devOtpPreview || null);
      setStatusMessage({
        tone: 'warn',
        text: res.devOtpPreview
          ? `Verification OTP generated (Demo preview: ${res.devOtpPreview}). Enter below to unlock your fee ledger.`
          : `6-digit verification OTP sent to ${res.maskedTarget}.`,
      });
    } catch (err) {
      setStatusMessage({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to verify payment link details.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!/^\d{6}$/.test(otp.trim())) {
      setStatusMessage({ tone: 'err', text: 'Enter a valid 6-digit OTP.' });
      return;
    }
    try {
      setBusy(true);
      setStatusMessage(null);
      const res = await apiRequest<{ paymentSessionToken: string; portal: PortalSnapshot }>(
        `/api/payment-links/public/${encodeURIComponent(linkToken)}/verify-otp`,
        {
          method: 'POST',
          skipAuth: true,
          body: JSON.stringify({ otp: otp.trim() }),
        }
      );
      setSessionToken(res.paymentSessionToken);
      setPortal(res.portal);
      setPayAmount(
        String(
          res.portal.suggestedAmount && res.portal.suggestedAmount <= res.portal.assignment.remainingAmount
            ? res.portal.suggestedAmount
            : res.portal.assignment.remainingAmount
        )
      );
    } catch (err) {
      setStatusMessage({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Invalid or expired OTP.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateOrder = async () => {
    if (!portal || !sessionToken) return;
    const numericAmt = Number(payAmount);
    if (!numericAmt || numericAmt <= 0 || numericAmt > portal.assignment.remainingAmount) {
      setStatusMessage({
        tone: 'err',
        text: `Enter an amount between INR 1 and ${formatINR(portal.assignment.remainingAmount)}.`,
      });
      return;
    }
    try {
      setBusy(true);
      setStatusMessage(null);
      const isFull = Math.abs(numericAmt - portal.assignment.remainingAmount) < 0.01;
      const order = await apiRequest<RazorpayOrderResponse>(
        `/api/payment-links/public/${encodeURIComponent(linkToken)}/order`,
        {
          method: 'POST',
          skipAuth: true,
          headers: { Authorization: `Bearer ${sessionToken}` },
          body: JSON.stringify({
            paymentOption: isFull ? 'FULL' : 'PARTIAL',
            amount: numericAmt,
            preferredMethod,
          }),
        }
      );
      setActiveOrder(order);
    } catch (err) {
      setStatusMessage({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to initiate Razorpay order.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleVerifySandboxSuccess = async () => {
    if (!activeOrder?.testSimulation || !sessionToken) return;
    try {
      setBusy(true);
      const res = await apiRequest<{
        receipt: ReceiptItem;
        assignment: PortalSnapshot['assignment'];
      }>(`/api/payment-links/public/${encodeURIComponent(linkToken)}/verify`, {
        method: 'POST',
        skipAuth: true,
        headers: { Authorization: `Bearer ${sessionToken}` },
        body: JSON.stringify({
          orderId: activeOrder.orderId,
          paymentId: activeOrder.testSimulation.simulatedPaymentId,
          signature: activeOrder.testSimulation.simulatedSignature,
          methodDetail: preferredMethod,
        }),
      });
      setVerifiedReceipt(res.receipt);
      setActiveOrder(null);
      setStatusMessage({
        tone: 'ok',
        text: `Payment verified! Receipt ${res.receipt.receiptNumber} issued.`,
      });
      if (portal && res.assignment) {
        setPortal({
          ...portal,
          assignment: {
            ...portal.assignment,
            paidAmount: Number(res.assignment.paidAmount),
            remainingAmount: Number(res.assignment.remainingAmount),
            status: res.assignment.status,
          },
        });
      }
    } catch (err) {
      setStatusMessage({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Payment verification failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPdf = async (receipt: ReceiptItem) => {
    try {
      setBusy(true);
      const safeName = `Lakshya_Academy_Receipt_${receipt.receiptNumber.replace(/[/\\]/g, '-')}.pdf`;
      await downloadAndShareBackendFile({
        path: `/api/payment-links/public/${encodeURIComponent(linkToken)}/receipts/${receipt.id}/pdf`,
        filename: safeName,
        mimeType: 'application/pdf',
        dialogTitle: `Official Fee Receipt (${receipt.receiptNumber})`,
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
    } catch (err) {
      Alert.alert('Download Error', err instanceof Error ? err.message : 'Unable to download receipt PDF');
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        contentContainerStyle={[
          styles.body,
          { paddingTop: Math.max(insets.top, 16) + 12, paddingBottom: Math.max(insets.bottom, 20) },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(auth)/login'))}
          style={styles.backRow}
        >
          <Ionicons name="arrow-back" size={18} color={colors.primaryDark} />
          <Text style={styles.backText}>{router.canGoBack() ? 'Close Payment Portal' : 'Sign In'}</Text>
        </Pressable>

        <EditorialCard accent="primary" style={styles.card}>
          <View style={styles.headRow}>
            <LakshyaLogo size={46} bordered borderRadius={10} padding={2} />
            <View style={{ flex: 1 }}>
              <Text style={styles.kicker}>LAKSHYA ACADEMY • DIRECT FEE PAYMENT</Text>
              <Text style={typography.h2}>OTP-Verified Payment Portal</Text>
            </View>
          </View>
          <Text style={styles.subText}>
            Student & parent fee details stay private behind one-time OTP identity verification.
          </Text>
        </EditorialCard>

        {statusMessage ? (
          <View
            style={[
              styles.banner,
              statusMessage.tone === 'ok'
                ? styles.bannerOk
                : statusMessage.tone === 'err'
                ? styles.bannerErr
                : styles.bannerWarn,
            ]}
          >
            <Text style={styles.bannerText}>{statusMessage.text}</Text>
          </View>
        ) : null}

        {!portal ? (
          <EditorialCard style={styles.card}>
            <FormField
              label="Payment Link or Token"
              required
              placeholder="Paste /pay/... link or token"
              value={rawLinkInput}
              onChangeText={setRawLinkInput}
              autoCapitalize="none"
            />
            <FormField
              label="Student ID or Registered Mobile / Email"
              required
              placeholder="e.g. LA-TEST-0001 or 9999900001"
              value={identifier}
              onChangeText={setIdentifier}
              autoCapitalize="none"
            />
            <Button title="Request 6-Digit OTP" loading={busy} onPress={handleRequestOtp} />

            {otpSentInfo ? (
              <View style={{ marginTop: 14 }}>
                <FormField
                  label="Enter Verification OTP"
                  required
                  keyboardType="numeric"
                  placeholder={devOtpHint ? `Enter ${devOtpHint}` : '6-digit code'}
                  value={otp}
                  onChangeText={setOtp}
                />
                <Button title="Verify OTP & Load Fee Ledger" loading={busy} onPress={handleVerifyOtp} />
              </View>
            ) : null}
          </EditorialCard>
        ) : (
          <>
            <EditorialCard accent="primary" style={styles.card}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
                  <Text style={typography.h2}>{portal.student.fullName}</Text>
                  <Text style={styles.subText}>
                    {portal.student.studentCode} • {portal.student.batchName} • AY {portal.student.academicYear}
                  </Text>
                </View>
                <StatusBadge label={portal.assignment.status} />
              </View>

              <View style={styles.summaryGrid}>
                <View style={styles.sumCell}>
                  <Text style={styles.sumLbl}>Total Fees</Text>
                  <Text style={[styles.sumVal, typography.tabular]}>
                    {formatINR(portal.assignment.totalPayable)}
                  </Text>
                </View>
                <View style={styles.sumCell}>
                  <Text style={styles.sumLbl}>Paid</Text>
                  <Text style={[styles.sumVal, typography.tabular, { color: colors.paid }]}>
                    {formatINR(portal.assignment.paidAmount)}
                  </Text>
                </View>
                <View style={styles.sumCell}>
                  <Text style={styles.sumLbl}>Pending</Text>
                  <Text style={[styles.sumVal, typography.tabular, { color: colors.overdue }]}>
                    {formatINR(portal.assignment.remainingAmount)}
                  </Text>
                </View>
              </View>
            </EditorialCard>

            {verifiedReceipt ? (
              <EditorialCard accent="primary" style={styles.card}>
                <Text style={styles.kicker}>OFFICIAL RECEIPT ISSUED</Text>
                <Text style={[typography.h2, { marginTop: 4 }]}>{verifiedReceipt.receiptNumber}</Text>
                <Text style={styles.subText}>
                  Paid {formatINR(verifiedReceipt.amountPaid)} • Remaining {formatINR(verifiedReceipt.remainingBalance)}
                </Text>
                <Button
                  title="Download Official PDF Receipt"
                  loading={busy}
                  icon={<Ionicons name="download-outline" size={18} color={colors.white} />}
                  onPress={() => void handleDownloadPdf(verifiedReceipt)}
                  style={{ marginTop: 12 }}
                />
              </EditorialCard>
            ) : activeOrder ? (
              <EditorialCard accent="accent" style={styles.card}>
                <Text style={styles.kicker}>RAZORPAY TEST CHECKOUT</Text>
                <Text style={typography.h3}>
                  Order {activeOrder.orderId} • {formatINR(activeOrder.amountInr)}
                </Text>
                {activeOrder.qrDataUrl ? (
                  <View style={styles.qrBox}>
                    <Image source={{ uri: activeOrder.qrDataUrl }} style={{ width: 170, height: 170 }} />
                    <Text style={styles.subText}>Test UPI QR ({preferredMethod})</Text>
                  </View>
                ) : null}
                <View style={{ gap: 8, marginTop: 12 }}>
                  <Button
                    title="Complete Payment (Verify & Issue Receipt)"
                    loading={busy}
                    onPress={() => void handleVerifySandboxSuccess()}
                  />
                  <Button
                    title="Cancel Checkout"
                    variant="secondary"
                    onPress={async () => {
                      await apiRequest(`/api/payment-links/public/${encodeURIComponent(linkToken)}/cancel`, {
                        method: 'POST',
                        skipAuth: true,
                        headers: { Authorization: `Bearer ${sessionToken}` },
                        body: JSON.stringify({ orderId: activeOrder.orderId }),
                      }).catch(() => undefined);
                      setActiveOrder(null);
                      setStatusMessage({ tone: 'warn', text: 'Checkout cancelled. No amount was deducted.' });
                    }}
                  />
                </View>
              </EditorialCard>
            ) : portal.assignment.remainingAmount > 0 ? (
              <EditorialCard style={styles.card}>
                <FormField
                  label="Amount to Pay (INR)"
                  required
                  keyboardType="numeric"
                  editable={portal.allowPartial}
                  value={payAmount}
                  onChangeText={setPayAmount}
                />
                <View style={styles.chipsRow}>
                  <Pressable
                    onPress={() => setPayAmount(String(portal.assignment.remainingAmount))}
                    style={styles.chip}
                  >
                    <Text style={styles.chipText}>Full Pending</Text>
                  </Pressable>
                  {portal.allowPartial && portal.assignment.remainingAmount >= 1000 ? (
                    <Pressable onPress={() => setPayAmount('1000')} style={styles.chip}>
                      <Text style={styles.chipText}>₹1,000 Partial</Text>
                    </Pressable>
                  ) : null}
                </View>

                <Text style={styles.methodLbl}>Razorpay Method</Text>
                <View style={styles.chipsRow}>
                  {(['UPI', 'UPI_QR', 'CARD', 'NETBANKING'] as const).map((m) => (
                    <Pressable
                      key={m}
                      onPress={() => setPreferredMethod(m)}
                      style={[styles.chip, preferredMethod === m && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, preferredMethod === m && { color: colors.white }]}>
                        {m.replace('_', ' ')}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <Button
                  title={`Pay Now ${payAmount ? formatINR(Number(payAmount)) : ''}`}
                  loading={busy}
                  onPress={() => void handleCreateOrder()}
                  style={{ marginTop: 14 }}
                />
              </EditorialCard>
            ) : null}
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base },
  backRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: spacing.md },
  backText: { fontSize: 13.5, fontWeight: '600', color: colors.primaryDark },
  card: { marginBottom: spacing.base },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  kicker: { fontSize: 10.5, fontWeight: '700', color: colors.primaryDark, letterSpacing: 0.7 },
  subText: { fontSize: 12.5, color: colors.slateMuted, marginTop: 6, lineHeight: 18 },
  banner: { borderRadius: radius.md, borderWidth: 1, padding: 12, marginBottom: spacing.md },
  bannerOk: { backgroundColor: colors.paidBg, borderColor: colors.paidBorder },
  bannerErr: { backgroundColor: colors.overdueBg, borderColor: colors.overdueBorder },
  bannerWarn: { backgroundColor: colors.partialBg, borderColor: colors.partialBorder },
  bannerText: { fontSize: 13, color: colors.ink, lineHeight: 18 },
  summaryGrid: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: 12,
    marginTop: 12,
    gap: 8,
  },
  sumCell: { flex: 1 },
  sumLbl: { fontSize: 11, color: colors.slateMuted, fontWeight: '600' },
  sumVal: { fontSize: 15, fontWeight: '700', color: colors.ink, marginTop: 2 },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radius.sm,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12, fontWeight: '700', color: colors.primaryDark },
  methodLbl: { fontSize: 12.5, fontWeight: '700', color: colors.ink, marginBottom: 8 },
  qrBox: {
    alignItems: 'center',
    backgroundColor: colors.white,
    borderRadius: radius.md,
    padding: 12,
    marginTop: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
});
