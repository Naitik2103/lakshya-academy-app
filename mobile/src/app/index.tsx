import { Redirect } from 'expo-router';
import { useAuthStore } from '@/store/authStore';

export default function IndexRedirect() {
  const { token, user } = useAuthStore();
  if (token && user) {
    return <Redirect href="/(tabs)" />;
  }
  return <Redirect href="/(auth)/login" />;
}
