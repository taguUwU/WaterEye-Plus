import { NORMAL_RANGES } from '../utils/waterQuality';

export const METRICS = [
  {
    key: 'ph',
    label: 'pH 值',
    icon: 'flask-outline',
    unit: '',
    color: '#FDE047',
    range: NORMAL_RANGES.ph,
    variant: 'ph', // 數值區間顯示成「酸性／中性／鹼性」，不是「偏低／正常／偏高」
    description:
      'pH 值代表水的酸鹼度：7 為中性，小於 7 偏酸、大於 7 偏鹼。合格範圍 6.5～8.5（台灣地面水體甲類標準），超出範圍太酸或太鹼都可能影響水中生物。',
  },
  {
    key: 'temperature',
    label: '水溫',
    icon: 'thermometer-outline',
    unit: '°C',
    color: '#F87171',
    range: NORMAL_RANGES.temperature,
    description: '水溫會影響溶氧量與生物代謝速率，變化過大需特別留意。',
  },
  {
    key: 'do',
    label: '溶氧量',
    icon: 'pulse-outline',
    unit: 'mg/L',
    color: '#38BDF8',
    range: NORMAL_RANGES.doValue,
    description: '溶氧量代表水中可供生物呼吸的氧氣濃度，數值過低可能造成缺氧。',
  },
  {
    key: 'ec',
    label: '導電度',
    icon: 'flash-outline',
    unit: 'µS/cm',
    color: '#34D399',
    range: NORMAL_RANGES.ec,
    description: '導電度反映水中離子濃度，數值異常可能代表水質受到污染。',
  },
];