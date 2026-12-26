import React from 'react';
import { View, StyleSheet } from 'react-native';
import { colors } from '../constants/theme';

// 改版：拿掉原本的毛玻璃模糊效果跟那條「玻璃反光」高光線條，
// 換成乾淨、扁平的卡片樣式，只用細邊框跟些微的底色區分層次。
// intensity 參數保留（不再使用）是為了不改到其他畫面呼叫 <GlassCard intensity={...}> 的寫法。
export default function GlassCard({ children, style, contentStyle }) {
  return (
    <View style={[styles.card, style]}>
      <View style={[styles.content, contentStyle]}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    backgroundColor: colors.cardBgDark,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  content: {
    padding: 20,
  },
});
