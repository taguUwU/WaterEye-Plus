import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';

const SHORTCUTS = [
  { key: 'explore', label: '記錄', icon: 'stats-chart-outline', path: '/explore' },
  { key: 'assistant', label: '助理', icon: 'chatbubble-ellipses-outline', path: '/assistant' },
  { key: 'report', label: '報表', icon: 'document-text-outline', path: '/report' },
];

export default function QuickShortcuts() {
  const router = useRouter();

  return (
    <View style={styles.row}>
      {SHORTCUTS.map((item) => (
        <TouchableOpacity
          key={item.key}
          style={styles.item}
          activeOpacity={0.85}
          onPress={() => router.push(item.path)}
        >
          <View style={styles.iconBadge}>
            <Ionicons name={item.icon} size={18} color="#FFFFFF" />
          </View>
          <Text style={styles.label}>{item.label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    marginHorizontal: 4,
  },
  iconBadge: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  label: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.85)',
    fontWeight: '600',
  },
});