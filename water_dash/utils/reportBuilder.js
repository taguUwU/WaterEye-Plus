import { METRICS } from '../constants/metrics';
import { isWithinRange } from './waterQuality';

// 把連續異常的讀數歸納成一個個「事件」，而不是每一筆分開列
export function buildAnomalyEvents(records) {
  const events = [];
  let current = null;

  records.forEach((record) => {
    const abnormalMetrics = METRICS.filter((m) => !isWithinRange(record[m.key], m.range));
    const isAbnormal = abnormalMetrics.length > 0;

    if (isAbnormal) {
      if (!current) {
        current = {
          startTime: record.now_time,
          endTime: record.now_time,
          metricsSet: new Set(abnormalMetrics.map((m) => m.label)),
          count: 1,
        };
      } else {
        current.endTime = record.now_time;
        current.count += 1;
        abnormalMetrics.forEach((m) => current.metricsSet.add(m.label));
      }
    } else if (current) {
      events.push(current);
      current = null;
    }
  });

  if (current) {
    events.push(current);
  }

  return events.map((event, index) => ({
    key: `${event.startTime || 'event'}-${index}`,
    startTime: event.startTime,
    endTime: event.endTime,
    metrics: Array.from(event.metricsSet),
    count: event.count,
  }));
}

// 摘要統計：總筆數、異常筆數、異常比例、平均分數、最佳/最差讀數、資料涵蓋範圍、最常出問題的指標
export function buildReportSummary(records) {
  if (!records || records.length === 0) {
    return {
      total: 0,
      abnormalCount: 0,
      abnormalRate: 0,
      avgScore: 0,
      bestReading: null,
      worstReading: null,
      timeRange: null,
      topMetric: null,
    };
  }

  const metricAbnormalCounts = {};
  METRICS.forEach((m) => {
    metricAbnormalCounts[m.key] = 0;
  });

  let abnormalCount = 0;
  let scoreSum = 0;
  let bestReading = null;
  let worstReading = null;

  records.forEach((record) => {
    let recordAbnormal = false;
    METRICS.forEach((m) => {
      if (!isWithinRange(record[m.key], m.range)) {
        metricAbnormalCounts[m.key] += 1;
        recordAbnormal = true;
      }
    });
    if (recordAbnormal) abnormalCount += 1;

    const score = typeof record.score === 'number' ? record.score : 0;
    scoreSum += score;

    if (!bestReading || score > bestReading.score) {
      bestReading = { score, time: record.now_time };
    }
    if (!worstReading || score < worstReading.score) {
      worstReading = { score, time: record.now_time };
    }
  });

  const sortedMetrics = Object.entries(metricAbnormalCounts).sort((a, b) => b[1] - a[1]);
  const topEntry = sortedMetrics[0];
  const topMetric = topEntry && topEntry[1] > 0 ? METRICS.find((m) => m.key === topEntry[0]) : null;

  return {
    total: records.length,
    abnormalCount,
    abnormalRate: (abnormalCount / records.length) * 100,
    avgScore: scoreSum / records.length,
    bestReading,
    worstReading,
    timeRange: { start: records[0].now_time, end: records[records.length - 1].now_time },
    topMetric,
  };
}