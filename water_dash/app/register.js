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
import { registerWithEmail } from '../services/auth';
import { getAuthErrorMessage } from '../utils/authErrors';

export default function RegisterScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);

  const handleRegister = async () => {
    if (!name || !email || !password || !confirmPassword) {
      setErrorMessage('請完整填寫所有欄位');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage('兩次輸入的密碼不一致');
      return;
    }
    try {
      setLoading(true);
      setErrorMessage(null);
      await registerWithEmail(email.trim(), password, name.trim());
      router.replace('/');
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

          <Text style={styles.title}>建立帳號</Text>
          <Text style={styles.subtitle}>註冊 WaterEye+ 開始監測你的水質</Text>

          <GlassCard style={styles.formCard}>
            <AuthTextInput icon="person-outline" placeholder="姓名" value={name} onChangeText={setName} />
            <AuthTextInput
              icon="mail-outline"
              placeholder="Email"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
            />
            <AuthTextInput
              icon="lock-closed-outline"
              placeholder="密碼"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
            />
            <AuthTextInput
              icon="lock-closed-outline"
              placeholder="確認密碼"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              secureTextEntry
            />

            {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}

            <PrimaryButton label="註冊" onPress={handleRegister} loading={loading} />
          </GlassCard>

          <View style={styles.footerRow}>
            <Text style={styles.footerText}>已經有帳號了？</Text>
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
  title: {
    fontSize: 26,
    fontWeight: '700',
    color: '#FFFFFF',
    textAlign: 'center',
    marginTop: 20,
  },
  subtitle: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.75)',
    textAlign: 'center',
    marginTop: 6,
    marginBottom: 28,
  },
  formCard: {
    marginBottom: 20,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 13,
    marginBottom: 10,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'center',
  },
  footerText: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 14,
  },
  footerLink: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '700',
    marginLeft: 6,
  },
});