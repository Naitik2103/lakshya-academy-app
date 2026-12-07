import React, { useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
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
import { colors, radius, spacing } from '@/theme/tokens';
import type { AcademicYearItem, BatchItem, BranchItem, ClassItem, CourseItem } from '@/types/api';

const schema = z.object({
  code: z.string().min(2, 'Batch code is required'),
  name: z.string().min(2, 'Batch name is required'),
  timing: z.string().min(2, 'Batch timing is required'),
  capacity: z.string().min(1, 'Capacity required'),
  branchId: z.string().min(1, 'Branch is required'),
  courseId: z.string().min(1, 'Course is required'),
  classId: z.string().min(1, 'Class is required'),
  academicYearId: z.string().min(1, 'Academic year is required'),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  defaultFee: z.string().optional(),
});

type FormValues = z.infer<typeof schema>;

export default function BatchFormScreen() {
  const { editId } = useLocalSearchParams<{ editId?: string }>();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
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
  const yearsQuery = useQuery({
    queryKey: ['academic-years'],
    queryFn: () => apiRequest<AcademicYearItem[]>('/api/academics/academic-years'),
  });
  const existingBatchQuery = useQuery({
    queryKey: ['batch', editId],
    queryFn: () => apiRequest<BatchItem>(`/api/academics/batches/${editId}`),
    enabled: Boolean(editId),
  });

  const {
    control,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      code: '',
      name: '',
      timing: '08:00 AM - 10:30 AM',
      capacity: '40',
      branchId: user?.branch?.id || '',
      courseId: '',
      classId: '',
      academicYearId: '',
      startDate: '',
      endDate: '',
      defaultFee: '',
    },
  });

  useEffect(() => {
    const b = existingBatchQuery.data;
    if (b) {
      reset({
        code: b.code,
        name: b.name,
        timing: b.timing,
        capacity: String(b.capacity),
        branchId: b.branchId,
        courseId: b.courseId,
        classId: b.classId,
        academicYearId: b.academicYearId,
        startDate: b.startDate ? b.startDate.slice(0, 10) : '',
        endDate: b.endDate ? b.endDate.slice(0, 10) : '',
        defaultFee: b.defaultFee ? String(b.defaultFee) : '',
      });
    }
  }, [existingBatchQuery.data, reset]);

  const branchId = watch('branchId');
  const courseId = watch('courseId');

  useEffect(() => {
    if (!editId && !branchId && branchesQuery.data?.length) {
      setValue('branchId', branchesQuery.data[0].id);
    }
  }, [editId, branchId, branchesQuery.data, setValue]);

  useEffect(() => {
    if (!editId && yearsQuery.data?.length) {
      const current = yearsQuery.data.find((y) => y.isCurrent) ?? yearsQuery.data[0];
      setValue('academicYearId', current.id);
    }
  }, [editId, yearsQuery.data, setValue]);

  const mutation = useMutation({
    mutationFn: (values: FormValues) => {
      const payload = {
        code: values.code.trim().toUpperCase(),
        name: values.name.trim(),
        timing: values.timing.trim(),
        capacity: Number(values.capacity || 40),
        branchId: values.branchId,
        courseId: values.courseId,
        classId: values.classId,
        academicYearId: values.academicYearId,
        startDate: values.startDate?.trim() || null,
        endDate: values.endDate?.trim() || null,
        defaultFee: values.defaultFee?.trim() ? Number(values.defaultFee) : null,
      };
      if (editId) {
        return apiRequest(`/api/academics/batches/${editId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest('/api/academics/batches', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['batches'] });
      if (editId) void queryClient.invalidateQueries({ queryKey: ['batch', editId] });
      Alert.alert('Saved', editId ? 'Batch updated.' : 'New batch created.', [
        { text: 'OK', onPress: () => router.back() },
      ]);
    },
    onError: (err) => {
      setServerError(err instanceof ApiError ? err.message : 'Unable to save batch');
    },
  });

  const filteredClasses = (classesQuery.data ?? []).filter(
    (c) => (!branchId || c.branchId === branchId) && (!courseId || c.courseId === courseId)
  );

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader title={editId ? 'Edit Batch' : 'Create Batch'} showBack />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {serverError ? (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{serverError}</Text>
          </View>
        ) : null}

        <EditorialCard>
          <Controller
            control={control}
            name="code"
            render={({ field: { onChange, value } }) => (
              <FormField label="Batch Code" required placeholder="JEE-26-A" autoCapitalize="characters" value={value} onChangeText={onChange} error={errors.code?.message} />
            )}
          />
          <Controller
            control={control}
            name="name"
            render={({ field: { onChange, value } }) => (
              <FormField label="Batch Name" required placeholder="JEE Morning Alpha" value={value} onChangeText={onChange} error={errors.name?.message} />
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
                onSelect={onChange}
                options={(branchesQuery.data ?? []).map((b) => ({ label: b.name, value: b.id }))}
                error={errors.branchId?.message}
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
                  const course = coursesQuery.data?.find((c) => c.id === val);
                  if (course && !editId) setValue('defaultFee', String(course.defaultFee));
                }}
                options={(coursesQuery.data ?? []).map((c) => ({ label: c.name, value: c.id }))}
                error={errors.courseId?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="classId"
            render={({ field: { onChange, value } }) => (
              <OptionPicker
                label="Class"
                required
                value={value}
                onSelect={onChange}
                options={filteredClasses.map((c) => ({ label: c.name, value: c.id }))}
                error={errors.classId?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="academicYearId"
            render={({ field: { onChange, value } }) => (
              <OptionPicker
                label="Academic Year"
                required
                value={value}
                onSelect={onChange}
                options={(yearsQuery.data ?? []).map((y) => ({ label: y.name, value: y.id }))}
                error={errors.academicYearId?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="timing"
            render={({ field: { onChange, value } }) => (
              <FormField label="Timing" required value={value} onChangeText={onChange} error={errors.timing?.message} />
            )}
          />
          <Controller
            control={control}
            name="capacity"
            render={({ field: { onChange, value } }) => (
              <FormField label="Capacity" required keyboardType="numeric" value={value} onChangeText={onChange} error={errors.capacity?.message} />
            )}
          />
          <Controller
            control={control}
            name="defaultFee"
            render={({ field: { onChange, value } }) => (
              <FormField label="Default Batch Fee (INR)" keyboardType="numeric" value={value ?? ''} onChangeText={onChange} />
            )}
          />
          <Controller
            control={control}
            name="startDate"
            render={({ field: { onChange, value } }) => (
              <FormField label="Start Date (YYYY-MM-DD, Optional)" placeholder="2026-04-01" value={value ?? ''} onChangeText={onChange} />
            )}
          />
          <Controller
            control={control}
            name="endDate"
            render={({ field: { onChange, value } }) => (
              <FormField label="End Date (YYYY-MM-DD, Optional)" placeholder="2027-03-31" value={value ?? ''} onChangeText={onChange} />
            )}
          />

          <Button
            title={editId ? 'Update Batch' : 'Create Batch'}
            loading={mutation.isPending}
            onPress={handleSubmit((vals) => {
              setServerError(null);
              mutation.mutate(vals);
            })}
            style={{ marginTop: 8 }}
          />
        </EditorialCard>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 32 },
  errBox: {
    backgroundColor: colors.overdueBg,
    borderWidth: 1,
    borderColor: colors.overdueBorder,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: spacing.md,
  },
  errText: { color: colors.overdue, fontSize: 13 },
});
