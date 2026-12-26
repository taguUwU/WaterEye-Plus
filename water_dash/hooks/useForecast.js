import { useCallback, useEffect, useState } from 'react';
import { getForecast } from '../services/api';

// 載入 AI 水質趨勢預測（呼叫後端 /predict-trend）。
// insufficientData：資料筆數不足以預測時（後端回 400）成立，
// 用來跟一般錯誤區分，畫面上顯示的文字不一樣。
export function useForecast() {
  const [forecast, setForecast] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);
  const [insufficientData, setInsufficientData] = useState(false);

  const load = useCallback(async (isManualRefresh = false) => {
    try {
      setErrorMessage(null);
      setInsufficientData(false);
      const data = await getForecast();
      setForecast(data);
    } catch (err) {
      if (err?.status === 400) {
        setInsufficientData(true);
        setErrorMessage(err.message || '歷史資料不足，無法預測');
      } else if (err?.status === 503) {
        setErrorMessage('預測模型尚未就緒，請稍後再試');
      } else {
        setErrorMessage('無法取得預測資料，請稍後再試');
      }
    } finally {
      setLoading(false);
      if (isManualRefresh) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleRefresh = () => {
    setRefreshing(true);
    load(true);
  };

  return { forecast, loading, refreshing, errorMessage, insufficientData, handleRefresh, reload: load };
}
