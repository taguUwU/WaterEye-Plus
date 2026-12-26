import { useCallback, useEffect, useRef, useState } from 'react';
import { collection, query, orderBy, limit, onSnapshot } from 'firebase/firestore';
import { db } from '../services/firebaseConfig';
import { getSuggestion, isValidReading } from '../utils/waterQuality';
import { requestNotificationPermission, sendWaterQualityAlert } from '../utils/notifications';

const READINGS_COLLECTION = 'water_quality_readings';

// enableAlerts: 是否在狀態從正常變異常（或恢復正常）時發送本地通知，
// 避免多個畫面同時監聽時重複推播，只有一個畫面應該開啟這個選項。
export function useRealtimeHistory({ enableAlerts = false, limitCount = 10 } = {}) {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);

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

  useEffect(() => {
    // 多抓一點筆數當緩衝：濾掉測試時誤傳的 0 值假資料後，
    // 才不會因為最近幾筆剛好混到假資料，實際顯示筆數比 limitCount 少很多
    const readingsQuery = query(
      collection(db, READINGS_COLLECTION),
      orderBy('created_at', 'desc'),
      limit(limitCount + 8)
    );

    const unsubscribe = onSnapshot(
      readingsQuery,
      (snapshot) => {
        const newRecords = snapshot.docs
          .map((docSnapshot) => {
            const data = docSnapshot.data();
            const createdAt = data.created_at && data.created_at.toDate ? data.created_at.toDate() : null;
            return {
              ...data,
              now_time: createdAt ? createdAt.toISOString() : data.now_time,
            };
          })
          .filter(isValidReading)
          .slice(0, limitCount)
          .reverse();

        setRecords(newRecords);
        setErrorMessage(null);
        setLoading(false);
        checkAndNotify(newRecords);
      },
      (error) => {
        // 印出實際的 Firestore 錯誤代碼與訊息，方便除錯
        console.error('Firestore 監聽錯誤：', error.code, error.message);
        setErrorMessage(`無法取得水質資料（${error.code || '未知錯誤'}）`);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [checkAndNotify, limitCount]);

  const handleRefresh = () => {
    // Firestore 監聽已經是即時更新，這裡只做視覺上的短暫回饋
    setRefreshing(true);
    setTimeout(() => setRefreshing(false), 400);
  };

  return { records, loading, refreshing, errorMessage, handleRefresh, reload: handleRefresh };
}