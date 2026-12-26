import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import GlassCard from '../components/GlassCard';
import ForecastChart from '../components/ForecastChart';
import WaterLoader from '../components/WaterLoader';
import { gradients, colors } from '../constants/theme';
import { METRICS } from '../constants/metrics';
import { useForecast } from '../hooks/useForecast';
import { useRealtimeHistory } from '../hooks/useRealtimeHistory';
import { getScoreStatus, getSuggestion, isWithinRange } from '../utils/waterQuality';
import { requestNotificationPermission, sendWaterQualityAlert } from '../utils/notifications';

const SCORE_METRIC = { key: 'score', label: '水質分數', icon: 'sparkles-outline', unit: '', color: '#C084FC' };
const SELECTABLE_METRICS = [SCORE_METRIC, ...METRICS];
const HISTORY_WINDOW = 18; // 圖表左半段顯示的過去筆數

// 對應後端 /predict-trend 回傳的 eval 物件裡用的欄位名稱（大寫開頭）
const EVAL_KEY_MAP = { score: 'Score', ph: 'PH', temperature: 'Temperature', do: 'DO', ec: 'EC' };
const CONFIDENCE_COLORS = {
  high: colors.statusGood,
  medium: colors.statusMedium,
  low: colors.statusBad,
  unknown: 'rgba(255,255,255,0.3)',
};
const CONFIDENCE_LABELS = {
  high: '這項指標的長期預測相對穩定',
  medium: '這項指標的長期預測準確度普通，僅供參考',
  low: '這項指標波動較大，時間拉長後預測較不確定',
  unknown: '',
};

function getConfidenceLevel(forecast, metricKey) {
  const evalKey = EVAL_KEY_MAP[metricKey];
  const r2 = forecast?.eval?.recursive_1h?.[evalKey]?.r2;
  if (typeof r2 !== 'number') return 'unknown';
  if (r2 >= 0.6) return 'high';
  if (r2 >= 0) return 'medium';
  return 'low';
}

function formatMinutes(minutes) {
  if (minutes < 60) return `${minutes} 分鐘後`;
  const hours = minutes / 60;
  return Number.isInteger(hours) ? `${hours} 小時後` : `${minutes} 分鐘後`;
}

function formatValue(value, metricKey) {
  if (typeof value !== 'number') return '—';
  if (metricKey === 'ec' || metricKey === 'score') return Math.round(value).toString();
  if (metricKey === 'ph') return value.toFixed(2);
  return value.toFixed(1);
}

// 趨勢箭頭：只表示「數值往上或往下」，不對好壞做判斷（不同指標往上往下代表的意義不同）
function trendIconName(fromValue, toValue) {
  if (typeof fromValue !== 'number' || typeof toValue !== 'number') return null;
  const diff = toValue - fromValue;
  const threshold = Math.abs(fromValue) * 0.005 || 0.01;
  if (Math.abs(diff) < threshold) return 'remove-outline';
  return diff > 0 ? 'trending-up-outline' : 'trending-down-outline';
}

export default function ForecastScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [metricKey, setMetricKey] = useState('score');

  const { records } = useRealtimeHistory({ limitCount: HISTORY_WINDOW });
  const { forecast, loading, errorMessage, insufficientData, reload } = useForecast();
  const lastAlertSignatureRef = useRef(null);

  const metric = SELECTABLE_METRICS.find((m) => m.key === metricKey) || SCORE_METRIC;

  const handleSelectMetric = (key) => {
    Haptics.selectionAsync().catch(() => {});
    setMetricKey(key);
  };

  const historyValues = useMemo(
    () => records.map((r) => r[metric.key]).filter((v) => typeof v === 'number'),
    [records, metric.key]
  );

  const forecastSteps = useMemo(() => {
    if (!forecast?.forecast) return [];
    return forecast.forecast.map((step) => ({
      value: step[metric.key],
      mae: step.mae?.[metric.key],
    }));
  }, [forecast, metric.key]);

  const horizonMinutes = forecast ? forecast.step_minutes * forecast.horizon_steps : 60;
  const halfSteps = forecast ? Math.round(forecast.horizon_steps / 2) : 6;
  const midStep = forecast?.forecast?.[halfSteps - 1];
  const lastStep = forecast?.forecast?.[forecast.forecast.length - 1];
  const lastActual = historyValues[historyValues.length - 1];

  const scoreStatusNow = typeof lastActual === 'number' && metric.key === 'score' ? getScoreStatus(lastActual) : null;
  const scoreStatusFuture =
    metric.key === 'score' && lastStep ? getScoreStatus(lastStep.score) : null;

  const confidenceLevel = getConfidenceLevel(forecast, metric.key);
  const midTrendIcon = midStep ? trendIconName(lastActual, midStep[metric.key]) : null;
  const futureTrendIcon = lastStep ? trendIconName(lastActual, lastStep[metric.key]) : null;

  // 預測「即將由正常轉為異常」時主動推播提醒一次；已經異常中或還沒有變化就不打擾使用者
  useEffect(() => {
    if (!forecast?.forecast || records.length === 0) return;

    const latest = records[records.length - 1];
    const currentlyBad = getSuggestion(latest).level !== 'good';
    if (currentlyBad) {
      lastAlertSignatureRef.current = null;
      return;
    }

    const badMetrics = METRICS.filter((m) =>
      forecast.forecast.some((step) => !isWithinRange(step[m.key], m.range))
    ).map((m) => m.label);
    const signature = [...badMetrics].sort().join(',');

    if (!signature) {
      lastAlertSignatureRef.current = null;
      return;
    }
    if (signature === lastAlertSignatureRef.current) return;
    lastAlertSignatureRef.current = signature;

    const minutesLabel = formatMinutes(forecast.step_minutes * forecast.horizon_steps);
    requestNotificationPermission().then((granted) => {
      if (granted) {
        sendWaterQualityAlert('AI 預測水質即將異常', `${badMetrics.join('、')}預測在${minutesLabel}可能超出正常範圍，建議留意。`);
      }
    });
  }, [forecast, records]);

  return (
    <LinearGradient colors={gradients.background} style={styles.flex}>
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <TouchableOpacity style={styles.iconButton} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.title}>AI 水質預測</Text>
        <TouchableOpacity style={styles.iconButton} onPress={reload}>
          <Ionicons name="refresh" size={20} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {loading ? (
          <View style={styles.loading}>
            <WaterLoader size={40} />
          </View>
        ) : forecast ? (
          <>
            {errorMessage ? (
              <GlassCard style={styles.cardSpacing}>
                <View style={styles.staleRow}>
                  <Ionicons name="time-outline" size={16} color="rgba(255,255,255,0.75)" />
                  <Text style={styles.staleText}>
                    {insufficientData
                      ? '目前有效資料不足以更新預測，顯示的是上一次成功的預測結果'
                      : '暫時無法取得最新預測，顯示的是上一次成功的預測結果'}
                  </Text>
                </View>
              </GlassCard>
            ) : null}

            <Animated.View entering={FadeInDown.duration(400)}>
              <GlassCard style={styles.cardSpacing}>
                <View style={styles.tabRow}>
                  {SELECTABLE_METRICS.map((m) => {
                    const active = m.key === metricKey;
                    const mConfidence = getConfidenceLevel(forecast, m.key);
                    return (
                      <TouchableOpacity
                        key={m.key}
                        style={[styles.tab, active && { backgroundColor: m.color, borderColor: m.color }]}
                        onPress={() => handleSelectMetric(m.key)}
                        activeOpacity={0.85}
                      >
                        <Text style={[styles.tabText, active && styles.tabTextActive]}>{m.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.cardHint}>
                  過去 {historyValues.length} 筆實際資料・預測未來 {formatMinutes(horizonMinutes)}
                  {CONFIDENCE_LABELS[confidenceLevel] ? `・${CONFIDENCE_LABELS[confidenceLevel]}` : ''}
                </Text>

                <ForecastChart
                  historyValues={historyValues}
                  forecastSteps={forecastSteps}
                  unit={metric.unit}
                  color={metric.color}
                  forecastColor={colors.accent}
                  height={200}
                  futureLabel={formatMinutes(horizonMinutes)}
                />

                <View style={styles.legendRow}>
                  <View style={styles.legendItem}>
                    <View style={[styles.legendDot, { backgroundColor: metric.color }]} />
                    <Text style={styles.legendText}>過去實際值</Text>
                  </View>
                  <View style={styles.legendItem}>
                    <View style={[styles.legendDash, { backgroundColor: colors.accent }]} />
                    <Text style={styles.legendText}>AI 預測值</Text>
                  </View>
                  <View style={styles.legendItem}>
                    <View style={[styles.legendBand, { backgroundColor: colors.accentSoft }]} />
                    <Text style={styles.legendText}>可能範圍</Text>
                  </View>
                </View>
              </GlassCard>
            </Animated.View>

            <Animated.View entering={FadeInDown.delay(60).duration(400)}>
              <GlassCard style={styles.cardSpacing}>
                <Text style={styles.cardTitle}>預測數值</Text>
                <View style={styles.predictRow}>
                  <View style={styles.predictCol}>
                    <Text style={styles.predictLabel}>現在</Text>
                    <Text style={styles.predictValue}>
                      {formatValue(lastActual, metric.key)}
                      <Text style={styles.predictUnit}> {metric.unit}</Text>
                    </Text>
                    {scoreStatusNow ? (
                      <Text style={[styles.predictStatus, statusColorStyle(scoreStatusNow.level)]}>
                        {scoreStatusNow.label}
                      </Text>
                    ) : null}
                  </View>
                  <Ionicons name="arrow-forward" size={16} color="rgba(255,255,255,0.4)" />
                  <View style={styles.predictCol}>
                    <Text style={styles.predictLabel}>
                      {midStep ? formatMinutes(forecast.step_minutes * halfSteps) : '—'}
                    </Text>
                    <View style={styles.predictValueRow}>
                      <Text style={styles.predictValue}>
                        {midStep ? formatValue(midStep[metric.key], metric.key) : '—'}
                        <Text style={styles.predictUnit}> {metric.unit}</Text>
                      </Text>
                      {midTrendIcon ? (
                        <Ionicons name={midTrendIcon} size={13} color="rgba(255,255,255,0.6)" style={styles.trendIcon} />
                      ) : null}
                    </View>
                  </View>
                  <Ionicons name="arrow-forward" size={16} color="rgba(255,255,255,0.4)" />
                  <View style={styles.predictCol}>
                    <Text style={styles.predictLabel}>{formatMinutes(horizonMinutes)}</Text>
                    <View style={styles.predictValueRow}>
                      <Text style={styles.predictValue}>
                        {lastStep ? formatValue(lastStep[metric.key], metric.key) : '—'}
                        <Text style={styles.predictUnit}> {metric.unit}</Text>
                      </Text>
                      {futureTrendIcon ? (
                        <Ionicons name={futureTrendIcon} size={13} color="rgba(255,255,255,0.6)" style={styles.trendIcon} />
                      ) : null}
                    </View>
                    {scoreStatusFuture ? (
                      <Text style={[styles.predictStatus, statusColorStyle(scoreStatusFuture.level)]}>
                        {scoreStatusFuture.label}
                      </Text>
                    ) : null}
                  </View>
                </View>
              </GlassCard>
            </Animated.View>

          </>
        ) : insufficientData ? (
          <GlassCard style={styles.cardSpacing}>
            <Ionicons name="hourglass-outline" size={22} color="rgba(255,255,255,0.75)" />
            <Text style={styles.infoTitle}>還在累積資料中</Text>
            <Text style={styles.infoText}>
              {errorMessage || '感測器資料還不夠多，持續收集一段時間後就能開始預測未來水質趨勢。'}
            </Text>
          </GlassCard>
        ) : errorMessage ? (
          <GlassCard style={styles.cardSpacing}>
            <Text style={styles.errorText}>{errorMessage}</Text>
          </GlassCard>
        ) : null}
      </ScrollView>
    </LinearGradient>
  );
}

function statusColorStyle(level) {
  if (level === 'good') return { color: colors.statusGood };
  if (level === 'medium') return { color: colors.statusMedium };
  return { color: colors.statusBad };
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 16,
  },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 60,
  },
  loading: {
    marginTop: 40,
  },
  errorText: {
    color: '#FFFFFF',
    fontSize: 14,
    textAlign: 'center',
  },
  infoTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
    marginTop: 8,
    marginBottom: 4,
  },
  infoText: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.75)',
    lineHeight: 19,
  },
  staleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  staleText: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.8)',
    marginLeft: 8,
    flex: 1,
    lineHeight: 17,
  },
  cardSpacing: {
    marginBottom: 16,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 14,
  },
  cardHint: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.65)',
    marginBottom: 12,
  },
  tabRow: {
    flexDirection: 'row',
    marginBottom: 14,
  },
  tab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    marginRight: 6,
  },
  tabIconWrap: {
    position: 'relative',
  },
  confidenceDot: {
    position: 'absolute',
    top: -3,
    right: -4,
    width: 6,
    height: 6,
    borderRadius: 3,
    borderWidth: 1,
    borderColor: 'rgba(30,58,138,0.6)',
  },
  tabText: {
    fontSize: 11,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.75)',
    marginLeft: 4,
  },
  tabTextActive: {
    color: '#1E3A8A',
  },
  legendRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: 16,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 8,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 5,
  },
  legendDash: {
    width: 12,
    height: 2,
    borderRadius: 1,
    marginRight: 5,
  },
  legendBand: {
    width: 12,
    height: 8,
    borderRadius: 2,
    marginRight: 5,
  },
  legendText: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.7)',
  },
  predictRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  predictCol: {
    flex: 1,
    alignItems: 'center',
  },
  predictLabel: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.65)',
    marginBottom: 6,
  },
  predictValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  trendIcon: {
    marginLeft: 3,
  },
  predictValue: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  predictUnit: {
    fontSize: 11,
    fontWeight: '400',
    color: 'rgba(255,255,255,0.6)',
  },
  predictStatus: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 4,
  },
  disclaimerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  disclaimerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.85)',
    marginLeft: 6,
  },
  disclaimerText: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.65)',
    lineHeight: 18,
  },
});
