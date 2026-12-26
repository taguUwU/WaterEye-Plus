import { METRICS } from '../constants/metrics';
import { getScoreStatus, getSuggestion, calculateMetricStats, isWithinRange } from './waterQuality';

function formatValue(value, decimals = 1) {
  if (typeof value !== 'number') return '—';
  return value.toFixed(decimals);
}

export function buildStatusReply(records) {
  if (!records || records.length === 0) {
    return '目前還沒有收到感測器資料，請稍後再試。';
  }
  const latest = records[records.length - 1];
  const status = getScoreStatus(latest.score);
  const lines = METRICS.map((m) => {
    const value = latest[m.key];
    const normal = isWithinRange(value, m.range);
    return `・${m.label} ${formatValue(value)}${m.unit}${normal ? '' : '（超出正常範圍）'}`;
  });
  return `目前水質分數 ${Math.round(latest.score)} 分，狀態「${status.label}」。\n${lines.join('\n')}`;
}

export function buildSuggestionReply(records) {
  if (!records || records.length === 0) {
    return '目前還沒有足夠資料可以分析。';
  }
  const latest = records[records.length - 1];
  const suggestion = getSuggestion(latest);
  return suggestion.text;
}

export function buildTrendReply(records) {
  if (!records || records.length < 2) {
    return '資料筆數還不夠，沒辦法判斷趨勢，請稍後再試。';
  }
  const half = Math.floor(records.length / 2);
  const earlier = records.slice(0, half);
  const later = records.slice(half);
  const earlierAvg = earlier.reduce((sum, r) => sum + (r.score || 0), 0) / earlier.length;
  const laterAvg = later.reduce((sum, r) => sum + (r.score || 0), 0) / later.length;
  const diff = laterAvg - earlierAvg;

  let trendText;
  if (Math.abs(diff) < 2) {
    trendText = '大致持平，沒有明顯變化';
  } else if (diff > 0) {
    trendText = `呈現上升趨勢，分數提升了約 ${diff.toFixed(1)} 分`;
  } else {
    trendText = `呈現下降趨勢，分數下降了約 ${Math.abs(diff).toFixed(1)} 分`;
  }

  return `比較這批資料前後段的水質分數，${trendText}。`;
}

export function buildHistoryReport(records) {
  if (!records || records.length === 0) {
    return '目前還沒有歷史資料可以彙整。';
  }
  const lines = METRICS.map((m) => {
    const stats = calculateMetricStats(records, m.key);
    return `・${m.label}：${formatValue(stats.min)} ~ ${formatValue(stats.max)}${m.unit}（平均 ${formatValue(
      stats.avg
    )}${m.unit}）`;
  });
  return `過去 ${records.length} 筆資料摘要：\n${lines.join('\n')}`;
}

export function buildUnsupportedReply() {
  return '這個功能目前系統還沒有支援（例如多浮島定位、設備運轉狀態），之後後端擴充後可以再加上。目前我可以回答：目前水質狀態、趨勢變化、水質建議、歷史數據報告。';
}

export function buildFallbackReply() {
  return '我目前可以回答：目前水質狀態、今日建議、趨勢變化、歷史報告，你可以直接打字問，或用下面的快速選項。';
}

const KEYWORD_RULES = [
  { keywords: ['設備', '浮島', '熱點', '跑多久', '定位', '地圖'], handler: buildUnsupportedReply },
  { keywords: ['建議', '怎麼辦', '注意', '該做'], handler: buildSuggestionReply },
  { keywords: ['變化', '趨勢', '漲', '跌', '上升', '下降'], handler: buildTrendReply },
  { keywords: ['報告', '歷史', '小時', '紀錄', '摘要'], handler: buildHistoryReport },
  { keywords: ['狀態', '現在', '目前', '如何', '怎麼樣'], handler: buildStatusReply },
];

export function generateReply(userText, records) {
  const text = userText.trim();
  if (!text) {
    return buildFallbackReply();
  }

  for (const rule of KEYWORD_RULES) {
    if (rule.keywords.some((keyword) => text.includes(keyword))) {
      return rule.handler(records);
    }
  }

  return buildFallbackReply();
}