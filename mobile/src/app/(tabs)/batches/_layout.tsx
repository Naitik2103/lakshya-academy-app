import { Stack } from 'expo-router';
import { colors } from '@/theme/tokens';

export const unstable_settings = {
  anchor: 'index',
};

export default function BatchesLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />;
}
