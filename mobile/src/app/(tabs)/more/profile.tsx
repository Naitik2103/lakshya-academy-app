import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { type Href, router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { RoleType } from '@/types/api';
import { formatDateTime } from '@/utils/format';

function formatRoleTitle(role?: RoleType): string {
  switch (role) {
    case 'SUPER_ADMIN':
      return 'SUPER ADMIN';
    case 'BRANCH_ADMIN':
      return 'BRANCH ADMIN';
    case 'STAFF':
      return 'STAFF';
    case 'TEACHER':
      return 'TEACHER';
    case 'STUDENT':
      return 'STUDENT';
    case 'PARENT':
      return 'PARENT';
    default:
      return 'USER';
  }
}

export default function MyProfileScreen() {
  const { user } = useAuthStore();
  const isAccountActive = user?.isActive !== false;

  return (
    <View style={styles.screen}>
      <ScreenHeader title="My Profile" subtitle="Account details" showBack />
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {/* Profile Summary Card */}
        <EditorialCard accent="primary" style={styles.card}>
          <Text style={styles.kicker}>PROFILE</Text>
          <View style={styles.avatarCenter}>
            <View style={styles.avatarRing}>
              <UserAvatar name={user?.fullName} avatarUrl={user?.avatarUrl ?? null} size={96} />
            </View>

            <Text style={styles.profileTitle}>{user?.fullName || 'Lakshya Member'}</Text>
            <View style={styles.badgeRow}>
              <StatusBadge label={formatRoleTitle(user?.roleType)} tone="primary" />
              <StatusBadge
                label={isAccountActive ? 'ACTIVE' : 'INACTIVE'}
                tone={isAccountActive ? 'paid' : 'overdue'}
              />
            </View>
          </View>
        </EditorialCard>

        {/* Account Information Card (Read-Only) */}
        <EditorialCard style={styles.card}>
          <Text style={styles.kicker}>ACCOUNT INFORMATION</Text>
          <View style={styles.infoList}>
            <ProfileInfoRow label="Full Name" value={user?.fullName || '—'} />
            <ProfileInfoRow label="Email Address" value={user?.email || '—'} />
            <ProfileInfoRow label="Mobile Number" value={user?.mobile || 'Not configured'} />
            <ProfileInfoRow label="Account Role" value={formatRoleTitle(user?.roleType)} />
            <ProfileInfoRow
              label="Account Status"
              value={isAccountActive ? 'Active' : 'Inactive'}
              valueColor={isAccountActive ? colors.paid : colors.overdue}
            />
            <ProfileInfoRow
              label="Branch"
              value={user?.branch ? `${user.branch.name} (${user.branch.code})` : 'All Branches'}
            />
            <ProfileInfoRow
              label="Last Login"
              value={user?.lastLoginAt ? formatDateTime(user.lastLoginAt) : 'Current active session'}
              last
            />
          </View>

          <View style={styles.securityNote}>
            <Ionicons name="lock-closed-outline" size={15} color={colors.slateMuted} />
            <Text style={styles.securityNoteText}>
              Name, email, mobile number, role, and permissions are managed strictly by your academy administrator.
            </Text>
          </View>
        </EditorialCard>

        {/* Account Security Shortcut */}
        <EditorialCard padded={false} style={styles.securityCard}>
          <Pressable
            onPress={() => router.push('/(tabs)/more/change-password' as Href)}
            style={({ pressed }) => [styles.securityRow, pressed && styles.rowPressed]}
          >
            <View style={styles.iconBox}>
              <Ionicons name="key-outline" size={19} color={colors.primaryDark} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={typography.h3}>Change Password</Text>
              <Text style={styles.securitySub}>Update your account login password</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.slateLight} />
          </Pressable>
        </EditorialCard>
      </ScrollView>
    </View>
  );
}

function ProfileInfoRow({
  label,
  value,
  valueColor,
  last,
}: {
  label: string;
  value: string;
  valueColor?: string;
  last?: boolean;
}) {
  return (
    <View style={[styles.infoRow, !last && styles.infoBorder]}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={[styles.infoVal, valueColor ? { color: valueColor } : undefined]} selectable>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 32, gap: spacing.base },
  card: { padding: spacing.base },
  kicker: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.primaryDark,
    letterSpacing: 0.7,
    marginBottom: 12,
  },
  avatarCenter: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  avatarRing: {
    padding: 3,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: colors.primaryBorder,
    backgroundColor: colors.white,
  },
  profileTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.ink,
    marginTop: 10,
    textAlign: 'center',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  infoList: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.white,
    overflow: 'hidden',
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 11,
    gap: 12,
  },
  infoBorder: {
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceAlt,
  },
  infoLabel: {
    fontSize: 12.5,
    color: colors.slateMuted,
    width: 110,
  },
  infoVal: {
    flex: 1,
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
    textAlign: 'right',
    lineHeight: 18,
  },
  securityNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 12,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    padding: 10,
  },
  securityNoteText: {
    flex: 1,
    fontSize: 11.5,
    color: colors.slateMuted,
    lineHeight: 16,
  },
  securityCard: { overflow: 'hidden' },
  securityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    gap: 12,
  },
  rowPressed: { backgroundColor: colors.surfaceAlt },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  securitySub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
});
