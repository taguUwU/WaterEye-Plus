import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Animated, { FadeInDown, FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import GlassCard from '../components/GlassCard';
import RangeIndicator from '../components/RangeIndicator';
import { gradients } from '../constants/theme';

const STATUS_STYLES = {
  good: { backgroundColor: 'rgba(52,211,153,0.25)', defaultText: '目前數值正常' },
  medium: { backgroundColor: 'rgba(251,191,36,0.25)', defaultText: '目前普通，建議留意' },
  bad: { backgroundColor: 'rgba(248,113,113,0.25)', defaultText: '目前數值需要注意' },
};

export default function ModalScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams();

  const label = params.label || '';
  const icon = params.icon || 'water-outline';
  const value = params.value || '0';
  const numericValue = Number(params.value);
  const unit = params.unit || '';
  const description = params.description || '';
  const rangeMin = Number(params.rangeMin);
  const rangeMax = Number(params.rangeMax);
  const variant = params.variant === 'score' || params.variant === 'ph' ? params.variant : 'range';

  const statusLevel = params.statusLevel || (params.isNormal === '1' ? 'good' : 'bad');
  const statusMeta = STATUS_STYLES[statusLevel] || STATUS_STYLES.bad;
  const statusText = params.statusText || statusMeta.defaultText;

  const hasStats = params.statsMin !== undefined && params.statsMax !== undefined;
  const statsMin = params.statsMin;
  const statsMax = params.statsMax;
  const statsAvg = params.statsAvg;

  return (
    <LinearGradient colors={gradients.background} style={styles.flex}>
      <TouchableOpacity
        style={[styles.closeButton, { top: insets.top + 16 }]}
        onPress={() => router.back()}
      >
        <Ionicons name="close" size={22} color="#FFFFFF" />
      </TouchableOpacity>

      <ScrollView
        contentContainerStyle={[styles.container, { paddingTop: insets.top + 26 }]}
        showsVerticalScrollIndicator={false}
      >
        <Animated.View entering={FadeIn.duration(300)} style={styles.iconBadge}>
          <Ionicons name={icon} size={32} color="#FFFFFF" />
        </Animated.View>

        <Animated.Text entering={FadeInDown.delay(40).duration(360)} style={styles.label}>
          {label}
        </Animated.Text>
        <Animated.Text entering={FadeInDown.delay(70).duration(360)} style={styles.value}>
          {value}
          {unit ? <Text style={styles.unit}> {unit}</Text> : null}
        </Animated.Text>

        <Animated.View
          entering={FadeInDown.delay(100).duration(360)}
          style={[styles.statusPill, { backgroundColor: statusMeta.backgroundColor }]}
        >
          <Text style={styles.statusText}>{statusText}</Text>
        </Animated.View>

        <Animated.View entering={FadeInDown.delay(150).duration(400)}>
          <GlassCard style={styles.detailCard}>
            <Text style={styles.detailTitle}>數值區間</Text>
            <RangeIndicator
              value={numericValue}
              min={rangeMin}
              max={rangeMax}
              unit={unit}
              variant={variant}
            />
          </GlassCard>
        </Animated.View>

        <Animated.View entering={FadeInDown.delay(200).duration(400)}>
          <GlassCard style={styles.detailCard}>
            <Text style={styles.detailTitle}>說明</Text>
            <Text style={styles.detailText}>{description}</Text>
          </GlassCard>
        </Animated.View>

        {hasStats ? (
          <Animated.View entering={FadeInDown.delay(250).duration(400)}>
            <GlassCard style={styles.detailCard}>
              <Text style={styles.detailTitle}>今日統計</Text>
              <View style={styles.statsRow}>
                <View style={styles.statsItem}>
                  <Text style={styles.statsValue}>{statsMin}</Text>
                  <Text style={styles.statsLabel}>最低</Text>
                </View>
                <View style={styles.statsDivider} />
                <View style={styles.statsItem}>
                  <Text style={styles.statsValue}>{statsAvg}</Text>
                  <Text style={styles.statsLabel}>平均</Text>
                </View>
                <View style={styles.statsDivider} />
                <View style={styles.statsItem}>
                  <Text style={styles.statsValue}>{statsMax}</Text>
                  <Text style={styles.statsLabel}>最高</Text>
                </View>
              </View>
            </GlassCard>
          </Animated.View>
        ) : null}
      </ScrollView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  container: {
    paddingHorizontal: 24,
    paddingTop: 70,
    paddingBottom: 60,
  },
  closeButton: {
    position: 'absolute',
    top: 60,
    right: 24,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  iconBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  label: {
    fontSize: 16,
    color: 'rgba(255,255,255,0.8)',
  },
  value: {
    fontSize: 48,
    fontWeight: '700',
    color: '#FFFFFF',
    marginTop: 4,
    fontVariant: ['tabular-nums'],
  },
  unit: {
    fontSize: 18,
    fontWeight: '400',
    color: 'rgba(255,255,255,0.8)',
  },
  statusPill: {
    alignSelf: 'flex-start',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginTop: 12,
    marginBottom: 28,
  },
  statusText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  detailCard: {
    marginBottom: 16,
  },
  detailTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.7)',
    marginBottom: 12,
    textTransform: 'uppercase',
  },
  detailText: {
    fontSize: 15,
    color: '#FFFFFF',
    lineHeight: 22,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statsItem: {
    flex: 1,
    alignItems: 'center',
  },
  statsDivider: {
    width: 1,
    height: 32,
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
  statsValue: {
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  statsLabel: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.7)',
    marginTop: 4,
  },
});