// 將後端回傳的 now_time 格式化成好讀的時間；
// 如果值不是合法的時間格式（例如測試資料誤存成 "string"），改回傳 fallbackLabel
export function formatRecordTime(rawTime, fallbackLabel = '—') {
  if (!rawTime) return fallbackLabel;

  const date = new Date(rawTime);
  if (Number.isNaN(date.getTime())) {
    return fallbackLabel;
  }

  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}