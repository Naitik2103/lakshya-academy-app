import { Stack } from 'expo-router';
import { colors } from '@/theme/tokens';

export const unstable_settings = {
  anchor: 'index',
};

export default function StudentsLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />;
}
