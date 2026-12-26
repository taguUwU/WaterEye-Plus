import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { buildSmoothLinePath } from '../utils/smoothPath';

// 跟 TrendChart 一樣改成用實際像素畫：原本 viewBox 0~40 而且最高/最低點剛好貼在畫布邊緣，
// 線條一半粗細、再加上平滑曲線衝出去的部分，在 Android 會被切掉，看起來線斷成兩截。
// 現在上下左右留一點空間，曲線也改成不會衝過頭的單調插值（utils/smoothPath.js）。
const STROKE = 2.5;
const PAD = STROKE + 1;

export default function MiniSparkline({ data = [], height = 44, color = '#FFFFFF' }) {
  const [width, setWidth] = useState(0);

  if (!data || data.length < 2) {
    return <View style={[styles.empty, { height }]} />;
  }

  const max = Math.max(...data);
  const min = Math.min(...data);
  const range = max - min || 1;
  const usableW = Math.max(width - PAD * 2, 1);
  const usableH = Math.max(height - PAD * 2, 1);

  const points = data.map((value, index) => ({
    x: PAD + (index / (data.length - 1)) * usableW,
    y: PAD + usableH - ((value - min) / range) * usableH,
  }));

  return (
    <View
      style={{ height }}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        if (w !== width) setWidth(w);
      }}
    >
      {width > 0 && (
        <Svg width={width} height={height}>
          <Path
            d={buildSmoothLinePath(points)}
            fill="none"
            stroke={color}
            strokeWidth={STROKE}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </Svg>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: {
    width: '100%',
  },
});
