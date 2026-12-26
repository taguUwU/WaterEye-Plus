import { useCallback, useEffect, useState } from 'react';
import { collection, query, orderBy, where, getDocs, Timestamp } from 'firebase/firestore';
import { db } from '../services/firebaseConfig';
import { isValidReading } from '../utils/waterQuality';

const READINGS_COLLECTION = 'water_quality_readings';

// 依日期區間查詢 Firestore（不是即時監聽，報表是「當下的一份快照」，按重新整理才會抓新資料）
export function useReportData(rangeDays) {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMessage(null);

      const startDate = new Date();
      startDate.setDate(startDate.getDate() - rangeDays);
      const startTimestamp = Timestamp.fromDate(startDate);

      const reportQuery = query(
        collection(db, READINGS_COLLECTION),
        where('created_at', '>=', startTimestamp),
        orderBy('created_at', 'asc')
      );

      const snapshot = await getDocs(reportQuery);
      const newRecords = snapshot.docs
        .map((docSnapshot) => {
          const data = docSnapshot.data();
          const createdAt = data.created_at && data.created_at.toDate ? data.created_at.toDate() : null;
          return {
            ...data,
            now_time: createdAt ? createdAt.toISOString() : data.now_time,
          };
        })
        // 濾掉測試時誤傳的 0 值假資料，避免拉低報表的平均分數、異常比例等統計
        .filter(isValidReading);

      setRecords(newRecords);
    } catch (err) {
      setErrorMessage('無法取得報表資料，請稍後再試');
    } finally {
      setLoading(false);
    }
  }, [rangeDays]);

  useEffect(() => {
    load();
  }, [load]);

  return { records, loading, errorMessage, reload: load };
}