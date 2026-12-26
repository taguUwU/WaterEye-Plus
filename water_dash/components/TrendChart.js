import React, { useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Path, Circle, Line, Defs, LinearGradient, Stop } from 'react-native-svg';
import { buildSmoothLinePath, buildSmoothAreaPath } from '../utils/smoothPath';

// 圖表直接用「實際像素」畫，不再用 viewBox 0~100 再 preserveAspectRatio="none" 拉伸。
// 原本的拉伸做法會讓：圓點變成橢圓、線條粗細不一、超出畫布的曲線在 Android 被切掉；
// 左邊刻度文字也是另外用 space-between 平均排，跟格線的位置對不上（Android 字體高度不同時更明顯）。
// 現在先用 onLayout 量出畫布實際寬高，所有東西（線、點、格線、刻度文字）都用同一組像素座標算。
const PAD_TOP = 12; // 上下留白（像素）：讓最高、最低的點跟線條粗細不會貼邊被切掉
const PAD_BOTTOM = 12;
const PAD_X = 8;
const TICK_COUNT = 4;
const LABEL_LINE_HEIGHT = 14;
const DEFAULT_MAX_POINTS = 30; // 圖上最多畫幾個點；手機寬度約 300px，30 點時每點間隔約 10px

// 資料太多時（例如近 7 天有兩千多筆），依時間順序平均分成 maxPoints 組，每組取平均值當一個點。
// 回傳 { values, bucketSize }：bucketSize > 1 代表每個點是好幾筆的平均。
function downsample(data, maxPoints) {
  if (data.length <= maxPoints) return { values: data, bucketSize: 1 };
  const values = [];
  for (let i = 0; i < maxPoints; i++) {
    const start = Math.floor((i * data.length) / maxPoints);
    const end = Math.floor(((i + 1) * data.length) / maxPoints);
    let sum = 0;
    for (let j = start; j < end; j++) sum += data[j];
    values.push(sum / (end - start));
  }
  return { values, bucketSize: Math.round(data.length / maxPoints) };
}

// 刻度間距只用 1、2、2.5、5 × 10 的次方（0.1、0.2、0.25、0.5、1、2…），看起來整齊，
// 而且小數位數由間距決定（間距 0.1 → 一位小數、0.25 → 兩位），相鄰刻度一定不會印成一樣的數字。
// 原本固定印一位小數，資料只在 6.80~6.90 之間時，五條刻度會變成 6.9、6.9、6.9、6.8、6.8。
function niceStep(rough) {
  const exp = Math.floor(Math.log10(rough));
  const base = Math.pow(10, exp);
  const f = rough / base;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * base;
}

function decimalsOf(step) {
  // 把浮點誤差去掉後數小數位數，例如 0.30000000000000004 → 0.3 → 1 位
  const text = String(Number(step.toPrecision(6)));
  const dot = text.indexOf('.');
  return dot === -1 ? 0 : text.length - dot - 1;
}

// 算出 Y 軸範圍跟刻度：
//   1. 範圍至少是資料平均值的 5%（溶氧約 0.35 mg/L、水溫約 1.2°C、導電度約 45 µS/cm），
//      避免資料只差 0.1 時被放大成整張圖的高低起伏，看起來像劇烈變化。
//      資料本身變化比這個小時，範圍以資料中間為中心往上下撐開。
//   2. 刻度間距取整齊的數字，上下界對齊刻度，而且一定包住所有資料點。
//   3. 資料都不是負的（水質數值都是），Y 軸就不會出現負的刻度。
function buildScale(min, max) {
  const mean = (min + max) / 2;
  const minSpan = Math.max(Math.abs(mean) * 0.05, 1e-6);
  const padded = max - min < minSpan;
  let step = niceStep(Math.max(max - min, minSpan) / TICK_COUNT);
  let lo = 0;
  for (let guard = 0; guard < 20; guard++) {
    lo = padded
      ? Math.floor((mean - (step * TICK_COUNT) / 2) / step + 1e-9) * step
      : Math.floor(min / step + 1e-9) * step;
    if (min >= 0 && lo < 0) lo = 0;
    if (lo > min) lo = Math.floor(min / step + 1e-9) * step;
    if (lo + step * TICK_COUNT >= max - step * 1e-9) break;
    step = niceStep(step * 1.01); // 包不住就換下一級間距再試
  }
  return { lo, hi: lo + step * TICK_COUNT, step, decimals: decimalsOf(step) };
}

function formatTick(value, decimals) {
  return value.toFixed(decimals);
}

// 點擊資料點時顯示的實際數值：100 以上取整數，其餘最多兩位小數（不補多餘的 0）
function formatValue(value) {
  if (Math.abs(value) >= 100) {
    return Math.round(value).toString();
  }
  return String(Number(value.toFixed(2)));
}

export default function TrendChart({
  data: rawData = [],
  unit = '',
  color = '#93C5FD',
  height = 180,
  maxPoints = DEFAULT_MAX_POINTS,
}) {
  const [selectedIndex, setSelectedIndex] = useState(null);
  const [plotSize, setPlotSize] = useState({ width: 0, height: 0 });

  const { values: data, bucketSize } = downsample(rawData || [], maxPoints);
  const isAveraged = bucketSize > 1;

  if (!data || data.length < 2) {
    return (
      <View style={[styles.empty, { height }]}>
        <Text style={styles.emptyText}>資料筆數不足，無法顯示趨勢圖</Text>
      </View>
    );
  }

  const max = Math.max(...data);
  const min = Math.min(...data);
  const scale = buildScale(min, max);
  const range = scale.hi - scale.lo;

  const W = plotSize.width;
  const H = plotSize.height;
  const usableHeight = Math.max(H - PAD_TOP - PAD_BOTTOM, 1);
  const usableWidth = Math.max(W - PAD_X * 2, 1);

  const points = data.map((value, index) => ({
    x: PAD_X + (index / (data.length - 1)) * usableWidth,
    y: PAD_TOP + usableHeight - ((value - scale.lo) / range) * usableHeight,
  }));

  const ticks = Array.from({ length: TICK_COUNT + 1 }, (_, i) => {
    const ratio = i / TICK_COUNT;
    return { value: scale.hi - ratio * range, y: PAD_TOP + usableHeight * ratio };
  });

  const longestLabel = ticks.reduce((longest, t) => {
    const label = `${formatTick(t.value, scale.decimals)}${unit}`;
    return label.length > longest.length ? label : longest;
  }, '');

  const handlePointPress = (index) => {
    setSelectedIndex((prev) => (prev === index ? null : index));
  };

  // 切換「今天／近 7 天」時點數會變，之前選的索引可能已經不存在，就當作沒選
  const selectedPoint =
    selectedIndex !== null && selectedIndex < points.length ? points[selectedIndex] : null;
  const ready = W > 0 && H > 0;

  return (
    <View style={[styles.chartWrapper, { height }]}>
      <View style={styles.axisColumn}>
        {/* 看不見的最長刻度，只用來撐出刻度欄的寬度；真正的刻度文字用絕對定位對齊格線 */}
        <Text style={[styles.axisLabel, styles.axisSizer]}>{longestLabel}</Text>
        {ready &&
          ticks.map((t, index) => (
            <Text
              key={index}
              style={[styles.axisLabel, styles.axisLabelAbs, { top: t.y - LABEL_LINE_HEIGHT / 2 }]}
              numberOfLines={1}
            >
              {formatTick(t.value, scale.decimals)}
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
              <LinearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={color} stopOpacity="0.35" />
                <Stop offset="1" stopColor={color} stopOpacity="0" />
              </LinearGradient>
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

            <Path d={buildSmoothAreaPath(points, H)} fill="url(#areaFill)" stroke="none" />

            <Path
              d={buildSmoothLinePath(points)}
              fill="none"
              stroke={color}
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {points.map((p, index) => (
              <React.Fragment key={index}>
                <Circle
                  cx={p.x}
                  cy={p.y}
                  r={selectedIndex === index ? 5 : 3.5}
                  fill={selectedIndex === index ? color : '#FFFFFF'}
                  stroke={color}
                  strokeWidth={2}
                />
                {/* 透明的較大範圍，方便手指點擊 */}
                <Circle cx={p.x} cy={p.y} r={14} fill="transparent" onPress={() => handlePointPress(index)} />
              </React.Fragment>
            ))}
          </Svg>
        )}

        {ready && selectedPoint ? (
          <View pointerEvents="none" style={[styles.tooltip, { left: selectedPoint.x, top: selectedPoint.y }]}>
            <Text style={styles.tooltipText}>
              {isAveraged ? '平均 ' : ''}
              {formatValue(data[selectedIndex])}
              {unit}
            </Text>
          </View>
        ) : null}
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
  tooltip: {
    position: 'absolute',
    backgroundColor: 'rgba(15,23,42,0.92)',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    transform: [{ translateX: -22 }, { translateY: -32 }],
  },
  tooltipText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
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
