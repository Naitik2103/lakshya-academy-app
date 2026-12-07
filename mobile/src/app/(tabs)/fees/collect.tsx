import React, { useMemo, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { FormField } from '@/components/ui/FormField';
import { OptionPicker } from '@/components/ui/OptionPicker';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { FeeAssignmentItem, PaymentMethod, ReceiptItem, StudentDetailResponse } from '@/types/api';
import { formatINR } from '@/utils/format';

interface RazorpayOrderResponse {
  orderId: string;
  amountPaise: number;
  amountInr: number;
  currency: string;
  keyId: string;
  mode: 'test' | 'live';
  studentName: string;
  studentEmail?: string;
  studentMobile?: string;
  testSimulation?: {
    simulatedPaymentId: string;
    simulatedSignature: string;
  };
}

export default function CollectFeeScreen() {
  const params = useLocalSearchParams<{ studentId?: string; assignmentId?: string }>();
  const queryClient = useQueryClient();

  const [studentId, setStudentId] = useState(params.studentId || '');
  const [selectedAssignmentId, setSelectedAssignmentId] = useState(params.assignmentId || '');
  const [amountDraft, setAmountDraft] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => Crypto.randomUUID());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const studentsQuery = useQuery({
    queryKey: ['students', 'picker'],
    queryFn: () =>
      apiRequest<{ data: { id: string; studentCode: string; fullName: string; mobile: string }[] }>(
        '/api/students',
        { params: { limit: 100 } }
      ),
  });

  const studentDetailQuery = useQuery({
    queryKey: ['student', studentId],
    queryFn: () => apiRequest<StudentDetailResponse>(`/api/students/${studentId}`),
    enabled: Boolean(studentId),
  });

  const assignments = useMemo(
    () => (studentDetailQuery.data?.feeAssignments ?? []).filter((a) => Number(a.remainingAmount) > 0),
    [studentDetailQuery.data]
  );

  const assignmentId =
    selectedAssignmentId && assignments.some((a) => a.id === selectedAssignmentId)
      ? selectedAssignmentId
      : assignments[0]?.id ?? '';

  const selectedAssignment: FeeAssignmentItem | undefined = assignments.find((a) => a.id === assignmentId);
  const amount =
    amountDraft !== null
      ? amountDraft
      : selectedAssignment
      ? String(selectedAssignment.remainingAmount)
      : '';

  const manualMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ receipt: ReceiptItem }>('/api/payments/record', {
        method: 'POST',
        body: JSON.stringify({
          studentId,
          feeAssignmentId: assignmentId,
          amount: Number(amount),
          paymentMethod,
          referenceNumber: referenceNumber.trim() || undefined,
          idempotencyKey,
          notes: notes.trim() || undefined,
        }),
      }),
    onSuccess: (res) => {
      setIdempotencyKey(Crypto.randomUUID());
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['student', studentId] });
      void queryClient.invalidateQueries({ queryKey: ['fee-assignments'] });
      void queryClient.invalidateQueries({ queryKey: ['payments'] });
      void queryClient.invalidateQueries({ queryKey: ['receipts'] });

      router.replace(`/(tabs)/fees/receipts/${res.receipt.id}`);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to record payment');
    },
  });

  const razorpayMutation = useMutation({
    mutationFn: async () => {
      const order = await apiRequest<RazorpayOrderResponse>('/api/payments/razorpay/order', {
        method: 'POST',
        body: JSON.stringify({
          studentId,
          feeAssignmentId: assignmentId,
          amount: Number(amount),
          idempotencyKey,
        }),
      });
      return order;
    },
    onSuccess: async (order) => {
      try {
        // Attempt native Razorpay SDK Checkout when compiled in EAS Dev/Prod build
        let RazorpayCheckout: { open: (opts: Record<string, unknown>) => Promise<{ razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string }> } | null = null;
        try {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const mod = require('react-native-razorpay');
          RazorpayCheckout = mod?.default ?? mod;
        } catch {
          RazorpayCheckout = null;
        }

        if (RazorpayCheckout && typeof RazorpayCheckout.open === 'function' && order.mode === 'live') {
          const checkoutRes = await RazorpayCheckout.open({
            description: `Lakshya Academy Fee (${selectedAssignment?.title || 'Course Fee'})`,
            currency: order.currency,
            key: order.keyId,
            amount: order.amountPaise,
            name: 'Lakshya Academy',
            order_id: order.orderId,
            prefill: {
              email: order.studentEmail || '',
              contact: order.studentMobile || '',
              name: order.studentName,
            },
            theme: { color: colors.primary },
          });

          await apiRequest('/api/payments/razorpay/verify', {
            method: 'POST',
            body: JSON.stringify({
              orderId: checkoutRes.razorpay_order_id || order.orderId,
              paymentId: checkoutRes.razorpay_payment_id,
              signature: checkoutRes.razorpay_signature,
              methodDetail: 'Razorpay Checkout',
            }),
          });

          setIdempotencyKey(Crypto.randomUUID());
          void queryClient.invalidateQueries();
          router.replace({
            pathname: '/(tabs)/fees/payment-status',
            params: { orderId: order.orderId, studentId, assignmentId },
          });
          return;
        }

        // In backend TEST mode (or when running in Expo Go without native Razorpay SDK),
        // route to payment-status screen so the operator can verify using backend test HMAC or check webhook status.
        router.replace({
          pathname: '/(tabs)/fees/payment-status',
          params: {
            orderId: order.orderId,
            studentId,
            assignmentId,
            mode: order.mode,
            simPaymentId: order.testSimulation?.simulatedPaymentId || '',
            simSignature: order.testSimulation?.simulatedSignature || '',
          },
        });
      } catch (sdkErr: unknown) {
        const message =
          typeof sdkErr === 'object' && sdkErr !== null && 'description' in sdkErr
            ? String((sdkErr as { description: unknown }).description)
            : 'Checkout was cancelled or interrupted.';
        router.replace({
          pathname: '/(tabs)/fees/payment-status',
          params: { orderId: order.orderId, studentId, assignmentId, error: message },
        });
      }
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to create Razorpay order');
    },
  });

  const handleSubmit = () => {
    setErrorMsg(null);
    if (!studentId || !assignmentId) {
      setErrorMsg('Select a student and pending fee assignment.');
      return;
    }
    const amt = Number(amount);
    const maxAllowed = Number(selectedAssignment?.remainingAmount ?? 0);
    if (!amt || amt <= 0) {
      setErrorMsg('Enter a valid positive payment amount.');
      return;
    }
    if (amt > maxAllowed) {
      setErrorMsg(`Amount cannot exceed remaining due (${formatINR(maxAllowed)}).`);
      return;
    }

    if (paymentMethod === 'ONLINE_GATEWAY') {
      razorpayMutation.mutate();
      return;
    }

    Alert.alert(
      'Confirm Fee Collection',
      `Record ${paymentMethod.replace(/_/g, ' ')} payment of ${formatINR(amt)}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Confirm', onPress: () => manualMutation.mutate() },
      ]
    );
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader title="Collect Fee" subtitle="Server-verified payment & receipt" showBack />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {errorMsg ? (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{errorMsg}</Text>
          </View>
        ) : null}

        <EditorialCard style={styles.card}>
          <OptionPicker
            label="Select Student"
            required
            value={studentId}
            onSelect={(val) => {
              setStudentId(val);
              setSelectedAssignmentId('');
              setAmountDraft(null);
            }}
            options={(studentsQuery.data?.data ?? []).map((st) => ({
              label: `${st.fullName} (${st.studentCode})`,
              subtitle: st.mobile,
              value: st.id,
            }))}
          />

          <OptionPicker
            label="Fee Assignment / Installment"
            required
            value={assignmentId}
            onSelect={(val) => {
              setSelectedAssignmentId(val);
              const found = assignments.find((a) => a.id === val);
              setAmountDraft(found ? String(found.remainingAmount) : null);
            }}
            options={assignments.map((a) => ({
              label: a.title,
              subtitle: `Remaining: ${formatINR(a.remainingAmount)}`,
              value: a.id,
            }))}
            placeholder={studentId ? 'No pending fee dues for this student' : 'Select student first'}
          />

          {selectedAssignment ? (
            <View style={styles.summaryBox}>
              <View style={styles.sumRow}>
                <Text style={styles.sumLabel}>Total Payable</Text>
                <Text style={[styles.sumVal, typography.tabular]}>
                  {formatINR(selectedAssignment.totalPayable)}
                </Text>
              </View>
              <View style={styles.sumRow}>
                <Text style={styles.sumLabel}>Already Paid</Text>
                <Text style={[styles.sumVal, typography.tabular, { color: colors.paid }]}>
                  {formatINR(selectedAssignment.paidAmount)}
                </Text>
              </View>
              <View style={styles.sumRow}>
                <Text style={[styles.sumLabel, { fontWeight: '700', color: colors.primary }]}>
                  Remaining Balance
                </Text>
                <Text style={[styles.sumVal, typography.tabular, { color: colors.overdue }]}>
                  {formatINR(selectedAssignment.remainingAmount)}
                </Text>
              </View>
            </View>
          ) : null}
        </EditorialCard>

        <EditorialCard style={styles.card}>
          <FormField
            label="Amount to Collect (INR)"
            required
            keyboardType="numeric"
            value={amount}
            onChangeText={setAmountDraft}
          />

          {selectedAssignment ? (
            <View style={styles.quickAmtRow}>
              <Pressable
                onPress={() => setAmountDraft(String(selectedAssignment.remainingAmount))}
                style={styles.quickChip}
              >
                <Text style={styles.quickChipText}>Full Balance</Text>
              </Pressable>
              <Pressable
                onPress={() => setAmountDraft(String(Math.round(Number(selectedAssignment.remainingAmount) / 2)))}
                style={styles.quickChip}
              >
                <Text style={styles.quickChipText}>50% Partial</Text>
              </Pressable>
            </View>
          ) : null}

          <OptionPicker
            label="Payment Mode"
            required
            value={paymentMethod}
            onSelect={(v) => setPaymentMethod(v as PaymentMethod)}
            options={[
              { label: 'Cash', value: 'CASH' },
              { label: 'UPI', value: 'UPI' },
              { label: 'Razorpay Online Checkout', value: 'ONLINE_GATEWAY' },
              { label: 'Bank Transfer (NEFT/IMPS)', value: 'BANK_TRANSFER' },
              { label: 'Cheque', value: 'CHEQUE' },
            ]}
          />

          {paymentMethod !== 'ONLINE_GATEWAY' ? (
            <FormField
              label="Transaction / Reference Number (Optional)"
              placeholder="UTR / UPI Ref / Cheque No."
              value={referenceNumber}
              onChangeText={setReferenceNumber}
            />
          ) : null}

          <FormField
            label="Remarks / Notes (Optional)"
            placeholder="Installment #1 / Term fee"
            value={notes}
            onChangeText={setNotes}
          />

          <Button
            title={paymentMethod === 'ONLINE_GATEWAY' ? 'Proceed to Razorpay Checkout' : 'Verify & Issue Receipt'}
            loading={manualMutation.isPending || razorpayMutation.isPending}
            onPress={handleSubmit}
          />
        </EditorialCard>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 32 },
  card: { marginBottom: spacing.base },
  errBox: {
    backgroundColor: colors.overdueBg,
    borderWidth: 1,
    borderColor: colors.overdueBorder,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: spacing.md,
  },
  errText: { color: colors.overdue, fontSize: 13, fontWeight: '500' },
  summaryBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: 12,
    gap: 6,
    marginTop: 4,
  },
  sumRow: { flexDirection: 'row', justifyContent: 'space-between' },
  sumLabel: { fontSize: 12.5, color: colors.slate },
  sumVal: { fontSize: 13.5, fontWeight: '700', color: colors.ink },
  quickAmtRow: { flexDirection: 'row', gap: 8, marginBottom: spacing.md },
  quickChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.sm,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  quickChipText: { fontSize: 12, fontWeight: '600', color: colors.primary },
});
