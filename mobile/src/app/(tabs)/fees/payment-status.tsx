import React, { useEffect, useRef } from 'react';
import { Ionicons } from '@expo/vector-icons';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Alert, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { API_BASE_URL, ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { LakshyaLogo } from '@/components/ui/LakshyaLogo';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { PaymentRecordStatus, ReceiptItem } from '@/types/api';
import { formatDateTime, formatINR } from '@/utils/format';

interface OrderStatusResponse {
  orderId: string;
  paymentId: string | null;
  amount: number;
  status: PaymentRecordStatus;
  isExpired?: boolean;
  methodDetail: string | null;
  failureReason: string | null;
  verifiedAt: string | null;
  cancelledAt: string | null;
  qrCodeId?: string | null;
  qrImageUrl?: string | null;
  qrExpiresAt?: string | null;
  gatewayMode: 'razorpay_api' | 'sandbox_simulation';
  mode: 'test' | 'live';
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
  } | null;
  receipt: ReceiptItem | null;
}

export default function PaymentStatusScreen() {
  const params = useLocalSearchParams<{
    orderId: string;
    studentId?: string;
    assignmentId?: string;
    mode?: string;
    gatewayMode?: string;
    preferredMethod?: string;
    qrImageUrl?: string;
    qrExpiresAt?: string;
    hostedCheckoutUrl?: string;
    qrDataUrl?: string;
    simPaymentId?: string;
    simSignature?: string;
    error?: string;
  }>();
  const queryClient = useQueryClient();
  const invalidatedOrderRef = useRef<string | null>(null);

  const statusQuery = useQuery({
    queryKey: ['razorpay-order-status', params.orderId],
    queryFn: () =>
      apiRequest<OrderStatusResponse>(`/api/payments/razorpay/order/${params.orderId}/status`),
    enabled: Boolean(params.orderId),
    refetchInterval: (q) => (q.state.data?.status === 'PENDING_VERIFICATION' ? 2500 : false),
  });

  useEffect(() => {
    if (
      statusQuery.data?.status === 'VERIFIED' &&
      params.orderId &&
      invalidatedOrderRef.current !== params.orderId
    ) {
      invalidatedOrderRef.current = params.orderId;
      void queryClient.invalidateQueries();
    }
  }, [statusQuery.data?.status, params.orderId, queryClient]);

  const testVerifyMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ verified: boolean; receipt: ReceiptItem }>('/api/payments/razorpay/verify', {
        method: 'POST',
        body: JSON.stringify({
          orderId: params.orderId,
          paymentId: params.simPaymentId,
          signature: params.simSignature,
          methodDetail: params.preferredMethod || 'UPI (Razorpay Test)',
        }),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      await statusQuery.refetch();
    },
    onError: (err) => {
      Alert.alert(
        'Verification Failed',
        err instanceof ApiError ? err.message : 'Unable to verify signature'
      );
    },
  });

  const simScenarioMutation = useMutation({
    mutationFn: (scenario: 'fail' | 'delayed_webhook' | 'duplicate_callback') =>
      apiRequest<{ idempotentProtected?: boolean; scheduled?: boolean; message?: string }>(
        '/api/payments/razorpay/test/simulate',
        {
          method: 'POST',
          body: JSON.stringify({
            orderId: params.orderId,
            scenario,
            methodDetail: params.preferredMethod || 'UPI QR (Test Mode)',
            delayMs: 3500,
          }),
        }
      ),
    onSuccess: async (res, scenario) => {
      await queryClient.invalidateQueries();
      await statusQuery.refetch();
      if (scenario === 'delayed_webhook') {
        Alert.alert(
          'Delayed Webhook Scheduled',
          res.message ||
            'Signed payment.captured webhook will arrive in ~3.5s. Screen polls automatically.'
        );
      } else if (scenario === 'duplicate_callback') {
        Alert.alert(
          'Idempotency Verified',
          res.idempotentProtected
            ? 'Two back-to-back payment callbacks processed cleanly with 1 single payment & 1 receipt.'
            : 'Processed.'
        );
      }
    },
    onError: (err) => {
      Alert.alert(
        'Simulation Error',
        err instanceof ApiError ? err.message : 'Unable to simulate scenario'
      );
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/payments/razorpay/cancel', {
        method: 'POST',
        body: JSON.stringify({
          orderId: params.orderId,
          reason: 'User cancelled Razorpay checkout',
        }),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      await statusQuery.refetch();
    },
  });

  if (statusQuery.isLoading && !statusQuery.data) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Payment Status" showBack />
        <LoadingState message="Checking server payment verification…" />
      </View>
    );
  }

  const data = statusQuery.data;
  const status: PaymentRecordStatus =
    data?.status ?? (params.error ? 'FAILED' : 'PENDING_VERIFICATION');

  const isSuccess = status === 'VERIFIED';
  const isExpired =
    Boolean(data?.isExpired) ||
    (status === 'FAILED' && Boolean(data?.failureReason?.toLowerCase().includes('expired')));
  const isFailed = status === 'FAILED';
  const isCancelled = status === 'CANCELLED';
  const isPending = status === 'PENDING_VERIFICATION';
  const resolvedGatewayMode = data?.gatewayMode || params.gatewayMode;
  const resolvedMode = data?.mode || params.mode;
  const liveQrImageUrl = data?.qrImageUrl || params.qrImageUrl || '';
  const liveQrExpiresAt = data?.qrExpiresAt || params.qrExpiresAt || '';
  const isSandboxTest =
    resolvedGatewayMode === 'sandbox_simulation' &&
    resolvedMode === 'test' &&
    Boolean(params.simPaymentId);

  const badgeLabel = isExpired ? 'EXPIRED' : status;

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Payment Status" subtitle={`Order: ${params.orderId}`} showBack />
      <ScrollView contentContainerStyle={styles.body}>
        <EditorialCard accent={isSuccess ? 'primary' : isFailed ? 'overdue' : 'accent'}>
          <View style={styles.brandRow}>
            <LakshyaLogo size={36} bordered borderRadius={8} padding={2} />
            <View style={{ flex: 1 }}>
              <Text style={styles.studentName}>{data?.student.fullName || 'Student'}</Text>
              <Text style={styles.studentMeta}>
                {data?.student.studentCode || ''}{' '}
                {data?.student.batchName ? `• ${data.student.batchName}` : ''}{' '}
                {data?.student.academicYear ? `• AY ${data.student.academicYear}` : ''}
              </Text>
            </View>
            <StatusBadge label={badgeLabel} />
          </View>

          <View style={styles.centerHead}>
            <View
              style={[
                styles.iconCircle,
                {
                  backgroundColor: isSuccess
                    ? colors.paidBg
                    : isFailed
                    ? colors.overdueBg
                    : isCancelled
                    ? colors.surfaceAlt
                    : colors.partialBg,
                },
              ]}
            >
              <Ionicons
                name={
                  isSuccess
                    ? 'checkmark-circle'
                    : isExpired
                    ? 'hourglass-outline'
                    : isFailed
                    ? 'close-circle'
                    : isCancelled
                    ? 'ban-outline'
                    : 'time-outline'
                }
                size={34}
                color={
                  isSuccess
                    ? colors.paid
                    : isFailed
                    ? colors.overdue
                    : isCancelled
                    ? colors.slate
                    : colors.partial
                }
              />
            </View>

            <Text style={[styles.amt, typography.tabular]}>{formatINR(data?.amount ?? 0)}</Text>

            <Text style={styles.desc}>
              {isSuccess
                ? `Payment verified on backend (${data?.paymentId || 'captured'}). Official receipt issued and fee balance updated.`
                : isExpired
                ? data?.failureReason ||
                  'This UPI QR code expired before payment was completed. Please start a fresh payment.'
                : isFailed
                ? data?.failureReason ||
                  params.error ||
                  'Payment failed at gateway. No receipt generated and fee balance is unchanged.'
                : isCancelled
                ? 'Checkout was cancelled before payment completion. No amount was deducted and no receipt was generated.'
                : liveQrImageUrl
                ? 'Scan the official Razorpay UPI QR below using any UPI app. Verification updates automatically once paid.'
                : 'Awaiting Razorpay payment confirmation or webhook capture. Receipts are never generated until backend verification succeeds.'}
            </Text>
          </View>

          {data?.assignment ? (
            <View style={styles.balanceStrip}>
              <View style={styles.balCol}>
                <Text style={styles.balLbl}>Paid Total</Text>
                <Text style={[styles.balVal, typography.tabular, { color: colors.paid }]}>
                  {formatINR(data.assignment.paidAmount)}
                </Text>
              </View>
              <View style={styles.balCol}>
                <Text style={styles.balLbl}>Pending Fee</Text>
                <Text
                  style={[
                    styles.balVal,
                    typography.tabular,
                    { color: data.assignment.remainingAmount > 0 ? colors.overdue : colors.paid },
                  ]}
                >
                  {formatINR(data.assignment.remainingAmount)}
                </Text>
              </View>
            </View>
          ) : null}

          {isSuccess && data?.receipt ? (
            <Button
              title={`Download & Share Official Receipt (${data.receipt.receiptNumber})`}
              icon={<Ionicons name="download-outline" size={18} color={colors.white} />}
              onPress={() => router.replace(`/(tabs)/fees/receipts/${data.receipt!.id}`)}
              style={{ marginTop: 16 }}
            />
          ) : null}

          {isPending ? (
            <View style={{ gap: 10, marginTop: 16 }}>
              {resolvedGatewayMode === 'razorpay_api' && liveQrImageUrl ? (
                <View style={styles.qrCard}>
                  <Text style={styles.qrTitle}>Official Razorpay Dynamic UPI QR</Text>
                  <Image
                    source={{ uri: liveQrImageUrl }}
                    style={styles.qrImg}
                    resizeMode="contain"
                  />
                  <Text style={styles.qrCaption}>
                    {liveQrExpiresAt
                      ? `Valid until ${formatDateTime(liveQrExpiresAt)}`
                      : 'Scan with GPay, PhonePe, Paytm or BHIM'}
                  </Text>
                  <Button
                    title="Open QR Code in Browser"
                    variant="secondary"
                    compact
                    onPress={() => void WebBrowser.openBrowserAsync(liveQrImageUrl)}
                    style={{ marginTop: 10, alignSelf: 'stretch' }}
                  />
                </View>
              ) : null}

              {resolvedGatewayMode === 'razorpay_api' && params.hostedCheckoutUrl ? (
                <Button
                  title="Pay via Razorpay Checkout Instead"
                  variant="accent"
                  onPress={() => {
                    const returnUrl = Linking.createURL('/(tabs)/fees/payment-status');
                    const fullUrl = `${API_BASE_URL}${params.hostedCheckoutUrl}&returnUrl=${encodeURIComponent(returnUrl)}`;
                    void WebBrowser.openAuthSessionAsync(fullUrl, returnUrl).finally(() => {
                      void statusQuery.refetch();
                    });
                  }}
                />
              ) : null}

              <Button
                title="Check & Recover Payment Status"
                variant="secondary"
                loading={statusQuery.isRefetching}
                disabled={statusQuery.isRefetching}
                onPress={() => void statusQuery.refetch()}
              />

              <Button
                title="Cancel Payment"
                variant="ghost"
                loading={cancelMutation.isPending}
                disabled={cancelMutation.isPending}
                onPress={() => cancelMutation.mutate()}
              />

              {isSandboxTest ? (
                <View style={styles.testBox}>
                  <Text style={styles.testLabel}>
                    Local Dev Sandbox Checkout ({params.preferredMethod || 'UPI'})
                  </Text>
                  <Text style={styles.testSub}>
                    Local test order {params.orderId} (non-production only).
                  </Text>

                  <View style={{ gap: 8, marginTop: 10 }}>
                    {params.simPaymentId && params.simSignature ? (
                      <Button
                        title="Complete Payment (Verify Success)"
                        loading={testVerifyMutation.isPending}
                        onPress={() => testVerifyMutation.mutate()}
                      />
                    ) : null}
                    <Button
                      title="Test Delayed Webhook (Auto-Verify in 3.5s)"
                      variant="accent"
                      compact
                      loading={simScenarioMutation.isPending}
                      onPress={() => simScenarioMutation.mutate('delayed_webhook')}
                    />
                    <Button
                      title="Test Duplicate Callback Protection"
                      variant="secondary"
                      compact
                      loading={simScenarioMutation.isPending}
                      onPress={() => simScenarioMutation.mutate('duplicate_callback')}
                    />
                    <Button
                      title="Simulate Fail"
                      variant="danger"
                      compact
                      loading={simScenarioMutation.isPending}
                      onPress={() => simScenarioMutation.mutate('fail')}
                    />
                  </View>
                </View>
              ) : null}
            </View>
          ) : null}

          {isFailed || isCancelled ? (
            <Button
              title="Try Payment Again"
              onPress={() =>
                router.replace({
                  pathname: '/(tabs)/fees/collect',
                  params: {
                    studentId: data?.student.id || params.studentId || '',
                    assignmentId: data?.assignment?.id || params.assignmentId || '',
                  },
                })
              }
              style={{ marginTop: 16 }}
            />
          ) : null}
        </EditorialCard>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 32 },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingBottom: 12,
    marginBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceAlt,
  },
  studentName: { fontSize: 15, fontWeight: '700', color: colors.ink },
  studentMeta: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  centerHead: { alignItems: 'center', gap: 10 },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  amt: { fontSize: 25, fontWeight: '700', color: colors.ink },
  desc: { fontSize: 13, color: colors.slateMuted, textAlign: 'center', lineHeight: 19 },
  balanceStrip: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: 12,
    marginTop: 14,
    gap: 12,
  },
  balCol: { flex: 1 },
  balLbl: { fontSize: 11.5, color: colors.slateMuted, fontWeight: '600' },
  balVal: { fontSize: 15, fontWeight: '700', marginTop: 2 },
  testBox: {
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    borderRadius: radius.md,
    padding: 12,
  },
  testLabel: { fontSize: 13, fontWeight: '700', color: colors.primaryDark },
  testSub: { fontSize: 12, color: colors.slate, marginTop: 3, lineHeight: 17 },
  qrCard: {
    alignItems: 'center',
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    padding: 14,
  },
  qrTitle: { fontSize: 13.5, fontWeight: '700', color: colors.primaryDark, marginBottom: 8 },
  qrImg: { width: 210, height: 210 },
  qrCaption: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.slateMuted,
    marginTop: 8,
    textAlign: 'center',
  },
});
