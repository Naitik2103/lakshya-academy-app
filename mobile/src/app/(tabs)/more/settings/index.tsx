import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { FormField } from '@/components/ui/FormField';
import { LakshyaLogo } from '@/components/ui/LakshyaLogo';
import { OptionPicker } from '@/components/ui/OptionPicker';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { AcademySettingsData } from '@/types/api';
import { downloadAndShareBackendFile } from '@/utils/files';
import { validateAcademySettingsForm } from '@/utils/receiptBranding';

function buildSettingsSignature(s: AcademySettingsData['settings']): string {
  if (!s) return 'null';
  return [
    s.id,
    s.updatedAt ?? '',
    s.academyName,
    s.tagline,
    s.email,
    s.phone,
    s.address,
    s.gstNumber ?? '',
    s.receiptPrefix,
    s.receiptFormat,
    s.authorizedSignatory,
    s.receiptFooterNote,
    String(s.reminderDaysBefore),
    String(s.reminderOnDueDate),
    String(s.reminderDaysAfter),
  ].join('|');
}

function SettingsForm({
  data,
  isSuperAdmin,
}: {
  data: AcademySettingsData;
  isSuperAdmin: boolean;
}) {
  const queryClient = useQueryClient();
  const s = data.settings;

  const [academyName, setAcademyName] = useState(s?.academyName || 'Lakshya Academy');
  const [tagline, setTagline] = useState(s?.tagline || '');
  const [email, setEmail] = useState(s?.email || '');
  const [phone, setPhone] = useState(s?.phone || '');
  const [address, setAddress] = useState(s?.address || '');
  const [gstNumber, setGstNumber] = useState((s?.gstNumber || '').trim().toUpperCase());
  const [receiptPrefix, setReceiptPrefix] = useState(s?.receiptPrefix || 'LA');
  const [receiptFormat, setReceiptFormat] = useState<'ACADEMIC_YEAR_SLASH' | 'LEGACY_DASH'>(
    s?.receiptFormat || 'ACADEMIC_YEAR_SLASH'
  );
  const [authorizedSignatory, setAuthorizedSignatory] = useState(s?.authorizedSignatory || '');
  const [receiptFooterNote, setReceiptFooterNote] = useState(s?.receiptFooterNote || '');
  const [reminderDaysBefore, setReminderDaysBefore] = useState(String(s?.reminderDaysBefore ?? 5));
  const [reminderOnDueDate, setReminderOnDueDate] = useState(s?.reminderOnDueDate ?? true);
  const [reminderDaysAfter, setReminderDaysAfter] = useState(String(s?.reminderDaysAfter ?? 3));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({});
  const [saveFeedback, setSaveFeedback] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);
  const [backingUp, setBackingUp] = useState(false);

  const serverSignature = buildSettingsSignature(s);
  const lastSyncedSignatureRef = useRef(serverSignature);

  const syncFromSettings = useCallback((next: AcademySettingsData['settings']) => {
    setAcademyName(next?.academyName || 'Lakshya Academy');
    setTagline(next?.tagline || '');
    setEmail(next?.email || '');
    setPhone(next?.phone || '');
    setAddress(next?.address || '');
    setGstNumber((next?.gstNumber || '').trim().toUpperCase());
    setReceiptPrefix(next?.receiptPrefix || 'LA');
    setReceiptFormat(next?.receiptFormat || 'ACADEMIC_YEAR_SLASH');
    setAuthorizedSignatory(next?.authorizedSignatory || '');
    setReceiptFooterNote(next?.receiptFooterNote || '');
    setReminderDaysBefore(String(next?.reminderDaysBefore ?? 5));
    setReminderOnDueDate(next?.reminderOnDueDate ?? true);
    setReminderDaysAfter(String(next?.reminderDaysAfter ?? 3));
  }, []);

  const saveMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiRequest<NonNullable<AcademySettingsData['settings']>>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: async (updated) => {
      syncFromSettings(updated);
      lastSyncedSignatureRef.current = buildSettingsSignature(updated);
      queryClient.setQueryData<AcademySettingsData>(['academy-settings'], (prev) =>
        prev
          ? {
              ...prev,
              settings: updated,
              integrations: {
                ...prev.integrations,
                gstConfigured: Boolean(updated.gstNumber?.trim()),
              },
            }
          : prev
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['academy-settings'] }),
        queryClient.invalidateQueries({ queryKey: ['receipt'] }),
        queryClient.invalidateQueries({ queryKey: ['receipts'] }),
        queryClient.invalidateQueries({ queryKey: ['reports-summary'] }),
        queryClient.invalidateQueries({ queryKey: ['batch-summary'] }),
      ]);
      setFieldErrors({});
      setSaveFeedback({
        tone: 'success',
        message: 'Academy settings updated. Official receipts now use the saved address and branding.',
      });
      Alert.alert('Settings Saved', 'Lakshya Academy configuration updated.');
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : 'Unable to update settings';
      setSaveFeedback({ tone: 'error', message: msg });
      Alert.alert('Save Error', msg);
    },
  });

  useEffect(() => {
    if (serverSignature !== lastSyncedSignatureRef.current && !saveMutation.isPending) {
      lastSyncedSignatureRef.current = serverSignature;
      syncFromSettings(s);
    }
  }, [serverSignature, s, saveMutation.isPending, syncFromSettings]);

  const handleSave = () => {
    if (saveMutation.isPending) return;
    const validation = validateAcademySettingsForm({
      academyName,
      tagline,
      email,
      phone,
      address,
      gstNumber,
      receiptPrefix,
      receiptFormat,
      authorizedSignatory,
      receiptFooterNote,
      reminderDaysBefore,
      reminderOnDueDate,
      reminderDaysAfter,
    });

    if (!validation.ok) {
      setFieldErrors(validation.fieldErrors);
      setSaveFeedback({ tone: 'error', message: validation.summaryError });
      return;
    }

    setFieldErrors({});
    setSaveFeedback(null);
    saveMutation.mutate(validation.payload);
  };

  const normalizedGst = gstNumber.trim().toUpperCase();
  const gstConfigured = Boolean(normalizedGst || s?.gstNumber?.trim());

  const clearFieldError = (key: string) => {
    if (fieldErrors[key]) {
      setFieldErrors((prev) => ({ ...prev, [key]: undefined }));
    }
    if (saveFeedback) setSaveFeedback(null);
  };

  return (
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <EditorialCard accent="primary" style={styles.card}>
        <View style={styles.aboutRow}>
          <LakshyaLogo size={68} bordered borderRadius={10} padding={3} />
          <View style={{ flex: 1 }}>
            <Text style={styles.aboutOverline}>ABOUT INSTITUTE</Text>
            <Text style={styles.aboutTitle}>{academyName || 'Lakshya Academy'}</Text>
            <Text style={styles.aboutSub}>
              લક્ષ્ય એકેડમી • {tagline.trim() || 'HERE WE CREATE AWAKENED MINDS'}
            </Text>
            <Text style={styles.aboutMeta}>Institute Management Portal • v1.0.0</Text>
          </View>
        </View>
      </EditorialCard>

      <EditorialCard accent="primary" style={styles.card}>
        <Text style={typography.h2}>System & Receipt Status</Text>
        <Text style={styles.sub}>Cash-only counter fee collection with GST-ready receipts.</Text>
        <View style={styles.statusList}>
          <StatusRow
            label="Fee Collection Mode"
            status="CASH ONLY"
            tone="paid"
          />
          <StatusRow
            label="Academy GSTIN"
            status={gstConfigured ? 'CONFIGURED' : 'NOT CONFIGURED'}
            tone={gstConfigured ? 'paid' : 'partial'}
          />
          <StatusRow
            label="Default Currency"
            status={s?.defaultCurrency || 'INR'}
            tone="primary"
          />
        </View>
      </EditorialCard>

      <EditorialCard style={styles.card}>
        <Text style={styles.sectionTitle}>Academy Profile & Receipt Branding</Text>
        <FormField
          label="Academy Name"
          value={academyName}
          onChangeText={(text) => {
            setAcademyName(text);
            clearFieldError('academyName');
          }}
          error={fieldErrors.academyName}
          editable={isSuperAdmin}
        />
        <FormField
          label="Tagline"
          value={tagline}
          onChangeText={(text) => {
            setTagline(text);
            if (saveFeedback) setSaveFeedback(null);
          }}
          editable={isSuperAdmin}
        />
        <FormField
          label="Official Email"
          value={email}
          keyboardType="email-address"
          autoCapitalize="none"
          onChangeText={(text) => {
            setEmail(text);
            clearFieldError('email');
          }}
          error={fieldErrors.email}
          editable={isSuperAdmin}
        />
        <FormField
          label="Phone"
          value={phone}
          keyboardType="phone-pad"
          onChangeText={(text) => {
            setPhone(text);
            if (saveFeedback) setSaveFeedback(null);
          }}
          editable={isSuperAdmin}
        />
        <FormField
          label="Address"
          multiline
          value={address}
          onChangeText={(text) => {
            setAddress(text);
            clearFieldError('address');
          }}
          hint="Printed on Official Fee Receipts and academy documents."
          error={fieldErrors.address}
          editable={isSuperAdmin}
        />
        <FormField
          label="Academy GSTIN (15 Characters)"
          value={gstNumber}
          onChangeText={(text) => {
            setGstNumber(text.toUpperCase());
            clearFieldError('gstNumber');
          }}
          autoCapitalize="characters"
          maxLength={15}
          placeholder="Leave blank until GSTIN is available"
          hint="Printed on every official fee receipt. Blank shows 'GSTIN: Not Configured'."
          error={fieldErrors.gstNumber}
          editable={isSuperAdmin}
        />
        <FormField
          label="Receipt Prefix"
          value={receiptPrefix}
          onChangeText={(text) => {
            setReceiptPrefix(text);
            clearFieldError('receiptPrefix');
          }}
          error={fieldErrors.receiptPrefix}
          editable={isSuperAdmin}
        />
        <OptionPicker
          label="Receipt Numbering Format"
          value={receiptFormat}
          onSelect={(v) => {
            setReceiptFormat(v as 'ACADEMIC_YEAR_SLASH' | 'LEGACY_DASH');
            if (saveFeedback) setSaveFeedback(null);
          }}
          options={[
            { label: 'Branch Academic Year (LA-UNAI-26-27-0001)', value: 'ACADEMIC_YEAR_SLASH' },
            { label: 'Legacy Dash (LA-UNAI-2026-1001)', value: 'LEGACY_DASH' },
          ]}
          disabled={!isSuperAdmin}
        />
        <FormField
          label="Authorized Signatory"
          value={authorizedSignatory}
          onChangeText={(text) => {
            setAuthorizedSignatory(text);
            if (saveFeedback) setSaveFeedback(null);
          }}
          editable={isSuperAdmin}
        />
        <FormField
          label="Receipt Footer Note"
          multiline
          value={receiptFooterNote}
          onChangeText={(text) => {
            setReceiptFooterNote(text);
            if (saveFeedback) setSaveFeedback(null);
          }}
          editable={isSuperAdmin}
        />
      </EditorialCard>

      <EditorialCard style={styles.card}>
        <Text style={styles.sectionTitle}>Fee Reminder Preferences</Text>
        <FormField
          label="Remind Days Before Due Date"
          keyboardType="numeric"
          value={reminderDaysBefore}
          onChangeText={(text) => {
            setReminderDaysBefore(text);
            clearFieldError('reminderDaysBefore');
          }}
          error={fieldErrors.reminderDaysBefore}
          editable={isSuperAdmin}
        />
        <View style={styles.switchRow}>
          <Text style={styles.switchLabel}>Send Reminder on Due Date</Text>
          <Switch
            value={reminderOnDueDate}
            onValueChange={(val) => {
              setReminderOnDueDate(val);
              if (saveFeedback) setSaveFeedback(null);
            }}
            disabled={!isSuperAdmin}
            trackColor={{ true: colors.primary }}
          />
        </View>
        <FormField
          label="Overdue Reminder After (Days)"
          keyboardType="numeric"
          value={reminderDaysAfter}
          onChangeText={(text) => {
            setReminderDaysAfter(text);
            clearFieldError('reminderDaysAfter');
          }}
          error={fieldErrors.reminderDaysAfter}
          editable={isSuperAdmin}
        />

        {saveFeedback ? (
          <View
            style={[
              styles.feedbackBanner,
              saveFeedback.tone === 'success' ? styles.feedbackSuccess : styles.feedbackError,
            ]}
          >
            <Text
              style={[
                styles.feedbackText,
                saveFeedback.tone === 'success'
                  ? styles.feedbackTextSuccess
                  : styles.feedbackTextError,
              ]}
            >
              {saveFeedback.message}
            </Text>
          </View>
        ) : null}

        {isSuperAdmin ? (
          <Button
            title="Save Academy Settings"
            loading={saveMutation.isPending}
            onPress={handleSave}
            style={{ marginTop: 8 }}
          />
        ) : (
          <Text style={styles.sub}>Only Super Admin can modify global academy settings.</Text>
        )}
      </EditorialCard>

      {isSuperAdmin ? (
        <Button
          title="Export Full JSON Backup Snapshot"
          variant="secondary"
          loading={backingUp}
          onPress={() => {
            void (async () => {
              try {
                setBackingUp(true);
                await downloadAndShareBackendFile({
                  path: '/api/settings/backup',
                  filename: `lakshya-backup-${Date.now()}.json`,
                  mimeType: 'application/json',
                });
              } catch (err) {
                Alert.alert('Backup Error', err instanceof Error ? err.message : 'Unable to export backup');
              } finally {
                setBackingUp(false);
              }
            })();
          }}
        />
      ) : null}
    </ScrollView>
  );
}

export default function SettingsScreen() {
  const user = useAuthStore((s) => s.user);
  const isSuperAdmin = user?.roleType === 'SUPER_ADMIN';
  const hasFocusedOnceRef = useRef(false);

  const query = useQuery({
    queryKey: ['academy-settings'],
    queryFn: () => apiRequest<AcademySettingsData>('/api/settings'),
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const { refetch } = query;

  useFocusEffect(
    useCallback(() => {
      if (!hasFocusedOnceRef.current) {
        hasFocusedOnceRef.current = true;
        return;
      }
      void refetch();
    }, [refetch])
  );

  if (query.isLoading) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Academy Settings" showBack />
        <LoadingState />
      </View>
    );
  }

  if (query.isError || !query.data) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Academy Settings" showBack />
        <ErrorState onRetry={() => void query.refetch()} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader title="Academy Settings" subtitle="Branding, receipts & reminders" showBack />
      <SettingsForm
        data={query.data}
        isSuperAdmin={isSuperAdmin}
      />
    </KeyboardAvoidingView>
  );
}

function StatusRow({
  label,
  status,
  tone,
}: {
  label: string;
  status: string;
  tone: 'paid' | 'partial' | 'primary' | 'neutral';
}) {
  return (
    <View style={styles.statusRow}>
      <Text style={styles.statusLabel}>{label}</Text>
      <StatusBadge label={status} tone={tone} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 36 },
  card: { marginBottom: spacing.base },
  sub: { fontSize: 12.5, color: colors.slateMuted, marginTop: 3 },
  statusList: { marginTop: 10, gap: 8 },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
  },
  statusLabel: { fontSize: 13, fontWeight: '600', color: colors.ink },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.primaryDark, marginBottom: 12 },
  aboutRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  aboutOverline: { fontSize: 10, fontWeight: '700', letterSpacing: 0.8, color: colors.primaryDark },
  aboutTitle: { fontSize: 16, fontWeight: '700', color: colors.ink, marginTop: 2 },
  aboutSub: { fontSize: 12, color: colors.slate, marginTop: 2 },
  aboutMeta: { fontSize: 11.5, color: colors.slateMuted, marginTop: 4 },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  switchLabel: { fontSize: 13.5, fontWeight: '600', color: colors.ink },
  feedbackBanner: {
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 4,
    marginBottom: 8,
  },
  feedbackSuccess: {
    backgroundColor: colors.paidBg,
    borderColor: colors.paidBorder,
  },
  feedbackError: {
    backgroundColor: colors.overdueBg,
    borderColor: colors.overdueBorder,
  },
  feedbackText: {
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 18,
  },
  feedbackTextSuccess: {
    color: colors.paid,
  },
  feedbackTextError: {
    color: colors.overdue,
  },
});
