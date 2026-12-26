import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Path, Circle, Line, Defs, LinearGradient, Stop, Mask, Rect, G } from 'react-native-svg';
import Animated, { useSharedValue, useAnimatedProps, withTiming, Easing } from 'react-native-reanimated';
import { buildSmoothLinePath, buildSmoothAreaPath } from '../utils/smoothPath';

// 跟 TrendChart 一樣改成用「實際像素」畫（先 onLayout 量畫布大小），不再用 viewBox 0~100 拉伸：
// 拉伸會讓圓點變橢圓、線條粗細不一、超出畫布的曲線在 Android 被切掉，刻度文字也對不上格線。
const PAD_TOP = 14; // 像素
const PAD_BOTTOM = 22; // 底下要留位置給「現在」「1 小時後」那排文字
const PAD_X = 8;
const TICK_COUNT = 4;
const REVEAL_DURATION = 850;
const LABEL_LINE_HEIGHT = 14;

const AnimatedRect = Animated.createAnimatedComponent(Rect);

function formatTick(value) {
  if (Math.abs(value) >= 100) return Math.round(value).toString();
  return value.toFixed(1);
}

function formatValue(value, unit) {
  if (typeof value !== 'number') return '—';
  const text = Math.abs(value) >= 100 ? Math.round(value).toString() : value.toFixed(1);
  return `${text}${unit}`;
}

// historyValues: 過去實際數值（時間由舊到新，最後一筆是「現在」）
// forecastSteps: [{ value, mae }]（由近到遠，跟後端 /predict-trend 的 forecast 陣列順序一致）
// futureLabel: 顯示在圖表右側的文字，例如「1 小時後」
export default function ForecastChart({
  historyValues = [],
  forecastSteps = [],
  unit = '',
  color = '#93C5FD',
  forecastColor = '#F87171',
  height = 200,
  futureLabel = '',
}) {
  const [selectedKey, setSelectedKey] = useState(null);
  const [plotSize, setPlotSize] = useState({ width: 0, height: 0 });
  const revealWidth = useSharedValue(0);
  const W = plotSize.width;
  const H = plotSize.height;

  const hasHistory = historyValues.length >= 1;
  const hasForecast = forecastSteps.length >= 1;

  useEffect(() => {
    setSelectedKey(null);
    revealWidth.value = 0;
    revealWidth.value = withTiming(W, {
      duration: REVEAL_DURATION,
      easing: Easing.out(Easing.cubic),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyValues, forecastSteps, W]);

  const animatedMaskProps = useAnimatedProps(() => ({
    width: revealWidth.value,
  }));

  if (!hasHistory || !hasForecast) {
    return (
      <View style={[styles.empty, { height }]}>
        <Text style={styles.emptyText}>資料不足，無法顯示預測趨勢</Text>
      </View>
    );
  }

  const lastActual = historyValues[historyValues.length - 1];
  const dividerIndex = historyValues.length - 1;

  const historyPoints = historyValues.map((value, index) => ({ index, value }));
  // 預測線從「現在」這個實際值接續畫下去，視覺上連續、不斷開
  const forecastValuePoints = [
    { index: dividerIndex, value: lastActual, mae: 0 },
    ...forecastSteps.map((step, i) => ({
      index: dividerIndex + i + 1,
      value: step.value,
      mae: typeof step.mae === 'number' ? step.mae : 0,
    })),
  ];

  const maxIndex = dividerIndex + forecastSteps.length;

  const bandUpper = forecastValuePoints.map((p) => p.value + p.mae);
  const bandLower = forecastValuePoints.map((p) => p.value - p.mae);

  const allValues = [
    ...historyValues,
    ...forecastValuePoints.map((p) => p.value),
    ...bandUpper,
    ...bandLower,
  ];
  const max = Math.max(...allValues);
  const min = Math.min(...allValues);
  const range = max - min || 1;

  const usableHeight = Math.max(H - PAD_TOP - PAD_BOTTOM, 1);
  const usableWidth = Math.max(W - PAD_X * 2, 1);

  const toXY = (index, value) => ({
    x: PAD_X + (maxIndex === 0 ? usableWidth / 2 : (index / maxIndex) * usableWidth),
    y: PAD_TOP + usableHeight - ((value - min) / range) * usableHeight,
  });

  const historySvgPoints = historyPoints.map((p) => toXY(p.index, p.value));
  const forecastSvgPoints = forecastValuePoints.map((p) => toXY(p.index, p.value));
  const bandUpperPoints = forecastValuePoints.map((p, i) => toXY(p.index, bandUpper[i]));
  const bandLowerPoints = forecastValuePoints.map((p, i) => toXY(p.index, bandLower[i]));

  const historyLinePath = buildSmoothLinePath(historySvgPoints);
  const historyAreaPath = buildSmoothAreaPath(historySvgPoints, PAD_TOP + usableHeight);
  const forecastLinePath = buildSmoothLinePath(forecastSvgPoints);

  // 信賴區間帶：用直線連接上下邊界即可，重點是傳達「越往未來範圍越寬」，
  // 不需要跟主線一樣平滑
  const bandPath =
    bandUpperPoints.length >= 2
      ? `M${bandUpperPoints.map((p) => `${p.x},${p.y}`).join('L')}L${[...bandLowerPoints]
          .reverse()
          .map((p) => `${p.x},${p.y}`)
          .join('L')}Z`
      : '';

  const dividerX = toXY(dividerIndex, lastActual).x;

  const ticks = Array.from({ length: TICK_COUNT + 1 }, (_, i) => {
    const ratio = i / TICK_COUNT;
    return {
      value: max - ratio * range,
      y: PAD_TOP + usableHeight * ratio,
    };
  });
  const longestLabel = ticks.reduce((longest, t) => {
    const label = `${formatTick(t.value)}${unit}`;
    return label.length > longest.length ? label : longest;
  }, '');
  const ready = W > 0 && H > 0;

  // 可以點擊查看數值的點：過去實際值 + 未來預測值（不含預測線起頭那個重複的「現在」錨點）
  const tappablePoints = [
    ...historyPoints.map((p) => ({ ...p, kind: 'history', key: `h-${p.index}` })),
    ...forecastValuePoints.slice(1).map((p) => ({ ...p, kind: 'forecast', key: `f-${p.index}` })),
  ];
  const selectedPoint = tappablePoints.find((p) => p.key === selectedKey) || null;
  const selectedXY = selectedPoint ? toXY(selectedPoint.index, selectedPoint.value) : null;

  const handleSelect = (key) => {
    setSelectedKey((prev) => (prev === key ? null : key));
  };

  return (
    <View style={[styles.chartWrapper, { height }]}>
      <View style={styles.axisColumn}>
        {/* 看不見的最長刻度，只用來撐出刻度欄寬度；真正的刻度文字用絕對定位對齊格線 */}
        <Text style={[styles.axisLabel, styles.axisSizer]}>{longestLabel}</Text>
        {ready &&
          ticks.map((t, index) => (
            <Text
              key={index}
              style={[styles.axisLabel, styles.axisLabelAbs, { top: t.y - LABEL_LINE_HEIGHT / 2 }]}
              numberOfLines={1}
            >
              {formatTick(t.value)}
              {unit}
            </Text>
          ))}
      </View>
      <View
        style={styles.plotArea}
        onLayout={(e) => {
          const { width: w, height: h } = e.nativeEvent.layout;
          if (w !== plotSize.width || h !== plotSize.height) setPlotSize({ width: w, height: h });
        }}
      >
        {ready && (
        <Svg width={W} height={H}>
          <Defs>
            <LinearGradient id="forecastBand" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={forecastColor} stopOpacity="0.28" />
              <Stop offset="1" stopColor={forecastColor} stopOpacity="0.06" />
            </LinearGradient>
            <LinearGradient id="historyFill" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={color} stopOpacity="0.32" />
              <Stop offset="1" stopColor={color} stopOpacity="0" />
            </LinearGradient>
            <Mask id="revealMask">
              <AnimatedRect x="0" y="0" height={H} fill="#FFFFFF" animatedProps={animatedMaskProps} />
            </Mask>
          </Defs>

          {ticks.map((t, index) => (
            <Line
              key={index}
              x1={0}
              y1={t.y}
              x2={W}
              y2={t.y}
              stroke="rgba(255,255,255,0.15)"
              strokeWidth={1}
              strokeDasharray="4,4"
            />
          ))}

          {/* 由左到右畫出來的揭露動畫，套用在所有資料元素上 */}
          <G mask="url(#revealMask)">
            <Path d={historyAreaPath} fill="url(#historyFill)" stroke="none" />

            {/* 不確定範圍區域 */}
            {bandPath ? <Path d={bandPath} fill="url(#forecastBand)" stroke="none" /> : null}

            {/* 過去實際值 */}
            <Path d={historyLinePath} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />

            {/* 未來預測值（虛線） */}
            <Path
              d={forecastLinePath}
              fill="none"
              stroke={forecastColor}
              strokeWidth={2.2}
              strokeDasharray="6,4"
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            <Circle
              cx={historySvgPoints[historySvgPoints.length - 1].x}
              cy={historySvgPoints[historySvgPoints.length - 1].y}
              r={4}
              fill="#FFFFFF"
              stroke={color}
              strokeWidth={2}
            />
            {forecastSvgPoints.slice(1).map((p, i) => (
              <Circle key={i} cx={p.x} cy={p.y} r={3} fill={forecastColor} />
            ))}
          </G>

          {/* 「現在」分隔線放在揭露動畫外，一開始就看得到 */}
          <Line
            x1={dividerX}
            y1={PAD_TOP}
            x2={dividerX}
            y2={PAD_TOP + usableHeight}
            stroke="rgba(255,255,255,0.45)"
            strokeWidth={1}
            strokeDasharray="3,3"
          />

          {/* 透明的較大點擊範圍，方便手指點擊查看數值 */}
          {tappablePoints.map((p) => {
            const xy = toXY(p.index, p.value);
            return <Circle key={p.key} cx={xy.x} cy={xy.y} r={14} fill="transparent" onPress={() => handleSelect(p.key)} />;
          })}
        </Svg>
        )}

        {ready && selectedPoint && selectedXY ? (
          <View pointerEvents="none" style={[styles.tooltip, { left: selectedXY.x, top: selectedXY.y }]}>
            <Text style={styles.tooltipText}>{formatValue(selectedPoint.value, unit)}</Text>
            {selectedPoint.kind === 'forecast' && selectedPoint.mae ? (
              <Text style={styles.tooltipSubText}>可能範圍 ±{formatValue(selectedPoint.mae, unit)}</Text>
            ) : null}
          </View>
        ) : null}

        {ready && (
          <View pointerEvents="none" style={styles.labelRow}>
            <Text style={[styles.nowLabel, { left: dividerX - 10 }]}>現在</Text>
            {futureLabel ? <Text style={styles.futureLabel}>{futureLabel}</Text> : null}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chartWrapper: {
    flexDirection: 'row',
  },
  axisColumn: {
    paddingRight: 8,
  },
  axisLabel: {
    fontSize: 10,
    lineHeight: LABEL_LINE_HEIGHT,
    color: 'rgba(255,255,255,0.6)',
    fontVariant: ['tabular-nums'],
    includeFontPadding: false, // Android 字體預設會多上下留白，關掉才對得準格線
    textAlignVertical: 'center',
  },
  axisSizer: {
    opacity: 0,
  },
  axisLabelAbs: {
    position: 'absolute',
    right: 8,
    textAlign: 'right',
  },
  plotArea: {
    flex: 1,
  },
  labelRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -2,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  nowLabel: {
    position: 'absolute',
    fontSize: 10,
    color: 'rgba(255,255,255,0.55)',
  },
  futureLabel: {
    fontSize: 10,
    color: 'rgba(255,255,255,0.55)',
  },
  tooltip: {
    position: 'absolute',
    backgroundColor: 'rgba(15,23,42,0.92)',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    transform: [{ translateX: -30 }, { translateY: -40 }],
    alignItems: 'center',
  },
  tooltipText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  tooltipSubText: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 10,
    marginTop: 1,
    fontVariant: ['tabular-nums'],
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
