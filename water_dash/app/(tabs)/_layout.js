import React, { useEffect } from 'react';
import { Tabs, useRouter } from 'expo-router';
import { StyleSheet, Platform, View } from 'react-native';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';

import { useAuth } from '../../contexts/AuthContext';
import WaterLoader from '../../components/WaterLoader';
import { colors } from '../../constants/theme';

function TabIcon({ name, color, focused, size }) {
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: withSpring(focused ? 1.15 : 1, { damping: 12, stiffness: 220 }) }],
    marginTop: withSpring(focused ? -2 : 0, { damping: 12, stiffness: 220 }),
  }));
  const dotStyle = useAnimatedStyle(() => ({
    opacity: withSpring(focused ? 1 : 0, { damping: 14, stiffness: 260 }),
    transform: [{ scale: withSpring(focused ? 1 : 0.4, { damping: 14, stiffness: 260 }) }],
  }));

  return (
    <View style={styles.iconSlot}>
      <Animated.View style={animatedStyle}>
        <Ionicons name={name} size={size} color={color} />
      </Animated.View>
      <Animated.View style={[styles.activeDot, dotStyle]} />
    </View>
  );
}

export default function TabLayout() {
  const { user, initializing } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!initializing && !user) {
      router.replace('/login');
    }
  }, [initializing, user]);

  if (initializing || !user) {
    return (
      <View style={styles.loadingScreen}>
        <WaterLoader size={44} />
      </View>
    );
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: 'rgba(255,255,255,0.65)',
        tabBarShowLabel: true,
        tabBarLabelStyle: styles.label,
        tabBarItemStyle: styles.item,
        tabBarStyle: styles.tabBar,
        tabBarBackground: () => (
          <View style={styles.backgroundWrapper}>
            {Platform.OS === 'ios' ? (
              <BlurView intensity={55} tint="dark" style={StyleSheet.absoluteFill} />
            ) : null}
            <View
              style={[styles.tint, Platform.OS === 'android' && styles.androidTint]}
              pointerEvents="none"
            />
          </View>
        ),
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: '首頁',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon name={focused ? 'home' : 'home-outline'} size={20} color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="explore"
        options={{
          title: '記錄',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon
              name={focused ? 'stats-chart' : 'stats-chart-outline'}
              size={18}
              color={color}
              focused={focused}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="assistant"
        options={{
          title: '助理',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon
              name={focused ? 'chatbubble-ellipses' : 'chatbubble-ellipses-outline'}
              size={18}
              color={color}
              focused={focused}
            />
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  loadingScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgDeep,
  },
  tabBar: {
    position: 'absolute',
    left: 24,
    right: 24,
    bottom: Platform.OS === 'ios' ? 34 : 20,
    height: 78,
    borderRadius: 32,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
    backgroundColor: 'transparent',
    overflow: 'hidden',
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.25,
        shadowRadius: 20,
      },
      android: {
        elevation: 0,
      },
    }),
  },
  backgroundWrapper: {
    ...StyleSheet.absoluteFillObject,
  },
  tint: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(18,25,38,0.55)',
  },
  androidTint: {
    backgroundColor: 'rgba(5,8,13,0.9)',
  },
  item: {
    paddingTop: 10,
    paddingBottom: 10,
    marginHorizontal: 8,
  },
  label: {
    fontSize: 10,
    fontWeight: '600',
    marginTop: 3,
  },
  iconSlot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.accent,
    marginTop: 4,
  },
});