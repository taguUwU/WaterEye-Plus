import React from 'react';
import { TouchableOpacity, Text, StyleSheet } from 'react-native';
import Animated, { FadeInUp } from 'react-native-reanimated';

export default function QuickOptions({ options, onSelect }) {
  return (
    <Animated.View entering={FadeInUp.delay(120).duration(300)} style={styles.wrap}>
      {options.map((option) => (
        <TouchableOpacity
          key={option.label}
          style={styles.pill}
          onPress={() => onSelect(option)}
          activeOpacity={0.85}
        >
          <Text style={styles.pillText}>{option.label}</Text>
        </TouchableOpacity>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 14,
    marginLeft: 4,
  },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
    marginRight: 8,
    marginBottom: 8,
  },
  pillText: {
    fontSize: 13,
    color: '#FFFFFF',
    fontWeight: '600',
  },
});