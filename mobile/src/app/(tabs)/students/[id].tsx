import React, { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import {
  Alert,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { API_BASE_URL, ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { FormField } from '@/components/ui/FormField';
import { OptionPicker } from '@/components/ui/OptionPicker';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { StudentDetailResponse, StudentStatus } from '@/types/api';
import { downloadAndShareBackendFile } from '@/utils/files';
import { formatDate, formatINR, formatPaymentMethod } from '@/utils/format';
import {
  type EditStudentFormState,
  evaluateEditStudentForm,
  splitStudentFullName,
} from '@/utils/studentValidation';

export default function StudentProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { hasPermission, isAdmin } = useAuthStore();
  const [exportingPdf, setExportingPdf] = useState(false);
  const [creatingLink, setCreatingLink] = useState(false);
  const [retryFeedback, setRetryFeedback] = useState<{
    type: 'ok' | 'err';
    message: string;
  } | null>(null);
  const [linkModalData, setLinkModalData] = useState<{
    token: string;
    portalUrl: string;
    deepLinkUrl: string;
    qrDataUrl: string | null;
    communicationMessage: string;
  } | null>(null);

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editInitialState, setEditInitialState] = useState<EditStudentFormState>({
    firstName: '',
    lastName: '',
    fatherName: '',
    motherName: '',
    mobile: '',
    alternateMobile: '',
    status: 'ACTIVE',
  });
  const [editFirstName, setEditFirstName] = useState('');
  const [editLastName, setEditLastName] = useState('');
  const [editFatherName, setEditFatherName] = useState('');
  const [editMotherName, setEditMotherName] = useState('');
  const [editMobile, setEditMobile] = useState('');
  const [editAlternateMobile, setEditAlternateMobile] = useState('');
  const [selectedStatus, setSelectedStatus] = useState<StudentStatus>('ACTIVE');
  const [editTouched, setEditTouched] = useState<Record<string, boolean>>({});
  const [editSubmitted, setEditSubmitted] = useState(false);
  const [editServerError, setEditServerError] = useState<string | null>(null);

  const [adjustAssignmentId, setAdjustAssignmentId] = useState<string | null>(null);
  const [discountInput, setDiscountInput] = useState('0');
  const [scholarshipInput, setScholarshipInput] = useState('0');
  const [chargesInput, setChargesInput] = useState('0');
  const [notesInput, setNotesInput] = useState('');

  const profileQuery = useQuery({
    queryKey: ['student', id],
    queryFn: () => apiRequest<StudentDetailResponse>(`/api/students/${id}`),
    enabled: Boolean(id),
  });

  const editEvaluation = evaluateEditStudentForm(
    {
      firstName: editFirstName,
      lastName: editLastName,
      fatherName: editFatherName,
      motherName: editMotherName,
      mobile: editMobile,
      alternateMobile: editAlternateMobile,
      status: selectedStatus,
    },
    editInitialState
  );
  const editValidationErrors = editEvaluation.errors;

  const editMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiRequest(`/api/students/${id}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setEditModalOpen(false);
      setEditServerError(null);
      void queryClient.invalidateQueries({ queryKey: ['student', id] });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      Alert.alert('Student Updated', 'Student details have been saved.');
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        const msg = err.details?.length
          ? err.details.map((d) => d.message).join('\n')
          : err.message;
        setEditServerError(msg);
        return;
      }
      setEditServerError('Unable to update student details');
    },
  });

  const adjustMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/fees/assignments/${adjustAssignmentId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          discountAmount: Number(discountInput || 0),
          scholarshipAmount: Number(scholarshipInput || 0),
          additionalCharges: Number(chargesInput || 0),
          notes: notesInput.trim() || undefined,
        }),
      }),
    onSuccess: () => {
      setAdjustAssignmentId(null);
      void queryClient.invalidateQueries({ queryKey: ['student', id] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      Alert.alert('Ledger Updated', 'Fee adjustments recalculated and logged.');
    },
    onError: (err) => {
      Alert.alert('Adjustment Error', err instanceof ApiError ? err.message : 'Failed to update fee');
    },
  });

  const retryOnboardingMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ onboarding: { status: string; message: string } }>(
        `/api/students/${id}/retry-onboarding`,
        { method: 'POST' }
      ),
    onMutate: () => {
      setRetryFeedback(null);
    },
    onSuccess: async (res) => {
      setRetryFeedback({ type: 'ok', message: res.onboarding.message });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['student', id] }),
        queryClient.invalidateQueries({ queryKey: ['students'] }),
      ]);
      await profileQuery.refetch();
      Alert.alert('Welcome Email Sent', res.onboarding.message);
    },
    onError: (err) => {
      const message =
        err instanceof ApiError ? err.message : 'Unable to send welcome email right now.';
      setRetryFeedback({ type: 'err', message });
      Alert.alert('Retry Failed', message);
    },
  });

  if (profileQuery.isLoading) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Student Profile" showBack />
        <LoadingState />
      </View>
    );
  }

  if (profileQuery.isError || !profileQuery.data) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Student Profile" showBack />
        <ErrorState
          message={profileQuery.error instanceof Error ? profileQuery.error.message : undefined}
          onRetry={() => void profileQuery.refetch()}
        />
      </View>
    );
  }

  const s = profileQuery.data;
  const totalPayable = s.feeAssignments.reduce((acc, f) => acc + Number(f.totalPayable), 0);
  const totalPaid = s.feeAssignments.reduce((acc, f) => acc + Number(f.paidAmount), 0);
  const totalRemaining = s.feeAssignments.reduce((acc, f) => acc + Number(f.remainingAmount), 0);
  const needsOnboardingRetry = Boolean(s.email?.trim()) && (!s.userId || s.user?.isActive === false);
  const showAdminRetryOnboarding = isAdmin() && needsOnboardingRetry;

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={s.fullName}
        subtitle={`${s.studentCode} • ${s.batch.name}`}
        showBack
        rightSlot={
          hasPermission('canEditStudents') ? (
            <Pressable
              onPress={() => {
                const { firstName, lastName } = splitStudentFullName(s.fullName);
                const snapshot: EditStudentFormState = {
                  firstName,
                  lastName,
                  fatherName: s.fatherName || s.parents[0]?.parent.fullName || '',
                  motherName: s.motherName || '',
                  mobile: s.mobile || '',
                  alternateMobile: s.alternateMobile || '',
                  status: s.status,
                };
                setEditInitialState(snapshot);
                setEditFirstName(snapshot.firstName);
                setEditLastName(snapshot.lastName);
                setEditFatherName(snapshot.fatherName);
                setEditMotherName(snapshot.motherName);
                setEditMobile(snapshot.mobile);
                setEditAlternateMobile(snapshot.alternateMobile);
                setSelectedStatus(s.status);
                setEditTouched({});
                setEditSubmitted(false);
                setEditServerError(null);
                setEditModalOpen(true);
              }}
              style={styles.headerAction}
            >
              <Ionicons name="create-outline" size={18} color={colors.primary} />
            </Pressable>
          ) : null
        }
      />

      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={
          <RefreshControl
            refreshing={profileQuery.isRefetching}
            onRefresh={() => void profileQuery.refetch()}
            tintColor={colors.primary}
          />
        }
      >
        {/* Financial Overview Card */}
        <EditorialCard accent="primary" style={styles.card}>
          <View style={styles.topMeta}>
            <StatusBadge label={s.status} />
            <Text style={styles.branchTag}>{s.branch.name}</Text>
          </View>

          <View style={styles.financeRow}>
            <View style={styles.finCol}>
              <Text style={styles.finLabel}>Total Payable</Text>
              <Text style={[styles.finVal, typography.tabular]}>{formatINR(totalPayable)}</Text>
            </View>
            <View style={styles.finCol}>
              <Text style={styles.finLabel}>Paid</Text>
              <Text style={[styles.finVal, typography.tabular, { color: colors.paid }]}>
                {formatINR(totalPaid)}
              </Text>
            </View>
            <View style={styles.finCol}>
              <Text style={styles.finLabel}>Remaining</Text>
              <Text
                style={[
                  styles.finVal,
                  typography.tabular,
                  { color: totalRemaining > 0 ? colors.overdue : colors.paid },
                ]}
              >
                {formatINR(totalRemaining)}
              </Text>
            </View>
          </View>

          {hasPermission('canCollectFees') && totalRemaining > 0 ? (
            <View style={{ gap: 10, marginTop: 14 }}>
              <Button
                title="Collect Fee Payment"
                icon={<Ionicons name="cash-outline" size={18} color={colors.white} />}
                onPress={() =>
                  router.push({
                    pathname: '/(tabs)/fees/collect',
                    params: { studentId: s.id },
                  })
                }
              />
              <Button
                title="Payment Link & QR Code"
                variant="accent"
                compact
                loading={creatingLink}
                icon={<Ionicons name="qr-code-outline" size={17} color={colors.ink} />}
                onPress={() => {
                  const targetAssignment = s.feeAssignments.find((f) => Number(f.remainingAmount) > 0);
                  if (!targetAssignment) return;
                  void (async () => {
                    try {
                      setCreatingLink(true);
                      const created = await apiRequest<{
                        token: string;
                        urlPath: string;
                        portalUrl: string;
                        deepLinkUrl: string;
                        qrDataUrl: string | null;
                        communicationMessage: string;
                      }>('/api/payment-links', {
                        method: 'POST',
                        body: JSON.stringify({
                          studentId: s.id,
                          feeAssignmentId: targetAssignment.id,
                          allowPartial: true,
                          expiresInHours: 72,
                          portalBaseUrl: API_BASE_URL,
                        }),
                      });
                      setLinkModalData({
                        token: created.token,
                        portalUrl: created.portalUrl || `${API_BASE_URL}${created.urlPath}`,
                        deepLinkUrl: created.deepLinkUrl,
                        qrDataUrl: created.qrDataUrl,
                        communicationMessage: created.communicationMessage,
                      });
                    } catch (err) {
                      Alert.alert(
                        'Payment Link Error',
                        err instanceof ApiError ? err.message : 'Unable to create payment link'
                      );
                    } finally {
                      setCreatingLink(false);
                    }
                  })();
                }}
              />
            </View>
          ) : null}
          <Button
            title="Download Student Profile & Ledger PDF"
            variant="secondary"
            compact
            loading={exportingPdf}
            icon={<Ionicons name="document-text-outline" size={17} color={colors.primaryDark} />}
            onPress={() => {
              void (async () => {
                try {
                  setExportingPdf(true);
                  const safeCode = s.studentCode.replace(/[^A-Za-z0-9_-]/g, '-');
                  await downloadAndShareBackendFile({
                    path: `/api/students/${s.id}/pdf`,
                    filename: `Lakshya_Academy_Student_${safeCode}.pdf`,
                    mimeType: 'application/pdf',
                    dialogTitle: `Share Student Report (${s.studentCode})`,
                  });
                } catch (err) {
                  Alert.alert('PDF Error', err instanceof Error ? err.message : 'Unable to generate PDF');
                } finally {
                  setExportingPdf(false);
                }
              })();
            }}
            style={{ marginTop: 10 }}
          />
        </EditorialCard>

        {/* Personal & Academic Info */}
        <EditorialCard style={styles.card}>
          <Text style={styles.sectionTitle}>Student & Guardian Details</Text>
          <InfoRow label="Course" value={s.course.name} />
          <InfoRow label="Batch / Class" value={`${s.batch.name} (${s.academicClass.name})`} />
          <InfoRow label="Father's Name" value={s.fatherName || s.parents[0]?.parent.fullName || '—'} />
          {s.motherName ? <InfoRow label="Mother's Name" value={s.motherName} /> : null}
          <InfoRow label="Mobile" value={s.mobile} />
          {s.alternateMobile ? <InfoRow label="Alternate Mobile" value={s.alternateMobile} /> : null}
          <InfoRow label="Email" value={s.email || '—'} />
          <InfoRow label="Admission Date" value={formatDate(s.admissionDate)} />
          <InfoRow label="Address" value={s.address || '—'} />
        </EditorialCard>

        {isAdmin() && (showAdminRetryOnboarding || retryFeedback) ? (
          <EditorialCard
            accent={retryFeedback?.type === 'ok' ? 'primary' : 'overdue'}
            style={styles.card}
          >
            <View style={styles.onboardingHeader}>
              <Text style={styles.sectionTitle}>Student Portal Onboarding</Text>
              <StatusBadge
                label={retryFeedback?.type === 'ok' && !needsOnboardingRetry ? 'ACTIVE' : 'PENDING'}
                tone={retryFeedback?.type === 'ok' && !needsOnboardingRetry ? 'paid' : 'partial'}
              />
            </View>
            <Text style={styles.onboardingHint}>
              {showAdminRetryOnboarding
                ? `Portal login is currently disabled because welcome email onboarding has not completed for ${s.email}. Student admission and fee records are saved.`
                : retryFeedback?.message}
            </Text>
            {retryFeedback && showAdminRetryOnboarding ? (
              <View
                style={[
                  styles.onboardingAlert,
                  retryFeedback.type === 'ok' ? styles.onboardingOkBox : styles.onboardingErrBox,
                ]}
              >
                <Text
                  style={[
                    styles.onboardingAlertText,
                    { color: retryFeedback.type === 'ok' ? colors.primaryDark : colors.overdue },
                  ]}
                >
                  {retryFeedback.message}
                </Text>
              </View>
            ) : null}
            {showAdminRetryOnboarding ? (
              <Button
                title="Retry Welcome Email"
                variant="secondary"
                compact
                icon={<Ionicons name="mail-outline" size={16} color={colors.primaryDark} />}
                onPress={() => {
                  if (!retryOnboardingMutation.isPending) {
                    retryOnboardingMutation.mutate();
                  }
                }}
                loading={retryOnboardingMutation.isPending}
                disabled={retryOnboardingMutation.isPending}
                style={{ marginTop: 10 }}
              />
            ) : null}
          </EditorialCard>
        ) : null}

        {/* Fee Assignments / Installments */}
        <EditorialCard style={styles.card}>
          <Text style={styles.sectionTitle}>Fee Ledger & Installments</Text>
          {s.feeAssignments.length === 0 ? (
            <Text style={styles.muted}>No fee assignments configured.</Text>
          ) : (
            s.feeAssignments.map((fa) => (
              <View key={fa.id} style={styles.itemBlock}>
                <View style={styles.itemHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemTitle}>{fa.title}</Text>
                    <Text style={styles.itemSub}>Due {formatDate(fa.dueDate)}</Text>
                  </View>
                  <StatusBadge label={fa.status} />
                </View>
                <View style={styles.ledgerGrid}>
                  <Text style={styles.ledgerMeta}>Base: {formatINR(fa.baseAmount)}</Text>
                  <Text style={styles.ledgerMeta}>
                    Discount: {formatINR(Number(fa.discountAmount) + Number(fa.scholarshipAmount))}
                  </Text>
                  <Text style={styles.ledgerMeta}>Paid: {formatINR(fa.paidAmount)}</Text>
                  <Text style={[styles.ledgerMeta, { fontWeight: '700', color: colors.ink }]}>
                    Due: {formatINR(fa.remainingAmount)}
                  </Text>
                </View>

                <View style={styles.itemActions}>
                  {hasPermission('canApplyDiscounts') ? (
                    <Button
                      title="Adjust Fee"
                      variant="secondary"
                      compact
                      onPress={() => {
                        setAdjustAssignmentId(fa.id);
                        setDiscountInput(String(fa.discountAmount));
                        setScholarshipInput(String(fa.scholarshipAmount));
                        setChargesInput(String(fa.additionalCharges));
                        setNotesInput(fa.notes || '');
                      }}
                    />
                  ) : null}
                  {hasPermission('canCollectFees') && Number(fa.remainingAmount) > 0 ? (
                    <Button
                      title="Collect"
                      compact
                      onPress={() =>
                        router.push({
                          pathname: '/(tabs)/fees/collect',
                          params: { studentId: s.id, assignmentId: fa.id },
                        })
                      }
                    />
                  ) : null}
                </View>
              </View>
            ))
          )}
        </EditorialCard>

        {/* Payment History */}
        <EditorialCard style={styles.card}>
          <Text style={styles.sectionTitle}>Payment History ({s.payments.length})</Text>
          {s.payments.length === 0 ? (
            <Text style={styles.muted}>No payments recorded yet.</Text>
          ) : (
            s.payments.map((p) => (
              <View key={p.id} style={styles.payRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemTitle}>
                    {formatPaymentMethod(p.paymentMethod)}
                    {p.isRefund ? ' (Refund)' : p.isCorrection ? ' (Correction)' : ''}
                  </Text>
                  <Text style={styles.itemSub}>
                    {formatDate(p.paymentDate)} • Ref: {p.referenceNumber || '—'}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Text
                    style={[
                      styles.payAmt,
                      typography.tabular,
                      { color: Number(p.amount) < 0 ? colors.overdue : colors.paid },
                    ]}
                  >
                    {formatINR(p.amount)}
                  </Text>
                  {p.receipt ? (
                    <Pressable onPress={() => router.push(`/(tabs)/fees/receipts/${p.receipt!.id}`)}>
                      <Text style={styles.receiptLink}>Receipt {p.receipt.receiptNumber}</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            ))
          )}
        </EditorialCard>

        {/* Receipts */}
        <EditorialCard style={styles.card}>
          <Text style={styles.sectionTitle}>Official Receipts ({s.receipts.length})</Text>
          {s.receipts.length === 0 ? (
            <Text style={styles.muted}>Receipts appear here once payments are verified.</Text>
          ) : (
            s.receipts.map((r) => (
              <Pressable
                key={r.id}
                onPress={() => router.push(`/(tabs)/fees/receipts/${r.id}`)}
                style={styles.payRow}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemTitle}>{r.receiptNumber}</Text>
                  <Text style={styles.itemSub}>
                    {formatDate(r.paymentDate)} • {formatPaymentMethod(r.paymentMethod)}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={[styles.payAmt, typography.tabular]}>{formatINR(r.amountPaid)}</Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.slateMuted} />
                </View>
              </Pressable>
            ))
          )}
        </EditorialCard>
      </ScrollView>

      {/* Edit Student Modal */}
      <Modal visible={editModalOpen} transparent animationType="slide" onRequestClose={() => setEditModalOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setEditModalOpen(false)}>
          <Pressable style={[styles.modalCard, { maxHeight: '86%' }]} onPress={() => undefined}>
            <Text style={typography.h2}>Edit Student Details</Text>
            {editServerError ? (
              <View style={[styles.onboardingAlert, styles.onboardingErrBox]}>
                <Text style={[styles.onboardingAlertText, { color: colors.overdue }]}>
                  {editServerError}
                </Text>
              </View>
            ) : null}
            <ScrollView style={{ marginTop: 12 }} keyboardShouldPersistTaps="handled">
              <FormField
                label="First Name"
                required
                keyboardType="default"
                autoCapitalize="words"
                value={editFirstName}
                onChangeText={setEditFirstName}
                onBlur={() => setEditTouched((prev) => ({ ...prev, firstName: true }))}
                error={
                  editSubmitted || editTouched.firstName
                    ? (editValidationErrors.firstName ?? undefined)
                    : undefined
                }
              />
              <FormField
                label="Last Name"
                required
                keyboardType="default"
                autoCapitalize="words"
                value={editLastName}
                onChangeText={setEditLastName}
                onBlur={() => setEditTouched((prev) => ({ ...prev, lastName: true }))}
                error={
                  editSubmitted || editTouched.lastName
                    ? (editValidationErrors.lastName ?? undefined)
                    : undefined
                }
              />
              <FormField
                label="Father's Name"
                required
                keyboardType="default"
                autoCapitalize="words"
                value={editFatherName}
                onChangeText={setEditFatherName}
                onBlur={() => setEditTouched((prev) => ({ ...prev, fatherName: true }))}
                error={
                  editSubmitted || editTouched.fatherName
                    ? (editValidationErrors.fatherName ?? undefined)
                    : undefined
                }
              />
              <FormField
                label="Mother's Name (Optional)"
                keyboardType="default"
                autoCapitalize="words"
                value={editMotherName}
                onChangeText={setEditMotherName}
                onBlur={() => setEditTouched((prev) => ({ ...prev, motherName: true }))}
                error={
                  editSubmitted || editTouched.motherName
                    ? (editValidationErrors.motherName ?? undefined)
                    : undefined
                }
              />
              <FormField
                label="Mobile Number"
                required
                keyboardType="number-pad"
                maxLength={10}
                value={editMobile}
                onChangeText={setEditMobile}
                onBlur={() => setEditTouched((prev) => ({ ...prev, mobile: true }))}
                error={
                  editSubmitted || editTouched.mobile
                    ? (editValidationErrors.mobile ?? undefined)
                    : undefined
                }
              />
              <FormField
                label="Alternate Mobile (Optional)"
                keyboardType="number-pad"
                maxLength={10}
                value={editAlternateMobile}
                onChangeText={setEditAlternateMobile}
                onBlur={() => setEditTouched((prev) => ({ ...prev, alternateMobile: true }))}
                error={
                  editSubmitted || editTouched.alternateMobile
                    ? (editValidationErrors.alternateMobile ?? undefined)
                    : undefined
                }
              />
              <OptionPicker
                label="Enrollment Status"
                value={selectedStatus}
                onSelect={(v) => setSelectedStatus(v as StudentStatus)}
                options={[
                  { label: 'Active', value: 'ACTIVE' },
                  { label: 'Inactive', value: 'INACTIVE' },
                  { label: 'Completed', value: 'COMPLETED' },
                  { label: 'Left', value: 'LEFT' },
                ]}
              />
            </ScrollView>
            <View style={styles.modalBtns}>
              <Button title="Cancel" variant="secondary" compact onPress={() => setEditModalOpen(false)} style={{ flex: 1 }} />
              <Button
                title="Save Changes"
                compact
                loading={editMutation.isPending}
                onPress={() => {
                  setEditSubmitted(true);
                  setEditServerError(null);
                  if (editEvaluation.hasErrors) return;
                  if (Object.keys(editEvaluation.payload).length === 0) {
                    setEditModalOpen(false);
                    return;
                  }
                  editMutation.mutate(editEvaluation.payload);
                }}
                style={{ flex: 1 }}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Fee Adjustment Modal */}
      <Modal visible={Boolean(adjustAssignmentId)} transparent animationType="slide" onRequestClose={() => setAdjustAssignmentId(null)}>
        <Pressable style={styles.backdrop} onPress={() => setAdjustAssignmentId(null)}>
          <Pressable style={styles.modalCard} onPress={() => undefined}>
            <Text style={typography.h2}>Fee Discount & Adjustment</Text>
            <Text style={styles.muted}>Updates payable balance and writes an audit entry.</Text>
            <View style={{ marginTop: 12 }}>
              <FormField label="Discount (INR)" keyboardType="numeric" value={discountInput} onChangeText={setDiscountInput} />
              <FormField label="Scholarship (INR)" keyboardType="numeric" value={scholarshipInput} onChangeText={setScholarshipInput} />
              <FormField label="Additional Charges (INR)" keyboardType="numeric" value={chargesInput} onChangeText={setChargesInput} />
              <FormField label="Reason / Notes" value={notesInput} onChangeText={setNotesInput} />
            </View>
            <View style={styles.modalBtns}>
              <Button title="Cancel" variant="secondary" compact onPress={() => setAdjustAssignmentId(null)} style={{ flex: 1 }} />
              <Button
                title="Apply"
                compact
                loading={adjustMutation.isPending}
                onPress={() => adjustMutation.mutate()}
                style={{ flex: 1 }}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Payment Link & QR Code Modal */}
      <Modal
        visible={Boolean(linkModalData)}
        transparent
        animationType="fade"
        onRequestClose={() => setLinkModalData(null)}
      >
        <Pressable style={styles.backdrop} onPress={() => setLinkModalData(null)}>
          <Pressable style={styles.modalCard} onPress={() => undefined}>
            <Text style={typography.h2}>OTP Payment Link & QR</Text>
            <Text style={styles.muted}>
              {s.fullName} ({s.studentCode}) • Pending: {formatINR(totalRemaining)}
            </Text>
            {linkModalData?.qrDataUrl ? (
              <View style={styles.linkQrWrap}>
                <Image source={{ uri: linkModalData.qrDataUrl }} style={styles.linkQrImg} />
                <Text style={styles.linkQrHint}>
                  Student/parent scans QR or opens URL and verifies via OTP
                </Text>
              </View>
            ) : null}
            <View style={styles.linkUrlBox}>
              <Text style={styles.linkUrlTxt} selectable numberOfLines={2}>
                {linkModalData?.portalUrl}
              </Text>
            </View>
            <View style={{ gap: 8, marginTop: 12 }}>
              <Button
                title="Share Link & Message (WhatsApp/SMS)"
                icon={<Ionicons name="share-social-outline" size={17} color={colors.white} />}
                onPress={() => {
                  if (!linkModalData) return;
                  void Share.share({
                    message: linkModalData.communicationMessage,
                    title: `Fee Payment Link - ${s.studentCode}`,
                  });
                }}
              />
              <Button
                title="Preview OTP Payment Screen"
                variant="secondary"
                compact
                onPress={() => {
                  const tok = linkModalData?.token;
                  setLinkModalData(null);
                  if (tok) {
                    router.push({ pathname: '/(auth)/pay-link' as never, params: { token: tok } } as never);
                  }
                }}
              />
              <Button title="Close" variant="secondary" compact onPress={() => setLinkModalData(null)} />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoVal}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 36 },
  card: { marginBottom: spacing.base },
  headerAction: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topMeta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  branchTag: { fontSize: 12, fontWeight: '600', color: colors.slate },
  financeRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  finCol: { flex: 1 },
  finLabel: { fontSize: 11.5, color: colors.slateMuted },
  finVal: { fontSize: 16.5, fontWeight: '700', color: colors.ink, marginTop: 2 },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.primary, marginBottom: 10 },
  muted: { fontSize: 13, color: colors.slateMuted },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 7,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
    gap: 12,
  },
  infoLabel: { fontSize: 12.5, color: colors.slateMuted, width: 110 },
  infoVal: { flex: 1, fontSize: 13, fontWeight: '600', color: colors.ink, textAlign: 'right' },
  itemBlock: {
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
    paddingTop: 10,
    marginTop: 10,
  },
  itemHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  itemTitle: { fontSize: 14, fontWeight: '600', color: colors.ink },
  itemSub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  ledgerGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 },
  ledgerMeta: { fontSize: 12, color: colors.slate },
  itemActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  payRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
    gap: 10,
  },
  payAmt: { fontSize: 14.5, fontWeight: '700', color: colors.ink },
  receiptLink: { fontSize: 12, fontWeight: '700', color: colors.primary },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.45)',
    justifyContent: 'center',
    padding: spacing.base,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  modalBtns: { flexDirection: 'row', gap: 10, marginTop: 8 },
  linkQrWrap: {
    alignItems: 'center',
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.md,
    padding: 12,
    marginTop: 12,
  },
  linkQrImg: { width: 175, height: 175, borderRadius: 6, backgroundColor: colors.white },
  linkQrHint: { fontSize: 11.5, color: colors.slateMuted, textAlign: 'center', marginTop: 6 },
  linkUrlBox: {
    marginTop: 10,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    padding: 8,
  },
  linkUrlTxt: { fontSize: 11.5, color: colors.ink, fontWeight: '500' },
  onboardingHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  onboardingHint: {
    fontSize: 12.5,
    color: colors.slateMuted,
    lineHeight: 18,
  },
  onboardingAlert: {
    borderRadius: radius.sm,
    borderWidth: 1,
    padding: 10,
    marginTop: 10,
  },
  onboardingOkBox: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primaryBorder,
  },
  onboardingErrBox: {
    backgroundColor: colors.overdueBg,
    borderColor: colors.overdueBorder,
  },
  onboardingAlertText: {
    fontSize: 12.5,
    fontWeight: '500',
    lineHeight: 17,
  },
});
