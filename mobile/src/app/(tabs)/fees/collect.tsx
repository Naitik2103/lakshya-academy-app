import React, { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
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
import { StudentPickerField } from '@/components/fees/StudentPickerField';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { FormField } from '@/components/ui/FormField';
import { LakshyaLogo } from '@/components/ui/LakshyaLogo';
import { OptionPicker } from '@/components/ui/OptionPicker';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { EmptyState } from '@/components/ui/StateViews';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { FeeAssignmentItem, ReceiptItem, StudentDetailResponse } from '@/types/api';
import { formatINR } from '@/utils/format';
import { getStudentDisplayReference } from '@/utils/studentReference';

export default function CollectFeeScreen() {
  const params = useLocalSearchParams<{ studentId?: string; assignmentId?: string }>();
  const queryClient = useQueryClient();
  const { user, hasPermission } = useAuthStore();
  const isStudentOrParent = user?.roleType === 'STUDENT' || user?.roleType === 'PARENT';
  const canCollectCash = !isStudentOrParent && hasPermission('canCollectFees');

  const [studentId, setStudentId] = useState(params.studentId || '');
  const [selectedStudentPreview, setSelectedStudentPreview] = useState<{
    id: string;
    label: string;
  } | null>(null);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState(params.assignmentId || '');
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'ONLINE_GATEWAY'>('CASH');
  const [amountDraft, setAmountDraft] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => Crypto.randomUUID());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const paymentModeLabel = paymentMethod === 'CASH' ? 'Cash' : 'Online';

  const studentDetailQuery = useQuery({
    queryKey: ['student', studentId],
    queryFn: () => apiRequest<StudentDetailResponse>(`/api/students/${studentId}`),
    enabled: canCollectCash && Boolean(studentId),
  });

  const assignments = useMemo(
    () =>
      (studentDetailQuery.data?.feeAssignments ?? []).filter((a) => {
        if (Number(a.remainingAmount) <= 0 || a.status === 'CANCELLED') return false;
        if (a.enrollment) {
          if (
            a.enrollment.isArchived ||
            a.enrollment.status === 'LEFT' ||
            a.enrollment.branch?.isArchived ||
            a.enrollment.branch?.isActive === false ||
            a.enrollment.batch?.isArchived ||
            a.enrollment.batch?.deletedAt
          ) {
            return false;
          }
        }
        return true;
      }),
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

  const collectMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ receipt: ReceiptItem }>('/api/payments/record', {
        method: 'POST',
        body: JSON.stringify({
          studentId,
          feeAssignmentId: assignmentId,
          amount: Number(amount),
          paymentMethod,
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
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to record fee payment');
    },
  });

  if (!canCollectCash) {
    return (
      <View style={styles.flex}>
        <ScreenHeader title="Fee Collection" subtitle="Authorized staff only" showBack />
        <EmptyState
          icon="cash-outline"
          title="Fee Collection Restricted"
          description="Only authorized academy administrators and staff can record student fee payments."
        />
      </View>
    );
  }

  const handleSubmit = () => {
    if (collectMutation.isPending) return;
    setErrorMsg(null);
    const enr = selectedAssignment?.enrollment;
    if (enr) {
      if (enr.status === 'LEFT') {
        setErrorMsg('This student has been withdrawn from the selected batch. New fee payments are blocked.');
        return;
      }
      if (
        enr.isArchived ||
        enr.branch?.isArchived ||
        enr.branch?.isActive === false ||
        enr.batch?.isArchived ||
        enr.batch?.deletedAt
      ) {
        setErrorMsg(
          'Cannot collect payment for an archived enrollment, batch, or branch. Restore the archived record from More → Archive first.'
        );
        return;
      }
    } else {
      if (studentDetailQuery.data?.status === 'LEFT') {
        setErrorMsg('This student has been withdrawn from active enrollment. New fee payments are blocked.');
        return;
      }
      if (
        studentDetailQuery.data?.isArchived ||
        studentDetailQuery.data?.branch?.isArchived ||
        studentDetailQuery.data?.branch?.isActive === false ||
        studentDetailQuery.data?.batch?.isArchived ||
        studentDetailQuery.data?.batch?.deletedAt
      ) {
        setErrorMsg(
          'Cannot collect payment for an archived student, batch, or branch. Restore the archived record from More → Archive first.'
        );
        return;
      }
    }
    if (!studentId || !assignmentId) {
      setErrorMsg('Select a student and pending fee ledger.');
      return;
    }
    const amt = Number(amount);
    if (!amt || amt <= 0) {
      setErrorMsg('Enter a valid positive fee amount.');
      return;
    }
    if (amt > maxRemaining) {
      setErrorMsg(`Amount cannot exceed pending fee balance (${formatINR(maxRemaining)}).`);
      return;
    }

    Alert.alert(
      `Confirm ${paymentModeLabel} Collection`,
      `Record ${paymentModeLabel.toUpperCase()} payment of ${formatINR(amt)} for ${studentDetailQuery.data?.fullName || 'student'} and issue an official receipt?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: `Confirm ${paymentModeLabel} Receipt`, onPress: () => collectMutation.mutate() },
      ]
    );
  };

  const studentDetail = studentDetailQuery.data;

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader
        title="Collect Fee"
        subtitle="Record Cash or Online payment & issue receipt"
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
              <Text style={styles.brandKicker}>LAKSHYA ACADEMY • FEE COUNTER</Text>
              <Text style={styles.brandSub}>Instant verified ledger update & official receipt</Text>
            </View>
          </View>

          <StudentPickerField
            label="Select Student"
            required
            value={studentId}
            enabled={canCollectCash}
            selectedDisplayLabel={
              studentDetail && studentDetail.id === studentId
                ? `${studentDetail.fullName} (${getStudentDisplayReference(studentDetail)})`
                : selectedStudentPreview?.id === studentId
                ? selectedStudentPreview.label
                : undefined
            }
            onSelect={(st) => {
              setStudentId(st.id);
              setSelectedStudentPreview({
                id: st.id,
                label: `${st.fullName} (${getStudentDisplayReference(st)})`,
              });
              setSelectedAssignmentId('');
              setAmountDraft(null);
            }}
          />

          {studentDetail ? (
            <View style={styles.studentInfoBox}>
              <View style={styles.sumRow}>
                <Text style={styles.sumLabel}>Student</Text>
                <Text style={styles.sumVal}>
                  {studentDetail.fullName} ({getStudentDisplayReference(studentDetail)})
                </Text>
              </View>
              <View style={styles.sumRow}>
                <Text style={styles.sumLabel}>Branch</Text>
                <Text style={styles.sumVal}>{studentDetail.branch.name}</Text>
              </View>
              <View style={styles.sumRow}>
                <Text style={styles.sumLabel}>Batch</Text>
                <Text style={styles.sumVal}>{studentDetail.batch.name}</Text>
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
              label: a.enrollment?.batch?.name ? `${a.title} (${a.enrollment.batch.name})` : a.title,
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
          <Text style={styles.modeSectionLabel}>
            Payment Mode <Text style={{ color: colors.overdue }}>*</Text>
          </Text>
          <View style={styles.modeRow}>
            {[
              { value: 'CASH' as const, label: 'Cash', sub: 'Counter receipt', icon: 'cash-outline' as const },
              { value: 'ONLINE_GATEWAY' as const, label: 'Online', sub: 'Recorded manual mode', icon: 'globe-outline' as const },
            ].map((opt) => {
              const active = paymentMethod === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => setPaymentMethod(opt.value)}
                  style={[styles.modeOptionCard, active && styles.modeOptionCardActive]}
                >
                  <View style={[styles.modeIconCircle, active && styles.modeIconCircleActive]}>
                    <Ionicons
                      name={opt.icon}
                      size={18}
                      color={active ? colors.white : colors.primaryDark}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.modeOptionTitle, active && styles.modeOptionTitleActive]}>
                      {opt.label}
                    </Text>
                    <Text style={[styles.modeOptionSub, active && styles.modeOptionSubActive]}>
                      {opt.sub}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>

          <FormField
            label={`${paymentModeLabel} Amount Received (INR)`}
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

          <FormField
            label="Remarks / Notes (Optional)"
            placeholder={`Installment #1 / ${paymentModeLabel} fee payment`}
            value={notes}
            onChangeText={setNotes}
          />

          <Button
            title={`Record ${paymentModeLabel} & Generate Receipt${amount ? ` (${formatINR(Number(amount))})` : ''}`}
            loading={collectMutation.isPending}
            disabled={collectMutation.isPending}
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
  cashModeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.paidBg,
    borderWidth: 1,
    borderColor: colors.paidBorder,
    borderRadius: radius.md,
    padding: 10,
    marginBottom: spacing.md,
  },
  cashIconBox: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cashModeLabel: { fontSize: 10, fontWeight: '700', color: colors.paid, letterSpacing: 0.6 },
  cashModeVal: { fontSize: 13.5, fontWeight: '700', color: colors.ink, marginTop: 1 },
  cashBadge: {
    backgroundColor: colors.paid,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.sm,
  },
  cashBadgeText: { fontSize: 11, fontWeight: '700', color: colors.white, letterSpacing: 0.6 },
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
  modeSectionLabel: { fontSize: 13, fontWeight: '700', color: colors.ink, marginBottom: 8 },
  modeRow: { flexDirection: 'row', gap: 10, marginBottom: spacing.md },
  modeOptionCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 11,
    borderRadius: radius.md,
    borderWidth: 1.3,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    minHeight: 58,
  },
  modeOptionCardActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  modeIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeIconCircleActive: {
    backgroundColor: colors.primary,
  },
  modeOptionTitle: { fontSize: 13.5, fontWeight: '700', color: colors.ink },
  modeOptionTitleActive: { color: colors.primaryDark },
  modeOptionSub: { fontSize: 11, color: colors.slateMuted, marginTop: 1 },
  modeOptionSubActive: { color: colors.primary },
});
