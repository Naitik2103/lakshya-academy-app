import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { type Href, router } from 'expo-router';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing } from '@/theme/tokens';
import type { RoleType } from '@/types/api';

interface MenuItemConfig {
  title: string;
  subtitle: string;
  icon: keyof typeof Ionicons.glyphMap;
  route: string;
}

interface MenuSectionConfig {
  title: string;
  items: MenuItemConfig[];
}

function formatRoleLabel(role?: RoleType): string {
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
      return 'STAFF';
  }
}

export default function MoreMenuScreen() {
  const { user, isAdmin, hasPermission, signOut } = useAuthStore();

  const academyManagementItems = [
    hasPermission('canViewReports') && {
      title: 'Reports & Analytics',
      subtitle: 'Cash collections, month-wise, batch-wise, overdue & refunds',
      icon: 'bar-chart-outline' as const,
      route: '/(tabs)/more/reports',
    },
    (hasPermission('canImportExcel') || hasPermission('canExportData')) && {
      title: 'Excel Import & Export',
      subtitle: 'Template download, preview validator, and .xlsx exports',
      icon: 'document-attach-outline' as const,
      route: '/(tabs)/more/excel',
    },
    {
      title: 'Notifications & Reminders',
      subtitle: 'Fee alerts, reminders, and announcements',
      icon: 'notifications-outline' as const,
      route: '/(tabs)/more/notifications',
    },
    isAdmin() && {
      title: 'Academic Setup',
      subtitle: 'Manage branches & batches',
      icon: 'school-outline' as const,
      route: '/(tabs)/more/academic-setup',
    },
    isAdmin() && {
      title: 'Archive',
      subtitle: 'Restore archived branches, students & batches safely',
      icon: 'archive-outline' as const,
      route: '/(tabs)/more/archive',
    },
    isAdmin() && {
      title: 'Staff & Audit Logs',
      subtitle: 'Create staff accounts, permissions & financial audit trail',
      icon: 'shield-checkmark-outline' as const,
      route: '/(tabs)/more/staff',
    },
    isAdmin() && {
      title: 'Academy Settings',
      subtitle: 'Branding, GSTIN, receipt numbering & reminders',
      icon: 'settings-outline' as const,
      route: '/(tabs)/more/settings',
    },
  ].filter(Boolean) as MenuItemConfig[];

  const sections: MenuSectionConfig[] = [
    {
      title: 'ACCOUNT',
      items: [
        {
          title: 'My Profile',
          subtitle: 'View your account details',
          icon: 'person-circle-outline',
          route: '/(tabs)/more/profile',
        },
      ],
    },
    ...(academyManagementItems.length > 0
      ? [
          {
            title: 'ACADEMY MANAGEMENT',
            items: academyManagementItems,
          },
        ]
      : []),
    {
      title: 'PREFERENCES & SECURITY',
      items: [
        {
          title: 'Change Password',
          subtitle: 'Update your login password and account security',
          icon: 'key-outline',
          route: '/(tabs)/more/change-password',
        },
      ],
    },
  ];

  const confirmSignOut = () => {
    Alert.alert('Sign Out', 'End your current Lakshya Academy session?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: () => {
          void signOut().then(() => router.replace('/(auth)/login'));
        },
      },
    ]);
  };

  return (
    <View style={styles.screen}>
      <ScreenHeader title="More" subtitle="Account, administration & security" />
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {/* Clickable Top Profile Card */}
        <Pressable
          onPress={() => router.push('/(tabs)/more/profile' as Href)}
          accessibilityRole="button"
          accessibilityLabel="Open My Profile"
          style={({ pressed }) => [pressed && styles.profileCardPressed]}
        >
          <EditorialCard accent="primary" style={styles.profileCard}>
            <View style={styles.profileRow}>
              <UserAvatar name={user?.fullName} avatarUrl={user?.avatarUrl} size={56} />
              <View style={styles.profileMeta}>
                <Text style={styles.userName} numberOfLines={1}>
                  {user?.fullName || 'Lakshya Member'}
                </Text>
                <Text style={styles.userEmail} numberOfLines={1}>
                  {user?.email || '—'}
                </Text>
                <View style={styles.badgeWrap}>
                  <StatusBadge label={formatRoleLabel(user?.roleType)} tone="primary" />
                </View>
              </View>
              <View style={styles.profileActionIcon}>
                <Ionicons name="create-outline" size={18} color={colors.primaryDark} />
              </View>
            </View>
          </EditorialCard>
        </Pressable>

        {/* Grouped Menu Sections */}
        {sections.map((section) => (
          <View key={section.title} style={styles.sectionWrap}>
            <Text style={styles.sectionHeading}>{section.title}</Text>
            <EditorialCard padded={false} style={styles.menuCard}>
              {section.items.map((item, idx) => (
                <Pressable
                  key={item.route}
                  onPress={() => router.push(item.route as Href)}
                  accessibilityRole="button"
                  accessibilityLabel={item.title}
                  style={({ pressed }) => [
                    styles.menuRow,
                    idx > 0 && styles.menuBorder,
                    pressed && styles.menuRowPressed,
                  ]}
                >
                  <View style={styles.iconBox}>
                    <Ionicons name={item.icon} size={19} color={colors.primaryDark} />
                  </View>
                  <View style={styles.menuTextCol}>
                    <Text style={styles.menuTitle}>{item.title}</Text>
                    <Text style={styles.menuSub} numberOfLines={2}>
                      {item.subtitle}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.slateLight} />
                </Pressable>
              ))}
            </EditorialCard>
          </View>
        ))}

        <Button
          title="Sign Out"
          variant="secondary"
          icon={<Ionicons name="log-out-outline" size={18} color={colors.overdue} />}
          onPress={confirmSignOut}
          style={styles.signOutBtn}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 32 },
  profileCard: {
    marginBottom: spacing.xs,
    padding: spacing.base,
  },
  profileCardPressed: { opacity: 0.9 },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  profileMeta: { flex: 1, minWidth: 0 },
  userName: { fontSize: 16, fontWeight: '700', color: colors.ink },
  userEmail: { fontSize: 12.5, color: colors.slateMuted, marginTop: 2 },
  badgeWrap: { flexDirection: 'row', alignItems: 'center', marginTop: 6 },
  profileActionIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sectionWrap: { marginTop: spacing.base },
  sectionHeading: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primaryDark,
    letterSpacing: 0.8,
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  menuCard: { overflow: 'hidden' },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 62,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  menuRowPressed: { backgroundColor: colors.surfaceAlt },
  menuBorder: { borderTopWidth: 1, borderTopColor: colors.surfaceAlt },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  menuTextCol: { flex: 1, minWidth: 0 },
  menuTitle: { fontSize: 14.5, fontWeight: '600', color: colors.ink },
  menuSub: { fontSize: 12, color: colors.slateMuted, marginTop: 2, lineHeight: 16 },
  signOutBtn: { marginTop: spacing.lg },
});
