export const API_BASE_URL = 'https://watereye-backend-556936784210.asia-east1.run.app';

export async function getHistory() {
  const response = await fetch(`${API_BASE_URL}/history`);

  if (!response.ok) {
    throw new Error(`History API 錯誤，狀態碼：${response.status}`);
  }

  return response.json();
}

// AI 水質趨勢預測：回傳未來一段時間（預設 1 小時、每 5 分鐘一步）的
// 溫度／導電度／pH／溶氧／分數預測，以及每一步的誤差範圍（MAE）供畫信賴區間帶。
export async function getForecast() {
  const response = await fetch(`${API_BASE_URL}/predict-trend`);

  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = body?.detail || '';
    } catch (err) {
      // 忽略非 JSON 的錯誤內容
    }
    const error = new Error(detail || `預測 API 錯誤，狀態碼：${response.status}`);
    error.status = response.status;
    throw error;
  }

  return response.json();
}

// 智慧助理：把使用者的問題（跟之前的對話紀錄）送到後端，後端會帶入系統裡
// 真實的水質資料當背景資訊，再呼叫 Claude API 產生回覆。
// history 格式：[{ role: 'user' | 'assistant', content: string }, ...]，不包含這次的新訊息。
export async function sendAssistantMessage(message, history = []) {
  const response = await fetch(`${API_BASE_URL}/assistant/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, history }),
  });

  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = body?.detail || '';
    } catch (err) {
      // 忽略非 JSON 的錯誤內容
    }
    const error = new Error(detail || `智慧助理 API 錯誤，狀態碼：${response.status}`);
    error.status = response.status;
    throw error;
  }

  const data = await response.json();
  return data.reply;
}