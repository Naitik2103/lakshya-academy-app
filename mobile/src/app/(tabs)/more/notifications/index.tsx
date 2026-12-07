import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { FormField } from '@/components/ui/FormField';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import { formatDateTime } from '@/utils/format';

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export default function NotificationsScreen() {
  const queryClient = useQueryClient();
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');

  const query = useQuery({
    queryKey: ['notifications'],
    queryFn: () =>
      apiRequest<{ notifications: NotificationItem[]; unreadCount: number }>('/api/notifications'),
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/notifications/${id}/read`, { method: 'PATCH' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const markAllMutation = useMutation({
    mutationFn: () => apiRequest('/api/notifications/mark-all-read', { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const reminderMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ evaluated: number; notificationsSent: number }>(
        '/api/notifications/evaluate-reminders',
        { method: 'POST' }
      ),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      Alert.alert(
        'Reminders Evaluated',
        `Evaluated ${res.evaluated} active dues. Sent ${res.notificationsSent} new reminders (duplicates skipped).`
      );
    },
    onError: (err) => {
      Alert.alert('Error', err instanceof ApiError ? err.message : 'Unable to evaluate reminders');
    },
  });

  const broadcastMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ sentTo: number }>('/api/notifications/broadcast', {
        method: 'POST',
        body: JSON.stringify({ title: title.trim(), message: message.trim() }),
      }),
    onSuccess: (res) => {
      setBroadcastOpen(false);
      setTitle('');
      setMessage('');
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      Alert.alert('Announcement Sent', `Delivered to ${res.sentTo} active users.`);
    },
    onError: (err) => {
      Alert.alert('Error', err instanceof ApiError ? err.message : 'Unable to send broadcast');
    },
  });

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Notifications"
        subtitle={`${query.data?.unreadCount ?? 0} unread`}
        showBack
        rightSlot={
          (query.data?.unreadCount ?? 0) > 0 ? (
            <Button
              title="Mark All Read"
              variant="secondary"
              compact
              onPress={() => markAllMutation.mutate()}
            />
          ) : null
        }
      />

      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={
          <RefreshControl
            refreshing={query.isRefetching}
            onRefresh={() => void query.refetch()}
            tintColor={colors.primary}
          />
        }
      >
        {isAdmin() ? (
          <View style={styles.adminBar}>
            <Button
              title="Run Fee Reminders"
              variant="secondary"
              compact
              loading={reminderMutation.isPending}
              onPress={() => reminderMutation.mutate()}
              style={{ flex: 1 }}
            />
            <Button
              title="Send Announcement"
              compact
              onPress={() => setBroadcastOpen(true)}
              style={{ flex: 1 }}
            />
          </View>
        ) : null}

        {query.isLoading ? (
          <LoadingState />
        ) : query.isError ? (
          <ErrorState onRetry={() => void query.refetch()} />
        ) : !(query.data?.notifications?.length) ? (
          <EmptyState
            icon="notifications-off-outline"
            title="No notifications yet"
            description="Fee payment alerts, reminders, and announcements appear here."
          />
        ) : (
          query.data.notifications.map((n) => (
            <Pressable
              key={n.id}
              onPress={() => {
                if (!n.isRead) markReadMutation.mutate(n.id);
              }}
            >
              <EditorialCard
                accent={n.isRead ? 'none' : 'accent'}
                style={[styles.card, !n.isRead && styles.unreadCard]}
              >
                <View style={styles.topRow}>
                  <StatusBadge label={n.type} />
                  <Text style={styles.time}>{formatDateTime(n.createdAt)}</Text>
                </View>
                <Text style={styles.title}>{n.title}</Text>
                <Text style={styles.msg}>{n.message}</Text>
              </EditorialCard>
            </Pressable>
          ))
        )}
      </ScrollView>

      <Modal visible={broadcastOpen} transparent animationType="fade" onRequestClose={() => setBroadcastOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setBroadcastOpen(false)}>
          <Pressable style={styles.modalCard} onPress={() => undefined}>
            <Text style={typography.h2}>Send Institute Announcement</Text>
            <View style={{ marginTop: 12 }}>
              <FormField label="Title" required value={title} onChangeText={setTitle} placeholder="Holiday / Exam Fee Notice" />
              <FormField label="Message" required multiline value={message} onChangeText={setMessage} placeholder="Write announcement details…" />
            </View>
            <View style={styles.adminBar}>
              <Button title="Cancel" variant="secondary" compact onPress={() => setBroadcastOpen(false)} style={{ flex: 1 }} />
              <Button
                title="Broadcast"
                compact
                loading={broadcastMutation.isPending}
                onPress={() => {
                  if (title.trim().length < 3 || message.trim().length < 5) {
                    Alert.alert('Validation', 'Enter a valid title and message.');
                    return;
                  }
                  broadcastMutation.mutate();
                }}
                style={{ flex: 1 }}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.base, gap: 10, paddingBottom: 32, flexGrow: 1 },
  adminBar: { flexDirection: 'row', gap: 10, marginBottom: 4 },
  card: { padding: 14 },
  unreadCard: { backgroundColor: '#FFFCF5' },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  time: { fontSize: 11, color: colors.slateMuted },
  title: { fontSize: 14.5, fontWeight: '700', color: colors.ink },
  msg: { fontSize: 13, color: colors.slate, marginTop: 4, lineHeight: 19 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.45)',
    justifyContent: 'center',
    padding: spacing.base,
  },
  modalCard: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg },
});
