import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '@/store/authStore';
import { colors } from '@/theme/tokens';

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const isStudentOrParent = user?.roleType === 'STUDENT' || user?.roleType === 'PARENT';

  return (
    <Tabs
      backBehavior="initialRoute"
      screenOptions={{
        headerShown: false,
        popToTopOnBlur: true,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.slateMuted,
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
          marginBottom: 2,
        },
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopWidth: 1,
          borderTopColor: colors.border,
          height: 58 + Math.max(insets.bottom, 6),
          paddingTop: 6,
          paddingBottom: Math.max(insets.bottom, 6),
        },
      }}
      screenListeners={({ navigation, route }) => ({
        tabPress: () => {
          const tabState = navigation.getState() as {
            index?: number;
            routes?: { key: string; state?: { key?: string; index?: number } }[];
          };
          const routes = tabState?.routes ?? [];
          const activeIndex = tabState?.index ?? 0;
          const isAlreadyFocused = routes[activeIndex]?.key === route.key;
          const targetTab = routes.find((r) => r.key === route.key);
          const nestedState = targetTab?.state;

          if (
            !isAlreadyFocused &&
            nestedState?.key &&
            typeof nestedState.index === 'number' &&
            nestedState.index > 0
          ) {
            navigation.dispatch({
              type: 'POP_TO_TOP',
              target: nestedState.key,
            });
          }
        },
      })}
    >
      <Tabs.Screen
        name="(dashboard)"
        options={{
          title: 'Dashboard',
          tabBarIcon: ({ focused }) => (
            <Ionicons
              name={focused ? 'grid' : 'grid-outline'}
              size={21}
              color={focused ? colors.primary : colors.slateMuted}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="students"
        options={{
          title: 'Students',
          href: isStudentOrParent ? null : undefined,
          tabBarIcon: ({ focused }) => (
            <Ionicons
              name={focused ? 'people' : 'people-outline'}
              size={21}
              color={focused ? colors.primary : colors.slateMuted}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="fees"
        options={{
          title: isStudentOrParent ? 'Pay & Receipts' : 'Fees',
          tabBarIcon: ({ focused }) => (
            <Ionicons
              name={focused ? 'wallet' : 'wallet-outline'}
              size={21}
              color={focused ? colors.primary : colors.slateMuted}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="batches"
        options={{
          title: 'Batches',
          href: isStudentOrParent ? null : undefined,
          tabBarIcon: ({ focused }) => (
            <Ionicons
              name={focused ? 'layers' : 'layers-outline'}
              size={21}
              color={focused ? colors.primary : colors.slateMuted}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: 'More',
          tabBarIcon: ({ focused }) => (
            <Ionicons
              name={focused ? 'menu' : 'menu-outline'}
              size={21}
              color={focused ? colors.primary : colors.slateMuted}
            />
          ),
        }}
      />
    </Tabs>
  );
}
