import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

export default function RecordRow({ time, value, unit, isNormal }) {
  return (
    <View style={styles.row}>
      <Text style={styles.time} numberOfLines={1}>
        {time}
      </Text>
      <View style={styles.valueGroup}>
        <Text style={styles.value}>
          {value}
          {unit ? <Text style={styles.unit}> {unit}</Text> : null}
        </Text>
        <View style={[styles.dot, isNormal ? styles.dotNormal : styles.dotWarn]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.15)',
  },
  time: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.75)',
    flex: 1,
  },
  valueGroup: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  value: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
    marginRight: 8,
  },
  unit: {
    fontSize: 12,
    fontWeight: '400',
    color: 'rgba(255,255,255,0.7)',
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  dotNormal: {
    backgroundColor: '#34D399',
  },
  dotWarn: {
    backgroundColor: '#F87171',
  },
});