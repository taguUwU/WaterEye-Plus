import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Polyline, Circle, Line } from 'react-native-svg';

const CHART_WIDTH = 100;
const CHART_HEIGHT = 100;
const PADDING_Y = 14;
const PADDING_X = 4;

function normalizeToPercent(data) {
  const max = Math.max(...data);
  const min = Math.max(...data) === Math.min(...data) ? Math.min(...data) - 1 : Math.min(...data);
  const range = max - min || 1;
  return data.map((v) => ((v - min) / range) * 100);
}

export default function MultiTrendChart({ series = [], height = 200 }) {
  const validSeries = series.filter((s) => s.data && s.data.length >= 2);

  if (validSeries.length === 0) {
    return (
      <View style={[styles.empty, { height }]}>
        <Text style={styles.emptyText}>資料筆數不足，無法顯示趨勢圖</Text>
      </View>
    );
  }

  const usableHeight = CHART_HEIGHT - PADDING_Y * 2;
  const usableWidth = CHART_WIDTH - PADDING_X * 2;
  const gridRatios = [1, 0.75, 0.5, 0.25, 0];

  return (
    <View style={[styles.chartWrapper, { height }]}>
      <View style={styles.axisColumn}>
        <Text style={styles.axisLabel}>相對高</Text>
        <Text style={styles.axisLabel}>相對低</Text>
      </View>
      <View style={styles.plotArea}>
        <Svg width="100%" height="100%" viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} preserveAspectRatio="none">
          {gridRatios.map((ratio) => {
            const y = PADDING_Y + usableHeight * (1 - ratio);
            return (
              <Line
                key={ratio}
                x1="0"
                y1={y}
                x2={CHART_WIDTH}
                y2={y}
                stroke="rgba(255,255,255,0.15)"
                strokeWidth="0.4"
                strokeDasharray="2,2"
              />
            );
          })}

          {validSeries.map((s) => {
            const normalized = normalizeToPercent(s.data);
            const points = normalized.map((value, index) => {
              const x =
                PADDING_X +
                (normalized.length === 1
                  ? usableWidth / 2
                  : (index / (normalized.length - 1)) * usableWidth);
              const y = PADDING_Y + usableHeight - (value / 100) * usableHeight;
              return { x, y };
            });
            const pointsStr = points.map((p) => `${p.x},${p.y}`).join(' ');

            return (
              <React.Fragment key={s.key}>
                <Polyline
                  points={pointsStr}
                  fill="none"
                  stroke={s.color}
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {points.map((p, index) => (
                  <Circle
                    key={index}
                    cx={p.x}
                    cy={p.y}
                    r="2"
                    fill="#FFFFFF"
                    stroke={s.color}
                    strokeWidth="1.3"
                  />
                ))}
              </React.Fragment>
            );
          })}
        </Svg>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chartWrapper: {
    flexDirection: 'row',
  },
  axisColumn: {
    justifyContent: 'space-between',
    paddingRight: 6,
    paddingVertical: 2,
  },
  axisLabel: {
    fontSize: 10,
    color: 'rgba(255,255,255,0.5)',
  },
  plotArea: {
    flex: 1,
  },
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 13,
  },
});