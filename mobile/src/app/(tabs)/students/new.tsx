import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type Href, router, useFocusEffect } from 'expo-router';
import { Controller, useForm, useWatch } from 'react-hook-form';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { z } from 'zod';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { FormField } from '@/components/ui/FormField';
import { OptionPicker } from '@/components/ui/OptionPicker';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type {
  BatchItem,
  EnrollExistingStudentResponse,
  StudentMatchCheckResponse,
  StudentMatchItem,
} from '@/types/api';
import { formatINR } from '@/utils/format';
import {
  normalizeRollNumber,
  resolveStudentFullName,
  validateOptionalMobile,
  validateRequiredAddress,
  validateRequiredIsoDate,
  validateRequiredMobile,
  validateRequiredName,
  validateRequiredRollNumber,
} from '@/utils/studentValidation';

const schema = z
  .object({
    firstName: z.string(),
    fatherName: z.string(),
    surname: z.string(),
    rollNumber: z.string(),
    mobile: z.string(),
    alternateMobile: z.string().optional(),
    email: z.string().email('Enter a valid email').optional().or(z.literal('')),
    dob: z.string(),
    gender: z.enum(['MALE', 'FEMALE', 'OTHER']),
    address: z.string(),
    admissionDate: z.string(),
    batchId: z.string().min(1, 'Batch is required'),
    studentType: z.string(),
    totalCourseFees: z.string().min(1, 'Total course fees required'),
    discount: z.string().optional(),
    initialPaymentAmount: z.string().optional(),
    initialPaymentMethod: z.enum(['CASH', 'ONLINE_GATEWAY']),
    status: z.enum(['ACTIVE', 'INACTIVE', 'COMPLETED', 'LEFT']),
  })
  .superRefine((data, ctx) => {
    const fnErr = validateRequiredName(data.firstName, 'Student Name');
    if (fnErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['firstName'], message: fnErr });

    const fatherErr = validateRequiredName(data.fatherName, "Father's Name");
    if (fatherErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fatherName'], message: fatherErr });

    const snErr = validateRequiredName(data.surname, 'Surname');
    if (snErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['surname'], message: snErr });

    const rollErr = validateRequiredRollNumber(data.rollNumber, 'Roll Number');
    if (rollErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['rollNumber'], message: rollErr });

    const mobileErr = validateRequiredMobile(data.mobile, 'Mobile number');
    if (mobileErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['mobile'], message: mobileErr });

    const altErr = validateOptionalMobile(data.alternateMobile, 'Alternate mobile number');
    if (altErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['alternateMobile'], message: altErr });

    const dobErr = validateRequiredIsoDate(data.dob, 'Date of Birth (DOB)', {
      disallowFuture: true,
      minYear: 1950,
    });
    if (dobErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['dob'], message: dobErr });

    const addrErr = validateRequiredAddress(data.address, 'Address');
    if (addrErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['address'], message: addrErr });

    const admErr = validateRequiredIsoDate(data.admissionDate, 'Admission Date', { minYear: 1990 });
    if (admErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['admissionDate'], message: admErr });

    if (data.studentType !== 'HOSTELLER' && data.studentType !== 'TRAVELLING') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['studentType'],
        message: 'Student type (Hosteller or Travelling) is required',
      });
    }
  });

type FormValues = z.infer<typeof schema>;

export default function NewStudentScreen() {
  const queryClient = useQueryClient();
  const { user, isAdmin } = useAuthStore();
  const [serverError, setServerError] = useState<string | null>(null);
  const [checkingMatches, setCheckingMatches] = useState(false);
  const [matchModalOpen, setMatchModalOpen] = useState(false);
  const [matchedStudents, setMatchedStudents] = useState<StudentMatchItem[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [pendingValues, setPendingValues] = useState<FormValues | null>(null);
  const [enrollMode, setEnrollMode] = useState<'ENROLL_NEW_BATCH' | 'PROMOTE'>('ENROLL_NEW_BATCH');

  const batchesQuery = useQuery({
    queryKey: ['batches'],
    queryFn: () => apiRequest<BatchItem[]>('/api/academics/batches'),
  });

  useFocusEffect(
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: ['batches'] });
    }, [queryClient])
  );

  const todayStr = new Date().toISOString().slice(0, 10);

  const {
    control,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    mode: 'onTouched',
    defaultValues: {
      firstName: '',
      fatherName: '',
      surname: '',
      rollNumber: '',
      mobile: '',
      alternateMobile: '',
      email: '',
      dob: '',
      gender: 'MALE',
      address: '',
      admissionDate: todayStr,
      batchId: '',
      studentType: '',
      totalCourseFees: '0',
      discount: '0',
      initialPaymentAmount: '0',
      initialPaymentMethod: 'CASH',
      status: 'ACTIVE',
    },
  });

  const [watchedFirstName = '', watchedFatherName = '', watchedSurname = ''] = useWatch({
    control,
    name: ['firstName', 'fatherName', 'surname'],
  });
  const displayNamePreview =
    resolveStudentFullName({
      firstName: watchedFirstName,
      fatherName: watchedFatherName,
      surname: watchedSurname,
    }) ?? '';
  const selectedBatchId = watch('batchId');
  const totalFeeNum = Number(watch('totalCourseFees') || 0);
  const discountNum = Number(watch('discount') || 0);
  const initialPaymentAmountNum = Number(watch('initialPaymentAmount') || 0);
  const finalPayable = Math.max(0, totalFeeNum - discountNum);

  const availableBatches = useMemo(
    () =>
      (batchesQuery.data ?? []).filter(
        (b) =>
          b.isActive &&
          !b.isArchived &&
          (user?.roleType === 'SUPER_ADMIN' || !user?.branch?.id || b.branchId === user.branch.id)
      ),
    [batchesQuery.data, user]
  );

  const selectedBatch = useMemo(
    () => availableBatches.find((b) => b.id === selectedBatchId) ?? null,
    [availableBatches, selectedBatchId]
  );

  useEffect(() => {
    if (selectedBatch) {
      setValue('totalCourseFees', String(selectedBatch.defaultFee ?? 0));
    }
  }, [selectedBatch, setValue]);

  const mutation = useMutation({
    mutationFn: (payload: { values: FormValues; confirmSeparateStudent?: boolean }) => {
      const { values, confirmSeparateStudent } = payload;
      const initialAmt = Number(values.initialPaymentAmount || 0);
      const firstName = values.firstName.trim();
      const surname = values.surname.trim();
      const fatherName = values.fatherName.trim();
      const fullName =
        resolveStudentFullName({ firstName, fatherName, surname }) ??
        [firstName, fatherName, surname].filter(Boolean).join(' ');
      const rollNumber = normalizeRollNumber(values.rollNumber);
      const batch = availableBatches.find((b) => b.id === values.batchId);
      return apiRequest<{
        id: string;
        studentCode: string;
        studentReference?: string;
        rollNumber?: string | null;
        initialReceipt?: {
          id: string;
          receiptNumber: string;
        } | null;
        onboarding?: {
          status: 'EMAIL_SENT' | 'EMAIL_FAILED' | 'ALTERNATIVE_ONBOARDING_REQUIRED';
          emailSent: boolean;
          loginEnabled: boolean;
          showOnboardingWelcome: boolean;
          message: string;
        };
      }>('/api/students', {
        method: 'POST',
        body: JSON.stringify({
          firstName,
          fatherName,
          surname,
          fullName,
          rollNumber,
          mobile: values.mobile,
          alternateMobile: values.alternateMobile || undefined,
          email: values.email?.trim() || '',
          dob: values.dob.trim(),
          gender: values.gender,
          address: values.address.trim(),
          admissionDate: values.admissionDate.trim(),
          ...(batch?.branchId ? { branchId: batch.branchId } : {}),
          batchId: values.batchId,
          studentType: values.studentType,
          totalCourseFees: Number(values.totalCourseFees || 0),
          discount: Number(values.discount || 0),
          status: values.status,
          confirmSeparateStudent: Boolean(confirmSeparateStudent),
          parentName: fatherName,
          parentMobile: values.mobile,
          ...(initialAmt > 0
            ? {
                initialPayment: {
                  amount: initialAmt,
                  paymentMethod: values.initialPaymentMethod,
                },
              }
            : {}),
        }),
      });
    },
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['batches'] });

      const onboarding = created.onboarding;
      const studentRef = created.studentReference || created.studentCode;
      if (onboarding?.status === 'EMAIL_FAILED') {
        Alert.alert(
          'Student Saved — Welcome Email Failed',
          `Student (${studentRef}) was saved, but the welcome email could not be sent. Portal login remains disabled until email onboarding succeeds.`,
          [
            {
              text: 'Retry Welcome Email',
              onPress: () => {
                void apiRequest<{ onboarding: { message: string } }>(
                  `/api/students/${created.id}/retry-onboarding`,
                  { method: 'POST' }
                )
                  .then((retryRes) => {
                    Alert.alert('Welcome Email Sent', retryRes.onboarding.message, [
                      { text: 'View Profile', onPress: () => router.replace(`/(tabs)/students/${created.id}`) },
                    ]);
                  })
                  .catch((err) => {
                    Alert.alert(
                      'Retry Failed',
                      err instanceof ApiError ? err.message : 'Unable to send welcome email right now.',
                      [{ text: 'View Profile', onPress: () => router.replace(`/(tabs)/students/${created.id}`) }]
                    );
                  });
              },
            },
            { text: 'View Profile', onPress: () => router.replace(`/(tabs)/students/${created.id}`) },
          ]
        );
        return;
      }

      const detailMessage = [
        `Student (${studentRef}) created successfully.`,
        created.initialReceipt ? `Cash Receipt ${created.initialReceipt.receiptNumber} generated.` : null,
        onboarding?.message || null,
      ]
        .filter(Boolean)
        .join('\n\n');

      const buttons = [
        ...(created.initialReceipt?.id
          ? [
              {
                text: 'View Cash Receipt',
                onPress: () => router.replace(`/(tabs)/fees/receipts/${created.initialReceipt!.id}`),
              },
            ]
          : []),
        { text: 'View Profile', onPress: () => router.replace(`/(tabs)/students/${created.id}`) },
      ];

      Alert.alert('Student Registered', detailMessage, buttons);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        const detailMsg = err.details?.length
          ? err.details.map((d) => d.message).join('\n')
          : err.message;
        setServerError(detailMsg);
        return;
      }
      setServerError('Failed to register student');
    },
  });

  const enrollExistingMutation = useMutation({
    mutationFn: (payload: {
      studentId: string;
      values: FormValues;
      mode: 'ENROLL_NEW_BATCH' | 'PROMOTE';
    }) => {
      const { studentId, values, mode } = payload;
      const initialAmt = Number(values.initialPaymentAmount || 0);
      return apiRequest<EnrollExistingStudentResponse>(`/api/students/${studentId}/enrollments`, {
        method: 'POST',
        body: JSON.stringify({
          batchId: values.batchId,
          rollNumber: normalizeRollNumber(values.rollNumber),
          admissionDate: values.admissionDate.trim(),
          totalCourseFees: Number(values.totalCourseFees || 0),
          discount: Number(values.discount || 0),
          studentType: values.studentType as 'HOSTELLER' | 'TRAVELLING',
          mode,
          reason:
            mode === 'PROMOTE'
              ? 'Promoted from admission match flow'
              : 'Re-admitted / enrolled in additional batch from admission flow',
          ...(initialAmt > 0
            ? {
                initialPayment: {
                  amount: initialAmt,
                  paymentMethod: values.initialPaymentMethod,
                },
              }
            : {}),
        }),
      });
    },
    onSuccess: (res, variables) => {
      setMatchModalOpen(false);
      setPendingValues(null);
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['student', variables.studentId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['batches'] });
      void queryClient.invalidateQueries({ queryKey: ['fees'] });

      const stuName = res.student?.fullName || 'Existing student';
      const detail = `${stuName} (${res.student?.studentCode || ''}) enrolled in new batch (${res.studentReference}) reusing their permanent Student ID.${res.initialReceipt ? `\n\nReceipt ${res.initialReceipt.receiptNumber} generated.` : ''}`;
      Alert.alert('Existing Student Enrolled', detail, [
        ...(res.initialReceipt?.id
          ? [
              {
                text: 'View Receipt',
                onPress: () => router.replace(`/(tabs)/fees/receipts/${res.initialReceipt!.id}`),
              },
            ]
          : []),
        {
          text: 'View Profile',
          onPress: () => router.replace(`/(tabs)/students/${variables.studentId}`),
        },
      ]);
    },
    onError: (err) => {
      setMatchModalOpen(false);
      setServerError(err instanceof ApiError ? err.message : 'Unable to enroll existing student');
    },
  });

  const handleAdmissionSubmit = async (values: FormValues) => {
    if (checkingMatches || mutation.isPending || enrollExistingMutation.isPending) return;
    setServerError(null);
    setCheckingMatches(true);
    try {
      const checkRes = await apiRequest<StudentMatchCheckResponse>('/api/students/check-matches', {
        method: 'POST',
        body: JSON.stringify({
          firstName: values.firstName.trim(),
          fatherName: values.fatherName.trim(),
          surname: values.surname.trim(),
          fullName:
            resolveStudentFullName({
              firstName: values.firstName.trim(),
              fatherName: values.fatherName.trim(),
              surname: values.surname.trim(),
            }) ?? '',
          mobile: values.mobile.trim(),
          alternateMobile: values.alternateMobile?.trim() || undefined,
          email: values.email?.trim() || undefined,
          dob: values.dob.trim(),
          targetBatchId: values.batchId,
        }),
      });

      if (checkRes.hasMatches && checkRes.matches.length > 0) {
        const primary = checkRes.matches[0];
        const hasOpOther = primary.enrollments.some(
          (e) => e.isOperational && e.batchId !== values.batchId
        );
        setMatchedStudents(checkRes.matches);
        setSelectedMatchId(primary.id);
        setPendingValues(values);
        setEnrollMode(hasOpOther ? 'PROMOTE' : 'ENROLL_NEW_BATCH');
        setMatchModalOpen(true);
        return;
      }

      mutation.mutate({ values, confirmSeparateStudent: false });
    } catch {
      // Fall back to direct POST if pre-check fails cleanly
      mutation.mutate({ values, confirmSeparateStudent: false });
    } finally {
      setCheckingMatches(false);
    }
  };

  const selectedMatch =
    matchedStudents.find((m) => m.id === selectedMatchId) ?? matchedStudents[0] ?? null;

  const masterMissing =
    !batchesQuery.isLoading && availableBatches.length === 0;

  const openAcademicSetup = () => router.push('/(tabs)/more/academic-setup' as Href);

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader
        title="New Student Admission"
        subtitle="Enter Roll Number • Student Reference auto-generated"
        showBack
      />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {serverError ? (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{serverError}</Text>
          </View>
        ) : null}

        <EditorialCard style={styles.card}>
          <Text style={styles.sectionTitle}>1. Personal & Guardian Details</Text>
          <Controller
            control={control}
            name="firstName"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormField
                label="Student Name"
                required
                keyboardType="default"
                autoCapitalize="words"
                placeholder="e.g. Urmi"
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
                error={errors.firstName?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="fatherName"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormField
                label="Father's Name"
                required
                keyboardType="default"
                autoCapitalize="words"
                placeholder="e.g. Dilipbhai"
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
                hint="Stored separately and included as middle name in Full Display Name"
                error={errors.fatherName?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="surname"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormField
                label="Surname"
                required
                keyboardType="default"
                autoCapitalize="words"
                placeholder="e.g. Patel"
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
                error={errors.surname?.message}
              />
            )}
          />
          {displayNamePreview ? (
            <View style={styles.previewBanner}>
              <Text style={styles.previewBannerLabel}>Full Display Name</Text>
              <Text style={styles.previewBannerVal}>{displayNamePreview}</Text>
            </View>
          ) : null}
          <Controller
            control={control}
            name="rollNumber"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormField
                label="Roll Number"
                required
                keyboardType="default"
                autoCapitalize="characters"
                placeholder="e.g. 01 or A-12"
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
                hint="Unique within selected Branch & Batch (used to build Student Reference)"
                error={errors.rollNumber?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="mobile"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormField
                label="Mobile Number"
                required
                keyboardType="number-pad"
                maxLength={10}
                placeholder="10-digit mobile number"
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
                error={errors.mobile?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="alternateMobile"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormField
                label="Alternate Mobile Number (Optional)"
                keyboardType="number-pad"
                maxLength={10}
                placeholder="10-digit mobile number"
                value={value ?? ''}
                onChangeText={onChange}
                onBlur={onBlur}
                error={errors.alternateMobile?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="email"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormField label="Email (Optional)" keyboardType="email-address" autoCapitalize="none" value={value ?? ''} onChangeText={onChange} onBlur={onBlur} error={errors.email?.message} />
            )}
          />
          <Controller
            control={control}
            name="dob"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormField
                label="Date of Birth (DOB, YYYY-MM-DD)"
                required
                placeholder="2009-05-14"
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
                error={errors.dob?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="gender"
            render={({ field: { onChange, value } }) => (
              <OptionPicker
                label="Gender"
                required
                value={value}
                onSelect={onChange}
                options={[
                  { label: 'Male', value: 'MALE' },
                  { label: 'Female', value: 'FEMALE' },
                  { label: 'Other', value: 'OTHER' },
                ]}
              />
            )}
          />
          <Controller
            control={control}
            name="address"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormField
                label="Address"
                required
                multiline
                placeholder="Full residential address"
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
                error={errors.address?.message}
              />
            )}
          />
        </EditorialCard>

        <EditorialCard style={styles.card}>
          <Text style={styles.sectionTitle}>2. Academic Enrollment</Text>
          {masterMissing ? (
            <View style={styles.setupNotice}>
              <Text style={styles.setupNoticeText}>
                Student admission requires an active Branch and Batch.
              </Text>
              {isAdmin() ? (
                <Button
                  title="Configure in Academic Setup"
                  variant="secondary"
                  compact
                  onPress={openAcademicSetup}
                  style={{ marginTop: 8 }}
                />
              ) : null}
            </View>
          ) : null}
          <Controller
            control={control}
            name="admissionDate"
            render={({ field: { onChange, value } }) => (
              <FormField label="Admission Date (YYYY-MM-DD)" required value={value} onChangeText={onChange} error={errors.admissionDate?.message} />
            )}
          />
          <Controller
            control={control}
            name="batchId"
            render={({ field: { onChange, value } }) => (
              <OptionPicker
                label="Batch"
                required
                value={value}
                onSelect={onChange}
                options={availableBatches.map((b) => ({
                  label: `${b.name} (${b.code})`,
                  subtitle: `${b.branch.name} • ${b.timing} • Default Fee ${formatINR(b.defaultFee)}`,
                  value: b.id,
                }))}
                error={errors.batchId?.message}
                emptyMessage="No active batches found. Create a branch and batch in Academic Setup first."
                emptyActionLabel={isAdmin() ? 'Open Academic Setup' : undefined}
                onEmptyAction={openAcademicSetup}
              />
            )}
          />
          {selectedBatch ? (
            <View style={styles.previewBanner}>
              <Text style={styles.previewBannerLabel}>Branch (Derived from Batch)</Text>
              <Text style={styles.previewBannerVal}>
                {selectedBatch.branch.name} ({selectedBatch.branch.code})
              </Text>
            </View>
          ) : null}
          <Controller
            control={control}
            name="studentType"
            render={({ field: { onChange, value } }) => (
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>
                  Student Type <Text style={{ color: colors.overdue }}>*</Text>
                </Text>
                <View style={styles.typeRow}>
                  {[
                    { value: 'HOSTELLER', label: 'Hosteller', icon: 'bed-outline' as const },
                    { value: 'TRAVELLING', label: 'Travelling', icon: 'bus-outline' as const },
                  ].map((opt) => {
                    const active = value === opt.value;
                    return (
                      <Pressable
                        key={opt.value}
                        onPress={() => onChange(opt.value)}
                        style={[styles.typeCard, active && styles.typeCardActive]}
                      >
                        <Ionicons
                          name={opt.icon}
                          size={18}
                          color={active ? colors.white : colors.primaryDark}
                        />
                        <Text style={[styles.typeLabel, active && styles.typeLabelActive]}>
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                {errors.studentType?.message ? (
                  <Text style={styles.fieldErr}>{errors.studentType.message}</Text>
                ) : null}
              </View>
            )}
          />
          <Controller
            control={control}
            name="status"
            render={({ field: { onChange, value } }) => (
              <OptionPicker
                label="Student Status"
                value={value}
                onSelect={onChange}
                options={[
                  { label: 'Active', value: 'ACTIVE' },
                  { label: 'Inactive', value: 'INACTIVE' },
                  { label: 'Completed', value: 'COMPLETED' },
                  { label: 'Left', value: 'LEFT' },
                ]}
              />
            )}
          />
        </EditorialCard>

        <EditorialCard style={styles.card}>
          <Text style={styles.sectionTitle}>3. Fee Breakdown & Initial Payment</Text>
          <Controller
            control={control}
            name="totalCourseFees"
            render={({ field: { onChange, value } }) => (
              <FormField label="Total Course Fees (INR)" required keyboardType="numeric" value={value} onChangeText={onChange} error={errors.totalCourseFees?.message} />
            )}
          />
          <Controller
            control={control}
            name="discount"
            render={({ field: { onChange, value } }) => (
              <FormField label="Approved Discount (INR)" keyboardType="numeric" value={value ?? '0'} onChangeText={onChange} />
            )}
          />

          <View style={styles.payableBanner}>
            <Text style={styles.payableLabel}>Final Payable Fees</Text>
            <Text style={[styles.payableVal, typography.tabular]}>{formatINR(finalPayable)}</Text>
          </View>

          <Controller
            control={control}
            name="initialPaymentAmount"
            render={({ field: { onChange, value } }) => (
              <FormField
                label="Initial Payment Received Now (Optional, INR)"
                keyboardType="numeric"
                value={value ?? '0'}
                onChangeText={onChange}
                hint="Leave 0 if fee will be collected later."
              />
            )}
          />
          {initialPaymentAmountNum > 0 ? (
            <Controller
              control={control}
              name="initialPaymentMethod"
              render={({ field: { onChange, value } }) => (
                <View style={styles.fieldGroup}>
                  <Text style={styles.fieldLabel}>
                    Initial Payment Mode <Text style={{ color: colors.overdue }}>*</Text>
                  </Text>
                  <View style={styles.typeRow}>
                    {[
                      { value: 'CASH', label: 'Cash', icon: 'cash-outline' as const },
                      { value: 'ONLINE_GATEWAY', label: 'Online', icon: 'globe-outline' as const },
                    ].map((opt) => {
                      const active = value === opt.value;
                      return (
                        <Pressable
                          key={opt.value}
                          onPress={() => onChange(opt.value)}
                          style={[styles.typeCard, active && styles.typeCardActive]}
                        >
                          <Ionicons
                            name={opt.icon}
                            size={18}
                            color={active ? colors.white : colors.primaryDark}
                          />
                          <Text style={[styles.typeLabel, active && styles.typeLabelActive]}>
                            {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Text style={styles.modeNote}>
                    {value === 'CASH'
                      ? 'Cash payment received at academy desk — generates Cash Receipt'
                      : 'Recorded as Online transfer/payment — generates Online Receipt'}
                  </Text>
                </View>
              )}
            />
          ) : null}
        </EditorialCard>

        <Button
          title="Register Student"
          loading={checkingMatches || mutation.isPending}
          disabled={checkingMatches || mutation.isPending || enrollExistingMutation.isPending}
          onPress={handleSubmit((vals) => void handleAdmissionSubmit(vals))}
          style={{ marginTop: 6, marginBottom: 30 }}
        />
      </ScrollView>

      {/* Duplicate / Existing Student Match Resolution Modal */}
      <Modal
        visible={matchModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!enrollExistingMutation.isPending && !mutation.isPending) setMatchModalOpen(false);
        }}
      >
        <Pressable
          style={styles.matchBackdrop}
          onPress={() => {
            if (!enrollExistingMutation.isPending && !mutation.isPending) setMatchModalOpen(false);
          }}
        >
          <Pressable style={styles.matchModalCard} onPress={() => undefined}>
            <View style={styles.matchHeader}>
              <Ionicons name="alert-circle" size={22} color={colors.accentDark} />
              <Text style={[typography.h2, { flex: 1 }]}>Existing Student Match Found</Text>
            </View>
            <Text style={styles.matchIntro}>
              Matching contact or student details already exist in Lakshya Academy. Re-admitting or
              promoting an existing student preserves their permanent Student ID and historical
              receipts.
            </Text>

            {matchedStudents.length > 1 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 6 }}>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {matchedStudents.map((m) => {
                    const active = selectedMatch?.id === m.id;
                    return (
                      <Pressable
                        key={m.id}
                        onPress={() => setSelectedMatchId(m.id)}
                        style={[styles.matchChip, active && styles.matchChipActive]}
                      >
                        <Text style={[styles.matchChipText, active && { color: colors.white }]}>
                          {m.fullName} ({m.studentCode})
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
            ) : null}

            {selectedMatch ? (
              <View style={styles.matchDetailBox}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <Text style={styles.matchStudentName}>{selectedMatch.fullName}</Text>
                  <StatusBadge label={selectedMatch.studentCode} tone="primary" />
                </View>
                <Text style={styles.matchMeta}>
                  {selectedMatch.branchName} • Latest: {selectedMatch.currentBatchName}
                  {selectedMatch.currentRollNumber ? ` (Roll ${selectedMatch.currentRollNumber})` : ''}
                </Text>
                <Text style={styles.matchReasons}>{selectedMatch.matchReasons.join(' • ')}</Text>
                {selectedMatch.enrollments.length > 0 ? (
                  <View style={{ marginTop: 6, gap: 3 }}>
                    {selectedMatch.enrollments.slice(0, 3).map((e) => (
                      <Text key={e.id} style={styles.matchEnrLine}>
                        • {e.batchName} ({e.rollNumber ? `Roll ${e.rollNumber}` : 'No Roll'}) —{' '}
                        {e.isOperational ? 'Active' : e.status === 'LEFT' ? 'Withdrawn' : 'Archived/Past'}
                      </Text>
                    ))}
                  </View>
                ) : null}
                {selectedMatch.alreadyEnrolledInTargetBatch ? (
                  <Text style={styles.matchWarnText}>
                    This student is already actively enrolled in the selected target batch.
                  </Text>
                ) : null}
              </View>
            ) : null}

            {selectedMatch && !selectedMatch.alreadyEnrolledInTargetBatch ? (
              <View style={{ marginBottom: 10 }}>
                <Text style={styles.matchModeLabel}>Action for Existing Student:</Text>
                <View style={styles.typeRow}>
                  {[
                    { value: 'ENROLL_NEW_BATCH' as const, label: 'Enroll / Re-Admit' },
                    { value: 'PROMOTE' as const, label: 'Promote & Close Old' },
                  ].map((opt) => {
                    const active = enrollMode === opt.value;
                    return (
                      <Pressable
                        key={opt.value}
                        onPress={() => setEnrollMode(opt.value)}
                        style={[styles.modePill, active && styles.modePillActive]}
                      >
                        <Text style={[styles.modePillText, active && { color: colors.white }]}>
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            <View style={{ gap: 8 }}>
              {selectedMatch && !selectedMatch.alreadyEnrolledInTargetBatch && pendingValues ? (
                <Button
                  title={
                    enrollMode === 'PROMOTE'
                      ? `Promote ${selectedMatch.firstName || 'Student'} to Selected Batch`
                      : `Enroll ${selectedMatch.firstName || 'Student'} in Selected Batch`
                  }
                  compact
                  loading={enrollExistingMutation.isPending}
                  onPress={() =>
                    enrollExistingMutation.mutate({
                      studentId: selectedMatch.id,
                      values: pendingValues,
                      mode: enrollMode,
                    })
                  }
                />
              ) : null}
              {pendingValues ? (
                <Button
                  title="Create Separate Student (Shared Guardian Contact)"
                  variant="accent"
                  compact
                  loading={mutation.isPending}
                  onPress={() => {
                    setMatchModalOpen(false);
                    mutation.mutate({ values: pendingValues, confirmSeparateStudent: true });
                  }}
                />
              ) : null}
              {selectedMatch ? (
                <Button
                  title="Open Existing Student Profile"
                  variant="secondary"
                  compact
                  onPress={() => {
                    setMatchModalOpen(false);
                    router.push(`/(tabs)/students/${selectedMatch.id}`);
                  }}
                />
              ) : null}
              <Button
                title="Cancel"
                variant="ghost"
                compact
                onPress={() => setMatchModalOpen(false)}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base },
  card: { marginBottom: spacing.base },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.primary, marginBottom: 12 },
  errBox: {
    backgroundColor: colors.overdueBg,
    borderWidth: 1,
    borderColor: colors.overdueBorder,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: spacing.md,
  },
  errText: { color: colors.overdue, fontSize: 13, fontWeight: '500' },
  setupNotice: {
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: spacing.md,
  },
  setupNoticeText: { color: colors.accentDark, fontSize: 12.5, fontWeight: '500' },
  previewBanner: {
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: spacing.md,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  previewBannerLabel: { fontSize: 12, fontWeight: '600', color: colors.primaryDark },
  previewBannerVal: { fontSize: 13.5, fontWeight: '700', color: colors.ink },
  payableBanner: {
    backgroundColor: colors.primarySoft,
    borderRadius: radius.md,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  payableLabel: { fontSize: 13, fontWeight: '600', color: colors.primary },
  payableVal: { fontSize: 18, fontWeight: '700', color: colors.primary },
  cashModeStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.paidBg,
    borderWidth: 1,
    borderColor: colors.paidBorder,
    borderRadius: radius.md,
    padding: 10,
    marginTop: 2,
  },
  cashModeTitle: { fontSize: 12.5, fontWeight: '600', color: colors.slate },
  cashModeValue: { fontSize: 12.5, fontWeight: '700', color: colors.paid },
  fieldGroup: { marginBottom: spacing.md },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: colors.ink, marginBottom: 6 },
  typeRow: { flexDirection: 'row', gap: 10 },
  typeCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1.2,
    borderColor: colors.primaryBorder,
    backgroundColor: colors.primarySoft,
    paddingHorizontal: 12,
  },
  typeCardActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  typeLabel: { fontSize: 13.5, fontWeight: '700', color: colors.primaryDark },
  typeLabelActive: { color: colors.white },
  fieldErr: { fontSize: 12, color: colors.overdue, marginTop: 4 },
  modeNote: { fontSize: 12, color: colors.slateMuted, marginTop: 6 },
  matchBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 20, 0.5)',
    justifyContent: 'center',
    padding: spacing.base,
  },
  matchModalCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  matchHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  matchIntro: { fontSize: 12.5, color: colors.slate, lineHeight: 18, marginBottom: 10 },
  matchChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
  },
  matchChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  matchChipText: { fontSize: 12, fontWeight: '600', color: colors.ink },
  matchDetailBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    marginBottom: 12,
  },
  matchStudentName: { fontSize: 15, fontWeight: '700', color: colors.ink, flex: 1 },
  matchMeta: { fontSize: 12.5, fontWeight: '600', color: colors.primaryDark, marginTop: 4 },
  matchReasons: { fontSize: 12, color: colors.slateMuted, marginTop: 4 },
  matchEnrLine: { fontSize: 12, color: colors.slate },
  matchWarnText: { fontSize: 12, fontWeight: '700', color: colors.overdue, marginTop: 6 },
  matchModeLabel: { fontSize: 12, fontWeight: '600', color: colors.ink, marginBottom: 6 },
  modePill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    backgroundColor: colors.primarySoft,
  },
  modePillActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  modePillText: { fontSize: 12, fontWeight: '700', color: colors.primaryDark },
});
