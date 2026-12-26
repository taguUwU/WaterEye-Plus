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

import GlassCard from '../components/GlassCard';
import AuthTextInput from '../components/AuthTextInput';
import PrimaryButton from '../components/PrimaryButton';
import AuthBackground from '../components/AuthBackground';
import { gradients, colors } from '../constants/theme';
import { loginWithEmail } from '../services/auth';
import { getAuthErrorMessage } from '../utils/authErrors';

export default function LoginScreen() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);

  const handleLogin = async () => {
    if (!email || !password) {
      setErrorMessage('請輸入 Email 與密碼');
      return;
    }
    try {
      setLoading(true);
      setErrorMessage(null);
      await loginWithEmail(email.trim(), password);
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
          <View style={styles.iconBadge}>
            <Ionicons name="water" size={32} color="#FFFFFF" />
          </View>
          <Text style={styles.title}>WaterEye+</Text>
          <Text style={styles.subtitle}>登入以查看你的水質資料</Text>

          <GlassCard style={styles.formCard}>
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

            {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}

            <TouchableOpacity onPress={() => router.push('/forgot-password')}>
              <Text style={styles.linkText}>忘記密碼？</Text>
            </TouchableOpacity>

            <PrimaryButton label="登入" onPress={handleLogin} loading={loading} />
          </GlassCard>

          <View style={styles.footerRow}>
            <Text style={styles.footerText}>還沒有帳號？</Text>
            <TouchableOpacity onPress={() => router.push('/register')}>
              <Text style={styles.footerLink}>立即註冊</Text>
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
  iconBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 16,
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
    color: '#FFFFFF',
    textAlign: 'center',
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
  linkText: {
    color: colors.accent,
    fontSize: 13,
    textAlign: 'right',
    marginBottom: 16,
    fontWeight: '600',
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