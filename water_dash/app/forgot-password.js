import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import GlassCard from '../components/GlassCard';
import AuthTextInput from '../components/AuthTextInput';
import PrimaryButton from '../components/PrimaryButton';
import AuthBackground from '../components/AuthBackground';
import { gradients, colors } from '../constants/theme';
import { resetPassword } from '../services/auth';
import { getAuthErrorMessage } from '../utils/authErrors';

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);
  const [sent, setSent] = useState(false);

  const handleReset = async () => {
    if (!email) {
      setErrorMessage('請輸入 Email');
      return;
    }
    try {
      setLoading(true);
      setErrorMessage(null);
      await resetPassword(email.trim());
      setSent(true);
    } catch (err) {
      setErrorMessage(getAuthErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <LinearGradient colors={gradients.background} style={styles.flex}>
      <AuthBackground />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          <TouchableOpacity
            style={[styles.backButton, { top: insets.top + 16 }]}
            onPress={() => router.back()}
          >
            <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
          </TouchableOpacity>

          <View style={styles.iconBadge}>
            <Ionicons name="key-outline" size={28} color="#FFFFFF" />
          </View>
          <Text style={styles.title}>忘記密碼</Text>
          <Text style={styles.subtitle}>輸入註冊時使用的 Email，我們會寄送重設密碼連結給你</Text>

          <GlassCard style={styles.formCard}>
            {sent ? (
              <Text style={styles.successText}>
                重設密碼信已寄出，請到你的信箱 {email} 查收並依指示重設密碼。
              </Text>
            ) : (
              <>
                <AuthTextInput
                  icon="mail-outline"
                  placeholder="Email"
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                />
                {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}
                <PrimaryButton label="寄送重設密碼信" onPress={handleReset} loading={loading} />
              </>
            )}
          </GlassCard>

          <View style={styles.footerRow}>
            <TouchableOpacity onPress={() => router.back()}>
              <Text style={styles.footerLink}>返回登入</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 60,
  },
  backButton: {
    position: 'absolute',
    top: 60,
    left: 24,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBadge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginTop: 20,
    marginBottom: 16,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#FFFFFF',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.75)',
    textAlign: 'center',
    marginTop: 8,
    marginBottom: 28,
    lineHeight: 20,
  },
  formCard: {
    marginBottom: 20,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 13,
    marginBottom: 10,
  },
  successText: {
    color: '#FFFFFF',
    fontSize: 14,
    lineHeight: 20,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'center',
  },
  footerLink: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '700',
  },
});