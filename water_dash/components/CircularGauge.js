import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import Animated, { useSharedValue, useAnimatedProps, withTiming, Easing } from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../constants/theme';
import { getScoreStatus } from '../utils/waterQuality';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const ANIM_DURATION = 900;

// 圓環顏色跟著分數狀態走，讓使用者不用讀文字也能一眼判斷好壞，
// 跟 StatCard／報表頁用的語意色系統保持一致
const STATUS_COLORS = {
  good: colors.statusGood,
  medium: colors.statusMedium,
  bad: colors.statusBad,
};

export default function CircularGauge({ score = 0, size = 220, strokeWidth = 18 }) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clampedScore = Math.max(0, Math.min(100, score));
  const status = getScoreStatus(clampedScore);
  const statusColor = STATUS_COLORS[status.level] || colors.gaugeActive;

  const progress = useSharedValue(0);
  const [displayScore, setDisplayScore] = useState(0);
  const prevScoreRef = useRef(0);

  useEffect(() => {
    progress.value = withTiming(clampedScore, {
      duration: ANIM_DURATION,
      easing: Easing.out(Easing.cubic),
    });

    const from = prevScoreRef.current;
    const to = clampedScore;
    prevScoreRef.current = to;

    const start = Date.now();
    let raf;
    const tick = () => {
      const elapsed = Date.now() - start;
      const t = Math.min(1, elapsed / ANIM_DURATION);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplayScore(Math.round(from + (to - from) * eased));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    tick();
    return () => raf && cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clampedScore]);

  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: circumference - (progress.value / 100) * circumference,
  }));

  return (
    <View style={[styles.container, { width: size, height: size }]}>
      <BlurView
        intensity={35}
        tint="default"
        style={[styles.glassBackdrop, { width: size, height: size, borderRadius: size / 2 }]}
      />
      <Svg width={size} height={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={colors.gaugeTrack}
          strokeWidth={strokeWidth}
          fill="none"
        />
        <AnimatedCircle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={statusColor}
          strokeWidth={strokeWidth}
          fill="none"
          strokeDasharray={circumference}
          strokeLinecap="round"
          rotation="-90"
          origin={`${size / 2}, ${size / 2}`}
          animatedProps={animatedProps}
        />
      </Svg>
      <View style={styles.centerContent}>
        <Ionicons name="water" size={26} color={statusColor} style={styles.icon} />
        <Text style={styles.scoreText}>{displayScore}</Text>
        <Text style={styles.scoreLabel}>水質分數</Text>
        <Text style={[styles.statusText, { color: statusColor }]}>{status.label}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  glassBackdrop: {
    position: 'absolute',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
  },
  centerContent: {
    position: 'absolute',
    alignItems: 'center',
  },
  icon: {
    marginBottom: 4,
  },
  scoreText: {
    fontSize: 46,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  scoreLabel: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.85)',
    marginTop: 2,
  },
  statusText: {
    fontSize: 13,
    color: '#BAE6FD',
    marginTop: 4,
    fontWeight: '600',
  },
});
