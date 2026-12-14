import React, { useCallback, useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type Href, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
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
import type { BatchItem, BranchItem } from '@/types/api';

const schema = z.object({
  code: z.string().min(2, 'Batch code is required'),
  name: z.string().min(2, 'Batch name is required'),
  timing: z.string().min(2, 'Batch timing is required'),
  capacity: z.string().min(1, 'Capacity required'),
  branchId: z.string().min(1, 'Branch is required'),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  defaultFee: z.string().optional(),
});

type FormValues = z.infer<typeof schema>;

export default function BatchFormScreen() {
  const { editId } = useLocalSearchParams<{ editId?: string }>();
  const queryClient = useQueryClient();
  const { user, isAdmin } = useAuthStore();
  const [serverError, setServerError] = useState<string | null>(null);

  const branchesQuery = useQuery({
    queryKey: ['branches'],
    queryFn: () => apiRequest<BranchItem[]>('/api/branches'),
  });
  const existingBatchQuery = useQuery({
    queryKey: ['batch', editId],
    queryFn: () => apiRequest<BatchItem>(`/api/academics/batches/${editId}`),
    enabled: Boolean(editId),
  });

  useFocusEffect(
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: ['branches'] });
    }, [queryClient])
  );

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
        startDate: b.startDate ? b.startDate.slice(0, 10) : '',
        endDate: b.endDate ? b.endDate.slice(0, 10) : '',
        defaultFee: b.defaultFee ? String(b.defaultFee) : '',
      });
    }
  }, [existingBatchQuery.data, reset]);

  const branchId = watch('branchId');

  const activeBranches = (branchesQuery.data ?? []).filter(
    (b) => b.isActive || b.id === branchId
  );

  useEffect(() => {
    const firstActiveBranch = (branchesQuery.data ?? []).find((b) => b.isActive);
    if (!editId && !branchId && firstActiveBranch) {
      setValue('branchId', firstActiveBranch.id);
    }
  }, [editId, branchId, branchesQuery.data, setValue]);

  const mutation = useMutation({
    mutationFn: (values: FormValues) => {
      const payload = {
        code: values.code.trim().toUpperCase(),
        name: values.name.trim(),
        timing: values.timing.trim(),
        capacity: Number(values.capacity || 40),
        branchId: values.branchId,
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
      void queryClient.invalidateQueries({ queryKey: ['branches'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      if (editId) void queryClient.invalidateQueries({ queryKey: ['batch', editId] });
      Alert.alert('Saved', editId ? 'Batch updated.' : 'New batch created.', [
        { text: 'OK', onPress: () => router.back() },
      ]);
    },
    onError: (err) => {
      setServerError(err instanceof ApiError ? err.message : 'Unable to save batch');
    },
  });

  const missingPrereqs =
    !branchesQuery.isLoading && activeBranches.length === 0;

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader title={editId ? 'Edit Batch' : 'Create Batch'} showBack />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {serverError ? (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{serverError}</Text>
          </View>
        ) : null}

        {missingPrereqs && !editId ? (
          <View style={styles.setupBanner}>
            <Text style={styles.setupBannerText}>
              To create a batch, ensure an active Branch exists first.
            </Text>
            {isAdmin() ? (
              <Button
                title="Open Academic Setup"
                variant="secondary"
                compact
                onPress={() => router.push('/(tabs)/more/academic-setup' as Href)}
                style={{ marginTop: 8 }}
              />
            ) : null}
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
                options={activeBranches.map((b) => ({ label: `${b.name} (${b.code})`, value: b.id }))}
                error={errors.branchId?.message}
                emptyMessage="No active branches found. Create a branch in Academic Setup first."
                emptyActionLabel={isAdmin() ? 'Open Academic Setup' : undefined}
                onEmptyAction={() => router.push('/(tabs)/more/academic-setup' as Href)}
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
  setupBanner: {
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: spacing.md,
  },
  setupBannerText: { color: colors.accentDark, fontSize: 12.5, fontWeight: '500' },
});
