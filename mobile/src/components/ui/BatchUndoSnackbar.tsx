import React, { useEffect, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useSegments } from 'expo-router';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, apiRequest } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { useBatchUndoStore } from '@/store/batchUndoStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { RestoreBatchResponse } from '@/types/api';
import { invalidateBatchLifecycleQueries } from '@/utils/batchActions';

function computeSecondsLeft(expiresAt: number | null, nowMs: number): number {
  if (!expiresAt) return 0;
  return Math.max(0, Math.ceil((expiresAt - nowMs) / 1000));
}

export function BatchUndoSnackbar() {
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const segments = useSegments();
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);

  const {
    mode,
    batchId,
    batchName,
    startedAt,
    expiresAt,
    isRestoring,
    errorMessage,
    setRestoring,
    showBatchRestored,
    setRestoreError,
    clearToast,
  } = useBatchUndoStore();

  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (mode === 'idle' || !expiresAt) {
      return;
    }

    const timer = setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= expiresAt && !useBatchUndoStore.getState().isRestoring) {
        clearToast();
      }
    }, 250);
    return () => clearInterval(timer);
  }, [mode, expiresAt, clearToast]);

  const effectiveNow = Math.max(nowMs, startedAt ?? 0);
  const secondsLeft = computeSecondsLeft(expiresAt, effectiveNow);

  const inAuthGroup = segments[0] === '(auth)';
  if (!token || !user || inAuthGroup || mode === 'idle') {
    return null;
  }

  const inTabs = segments[0] === '(tabs)';
  const tabBarHeight = 58 + Math.max(insets.bottom, 6);
  const bottomOffset = inTabs ? tabBarHeight + 12 : Math.max(insets.bottom, 12) + 12;

  const handleUndo = async () => {
    if (!batchId || isRestoring) return;
    if (expiresAt && Date.now() >= expiresAt) {
      clearToast();
      return;
    }

    try {
      setRestoring(true);
      setRestoreError(null);
      const res = await apiRequest<RestoreBatchResponse>(
        `/api/academics/batches/${batchId}/restore`,
        { method: 'POST' }
      );
      await invalidateBatchLifecycleQueries(queryClient, { restoredBatchId: res.id || batchId });
      showBatchRestored(res.name || batchName || 'Batch');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await invalidateBatchLifecycleQueries(queryClient, { restoredBatchId: batchId });
        clearToast();
        return;
      }
      setRestoreError(
        err instanceof ApiError ? err.message : 'Unable to restore batch right now. Tap UNDO to retry.'
      );
    }
  };

  if (mode === 'restored') {
    return (
      <View
        pointerEvents="box-none"
        style={[styles.wrapper, { bottom: bottomOffset }]}
      >
        <View style={[styles.card, styles.restoredCard]}>
          <Ionicons name="checkmark-circle" size={20} color={colors.white} />
          <View style={styles.textBlock}>
            <Text style={styles.titleText}>Batch restored successfully.</Text>
            {batchName ? (
              <Text style={styles.subText} numberOfLines={1}>
                {batchName} is visible in active batches again.
              </Text>
            ) : null}
          </View>
        </View>
      </View>
    );
  }

  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrapper, { bottom: bottomOffset }]}
    >
      <View style={[styles.card, styles.undoCard]}>
        <View style={styles.textBlock}>
          <Text style={styles.titleText}>Batch deleted successfully.</Text>
          <Text style={[styles.subText, typography.tabular]} numberOfLines={1}>
            {batchName ? `${batchName} • ` : ''}
            Undo available for {secondsLeft}s
          </Text>
          {errorMessage ? (
            <Text style={styles.errorText} numberOfLines={2}>
              {errorMessage}
            </Text>
          ) : null}
        </View>

        <View style={styles.actionsRow}>
          <Pressable
            onPress={() => void handleUndo()}
            disabled={isRestoring}
            accessibilityRole="button"
            accessibilityLabel="Undo batch deletion"
            style={({ pressed }) => [
              styles.undoBtn,
              pressed && !isRestoring && styles.undoBtnPressed,
              isRestoring && styles.undoBtnDisabled,
            ]}
          >
            {isRestoring ? (
              <ActivityIndicator size="small" color={colors.white} />
            ) : (
              <Text style={styles.undoBtnText}>UNDO</Text>
            )}
          </Pressable>
          <Pressable
            onPress={clearToast}
            disabled={isRestoring}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Dismiss notification"
            style={styles.closeBtn}
          >
            <Ionicons name="close" size={18} color="#CBD5E1" />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: spacing.base,
    right: spacing.base,
    zIndex: 999,
    elevation: Platform.OS === 'android' ? 12 : 0,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: radius.lg,
    shadowColor: '#0F172A',
    shadowOpacity: 0.22,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  undoCard: {
    backgroundColor: colors.ink,
    borderWidth: 1,
    borderColor: '#334155',
  },
  restoredCard: {
    backgroundColor: colors.primaryDark,
    borderWidth: 1,
    borderColor: colors.primaryBrand,
  },
  textBlock: {
    flex: 1,
    gap: 2,
  },
  titleText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.white,
  },
  subText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#D1FAE5',
  },
  errorText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#FCA5A5',
    marginTop: 2,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  undoBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.md,
    minWidth: 66,
    alignItems: 'center',
    justifyContent: 'center',
  },
  undoBtnPressed: {
    backgroundColor: colors.primaryDark,
  },
  undoBtnDisabled: {
    opacity: 0.65,
  },
  undoBtnText: {
    fontSize: 12.5,
    fontWeight: '800',
    letterSpacing: 0.5,
    color: colors.white,
  },
  closeBtn: {
    padding: 4,
  },
});
