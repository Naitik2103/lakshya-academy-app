import React, { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import * as Crypto from 'expo-crypto';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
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
import { API_BASE_URL, ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { FormField } from '@/components/ui/FormField';
import { LakshyaLogo } from '@/components/ui/LakshyaLogo';
import { OptionPicker } from '@/components/ui/OptionPicker';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type {
  FeeAssignmentItem,
  PaymentMethod,
  RazorpayOrderResponse,
  ReceiptItem,
  StudentDetailResponse,
} from '@/types/api';
import { formatINR } from '@/utils/format';
import {
  buildRazorpayCheckoutOptions,
  loadNativeRazorpayCheckout,
} from '@/utils/razorpayCheckout';

type OnlineMethodChoice = 'UPI' | 'UPI_QR' | 'CARD' | 'NETBANKING';

const ONLINE_METHOD_CHOICES: {
  key: OnlineMethodChoice;
  label: string;
  sub: string;
  icon: keyof typeof Ionicons.glyphMap;
}[] = [
  { key: 'UPI', label: 'UPI Apps', sub: 'GPay, PhonePe, Paytm', icon: 'phone-portrait-outline' },
  { key: 'UPI_QR', label: 'UPI QR Code', sub: 'Scan & Pay dynamically', icon: 'qr-code-outline' },
  { key: 'CARD', label: 'Card', sub: 'Credit / Debit Cards', icon: 'card-outline' },
  { key: 'NETBANKING', label: 'Net Banking', sub: 'All major Indian banks', icon: 'business-outline' },
];

export default function CollectFeeScreen() {
  const params = useLocalSearchParams<{ studentId?: string; assignmentId?: string }>();
  const queryClient = useQueryClient();
  const { user, hasPermission } = useAuthStore();
  const isStudentOrParent = user?.roleType === 'STUDENT' || user?.roleType === 'PARENT';
  const defaultSelfStudentId =
    params.studentId ||
    user?.studentProfile?.id ||
    user?.linkedChildren?.[0]?.id ||
    '';

  const [studentId, setStudentId] = useState(defaultSelfStudentId);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState(params.assignmentId || '');
  const [amountDraft, setAmountDraft] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('ONLINE_GATEWAY');
  const [onlineChoice, setOnlineChoice] = useState<OnlineMethodChoice>('UPI');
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
    enabled: !isStudentOrParent && hasPermission('canCollectFees'),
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
  const maxRemaining = Number(selectedAssignment?.remainingAmount ?? 0);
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
      void queryClient.invalidateQueries();
      router.replace(`/(tabs)/fees/receipts/${res.receipt.id}`);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to record payment');
    },
  });

  const razorpayMutation = useMutation({
    mutationFn: async () => {
      const numericAmt = Number(amount);
      const isFull = Math.abs(numericAmt - maxRemaining) < 0.01;
      const order = await apiRequest<RazorpayOrderResponse>('/api/payments/razorpay/order', {
        method: 'POST',
        body: JSON.stringify({
          studentId,
          feeAssignmentId: assignmentId,
          paymentOption: isFull ? 'FULL' : 'PARTIAL',
          amount: numericAmt,
          preferredMethod: onlineChoice,
          idempotencyKey,
        }),
      });
      return order;
    },
    onSuccess: async (order) => {
      try {
        if (order.status === 'VERIFIED') {
          setIdempotencyKey(Crypto.randomUUID());
          void queryClient.invalidateQueries();
          router.replace({
            pathname: '/(tabs)/fees/payment-status',
            params: { orderId: order.orderId, studentId, assignmentId },
          });
          return;
        }

        // 1. Dynamic Razorpay UPI QR flow when selected and issued by Razorpay QR Code API
        if (order.gatewayMode === 'razorpay_api' && onlineChoice === 'UPI_QR' && order.qrImageUrl) {
          setIdempotencyKey(Crypto.randomUUID());
          router.replace({
            pathname: '/(tabs)/fees/payment-status',
            params: {
              orderId: order.orderId,
              studentId,
              assignmentId,
              mode: order.mode,
              gatewayMode: order.gatewayMode,
              preferredMethod: onlineChoice,
              qrImageUrl: order.qrImageUrl,
              qrExpiresAt: order.qrExpiresAt || '',
              hostedCheckoutUrl: order.hostedCheckoutUrl || '',
            },
          });
          return;
        }

        // 2. Native Razorpay SDK Checkout (EAS Dev/Production APK builds with real Razorpay keys)
        const RazorpayCheckout = loadNativeRazorpayCheckout();

        if (order.gatewayMode === 'razorpay_api' && RazorpayCheckout) {
          const checkoutRes = await RazorpayCheckout.open(
            buildRazorpayCheckoutOptions({
              order,
              description: `Lakshya Academy Fee (${selectedAssignment?.title || order.courseName})`,
              preferredMethod: onlineChoice,
              themeColor: colors.primary,
            })
          );

          await apiRequest('/api/payments/razorpay/verify', {
            method: 'POST',
            body: JSON.stringify({
              orderId: checkoutRes.razorpay_order_id || order.orderId,
              paymentId: checkoutRes.razorpay_payment_id,
              signature: checkoutRes.razorpay_signature,
              methodDetail: onlineChoice,
            }),
          });

          setIdempotencyKey(Crypto.randomUUID());
          await queryClient.invalidateQueries();
          router.replace({
            pathname: '/(tabs)/fees/payment-status',
            params: { orderId: order.orderId, studentId, assignmentId },
          });
          return;
        }

        // 3. Hosted Razorpay Web Checkout in Expo Go / Web when real Razorpay API keys are configured
        if (order.gatewayMode === 'razorpay_api' && order.hostedCheckoutUrl) {
          const returnUrl = Linking.createURL('/(tabs)/fees/payment-status');
          const fullUrl = `${API_BASE_URL}${order.hostedCheckoutUrl}&returnUrl=${encodeURIComponent(returnUrl)}`;
          const authRes = await WebBrowser.openAuthSessionAsync(fullUrl, returnUrl);
          if (authRes.type === 'cancel' || authRes.type === 'dismiss') {
            const currentStatus = await apiRequest<{ status: string }>(
              `/api/payments/razorpay/order/${order.orderId}/status`
            ).catch(() => null);
            if (currentStatus?.status === 'PENDING_VERIFICATION') {
              await apiRequest('/api/payments/razorpay/cancel', {
                method: 'POST',
                body: JSON.stringify({ orderId: order.orderId, reason: 'Hosted checkout dismissed' }),
              }).catch(() => undefined);
            }
          }
          setIdempotencyKey(Crypto.randomUUID());
          await queryClient.invalidateQueries();
          router.replace({
            pathname: '/(tabs)/fees/payment-status',
            params: {
              orderId: order.orderId,
              studentId,
              assignmentId,
              gatewayMode: order.gatewayMode,
              mode: order.mode,
              preferredMethod: onlineChoice,
              hostedCheckoutUrl: order.hostedCheckoutUrl || '',
            },
          });
          return;
        }

        // 4. Local Non-Production Sandbox Mode: route to explicit local test view
        setIdempotencyKey(Crypto.randomUUID());
        router.replace({
          pathname: '/(tabs)/fees/payment-status',
          params: {
            orderId: order.orderId,
            studentId,
            assignmentId,
            mode: order.mode,
            gatewayMode: order.gatewayMode,
            preferredMethod: onlineChoice,
            qrDataUrl: order.qrDataUrl || '',
            qrPayload: order.qrPayload || '',
            simPaymentId: order.testSimulation?.simulatedPaymentId || '',
            simSignature: order.testSimulation?.simulatedSignature || '',
          },
        });
      } catch (sdkErr: unknown) {
        const message =
          typeof sdkErr === 'object' && sdkErr !== null && 'description' in sdkErr
            ? String((sdkErr as { description: unknown }).description)
            : 'Checkout was cancelled or interrupted.';
        const isCancelled = message.toLowerCase().includes('cancel');
        if (isCancelled) {
          await apiRequest('/api/payments/razorpay/cancel', {
            method: 'POST',
            body: JSON.stringify({ orderId: order.orderId, reason: message }),
          }).catch(() => undefined);
        } else {
          await apiRequest('/api/payments/razorpay/fail', {
            method: 'POST',
            body: JSON.stringify({ orderId: order.orderId, reason: message }),
          }).catch(() => undefined);
        }
        setIdempotencyKey(Crypto.randomUUID());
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

  const isSubmitting = manualMutation.isPending || razorpayMutation.isPending;

  const handleSubmit = () => {
    if (isSubmitting) return;
    setErrorMsg(null);
    if (!studentId || !assignmentId) {
      setErrorMsg('Select a student and pending fee ledger.');
      return;
    }
    const amt = Number(amount);
    if (!amt || amt <= 0) {
      setErrorMsg('Enter a valid positive payment amount.');
      return;
    }
    if (amt > maxRemaining) {
      setErrorMsg(`Amount cannot exceed pending fee balance (${formatINR(maxRemaining)}).`);
      return;
    }

    if (isStudentOrParent || paymentMethod === 'ONLINE_GATEWAY') {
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

  const studentDetail = studentDetailQuery.data;

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader
        title={isStudentOrParent ? 'Pay Academy Fees' : 'Collect Fee'}
        subtitle="Server-verified Razorpay checkout & official receipt"
        showBack
      />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {errorMsg ? (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{errorMsg}</Text>
          </View>
        ) : null}

        <EditorialCard accent="primary" style={styles.card}>
          <View style={styles.brandStrip}>
            <LakshyaLogo size={38} bordered borderRadius={8} padding={2} />
            <View style={{ flex: 1 }}>
              <Text style={styles.brandKicker}>LAKSHYA ACADEMY • FEE CHECKOUT</Text>
              <Text style={styles.brandSub}>Authoritative server amount & encrypted verification</Text>
            </View>
          </View>

          {!isStudentOrParent ? (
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
          ) : user?.linkedChildren && user.linkedChildren.length > 1 ? (
            <OptionPicker
              label="Select Child"
              required
              value={studentId}
              onSelect={(val) => {
                setStudentId(val);
                setSelectedAssignmentId('');
                setAmountDraft(null);
              }}
              options={user.linkedChildren.map((ch) => ({
                label: `${ch.fullName} (${ch.studentCode})`,
                subtitle: ch.course?.name || '',
                value: ch.id,
              }))}
            />
          ) : null}

          {studentDetail ? (
            <View style={styles.studentInfoBox}>
              <View style={styles.sumRow}>
                <Text style={styles.sumLabel}>Student</Text>
                <Text style={styles.sumVal}>
                  {studentDetail.fullName} ({studentDetail.studentCode})
                </Text>
              </View>
              <View style={styles.sumRow}>
                <Text style={styles.sumLabel}>Batch & Course</Text>
                <Text style={styles.sumVal}>
                  {studentDetail.batch.name} • {studentDetail.course.name}
                </Text>
              </View>
              <View style={styles.sumRow}>
                <Text style={styles.sumLabel}>Academic Year</Text>
                <Text style={styles.sumVal}>{studentDetail.academicYear?.name || '2026-27'}</Text>
              </View>
            </View>
          ) : null}

          <OptionPicker
            label="Fee Ledger / Installment"
            required
            value={assignmentId}
            onSelect={(val) => {
              setSelectedAssignmentId(val);
              const found = assignments.find((a) => a.id === val);
              setAmountDraft(found ? String(found.remainingAmount) : null);
            }}
            options={assignments.map((a) => ({
              label: a.title,
              subtitle: `Pending: ${formatINR(a.remainingAmount)}`,
              value: a.id,
            }))}
            placeholder={studentId ? 'No pending fee dues for this student' : 'Select student first'}
          />

          {selectedAssignment ? (
            <View style={styles.summaryBox}>
              <View style={styles.sumRow}>
                <Text style={styles.sumLabel}>Total Course Fees</Text>
                <Text style={[styles.sumVal, typography.tabular]}>
                  {formatINR(selectedAssignment.totalPayable)}
                </Text>
              </View>
              <View style={styles.sumRow}>
                <Text style={styles.sumLabel}>Previously Paid</Text>
                <Text style={[styles.sumVal, typography.tabular, { color: colors.paid }]}>
                  {formatINR(selectedAssignment.paidAmount)}
                </Text>
              </View>
              <View style={styles.sumRow}>
                <Text style={[styles.sumLabel, { fontWeight: '700', color: colors.primaryDark }]}>
                  Pending Fee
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
            label="Amount to Pay (INR)"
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
                <Text style={styles.quickChipText}>
                  Full Pending ({formatINR(selectedAssignment.remainingAmount)})
                </Text>
              </Pressable>
              {maxRemaining >= 1000 ? (
                <Pressable onPress={() => setAmountDraft('1000')} style={styles.quickChip}>
                  <Text style={styles.quickChipText}>Partial ₹1,000</Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => setAmountDraft(String(Math.max(1, Math.round(maxRemaining / 2))))}
                style={styles.quickChip}
              >
                <Text style={styles.quickChipText}>50% Partial</Text>
              </Pressable>
            </View>
          ) : null}

          {!isStudentOrParent ? (
            <OptionPicker
              label="Collection Mode"
              required
              value={paymentMethod}
              onSelect={(v) => setPaymentMethod(v as PaymentMethod)}
              options={[
                { label: 'Razorpay Online (UPI / QR / Card / NetBanking)', value: 'ONLINE_GATEWAY' },
                { label: 'Cash Counter', value: 'CASH' },
                { label: 'Direct UPI Transfer', value: 'UPI' },
                { label: 'Bank Transfer (NEFT / IMPS)', value: 'BANK_TRANSFER' },
                { label: 'Cheque', value: 'CHEQUE' },
              ]}
            />
          ) : null}

          {isStudentOrParent || paymentMethod === 'ONLINE_GATEWAY' ? (
            <View style={{ marginBottom: spacing.md }}>
              <Text style={styles.methodTitle}>Choose Razorpay Payment Method</Text>
              <View style={styles.methodGrid}>
                {ONLINE_METHOD_CHOICES.map((m) => {
                  const selected = m.key === onlineChoice;
                  return (
                    <Pressable
                      key={m.key}
                      onPress={() => setOnlineChoice(m.key)}
                      style={[styles.methodCard, selected && styles.methodCardActive]}
                    >
                      <Ionicons
                        name={m.icon}
                        size={18}
                        color={selected ? colors.primaryDark : colors.slateMuted}
                      />
                      <Text style={[styles.methodLabel, selected && { color: colors.primaryDark }]}>
                        {m.label}
                      </Text>
                      <Text style={styles.methodSub}>{m.sub}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : (
            <FormField
              label="Transaction / Reference Number (Optional)"
              placeholder="UTR / UPI Ref / Cheque No."
              value={referenceNumber}
              onChangeText={setReferenceNumber}
            />
          )}

          {!isStudentOrParent && paymentMethod !== 'ONLINE_GATEWAY' ? (
            <FormField
              label="Remarks / Notes (Optional)"
              placeholder="Installment #1 / Term fee"
              value={notes}
              onChangeText={setNotes}
            />
          ) : null}

          <Button
            title={
              isStudentOrParent || paymentMethod === 'ONLINE_GATEWAY'
                ? `Pay Now ${amount ? formatINR(Number(amount)) : ''}`
                : 'Verify & Issue Official Receipt'
            }
            loading={isSubmitting}
            disabled={isSubmitting}
            onPress={handleSubmit}
          />
        </EditorialCard>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 36 },
  card: { marginBottom: spacing.base },
  brandStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingBottom: 12,
    marginBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceAlt,
  },
  brandKicker: { fontSize: 10.5, fontWeight: '700', color: colors.primaryDark, letterSpacing: 0.7 },
  brandSub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  studentInfoBox: {
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.md,
    padding: 10,
    gap: 5,
    marginBottom: spacing.md,
  },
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
  sumRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  sumLabel: { fontSize: 12.5, color: colors.slate },
  sumVal: { fontSize: 13, fontWeight: '700', color: colors.ink, textAlign: 'right', flexShrink: 1 },
  quickAmtRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.md },
  quickChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.sm,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
  },
  quickChipText: { fontSize: 12, fontWeight: '600', color: colors.primaryDark },
  methodTitle: { fontSize: 12.5, fontWeight: '700', color: colors.ink, marginBottom: 8 },
  methodGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  methodCard: {
    width: '48.4%',
    padding: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
    gap: 3,
  },
  methodCardActive: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primary,
  },
  methodLabel: { fontSize: 13, fontWeight: '700', color: colors.ink, marginTop: 2 },
  methodSub: { fontSize: 11, color: colors.slateMuted },
});
