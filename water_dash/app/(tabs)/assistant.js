import React, { useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import ChatBubble from '../../components/ChatBubble';
import QuickOptions from '../../components/QuickOptions';
import { gradients } from '../../constants/theme';
import { sendAssistantMessage } from '../../services/api';

// 快速選項現在只是「常見問題的捷徑」，點下去等於直接打字問 Claude 這句話，
// 不再是本地固定模板——回覆一律由後端串接的 Claude API 產生。
const QUICK_OPTIONS = [
  { label: '目前水質狀態如何？' },
  { label: '今天有什麼建議？' },
  { label: '幫我整理歷史數據' },
];

let messageIdCounter = 0;
function nextMessageId() {
  messageIdCounter += 1;
  return messageIdCounter;
}

export default function AssistantScreen() {
  const insets = useSafeAreaInsets();
  const [messages, setMessages] = useState([
    {
      id: nextMessageId(),
      sender: 'assistant',
      text: '您好 👋 我是 WaterEye+ 水質助理，由 Claude 驅動，會根據系統裡即時的水質數據回答問題。想了解什麼呢？可以直接打字問我，或點下面的選項。',
      showOptions: true,
      isGreeting: true,
    },
  ]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const scrollViewRef = useRef(null);

  const scrollToEnd = () => {
    requestAnimationFrame(() => {
      scrollViewRef.current?.scrollToEnd({ animated: true });
    });
  };

  // 組送給後端的多輪對話歷史：排除歡迎詞（只是 UI 開場白，不是真的對話），
  // 也排除「思考中」的暫時訊息，讓 Claude 看得懂前後文的指代（例如「那正常嗎」）。
  const buildHistory = (currentMessages) =>
    currentMessages
      .filter((m) => !m.isGreeting && !m.pending)
      .map((m) => ({ role: m.sender === 'user' ? 'user' : 'assistant', content: m.text }));

  const sendToAssistant = async (rawText) => {
    const text = rawText.trim();
    if (!text || sending) return;

    const history = buildHistory(messages);
    const userMessage = { id: nextMessageId(), sender: 'user', text };
    const pendingId = nextMessageId();
    const pendingMessage = { id: pendingId, sender: 'assistant', text: '思考中…', pending: true };

    setMessages((prev) => [...prev, userMessage, pendingMessage]);
    setInputText('');
    setSending(true);
    scrollToEnd();

    try {
      const reply = await sendAssistantMessage(text, history);
      setMessages((prev) =>
        prev.map((m) => (m.id === pendingId ? { ...m, text: reply, pending: false } : m))
      );
    } catch (err) {
      const errorText =
        err?.status === 503
          ? '智慧助理目前尚未設定完成（尚未設定 API 金鑰），請稍後再試。'
          : '抱歉，暫時連不上智慧助理，請確認網路連線後再試一次。';
      setMessages((prev) =>
        prev.map((m) => (m.id === pendingId ? { ...m, text: errorText, pending: false } : m))
      );
    } finally {
      setSending(false);
      scrollToEnd();
    }
  };

  const handleSend = () => sendToAssistant(inputText);
  const handleQuickOption = (option) => sendToAssistant(option.label);

  return (
    <LinearGradient colors={gradients.background} style={styles.flex}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={90}
      >
        <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
          <View>
            <Text style={styles.title}>水質助理</Text>
            <Text style={styles.subtitle}>由 Claude AI 根據即時感測資料回答</Text>
          </View>
        </View>

        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={styles.messagesContent}
          onContentSizeChange={scrollToEnd}
          showsVerticalScrollIndicator={false}
        >
          {messages.map((msg) => (
            <View key={msg.id}>
              <ChatBubble text={msg.text} sender={msg.sender} />
              {msg.showOptions ? <QuickOptions options={QUICK_OPTIONS} onSelect={handleQuickOption} /> : null}
            </View>
          ))}
        </ScrollView>

        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            placeholder="輸入你的問題，例如：今天水質有變化嗎？"
            placeholderTextColor="rgba(255,255,255,0.5)"
            value={inputText}
            onChangeText={setInputText}
            onSubmitEditing={handleSend}
            returnKeyType="send"
            editable={!sending}
          />
          <TouchableOpacity
            style={[styles.sendButton, sending && styles.sendButtonDisabled]}
            onPress={handleSend}
            activeOpacity={0.85}
            disabled={sending}
          >
            <Ionicons name="send" size={18} color="#1E3A8A" />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 60,
    paddingBottom: 16,
  },
  iconBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  subtitle: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.7)',
    marginTop: 2,
  },
  messagesContent: {
    paddingHorizontal: 20,
    paddingBottom: 20,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: Platform.OS === 'ios' ? 140 : 110,
  },
  input: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    color: '#FFFFFF',
    fontSize: 14,
    marginRight: 10,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButtonDisabled: {
    opacity: 0.5,
  },
});
