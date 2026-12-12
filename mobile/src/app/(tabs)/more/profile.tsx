import React, { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { type Href, router } from 'expo-router';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ApiError, apiRequest } from '@/api/client';
import { Button } from '@/components/ui/Button';
import { EditorialCard } from '@/components/ui/EditorialCard';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import type { AuthUser, RoleType } from '@/types/api';
import { formatDateTime } from '@/utils/format';

const MAX_AVATAR_BYTES = 100 * 1024;
const AVATAR_DIMENSION = 256;

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

function estimateDecodedBase64Bytes(base64: string): number {
  const clean = base64.replace(/\s+/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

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

interface PendingAvatar {
  dataUri: string;
  sizeBytes: number;
}

export default function MyProfileScreen() {
  const { user, updateUser } = useAuthStore();
  const [pendingAvatar, setPendingAvatar] = useState<PendingAvatar | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const handleChoosePhoto = async () => {
    if (picking || saving) return;
    setFeedback(null);

    try {
      if (Platform.OS !== 'web') {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) {
          setFeedback({
            type: 'error',
            text: 'Photo library permission is required to select a profile picture.',
          });
          return;
        }
      }

      setPicking(true);
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 1,
      });

      if (result.canceled || !result.assets?.[0]) {
        return;
      }

      const asset = result.assets[0];
      if (asset.mimeType && !ALLOWED_MIME_TYPES.has(asset.mimeType.toLowerCase())) {
        setFeedback({
          type: 'error',
          text: 'Unsupported file format. Please select a JPEG, PNG, or WebP photo.',
        });
        return;
      }

      if (typeof asset.fileSize === 'number' && asset.fileSize > 15 * 1024 * 1024) {
        setFeedback({
          type: 'error',
          text: 'Selected image is too large. Please choose a smaller photo under 15 MB.',
        });
        return;
      }

      const firstPass = await manipulateAsync(
        asset.uri,
        [{ resize: { width: AVATAR_DIMENSION, height: AVATAR_DIMENSION } }],
        { compress: 0.72, format: SaveFormat.JPEG, base64: true }
      );

      let chosenBase64 = firstPass.base64 ?? '';
      let decodedBytes = estimateDecodedBase64Bytes(chosenBase64);

      if (decodedBytes > MAX_AVATAR_BYTES) {
        const tighterPass = await manipulateAsync(
          asset.uri,
          [{ resize: { width: AVATAR_DIMENSION, height: AVATAR_DIMENSION } }],
          { compress: 0.42, format: SaveFormat.JPEG, base64: true }
        );
        chosenBase64 = tighterPass.base64 ?? '';
        decodedBytes = estimateDecodedBase64Bytes(chosenBase64);
      }

      if (!chosenBase64 || decodedBytes === 0) {
        setFeedback({
          type: 'error',
          text: 'Could not process the selected image. Please try another photo.',
        });
        return;
      }

      if (decodedBytes > MAX_AVATAR_BYTES) {
        setFeedback({
          type: 'error',
          text: 'Compressed image still exceeds 100 KB. Please pick a simpler image.',
        });
        return;
      }

      setPendingAvatar({
        dataUri: `data:image/jpeg;base64,${chosenBase64}`,
        sizeBytes: decodedBytes,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to pick photo right now.',
      });
    } finally {
      setPicking(false);
    }
  };

  const handleSavePhoto = async () => {
    if (!pendingAvatar || saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await apiRequest<AuthUser>('/api/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({ avatarUrl: pendingAvatar.dataUri }),
      });
      updateUser(updated);
      setPendingAvatar(null);
      setFeedback({
        type: 'success',
        text: 'Profile photo saved to your account and synced across devices.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to upload profile photo.',
      });
    } finally {
      setSaving(false);
    }
  };

  const performRemovePhoto = async () => {
    if (saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await apiRequest<AuthUser>('/api/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({ avatarUrl: null }),
      });
      updateUser(updated);
      setPendingAvatar(null);
      setFeedback({
        type: 'success',
        text: 'Profile photo removed. Account reverted to initials.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to remove profile photo.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRemovePhoto = () => {
    if (Platform.OS === 'web') {
      void performRemovePhoto();
      return;
    }
    Alert.alert(
      'Remove Profile Photo',
      'Remove your saved profile photo and revert to your initials?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => void performRemovePhoto(),
        },
      ]
    );
  };

  const activeAvatarUri = pendingAvatar ? pendingAvatar.dataUri : user?.avatarUrl ?? null;
  const isAccountActive = user?.isActive !== false;

  return (
    <View style={styles.screen}>
      <ScreenHeader title="My Profile" subtitle="Account details & photo" showBack />
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {feedback ? (
          <View
            style={[
              styles.feedbackBanner,
              feedback.type === 'success' ? styles.feedbackSuccess : styles.feedbackError,
            ]}
            accessibilityLiveRegion="polite"
          >
            <Ionicons
              name={feedback.type === 'success' ? 'checkmark-circle' : 'alert-circle'}
              size={18}
              color={feedback.type === 'success' ? colors.paid : colors.overdue}
            />
            <Text
              style={[
                styles.feedbackText,
                { color: feedback.type === 'success' ? colors.paid : colors.overdue },
              ]}
            >
              {feedback.text}
            </Text>
          </View>
        ) : null}

        {/* Profile Photo Card */}
        <EditorialCard accent="primary" style={styles.card}>
          <Text style={styles.kicker}>PROFILE PHOTO</Text>
          <View style={styles.avatarCenter}>
            <View style={styles.avatarRing}>
              <UserAvatar name={user?.fullName} avatarUrl={activeAvatarUri} size={96} />
              {saving ? (
                <View style={styles.uploadOverlay}>
                  <ActivityIndicator size="small" color={colors.white} />
                </View>
              ) : null}
            </View>

            <Text style={styles.profileTitle}>{user?.fullName || 'Lakshya Member'}</Text>
            <View style={styles.badgeRow}>
              <StatusBadge label={formatRoleTitle(user?.roleType)} tone="primary" />
              <StatusBadge
                label={isAccountActive ? 'ACTIVE' : 'INACTIVE'}
                tone={isAccountActive ? 'paid' : 'overdue'}
              />
            </View>

            {pendingAvatar ? (
              <View style={styles.previewNotice}>
                <Ionicons name="eye-outline" size={16} color={colors.accentDark} />
                <Text style={styles.previewNoticeText}>
                  Preview ready ({Math.max(1, Math.round(pendingAvatar.sizeBytes / 1024))} KB • 256×256 JPEG). Tap Save Photo to apply.
                </Text>
              </View>
            ) : (
              <Text style={styles.photoHint}>
                JPEG up to 256×256 px and 100 KB. Synced across your signed-in devices.
              </Text>
            )}
          </View>

          {pendingAvatar ? (
            <View style={styles.actionRow}>
              <Button
                title="Discard"
                variant="secondary"
                disabled={saving}
                onPress={() => {
                  setPendingAvatar(null);
                  setFeedback(null);
                }}
                style={styles.halfBtn}
              />
              <Button
                title="Save Photo"
                loading={saving}
                disabled={saving}
                icon={<Ionicons name="cloud-upload-outline" size={17} color={colors.white} />}
                onPress={() => void handleSavePhoto()}
                style={styles.halfBtn}
              />
            </View>
          ) : (
            <View style={styles.actionRow}>
              <Button
                title={user?.avatarUrl ? 'Change Photo' : 'Upload Photo'}
                variant="primary"
                loading={picking}
                disabled={picking || saving}
                icon={<Ionicons name="image-outline" size={17} color={colors.white} />}
                onPress={() => void handleChoosePhoto()}
                style={user?.avatarUrl ? styles.halfBtn : styles.fullBtn}
              />
              {user?.avatarUrl ? (
                <Button
                  title="Remove"
                  variant="secondary"
                  disabled={picking || saving}
                  icon={<Ionicons name="trash-outline" size={17} color={colors.overdue} />}
                  onPress={handleRemovePhoto}
                  style={styles.halfBtn}
                />
              ) : null}
            </View>
          )}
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
  feedbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: radius.md,
    borderWidth: 1,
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
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 17,
  },
  avatarCenter: {
    alignItems: 'center',
    marginBottom: spacing.base,
  },
  avatarRing: {
    position: 'relative',
    padding: 3,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: colors.primaryBorder,
    backgroundColor: colors.white,
  },
  uploadOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 999,
    backgroundColor: 'rgba(32, 42, 50, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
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
  previewNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    width: '100%',
  },
  previewNoticeText: {
    flex: 1,
    fontSize: 12,
    color: colors.accentDark,
    fontWeight: '600',
    lineHeight: 16,
  },
  photoHint: {
    fontSize: 11.5,
    color: colors.slateMuted,
    marginTop: 10,
    textAlign: 'center',
    lineHeight: 16,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  halfBtn: { flex: 1 },
  fullBtn: { width: '100%' },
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
