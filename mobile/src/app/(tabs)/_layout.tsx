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
      screenOptions={{
        headerShown: false,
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
    >
      <Tabs.Screen
        name="index"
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
