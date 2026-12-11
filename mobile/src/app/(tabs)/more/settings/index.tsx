import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
import { colors, spacing, typography } from '@/theme/tokens';
import type { AcademySettingsData } from '@/types/api';
import { downloadAndShareBackendFile } from '@/utils/files';

const INDIAN_GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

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
  const [gstError, setGstError] = useState<string | null>(null);
  const [receiptPrefix, setReceiptPrefix] = useState(s?.receiptPrefix || 'LA');
  const [receiptFormat, setReceiptFormat] = useState<'ACADEMIC_YEAR_SLASH' | 'LEGACY_DASH'>(
    s?.receiptFormat || 'ACADEMIC_YEAR_SLASH'
  );
  const [authorizedSignatory, setAuthorizedSignatory] = useState(s?.authorizedSignatory || '');
  const [receiptFooterNote, setReceiptFooterNote] = useState(s?.receiptFooterNote || '');
  const [reminderDaysBefore, setReminderDaysBefore] = useState(String(s?.reminderDaysBefore ?? 5));
  const [reminderOnDueDate, setReminderOnDueDate] = useState(s?.reminderOnDueDate ?? true);
  const [reminderDaysAfter, setReminderDaysAfter] = useState(String(s?.reminderDaysAfter ?? 3));
  const [backingUp, setBackingUp] = useState(false);

  const normalizedGst = gstNumber.trim().toUpperCase();

  const handleSave = () => {
    if (normalizedGst && !INDIAN_GSTIN_REGEX.test(normalizedGst)) {
      setGstError('Enter a valid 15-character Indian GSTIN or leave blank.');
      return;
    }
    setGstError(null);
    saveMutation.mutate();
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          academyName: academyName.trim(),
          tagline: tagline.trim(),
          email: email.trim(),
          phone: phone.trim(),
          address: address.trim(),
          gstNumber: normalizedGst || null,
          receiptPrefix: receiptPrefix.trim(),
          receiptFormat,
          authorizedSignatory: authorizedSignatory.trim(),
          receiptFooterNote: receiptFooterNote.trim(),
          reminderDaysBefore: Number(reminderDaysBefore || 5),
          reminderOnDueDate,
          reminderDaysAfter: Number(reminderDaysAfter || 3),
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['academy-settings'] });
      void queryClient.invalidateQueries({ queryKey: ['receipt'] });
      Alert.alert('Settings Saved', 'Lakshya Academy configuration updated.');
    },
    onError: (err) => {
      Alert.alert('Save Error', err instanceof ApiError ? err.message : 'Unable to update settings');
    },
  });

  const integrations = data.integrations;
  const gstConfigured = Boolean(normalizedGst || s?.gstNumber?.trim());

  return (
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <EditorialCard accent="primary" style={styles.card}>
        <View style={styles.aboutRow}>
          <LakshyaLogo size={68} bordered borderRadius={10} padding={3} />
          <View style={{ flex: 1 }}>
            <Text style={styles.aboutOverline}>ABOUT INSTITUTE</Text>
            <Text style={styles.aboutTitle}>{academyName}</Text>
            <Text style={styles.aboutSub}>લક્ષ્ય એકેડમી • Here We Create Awakened Minds</Text>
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
            label="Google Sign-In (OAuth)"
            status={integrations.googleSignInConfigured ? 'CONFIGURED' : 'NOT CONFIGURED'}
            tone={integrations.googleSignInConfigured ? 'paid' : 'neutral'}
          />
          <StatusRow
            label="Default Currency"
            status={s?.defaultCurrency || 'INR'}
            tone="primary"
          />
          <StatusRow
            label="Active Academic Year"
            status={data.academicYears.find((y) => y.isCurrent)?.name || '—'}
            tone="primary"
          />
        </View>
      </EditorialCard>

      <EditorialCard style={styles.card}>
        <Text style={styles.sectionTitle}>Academy Profile & Receipt Branding</Text>
        <FormField label="Academy Name" value={academyName} onChangeText={setAcademyName} editable={isSuperAdmin} />
        <FormField label="Tagline" value={tagline} onChangeText={setTagline} editable={isSuperAdmin} />
        <FormField label="Official Email" value={email} onChangeText={setEmail} editable={isSuperAdmin} />
        <FormField label="Phone" value={phone} onChangeText={setPhone} editable={isSuperAdmin} />
        <FormField label="Address" multiline value={address} onChangeText={setAddress} editable={isSuperAdmin} />
        <FormField
          label="Academy GSTIN (15 Characters)"
          value={gstNumber}
          onChangeText={(text) => {
            setGstNumber(text.toUpperCase());
            if (gstError) setGstError(null);
          }}
          autoCapitalize="characters"
          maxLength={15}
          placeholder="Leave blank until GSTIN is available"
          hint="Printed on every official fee receipt. Blank shows 'GSTIN: Not Configured'."
          error={gstError ?? undefined}
          editable={isSuperAdmin}
        />
        <FormField label="Receipt Prefix" value={receiptPrefix} onChangeText={setReceiptPrefix} editable={isSuperAdmin} />
        <OptionPicker
          label="Receipt Numbering Format"
          value={receiptFormat}
          onSelect={(v) => setReceiptFormat(v as 'ACADEMIC_YEAR_SLASH' | 'LEGACY_DASH')}
          options={[
            { label: 'Branch Academic Year (LA-UNAI-26-27-0001)', value: 'ACADEMIC_YEAR_SLASH' },
            { label: 'Legacy Dash (LA-UNAI-2026-1001)', value: 'LEGACY_DASH' },
          ]}
        />
        <FormField label="Authorized Signatory" value={authorizedSignatory} onChangeText={setAuthorizedSignatory} editable={isSuperAdmin} />
        <FormField label="Receipt Footer Note" multiline value={receiptFooterNote} onChangeText={setReceiptFooterNote} editable={isSuperAdmin} />
      </EditorialCard>

      <EditorialCard style={styles.card}>
        <Text style={styles.sectionTitle}>Fee Reminder Preferences</Text>
        <FormField label="Remind Days Before Due Date" keyboardType="numeric" value={reminderDaysBefore} onChangeText={setReminderDaysBefore} editable={isSuperAdmin} />
        <View style={styles.switchRow}>
          <Text style={styles.switchLabel}>Send Reminder on Due Date</Text>
          <Switch value={reminderOnDueDate} onValueChange={setReminderOnDueDate} disabled={!isSuperAdmin} trackColor={{ true: colors.primary }} />
        </View>
        <FormField label="Overdue Reminder After (Days)" keyboardType="numeric" value={reminderDaysAfter} onChangeText={setReminderDaysAfter} editable={isSuperAdmin} />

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

  const query = useQuery({
    queryKey: ['academy-settings'],
    queryFn: () => apiRequest<AcademySettingsData>('/api/settings'),
  });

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
        key={query.data.settings?.id ?? 'default'}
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
});
