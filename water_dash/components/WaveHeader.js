import React from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Path, Defs, LinearGradient, Stop } from 'react-native-svg';

export default function WaveHeader({ height = 260 }) {
  return (
    <Svg
      width="100%"
      height={height}
      viewBox="0 0 400 260"
      style={styles.wave}
      preserveAspectRatio="none"
      pointerEvents="none"
    >
      <Defs>
        <LinearGradient id="waveGlow" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.14" />
          <Stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
        </LinearGradient>
      </Defs>

      <Path
        d="M0,90 C90,140 130,40 220,80 C300,115 340,60 400,85 L400,0 L0,0 Z"
        fill="url(#waveGlow)"
      />
      <Path
        d="M0,130 C110,180 150,90 250,125 C320,150 360,105 400,125 L400,0 L0,0 Z"
        fill="rgba(255,255,255,0.06)"
      />
      <Path
        d="M0,175 C120,215 170,150 260,175 C330,195 370,160 400,175 L400,260 L0,260 Z"
        fill="rgba(147,197,253,0.10)"
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  wave: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
});