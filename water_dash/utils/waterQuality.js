// 正常範圍跟後端「水質分數」用的 CCME WQI 公式標準範圍保持一致
//（溫度 12~25°C、導電度 500~1400 µS/cm、pH 6.5~8.5、溶氧 6.5~8 mg/L），
// pH 6.5~8.5 依據台灣「地面水體分類及水質標準」甲類（原本 7~8 不對稱：偏酸 0.1 就異常、偏鹼到 8 卻正常）。
// 避免出現「app 顯示正常、但分數卻不高」這種前後矛盾的狀況。
// 三個地方用的是同一套標準，改動時記得跟 docker_test/main.py、
// NewWaterModel/PKLexecutor.py、train_forecast.py 的 calculate_ccme_wqi() 一起改。
export const NORMAL_RANGES = {
  ph: { min: 6.5, max: 8.5 },
  ec: { min: 500, max: 1400 },
  doValue: { min: 6.5, max: 8 },
  temperature: { min: 12, max: 25 },
};

// pH 的酸鹼性分類（只用來顯示「酸性／中性／鹼性」，跟上面判斷正常與否的合格範圍是兩回事）：
// pH 7 是中性，量測有誤差，6.5~7.5 視為中性；例如 pH 8.0 顯示「鹼性」，但仍在合格範圍內、不扣分。
export const PH_NEUTRAL_RANGE = { min: 6.5, max: 7.5 };

export function getPhNature(ph) {
  if (typeof ph !== 'number' || Number.isNaN(ph)) return null;
  if (ph < PH_NEUTRAL_RANGE.min) return { key: 'acidic', label: '酸性' };
  if (ph > PH_NEUTRAL_RANGE.max) return { key: 'alkaline', label: '鹼性' };
  return { key: 'neutral', label: '中性' };
}

export function isWithinRange(value, range) {
  return typeof value === 'number' && value >= range.min && value <= range.max;
}

// 判斷一筆讀數是不是「正常的感測資料」，用來濾掉測試時誤傳進資料庫的 0 值假資料。
// 溫度、導電度、pH、溶氧這四項只要有任何一項剛好是 0，幾乎可以確定不是真的
// 感測器讀數（例如導電度 0、pH 0 在現實水體裡幾乎不可能出現），而是測試時
// 送出的空白/預設資料，不該被算進平均、走勢圖或異常統計裡。
const READING_FIELDS = ['temperature', 'ec', 'ph', 'do'];

export function isValidReading(record) {
  if (!record) return false;
  return READING_FIELDS.every((key) => {
    const value = record[key];
    return typeof value === 'number' && Number.isFinite(value) && value !== 0;
  });
}

export function calculateAchievement(records) {
  if (!records || records.length === 0) {
    return { ph: 0, ec: 0, doLevel: 0 };
  }

  const total = records.length;
  const phNormalCount = records.filter((r) => isWithinRange(r.ph, NORMAL_RANGES.ph)).length;
  const ecNormalCount = records.filter((r) => isWithinRange(r.ec, NORMAL_RANGES.ec)).length;
  const doNormalCount = records.filter((r) => isWithinRange(r.do, NORMAL_RANGES.doValue)).length;

  return {
    ph: (phNormalCount / total) * 100,
    ec: (ecNormalCount / total) * 100,
    doLevel: (doNormalCount / total) * 100,
  };
}

// 水質分數的三段門檻，跟 CircularGauge 顯示的文字保持一致
export const SCORE_THRESHOLDS = { medium: 60, good: 80 };

export function getScoreStatus(score) {
  const numericScore = typeof score === 'number' ? score : 0;
  if (numericScore >= SCORE_THRESHOLDS.good) {
    return { level: 'good', label: '良好' };
  }
  if (numericScore >= SCORE_THRESHOLDS.medium) {
    return { level: 'medium', label: '普通' };
  }
  return { level: 'bad', label: '需要注意' };
}

// 依最新一筆資料判斷哪些指標異常，回傳一句建議文字
export function getSuggestion(record) {
  if (!record) {
    return { level: 'good', text: '尚無足夠資料可供分析。' };
  }

  const abnormal = [];
  if (!isWithinRange(record.ph, NORMAL_RANGES.ph)) abnormal.push('pH 值');
  if (!isWithinRange(record.temperature, NORMAL_RANGES.temperature)) abnormal.push('水溫');
  if (!isWithinRange(record.do, NORMAL_RANGES.doValue)) abnormal.push('溶氧量');
  if (!isWithinRange(record.ec, NORMAL_RANGES.ec)) abnormal.push('導電度');

  if (abnormal.length === 0) {
    return { level: 'good', text: '目前所有水質指標都在正常範圍內，狀況穩定。' };
  }
  if (abnormal.length <= 2) {
    return { level: 'medium', text: `${abnormal.join('、')}目前超出正常範圍，建議留意變化。` };
  }
  return { level: 'bad', text: `${abnormal.join('、')}皆超出正常範圍，建議儘快檢查水質狀況。` };
}

// 計算某個欄位在這批資料中的最高、最低、平均值
export function calculateMetricStats(records, key) {
  if (!records || records.length === 0) {
    return { min: 0, max: 0, avg: 0 };
  }

  const values = records.map((r) => r[key]).filter((v) => typeof v === 'number');
  if (values.length === 0) {
    return { min: 0, max: 0, avg: 0 };
  }

  const min = Math.min(...values);
  const max = Math.max(...values);
  const avg = values.reduce((sum, v) => sum + v, 0) / values.length;

  return { min, max, avg };
}