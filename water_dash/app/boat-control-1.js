import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  PanResponder,
  ScrollView,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';

import GlassCard from '../components/GlassCard';
import { gradients, colors } from '../constants/theme';

// 十字方向鍵的 5 個按鈕，row/col 決定在 3x3 格子裡的位置（中心是停止鍵）。
// key 故意跟馬達 ESP32 那邊的路由同名（forward/backward/left/right/stop），
// 這樣送指令時不用額外做一層對照表。
const DIRECTIONS = {
  forward: { icon: 'chevron-up', label: '前進', row: 0, col: 1 },
  left: { icon: 'chevron-back', label: '左轉', row: 1, col: 0 },
  stop: { icon: 'square', label: '停止', row: 1, col: 1 },
  right: { icon: 'chevron-forward', label: '右轉', row: 1, col: 2 },
  backward: { icon: 'chevron-down', label: '後退', row: 2, col: 1 },
};

// ⛔ 後退暫時封印：馬達反轉會讓馬達壞掉，先全部停用。
// 方向鍵的「後退」會顯示成鎖住、按了不會送指令；搖桿往下拉也只會停船，不會後退。
// 船上韌體那邊也同步擋掉了（/backward 一律當成停止），就算從別的地方送指令也不會反轉。
// 之後硬體確定可以安全反轉，把這裡改成 false，韌體的 BACKWARD_DISABLED 也要一起改。
const BACKWARD_DISABLED = true;

const GRID_CELL = 64;
const BUTTON_SIZE = 56;

const JOYSTICK_SIZE = 160;
const JOYSTICK_HANDLE_SIZE = 56;
const JOYSTICK_MAX_OFFSET = (JOYSTICK_SIZE - JOYSTICK_HANDLE_SIZE) / 2;
const JOYSTICK_DEAD_ZONE = JOYSTICK_MAX_OFFSET * 0.25;

const SPEED_TRACK_WIDTH = 240;
const SPEED_HANDLE_SIZE = 26;
// 馬達 ESP32 的 /setspeed 吃 100~255，App 上的滑桿顯示 0~100%，兩邊要互相換算
const MOTOR_SPEED_MIN = 100;
const MOTOR_SPEED_MAX = 255;

const MOTOR_IP_STORAGE_KEY = 'boat_motor_esp32_ip';
const FETCH_TIMEOUT_MS = 3000;

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

// 帶逾時的 fetch：本機網路裝置斷線或沒反應時，不要讓請求無限卡住
async function fetchWithTimeout(url, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// 搖桿偏移量 -> 對應到馬達支援的 5 種離散動作（硬體只支援前進/後退/左轉/右轉/停止，
// 沒有真正的連續轉向，所以搖桿本質上也是在挑最接近的方向）
function resolveJoystickDirection(dx, dy) {
  if (Math.abs(dx) < JOYSTICK_DEAD_ZONE && Math.abs(dy) < JOYSTICK_DEAD_ZONE) return 'stop';
  if (Math.abs(dy) >= Math.abs(dx)) {
    if (dy < 0) return 'forward';
    return BACKWARD_DISABLED ? 'stop' : 'backward'; // 後退封印中：往下拉只會停船
  }
  return dx < 0 ? 'left' : 'right';
}

export default function BoatControlScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [motorIp, setMotorIp] = useState('');
  const [connectionStatus, setConnectionStatus] = useState('unknown'); // unknown | checking | connected | unreachable
  const [activeDirection, setActiveDirection] = useState(null);
  const [joystickOffset, setJoystickOffset] = useState({ x: 0, y: 0 });
  const [speed, setSpeed] = useState(50);
  const [status, setStatus] = useState(null); // 從 /status 讀回來的，用來顯示目前是不是在自動巡航中
  const [autoResult, setAutoResult] = useState(''); // 自動巡航按鈕的回應（例如返航失敗的原因）
  // 拖搖桿、拖速度條的時候暫時鎖住外層 ScrollView，不然手指上下拖會被當成在捲動畫面
  const [scrollEnabled, setScrollEnabled] = useState(true);

  const motorIpRef = useRef(motorIp);
  const speedRef = useRef(speed);
  const speedGestureStartRef = useRef(speed);
  const lastJoystickDirectionRef = useRef('stop');

  useEffect(() => {
    motorIpRef.current = motorIp;
  }, [motorIp]);
  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  // 開啟畫面時，把上次輸入過的 ESP32 IP 讀回來，不用每次都重打
  useEffect(() => {
    AsyncStorage.getItem(MOTOR_IP_STORAGE_KEY)
      .then((saved) => {
        if (saved) setMotorIp(saved);
      })
      .catch(() => {});
  }, []);

  const persistMotorIp = () => {
    AsyncStorage.setItem(MOTOR_IP_STORAGE_KEY, motorIpRef.current).catch(() => {});
  };

  // 真正送指令給馬達 ESP32。path 是路由（forward/stop/...）或帶參數的字串（setspeed?val=...）
  // 回傳 { ok, text }，需要顯示結果的地方（例如返航）可以拿來用
  const sendMotorCommand = async (path) => {
    const ip = motorIpRef.current.trim();
    if (!ip) {
      console.log('[船體控制] 尚未輸入馬達 ESP32 的 IP，指令不會送出');
      return { ok: false, text: '尚未輸入馬達 ESP32 的 IP' };
    }
    try {
      const res = await fetchWithTimeout(`http://${ip}/${path}`);
      setConnectionStatus('connected');
      const text = await res.text();
      return { ok: res.ok, text };
    } catch (err) {
      console.log('[船體控制] 指令送出失敗：', err.message);
      setConnectionStatus('unreachable');
      return { ok: false, text: `送出失敗：${err.message}` };
    }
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

  // 每秒讀一次船的狀態，用來顯示現在是手動、割草機巡航、返航還是航點導航中，
  // 這樣按下「開始巡航」之後可以直接在畫面上看到真的有切換過去，不是按了沒反應。
  // 上一個 /status 請求還沒回來就不要再發新的：ESP32 一次只能處理一個請求，
  // 連線不好時請求會一直疊上去，反而讓方向鍵的指令排隊、船反應變慢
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
      } catch (err) {
        // 讀不到就維持上一次畫面，不要一直跳錯誤訊息干擾操作
      } finally {
        statusInFlightRef.current = false;
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // 割草機式自動巡航：開始/返航/停止，直接重用 sendMotorCommand，
  // 路由名稱對應韌體裡的 /autocruise、/returnhome、/stop。
  const runAutoCommand = async (path, okText) => {
    const { ok, text } = await sendMotorCommand(path);
    setAutoResult(ok ? okText : text);
  };
  const startAutoCruise = () => runAutoCommand('autocruise', '已開始巡航');
  const startReturnHome = () => runAutoCommand('returnhome', '已開始返航');
  const stopAutoMode = () => runAutoCommand('stop', '已停止');

  const handleDirectionPressIn = (key) => {
    if (key === 'backward' && BACKWARD_DISABLED) return; // 後退封印中，按了不做任何事
    setActiveDirection(key);
    sendMotorCommand(key); // key 直接對應 ESP32 路由：forward/backward/left/right/stop
  };

  const handleDirectionPressOut = () => {
    setActiveDirection(null);
    sendMotorCommand('stop');
  };

  // 搖桿放開、或手勢被系統中途搶走（例如被外層 ScrollView 拿去捲動）時，都要送停止。
  // 原本只處理「放開」：在 ScrollView 裡上下拖搖桿時，手勢可能被捲動搶走，
  // 這時候不會收到 release，船會一直維持最後的方向（例如一直往前開）。
  const releaseJoystick = () => {
    setJoystickOffset({ x: 0, y: 0 });
    if (lastJoystickDirectionRef.current !== 'stop') {
      sendMotorCommand('stop');
    }
    lastJoystickDirectionRef.current = 'stop';
    setActiveDirection(null);
    setScrollEnabled(true);
  };

  const joystickResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => setScrollEnabled(false),
      onPanResponderTerminationRequest: () => false, // 拖搖桿時不讓 ScrollView 把手勢搶走
      onPanResponderTerminate: () => releaseJoystick(),
      onPanResponderMove: (_, gesture) => {
        const dx = clamp(gesture.dx, -JOYSTICK_MAX_OFFSET, JOYSTICK_MAX_OFFSET);
        const dy = clamp(gesture.dy, -JOYSTICK_MAX_OFFSET, JOYSTICK_MAX_OFFSET);
        const distance = Math.sqrt(dx * dx + dy * dy);
        let offsetX = dx;
        let offsetY = dy;
        if (distance > JOYSTICK_MAX_OFFSET) {
          const ratio = JOYSTICK_MAX_OFFSET / distance;
          offsetX = dx * ratio;
          offsetY = dy * ratio;
        }
        setJoystickOffset({ x: offsetX, y: offsetY });

        // 只有在「方向真的換了」才送指令，不要每個像素移動都打一次 HTTP 請求
        const direction = resolveJoystickDirection(offsetX, offsetY);
        if (direction !== lastJoystickDirectionRef.current) {
          lastJoystickDirectionRef.current = direction;
          setActiveDirection(direction === 'stop' ? null : direction);
          sendMotorCommand(direction);
        }
      },
      onPanResponderRelease: () => releaseJoystick(),
    })
  ).current;

  const speedResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        speedGestureStartRef.current = speedRef.current;
        setScrollEnabled(false);
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderTerminate: () => setScrollEnabled(true),
      onPanResponderMove: (_, gesture) => {
        const next = clamp(
          speedGestureStartRef.current + (gesture.dx / SPEED_TRACK_WIDTH) * 100,
          0,
          100
        );
        setSpeed(Math.round(next));
      },
      onPanResponderRelease: () => {
        // 放開才真的送出，拖曳中不要一直打請求（跟原本網頁版 range input 的 onchange 行為一致）
        const motorSpeed = Math.round(
          MOTOR_SPEED_MIN + (speedRef.current / 100) * (MOTOR_SPEED_MAX - MOTOR_SPEED_MIN)
        );
        sendMotorCommand(`setspeed?val=${motorSpeed}`);
        setScrollEnabled(true);
      },
    })
  ).current;

  const speedHandleLeft = (speed / 100) * (SPEED_TRACK_WIDTH - SPEED_HANDLE_SIZE);

  const connectionMeta = {
    connected: { label: '已連接', color: colors.statusGood },
    checking: { label: '檢查中', color: colors.statusMedium },
    unreachable: { label: '連不到', color: colors.statusBad },
    unknown: { label: '未連接', color: colors.statusBad },
  }[connectionStatus];

  const modeLabel = {
    manual: '手動操控',
    cruising: '割草機式巡航中',
    returning: '返航中',
    waypoints: '航點導航中',
    regionscan: '範圍清掃中',
  }[status?.mode] || '尚無資料';

  return (
    <LinearGradient colors={gradients.background} style={styles.flex}>
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.title}>船體控制</Text>
        <View style={styles.connectionBadge}>
          <View style={[styles.connectionDot, { backgroundColor: connectionMeta.color }]} />
          <Text style={styles.connectionText}>{connectionMeta.label}</Text>
        </View>
      </View>

      <ScrollView
        scrollEnabled={scrollEnabled}
        style={styles.flex}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}
        showsVerticalScrollIndicator={false}
      >
        <GlassCard style={styles.noticeCard}>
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
          <Text style={styles.noticeText}>
            IP 位址可以在 ESP32 開機時的序列埠監控視窗裡看到。操作前請先確認船體周圍淨空，避免碰撞。
          </Text>
        </GlassCard>

        {/* 十字方向鍵 */}
        <View style={styles.dpadWrapper}>
          <View style={styles.dpad}>
            {Object.entries(DIRECTIONS).map(([key, dir]) => {
              const locked = key === 'backward' && BACKWARD_DISABLED;
              return (
                <TouchableOpacity
                  key={key}
                  disabled={locked}
                  style={[
                    styles.dpadButton,
                    {
                      top: dir.row * GRID_CELL + (GRID_CELL - BUTTON_SIZE) / 2,
                      left: dir.col * GRID_CELL + (GRID_CELL - BUTTON_SIZE) / 2,
                    },
                    key === 'stop' && styles.dpadStopButton,
                    activeDirection === key && styles.dpadButtonActive,
                    locked && styles.dpadButtonLocked,
                  ]}
                  onPressIn={() => handleDirectionPressIn(key)}
                  onPressOut={handleDirectionPressOut}
                  activeOpacity={0.85}
                >
                  <Ionicons
                    name={locked ? 'lock-closed' : dir.icon}
                    size={key === 'stop' || locked ? 20 : 26}
                    color={locked ? 'rgba(255,255,255,0.35)' : activeDirection === key ? '#1E3A8A' : '#FFFFFF'}
                  />
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <Text style={styles.statusText}>
          目前動作：{activeDirection ? DIRECTIONS[activeDirection].label : '停止'}
        </Text>
        {BACKWARD_DISABLED && (
          <Text style={styles.lockedHint}>後退已停用（馬達反轉會損壞馬達），搖桿往下拉也只會停船</Text>
        )}

        {/* 搖桿模式 */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionLabel}>搖桿模式</Text>
          <View style={styles.joystickBase} {...joystickResponder.panHandlers}>
            <View
              style={[
                styles.joystickHandle,
                {
                  transform: [
                    { translateX: joystickOffset.x },
                    { translateY: joystickOffset.y },
                  ],
                },
              ]}
            />
          </View>
        </View>

        {/* 速度調整 */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionLabel}>速度調整：{speed}%</Text>
          <View style={styles.speedTrack} {...speedResponder.panHandlers}>
            <View style={[styles.speedFill, { width: speedHandleLeft + SPEED_HANDLE_SIZE / 2 }]} />
            <View style={[styles.speedHandle, { left: speedHandleLeft }]} />
          </View>
        </View>

        {/* 割草機式自動巡航：開始巡航會讓船自己走固定方向掉頭的來回路線，
            跟上面手動方向鍵、搖桿是互斥的，按下去之後上面的手動操作就不會生效，
            要恢復手動操控，要先按下面的「停止」或是按手動方向鍵也會自動切回來。 */}
        <GlassCard style={styles.autoCard}>
          <Text style={styles.sectionLabel}>自動巡航（割草機式）</Text>
          <View style={styles.autoRow}>
            <TouchableOpacity style={styles.autoButton} onPress={startAutoCruise} activeOpacity={0.85}>
              <Text style={styles.autoButtonText}>開始巡航</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.autoButton} onPress={startReturnHome} activeOpacity={0.85}>
              <Text style={styles.autoButtonText}>返航</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.autoButton, styles.autoStopButton]}
              onPress={stopAutoMode}
              activeOpacity={0.85}
            >
              <Text style={styles.autoButtonText}>停止</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.modeText}>目前模式：{modeLabel}</Text>
          {!!autoResult && <Text style={styles.autoResultText}>{autoResult}</Text>}
        </GlassCard>
      </ScrollView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 16,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  connectionBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  connectionDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginRight: 6,
  },
  connectionText: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.85)',
    fontWeight: '600',
  },
  content: {
    paddingHorizontal: 20,
    alignItems: 'center',
  },
  noticeCard: {
    width: '100%',
    marginBottom: 28,
  },
  ipLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.85)',
    marginBottom: 8,
  },
  ipRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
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
  testButtonText: {
    color: '#1E3A8A',
    fontSize: 12,
    fontWeight: '700',
  },
  noticeText: {
    fontSize: 11,
    lineHeight: 16,
    color: 'rgba(255,255,255,0.7)',
    marginTop: 10,
  },
  dpadWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dpad: {
    width: GRID_CELL * 3,
    height: GRID_CELL * 3,
    position: 'relative',
  },
  dpadButton: {
    position: 'absolute',
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dpadStopButton: {
    backgroundColor: 'rgba(248,113,113,0.22)',
    borderColor: 'rgba(248,113,113,0.45)',
  },
  dpadButtonLocked: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderColor: 'rgba(255,255,255,0.12)',
    borderStyle: 'dashed',
  },
  lockedHint: {
    marginTop: 6,
    fontSize: 11,
    color: 'rgba(255,255,255,0.5)',
  },
  dpadButtonActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  statusText: {
    marginTop: 16,
    fontSize: 13,
    color: 'rgba(255,255,255,0.85)',
    fontWeight: '600',
  },
  sectionBlock: {
    alignItems: 'center',
    marginTop: 32,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 14,
  },
  joystickBase: {
    width: JOYSTICK_SIZE,
    height: JOYSTICK_SIZE,
    borderRadius: JOYSTICK_SIZE / 2,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  joystickHandle: {
    width: JOYSTICK_HANDLE_SIZE,
    height: JOYSTICK_HANDLE_SIZE,
    borderRadius: JOYSTICK_HANDLE_SIZE / 2,
    backgroundColor: '#FFFFFF',
  },
  speedTrack: {
    width: SPEED_TRACK_WIDTH,
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.22)',
    justifyContent: 'center',
  },
  speedFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 4,
    backgroundColor: colors.accent,
  },
  speedHandle: {
    position: 'absolute',
    top: -(SPEED_HANDLE_SIZE - 8) / 2,
    width: SPEED_HANDLE_SIZE,
    height: SPEED_HANDLE_SIZE,
    borderRadius: SPEED_HANDLE_SIZE / 2,
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: colors.accent,
  },
  autoCard: {
    width: '100%',
    marginTop: 32,
  },
  autoRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  autoButton: {
    flex: 1,
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  autoStopButton: {
    backgroundColor: 'rgba(248,113,113,0.85)',
  },
  autoButtonText: {
    color: '#1E3A8A',
    fontSize: 12,
    fontWeight: '700',
  },
  autoResultText: {
    marginTop: 6,
    fontSize: 11,
    color: 'rgba(255,255,255,0.7)',
  },
  modeText: {
    marginTop: 12,
    fontSize: 12,
    color: 'rgba(255,255,255,0.75)',
    fontWeight: '600',
  },
});
