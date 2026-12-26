import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { getPhNature, PH_NEUTRAL_RANGE } from '../utils/waterQuality';

function getRangeStatus(value, min, max) {
  if (typeof value !== 'number' || Number.isNaN(value)) return 'normal';
  if (value < min) return 'low';
  if (value > max) return 'high';
  return 'normal';
}

function getScoreStatusKey(value) {
  if (value >= 80) return 'good';
  if (value >= 60) return 'medium';
  return 'bad';
}

// variant="range": 有一個正常區間，太高太低都不好（例如水溫、溶氧、導電度）
// variant="score": 數值越高越好，只有一個由差到好的方向（例如水質分數）
// variant="ph":    顯示酸鹼性「酸性／中性／鹼性」；min / max 是合格範圍，寫在下方說明
export default function RangeIndicator({ value, min, max, unit = '', variant = 'range' }) {
  const isScore = variant === 'score';
  const isPh = variant === 'ph';

  const status = isScore
    ? getScoreStatusKey(value)
    : isPh
    ? getPhNature(value)?.key
    : getRangeStatus(value, min, max);

  const segments = isPh
    ? [
        { key: 'acidic', rangeLabel: `< ${PH_NEUTRAL_RANGE.min}`, wordLabel: '酸性', color: '#FB923C' },
        {
          key: 'neutral',
          rangeLabel: `${PH_NEUTRAL_RANGE.min} ~ ${PH_NEUTRAL_RANGE.max}`,
          wordLabel: '中性',
          color: '#34D399',
        },
        { key: 'alkaline', rangeLabel: `> ${PH_NEUTRAL_RANGE.max}`, wordLabel: '鹼性', color: '#818CF8' },
      ]
    : isScore
    ? [
        { key: 'bad', rangeLabel: '< 60', wordLabel: '需要注意', color: '#F87171' },
        { key: 'medium', rangeLabel: '60 ~ 79', wordLabel: '普通', color: '#FBBF24' },
        { key: 'good', rangeLabel: '≥ 80', wordLabel: '良好', color: '#34D399' },
      ]
    : [
        { key: 'low', rangeLabel: `< ${min}`, wordLabel: '偏低', color: '#38BDF8' },
        { key: 'normal', rangeLabel: `${min} ~ ${max}`, wordLabel: '正常', color: '#34D399' },
        { key: 'high', rangeLabel: `> ${max}`, wordLabel: '偏高', color: '#F87171' },
      ];

  return (
    <View style={styles.wrapper}>
      <View style={styles.row}>
        {segments.map((segment) => {
          const active = segment.key === status;
          return (
            <View key={segment.key} style={styles.segmentWrapper}>
              <View style={styles.pointerSlot}>
                {active ? <View style={styles.pointerTriangle} /> : null}
              </View>
              <Text style={styles.rangeLabel}>{segment.rangeLabel}</Text>
              <View
                style={[
                  styles.segmentBar,
                  { backgroundColor: segment.color },
                  !active && styles.segmentInactive,
                ]}
              >
                <Text style={styles.wordLabel}>{segment.wordLabel}</Text>
              </View>
            </View>
          );
        })}
      </View>
      <Text style={styles.currentValueText}>
        目前數值：{value}
        {unit}
      </Text>
      {isPh ? (
        <Text style={styles.noteText}>
          合格範圍 {min} ~ {max}（台灣地面水體甲類標準）；偏酸或偏鹼但在範圍內，仍算正常
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginTop: 2,
  },
  row: {
    flexDirection: 'row',
  },
  segmentWrapper: {
    flex: 1,
    marginHorizontal: 3,
  },
  pointerSlot: {
    height: 10,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  pointerTriangle: {
    width: 0,
    height: 0,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderTopWidth: 8,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: '#FFFFFF',
  },
  rangeLabel: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.75)',
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 6,
  },
  segmentBar: {
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentInactive: {
    opacity: 0.32,
  },
  wordLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  currentValueText: {
    marginTop: 16,
    fontSize: 13,
    color: 'rgba(255,255,255,0.75)',
  },
  noteText: {
    marginTop: 6,
    fontSize: 12,
    lineHeight: 18,
    color: 'rgba(255,255,255,0.55)',
  },
});