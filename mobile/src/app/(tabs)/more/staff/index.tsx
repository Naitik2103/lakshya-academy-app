import React, { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Modal,
  Pressable,
  RefreshControl,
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
import { OptionPicker } from '@/components/ui/OptionPicker';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { BranchItem, RoleType, StaffPermissions } from '@/types/api';
import { downloadAndShareBackendFile } from '@/utils/files';
import { formatDateTime } from '@/utils/format';

interface StaffAccountItem {
  id: string;
  fullName: string;
  email: string;
  mobile: string | null;
  roleType: RoleType;
  branch: { id: string; name: string; code: string } | null;
  isActive: boolean;
  lastLoginAt: string | null;
  permissions: StaffPermissions;
}

interface AuditLogItem {
  id: string;
  userName: string | null;
  userRole: string | null;
  action: string;
  entityType: string;
  description: string;
  createdAt: string;
}

const PERM_LABELS: { key: keyof StaffPermissions; label: string }[] = [
  { key: 'canViewStudents', label: 'View Students & Profiles' },
  { key: 'canRegisterStudents', label: 'Register New Students' },
  { key: 'canEditStudents', label: 'Edit Student Details & Status' },
  { key: 'canCollectFees', label: 'Collect Fee Payments' },
  { key: 'canApplyDiscounts', label: 'Apply Discounts & Adjustments' },
  { key: 'canIssueReceipts', label: 'Generate & Print Receipts' },
  { key: 'canImportExcel', label: 'Import Students from Excel' },
  { key: 'canExportData', label: 'Export Excel Data' },
  { key: 'canViewReports', label: 'View Financial Reports' },
  { key: 'canManageBatches', label: 'Manage & Archive Batches' },
];

const INITIAL_PERMS: StaffPermissions = {
  canViewStudents: true,
  canRegisterStudents: true,
  canEditStudents: false,
  canCollectFees: true,
  canApplyDiscounts: false,
  canIssueReceipts: true,
  canImportExcel: false,
  canExportData: false,
  canViewReports: false,
  canManageBatches: false,
};

export default function StaffManagementScreen() {
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);
  const [tab, setTab] = useState<'accounts' | 'logs'>('accounts');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<StaffAccountItem | null>(null);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [roleType, setRoleType] = useState<'STAFF' | 'TEACHER' | 'BRANCH_ADMIN'>('STAFF');
  const [branchId, setBranchId] = useState(currentUser?.branch?.id || '');
  const [perms, setPerms] = useState<StaffPermissions>(INITIAL_PERMS);
  const [exportingPdf, setExportingPdf] = useState(false);

  const branchesQuery = useQuery({
    queryKey: ['branches'],
    queryFn: () => apiRequest<BranchItem[]>('/api/branches'),
  });

  const accountsQuery = useQuery({
    queryKey: ['staff-accounts'],
    queryFn: () => apiRequest<StaffAccountItem[]>('/api/staff/accounts'),
    enabled: tab === 'accounts',
  });

  const logsQuery = useQuery({
    queryKey: ['activity-logs'],
    queryFn: () => apiRequest<{ data: AuditLogItem[] }>('/api/activity-logs', { params: { limit: 40 } }),
    enabled: tab === 'logs',
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      if (editingUser) {
        return apiRequest(`/api/staff/accounts/${editingUser.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            fullName: fullName.trim(),
            email: email.trim(),
            mobile: mobile.trim() || undefined,
            roleType,
            branchId: branchId || null,
            staffPermissions: perms,
          }),
        });
      }
      return apiRequest<StaffAccountItem & { temporaryPassword?: string }>('/api/staff/accounts', {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName.trim(),
          email: email.trim(),
          mobile: mobile.trim() || undefined,
          password: password.trim() || undefined,
          roleType,
          branchId: branchId || null,
          staffPermissions: perms,
        }),
      });
    },
    onSuccess: (res) => {
      setModalOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['staff-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['activity-logs'] });
      const tempPass =
        res && typeof res === 'object' && 'temporaryPassword' in res
          ? (res as { temporaryPassword?: string }).temporaryPassword
          : undefined;
      Alert.alert(
        editingUser ? 'Staff Updated' : 'Staff Created',
        tempPass
          ? `Account created. Share this temporary password securely:\n${tempPass}`
          : 'Staff profile and permissions saved.'
      );
    },
    onError: (err) => {
      Alert.alert('Save Error', err instanceof ApiError ? err.message : 'Unable to save staff account');
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (userId: string) =>
      apiRequest(`/api/staff/accounts/${userId}/toggle-status`, { method: 'PATCH' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['staff-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['activity-logs'] });
    },
    onError: (err) => {
      Alert.alert('Error', err instanceof ApiError ? err.message : 'Unable to toggle status');
    },
  });

  const openCreateModal = () => {
    setEditingUser(null);
    setFullName('');
    setEmail('');
    setMobile('');
    setPassword('');
    setRoleType('STAFF');
    setBranchId(currentUser?.branch?.id || branchesQuery.data?.[0]?.id || '');
    setPerms(INITIAL_PERMS);
    setModalOpen(true);
  };

  const openEditModal = (u: StaffAccountItem) => {
    setEditingUser(u);
    setFullName(u.fullName);
    setEmail(u.email);
    setMobile(u.mobile || '');
    setPassword('');
    setRoleType(u.roleType === 'BRANCH_ADMIN' || u.roleType === 'TEACHER' ? u.roleType : 'STAFF');
    setBranchId(u.branch?.id || '');
    setPerms(u.permissions);
    setModalOpen(true);
  };

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Staff & Audit Logs"
        subtitle="Role permissions & sensitive operations"
        showBack
        rightSlot={
          tab === 'accounts' ? (
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <Button
                title="PDF"
                variant="secondary"
                compact
                loading={exportingPdf}
                icon={<Ionicons name="document-text-outline" size={15} color={colors.primaryDark} />}
                onPress={() => {
                  void (async () => {
                    try {
                      setExportingPdf(true);
                      const dateTag = new Date().toISOString().slice(0, 10);
                      await downloadAndShareBackendFile({
                        path: '/api/staff/export/pdf',
                        filename: `Lakshya_Academy_Staff_Report_${dateTag}.pdf`,
                        mimeType: 'application/pdf',
                        dialogTitle: 'Share Staff & Faculty Directory PDF',
                      });
                    } catch (err) {
                      Alert.alert('PDF Error', err instanceof Error ? err.message : 'Unable to export staff PDF');
                    } finally {
                      setExportingPdf(false);
                    }
                  })();
                }}
              />
              <Button
                title="Add"
                compact
                icon={<Ionicons name="add" size={16} color={colors.white} />}
                onPress={openCreateModal}
              />
            </View>
          ) : null
        }
      />

      <View style={styles.segmentWrap}>
        <Pressable
          onPress={() => setTab('accounts')}
          style={[styles.segBtn, tab === 'accounts' && styles.segActive]}
        >
          <Text style={[styles.segText, tab === 'accounts' && styles.segTextActive]}>Staff Accounts</Text>
        </Pressable>
        <Pressable
          onPress={() => setTab('logs')}
          style={[styles.segBtn, tab === 'logs' && styles.segActive]}
        >
          <Text style={[styles.segText, tab === 'logs' && styles.segTextActive]}>Audit Logs</Text>
        </Pressable>
      </View>

      {tab === 'accounts' ? (
        accountsQuery.isLoading ? (
          <LoadingState />
        ) : accountsQuery.isError ? (
          <ErrorState onRetry={() => void accountsQuery.refetch()} />
        ) : (
          <ScrollView
            contentContainerStyle={styles.body}
            refreshControl={
              <RefreshControl
                refreshing={accountsQuery.isRefetching}
                onRefresh={() => void accountsQuery.refetch()}
                tintColor={colors.primary}
              />
            }
          >
            {(accountsQuery.data ?? []).map((u) => (
              <EditorialCard key={u.id} style={styles.card}>
                <View style={styles.rowTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>{u.fullName}</Text>
                    <Text style={styles.sub}>{u.email}{u.mobile ? ` • ${u.mobile}` : ''}</Text>
                    <Text style={styles.sub}>
                      {u.branch ? u.branch.name : 'All Branches'} • Last login: {formatDateTime(u.lastLoginAt)}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <StatusBadge label={u.roleType} tone="primary" />
                    <StatusBadge label={u.isActive ? 'ACTIVE' : 'INACTIVE'} />
                  </View>
                </View>

                {u.roleType !== 'SUPER_ADMIN' ? (
                  <View style={styles.actions}>
                    <Button
                      title="Edit Permissions"
                      variant="secondary"
                      compact
                      onPress={() => openEditModal(u)}
                      style={{ flex: 1 }}
                    />
                    {u.id !== currentUser?.id ? (
                      <Button
                        title={u.isActive ? 'Deactivate' : 'Activate'}
                        variant={u.isActive ? 'danger' : 'primary'}
                        compact
                        onPress={() => toggleMutation.mutate(u.id)}
                      />
                    ) : null}
                  </View>
                ) : null}
              </EditorialCard>
            ))}
          </ScrollView>
        )
      ) : logsQuery.isLoading ? (
        <LoadingState />
      ) : logsQuery.isError ? (
        <ErrorState onRetry={() => void logsQuery.refetch()} />
      ) : (
        <ScrollView
          contentContainerStyle={styles.body}
          refreshControl={
            <RefreshControl
              refreshing={logsQuery.isRefetching}
              onRefresh={() => void logsQuery.refetch()}
              tintColor={colors.primary}
            />
          }
        >
          {(logsQuery.data?.data ?? []).map((log) => (
            <EditorialCard key={log.id} style={styles.card}>
              <View style={styles.rowTop}>
                <StatusBadge label={log.action} tone="primary" />
                <Text style={styles.time}>{formatDateTime(log.createdAt)}</Text>
              </View>
              <Text style={styles.logDesc}>{log.description}</Text>
              <Text style={styles.sub}>
                By {log.userName || 'System'} ({log.userRole || 'SYSTEM'}) • {log.entityType}
              </Text>
            </EditorialCard>
          ))}
        </ScrollView>
      )}

      {/* Create / Edit Staff Modal */}
      <Modal visible={modalOpen} transparent animationType="slide" onRequestClose={() => setModalOpen(false)}>
        <View style={styles.modalWrap}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={typography.h2}>
                {editingUser ? 'Edit Staff & Permissions' : 'New Staff Account'}
              </Text>
              <Pressable onPress={() => setModalOpen(false)}>
                <Ionicons name="close" size={22} color={colors.slate} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ padding: spacing.base }}>
              <FormField label="Full Name" required value={fullName} onChangeText={setFullName} />
              <FormField label="Email" required autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} />
              <FormField label="Mobile" keyboardType="phone-pad" value={mobile} onChangeText={setMobile} />
              {!editingUser ? (
                <FormField
                  label="Initial Password (Optional — auto-generated if blank)"
                  secureTextEntry
                  autoCapitalize="none"
                  value={password}
                  onChangeText={setPassword}
                />
              ) : null}
              <OptionPicker
                label="Role"
                value={roleType}
                onSelect={(v) => setRoleType(v as 'STAFF' | 'TEACHER' | 'BRANCH_ADMIN')}
                options={[
                  { label: 'Office / Fee Staff', value: 'STAFF' },
                  { label: 'Faculty / Teacher', value: 'TEACHER' },
                  ...(currentUser?.roleType === 'SUPER_ADMIN'
                    ? [{ label: 'Branch Admin', value: 'BRANCH_ADMIN' }]
                    : []),
                ]}
              />
              <OptionPicker
                label="Assigned Branch"
                value={branchId}
                onSelect={setBranchId}
                options={(branchesQuery.data ?? []).map((b) => ({ label: b.name, value: b.id }))}
              />

              <Text style={styles.permHead}>Granular Permissions</Text>
              {PERM_LABELS.map((item) => (
                <View key={item.key} style={styles.permRow}>
                  <Text style={styles.permLabel}>{item.label}</Text>
                  <Switch
                    value={perms[item.key]}
                    onValueChange={(val) => setPerms((p) => ({ ...p, [item.key]: val }))}
                    trackColor={{ true: colors.primary }}
                  />
                </View>
              ))}

              <Button
                title={editingUser ? 'Save Changes' : 'Create Staff Account'}
                loading={saveMutation.isPending}
                onPress={() => {
                  if (!fullName.trim() || !email.trim()) {
                    Alert.alert('Validation', 'Name and email are required.');
                    return;
                  }
                  saveMutation.mutate();
                }}
                style={{ marginTop: 14, marginBottom: 20 }}
              />
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  segmentWrap: {
    flexDirection: 'row',
    marginHorizontal: spacing.base,
    marginTop: spacing.md,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: 4,
    gap: 4,
  },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: radius.sm, alignItems: 'center' },
  segActive: { backgroundColor: colors.surface },
  segText: { fontSize: 13, fontWeight: '600', color: colors.slateMuted },
  segTextActive: { color: colors.primary, fontWeight: '700' },
  body: { padding: spacing.base, gap: 10, paddingBottom: 32 },
  card: { padding: 14 },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  name: { fontSize: 15, fontWeight: '700', color: colors.ink },
  sub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  time: { fontSize: 11, color: colors.slateMuted },
  logDesc: { fontSize: 13.5, fontWeight: '600', color: colors.ink, marginTop: 8, marginBottom: 4 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 12 },
  modalWrap: { flex: 1, backgroundColor: 'rgba(15,23,42,0.5)', justifyContent: 'flex-end' },
  modalSheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    maxHeight: '88%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: spacing.base,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  permHead: { fontSize: 14, fontWeight: '700', color: colors.primary, marginTop: 8, marginBottom: 6 },
  permRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceAlt,
  },
  permLabel: { fontSize: 13, color: colors.ink, flex: 1 },
});
