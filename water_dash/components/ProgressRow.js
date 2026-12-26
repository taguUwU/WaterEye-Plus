import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
 
export default function ProgressRow({ label, percent = 0 }) {
  const clampedPercent = Math.max(0, Math.min(100, percent));
 
  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.percent}>{Math.round(clampedPercent)}%</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${clampedPercent}%` }]} />
      </View>
    </View>
  );
}
 
const styles = StyleSheet.create({
  container: {
    marginBottom: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  label: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.85)',
  },
  percent: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  track: {
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.22)',
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 4,
    backgroundColor: '#34D399',
  },
});