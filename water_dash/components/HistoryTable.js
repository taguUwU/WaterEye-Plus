import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

const COLUMNS = [
  { key: 'time', label: '時間', flex: 1.3, isTime: true },
  { key: 'ph', label: 'pH', flex: 0.9 },
  { key: 'temperature', label: '水溫', flex: 0.9 },
  { key: 'do', label: '溶氧', flex: 0.9 },
  { key: 'ec', label: '導電度', flex: 1.1 },
  { key: 'score', label: '分數', flex: 0.9 },
];

export default function HistoryTable({ rows }) {
  if (!rows || rows.length === 0) {
    return null;
  }

  return (
    <View>
      <View style={styles.headerRow}>
        {COLUMNS.map((col) => (
          <Text key={col.key} style={[styles.headerCell, { flex: col.flex }]}>
            {col.label}
          </Text>
        ))}
      </View>

      {rows.map((row, index) => (
        <View key={row.key} style={[styles.row, index % 2 === 1 && styles.rowAlt]}>
          {COLUMNS.map((col) => (
            <Text
              key={col.key}
              numberOfLines={1}
              style={[
                styles.cell,
                { flex: col.flex },
                col.isTime && styles.timeCell,
                !col.isTime && row.abnormal[col.key] && styles.cellAbnormal,
              ]}
            >
              {row[col.key]}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.25)',
    marginBottom: 4,
  },
  headerCell: {
    fontSize: 11,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.6)',
    textAlign: 'center',
  },
  row: {
    flexDirection: 'row',
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.1)',
  },
  rowAlt: {
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  cell: {
    fontSize: 12,
    fontWeight: '600',
    color: '#FFFFFF',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  timeCell: {
    color: 'rgba(255,255,255,0.7)',
    fontWeight: '500',
    fontSize: 11,
  },
  cellAbnormal: {
    color: '#F87171',
    fontWeight: '800',
  },
});