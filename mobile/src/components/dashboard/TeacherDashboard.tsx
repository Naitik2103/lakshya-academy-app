import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { apiRequest } from '@/api/client';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { LakshyaLogo } from '@/components/ui/LakshyaLogo';
import { ErrorState, LoadingState, SectionHeader } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { TeacherDashboardResponse } from '@/types/api';
import { getStudentDisplayReference } from '@/utils/studentReference';

/**
 * Role-specific dashboard view for TEACHER accounts backed by `/api/dashboard/teacher`.
 */
export function TeacherDashboard() {
  const insets = useSafeAreaInsets();
  const { user, hasPermission } = useAuthStore();

  const { data, isLoading, isError, error, refetch, isRefetching } = useQuery({
    queryKey: ['dashboard', 'teacher'],
    queryFn: () => apiRequest<TeacherDashboardResponse>('/api/dashboard/teacher'),
    enabled: user?.roleType === 'TEACHER',
  });

  if (isLoading && !data) {
    return (
      <View style={styles.screen}>
        <LoadingState message="Loading teaching schedule & batches…" />
      </View>
    );
  }

  if (isError || !data) {
    return (
      <View style={styles.screen}>
        <ErrorState
          message={error instanceof Error ? error.message : 'Unable to load teacher dashboard'}
          onRetry={() => void refetch()}
        />
      </View>
    );
  }

  const quickActions = [
    {
      label: 'My Batches',
      icon: 'layers-outline' as const,
      onPress: () => router.push('/(tabs)/batches'),
    },
    hasPermission('canViewStudents') && {
      label: 'View Students',
      icon: 'people-outline' as const,
      onPress: () => router.push('/(tabs)/students'),
    },
    hasPermission('canCollectFees') && {
      label: 'Collect Fee',
      icon: 'cash-outline' as const,
      onPress: () => router.push('/(tabs)/fees/collect'),
    },
    hasPermission('canViewReports') && {
      label: 'Reports',
      icon: 'bar-chart-outline' as const,
      onPress: () => router.push('/(tabs)/more/reports'),
    },
  ].filter(Boolean) as {
    label: string;
    icon: keyof typeof Ionicons.glyphMap;
    onPress: () => void;
  }[];

  return (
    <View style={styles.screen}>
      <View style={[styles.topBar, { paddingTop: Math.max(insets.top, 12) + 8 }]}>
        <View style={styles.topRow}>
          <LakshyaLogo size={44} bordered borderRadius={10} padding={2} />
          <View style={{ flex: 1 }}>
            <Text style={styles.academyLabel}>LAKSHYA ACADEMY • FACULTY</Text>
            <Text style={styles.welcomeTitle} numberOfLines={1}>
              {user?.fullName || data.teacher.fullName}
            </Text>
          </View>
          <Pressable
            onPress={() => router.push('/(tabs)/more/notifications')}
            style={styles.iconBtn}
            accessibilityLabel="Notifications"
          >
            <Ionicons name="notifications-outline" size={20} color={colors.primaryDark} />
          </Pressable>
        </View>
        <View style={styles.metaStrip}>
          <Text style={styles.metaChip}>
            TEACHER {data.teacher.branch?.name ? `• ${data.teacher.branch.name}` : ''}
          </Text>
          <Text style={styles.metaCount}>{data.batches.length} Assigned Batches</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => void refetch()}
            tintColor={colors.primary}
          />
        }
      >
        <SectionHeader title="Teaching Overview" subtitle="Your active batches and enrolled students" />
        <View style={styles.kpiGrid}>
          <EditorialCard accent="primary" style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Assigned Batches</Text>
            <Text style={[styles.kpiValue, typography.tabular, { color: colors.primaryDark }]}>
              {data.batches.length}
            </Text>
            <Text style={styles.kpiSub} numberOfLines={2}>
              Active batches mapped to you
            </Text>
          </EditorialCard>

          <EditorialCard accent="accent" style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Assigned Students</Text>
            <Text style={[styles.kpiValue, typography.tabular, { color: colors.ink }]}>
              {data.students.length}
            </Text>
            <Text style={styles.kpiSub} numberOfLines={2}>
              Active students across batches
            </Text>
          </EditorialCard>
        </View>

        <View style={styles.section}>
          <SectionHeader title="Quick Actions" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.actionsRow}>
            {quickActions.map((act) => (
              <Pressable key={act.label} onPress={act.onPress} style={styles.actionPill}>
                <View style={styles.actionIconBox}>
                  <Ionicons name={act.icon} size={18} color={colors.primary} />
                </View>
                <Text style={styles.actionText}>{act.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        <View style={styles.section}>
          <EditorialCard>
            <SectionHeader
              title="Assigned Batches"
              subtitle="Schedule and student strength"
              rightSlot={
                <Pressable onPress={() => router.push('/(tabs)/batches')}>
                  <Text style={styles.viewAll}>All Batches</Text>
                </Pressable>
              }
            />
            {data.batches.length === 0 ? (
              <Text style={styles.emptyInline}>No batches are assigned to your account yet.</Text>
            ) : (
              data.batches.map((b) => (
                <Pressable
                  key={b.id}
                  onPress={() => router.push(`/(tabs)/batches/${b.id}`)}
                  style={styles.listRow}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{b.name}</Text>
                    <Text style={styles.rowSub}>
                      {b.course.name} • {b.academicClass.name} • {b.timing}
                    </Text>
                    {b.assignedSubject ? (
                      <Text style={styles.subjectTag}>Subject: {b.assignedSubject}</Text>
                    ) : null}
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <Text style={[styles.rowAmount, typography.tabular]}>
                      {b._count.students}/{b.capacity}
                    </Text>
                    <StatusBadge label={b.code} tone="primary" />
                  </View>
                </Pressable>
              ))
            )}
          </EditorialCard>
        </View>

        <View style={styles.section}>
          <EditorialCard>
            <SectionHeader
              title="Assigned Students"
              subtitle="Students enrolled in your batches"
            />
            {data.students.length === 0 ? (
              <Text style={styles.emptyInline}>No active students found in your assigned batches.</Text>
            ) : (
              data.students.slice(0, 12).map((st) => (
                <Pressable
                  key={st.id}
                  onPress={() => {
                    if (hasPermission('canViewStudents')) {
                      router.push(`/(tabs)/students/${st.id}`);
                    }
                  }}
                  style={styles.listRow}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{st.fullName}</Text>
                    <Text style={styles.rowSub}>
                      {getStudentDisplayReference(st)} • {st.batch.name} ({st.batch.timing})
                    </Text>
                  </View>
                  {hasPermission('canViewStudents') ? (
                    <Ionicons name="chevron-forward" size={16} color={colors.slateLight} />
                  ) : null}
                </Pressable>
              ))
            )}
          </EditorialCard>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  topBar: {
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingHorizontal: spacing.base,
    paddingBottom: spacing.md,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  academyLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 1, color: colors.primaryDark },
  welcomeTitle: { fontSize: 18, fontWeight: '700', color: colors.ink },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metaStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
  },
  metaChip: { fontSize: 12, fontWeight: '600', color: colors.slate },
  metaCount: { fontSize: 12, fontWeight: '700', color: colors.primaryDark },
  scrollContent: { padding: spacing.base, paddingBottom: 32 },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  kpiCard: { width: '48.4%', padding: 13 },
  kpiLabel: { fontSize: 11.5, fontWeight: '600', color: colors.slateMuted },
  kpiValue: { fontSize: 20, fontWeight: '700', marginTop: 4 },
  kpiSub: { fontSize: 11, color: colors.slateMuted, marginTop: 3, lineHeight: 15 },
  section: { marginTop: spacing.lg },
  actionsRow: { gap: 10, paddingRight: 8 },
  actionPill: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  actionIconBox: {
    width: 30,
    height: 30,
    borderRadius: 6,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: { fontSize: 13, fontWeight: '600', color: colors.ink },
  viewAll: { fontSize: 12.5, fontWeight: '700', color: colors.primaryDark },
  emptyInline: { fontSize: 13, color: colors.slateMuted, paddingVertical: 8 },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceAlt,
    gap: 10,
  },
  rowTitle: { fontSize: 14, fontWeight: '600', color: colors.ink },
  rowSub: { fontSize: 12, color: colors.slateMuted, marginTop: 2 },
  subjectTag: { fontSize: 11.5, color: colors.primaryDark, fontWeight: '600', marginTop: 2 },
  rowAmount: { fontSize: 14, fontWeight: '700', color: colors.ink },
});
