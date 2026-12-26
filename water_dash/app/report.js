import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import GlassCard from '../components/GlassCard';
import TrendChart from '../components/TrendChart';
import RangeIndicator from '../components/RangeIndicator';
import WaterLoader from '../components/WaterLoader';
import { gradients } from '../constants/theme';
import { useReportData } from '../hooks/useReportData';
import { buildAnomalyEvents, buildReportSummary } from '../utils/reportBuilder';
import { formatRecordTime } from '../utils/formatTime';
import { calculateMetricStats, getScoreStatus, isWithinRange } from '../utils/waterQuality';
import { METRICS } from '../constants/metrics';
const RANGE_OPTIONS = [
  { label: '今天', days: 1 },
  { label: '近 7 天', days: 7 },
  { label: '近 30 天', days: 30 },
];

const STATUS_LEVELS = [
  { level: 'good', label: '良好', color: '#34D399' },
  { level: 'medium', label: '普通', color: '#FBBF24' },
  { level: 'bad', label: '需要注意', color: '#F87171' },
];

function buildStatusDistribution(records) {
  if (!records || records.length === 0) {
    return STATUS_LEVELS.map((s) => ({ ...s, percent: 0 }));
  }
  const counts = { good: 0, medium: 0, bad: 0 };
  records.forEach((record) => {
    const level = getScoreStatus(record.score).level;
    counts[level] += 1;
  });
  return STATUS_LEVELS.map((s) => ({ ...s, percent: (counts[s.level] / records.length) * 100 }));
}

function formatDuration(startTime, endTime, count) {
  if (count <= 1 || !startTime || !endTime) {
    return '單次讀數';
  }
  const start = new Date(startTime);
  const end = new Date(endTime);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `共 ${count} 筆讀數`;
  }
  const minutes = Math.round((end.getTime() - start.getTime()) / 60000);
  if (minutes < 1) return '共 ' + count + ' 筆讀數';
  return `持續約 ${minutes} 分鐘・共 ${count} 筆讀數`;
}

export default function ReportScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [rangeDays, setRangeDays] = useState(7);
  const [tabKey, setTabKey] = useState(METRICS[0].key);
  const { records, loading, errorMessage, reload } = useReportData(rangeDays);

  const summary = buildReportSummary(records);
  const events = buildAnomalyEvents(records);
  const scoreTrend = records.map((r) => r.score).filter((v) => typeof v === 'number');
  const statusDistribution = buildStatusDistribution(records);
  const latest = records[records.length - 1];
  const tabMetric = METRICS.find((m) => m.key === tabKey) || METRICS[0];
  const tabValue = latest ? latest[tabMetric.key] : undefined;
  const tabNormal = typeof tabValue === 'number' ? isWithinRange(tabValue, tabMetric.range) : true;

  return (
    <LinearGradient colors={gradients.background} style={styles.flex}>
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.title}>水質報表</Text>
        <TouchableOpacity style={styles.backButton} onPress={reload}>
          <Ionicons name="refresh" size={20} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      {/* 日期範圍選單放在 ScrollView 外面，滑動內容時保持固定，
          不用滑回頂部才能切換範圍 */}
      <View style={styles.selectorRow}>
        {RANGE_OPTIONS.map((option) => {
          const active = option.days === rangeDays;
          return (
            <TouchableOpacity
              key={option.days}
              style={[styles.selectorPill, active && styles.selectorPillActive]}
              onPress={() => setRangeDays(option.days)}
              activeOpacity={0.85}
            >
              <Text style={[styles.selectorText, active && styles.selectorTextActive]}>
                {option.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {loading ? (
          <View style={styles.loading}>
            <WaterLoader size={40} />
          </View>
        ) : errorMessage ? (
          <GlassCard style={styles.cardSpacing}>
            <Text style={styles.errorText}>{errorMessage}</Text>
          </GlassCard>
        ) : (
          <>
            {latest ? (
              <Animated.View entering={FadeInDown.duration(400)}>
              <GlassCard style={styles.cardSpacing}>
                <Text style={styles.cardTitle}>目前數值</Text>
                <View style={styles.tabRow}>
                  {METRICS.map((metric) => {
                    const active = metric.key === tabKey;
                    return (
                      <TouchableOpacity
                        key={metric.key}
                        style={[styles.tab, active && { backgroundColor: metric.color, borderColor: metric.color }]}
                        onPress={() => setTabKey(metric.key)}
                        activeOpacity={0.85}
                      >
                        <Ionicons
                          name={metric.icon}
                          size={14}
                          color={active ? '#1E3A8A' : 'rgba(255,255,255,0.75)'}
                        />
                        <Text style={[styles.tabText, active && styles.tabTextActive]}>{metric.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.tabValue}>
                  {tabValue !== undefined ? tabValue : '—'}
                  <Text style={styles.tabUnit}> {tabMetric.unit}</Text>
                </Text>
                <View style={[styles.tabStatusPill, tabNormal ? styles.tabStatusNormal : styles.tabStatusWarn]}>
                  <Text style={styles.tabStatusText}>{tabNormal ? '正常' : '需要注意'}</Text>
                </View>

                <RangeIndicator
                  value={tabValue}
                  min={tabMetric.range.min}
                  max={tabMetric.range.max}
                  unit={tabMetric.unit}
                  variant={tabMetric.variant || 'range'}
                />
              </GlassCard>
              </Animated.View>
            ) : null}

            <Animated.View entering={FadeInDown.delay(60).duration(400)}>
              <GlassCard style={styles.cardSpacing}>
                <Text style={styles.cardTitle}>水質分數走勢</Text>
                <Text style={styles.cardHint}>這段時間共 {scoreTrend.length} 筆分數紀錄</Text>
                <TrendChart data={scoreTrend} unit="" color="#C084FC" height={140} />
              </GlassCard>
            </Animated.View>

            <GlassCard style={styles.cardSpacing}>
              <Text style={styles.cardTitle}>摘要</Text>
              <View style={styles.summaryGrid}>
                <View style={styles.summaryGridItem}>
                  <Text style={styles.summaryValue}>{summary.total}</Text>
                  <Text style={styles.summaryLabel}>總筆數</Text>
                </View>
                <View style={styles.summaryGridItem}>
                  <Text style={styles.summaryValue}>{summary.avgScore.toFixed(0)}</Text>
                  <Text style={styles.summaryLabel}>平均分數</Text>
                </View>
                <View style={styles.summaryGridItem}>
                  <Text style={[styles.summaryValue, summary.abnormalCount > 0 && styles.summaryValueWarn]}>
                    {summary.abnormalCount}
                  </Text>
                  <Text style={styles.summaryLabel}>異常筆數</Text>
                </View>
                <View style={styles.summaryGridItem}>
                  <Text style={[styles.summaryValue, summary.abnormalRate > 0 && styles.summaryValueWarn]}>
                    {summary.abnormalRate.toFixed(0)}%
                  </Text>
                  <Text style={styles.summaryLabel}>異常比例</Text>
                </View>
              </View>

              {summary.bestReading && summary.worstReading ? (
                <View style={styles.highlightSection}>
                  <View style={styles.highlightRow}>
                    <Ionicons name="arrow-up-circle" size={18} color="#34D399" />
                    <Text style={styles.highlightText}>
                      最佳讀數 {Math.round(summary.bestReading.score)} 分・
                      {formatRecordTime(summary.bestReading.time, '—')}
                    </Text>
                  </View>
                  <View style={styles.highlightRow}>
                    <Ionicons name="arrow-down-circle" size={18} color="#F87171" />
                    <Text style={styles.highlightText}>
                      最差讀數 {Math.round(summary.worstReading.score)} 分・
                      {formatRecordTime(summary.worstReading.time, '—')}
                    </Text>
                  </View>
                </View>
              ) : null}

              {summary.topMetric ? (
                <Text style={styles.topMetricText}>
                  這段時間最常出問題的指標：<Text style={styles.topMetricHighlight}>{summary.topMetric.label}</Text>
                </Text>
              ) : summary.total > 0 ? (
                <Text style={styles.topMetricText}>這段時間所有指標都在正常範圍內，狀況良好 🎉</Text>
              ) : null}

              {summary.timeRange ? (
                <Text style={styles.rangeText}>
                  資料範圍：{formatRecordTime(summary.timeRange.start, '—')} ~{' '}
                  {formatRecordTime(summary.timeRange.end, '—')}
                </Text>
              ) : null}
            </GlassCard>

            {summary.total > 0 ? (
              <GlassCard style={styles.cardSpacing}>
                <Text style={styles.cardTitle}>狀態分布</Text>
                {statusDistribution.map((item) => (
                  <View key={item.level} style={styles.distributionRow}>
                    <View style={styles.distributionHeader}>
                      <Text style={styles.distributionLabel}>{item.label}</Text>
                      <Text style={styles.distributionPercent}>{item.percent.toFixed(0)}%</Text>
                    </View>
                    <View style={styles.distributionTrack}>
                      <View
                        style={[
                          styles.distributionFill,
                          { width: `${item.percent}%`, backgroundColor: item.color },
                        ]}
                      />
                    </View>
                  </View>
                ))}
              </GlassCard>
            ) : null}

            {summary.total > 0 ? (
              <GlassCard>
                <Text style={styles.cardTitle}>各指標統計</Text>
                {METRICS.map((metric, index) => {
                  const stats = calculateMetricStats(records, metric.key);
                  const hasAbnormal =
                    !isWithinRange(stats.min, metric.range) || !isWithinRange(stats.max, metric.range);
                  return (
                    <View
                      key={metric.key}
                      style={[
                        styles.metricStatBlock,
                        index === METRICS.length - 1 && styles.metricStatBlockLast,
                      ]}
                    >
                      <View style={styles.metricStatHeader}>
                        <Ionicons name={metric.icon} size={16} color={metric.color} />
                        <Text style={styles.metricStatTitle}>{metric.label}</Text>
                        {hasAbnormal ? (
                          <View style={styles.metricStatBadge}>
                            <Text style={styles.metricStatBadgeText}>有異常</Text>
                          </View>
                        ) : null}
                      </View>
                      <View style={styles.metricStatColumns}>
                        <View style={styles.metricStatCol}>
                          <Text style={styles.metricStatNum}>
                            {stats.min.toFixed(1)}
                            <Text style={styles.metricStatUnit}>{metric.unit}</Text>
                          </Text>
                          <Text style={styles.metricStatColLabel}>最低</Text>
                        </View>
                        <View style={styles.metricStatDivider} />
                        <View style={styles.metricStatCol}>
                          <Text style={styles.metricStatNum}>
                            {stats.avg.toFixed(1)}
                            <Text style={styles.metricStatUnit}>{metric.unit}</Text>
                          </Text>
                          <Text style={styles.metricStatColLabel}>平均</Text>
                        </View>
                        <View style={styles.metricStatDivider} />
                        <View style={styles.metricStatCol}>
                          <Text style={styles.metricStatNum}>
                            {stats.max.toFixed(1)}
                            <Text style={styles.metricStatUnit}>{metric.unit}</Text>
                          </Text>
                          <Text style={styles.metricStatColLabel}>最高</Text>
                        </View>
                      </View>
                    </View>
                  );
                })}
              </GlassCard>
            ) : null}

            <GlassCard>
              <Text style={styles.cardTitle}>異常事件</Text>
              {events.length === 0 ? (
                <Text style={styles.emptyText}>
                  {summary.total === 0 ? '這段時間還沒有任何資料' : '這段時間沒有偵測到異常事件 🎉'}
                </Text>
              ) : (
                events.map((event) => (
                  <View key={event.key} style={styles.eventRow}>
                    <View style={styles.eventIconBadge}>
                      <Ionicons name="warning" size={16} color="#F87171" />
                    </View>
                    <View style={styles.eventContent}>
                      <Text style={styles.eventTime}>
                        {formatRecordTime(event.startTime, '—')}
                        {event.count > 1 ? ` ~ ${formatRecordTime(event.endTime, '—')}` : ''}
                      </Text>
                      <Text style={styles.eventDuration}>
                        {formatDuration(event.startTime, event.endTime, event.count)}
                      </Text>
                      <View style={styles.eventMetricsRow}>
                        {event.metrics.map((metricLabel) => (
                          <View key={metricLabel} style={styles.eventMetricChip}>
                            <Text style={styles.eventMetricText}>{metricLabel}</Text>
                          </View>
                        ))}
                      </View>
                    </View>
                  </View>
                ))
              )}
            </GlassCard>
          </>
        )}
      </ScrollView>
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
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 60,
    paddingBottom: 16,
  },
  backButton: {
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
    paddingTop: 4,
    paddingBottom: 60,
  },
  selectorRow: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    paddingBottom: 14,
  },
  selectorPill: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    marginRight: 8,
  },
  selectorPillActive: {
    backgroundColor: '#FFFFFF',
    borderColor: '#FFFFFF',
  },
  selectorText: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.85)',
    fontWeight: '600',
  },
  selectorTextActive: {
    color: '#1E3A8A',
  },
  loading: {
    marginTop: 40,
  },
  tabRow: {
    flexDirection: 'row',
    marginBottom: 16,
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
  tabText: {
    fontSize: 11,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.75)',
    marginLeft: 4,
  },
  tabTextActive: {
    color: '#1E3A8A',
  },
  tabValue: {
    fontSize: 32,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  tabUnit: {
    fontSize: 14,
    fontWeight: '400',
    color: 'rgba(255,255,255,0.75)',
  },
  tabStatusPill: {
    alignSelf: 'flex-start',
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 4,
    marginTop: 8,
    marginBottom: 16,
  },
  tabStatusNormal: {
    backgroundColor: 'rgba(52,211,153,0.25)',
  },
  tabStatusWarn: {
    backgroundColor: 'rgba(248,113,113,0.25)',
  },
  tabStatusText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  errorText: {
    color: '#FFFFFF',
    fontSize: 14,
    textAlign: 'center',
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
  summaryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 4,
  },
  summaryGridItem: {
    width: '50%',
    alignItems: 'center',
    marginBottom: 14,
  },
  summaryValue: {
    fontSize: 22,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  summaryValueWarn: {
    color: '#F87171',
  },
  summaryLabel: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.7)',
    marginTop: 4,
  },
  highlightSection: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.15)',
    paddingTop: 12,
    marginBottom: 10,
  },
  highlightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  highlightText: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.9)',
    marginLeft: 8,
  },
  rangeText: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.55)',
    marginTop: 6,
  },
  topMetricText: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.85)',
    textAlign: 'center',
  },
  topMetricHighlight: {
    fontWeight: '700',
    color: '#FBBF24',
  },
  emptyText: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.75)',
    textAlign: 'center',
    paddingVertical: 8,
  },
  eventRow: {
    flexDirection: 'row',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.15)',
  },
  eventIconBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(248,113,113,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  eventContent: {
    flex: 1,
  },
  eventTime: {
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  eventDuration: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.65)',
    marginTop: 2,
  },
  eventMetricsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 6,
  },
  eventMetricChip: {
    backgroundColor: 'rgba(248,113,113,0.18)',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginRight: 6,
    marginBottom: 4,
  },
  eventMetricText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#FCA5A5',
  },
  distributionRow: {
    marginBottom: 14,
  },
  distributionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  distributionLabel: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.85)',
  },
  distributionPercent: {
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  distributionTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.15)',
    overflow: 'hidden',
  },
  distributionFill: {
    height: '100%',
    borderRadius: 4,
  },
  metricStatBlock: {
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.15)',
  },
  metricStatBlockLast: {
    borderBottomWidth: 0,
    paddingBottom: 0,
  },
  metricStatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  metricStatTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
    marginLeft: 6,
  },
  metricStatBadge: {
    marginLeft: 8,
    backgroundColor: 'rgba(248,113,113,0.2)',
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  metricStatBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FCA5A5',
  },
  metricStatColumns: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metricStatCol: {
    flex: 1,
    alignItems: 'center',
  },
  metricStatDivider: {
    width: 1,
    height: 28,
    backgroundColor: 'rgba(255,255,255,0.15)',
  },
  metricStatNum: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  metricStatUnit: {
    fontSize: 11,
    fontWeight: '400',
    color: 'rgba(255,255,255,0.6)',
  },
  metricStatColLabel: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.6)',
    marginTop: 3,
  },
});