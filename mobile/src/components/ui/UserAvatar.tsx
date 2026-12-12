import React, { useState } from 'react';
import { Image, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { colors } from '@/theme/tokens';

interface UserAvatarProps {
  name?: string | null;
  avatarUrl?: string | null;
  size?: number;
  style?: ViewStyle;
}

export function getUserInitials(name?: string | null): string {
  const cleaned = (name || '').trim();
  if (!cleaned) return 'LA';
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function UserAvatar({ name, avatarUrl, size = 48, style }: UserAvatarProps) {
  const [failedUri, setFailedUri] = useState<string | null>(null);

  const trimmed = avatarUrl?.trim() || null;
  const showImage = Boolean(trimmed && failedUri !== trimmed);
  const fontSize = Math.max(13, Math.round(size * 0.34));

  return (
    <View
      style={[
        styles.wrap,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
        },
        style,
      ]}
    >
      {showImage ? (
        <Image
          source={{ uri: trimmed! }}
          style={{
            width: size,
            height: size,
            borderRadius: size / 2,
          }}
          resizeMode="cover"
          onError={() => setFailedUri(trimmed)}
          accessibilityLabel={`${name || 'User'} profile photo`}
        />
      ) : (
        <Text style={[styles.initials, { fontSize }]}>{getUserInitials(name)}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: colors.primary,
    borderWidth: 1.5,
    borderColor: colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
  },
  initials: {
    color: colors.white,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
});
