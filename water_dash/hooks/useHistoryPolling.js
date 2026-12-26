import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { getHistory } from '../services/api';
import { getSuggestion, isValidReading } from '../utils/waterQuality';
import { requestNotificationPermission, sendWaterQualityAlert } from '../utils/notifications';

const POLL_INTERVAL_MS = 30000; // 每 30 秒自動重新抓取一次

// enableAlerts: 是否在狀態從正常變異常（或恢復正常）時發送本地通知，
// 避免多個畫面同時輪詢時重複推播，只有一個畫面應該開啟這個選項。
export function useHistoryPolling({ enableAlerts = false } = {}) {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);

  const intervalRef = useRef(null);
  const lastAlertLevelRef = useRef(null);
  const permissionRequestedRef = useRef(false);

  const checkAndNotify = useCallback(
    async (newRecords) => {
      if (!enableAlerts || newRecords.length === 0) return;

      if (!permissionRequestedRef.current) {
        permissionRequestedRef.current = true;
        await requestNotificationPermission();
      }

      const latest = newRecords[newRecords.length - 1];
      const suggestion = getSuggestion(latest);
      const previousLevel = lastAlertLevelRef.current;

      if (previousLevel !== suggestion.level) {
        if (suggestion.level !== 'good') {
          await sendWaterQualityAlert('水質異常提醒', suggestion.text);
        } else if (previousLevel && previousLevel !== 'good') {
          await sendWaterQualityAlert('水質已恢復正常', '目前所有指標都已回到正常範圍內。');
        }
      }

      lastAlertLevelRef.current = suggestion.level;
    },
    [enableAlerts]
  );

  const loadHistory = useCallback(
    async (isManualRefresh = false) => {
      try {
        setErrorMessage(null);
        const data = await getHistory();
        const newRecords = Array.isArray(data) ? data.filter(isValidReading) : [];
        setRecords(newRecords);
        checkAndNotify(newRecords);
      } catch (err) {
        setErrorMessage('無法取得水質資料，請稍後再試');
      } finally {
        setLoading(false);
        if (isManualRefresh) setRefreshing(false);
      }
    },
    [checkAndNotify]
  );

  useFocusEffect(
    useCallback(() => {
      loadHistory();
      intervalRef.current = setInterval(() => loadHistory(), POLL_INTERVAL_MS);

      return () => {
        if (intervalRef.current) {
          clearInterval(intervalRef.current);
        }
      };
    }, [loadHistory])
  );

  const handleRefresh = () => {
    setRefreshing(true);
    loadHistory(true);
  };

  return { records, loading, refreshing, errorMessage, handleRefresh, reload: loadHistory };
}