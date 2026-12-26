import React from 'react';
import { View, TextInput, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export default function AuthTextInput({ icon, ...inputProps }) {
  return (
    <View style={styles.wrapper}>
      {icon ? (
        <Ionicons name={icon} size={18} color="rgba(255,255,255,0.7)" style={styles.icon} />
      ) : null}
      <TextInput placeholderTextColor="rgba(255,255,255,0.5)" style={styles.input} {...inputProps} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
    paddingHorizontal: 14,
    marginBottom: 14,
    height: 50,
  },
  icon: {
    marginRight: 8,
  },
  input: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 15,
  },
});