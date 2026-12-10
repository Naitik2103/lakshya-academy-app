import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing } from '@/theme/tokens';

export default function MoreMenuScreen() {
  const { user, isAdmin, hasPermission, signOut } = useAuthStore();

  const menuItems = [
    hasPermission('canViewReports') && {
      title: 'Reports & Analytics',
      subtitle: 'Collections, batch-wise, overdue, discounts & refunds',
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
      subtitle: 'Manage branches, courses, classes & batches',
      icon: 'school-outline' as const,
      route: '/(tabs)/more/academic-setup',
    },
    isAdmin() && {
      title: 'Staff & Audit Logs',
      subtitle: 'Create staff accounts, permissions & financial audit trail',
      icon: 'shield-checkmark-outline' as const,
      route: '/(tabs)/more/staff',
    },
    isAdmin() && {
      title: 'Academy Settings',
      subtitle: 'Branding, receipt numbering, reminders & gateway status',
      icon: 'settings-outline' as const,
      route: '/(tabs)/more/settings',
    },
    {
      title: 'Change Password',
      subtitle: 'Update your login password and account security',
      icon: 'key-outline' as const,
      route: '/(tabs)/more/change-password',
    },
  ].filter(Boolean) as {
    title: string;
    subtitle: string;
    icon: keyof typeof Ionicons.glyphMap;
    route: string;
  }[];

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
      <ScreenHeader title="More" subtitle="Administration & tools" />
      <ScrollView contentContainerStyle={styles.body}>
        <EditorialCard accent="primary" style={styles.profileCard}>
          <View style={styles.profileRow}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>
                {(user?.fullName || 'L').slice(0, 2).toUpperCase()}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.userName}>{user?.fullName}</Text>
              <Text style={styles.userEmail}>{user?.email}</Text>
              <View style={{ marginTop: 6 }}>
                <StatusBadge label={user?.roleType || 'STAFF'} tone="primary" />
              </View>
            </View>
          </View>
        </EditorialCard>

        <EditorialCard padded={false} style={styles.menuCard}>
          {menuItems.map((item, idx) => (
            <Pressable
              key={item.route}
              onPress={() => router.push(item.route as never)}
              style={[styles.menuRow, idx > 0 && styles.menuBorder]}
            >
              <View style={styles.iconBox}>
                <Ionicons name={item.icon} size={20} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.menuTitle}>{item.title}</Text>
                <Text style={styles.menuSub}>{item.subtitle}</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.slateLight} />
            </Pressable>
          ))}
        </EditorialCard>

        <Button
          title="Sign Out"
          variant="secondary"
          icon={<Ionicons name="log-out-outline" size={18} color={colors.overdue} />}
          onPress={confirmSignOut}
          style={{ marginTop: spacing.lg }}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, paddingBottom: 32 },
  profileCard: { marginBottom: spacing.base },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: colors.white, fontSize: 16, fontWeight: '700' },
  userName: { fontSize: 16, fontWeight: '700', color: colors.ink },
  userEmail: { fontSize: 12.5, color: colors.slateMuted, marginTop: 2 },
  menuCard: { overflow: 'hidden' },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    gap: 12,
  },
  menuBorder: { borderTopWidth: 1, borderTopColor: colors.surfaceAlt },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuTitle: { fontSize: 14.5, fontWeight: '600', color: colors.ink },
  menuSub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
});
