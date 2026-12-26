import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  RefreshControl,
  Switch,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import GlassCard from '../../components/GlassCard';
import TrendChart from '../../components/TrendChart';
import HistoryTable from '../../components/HistoryTable';
import WaterLoader from '../../components/WaterLoader';
import { gradients } from '../../constants/theme';
import { METRICS } from '../../constants/metrics';
import { useRealtimeHistory } from '../../hooks/useRealtimeHistory';
import { isWithinRange, getScoreStatus } from '../../utils/waterQuality';
import { formatRecordTime } from '../../utils/formatTime';

const SCORE_METRIC = { key: 'score', label: '水質分數', unit: '', color: '#C084FC' };
const SELECTABLE_METRICS = [SCORE_METRIC, ...METRICS];
const TABLE_METRICS = [...METRICS, SCORE_METRIC]; // pH、水溫、溶氧、導電度、分數

function isRecordNormal(record, metric) {
  const value = record[metric.key];
  if (metric.key === 'score') {
    return getScoreStatus(value).level !== 'bad';
  }
  return isWithinRange(value, metric.range);
}

function formatCellValue(value, metricKey) {
  if (typeof value !== 'number') return '—';
  if (metricKey === 'ec') return Math.round(value).toString();
  if (metricKey === 'score') return Math.round(value).toString();
  return value.toFixed(1);
}

export default function ExploreScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { records, loading, refreshing, errorMessage, handleRefresh, reload } = useRealtimeHistory();
  const [chartKey, setChartKey] = useState('score');
  const [showOnlyAbnormal, setShowOnlyAbnormal] = useState(false);

  const chartMetric = SELECTABLE_METRICS.find((m) => m.key === chartKey) || SCORE_METRIC;
  const chartData = records.map((r) => r[chartMetric.key]).filter((v) => typeof v === 'number');

  const reversedRecords = [...records].reverse();
  const tableRows = reversedRecords
    .map((record, index) => {
      const abnormal = {};
      TABLE_METRICS.forEach((m) => {
        abnormal[m.key] = !isRecordNormal(record, m);
      });
      const fallbackLabel = `第 ${records.length - index} 筆`;
      return {
        key: record.now_time ? `${record.now_time}-${index}` : String(index),
        time: formatRecordTime(record.now_time, fallbackLabel),
        ph: formatCellValue(record.ph, 'ph'),
        temperature: formatCellValue(record.temperature, 'temperature'),
        do: formatCellValue(record.do, 'do'),
        ec: formatCellValue(record.ec, 'ec'),
        score: formatCellValue(record.score, 'score'),
        abnormal,
      };
    })
    .filter((row) => (showOnlyAbnormal ? Object.values(row.abnormal).some(Boolean) : true));

  return (
    <LinearGradient colors={gradients.background} style={styles.flex}>
      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingTop: insets.top + 30 }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor="#FFFFFF" />
        }
      >
        <Text style={styles.title}>記錄</Text>
        <Text style={styles.subtitle}>水質歷史紀錄與分析</Text>

        {loading ? (
          <View style={styles.loading}>
            <WaterLoader size={36} />
          </View>
        ) : errorMessage ? (
          <GlassCard style={styles.cardSpacing}>
            <Text style={styles.errorText}>{errorMessage}</Text>
          </GlassCard>
        ) : records.length === 0 ? (
          <GlassCard style={styles.cardSpacing}>
            <Text style={styles.errorText}>尚未收到感測器資料</Text>
          </GlassCard>
        ) : (
          <>
            <Text style={styles.sectionLabel}>走勢圖指標</Text>
            <View style={styles.selectorRow}>
              {SELECTABLE_METRICS.map((metric) => {
                const active = metric.key === chartKey;
                return (
                  <TouchableOpacity
                    key={metric.key}
                    style={[
                      styles.selectorPill,
                      active && { backgroundColor: metric.color, borderColor: metric.color },
                    ]}
                    onPress={() => setChartKey(metric.key)}
                    activeOpacity={0.85}
                  >
                    <Text style={[styles.selectorText, active && styles.selectorTextActive]}>
                      {metric.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Animated.View entering={FadeInDown.delay(80).duration(400)}>
              <GlassCard style={styles.cardSpacing}>
                <Text style={styles.cardTitle}>{chartMetric.label}走勢</Text>
                <Text style={styles.cardHint}>過去 {chartData.length} 筆資料</Text>
                <TrendChart data={chartData} unit={chartMetric.unit} color={chartMetric.color} />
              </GlassCard>
            </Animated.View>

            <GlassCard style={styles.cardSpacing}>
              <View style={styles.recordsHeader}>
                <Text style={styles.cardTitle}>歷史紀錄</Text>
                <View style={styles.toggleRow}>
                  <Text style={styles.toggleLabel}>只顯示異常</Text>
                  <Switch
                    value={showOnlyAbnormal}
                    onValueChange={setShowOnlyAbnormal}
                    trackColor={{ false: 'rgba(255,255,255,0.25)', true: '#F87171' }}
                    thumbColor="#FFFFFF"
                  />
                </View>
              </View>

              {tableRows.length === 0 ? (
                <Text style={styles.emptyFilterText}>
                  {showOnlyAbnormal ? '這段時間沒有異常紀錄，狀況良好 🎉' : '尚無資料'}
                </Text>
              ) : (
                <HistoryTable rows={tableRows} />
              )}
            </GlassCard>
          </>
        )}

        <TouchableOpacity activeOpacity={0.85} onPress={() => router.push('/report')} style={styles.cardSpacing}>
          <GlassCard>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>水質報表</Text>
              <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.7)" style={styles.reportChevron} />
            </View>
            <Text style={styles.cardHint}>查看異常事件整理與摘要統計，可依時間範圍篩選</Text>
          </GlassCard>
        </TouchableOpacity>

        <TouchableOpacity activeOpacity={0.85} onPress={() => router.push('/forecast')}>
          <GlassCard>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>AI 水質預測</Text>
              <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.7)" style={styles.reportChevron} />
            </View>
            <Text style={styles.cardHint}>根據歷史資料預測未來水質變化趨勢</Text>
          </GlassCard>
        </TouchableOpacity>
      </ScrollView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 70,
    paddingBottom: 140,
  },
  title: {
    fontSize: 28,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  subtitle: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.75)',
    marginTop: 4,
    marginBottom: 24,
  },
  loading: {
    marginTop: 40,
  },
  errorText: {
    color: '#FFFFFF',
    fontSize: 14,
    textAlign: 'center',
  },
  sectionLabel: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.7)',
    marginBottom: 8,
  },
  selectorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 16,
  },
  selectorPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    marginRight: 8,
    marginBottom: 8,
  },
  selectorText: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.85)',
    fontWeight: '600',
  },
  selectorTextActive: {
    color: '#1E3A8A',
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
  cardHint: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.75)',
    marginBottom: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  reportChevron: {
    marginLeft: 'auto',
  },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  recordsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  toggleLabel: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.8)',
    marginRight: 8,
  },
  emptyFilterText: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.75)',
    textAlign: 'center',
    paddingVertical: 12,
  },
});