import React, { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import {
  Alert,
  Modal,
  Pressable,
  RefreshControl,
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
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type {
  ArchiveStudentResponse,
  BatchItem,
  EnrollExistingStudentResponse,
  RestoreStudentResponse,
  StudentBatchEnrollmentItem,
  StudentDetailResponse,
  StudentStatus,
  StudentType,
} from '@/types/api';
import { invalidateArchiveLifecycleQueries } from '@/utils/batchActions';
import { downloadAndShareBackendFile } from '@/utils/files';
import { formatDate, formatINR, formatPaymentMethod, formatStudentType } from '@/utils/format';
import { getStudentDisplayReference } from '@/utils/studentReference';
import {
  type EditStudentFormState,
  evaluateEditStudentForm,
  normalizeRollNumber,
  splitStudentFullName,
} from '@/utils/studentValidation';

export default function StudentProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { user, hasPermission, isAdmin } = useAuthStore();
  const [exportingPdf, setExportingPdf] = useState(false);
  const [retryFeedback, setRetryFeedback] = useState<{
    type: 'ok' | 'err';
    message: string;
  } | null>(null);

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editInitialState, setEditInitialState] = useState<EditStudentFormState>({
    firstName: '',
    lastName: '',
    fatherName: '',
    rollNumber: '',
    dob: '',
    gender: 'MALE',
    address: '',
    mobile: '',
    alternateMobile: '',
    studentType: null,
    status: 'ACTIVE',
  });
  const [editFirstName, setEditFirstName] = useState('');
  const [editLastName, setEditLastName] = useState('');
  const [editFatherName, setEditFatherName] = useState('');
  const [editRollNumber, setEditRollNumber] = useState('');
  const [editDob, setEditDob] = useState('');
  const [editGender, setEditGender] = useState<'MALE' | 'FEMALE' | 'OTHER'>('MALE');
  const [editAddress, setEditAddress] = useState('');
  const [editMobile, setEditMobile] = useState('');
  const [editAlternateMobile, setEditAlternateMobile] = useState('');
  const [editStudentType, setEditStudentType] = useState<StudentType | null>(null);
  const [selectedStatus, setSelectedStatus] = useState<StudentStatus>('ACTIVE');
  const [editTouched, setEditTouched] = useState<Record<string, boolean>>({});
  const [editSubmitted, setEditSubmitted] = useState(false);
  const [editServerError, setEditServerError] = useState<string | null>(null);

  const [adjustAssignmentId, setAdjustAssignmentId] = useState<string | null>(null);
  const [discountInput, setDiscountInput] = useState('0');
  const [scholarshipInput, setScholarshipInput] = useState('0');
  const [chargesInput, setChargesInput] = useState('0');
  const [notesInput, setNotesInput] = useState('');

  const [archiveModalOpen, setArchiveModalOpen] = useState(false);
  const [archiveReason, setArchiveReason] = useState('');

  const [enrollModalOpen, setEnrollModalOpen] = useState(false);
  const [enrollMode, setEnrollMode] = useState<'PROMOTE' | 'TRANSFER' | 'ENROLL_NEW_BATCH'>('PROMOTE');
  const [enrollTargetBatchId, setEnrollTargetBatchId] = useState('');
  const [enrollRollNumber, setEnrollRollNumber] = useState('');
  const [enrollAdmissionDate, setEnrollAdmissionDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [enrollFees, setEnrollFees] = useState('0');
  const [enrollDiscount, setEnrollDiscount] = useState('0');
  const [enrollReason, setEnrollReason] = useState('');
  const [enrollError, setEnrollError] = useState<string | null>(null);

  const canManageEnrollments =
    isAdmin() || hasPermission('canRegisterStudents') || hasPermission('canEditStudents');

  const profileQuery = useQuery({
    queryKey: ['student', id],
    queryFn: () => apiRequest<StudentDetailResponse>(`/api/students/${id}`),
    enabled: Boolean(id),
  });

  const batchesQuery = useQuery({
    queryKey: ['batches', 'for-enrollment'],
    queryFn: () => apiRequest<BatchItem[]>('/api/academics/batches'),
    enabled: Boolean(id) && canManageEnrollments,
  });

  const availableEnrollBatches = useMemo(() => {
    const activeOpsIds = new Set(
      (profileQuery.data?.enrollments ?? [])
        .filter((e) => e.isOperational)
        .map((e) => e.batchId)
    );
    return (batchesQuery.data ?? []).filter(
      (b) =>
        b.isActive &&
        !b.isArchived &&
        !activeOpsIds.has(b.id) &&
        (user?.roleType === 'SUPER_ADMIN' || !user?.branch?.id || b.branchId === user.branch.id)
    );
  }, [batchesQuery.data, profileQuery.data?.enrollments, user]);

  const editEvaluation = evaluateEditStudentForm(
    {
      firstName: editFirstName,
      lastName: editLastName,
      fatherName: editFatherName,
      rollNumber: editRollNumber,
      dob: editDob,
      gender: editGender,
      address: editAddress,
      mobile: editMobile,
      alternateMobile: editAlternateMobile,
      studentType: editStudentType,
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

  const archiveStudentMutation = useMutation({
    mutationFn: () =>
      apiRequest<ArchiveStudentResponse>(`/api/students/${id}/archive`, {
        method: 'POST',
        body: JSON.stringify({
          reason: archiveReason.trim() || undefined,
        }),
      }),
    onSuccess: async (res) => {
      setArchiveModalOpen(false);
      setArchiveReason('');
      await invalidateArchiveLifecycleQueries(queryClient, {
        studentId: res.student?.id ?? id,
        batchId: res.student?.batch?.id,
      });
      Alert.alert(
        'Student Archived',
        `${res.student?.fullName ?? 'Student'} has been archived and removed from active lists & pending calculations. Historical payments and receipts remain preserved.`,
        [
          {
            text: 'OK',
            onPress: () => {
              if (router.canGoBack()) {
                router.back();
              } else {
                router.replace('/(tabs)/students');
              }
            },
          },
        ]
      );
    },
    onError: (err) => {
      Alert.alert(
        'Archive Failed',
        err instanceof ApiError ? err.message : 'Unable to archive student right now.'
      );
    },
  });

  const restoreStudentMutation = useMutation({
    mutationFn: () =>
      apiRequest<RestoreStudentResponse>(`/api/students/${id}/restore`, {
        method: 'POST',
      }),
    onSuccess: async (res) => {
      await invalidateArchiveLifecycleQueries(queryClient, {
        studentId: res.student?.id ?? id,
        batchId: res.student?.batch?.id,
      });
      Alert.alert(
        'Student Restored',
        `${res.student?.fullName ?? 'Student'} is active again and restored to eligible screens and calculations.`
      );
    },
    onError: (err) => {
      Alert.alert(
        'Cannot Restore Student',
        err instanceof ApiError ? err.message : 'Unable to restore student right now.'
      );
    },
  });

  const enrollMutation = useMutation({
    mutationFn: () =>
      apiRequest<EnrollExistingStudentResponse>(`/api/students/${id}/enrollments`, {
        method: 'POST',
        body: JSON.stringify({
          batchId: enrollTargetBatchId,
          rollNumber: normalizeRollNumber(enrollRollNumber),
          admissionDate: enrollAdmissionDate.trim(),
          totalCourseFees: Number(enrollFees || 0),
          discount: Number(enrollDiscount || 0),
          mode: enrollMode,
          reason: enrollReason.trim() || undefined,
        }),
      }),
    onSuccess: async (res) => {
      setEnrollModalOpen(false);
      setEnrollError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['student', id] }),
        queryClient.invalidateQueries({ queryKey: ['students'] }),
        queryClient.invalidateQueries({ queryKey: ['batches'] }),
        queryClient.invalidateQueries({ queryKey: ['fees'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
      ]);
      Alert.alert(
        enrollMode === 'PROMOTE'
          ? 'Student Promoted'
          : enrollMode === 'TRANSFER'
          ? 'Student Transferred'
          : 'Enrolled in New Batch',
        `${profileQuery.data?.fullName ?? 'Student'} enrolled successfully (${res.studentReference}) with independent fee ledger.`
      );
    },
    onError: (err) => {
      setEnrollError(err instanceof ApiError ? err.message : 'Unable to enroll student in batch');
    },
  });

  const openEnrollModal = (mode: 'PROMOTE' | 'TRANSFER' | 'ENROLL_NEW_BATCH') => {
    const firstBatch = availableEnrollBatches[0];
    setEnrollMode(mode);
    setEnrollTargetBatchId(firstBatch?.id ?? '');
    setEnrollRollNumber(profileQuery.data?.rollNumber || '');
    setEnrollAdmissionDate(new Date().toISOString().slice(0, 10));
    setEnrollFees(firstBatch ? String(firstBatch.defaultFee ?? 0) : '0');
    setEnrollDiscount('0');
    setEnrollReason('');
    setEnrollError(null);
    setEnrollModalOpen(true);
  };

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
  const studentReference = getStudentDisplayReference(s);
  const totalPayable =
    s.feeSummary?.totalPayable ??
    s.feeAssignments.reduce(
      (acc, f) => acc + (f.status === 'CANCELLED' ? Number(f.paidAmount) : Number(f.totalPayable)),
      0
    );
  const totalPaid =
    s.feeSummary?.totalPaid ?? s.feeAssignments.reduce((acc, f) => acc + Number(f.paidAmount), 0);
  const totalRemaining =
    s.status === 'LEFT'
      ? 0
      : (s.feeSummary?.totalRemaining ??
          s.feeAssignments.reduce(
            (acc, f) => acc + (f.status === 'CANCELLED' ? 0 : Number(f.remainingAmount)),
            0
          ));
  const isWithdrawn = s.status === 'LEFT';
  const isArchivedStudent = Boolean(s.isArchived);
  const isLifecycleBlocked = isWithdrawn || isArchivedStudent;
  const needsOnboardingRetry = Boolean(s.email?.trim()) && (!s.userId || s.user?.isActive === false);
  const showAdminRetryOnboarding = isAdmin() && !isLifecycleBlocked && needsOnboardingRetry;

  const archiveOriginText =
    s.archiveSource === 'BRANCH_CASCADE'
      ? 'Archived because Branch was archived'
      : s.archiveSource === 'BATCH_CASCADE'
      ? 'Archived because Batch was archived/deleted'
      : 'Individually Archived by Administrator';

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={s.fullName}
        subtitle={`${s.rollNumber ? `Roll ${s.rollNumber} • ` : ''}${studentReference} • ${s.batch.name}`}
        showBack
        rightSlot={
          hasPermission('canEditStudents') && !isArchivedStudent ? (
            <Pressable
              onPress={() => {
                const split = splitStudentFullName(s.fullName, s.fatherName);
                const snapshot: EditStudentFormState = {
                  firstName: s.firstName || split.firstName,
                  lastName: s.surname || split.lastName,
                  fatherName: s.fatherName || s.parents[0]?.parent.fullName || '',
                  rollNumber: s.rollNumber || '',
                  dob: s.dob ? String(s.dob).slice(0, 10) : '',
                  gender: s.gender || 'MALE',
                  address: s.address || '',
                  mobile: s.mobile || '',
                  alternateMobile: s.alternateMobile || '',
                  studentType: s.studentType ?? null,
                  status: s.status,
                };
                setEditInitialState(snapshot);
                setEditFirstName(snapshot.firstName);
                setEditLastName(snapshot.lastName);
                setEditFatherName(snapshot.fatherName);
                setEditRollNumber(snapshot.rollNumber ?? '');
                setEditDob(snapshot.dob ?? '');
                setEditGender(snapshot.gender ?? 'MALE');
                setEditAddress(snapshot.address ?? '');
                setEditMobile(snapshot.mobile);
                setEditAlternateMobile(snapshot.alternateMobile);
                setEditStudentType(snapshot.studentType ?? null);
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
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <StatusBadge label={isArchivedStudent ? 'ARCHIVED' : s.status} />
              <StatusBadge
                label={formatStudentType(s.studentType)}
                tone={s.studentType ? 'primary' : 'neutral'}
              />
            </View>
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

          {isArchivedStudent ? (
            <View style={styles.archivedBanner}>
              <Ionicons name="archive-outline" size={18} color={colors.accentDark} />
              <View style={{ flex: 1 }}>
                <Text style={styles.archivedBannerTitle}>{archiveOriginText}</Text>
                <Text style={styles.withdrawnBannerText}>
                  {s.archivedAt ? `Archived on ${formatDate(s.archivedAt)}` : 'Archived record'}
                  {s.archiveReason ? ` • ${s.archiveReason}` : ''}
                  {'. Historical payments, fee ledgers, and official receipts remain preserved.'}
                </Text>
                {isAdmin() ? (
                  <Button
                    title="Restore Student"
                    compact
                    icon={<Ionicons name="refresh-outline" size={15} color={colors.white} />}
                    loading={restoreStudentMutation.isPending}
                    disabled={restoreStudentMutation.isPending}
                    onPress={() =>
                      Alert.alert(
                        'Restore Student?',
                        `Restore ${s.fullName} (${studentReference}) to active enrollment?`,
                        [
                          { text: 'Cancel', style: 'cancel' },
                          { text: 'Restore', onPress: () => restoreStudentMutation.mutate() },
                        ]
                      )
                    }
                    style={{ marginTop: 10 }}
                  />
                ) : null}
              </View>
            </View>
          ) : isWithdrawn ? (
            <View style={styles.withdrawnBanner}>
              <Ionicons name="information-circle-outline" size={18} color={colors.overdue} />
              <View style={{ flex: 1 }}>
                <Text style={styles.withdrawnBannerTitle}>Student Withdrawn from Active Batch</Text>
                <Text style={styles.withdrawnBannerText}>
                  {s.withdrawnAt ? `Withdrawn on ${formatDate(s.withdrawnAt)}` : 'Marked LEFT'}
                  {s.withdrawnReason ? ` • ${s.withdrawnReason}` : ''}
                  {'. Open unpaid fee dues were closed; historical payments and official receipts remain preserved.'}
                </Text>
              </View>
            </View>
          ) : null}

          {hasPermission('canCollectFees') && totalRemaining > 0 && !isLifecycleBlocked ? (
            <View style={{ gap: 10, marginTop: 14 }}>
              <Button
                title="Collect Fee"
                icon={<Ionicons name="cash-outline" size={18} color={colors.white} />}
                onPress={() =>
                  router.push({
                    pathname: '/(tabs)/fees/collect',
                    params: { studentId: s.id },
                  })
                }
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
                  const safeRef = studentReference.replace(/[^A-Za-z0-9_-]/g, '-');
                  await downloadAndShareBackendFile({
                    path: `/api/students/${s.id}/pdf`,
                    filename: `Lakshya_Academy_Student_${safeRef}.pdf`,
                    mimeType: 'application/pdf',
                    dialogTitle: `Share Student Report (${studentReference})`,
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
          {isAdmin() && !isLifecycleBlocked ? (
            <Button
              title="Archive Student"
              variant="danger"
              compact
              icon={<Ionicons name="archive-outline" size={16} color={colors.white} />}
              onPress={() => {
                setArchiveReason('');
                setArchiveModalOpen(true);
              }}
              style={{ marginTop: 10 }}
            />
          ) : null}
        </EditorialCard>

        {/* Personal & Academic Info */}
        <EditorialCard style={styles.card}>
          <Text style={styles.sectionTitle}>Student & Guardian Details</Text>
          <InfoRow label="Permanent Student ID" value={s.studentCode} />
          <InfoRow label="Current Reference" value={studentReference} />
          <InfoRow label="Current Roll Number" value={s.rollNumber || 'Not Assigned'} />
          <InfoRow label="Full Display Name" value={s.fullName} />
          {s.firstName ? <InfoRow label="Student Name" value={s.firstName} /> : null}
          <InfoRow label="Father's Name" value={s.fatherName || s.parents[0]?.parent.fullName || '—'} />
          {s.surname ? <InfoRow label="Surname" value={s.surname} /> : null}
          {s.motherName ? <InfoRow label="Mother's Name" value={s.motherName} /> : null}
          <InfoRow label="Branch" value={s.branch.name} />
          <InfoRow label="Batch" value={s.batch.name} />
          <InfoRow label="Student Type" value={formatStudentType(s.studentType)} />
          <InfoRow label="Date of Birth" value={s.dob ? formatDate(s.dob) : '—'} />
          <InfoRow label="Gender" value={s.gender || '—'} />
          <InfoRow label="Mobile Number" value={s.mobile} />
          <InfoRow label="Alternate Mobile" value={s.alternateMobile || '—'} />
          <InfoRow label="Email" value={s.email || '—'} />
          <InfoRow label="Admission Date" value={formatDate(s.admissionDate)} />
          <InfoRow label="Address" value={s.address || '—'} />
        </EditorialCard>

        {/* Batch Enrollments & Promotion History */}
        <EditorialCard style={styles.card}>
          <View style={styles.onboardingHeader}>
            <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>
              Batch Enrollments ({s.enrollments?.length ?? 1})
            </Text>
            <Text style={styles.muted}>Permanent ID: {s.studentCode}</Text>
          </View>
          {canManageEnrollments ? (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, marginBottom: 4 }}>
              <Button
                title="Promote / Transfer"
                variant="secondary"
                compact
                icon={<Ionicons name="arrow-up-circle-outline" size={16} color={colors.primaryDark} />}
                onPress={() => openEnrollModal('PROMOTE')}
                style={{ flex: 1 }}
              />
              <Button
                title="Enroll New Batch"
                compact
                icon={<Ionicons name="add-circle-outline" size={16} color={colors.white} />}
                onPress={() => openEnrollModal('ENROLL_NEW_BATCH')}
                style={{ flex: 1 }}
              />
            </View>
          ) : null}

          {(s.enrollments && s.enrollments.length > 0 ? s.enrollments : []).map((enr: StudentBatchEnrollmentItem) => {
            const enrBadge = enr.isArchived || enr.isArchivedScope
              ? 'ARCHIVED'
              : enr.status === 'LEFT'
              ? 'WITHDRAWN'
              : enr.isOperational
              ? 'ACTIVE'
              : 'COMPLETED';
            const enrTone =
              enrBadge === 'ACTIVE'
                ? 'paid'
                : enrBadge === 'ARCHIVED'
                ? 'partial'
                : enrBadge === 'WITHDRAWN'
                ? 'overdue'
                : 'neutral';
            return (
              <View key={enr.id} style={styles.itemBlock}>
                <View style={styles.itemHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemTitle}>
                      {enr.batch.name} ({enr.branch.name})
                    </Text>
                    <Text style={styles.itemSub}>
                      {enr.studentReference} • Roll: {enr.rollNumber || 'N/A'} • Admitted {formatDate(enr.admissionDate)}
                    </Text>
                  </View>
                  <StatusBadge label={enrBadge} tone={enrTone} />
                </View>
                {enr.feeSummary ? (
                  <View style={styles.ledgerGrid}>
                    <Text style={styles.ledgerMeta}>Payable: {formatINR(enr.feeSummary.totalPayable)}</Text>
                    <Text style={styles.ledgerMeta}>Paid: {formatINR(enr.feeSummary.totalPaid)}</Text>
                    <Text style={[styles.ledgerMeta, { fontWeight: '700', color: colors.ink }]}>
                      Remaining: {formatINR(enr.feeSummary.totalRemaining)}
                    </Text>
                  </View>
                ) : null}
              </View>
            );
          })}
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
            s.feeAssignments.map((fa) => {
              const faBlocked = fa.enrollment
                ? Boolean(
                    fa.enrollment.isArchived ||
                      fa.enrollment.status === 'LEFT' ||
                      fa.enrollment.batch?.isArchived ||
                      fa.enrollment.batch?.deletedAt ||
                      fa.enrollment.branch?.isArchived ||
                      fa.enrollment.branch?.isActive === false
                  )
                : isLifecycleBlocked;
              return (
              <View key={fa.id} style={styles.itemBlock}>
                <View style={styles.itemHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemTitle}>
                      {fa.title}
                      {fa.enrollment?.batch?.name ? ` • ${fa.enrollment.batch.name}` : ''}
                    </Text>
                    <Text style={styles.itemSub}>
                      Due {formatDate(fa.dueDate)}
                      {faBlocked ? ' • Historical / Closed Batch' : ''}
                    </Text>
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
                  {hasPermission('canApplyDiscounts') && fa.status !== 'CANCELLED' && !faBlocked ? (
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
                  {hasPermission('canCollectFees') && Number(fa.remainingAmount) > 0 && fa.status !== 'CANCELLED' && !faBlocked ? (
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
            );
            })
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
                label="Student Name"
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
                label="Surname"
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
                label="Roll Number"
                keyboardType="default"
                autoCapitalize="characters"
                placeholder="e.g. 01 or A-12"
                value={editRollNumber}
                onChangeText={setEditRollNumber}
                onBlur={() => setEditTouched((prev) => ({ ...prev, rollNumber: true }))}
                error={
                  editSubmitted || editTouched.rollNumber
                    ? (editValidationErrors.rollNumber ?? undefined)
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
              <FormField
                label="Date of Birth (YYYY-MM-DD)"
                placeholder="2009-05-14"
                value={editDob}
                onChangeText={setEditDob}
                onBlur={() => setEditTouched((prev) => ({ ...prev, dob: true }))}
                error={
                  editSubmitted || editTouched.dob
                    ? (editValidationErrors.dob ?? undefined)
                    : undefined
                }
              />
              <OptionPicker
                label="Gender"
                value={editGender}
                onSelect={(v) => setEditGender(v as 'MALE' | 'FEMALE' | 'OTHER')}
                options={[
                  { label: 'Male', value: 'MALE' },
                  { label: 'Female', value: 'FEMALE' },
                  { label: 'Other', value: 'OTHER' },
                ]}
              />
              <FormField
                label="Address"
                multiline
                value={editAddress}
                onChangeText={setEditAddress}
                onBlur={() => setEditTouched((prev) => ({ ...prev, address: true }))}
                error={
                  editSubmitted || editTouched.address
                    ? (editValidationErrors.address ?? undefined)
                    : undefined
                }
              />
              <OptionPicker
                label="Student Type"
                value={editStudentType ?? 'UNCLASSIFIED'}
                onSelect={(v) => {
                  if (v === 'HOSTELLER' || v === 'TRAVELLING') {
                    setEditStudentType(v);
                  }
                }}
                options={[
                  ...(editInitialState.studentType === null
                    ? [{ label: 'Not Classified (Keep Legacy Unchanged)', value: 'UNCLASSIFIED' }]
                    : []),
                  { label: 'Hosteller', value: 'HOSTELLER' },
                  { label: 'Travelling', value: 'TRAVELLING' },
                ]}
              />
              <OptionPicker
                label="Enrollment Status"
                value={selectedStatus}
                onSelect={(v) => setSelectedStatus(v as StudentStatus)}
                options={[
                  { label: 'Active', value: 'ACTIVE' },
                  { label: 'Inactive', value: 'INACTIVE' },
                  { label: 'Completed', value: 'COMPLETED' },
                  ...(editInitialState.status === 'LEFT' ? [{ label: 'Left', value: 'LEFT' }] : []),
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

      {/* Archive Student Confirmation Modal */}
      <Modal
        visible={archiveModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!archiveStudentMutation.isPending) setArchiveModalOpen(false);
        }}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => {
            if (!archiveStudentMutation.isPending) setArchiveModalOpen(false);
          }}
        >
          <Pressable style={styles.modalCard} onPress={() => undefined}>
            <Text style={typography.h2}>Archive Student?</Text>
            <Text style={[styles.muted, { marginTop: 6, lineHeight: 19 }]}>
              Archive {s.fullName} ({studentReference})? Only this student will be archived;{' '}
              {s.batch.name} and other students remain active. Historical payments and official
              receipts will be preserved, and you can restore them anytime from More → Archive.
            </Text>
            <View style={{ marginTop: 12 }}>
              <FormField
                label="Archive Reason (Optional)"
                placeholder="e.g. Discontinued / Relocated"
                value={archiveReason}
                onChangeText={setArchiveReason}
              />
            </View>
            <View style={styles.modalBtns}>
              <Button
                title="Cancel"
                variant="secondary"
                compact
                disabled={archiveStudentMutation.isPending}
                onPress={() => setArchiveModalOpen(false)}
                style={{ flex: 1 }}
              />
              <Button
                title="Archive Student"
                variant="danger"
                compact
                loading={archiveStudentMutation.isPending}
                disabled={archiveStudentMutation.isPending}
                onPress={() => archiveStudentMutation.mutate()}
                style={{ flex: 1 }}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Enroll / Promote Student Modal */}
      <Modal
        visible={enrollModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!enrollMutation.isPending) setEnrollModalOpen(false);
        }}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => {
            if (!enrollMutation.isPending) setEnrollModalOpen(false);
          }}
        >
          <Pressable style={[styles.modalCard, { maxHeight: '88%' }]} onPress={() => undefined}>
            <Text style={typography.h2}>
              {enrollMode === 'PROMOTE'
                ? 'Promote Student to New Batch'
                : enrollMode === 'TRANSFER'
                ? 'Transfer Student Batch / Branch'
                : 'Enroll in New Batch'}
            </Text>
            <Text style={[styles.muted, { marginTop: 4 }]}>
              Permanent ID {s.studentCode} and all previous ledgers & receipts remain preserved.
            </Text>
            {enrollError ? (
              <View style={[styles.onboardingAlert, styles.onboardingErrBox]}>
                <Text style={[styles.onboardingAlertText, { color: colors.overdue }]}>
                  {enrollError}
                </Text>
              </View>
            ) : null}

            <ScrollView style={{ marginTop: 12 }} keyboardShouldPersistTaps="handled">
              <OptionPicker
                label="Enrollment Action"
                value={enrollMode}
                onSelect={(val) => setEnrollMode(val as 'PROMOTE' | 'TRANSFER' | 'ENROLL_NEW_BATCH')}
                options={[
                  { label: 'Promote to Next Batch (Close Current Batch)', value: 'PROMOTE' },
                  { label: 'Transfer to Another Batch / Branch', value: 'TRANSFER' },
                  { label: 'Add Parallel Batch (Keep Current Active)', value: 'ENROLL_NEW_BATCH' },
                ]}
              />
              <OptionPicker
                label="Target Batch"
                required
                value={enrollTargetBatchId}
                onSelect={(batchIdVal) => {
                  setEnrollTargetBatchId(batchIdVal);
                  const picked = availableEnrollBatches.find((b) => b.id === batchIdVal);
                  if (picked) {
                    setEnrollFees(String(picked.defaultFee ?? 0));
                  }
                }}
                options={availableEnrollBatches.map((b) => ({
                  label: `${b.name} (${b.code})`,
                  subtitle: `${b.branch.name} • ${b.timing} • Default Fee ${formatINR(b.defaultFee)}`,
                  value: b.id,
                }))}
                emptyMessage="No eligible active batches available for new enrollment."
              />
              <FormField
                label="New Batch Roll Number"
                required
                autoCapitalize="characters"
                placeholder="e.g. A-01"
                value={enrollRollNumber}
                onChangeText={setEnrollRollNumber}
              />
              <FormField
                label="Admission Date (YYYY-MM-DD)"
                required
                value={enrollAdmissionDate}
                onChangeText={setEnrollAdmissionDate}
              />
              <FormField
                label="Total Course Fees (INR)"
                required
                keyboardType="numeric"
                value={enrollFees}
                onChangeText={setEnrollFees}
              />
              <FormField
                label="Approved Discount (INR)"
                keyboardType="numeric"
                value={enrollDiscount}
                onChangeText={setEnrollDiscount}
              />
              <FormField
                label="Promotion / Enrollment Note (Optional)"
                placeholder="e.g. Promoted from 2026 to 2027 session"
                value={enrollReason}
                onChangeText={setEnrollReason}
              />
            </ScrollView>

            <View style={styles.modalBtns}>
              <Button
                title="Cancel"
                variant="secondary"
                compact
                disabled={enrollMutation.isPending}
                onPress={() => setEnrollModalOpen(false)}
                style={{ flex: 1 }}
              />
              <Button
                title={enrollMode === 'PROMOTE' ? 'Confirm Promotion' : 'Save Enrollment'}
                compact
                loading={enrollMutation.isPending}
                disabled={enrollMutation.isPending || !enrollTargetBatchId || !enrollRollNumber.trim()}
                onPress={() => {
                  setEnrollError(null);
                  enrollMutation.mutate();
                }}
                style={{ flex: 1 }}
              />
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
  withdrawnBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 12,
    padding: 10,
    borderRadius: radius.sm,
    backgroundColor: colors.overdueBg,
    borderWidth: 1,
    borderColor: colors.overdueBorder,
  },
  withdrawnBannerTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.overdue,
  },
  archivedBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 12,
    padding: 10,
    borderRadius: radius.sm,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
  },
  archivedBannerTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.accentDark,
  },
  withdrawnBannerText: {
    fontSize: 12,
    color: colors.ink,
    lineHeight: 17,
    marginTop: 2,
  },
});
