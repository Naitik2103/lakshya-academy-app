import React from 'react';
import { Image, StyleSheet, View, type ViewStyle } from 'react-native';
import { colors } from '@/theme/tokens';

const OFFICIAL_LOGO = require('../../../assets/branding/lakshya-logo.jpg');

interface LakshyaLogoProps {
  size?: number;
  bordered?: boolean;
  borderRadius?: number;
  padding?: number;
  style?: ViewStyle;
}

export function LakshyaLogo({
  size = 48,
  bordered = false,
  borderRadius = 10,
  padding = 2,
  style,
}: LakshyaLogoProps) {
  return (
    <View
      style={[
        styles.container,
        {
          width: size,
          height: size,
          borderRadius,
          padding,
        },
        bordered && styles.bordered,
        style,
      ]}
    >
      <Image
        source={OFFICIAL_LOGO}
        resizeMode="contain"
        style={styles.image}
        accessibilityLabel="Lakshya Academy official logo"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  bordered: {
    borderWidth: 1,
    borderColor: colors.border,
  },
  image: {
    width: '100%',
    height: '100%',
  },
});
