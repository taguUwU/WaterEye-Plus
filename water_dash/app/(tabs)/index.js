import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import CircularGauge from '../../components/CircularGauge';
import StatCard from '../../components/StatCard';
import GlassCard from '../../components/GlassCard';
import MiniSparkline from '../../components/MiniSparkline';
import AccountPanel from '../../components/AccountPanel';
import WaveHeader from '../../components/WaveHeader';
import WaterLoader from '../../components/WaterLoader';
import { gradients, colors } from '../../constants/theme';
import { logout } from '../../services/auth';
import { useAuth } from '../../contexts/AuthContext';
import { useRealtimeHistory } from '../../hooks/useRealtimeHistory';
import { getGreeting } from '../../utils/greeting';
import {
  isWithinRange,
  getScoreStatus,
  getSuggestion,
  calculateMetricStats,
} from '../../utils/waterQuality';
import { formatRecordTime } from '../../utils/formatTime';
import { METRICS } from '../../constants/metrics';

const SUGGESTION_STYLES = {
  good: { icon: 'checkmark-circle', color: '#34D399' },
  medium: { icon: 'alert-circle', color: '#FBBF24' },
  bad: { icon: 'warning', color: '#F87171' },
};

export default function HomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { records, loading, refreshing, errorMessage, handleRefresh, reload } = useRealtimeHistory({
    enableAlerts: true,
  });
  const [accountPanelVisible, setAccountPanelVisible] = useState(false);

  const handleLogout = async () => {
    setAccountPanelVisible(false);
    await logout();
    router.replace('/login');
  };

  const handleViewTrend = () => {
    router.push('/report');
  };

  const handleOpenScoreDetail = (score) => {
    const scoreStatus = getScoreStatus(score);
    const stats = calculateMetricStats(records, 'score');
    router.push({
      pathname: '/modal',
      params: {
        label: '水質分數',
        icon: 'water',
        value: String(Math.round(score)),
        unit: '',
        description:
          '水質分數是綜合 pH、水溫、溶氧量、導電度計算出的整體評分，分數越高代表整體水質狀況越穩定。',
        variant: 'score',
        statusLevel: scoreStatus.level,
        statusText: `目前狀態：${scoreStatus.label}`,
        statsMin: String(Math.round(stats.min)),
        statsMax: String(Math.round(stats.max)),
        statsAvg: String(Math.round(stats.avg)),
      },
    });
  };

  const handleOpenDetail = (metric, value, isNormal) => {
    const stats = calculateMetricStats(records, metric.key);
    router.push({
      pathname: '/modal',
      params: {
        label: metric.label,
        icon: metric.icon,
        value: String(value),
        unit: metric.unit,
        description: metric.description,
        rangeMin: String(metric.range.min),
        rangeMax: String(metric.range.max),
        variant: metric.variant || 'range',
        isNormal: isNormal ? '1' : '0',
        statsMin: String(stats.min.toFixed(1)),
        statsMax: String(stats.max.toFixed(1)),
        statsAvg: String(stats.avg.toFixed(1)),
      },
    });
  };

  if (loading) {
    return (
      <LinearGradient colors={gradients.background} style={styles.centerFill}>
        <WaterLoader size={44} />
      </LinearGradient>
    );
  }

  if (errorMessage) {
    return (
      <LinearGradient colors={gradients.background} style={styles.centerFill}>
        <Ionicons name="cloud-offline-outline" size={40} color="#FFFFFF" />
        <Text style={styles.errorText}>{errorMessage}</Text>
        <TouchableOpacity style={styles.retryButton} onPress={reload}>
          <Text style={styles.retryText}>重新載入</Text>
        </TouchableOpacity>
      </LinearGradient>
    );
  }

  if (records.length === 0) {
    return (
      <LinearGradient colors={gradients.background} style={styles.centerFill}>
        <Ionicons name="water-outline" size={40} color="#FFFFFF" />
        <Text style={styles.errorText}>尚未收到感測器資料</Text>
        <TouchableOpacity style={styles.retryButton} onPress={reload}>
          <Text style={styles.retryText}>重新載入</Text>
        </TouchableOpacity>
      </LinearGradient>
    );
  }

  const latest = records[records.length - 1];
  const suggestion = getSuggestion(latest);
  const suggestionStyle = SUGGESTION_STYLES[suggestion.level];
  const scoreTrend = records.map((r) => r.score).filter((v) => typeof v === 'number');
  const displayName = user?.displayName || (user?.email ? user.email.split('@')[0] : 'WaterEye+');
  const greeting = getGreeting();

  return (
    <LinearGradient colors={gradients.background} style={styles.flex}>
      <WaveHeader height={260} />
      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingTop: insets.top + 20 }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor="#FFFFFF" />
        }
      >
        <Animated.View entering={FadeInDown.duration(420)} style={styles.header}>
          <View>
            <Text style={styles.userName}>{displayName}</Text>
            {user?.email ? <Text style={styles.userEmail}>{user.email}</Text> : null}
          </View>
          <TouchableOpacity style={styles.logoutButton} onPress={() => setAccountPanelVisible(true)}>
            <Ionicons name="person-circle-outline" size={24} color="#FFFFFF" />
          </TouchableOpacity>
        </Animated.View>

        <Animated.View entering={FadeInDown.delay(100).duration(500)}>
          <TouchableOpacity
            style={styles.gaugeWrapper}
            activeOpacity={0.85}
            onPress={() => handleOpenScoreDetail(latest.score)}
          >
            <CircularGauge score={latest.score} size={200} />
          </TouchableOpacity>
        </Animated.View>

        <View style={styles.statGrid}>
          {METRICS.map((metric, index) => {
            const value = latest[metric.key];
            const normal = isWithinRange(value, metric.range);
            const trendData = records.map((r) => r[metric.key]).filter((v) => typeof v === 'number');
            return (
              <StatCard
                key={metric.key}
                index={index}
                icon={metric.icon}
                label={metric.label}
                value={value}
                unit={metric.unit}
                isNormal={normal}
                trendData={trendData}
                onPress={() => handleOpenDetail(metric, value, normal)}
              />
            );
          })}
        </View>

        <Animated.View entering={FadeInDown.delay(380).duration(420)} style={styles.groupSpacing}>
          <GlassCard style={styles.cardSpacing}>
            <View style={styles.suggestionRow}>
              <Ionicons name={suggestionStyle.icon} size={22} color={suggestionStyle.color} />
              <Text style={styles.suggestionText}>{suggestion.text}</Text>
            </View>
          </GlassCard>
        </Animated.View>

        <Animated.View entering={FadeInDown.delay(440).duration(420)} style={styles.cardSpacing}>
          <TouchableOpacity activeOpacity={0.85} onPress={handleViewTrend}>
            <GlassCard>
              <View style={styles.trendHeader}>
                <Text style={styles.cardTitle}>水質趨勢</Text>
                <Ionicons name="chevron-forward" size={20} color={colors.accent} />
              </View>
              <Text style={styles.trendHint}>過去 {scoreTrend.length} 筆水質分數走勢・點此查看完整報表</Text>
              <MiniSparkline data={scoreTrend} color={colors.accent} />
            </GlassCard>
          </TouchableOpacity>
        </Animated.View>

        <Animated.View
          entering={FadeInDown.delay(500).duration(420)}
          style={[styles.cardSpacing, styles.actionRow]}
        >
          <TouchableOpacity
            activeOpacity={0.85}
            style={styles.actionTileWrapper}
            onPress={() => router.push('/boat-control')}
          >
            <GlassCard contentStyle={styles.actionTileContent}>
              <View style={styles.actionTopRow}>
                <View style={styles.actionIconWrap}>
                  <Ionicons name="boat" size={20} color={colors.accent} />
                </View>
                <Ionicons name="chevron-forward" size={16} color="rgba(255,255,255,0.35)" />
              </View>
              <Text style={styles.actionTitle}>船體控制</Text>
              <Text style={styles.actionCaption} numberOfLines={1}>
                手動操控方向與速度
              </Text>
            </GlassCard>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.85}
            style={styles.actionTileWrapper}
            onPress={() => router.push('/waypoint-map')}
          >
            <GlassCard contentStyle={styles.actionTileContent}>
              <View style={styles.actionTopRow}>
                <View style={styles.actionIconWrap}>
                  <Ionicons name="navigate" size={20} color={colors.accent} />
                </View>
                <Ionicons name="chevron-forward" size={16} color="rgba(255,255,255,0.35)" />
              </View>
              <Text style={styles.actionTitle}>航點導航</Text>
              <Text style={styles.actionCaption} numberOfLines={1}>
                點地圖座標自動巡航
              </Text>
            </GlassCard>
          </TouchableOpacity>
        </Animated.View>
      </ScrollView>

      <AccountPanel
        visible={accountPanelVisible}
        onClose={() => setAccountPanelVisible(false)}
        displayName={displayName}
        email={user?.email}
        onLogout={handleLogout}
      />
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  centerFill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 60,
    paddingBottom: 140,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  greetingRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  greeting: {
    fontSize: 15,
    color: 'rgba(255,255,255,0.85)',
    marginLeft: 6,
  },
  userName: {
    fontSize: 28,
    fontWeight: '700',
    color: '#FFFFFF',
    marginTop: 4,
  },
  userEmail: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.6)',
    marginTop: 2,
  },
  logoutButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#34D399',
    marginRight: 8,
  },
  statusText: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.75)',
  },
  gaugeWrapper: {
    alignItems: 'center',
    marginBottom: 16,
  },
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  // 「今天的即時數據」為一組（圓環+四張指標卡），跟下面的
  // 「建議與趨勢」分成兩組，靠間距差異而不是分隔線做出區塊感
  groupSpacing: {
    marginTop: 24,
  },
  cardSpacing: {
    marginBottom: 16,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  suggestionText: {
    flex: 1,
    fontSize: 14,
    color: '#FFFFFF',
    lineHeight: 20,
    marginLeft: 12,
  },
  trendHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  trendHint: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.75)',
    marginBottom: 12,
  },
  // 「船體控制」「航點導航」改成並排的兩個小方塊（入口感，不是一長條
  // 文字說明的卡片），避免跟上面「水質趨勢」那種滿版卡片長得一樣、
  // 內容又少，看起來像空白方格
  actionRow: {
    flexDirection: 'row',
    gap: 12,
  },
  actionTileWrapper: {
    flex: 1,
  },
  actionTileContent: {
    paddingVertical: 16,
    paddingHorizontal: 16,
  },
  actionTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  actionIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 3,
  },
  actionCaption: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.6)',
  },
  errorText: {
    color: '#FFFFFF',
    fontSize: 15,
    marginTop: 12,
    marginBottom: 20,
    textAlign: 'center',
    paddingHorizontal: 40,
  },
  retryButton: {
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 20,
  },
  retryText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
});