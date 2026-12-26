import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Platform,
  ScrollView,
} from 'react-native';
import { AppleMaps, GoogleMaps } from 'expo-maps';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';

import GlassCard from '../components/GlassCard';
import { gradients, colors } from '../constants/theme';
import { planCircle, planPolygon, circleOutline, MAX_AREA_VERTICES } from '../utils/scanPlan';

// 跟 app/boat-control.js 存同一把 key，這樣兩個畫面共用使用者輸入過的馬達 ESP32 IP，
// 不用在這個畫面再輸入一次。
const MOTOR_IP_STORAGE_KEY = 'boat_motor_esp32_ip';
// GPS 沒定位（或模組壞掉）時，地圖上船的位置改用手動擺放的，存起來下次打開還在原地
const SIM_BOAT_STORAGE_KEY = 'boat_sim_position';
const NUDGE_STEP_M = 2; // 微調按鈕一次移動幾公尺
const M_PER_DEG_LAT = 111320;
const FETCH_TIMEOUT_MS = 3000;
// 跟船上韌體 BoatMotorControl2.ino 的 MAX_WAYPOINTS 對齊，超過這個數量船會忽略多出來的點
const MAX_WAYPOINTS = 20;

// 台中公園（日月湖）座標，純粹拿來當地圖預設顯示位置，跟船的邏輯無關
const DEFAULT_CENTER = { latitude: 24.14500, longitude: 120.68333 };
// 放在元件外面當常數：如果每次 render 都產生一個新的物件，畫面每秒更新狀態時
// 地圖有可能被當成「相機位置改了」而跳回預設位置，使用者拖曳到別處的地圖會被拉回來
const CAMERA_POSITION = { coordinates: DEFAULT_CENTER, zoom: 17 };
// iOS：點在折線多近算「點到折線」（而不是點到地圖）。預設 20 公尺，清掃範圍才十幾二十公尺，
// 等於整塊範圍都會被折線吃掉，點地圖完全沒反應；縮到 0.5 公尺，只有剛好點在線上才算。
// Android 的折線本來就只有點在線上才算，不用設定。
const MAP_PROPERTIES = Platform.OS === 'ios' ? { polylineTapThreshold: 0.5 } : undefined;

// 跟船上韌體 REGION_RADIUS_MIN_M / MAX 對齊（韌體允許到 100m，App 這邊先限制在比較實際的 60m）
const RADIUS_STEP = 2;
const RADIUS_MIN = 3;
const RADIUS_MAX = 60;

const REGION_PHASE_LABELS = {
  planning: '等待 GPS 定位、規劃路線中',
  transit: '開往清掃範圍中',
  scanning: '清掃中',
};

async function fetchWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export default function WaypointMapScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [motorIp, setMotorIp] = useState('');
  const [connectionStatus, setConnectionStatus] = useState('unknown'); // unknown | checking | connected | unreachable
  const [points, setPoints] = useState([]); // [{ id, latitude, longitude }], 依點擊順序排列
  const [sendResult, setSendResult] = useState('');
  const [status, setStatus] = useState(null); // 從 /status 讀回來的最新狀態

  // 點地圖時要做什麼：
  //   'waypoints' = 加航點（原本的功能）
  //   'circle'    = 標記圓形清掃範圍的中心點
  //   'polygon'   = 加一個多邊形清掃範圍的角
  //   'boat'      = 把船（手動擺放的位置）移到點的地方
  const [mapMode, setMapMode] = useState('waypoints');
  // 手動擺放的船位置：GPS 沒定位時，地圖上的船就畫在這裡（一定會顯示），可以點地圖或用方向鍵移動
  const [simBoat, setSimBoat] = useState(DEFAULT_CENTER);
  // 範圍清掃要用哪一種範圍：跟著最後一次選的範圍模式走（切回「點航點」時保留不變）
  const [scanShape, setScanShape] = useState('circle');
  const [areaPoints, setAreaPoints] = useState([]); // 多邊形的角 [{ id, latitude, longitude }]
  const [regionCenter, setRegionCenter] = useState(null); // { latitude, longitude } 或 null（還沒標記）
  const [regionRadius, setRegionRadius] = useState(10); // 公尺，跟船上韌體 /setregion 的 radius 對齊
  const [regionResult, setRegionResult] = useState(''); // 範圍清掃卡片自己的訊息，不跟航點那張卡片共用
  const [regionPath, setRegionPath] = useState([]); // 船上規劃好的清掃路線 [{ latitude, longitude }]

  const motorIpRef = useRef('');
  const connectionStatusRef = useRef('unknown');

  useEffect(() => {
    motorIpRef.current = motorIp;
  }, [motorIp]);
  useEffect(() => {
    connectionStatusRef.current = connectionStatus;
  }, [connectionStatus]);

  useEffect(() => {
    AsyncStorage.getItem(SIM_BOAT_STORAGE_KEY)
      .then((saved) => {
        const p = saved ? JSON.parse(saved) : null;
        if (p && typeof p.latitude === 'number' && typeof p.longitude === 'number') setSimBoat(p);
      })
      .catch(() => {});
  }, []);

  const moveSimBoat = useCallback((p) => {
    setSimBoat(p);
    AsyncStorage.setItem(SIM_BOAT_STORAGE_KEY, JSON.stringify(p)).catch(() => {});
  }, []);

  // 方向鍵微調：往北/南/東/西移 NUDGE_STEP_M 公尺
  const nudgeSimBoat = (dNorth, dEast) => {
    const lat = simBoat.latitude + dNorth / M_PER_DEG_LAT;
    const lng = simBoat.longitude + dEast / (M_PER_DEG_LAT * Math.cos((simBoat.latitude * Math.PI) / 180));
    moveSimBoat({ latitude: lat, longitude: lng });
  };

  useEffect(() => {
    AsyncStorage.getItem(MOTOR_IP_STORAGE_KEY)
      .then((saved) => {
        if (saved) {
          setMotorIp(saved);
          motorIpRef.current = saved;
        }
      })
      .catch(() => {});
  }, []);

  const persistMotorIp = () => {
    AsyncStorage.setItem(MOTOR_IP_STORAGE_KEY, motorIpRef.current.trim()).catch(() => {});
  };

  const testConnection = async () => {
    const ip = motorIpRef.current.trim();
    if (!ip) return;
    persistMotorIp();
    setConnectionStatus('checking');
    try {
      await fetchWithTimeout(`http://${ip}/`);
      setConnectionStatus('connected');
    } catch (err) {
      setConnectionStatus('unreachable');
    }
  };

  // 每秒讀一次船的狀態（跟船上網頁控制面板顯示的是同一支 /status API），
  // 這樣導航中可以直接在這個畫面看到走到第幾個航點、離目標還有多遠，
  // 同時也拿這個請求順便判斷「現在有沒有連線到船」跟「GPS 有沒有定位到」。
  // 上一個 /status 請求還沒回來就不要再發新的：ESP32 一次只能處理一個請求，連線不好時請求會一直疊上去
  const statusInFlightRef = useRef(false);
  useEffect(() => {
    const timer = setInterval(async () => {
      const ip = motorIpRef.current.trim();
      if (!ip || statusInFlightRef.current) return;
      statusInFlightRef.current = true;
      try {
        const res = await fetchWithTimeout(`http://${ip}/status`);
        const data = await res.json();
        setStatus(data);
        if (connectionStatusRef.current !== 'connected') setConnectionStatus('connected');
      } catch (err) {
        // 讀不到才算真的連不到；連線中/第一次還沒試過時不要被這裡蓋掉
        if (connectionStatusRef.current === 'connected') setConnectionStatus('unreachable');
      } finally {
        statusInFlightRef.current = false;
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // 船開始範圍清掃、規劃好路線之後，抓一次完整路線畫在地圖上。
  // 只在「清掃中、船上已經有路線、App 這邊還沒有路線（或圓心/點數變了）」時才抓，不要每秒重抓。
  const regionActiveOnBoat = !!status?.regionActive;
  const pathPointCount = status?.regionPointCount ?? 0;
  const pathCenterKey = status ? `${status.regionCenterLat},${status.regionCenterLng}` : '';
  const needPath = regionPath.length === 0;
  useEffect(() => {
    if (!regionActiveOnBoat || pathPointCount <= 0) return;
    const ip = motorIpRef.current.trim();
    if (!ip) return;
    let cancelled = false;
    fetchWithTimeout(`http://${ip}/regionpath`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || !Array.isArray(data?.points)) return;
        setRegionPath(data.points.map((p) => ({ latitude: p.lat, longitude: p.lng })));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [regionActiveOnBoat, pathPointCount, pathCenterKey, needPath]);

  const handleMapClick = useCallback((event) => {
    const coords = event?.coordinates;
    if (!coords) return;
    if (mapMode === 'boat') {
      moveSimBoat({ latitude: coords.latitude, longitude: coords.longitude });
      return;
    }
    if (mapMode === 'circle') {
      // 圓形範圍：點地圖是「重新標記」中心點，不是累加，一次只會有一個清掃範圍
      setRegionCenter({ latitude: coords.latitude, longitude: coords.longitude });
      return;
    }
    if (mapMode === 'polygon') {
      // 多邊形範圍：每點一下加一個角，順序不重要（船只用最外圈）
      setAreaPoints((prev) => {
        if (prev.length >= MAX_AREA_VERTICES) return prev;
        return [...prev, { id: `${Date.now()}-${prev.length}`, latitude: coords.latitude, longitude: coords.longitude }];
      });
      return;
    }
    setPoints((prev) => {
      if (prev.length >= MAX_WAYPOINTS) return prev; // 超過船的上限就不再加，避免多點被船端忽略卻不知道
      return [...prev, { id: `${Date.now()}-${prev.length}`, latitude: coords.latitude, longitude: coords.longitude }];
    });
  }, [mapMode, moveSimBoat]);

  const adjustRadius = (delta) => {
    setRegionRadius((prev) => Math.min(RADIUS_MAX, Math.max(RADIUS_MIN, prev + delta)));
  };
  const clearRegion = () => setRegionCenter(null);
  const undoAreaPoint = () => setAreaPoints((prev) => prev.slice(0, -1));
  const clearArea = () => setAreaPoints([]);

  const switchMapMode = (mode) => {
    setMapMode(mode);
    if (mode === 'circle' || mode === 'polygon') setScanShape(mode);
  };

  // 按開始之前的預覽：用跟船上一樣的演算法先算出範圍跟掃描線
  const circlePlan = useMemo(
    () => (regionCenter ? planCircle(regionCenter, regionRadius) : null),
    [regionCenter, regionRadius]
  );
  const polygonPlan = useMemo(() => (areaPoints.length > 0 ? planPolygon(areaPoints) : null), [areaPoints]);

  const undoLastPoint = () => {
    setPoints((prev) => prev.slice(0, -1));
  };

  const clearAllPoints = () => {
    setPoints([]);
  };

  const removePoint = (id) => {
    setPoints((prev) => prev.filter((p) => p.id !== id));
  };

  // 把目前點好的航點清單，照順序送到船上的 /setwaypoints
  const sendWaypointsToBoat = async () => {
    const ip = motorIpRef.current.trim();
    if (!ip) {
      setSendResult('尚未設定馬達 ESP32 的 IP，請先到「船體控制」畫面輸入');
      return;
    }
    if (points.length === 0) {
      setSendResult('還沒點任何航點');
      return;
    }
    setSendResult('傳送中...');
    try {
      const body = JSON.stringify({ points: points.map((p) => ({ lat: p.latitude, lng: p.longitude })) });
      const res = await fetchWithTimeout(`http://${ip}/setwaypoints`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      const text = await res.text();
      setSendResult(res.ok ? `已送出：${text}` : `船端回應錯誤：${text}`);
    } catch (err) {
      setSendResult(`傳送失敗：${err.message}`);
    }
  };

  const startWaypointNav = async () => {
    const ip = motorIpRef.current.trim();
    if (!ip) return;
    try {
      const res = await fetchWithTimeout(`http://${ip}/startwaypoints`);
      const text = await res.text();
      setSendResult(res.ok ? '已開始航點導航' : `船端回應：${text}`);
    } catch (err) {
      setSendResult(`送出失敗：${err.message}`);
    }
  };

  const stopBoat = async () => {
    const ip = motorIpRef.current.trim();
    if (!ip) return;
    try {
      await fetchWithTimeout(`http://${ip}/stop`);
      setSendResult('已送出停止指令');
    } catch (err) {
      setSendResult(`送出失敗：${err.message}`);
    }
  };

  // 開始範圍清掃：一個按鈕做完兩件事——先把畫面上現在的範圍送到船上（圓形 /setregion、多邊形 /setarea），
  // 成功了才呼叫 /startregionscan。合成一步是為了避免「改了範圍但忘了重新送出」，
  // 結果船用的是舊範圍、跟地圖上畫的對不起來。
  const startRegionScanOnBoat = async () => {
    const ip = motorIpRef.current.trim();
    if (!ip) {
      setRegionResult('尚未設定馬達 ESP32 的 IP，請先在上面輸入');
      return;
    }
    let setUrl;
    let body;
    if (scanShape === 'circle') {
      if (!regionCenter) {
        setRegionResult('還沒標記中心點：先切到「圓形」模式，再點地圖');
        return;
      }
      setUrl = `http://${ip}/setregion`;
      body = JSON.stringify({ lat: regionCenter.latitude, lng: regionCenter.longitude, radius: regionRadius });
    } else {
      if (!polygonPlan?.ok) {
        setRegionResult(polygonPlan ? polygonPlan.error : '還沒點範圍：先切到「多邊形」模式，在地圖上點至少 3 個角');
        return;
      }
      setUrl = `http://${ip}/setarea`;
      body = JSON.stringify({ points: areaPoints.map((p) => ({ lat: p.latitude, lng: p.longitude })) });
    }
    setRegionResult('傳送範圍中...');
    try {
      const setRes = await fetchWithTimeout(setUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      const setText = await setRes.text();
      if (!setRes.ok) {
        setRegionResult(`設定範圍失敗：${setText}`);
        return;
      }
      setRegionPath([]); // 舊路線作廢，等船規劃好新路線再抓
      const startRes = await fetchWithTimeout(`http://${ip}/startregionscan`);
      const startText = await startRes.text();
      setRegionResult(
        startRes.ok ? '已開始範圍清掃：船會先開到範圍邊緣，掃完自動返航' : `開始失敗：${startText}`
      );
    } catch (err) {
      setRegionResult(`傳送失敗：${err.message}`);
    }
  };

  const stopRegionScan = async () => {
    const ip = motorIpRef.current.trim();
    if (!ip) return;
    try {
      await fetchWithTimeout(`http://${ip}/stop`);
      setRegionResult('已送出停止指令');
    } catch (err) {
      setRegionResult(`送出失敗：${err.message}`);
    }
  };

  const waypointMarkers = points.map((p, idx) => ({
    id: p.id,
    coordinates: { latitude: p.latitude, longitude: p.longitude },
    title: `${idx + 1}`,
  }));

  // 船的位置：GPS 有定位就畫 GPS 的位置；沒定位（或 GPS 模組壞掉）就畫手動擺放的位置，
  // 所以地圖上一定看得到船。手動擺放的會標「手動擺放」，不會跟真的 GPS 位置搞混。
  // （GPS 沒定位時韌體給的 lat/lng 是 0,0，不能拿來畫，會跑到非洲外海）
  const usingRealGps = !!status?.gpsValid;
  const boatMarker = [
    usingRealGps
      ? {
          id: 'boat',
          coordinates: { latitude: status.lat, longitude: status.lng },
          title: '⚓ 船目前位置（GPS）',
          snippet: `方向 ${Number(status.heading).toFixed(0)}°`,
        }
      : {
          id: 'boat',
          coordinates: simBoat,
          title: '⚓ 船（手動擺放位置）',
          snippet: status ? `方向 ${Number(status.heading).toFixed(0)}°` : undefined,
        },
  ];

  const showCircle = scanShape === 'circle' && !!regionCenter;
  const showPolygon = scanShape === 'polygon' && areaPoints.length > 0;

  // 圓形範圍的中心點標記，跟範圍圓圈分開畫（圓圈用 circles prop，中心點另外標個圖示方便辨識）
  const regionCenterMarker = showCircle
    ? [{ id: 'region-center', coordinates: regionCenter, title: '🎯 清掃範圍中心' }]
    : [];

  // 多邊形每個角的標記（角 1、角 2…），順序只是方便辨識，不影響範圍
  const areaMarkers = showPolygon
    ? areaPoints.map((p, idx) => ({
        id: `area-${p.id}`,
        coordinates: { latitude: p.latitude, longitude: p.longitude },
        title: `角${idx + 1}`,
      }))
    : [];

  // ⚠️ 範圍的外框一律用「折線」畫，不用 circles / polygons：
  // expo-maps 的規則是「點在已畫出來的圓形／多邊形裡面」會被當成點到那個圖形（觸發 onCircleClick /
  // onPolygonClick），不會觸發 onMapClick。所以多邊形點到第 3 個角、範圍畫出來之後，再點範圍裡面
  // 或附近就加不了點（看起來像「最多只能點 3 個」）；圓形範圍也是，圈畫出來後在圈內點就沒辦法改中心。
  // 折線只有點在線上才算點到折線（iOS 再把判斷距離從預設 20 公尺縮到 0.5 公尺，見下面 MAP_PROPERTIES），
  // 所以範圍裡面、預覽掃描線之間都還是可以正常點。代價是沒有半透明填色。

  // 清掃範圍外框：圓形用 64 邊形近似，多邊形畫最外圈（船實際用的範圍），都頭尾接起來
  const outlineCoords = showCircle
    ? circleOutline(regionCenter, regionRadius)
    : showPolygon && polygonPlan?.ok
    ? [...polygonPlan.hull, polygonPlan.hull[0]]
    : null;
  const outlinePolylines = outlineCoords
    ? [{ id: 'region-outline', coordinates: outlineCoords, color: colors.accent, width: 3 }]
    : [];

  // 掃描線：清掃中畫船上回傳的真正路線（黃色、有順序）；還沒開始時畫預覽的掃描線（白色、只有線沒有順序）
  // 欄位兩個平台一樣（coordinates/color/width）
  const scanningNow = !!status?.regionActive && regionPath.length >= 2;
  const previewPlan = scanShape === 'circle' ? (showCircle ? circlePlan : null) : polygonPlan?.ok ? polygonPlan : null;
  const scanPolylines = scanningNow
    ? [{ id: 'region-path', coordinates: regionPath, color: '#FBBF24', width: 3 }]
    : (previewPlan?.lines ?? []).map((line, i) => ({
        id: `preview-${i}`,
        coordinates: line,
        color: 'rgba(255,255,255,0.75)',
        width: 2,
      }));
  const regionPolylines = [...outlinePolylines, ...scanPolylines];

  const markers = [...waypointMarkers, ...boatMarker, ...regionCenterMarker, ...areaMarkers];

  const MapComponent = Platform.OS === 'ios' ? AppleMaps.View : GoogleMaps.View;

  const connectionMeta = {
    connected: { label: '已連接', color: colors.statusGood },
    checking: { label: '檢查中', color: colors.statusMedium },
    unreachable: { label: '連不到', color: colors.statusBad },
    unknown: { label: '未連接', color: colors.statusBad },
  }[connectionStatus];

  const MODE_LABELS = {
    manual: '手動控制',
    cruising: '自動巡航中',
    returning: '返航中',
    waypoints: '航點導航中',
    regionscan: '範圍清掃中',
  };

  const gpsMeta = status
    ? status.gpsValid
      ? { label: `已定位（衛星數 ${status.satellites}）`, color: colors.statusGood }
      : { label: '未定位，船用手動擺放位置', color: colors.statusBad }
    : { label: '尚無資料，船用手動擺放位置', color: 'rgba(255,255,255,0.4)' };

  return (
    <LinearGradient colors={gradients.background} style={styles.flex}>
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.title}>航點導航</Text>
        <View style={styles.connectionBadge}>
          <View style={[styles.connectionDot, { backgroundColor: connectionMeta.color }]} />
          <Text style={styles.connectionText}>{connectionMeta.label}</Text>
        </View>
      </View>

      {/* 船的連線狀態、GPS 定位狀態，兩個都用顏色點＋文字清楚標示，不用等點進狀態卡才看得到 */}
      <View style={styles.statusStrip}>
        <View style={styles.statusStripItem}>
          <Ionicons name="hardware-chip-outline" size={14} color="rgba(255,255,255,0.7)" />
          <View style={[styles.statusStripDot, { backgroundColor: connectionMeta.color }]} />
          <Text style={styles.statusStripText}>ESP32：{connectionMeta.label}</Text>
        </View>
        <View style={styles.statusStripItem}>
          <Ionicons name="locate-outline" size={14} color="rgba(255,255,255,0.7)" />
          <View style={[styles.statusStripDot, { backgroundColor: gpsMeta.color }]} />
          <Text style={styles.statusStripText}>GPS：{gpsMeta.label}</Text>
        </View>
      </View>

      {/* 切換「點地圖」的意義：點航點（依序開過去）、標記圓形範圍中心、或加多邊形範圍的角 */}
      <View style={styles.modeToggleRow}>
        {[
          { key: 'waypoints', label: '點航點' },
          { key: 'circle', label: '圓形' },
          { key: 'polygon', label: '多邊形' },
          { key: 'boat', label: '移動船' },
        ].map((m) => (
          <TouchableOpacity
            key={m.key}
            style={[styles.modeToggleButton, mapMode === m.key && styles.modeToggleButtonActive]}
            onPress={() => switchMapMode(m.key)}
            activeOpacity={0.85}
          >
            <Text style={[styles.modeToggleText, mapMode === m.key && styles.modeToggleTextActive]}>{m.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.mapWrapper}>
        <MapComponent
          style={styles.map}
          cameraPosition={CAMERA_POSITION}
          markers={markers}
          polylines={regionPolylines}
          properties={MAP_PROPERTIES}
          onMapClick={handleMapClick}
        />
        <View style={styles.mapHint}>
          <Text style={styles.mapHintText}>
            {mapMode === 'waypoints'
              ? `在地圖上點選要讓船依序開過去的位置（最多 ${MAX_WAYPOINTS} 個點）`
              : mapMode === 'circle'
              ? '在地圖上點一下，設定圓形範圍的中心點（下面卡片可以調整半徑）'
              : mapMode === 'polygon'
              ? `沿著要清掃的水域點出範圍的角（3~${MAX_AREA_VERTICES} 個，順序不重要）`
              : '點地圖把船移過去；下面的方向鍵可以一次微調 2 公尺'}
          </Text>
        </View>
      </View>

      <ScrollView style={styles.content} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
        {mapMode === 'boat' && (
          <GlassCard style={styles.card}>
            <Text style={styles.cardTitle}>移動船（手動擺放位置）</Text>
            <Text style={styles.noticeText}>
              {usingRealGps
                ? '目前 GPS 有定位，地圖上顯示的是 GPS 位置；手動擺放的位置要等 GPS 沒定位時才會用到。'
                : 'GPS 沒定位，地圖上的船畫在這個手動擺放的位置。點地圖可以直接移過去，或用下面方向鍵微調。'}
            </Text>
            <View style={styles.nudgePad}>
              <TouchableOpacity style={[styles.nudgeButton, styles.nudgeUp]} onPress={() => nudgeSimBoat(NUDGE_STEP_M, 0)}>
                <Ionicons name="chevron-up" size={22} color="#FFFFFF" />
              </TouchableOpacity>
              <TouchableOpacity style={[styles.nudgeButton, styles.nudgeLeft]} onPress={() => nudgeSimBoat(0, -NUDGE_STEP_M)}>
                <Ionicons name="chevron-back" size={22} color="#FFFFFF" />
              </TouchableOpacity>
              <TouchableOpacity style={[styles.nudgeButton, styles.nudgeRight]} onPress={() => nudgeSimBoat(0, NUDGE_STEP_M)}>
                <Ionicons name="chevron-forward" size={22} color="#FFFFFF" />
              </TouchableOpacity>
              <TouchableOpacity style={[styles.nudgeButton, styles.nudgeDown]} onPress={() => nudgeSimBoat(-NUDGE_STEP_M, 0)}>
                <Ionicons name="chevron-down" size={22} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
            <Text style={styles.statusLineMuted}>
              上＝往北、右＝往東，每按一次 {NUDGE_STEP_M} 公尺　目前：{simBoat.latitude.toFixed(6)}, {simBoat.longitude.toFixed(6)}
            </Text>
          </GlassCard>
        )}

        <GlassCard style={styles.card}>
          <Text style={styles.ipLabel}>馬達 ESP32 位址</Text>
          <View style={styles.ipRow}>
            <TextInput
              style={styles.ipInput}
              placeholder="例如 172.20.10.5"
              placeholderTextColor="rgba(255,255,255,0.45)"
              value={motorIp}
              onChangeText={setMotorIp}
              onBlur={persistMotorIp}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="numbers-and-punctuation"
            />
            <TouchableOpacity style={styles.testButton} onPress={testConnection} activeOpacity={0.85}>
              <Text style={styles.testButtonText}>測試連線</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.noticeText}>跟「船體控制」頁共用同一組 IP，改這裡那邊也會一起更新。</Text>
        </GlassCard>

        <GlassCard style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardTitle}>航點清單（{points.length}/{MAX_WAYPOINTS}）</Text>
            <View style={styles.cardHeaderButtons}>
              <TouchableOpacity onPress={undoLastPoint} style={styles.smallButton}>
                <Text style={styles.smallButtonText}>復原上一點</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={clearAllPoints} style={[styles.smallButton, styles.smallButtonDanger]}>
                <Text style={styles.smallButtonText}>全部清空</Text>
              </TouchableOpacity>
            </View>
          </View>

          {points.length === 0 ? (
            <Text style={styles.emptyText}>還沒有點任何航點，先在上面地圖點幾個位置</Text>
          ) : (
            points.map((p, idx) => (
              <View key={p.id} style={styles.pointRow}>
                <Text style={styles.pointLabel}>
                  {idx + 1}. {p.latitude.toFixed(6)}, {p.longitude.toFixed(6)}
                </Text>
                <TouchableOpacity onPress={() => removePoint(p.id)}>
                  <Ionicons name="close-circle" size={20} color="rgba(255,255,255,0.6)" />
                </TouchableOpacity>
              </View>
            ))
          )}
        </GlassCard>

        <GlassCard style={styles.card}>
          <Text style={styles.cardTitle}>導航操作</Text>
          <View style={styles.actionRow}>
            <TouchableOpacity style={styles.actionButton} onPress={sendWaypointsToBoat}>
              <Text style={styles.actionButtonText}>送出航點清單</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.actionButton} onPress={startWaypointNav}>
              <Text style={styles.actionButtonText}>開始航點導航</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.actionButton, styles.stopButton]} onPress={stopBoat}>
              <Text style={styles.actionButtonText}>停止</Text>
            </TouchableOpacity>
          </View>
          {!!sendResult && <Text style={styles.resultText}>{sendResult}</Text>}
        </GlassCard>

        <GlassCard style={styles.card}>
          <Text style={styles.cardTitle}>範圍清掃（{scanShape === 'circle' ? '圓形' : '多邊形'}）</Text>
          <Text style={styles.noticeText}>
            上面切到「圓形」或「多邊形」就會換成那一種（以最後選的為準），設定好後按開始。
            船會先開到範圍邊緣，沿著一條條平行線來回清掃，掃完自動返航到出發點。
            地圖上的白線是預計的掃描線；開始後會換成船實際規劃的黃色路線。
          </Text>
          {scanShape === 'circle' ? (
            <>
              {regionCenter ? (
                <Text style={styles.pointLabel}>
                  中心：{regionCenter.latitude.toFixed(6)}, {regionCenter.longitude.toFixed(6)}
                </Text>
              ) : (
                <Text style={styles.emptyText}>尚未標記中心點</Text>
              )}
              <View style={styles.radiusRow}>
                <Text style={styles.radiusLabel}>半徑：{regionRadius} m</Text>
                <View style={styles.radiusButtons}>
                  <TouchableOpacity style={styles.smallButton} onPress={() => adjustRadius(-RADIUS_STEP)}>
                    <Text style={styles.smallButtonText}>－</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.smallButton} onPress={() => adjustRadius(RADIUS_STEP)}>
                    <Text style={styles.smallButtonText}>＋</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={clearRegion} style={[styles.smallButton, styles.smallButtonDanger]}>
                    <Text style={styles.smallButtonText}>清除標記</Text>
                  </TouchableOpacity>
                </View>
              </View>
              {circlePlan && <Text style={styles.statusLineMuted}>預計 {circlePlan.lines.length} 條掃描線</Text>}
            </>
          ) : (
            <>
              <View style={styles.radiusRow}>
                <Text style={styles.radiusLabel}>
                  已點 {areaPoints.length}/{MAX_AREA_VERTICES} 個角
                </Text>
                <View style={styles.radiusButtons}>
                  <TouchableOpacity style={styles.smallButton} onPress={undoAreaPoint}>
                    <Text style={styles.smallButtonText}>復原上一點</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={clearArea} style={[styles.smallButton, styles.smallButtonDanger]}>
                    <Text style={styles.smallButtonText}>全部清空</Text>
                  </TouchableOpacity>
                </View>
              </View>
              {!polygonPlan ? (
                <Text style={styles.emptyText}>還沒點任何角：切到「多邊形」，沿著水域點出範圍</Text>
              ) : polygonPlan.ok ? (
                <>
                  <Text style={styles.statusLineMuted}>
                    最外圈 {polygonPlan.hull.length} 個角、預計 {polygonPlan.lines.length} 條掃描線（沿長邊方向）
                  </Text>
                  {polygonPlan.ignoredCount > 0 && (
                    <Text style={styles.warnText}>
                      有 {polygonPlan.ignoredCount} 個點在範圍裡面，不會影響邊界（船只用最外圈的點圍範圍）
                    </Text>
                  )}
                </>
              ) : (
                <Text style={styles.warnText}>{polygonPlan.error}</Text>
              )}
              <Text style={styles.statusLineMuted}>
                提醒：GPS 有 2~5 公尺誤差，邊界的點請往水面內縮 3~5 公尺，不要貼著岸邊或步道點。
              </Text>
            </>
          )}
          <View style={[styles.actionRow, styles.regionActionRow]}>
            <TouchableOpacity style={styles.actionButton} onPress={startRegionScanOnBoat}>
              <Text style={styles.actionButtonText}>開始範圍清掃</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.actionButton, styles.stopButton]} onPress={stopRegionScan}>
              <Text style={styles.actionButtonText}>停止</Text>
            </TouchableOpacity>
          </View>
          {!!regionResult && <Text style={styles.resultText}>{regionResult}</Text>}
        </GlassCard>

        <GlassCard style={styles.card}>
          <Text style={styles.cardTitle}>船目前狀態</Text>
          {status ? (
            <>
              <Text style={styles.statusLine}>模式：{MODE_LABELS[status.mode] || status.mode}　方向：{Number(status.heading).toFixed(0)}°</Text>
              <View style={styles.gpsBadgeRow}>
                <View style={[styles.gpsBadgeDot, { backgroundColor: gpsMeta.color }]} />
                <Text style={styles.statusLine}>GPS 定位：{gpsMeta.label}</Text>
              </View>
              {status.gpsValid ? (
                <Text style={styles.statusLine}>
                  船目前座標：{Number(status.lat).toFixed(6)}, {Number(status.lng).toFixed(6)}
                  （地圖上標成「⚓ 船目前位置（GPS）」，如果畫面上看不到，表示船不在目前顯示的地圖範圍內，可以手動縮小/拖曳地圖找過去）
                </Text>
              ) : (
                <Text style={styles.statusLine}>
                  GPS 沒定位，地圖上的船是手動擺放的位置（切到「移動船」可以移動）
                </Text>
              )}
              <Text style={styles.statusLineMuted}>
                GPS 訊號品質：累計字元數 {status.gpsChars}　正常句數 {status.gpsPassed}　壞掉句數 {status.gpsFailed}
              </Text>
              {status.waypointCount > 0 && (
                <Text style={styles.statusLine}>
                  航點進度：{status.waypointIndex}/{status.waypointCount}　距離目標：{Number(status.distToWaypoint).toFixed(1)}m
                </Text>
              )}
              {status.regionActive && (
                <Text style={styles.statusLine}>
                  範圍清掃（{status.regionShape === 'polygon' ? '多邊形' : '圓形'}）：{REGION_PHASE_LABELS[status.regionPhase] || status.regionPhase}
                  {status.regionPointCount > 0
                    ? `　掃描點 ${status.regionPointIndex}/${status.regionPointCount}　離下一點 ${Number(
                        status.distToRegionPoint
                      ).toFixed(1)}m`
                    : ''}
                </Text>
              )}
            </>
          ) : (
            <Text style={styles.emptyText}>
              {motorIp ? '連線中或讀不到船的狀態…' : '先輸入上面的馬達 ESP32 位址並測試連線'}
            </Text>
          )}
        </GlassCard>
      </ScrollView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 12,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 18, fontWeight: '700', color: '#FFFFFF' },
  connectionBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  connectionDot: { width: 7, height: 7, borderRadius: 4, marginRight: 6 },
  connectionText: { fontSize: 11, color: 'rgba(255,255,255,0.85)', fontWeight: '600' },
  // 連線狀態、GPS 定位狀態，放在地圖正上方，不用滑到下面卡片才看得到
  statusStrip: {
    flexDirection: 'row',
    gap: 16,
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  statusStripItem: { flexDirection: 'row', alignItems: 'center' },
  statusStripDot: { width: 6, height: 6, borderRadius: 3, marginLeft: 6, marginRight: 6 },
  statusStripText: { fontSize: 12, color: 'rgba(255,255,255,0.85)', fontWeight: '600' },
  modeToggleRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  modeToggleButton: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  modeToggleButtonActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  nudgePad: { width: 156, height: 156, alignSelf: 'center', marginTop: 12, marginBottom: 6 },
  nudgeButton: {
    position: 'absolute',
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nudgeUp: { top: 0, left: 54 },
  nudgeLeft: { top: 54, left: 0 },
  nudgeRight: { top: 54, left: 108 },
  nudgeDown: { top: 108, left: 54 },
  modeToggleText: { fontSize: 12, fontWeight: '700', color: 'rgba(255,255,255,0.75)', textAlign: 'center' },
  modeToggleTextActive: { color: '#1E3A8A' },
  mapWrapper: { height: 320, marginHorizontal: 20, borderRadius: 16, overflow: 'hidden' },
  map: { flex: 1 },
  mapHint: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(11,30,63,0.75)',
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  mapHintText: { color: '#FFFFFF', fontSize: 11, textAlign: 'center' },
  content: { flex: 1, paddingHorizontal: 20 },
  card: { marginTop: 16 },
  cardHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  cardHeaderButtons: { flexDirection: 'row', gap: 8 },
  cardTitle: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  smallButton: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginLeft: 8,
  },
  smallButtonDanger: { backgroundColor: 'rgba(248,113,113,0.22)' },
  smallButtonText: { color: '#FFFFFF', fontSize: 11, fontWeight: '600' },
  emptyText: { color: 'rgba(255,255,255,0.6)', fontSize: 12 },
  pointRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  pointLabel: { color: 'rgba(255,255,255,0.85)', fontSize: 12, fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace' }) },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4 },
  actionButton: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  stopButton: { backgroundColor: 'rgba(248,113,113,0.85)' },
  actionButtonText: { color: '#1E3A8A', fontSize: 12, fontWeight: '700' },
  resultText: { color: 'rgba(255,255,255,0.75)', fontSize: 11, marginTop: 10 },
  radiusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
  },
  radiusLabel: { color: 'rgba(255,255,255,0.85)', fontSize: 13, fontWeight: '600' },
  radiusButtons: { flexDirection: 'row', alignItems: 'center' },
  regionActionRow: { marginTop: 12 },
  warnText: { color: '#FBBF24', fontSize: 11, lineHeight: 16, marginTop: 6 },
  statusLine: { color: 'rgba(255,255,255,0.85)', fontSize: 12, marginTop: 4 },
  statusLineMuted: { color: 'rgba(255,255,255,0.55)', fontSize: 11, marginTop: 6 },
  gpsBadgeRow: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  gpsBadgeDot: { width: 7, height: 7, borderRadius: 4, marginRight: 6 },
  // 以下跟 boat-control.js 的 IP 輸入區塊同一套樣式，兩邊看起來一致
  ipLabel: { fontSize: 12, fontWeight: '700', color: 'rgba(255,255,255,0.85)', marginBottom: 8 },
  ipRow: { flexDirection: 'row', alignItems: 'center' },
  ipInput: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: '#FFFFFF',
    fontSize: 14,
    marginRight: 10,
  },
  testButton: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  testButtonText: { color: '#1E3A8A', fontSize: 12, fontWeight: '700' },
  noticeText: { fontSize: 11, lineHeight: 16, color: 'rgba(255,255,255,0.7)', marginTop: 10 },
});
