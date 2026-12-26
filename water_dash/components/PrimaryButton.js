import React from 'react';
import { TouchableOpacity, Text, StyleSheet, ActivityIndicator } from 'react-native';

export default function PrimaryButton({ label, onPress, loading, disabled, variant = 'solid' }) {
  const isOutline = variant === 'outline';

  return (
    <TouchableOpacity
      style={[styles.button, isOutline && styles.outline, disabled && styles.disabled]}
      onPress={onPress}
      disabled={disabled || loading}
      activeOpacity={0.85}
    >
      {loading ? (
        <ActivityIndicator color={isOutline ? '#FFFFFF' : '#1E3A8A'} />
      ) : (
        <Text style={[styles.label, isOutline && styles.outlineLabel]}>{label}</Text>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    height: 50,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  outline: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  disabled: {
    opacity: 0.6,
  },
  label: {
    color: '#1E3A8A',
    fontSize: 15,
    fontWeight: '700',
  },
  outlineLabel: {
    color: '#FFFFFF',
  },
});