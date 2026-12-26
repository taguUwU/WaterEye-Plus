import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

export default function MultiValueRow({ time, values }) {
  return (
    <View style={styles.row}>
      <Text style={styles.time} numberOfLines={1}>
        {time}
      </Text>
      <View style={styles.chipWrap}>
        {values.map((item) => (
          <View key={item.label} style={styles.chip}>
            <View style={[styles.dot, { backgroundColor: item.color }]} />
            <Text style={styles.chipText}>
              {item.value}
              {item.unit}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.15)',
  },
  time: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.65)',
    marginBottom: 6,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginRight: 8,
    marginBottom: 6,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 6,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#FFFFFF',
  },
});