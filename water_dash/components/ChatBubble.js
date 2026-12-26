import React from 'react';
import { Text, StyleSheet } from 'react-native';
import Animated, { FadeInUp } from 'react-native-reanimated';

export default function ChatBubble({ text, sender }) {
  const isUser = sender === 'user';

  return (
    <Animated.View
      entering={FadeInUp.duration(280).springify().damping(18)}
      style={[styles.row, isUser && styles.rowUser]}
    >
      <Animated.View style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleAssistant]}>
        <Text style={[styles.text, isUser ? styles.textUser : styles.textAssistant]}>{text}</Text>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    marginBottom: 12,
  },
  rowUser: {
    justifyContent: 'flex-end',
  },
  bubble: {
    maxWidth: '82%',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  bubbleAssistant: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
    borderTopLeftRadius: 4,
  },
  bubbleUser: {
    backgroundColor: '#FFFFFF',
    borderTopRightRadius: 4,
  },
  text: {
    fontSize: 14,
    lineHeight: 20,
  },
  textAssistant: {
    color: '#FFFFFF',
  },
  textUser: {
    color: '#1E3A8A',
    fontWeight: '600',
  },
});