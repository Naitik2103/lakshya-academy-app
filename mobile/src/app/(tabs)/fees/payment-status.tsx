import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Alert, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { LakshyaLogo } from '@/components/ui/LakshyaLogo';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { PaymentRecordStatus, ReceiptItem } from '@/types/api';
import { formatINR } from '@/utils/format';

interface OrderStatusResponse {
  orderId: string;
  paymentId: string | null;
  amount: number;
  status: PaymentRecordStatus;
  methodDetail: string | null;
  failureReason: string | null;
  verifiedAt: string | null;
  cancelledAt: string | null;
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
    qrDataUrl?: string;
    simPaymentId?: string;
    simSignature?: string;
    error?: string;
  }>();
  const queryClient = useQueryClient();

  const statusQuery = useQuery({
    queryKey: ['razorpay-order-status', params.orderId],
    queryFn: () => apiRequest<OrderStatusResponse>(`/api/payments/razorpay/order/${params.orderId}/status`),
    enabled: Boolean(params.orderId),
    refetchInterval: (q) => (q.state.data?.status === 'PENDING_VERIFICATION' ? 2000 : false),
  });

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
    onSuccess: () => {
      void queryClient.invalidateQueries();
      void statusQuery.refetch();
    },
    onError: (err) => {
      Alert.alert('Verification Failed', err instanceof ApiError ? err.message : 'Unable to verify signature');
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
    onSuccess: (res, scenario) => {
      void queryClient.invalidateQueries();
      void statusQuery.refetch();
      if (scenario === 'delayed_webhook') {
        Alert.alert(
          'Delayed Webhook Scheduled',
          res.message || 'Signed payment.captured webhook will arrive in ~3.5s. Screen polls automatically.'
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
      Alert.alert('Simulation Error', err instanceof ApiError ? err.message : 'Unable to simulate scenario');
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
    onSuccess: () => {
      void queryClient.invalidateQueries();
      void statusQuery.refetch();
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
  const isFailed = status === 'FAILED';
  const isCancelled = status === 'CANCELLED';
  const isPending = status === 'PENDING_VERIFICATION';
  const isSandboxTest = (data?.gatewayMode || params.gatewayMode) === 'sandbox_simulation' && (data?.mode || params.mode) === 'test';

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
                {data?.student.studentCode || ''} {data?.student.batchName ? `• ${data.student.batchName}` : ''}{' '}
                {data?.student.academicYear ? `• AY ${data.student.academicYear}` : ''}
              </Text>
            </View>
            <StatusBadge label={status} />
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
                : isFailed
                ? data?.failureReason || params.error || 'Payment failed at gateway. No receipt generated and fee balance is unchanged.'
                : isCancelled
                ? 'Checkout was cancelled before payment completion. No amount was deducted and no receipt was generated.'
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
              <Button
                title="Check & Recover Payment Status"
                variant="secondary"
                onPress={() => void statusQuery.refetch()}
              />

              {isSandboxTest ? (
                <View style={styles.testBox}>
                  <Text style={styles.testLabel}>
                    Razorpay Test Mode Checkout ({params.preferredMethod || 'UPI'})
                  </Text>
                  <Text style={styles.testSub}>
                    Uses real backend HMAC signature & webhook verification on local test order {params.orderId}.
                  </Text>

                  {params.qrDataUrl ? (
                    <View style={styles.qrCard}>
                      <Image source={{ uri: params.qrDataUrl }} style={styles.qrImg} />
                      <Text style={styles.qrCaption}>
                        Test UPI QR • VPA: lakshyaacademy@okicici
                      </Text>
                    </View>
                  ) : null}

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
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Button
                        title="Simulate Fail"
                        variant="danger"
                        compact
                        loading={simScenarioMutation.isPending}
                        onPress={() => simScenarioMutation.mutate('fail')}
                        style={{ flex: 1 }}
                      />
                      <Button
                        title="Cancel Checkout"
                        variant="secondary"
                        compact
                        loading={cancelMutation.isPending}
                        onPress={() => cancelMutation.mutate()}
                        style={{ flex: 1 }}
                      />
                    </View>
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
    borderColor: colors.border,
    padding: 12,
    marginTop: 10,
  },
  qrImg: { width: 170, height: 170 },
  qrCaption: { fontSize: 11.5, fontWeight: '600', color: colors.slateMuted, marginTop: 6 },
});
