import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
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
  failureReason: string | null;
  verifiedAt: string | null;
  receipt: ReceiptItem | null;
}

export default function PaymentStatusScreen() {
  const params = useLocalSearchParams<{
    orderId: string;
    studentId?: string;
    assignmentId?: string;
    mode?: string;
    simPaymentId?: string;
    simSignature?: string;
    error?: string;
  }>();
  const queryClient = useQueryClient();

  const statusQuery = useQuery({
    queryKey: ['razorpay-order-status', params.orderId],
    queryFn: () => apiRequest<OrderStatusResponse>(`/api/payments/razorpay/order/${params.orderId}/status`),
    enabled: Boolean(params.orderId),
    refetchInterval: (q) => (q.state.data?.status === 'PENDING_VERIFICATION' ? 4000 : false),
  });

  const testVerifyMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ verified: boolean; receipt: ReceiptItem }>('/api/payments/razorpay/verify', {
        method: 'POST',
        body: JSON.stringify({
          orderId: params.orderId,
          paymentId: params.simPaymentId,
          signature: params.simSignature,
          methodDetail: 'Razorpay Test Verification',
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

  if (statusQuery.isLoading && !statusQuery.data) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Payment Status" showBack />
        <LoadingState message="Checking server payment verification…" />
      </View>
    );
  }

  const data = statusQuery.data;
  const status = data?.status ?? (params.error ? 'FAILED' : 'PENDING_VERIFICATION');

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Payment Verification" subtitle={`Order: ${params.orderId}`} showBack />
      <ScrollView contentContainerStyle={styles.body}>
        <EditorialCard accent={status === 'VERIFIED' ? 'primary' : status === 'FAILED' ? 'overdue' : 'accent'}>
          <View style={styles.centerHead}>
            <View
              style={[
                styles.iconCircle,
                {
                  backgroundColor:
                    status === 'VERIFIED'
                      ? colors.paidBg
                      : status === 'FAILED'
                      ? colors.overdueBg
                      : colors.partialBg,
                },
              ]}
            >
              <Ionicons
                name={
                  status === 'VERIFIED'
                    ? 'checkmark-circle'
                    : status === 'FAILED'
                    ? 'close-circle'
                    : 'time-outline'
                }
                size={34}
                color={
                  status === 'VERIFIED'
                    ? colors.paid
                    : status === 'FAILED'
                    ? colors.overdue
                    : colors.partial
                }
              />
            </View>
            <StatusBadge label={status} />
            <Text style={[styles.amt, typography.tabular]}>
              {formatINR(data?.amount ?? 0)}
            </Text>
            <Text style={styles.desc}>
              {status === 'VERIFIED'
                ? 'Signature verified on backend and official fee receipt issued.'
                : status === 'FAILED'
                ? data?.failureReason || params.error || 'Payment could not be completed.'
                : 'Waiting for backend signature or Razorpay webhook confirmation. Payments are never credited without server verification.'}
            </Text>
          </View>

          {status === 'VERIFIED' && data?.receipt ? (
            <Button
              title={`View & Share Receipt (${data.receipt.receiptNumber})`}
              onPress={() => router.replace(`/(tabs)/fees/receipts/${data.receipt!.id}`)}
              style={{ marginTop: 16 }}
            />
          ) : null}

          {status === 'PENDING_VERIFICATION' ? (
            <View style={{ gap: 10, marginTop: 16 }}>
              <Button title="Refresh Verification Status" variant="secondary" onPress={() => void statusQuery.refetch()} />

              {params.mode === 'test' && params.simPaymentId && params.simSignature ? (
                <View style={styles.testBox}>
                  <Text style={styles.testLabel}>
                    Razorpay Test Mode Active on Backend
                  </Text>
                  <Text style={styles.testSub}>
                    Complete HMAC-SHA256 verification against the test order to validate end-to-end receipt issuance.
                  </Text>
                  <Button
                    title="Complete Backend Test Verification"
                    variant="accent"
                    compact
                    loading={testVerifyMutation.isPending}
                    onPress={() => testVerifyMutation.mutate()}
                    style={{ marginTop: 8 }}
                  />
                </View>
              ) : null}
            </View>
          ) : null}

          {status === 'FAILED' ? (
            <Button
              title="Retry Fee Payment"
              onPress={() =>
                router.replace({
                  pathname: '/(tabs)/fees/collect',
                  params: { studentId: params.studentId || '', assignmentId: params.assignmentId || '' },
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
  body: { padding: spacing.base },
  centerHead: { alignItems: 'center', gap: 10 },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  amt: { fontSize: 24, fontWeight: '700', color: colors.ink },
  desc: { fontSize: 13, color: colors.slateMuted, textAlign: 'center', lineHeight: 19 },
  testBox: {
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    borderRadius: radius.md,
    padding: 12,
  },
  testLabel: { fontSize: 12.5, fontWeight: '700', color: colors.primary },
  testSub: { fontSize: 12, color: colors.slate, marginTop: 3, lineHeight: 17 },
});
