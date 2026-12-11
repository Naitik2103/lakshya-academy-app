import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type Href, router, useFocusEffect } from 'expo-router';
import { Controller, useForm } from 'react-hook-form';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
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
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { BatchItem, BranchItem, ClassItem, CourseItem } from '@/types/api';
import { formatINR } from '@/utils/format';
import {
  validateOptionalMobile,
  validateOptionalName,
  validateRequiredMobile,
  validateRequiredName,
} from '@/utils/studentValidation';

const schema = z
  .object({
    firstName: z.string(),
    lastName: z.string(),
    fatherName: z.string(),
    motherName: z.string().optional(),
    mobile: z.string(),
    alternateMobile: z.string().optional(),
    email: z.string().email('Enter a valid email').optional().or(z.literal('')),
    dob: z.string().optional(),
    gender: z.enum(['MALE', 'FEMALE', 'OTHER']),
    address: z.string().min(4, 'Address is required'),
    admissionDate: z.string().min(8, 'Admission date (YYYY-MM-DD) is required'),
    branchId: z.string().min(1, 'Branch is required'),
    courseId: z.string().min(1, 'Course is required'),
    classId: z.string().min(1, 'Class is required'),
    batchId: z.string().min(1, 'Batch is required'),
    totalCourseFees: z.string().min(1, 'Total course fees required'),
    discount: z.string().optional(),
    initialPaymentAmount: z.string().optional(),
    initialPaymentMethod: z.literal('CASH'),
    status: z.enum(['ACTIVE', 'INACTIVE', 'COMPLETED', 'LEFT']),
  })
  .superRefine((data, ctx) => {
    const fnErr = validateRequiredName(data.firstName, 'First name');
    if (fnErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['firstName'], message: fnErr });

    const lnErr = validateRequiredName(data.lastName, 'Last name');
    if (lnErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lastName'], message: lnErr });

    const fatherErr = validateRequiredName(data.fatherName, "Father's name");
    if (fatherErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fatherName'], message: fatherErr });

    const motherErr = validateOptionalName(data.motherName, "Mother's name");
    if (motherErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['motherName'], message: motherErr });

    const mobileErr = validateRequiredMobile(data.mobile, 'Mobile number');
    if (mobileErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['mobile'], message: mobileErr });

    const altErr = validateOptionalMobile(data.alternateMobile, 'Alternate mobile number');
    if (altErr) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['alternateMobile'], message: altErr });
  });

type FormValues = z.infer<typeof schema>;

export default function NewStudentScreen() {
  const queryClient = useQueryClient();
  const { user, isAdmin } = useAuthStore();
  const [serverError, setServerError] = useState<string | null>(null);

  const branchesQuery = useQuery({
    queryKey: ['branches'],
    queryFn: () => apiRequest<BranchItem[]>('/api/branches'),
  });
  const coursesQuery = useQuery({
    queryKey: ['courses'],
    queryFn: () => apiRequest<CourseItem[]>('/api/academics/courses'),
  });
  const classesQuery = useQuery({
    queryKey: ['classes'],
    queryFn: () => apiRequest<ClassItem[]>('/api/academics/classes'),
  });
  const batchesQuery = useQuery({
    queryKey: ['batches'],
    queryFn: () => apiRequest<BatchItem[]>('/api/academics/batches'),
  });

  useFocusEffect(
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: ['branches'] });
      void queryClient.invalidateQueries({ queryKey: ['courses'] });
      void queryClient.invalidateQueries({ queryKey: ['classes'] });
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
      lastName: '',
      fatherName: '',
      motherName: '',
      mobile: '',
      alternateMobile: '',
      email: '',
      dob: '',
      gender: 'MALE',
      address: '',
      admissionDate: todayStr,
      branchId: user?.branch?.id || '',
      courseId: '',
      classId: '',
      batchId: '',
      totalCourseFees: '0',
      discount: '0',
      initialPaymentAmount: '0',
      initialPaymentMethod: 'CASH',
      status: 'ACTIVE',
    },
  });

  const selectedBranchId = watch('branchId');
  const selectedCourseId = watch('courseId');
  const selectedClassId = watch('classId');
  const selectedBatchId = watch('batchId');
  const totalFeeNum = Number(watch('totalCourseFees') || 0);
  const discountNum = Number(watch('discount') || 0);
  const finalPayable = Math.max(0, totalFeeNum - discountNum);

  const activeBranches = useMemo(
    () => (branchesQuery.data ?? []).filter((b) => b.isActive),
    [branchesQuery.data]
  );

  useEffect(() => {
    const firstActiveBranch = activeBranches[0];
    if (!selectedBranchId && firstActiveBranch) {
      setValue('branchId', firstActiveBranch.id);
    }
  }, [activeBranches, selectedBranchId, setValue]);

  useEffect(() => {
    const batch = batchesQuery.data?.find((b) => b.id === selectedBatchId);
    if (batch) {
      setValue('branchId', batch.branchId);
      setValue('courseId', batch.courseId);
      setValue('classId', batch.classId);
      setValue('totalCourseFees', String(batch.defaultFee ?? 0));
    }
  }, [selectedBatchId, batchesQuery.data, setValue]);

  const mutation = useMutation({
    mutationFn: (values: FormValues) => {
      const initialAmt = Number(values.initialPaymentAmount || 0);
      const firstName = values.firstName.trim();
      const lastName = values.lastName.trim();
      const fullName = `${firstName} ${lastName}`.trim();
      return apiRequest<{
        id: string;
        studentCode: string;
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
          lastName,
          fullName,
          fatherName: values.fatherName.trim(),
          motherName: values.motherName?.trim() || undefined,
          mobile: values.mobile,
          alternateMobile: values.alternateMobile || undefined,
          email: values.email?.trim() || '',
          dob: values.dob?.trim() || undefined,
          gender: values.gender,
          address: values.address.trim(),
          admissionDate: values.admissionDate,
          branchId: values.branchId,
          courseId: values.courseId,
          classId: values.classId,
          batchId: values.batchId,
          totalCourseFees: Number(values.totalCourseFees || 0),
          discount: Number(values.discount || 0),
          status: values.status,
          parentName: values.fatherName.trim(),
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
      if (onboarding?.status === 'EMAIL_FAILED') {
        Alert.alert(
          'Student Saved — Welcome Email Failed',
          `Student ID ${created.studentCode} was saved, but the welcome email could not be sent. Portal login remains disabled until email onboarding succeeds.`,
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
        `Student ID ${created.studentCode} created successfully.`,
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

  const filteredCourses = (coursesQuery.data ?? []).filter(
    (c) =>
      c.isActive && (!selectedBranchId || !c.branchId || c.branchId === selectedBranchId)
  );
  const filteredClasses = (classesQuery.data ?? []).filter(
    (c) =>
      c.isActive &&
      (!selectedBranchId || c.branchId === selectedBranchId) &&
      (!selectedCourseId || c.courseId === selectedCourseId)
  );
  const filteredBatches = (batchesQuery.data ?? []).filter(
    (b) =>
      b.isActive &&
      !b.isArchived &&
      (!selectedBranchId || b.branchId === selectedBranchId) &&
      (!selectedCourseId || b.courseId === selectedCourseId) &&
      (!selectedClassId || b.classId === selectedClassId)
  );

  const masterMissing =
    !branchesQuery.isLoading &&
    !coursesQuery.isLoading &&
    !classesQuery.isLoading &&
    !batchesQuery.isLoading &&
    (activeBranches.length === 0 ||
      filteredCourses.length === 0 ||
      filteredClasses.length === 0 ||
      filteredBatches.length === 0);

  const openAcademicSetup = () => router.push('/(tabs)/more/academic-setup' as Href);

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader title="New Student Admission" subtitle="Auto-generates unique LA-2026 ID" showBack />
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
                label="First Name"
                required
                keyboardType="default"
                autoCapitalize="words"
                placeholder="e.g. Mahesh"
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
                error={errors.firstName?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="lastName"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormField
                label="Last Name"
                required
                keyboardType="default"
                autoCapitalize="words"
                placeholder="e.g. Patel"
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
                error={errors.lastName?.message}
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
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
                error={errors.fatherName?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="motherName"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormField
                label="Mother's Name (Optional)"
                keyboardType="default"
                autoCapitalize="words"
                value={value ?? ''}
                onChangeText={onChange}
                onBlur={onBlur}
                error={errors.motherName?.message}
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
                label="Alternate Mobile (Optional)"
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
            render={({ field: { onChange, value } }) => (
              <FormField label="Date of Birth (YYYY-MM-DD, Optional)" placeholder="2009-05-14" value={value ?? ''} onChangeText={onChange} />
            )}
          />
          <Controller
            control={control}
            name="gender"
            render={({ field: { onChange, value } }) => (
              <OptionPicker
                label="Gender"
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
              <FormField label="Address" required multiline value={value} onChangeText={onChange} onBlur={onBlur} error={errors.address?.message} />
            )}
          />
        </EditorialCard>

        <EditorialCard style={styles.card}>
          <Text style={styles.sectionTitle}>2. Academic Enrollment</Text>
          {masterMissing ? (
            <View style={styles.setupNotice}>
              <Text style={styles.setupNoticeText}>
                Student admission requires an active Branch, Course, Class / Level, and Batch.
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
            name="branchId"
            render={({ field: { onChange, value } }) => (
              <OptionPicker
                label="Branch"
                required
                value={value}
                onSelect={(val) => {
                  onChange(val);
                  const courseStillValid = (coursesQuery.data ?? []).some(
                    (c) => c.id === selectedCourseId && c.isActive && (!c.branchId || c.branchId === val)
                  );
                  if (!courseStillValid) {
                    setValue('courseId', '');
                    setValue('classId', '');
                    setValue('batchId', '');
                  } else {
                    const classStillValid = (classesQuery.data ?? []).some(
                      (cl) =>
                        cl.id === selectedClassId &&
                        cl.isActive &&
                        cl.branchId === val &&
                        cl.courseId === selectedCourseId
                    );
                    if (!classStillValid) {
                      setValue('classId', '');
                      setValue('batchId', '');
                    } else {
                      const batchStillValid = (batchesQuery.data ?? []).some(
                        (b) =>
                          b.id === selectedBatchId &&
                          b.isActive &&
                          !b.isArchived &&
                          b.branchId === val &&
                          b.courseId === selectedCourseId &&
                          b.classId === selectedClassId
                      );
                      if (!batchStillValid) setValue('batchId', '');
                    }
                  }
                }}
                options={activeBranches.map((b) => ({
                  label: `${b.name} (${b.code})`,
                  subtitle: `${b.city}, ${b.state}`,
                  value: b.id,
                }))}
                error={errors.branchId?.message}
                emptyMessage="No active branches found. Create a branch in Academic Setup first."
                emptyActionLabel={isAdmin() ? 'Open Academic Setup' : undefined}
                onEmptyAction={openAcademicSetup}
              />
            )}
          />
          <Controller
            control={control}
            name="courseId"
            render={({ field: { onChange, value } }) => (
              <OptionPicker
                label="Course"
                required
                value={value}
                onSelect={(val) => {
                  onChange(val);
                  const classStillValid = (classesQuery.data ?? []).some(
                    (cl) =>
                      cl.id === selectedClassId &&
                      cl.isActive &&
                      cl.branchId === selectedBranchId &&
                      cl.courseId === val
                  );
                  if (!classStillValid) setValue('classId', '');
                  const batchStillValid = (batchesQuery.data ?? []).some(
                    (b) =>
                      b.id === selectedBatchId &&
                      b.isActive &&
                      !b.isArchived &&
                      b.branchId === selectedBranchId &&
                      b.courseId === val
                  );
                  if (!batchStillValid) setValue('batchId', '');
                  const pickedCourse = coursesQuery.data?.find((c) => c.id === val);
                  if (pickedCourse && Number(totalFeeNum) <= 0) {
                    setValue('totalCourseFees', String(pickedCourse.defaultFee));
                  }
                }}
                options={filteredCourses.map((c) => ({
                  label: `${c.name} (${c.code})`,
                  subtitle: `Default Fee ${formatINR(c.defaultFee)} • ${c.durationMonths} mo`,
                  value: c.id,
                }))}
                disabled={!selectedBranchId}
                error={errors.courseId?.message}
                emptyMessage={
                  selectedBranchId
                    ? 'No active courses available for the selected branch.'
                    : 'Select a branch first.'
                }
                emptyActionLabel={isAdmin() ? 'Open Academic Setup' : undefined}
                onEmptyAction={openAcademicSetup}
              />
            )}
          />
          <Controller
            control={control}
            name="classId"
            render={({ field: { onChange, value } }) => (
              <OptionPicker
                label="Class / Level"
                required
                value={value}
                onSelect={(val) => {
                  onChange(val);
                  const batchStillValid = (batchesQuery.data ?? []).some(
                    (b) =>
                      b.id === selectedBatchId &&
                      b.isActive &&
                      !b.isArchived &&
                      b.branchId === selectedBranchId &&
                      b.courseId === selectedCourseId &&
                      b.classId === val
                  );
                  if (!batchStillValid) setValue('batchId', '');
                }}
                options={filteredClasses.map((c) => ({
                  label: c.level ? `${c.name} (${c.level})` : c.name,
                  subtitle: c.course?.name,
                  value: c.id,
                }))}
                disabled={!selectedBranchId || !selectedCourseId}
                error={errors.classId?.message}
                emptyMessage={
                  !selectedCourseId
                    ? 'Select a course first.'
                    : 'No active classes / levels found for this course.'
                }
                emptyActionLabel={isAdmin() ? 'Open Academic Setup' : undefined}
                onEmptyAction={openAcademicSetup}
              />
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
                options={filteredBatches.map((b) => ({
                  label: `${b.name} (${b.code})`,
                  subtitle: `${b.timing} • Default Fee ${formatINR(b.defaultFee)}`,
                  value: b.id,
                }))}
                disabled={!selectedBranchId || !selectedCourseId || !selectedClassId}
                error={errors.batchId?.message}
                emptyMessage={
                  !selectedClassId
                    ? 'Select a class / level first.'
                    : 'No active batches match this branch, course, and class.'
                }
                emptyActionLabel={isAdmin() ? 'Open Academic Setup' : undefined}
                onEmptyAction={openAcademicSetup}
              />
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
                label="Initial Cash Payment Received Now (Optional, INR)"
                keyboardType="numeric"
                value={value ?? '0'}
                onChangeText={onChange}
                hint="Leave 0 if fee will be collected later. Payment Mode: CASH."
              />
            )}
          />
          <View style={styles.cashModeStrip}>
            <Text style={styles.cashModeTitle}>Initial Payment Mode</Text>
            <Text style={styles.cashModeValue}>CASH (Auto-generates Official Receipt)</Text>
          </View>
        </EditorialCard>

        <Button
          title="Register Student"
          loading={mutation.isPending}
          onPress={handleSubmit((vals) => {
            setServerError(null);
            mutation.mutate(vals);
          })}
          style={{ marginTop: 6, marginBottom: 30 }}
        />
      </ScrollView>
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
});
