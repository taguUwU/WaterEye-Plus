import React, { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withSequence,
  withTiming,
  Easing,
} from 'react-native-reanimated';

// 幾顆很淡、緩慢飄浮的光暈，讓登入／註冊這類第一印象畫面
// 多一點呼吸感，不會像純色卡片那樣死板。
function FloatingOrb({ size, top, left, right, color, duration, delay }) {
  const translateY = useSharedValue(0);

  useEffect(() => {
    translateY.value = withRepeat(
      withSequence(
        withTiming(-18, { duration, easing: Easing.inOut(Easing.sin) }),
        withTiming(0, { duration, easing: Easing.inOut(Easing.sin) })
      ),
      -1,
      false
    );
  }, []);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  return (
    <Animated.View
      style={[
        styles.orb,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          top,
          left,
          right,
          backgroundColor: color,
        },
        animatedStyle,
      ]}
    />
  );
}

export default function AuthBackground() {
  return (
    <Animated.View style={styles.wrapper} pointerEvents="none">
      <FloatingOrb size={220} top={-40} left={-60} color="rgba(255,255,255,0.10)" duration={4200} />
      <FloatingOrb size={160} top={120} right={-50} color="rgba(56,189,248,0.16)" duration={5000} />
      <FloatingOrb size={130} top={420} left={-40} color="rgba(255,255,255,0.08)" duration={4600} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },
  orb: {
    position: 'absolute',
  },
});
