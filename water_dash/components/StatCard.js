import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { useSharedValue, useAnimatedStyle, withSpring, FadeInDown } from 'react-native-reanimated';
import GlassCard from './GlassCard';
import MiniSparkline from './MiniSparkline';

export default function StatCard({ icon, label, value, unit, isNormal, onPress, trendData, index = 0 }) {
  const hasTrend = trendData && trendData.length >= 2;
  const scale = useSharedValue(1);

  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Animated.View
      entering={FadeInDown.delay(120 + index * 70).duration(420).springify().damping(18)}
      style={[styles.wrapper, pressStyle]}
    >
      <Pressable
        onPress={onPress}
        onPressIn={() => {
          scale.value = withSpring(0.95, { damping: 16, stiffness: 320 });
        }}
        onPressOut={() => {
          scale.value = withSpring(1, { damping: 12, stiffness: 220 });
        }}
      >
        <GlassCard contentStyle={styles.content}>
          <View style={styles.topRow}>
            <View style={styles.iconBadge}>
              <Ionicons name={icon} size={18} color="#FFFFFF" />
            </View>
            <Ionicons name="chevron-forward" size={16} color="rgba(255,255,255,0.6)" />
          </View>
          <Text style={styles.label}>{label}</Text>
          <Text style={styles.value} numberOfLines={1}>
            {value}
            {unit ? <Text style={styles.unit}> {unit}</Text> : null}
          </Text>
          <View style={[styles.statusPill, isNormal ? styles.statusNormal : styles.statusWarn]}>
            <Text style={styles.statusText}>{isNormal ? '正常' : '需注意'}</Text>
          </View>
          {hasTrend ? (
            <View style={styles.sparklineWrap}>
              <MiniSparkline
                data={trendData}
                height={20}
                color={isNormal ? 'rgba(110,231,183,0.9)' : 'rgba(252,165,165,0.9)'}
              />
            </View>
          ) : null}
        </GlassCard>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '48%',
    marginBottom: 14,
  },
  content: {
    padding: 16,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.75)',
  },
  value: {
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  unit: {
    fontSize: 12,
    fontWeight: '400',
    color: 'rgba(255,255,255,0.75)',
  },
  statusPill: {
    alignSelf: 'flex-start',
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginTop: 8,
  },
  statusNormal: {
    backgroundColor: 'rgba(52,211,153,0.25)',
  },
  statusWarn: {
    backgroundColor: 'rgba(248,113,113,0.25)',
  },
  statusText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  sparklineWrap: {
    marginTop: 10,
  },
});
