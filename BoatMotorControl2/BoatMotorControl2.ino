#include <WiFi.h>
#include <WiFiUdp.h>   // 收電腦送過來的 UWB 位置（ESP32 板子套件內建，不用另外安裝）
#include <WebServer.h>
#include <Wire.h>
#include <TinyGPS++.h>
#include <ArduinoJson.h>  // 用來解析 App 傳過來的航點 JSON，記得去程式庫管理員安裝 "ArduinoJson"（作者 Benoit Blanchon）

// ================== 馬達腳位（沿用原本的，沒有改動） ==================
const int PWMA = 25;
const int AIN1 = 26;
const int AIN2 = 27;

const int BIN1 = 14;
const int BIN2 = 18;
const int PWMB = 13;

const int freq = 5000;
const int resolution = 8;
int carSpeed = 200;          // 手動模式預設速度 (100 ~ 255)

// 轉彎時，內側（要轉的那一側）馬達降到 carSpeed 的這個比例，形成弧線轉彎（不是原地自轉）。
// 原本是 0.4（內側只剩外側的 40%），兩邊速度差太大，船轉彎時會往一邊傾、吃水太深，船身會進水，
// 後來改成 0.7（內側是外側的 70%）轉彎比較平穩，但轉彎太寬，所以再調成 0.6（內側是外側的 60%），
// 讓轉向角度大一點點。
// 差速轉彎的半徑大約跟 (1+比例)/(1-比例) 成正比：
//   0.4 → 2.3　　0.6 → 4.0　　0.7 → 5.7
// 也就是 0.6 的轉彎半徑大約是 0.7 的 70%（轉得比較急），但仍是 0.4 的 1.7 倍（比原本平穩）。
// 實際下水測：
//   - 又開始進水 → 調回 0.65 或 0.7
//   - 還是轉太寬 → 再調低一點（例如 0.55），一次調 0.05 就好
const float TURN_SLOWDOWN_RATIO = 0.6;

// 轉彎時內側馬達的最低 PWM。小馬達在水裡推螺旋槳，PWM 太低（例如 190 x 0.4 = 76）會轉不起來，
// 看起來就是「轉彎時有一邊馬達不會動」。量法：手動模式把速度慢慢往上調，記下馬達「剛好能穩定轉起來」
// 的數值，填在這裡（建議再加 10 左右的餘裕）。0 = 不限制（維持原本行為）。
const int MIN_TURN_INNER_PWM = 0;

// 按「左轉」時船實際往右轉（或相反）→ 代表 A、B 兩顆馬達的左右跟程式假設的相反，把這裡改成 true。
// 程式假設：A 馬達（PWMA, 腳位 25）在左邊、B 馬達（PWMB, 腳位 13）在右邊。
// ⚠️ 轉向相反要用這個修，不要用下面的 COMPASS_INVERT_TURN_SIGN（那個會把羅盤角度整個鏡像，
//    跟 GPS 算出來的方位對不起來，航點導航、返航、範圍清掃都會開錯方向）。
const bool SWAP_LEFT_RIGHT_MOTORS = false;

// 後退開關：目前馬達硬體已經修好，可以正常反轉，所以是 false（後退可以用）。
// 如果之後馬達又出問題、反轉會傷到馬達，改成 true 就會整個擋掉後退：
//   - /backward 不會讓馬達反轉，一律當成停止，並回傳 403 告訴 App 原因
//   - 網頁控制面板的 ▼ 按鈕拿掉
//   - runCar() 收到 "backward" 也只會停車（不管指令從哪裡來都不會反轉）
// App 那邊 boat-control.js 也有同名的 BACKWARD_DISABLED，兩邊要一起改。
const bool BACKWARD_DISABLED = false;

String currentStatus = "stop";

// ================== 羅盤校準參數 ==================
const float MAG_OFFSET_X = 435.5;  // 用 compass_calibration.ino 實測的硬鐵偏移量
const float MAG_OFFSET_Y = -311.5; // 用 compass_calibration.ino 實測的硬鐵偏移量

// 安裝角度補償（度）：如果羅盤模組的 X 軸不是朝向「船頭正前方」（例如轉了 90 度或 180 度安裝），
// 可以在這裡加減角度（範圍 -180 ~ 180），讓「船頭朝向正北方」時，序列埠印出的角度剛好是 0 度。
// ⚠️ 這個一定要校正：航點導航、返航、範圍清掃都是拿「羅盤角度」去對「GPS 算出來的方位（0 度 = 正北）」，
//    羅盤的 0 度如果不是正北，船會一直往偏掉的方向開。校正方法：用手機指南針 App 讓船頭對準正北，
//    看序列埠印出的「羅盤角度」是多少，這裡就填它的負值（例如印出 37，就填 -37）。
const float COMPASS_HEADING_OFFSET_DEG = 0.0;

// ================== Wi-Fi：連上手機熱點（跟感測器那顆 ESP32 做法一致） ==================
const char* ssid = "Tagu";          // 手機熱點請務必設為 2.4GHz（已實測可連線）
const char* password = "00000000";  // 密碼至少 8 位數

WebServer server(80);

// ================== 自動巡航用的硬體：羅盤 + GPS，沒有超音波 ==================
// 羅盤模組 GY-271 / QMC5883L，I2C，用 ESP32 預設腳位
const int I2C_SDA = 21;
const int I2C_SCL = 22;
const uint8_t QMC5883L_ADDR = 0x0D;

// GPS 模組 GY-NEO6MV2，用 ESP32 硬體序列埠 UART1
// 模組 TX → 這裡的 GPS_RX_PIN；模組 RX → 這裡的 GPS_TX_PIN（方向是交叉的）
const int GPS_RX_PIN = 16;
const int GPS_TX_PIN = 17;
const uint32_t GPS_BAUD = 9600;

HardwareSerial gpsSerial(1);
TinyGPSPlus gps;

// ================== UWB 定位（GPS 模組壞掉後改用這個） ==================
// 岸邊 3 個 UWB 基站 + 船上的 Tag 量距離，電腦上的接收程式（uwb_receiver 資料夾）算出位置、
// 換算成經緯度，再用 UDP 送到這裡。格式（一個封包一筆 JSON）：
//   {"lat":24.1438589,"lng":120.6847729,"x":0.5,"y":3.0}
// 位置來源的優先順序：UWB（最近 UWB_TIMEOUT_MS 內有收到）> GPS（模組有定位）> 都沒有（自動模式會停船等待）。
// 所以 GPS 修好或換新之後不用改程式，UWB 沒在送的時候會自動改用 GPS。
const uint16_t UWB_UDP_PORT = 8010;        // 電腦送 UWB 位置的 UDP port，要跟接收程式設定的一樣
// 超過這麼久沒收到新的 UWB 位置，就當作 UWB 斷了（自動模式會停船等待）。
// 原本是 1 秒，但接收程式偶爾會丟掉幾筆跳動/缺距離的封包，WiFi 也偶爾延遲，1 秒太容易誤判成斷線，
// App 地圖上的船就會週期性地消失。改成 2 秒：船以每秒約 0.5 公尺計，最多「盲走」約 1 公尺就會停。
const unsigned long UWB_TIMEOUT_MS = 2000;
const float UWB_ARRIVE_RADIUS_M = 1.2;     // 用 UWB 定位時「離目標多近算到了」：UWB 誤差只有幾十公分，
                                           // 不用像 GPS 那樣放寬到 3 公尺，航點、返航、範圍清掃都會更準
WiFiUDP uwbUdp;
bool uwbEverReceived = false;
unsigned long uwbLastMs = 0;
double uwbLat = 0.0, uwbLng = 0.0;
float uwbX = 0, uwbY = 0;                  // 原始公尺座標（以 A1 基站為原點），只拿來顯示除錯
unsigned long uwbPacketCount = 0, uwbBadCount = 0;

bool gpsFresh() { return gps.location.isValid() && gps.location.age() < 2000; }
bool uwbFresh() { return uwbEverReceived && millis() - uwbLastMs < UWB_TIMEOUT_MS; }
// 下面這幾個是「船目前的位置」，自動導航全部都用這組，不直接讀 GPS
bool posValid() { return uwbFresh() || gpsFresh(); }
bool posIsUwb() { return uwbFresh(); }
double posLat() { return uwbFresh() ? uwbLat : gps.location.lat(); }
double posLng() { return uwbFresh() ? uwbLng : gps.location.lng(); }
const char* posSource() { return uwbFresh() ? "uwb" : (gpsFresh() ? "gps" : "none"); }
// 到達判斷的半徑：UWB 時用比較小的半徑，GPS 時用原本放寬的半徑
float arriveRadius(float gpsRadius) { return posIsUwb() ? UWB_ARRIVE_RADIUS_M : gpsRadius; }

// ================== 自動巡航參數 ==================
const unsigned long CRUISE_UPDATE_MS = 200;      // 巡航邏輯每隔多久更新一次
const unsigned long LEG_DURATION_MS  = 6000;     // 每一段直線巡航「最長」時間：這是備援計時器，
                                                  // 只有在 GPS 沒有定位、量不到距離的時候才會用時間強制換方向，
                                                  // 正常有 GPS 定位時，實際換方向是靠下面的 LEG_MAX_DISTANCE_M。
const float LEG_MAX_DISTANCE_M       = 10.0;     // 每一段直線巡航大約要走多遠，算是走到「底」要掉頭了。
                                                  // 務必依實際水域長度實測調整：抓船下水點到對岸、
                                                  // 再往內縮一點安全餘裕（GPS 誤差 + 轉彎會多滑一段）的距離。
const float HEADING_TOLERANCE_DEG    = 8.0;      // 船頭方向跟目標方向差在這個範圍內，就算對準了
const float TURN_ANGLE_DEG           = 180.0;    // 每段直走結束後掉頭 180 度，而且「左右交替」掉頭
                                                  // 因為船是弧線轉彎（不是原地自轉），轉 180 度的過程中
                                                  // 船身會自然往轉彎那一側橫移一小段距離，掉頭後走的
                                                  // 就是「隔壁」那條平行線，做出割草機式來回覆蓋的路徑。
                                                  // 注意一定要左右交替：往北走右轉掉頭會往東移，接著往南走
                                                  // 如果又右轉，右邊變成西邊，會移回原本那條線，只會在兩條線
                                                  // 之間繞橢圓；往南時改左轉才會繼續往東移到第三條線。
                                                  // 橫移的間距多寬，取決於船實際轉彎半徑（跟船速、
                                                  // TURN_SLOWDOWN_RATIO 有關），沒辦法在程式裡精準指定
                                                  // 間距是幾公尺，需要實測調整轉彎參數。
const float HOME_RADIUS_M            = 3.0;      // 返航時，離起點小於這個距離就算到家、自動停船
                                                  // （NEO-6M 這類民用 GPS 本身定位誤差約 2~5 公尺，
                                                  //  不要把這個值設太小，否則永遠判斷不到「到家」）
const int   CRUISE_SPEED             = 190;      // 自動巡航／返航時固定用這個速度
const unsigned long WIFI_LOST_RETURN_MS = 30000; // 自動模式中 WiFi 斷超過這麼久，就改成自動返航（見 loop()）

// !!! 這裡沒有裝超音波，船在水域範圍內完全沒有主動避開障礙物的能力，
// 只靠下面這個「離家最大距離」當邊界：船一旦超過這個距離，不管計時到了沒，
// 會立刻強制轉向、直接對準家的方向走回去，避免開出你們的水域範圍。
// 這個數字務必依實際測試水域大小填寫：抓「下船點到水域最遠邊界」的距離，
// 再往內縮個幾公尺當安全餘裕（GPS 本身有誤差，船轉彎時也會多滑一段距離）。
const float CRUISE_MAX_RADIUS_M      = 15.0; // 先給預設值，正式測試前務必依現場水域改成合理數字

// 只有「羅盤模組上下顛倒裝」（晶片朝下）時才改成 true：那種情況下船往右轉、羅盤角度反而變小。
// 確認方法：手拿著船順時針（往右）轉，序列埠的羅盤角度應該要變大；變小才改成 true。
// ⚠️ 如果是「按左轉、船往右轉」，那是馬達左右接反，要改上面的 SWAP_LEFT_RIGHT_MOTORS，不是改這個。
const bool COMPASS_INVERT_TURN_SIGN = false;

// ================== 自動巡航狀態 ==================
bool cruiseActive = false;       // 是否正在自動模式中（巡航、返航、航點導航、範圍清掃都算）
bool returningHome = false;      // true = 正在返航，false = 正在巡航覆蓋
String cruiseState = "forward";  // "forward" 直走 / "turning" 正在轉向對準目標方向
float targetHeading = 0;         // 目前想對準的方向（度，0~360）
int turnSign = 1;                // 下一次換段要往哪邊轉（左右交替，做出 Z 字型）
unsigned long legStartTime = 0;
unsigned long lastCruiseUpdate = 0;
bool inLawnmowerTurn = false;    // true = 現在這次轉向是每段結束後的固定方向掉頭（割草機模式）
                                  // false = 現在這次轉向是超出邊界時的逃生轉彎（哪邊近就往哪邊轉）

// GPS 記錄的出發點位置：第一次抓到有效定位時才會記錄下來
bool homeRecorded = false;
double homeLat = 0.0, homeLng = 0.0;

// 這一段直線巡航「開始」時的位置：用來算「這段已經走了多遠」，判斷有沒有走到底
bool legStartRecorded = false;
double legStartLat = 0.0, legStartLng = 0.0;

// ================== 航點導航：App 在地圖上點座標，船依序開過去 ==================
struct Waypoint { double lat; double lng; };
const int MAX_WAYPOINTS = 20;              // 航點數量上限，App 那邊傳超過這個數字的點會被忽略
Waypoint waypoints[MAX_WAYPOINTS];
int waypointCount = 0;                     // 目前清單裡實際有幾個航點
int currentWaypointIndex = 0;               // 目前正朝第幾個航點前進（從 0 開始算）
bool waypointNavActive = false;             // true = 現在是航點導航模式（跟巡航、返航、範圍清掃四選一，不會同時進行）
const float WAYPOINT_RADIUS_M = 3.0;        // 跟 HOME_RADIUS_M 同樣道理：GPS 本身有誤差，
                                             // 離目標航點小於這個距離就算「到了」，不要設太小
double wpMinDist = 1e9;                     // 前往目前航點的過程中最接近過多近（判斷「從旁邊擦過去了」用）

// ================== 範圍清掃：多邊形範圍 ==================
//   App 在地圖上點 3~12 個角，圍成一塊範圍（/setarea）
// 船先開到範圍邊緣，再用「M 型（之字形）」走位清掃，掃完自動返航：
//
//                遠側（對岸那一側）
//      ┌─────────────────────┐
//      │   /\    /\    /\    │    從靠近船的這一側出發，斜著碰一下遠側、再斜著碰回這一側，
//      │  /  \  /  \  /  \   │    一邊往前推進一邊來回，像寫 M 一樣一路掃到另一端。
//      │ /    \/    \/    \  │    起點、終點都在靠近船的這一側，掃完返航的路比較短。
//      └─────────────────────┘
//                近側（船出發的那一側）
//
// 做法：開始清掃時，事先算出 M 的每一個「轉折點」（輪流落在範圍的兩側邊界，往內縮一點），
// 船就沿著轉折點之間的斜線一段一段走。每一段都是「沿線走」（追胡蘿蔔法），不會被走歪。
// 跟原本「平行線來回」比：轉折都是 V 字形的尖角，不用做 180 度 U 型迴轉，
// 轉彎半徑大的船也轉得過來；代價是靠近邊界、兩個轉折點中間會留下三角形的空隙沒掃到。
//
// 多邊形的兩個規則：
//   1. 只用「最外圈」的點圍範圍（凸包）。點的順序不重要，點錯順序也不會圍出交叉的形狀；
//      落在範圍裡面的點不影響邊界。代價是凹形水域（例如 L 形）會被補成凸的。
//   2. M 沿著範圍的「長邊」方向往前推進，每一筆斜線橫跨範圍的「短邊」（自動找範圍最窄的方向）。
bool regionScanActive = false;              // true = 現在是範圍清掃模式（跟巡航、返航、航點導航四選一）
bool regionSet = false;                     // App 有沒有用 /setarea 設定過範圍（以最後一次為準）
double regionCenterLat = 0.0, regionCenterLng = 0.0; // 多邊形所有角的平均位置（當作公尺座標的原點）
const int MAX_AREA_VERTICES = 12;           // 多邊形最多幾個角
const float AREA_MAX_EXTENT_M = 300.0;      // 多邊形每個角離中心最遠幾公尺，擋掉手滑點到很遠的地方
const float AREA_MIN_WIDTH_M = 1.0;         // 多邊形最窄處至少要多寬，太窄（幾乎一直線）就不給設
double areaHullE[MAX_AREA_VERTICES];        // 最外圈的角，以 regionCenter 為原點的公尺座標（東、北），逆時針排列
double areaHullN[MAX_AREA_VERTICES];
int areaHullCount = 0;
int areaIgnoredCount = 0;                   // 點在範圍裡面、不影響邊界的點有幾個
const float REGION_ZIGZAG_STEP_M = 5.0;     // M 型每一筆斜線（從一側碰到另一側）沿前進方向推進「最多」幾公尺；
                                             // 實際會微調成剛好平均鋪滿整個範圍。越小 M 越密、漏掃越少，但轉折越多越尖；
                                             // 越大轉折越平緩，但邊界附近的三角形空隙越大（空隙最寬大約等於這個值的 2 倍）。
const float REGION_EDGE_MARGIN_M = 1.0;     // 轉折點往範圍內縮一點，避免一到轉折點就已經在範圍外
const float REGION_POINT_RADIUS_M = 3.0;    // 離第一個轉折點多近算「到了」，跟 WAYPOINT_RADIUS_M 同樣道理不要設太小
const float REGION_LINE_END_TOLERANCE_M = 0.5; // 每一筆斜線的終點：沿著線走到離轉折點這麼近就換下一筆
const float REGION_LOOKAHEAD_M = 4.0;        // 沿線走時瞄準「線上前方幾公尺」的點；太小會左右蛇行，太大切回線上會比較慢
const unsigned long REGION_POINT_TIMEOUT_BASE_MS = 20000; // 單一個掃描點的逾時 = 基本 20 秒 + 距離 x 每公尺 3 秒
const unsigned long REGION_POINT_TIMEOUT_PER_M_MS = 3000; // （等於假設船平均至少 0.33 m/s）。超過就跳下一個點，
                                             // 避免船轉彎半徑太大、一直繞著同一個點轉圈圈到不了。
                                             // 逾時要跟距離成正比：大範圍的斜線很長，固定秒數會把正常的長線誤判成逾時。
const float REGION_SAFETY_MARGIN_M = 8.0;   // 安全備援：清掃開始後，如果船跑到範圍「外面」超過這個距離，
                                             // 代表船明顯跑出範圍（轉彎失控、GPS 飄移），直接放棄清掃、強制返航
const int MAX_REGION_POINTS = 80;           // 路線點上限（每一筆斜線存起點、終點 2 個點）；範圍太大時程式會自動把 M 放寬
const int MAX_ZIGZAG_LEGS = MAX_REGION_POINTS / 2; // M 最多幾筆斜線（要是偶數，起點終點才會在同一側）
Waypoint regionPath[MAX_REGION_POINTS];
// 規劃路線時暫存 M 的轉折點（在「範圍座標」裡：u 沿著前進方向、v 橫跨範圍），放全域避免占用太多堆疊。
// 每個轉折點的 u 位置，以及範圍在這個 u 位置的兩側邊界（已經往內縮），轉折點輪流落在 lo、hi 兩側。
double zigU[MAX_ZIGZAG_LEGS + 1], zigLo[MAX_ZIGZAG_LEGS + 1], zigHi[MAX_ZIGZAG_LEGS + 1];
double zigAngle = 0;                        // 範圍座標跟「正東」的夾角（逆時針）
int zigLegCount = 0;                        // M 有幾筆斜線（轉折點 = 筆數 + 1），一定是偶數
int zigNearSide = 0;                        // 靠近船的那一側：0 = lo 那側、1 = hi 那側（M 的起點、終點都在這一側）
int regionPathCount = 0;                    // 這次清掃總共幾個路線點
int regionPathIndex = 0;                    // 目前正開往第幾個掃描點
bool regionPathBuilt = false;               // 掃描點算好了沒（要等清掃開始後第一次有 GPS 定位才算，因為要看船在哪一側）
unsigned long regionPointStartTime = 0;     // 開始前往目前這個掃描點的時間（逾時判斷用）
unsigned long regionPointTimeoutMs = 0;     // 目前這個掃描點的逾時時間（依出發時的距離算）
double regionMinDistToPoint = 1e9;          // 前往目前掃描點的過程中，最接近過多近（判斷「已經開過頭」用）

// ================== 馬達控制 ==================
// 轉彎時內側馬達的 PWM：carSpeed x 比例，但不低於 MIN_TURN_INNER_PWM，也不超過外側
int innerTurnPwm() {
  int s = (int)(carSpeed * TURN_SLOWDOWN_RATIO);
  if (s < MIN_TURN_INNER_PWM) s = MIN_TURN_INNER_PWM;
  if (s > carSpeed) s = carSpeed;
  return s;
}

void runCar() {
  // 實際要做的動作：如果左右馬達接反了，左轉、右轉互換
  String action = currentStatus;
  if (action == "backward" && BACKWARD_DISABLED) {
    action = "stop";          // 後退封印中：絕對不讓馬達反轉
    currentStatus = "stop";
  }
  if (SWAP_LEFT_RIGHT_MOTORS) {
    if (action == "left") action = "right";
    else if (action == "right") action = "left";
  }
  if (action == "forward") {
    digitalWrite(AIN1, HIGH); digitalWrite(AIN2, LOW);
    digitalWrite(BIN1, HIGH); digitalWrite(BIN2, LOW);
    ledcWrite(PWMA, carSpeed);
    ledcWrite(PWMB, carSpeed);
  }
  else if (action == "backward") {
    digitalWrite(AIN1, LOW);  digitalWrite(AIN2, HIGH);
    digitalWrite(BIN1, LOW);  digitalWrite(BIN2, HIGH);
    ledcWrite(PWMA, carSpeed);
    ledcWrite(PWMB, carSpeed);
  }
  else if (action == "left") {
    digitalWrite(AIN1, HIGH); digitalWrite(AIN2, LOW);
    digitalWrite(BIN1, HIGH); digitalWrite(BIN2, LOW);
    ledcWrite(PWMA, innerTurnPwm());
    ledcWrite(PWMB, carSpeed);
  }
  else if (action == "right") {
    digitalWrite(AIN1, HIGH); digitalWrite(AIN2, LOW);
    digitalWrite(BIN1, HIGH); digitalWrite(BIN2, LOW);
    ledcWrite(PWMA, carSpeed);
    ledcWrite(PWMB, innerTurnPwm());
  }
  else {
    digitalWrite(AIN1, LOW); digitalWrite(AIN2, LOW);
    digitalWrite(BIN1, LOW); digitalWrite(BIN2, LOW);
    ledcWrite(PWMA, 0);
    ledcWrite(PWMB, 0);
  }
}

// ================== 羅盤：讀取 QMC5883L ==================
void initCompass() {
  Wire.begin(I2C_SDA, I2C_SCL);
  Wire.beginTransmission(QMC5883L_ADDR);
  Wire.write(0x0B); Wire.write(0x01); // SET/RESET period，官方建議值
  Wire.endTransmission();
  Wire.beginTransmission(QMC5883L_ADDR);
  Wire.write(0x09); Wire.write(0x1D); // 連續量測模式, 200Hz, 8G 量程, OSR512
  Wire.endTransmission();
}

// 回傳 0~360 度。扣掉硬鐵偏移、加上 COMPASS_HEADING_OFFSET_DEG 之後，0 度應該要是正北
// （要跟 GPS 算出來的方位用同一個基準），所以上面兩組校正數值一定要填。
float readCompassHeading() {
  Wire.beginTransmission(QMC5883L_ADDR);
  Wire.write(0x00);
  if (Wire.endTransmission(false) != 0) return -1; // I2C 讀取失敗
  Wire.requestFrom((int)QMC5883L_ADDR, 6);
  if (Wire.available() < 6) return -1;
  int16_t rawX = (int16_t)(Wire.read() | (Wire.read() << 8));
  int16_t rawY = (int16_t)(Wire.read() | (Wire.read() << 8));
  int16_t rawZ = (int16_t)(Wire.read() | (Wire.read() << 8));
  (void)rawZ;

  // 1. 扣除硬鐵偏移量（把圓心拉回 0,0）
  float x = (float)rawX - MAG_OFFSET_X;
  float y = (float)rawY - MAG_OFFSET_Y;

  // 2. 計算方位角並加上安裝方向補償
  float heading = atan2(y, x) * 180.0 / PI;
  if (COMPASS_INVERT_TURN_SIGN) heading = 360.0 - heading;
  heading += COMPASS_HEADING_OFFSET_DEG;

  // 3. 正規化到 0 ~ 360 度
  while (heading >= 360.0) heading -= 360.0;
  while (heading < 0.0) heading += 360.0;
  return heading;
}

// ================== 角度工具 ==================
float normalizeAngle(float a) {
  while (a >= 360.0) a -= 360.0;
  while (a < 0.0) a += 360.0;
  return a;
}
// target 相對於 current 的夾角，範圍 -180 ~ 180，正值代表要往右轉
float angleDiff(float target, float current) {
  float d = target - current;
  while (d > 180.0) d -= 360.0;
  while (d < -180.0) d += 360.0;
  return d;
}

// 對準目標方向就直走，沒對準就沿用原本的弧線轉彎邏輯慢慢修正
void steerToward(float heading, float target) {
  float err = angleDiff(target, heading);
  if (fabs(err) <= HEADING_TOLERANCE_DEG) {
    currentStatus = "forward";
  } else {
    currentStatus = (err > 0) ? "right" : "left";
  }
  runCar();
}

// ================== 自動巡航主邏輯 ==================
void startCruise() {
  cruiseActive = true;
  returningHome = false;
  waypointNavActive = false;
  regionScanActive = false;
  homeRecorded = false; // 這次巡航重新記錄出發點，等第一次收到有效 GPS 定位時才會寫入
  carSpeed = CRUISE_SPEED;
  float h = readCompassHeading();
  targetHeading = (h >= 0) ? h : 0;
  cruiseState = "forward";
  legStartTime = millis();
  legStartRecorded = false; // 這段的起點位置，等下一次收到有效 GPS 定位時才會記錄
  turnSign = 1;
  inLawnmowerTurn = false;
}

// 回傳 false 代表沒辦法返航（GPS 從開機到現在都還沒定位過，不知道家在哪），讓 HTTP 回應告訴 App 原因
bool startReturnHome() {
  if (!homeRecorded) {
    Serial.println("[返航] 還沒記錄出發點（GPS 還沒定位過），沒辦法返航");
    return false;
  }
  cruiseActive = true;
  carSpeed = CRUISE_SPEED;
  returningHome = true;
  waypointNavActive = false;
  regionScanActive = false;
  return true;
}

// 開始依序導航到 App 傳過來的航點清單；清單是空的話不會啟動（避免船沒有目標亂開）
void startWaypointNav() {
  if (waypointCount <= 0) {
    Serial.println("[航點] 清單是空的，App 要先呼叫 /setwaypoints 傳座標過來才能開始");
    return;
  }
  cruiseActive = true;
  returningHome = false;
  waypointNavActive = true;
  regionScanActive = false;
  currentWaypointIndex = 0;
  wpMinDist = 1e9;
  carSpeed = CRUISE_SPEED;
}

// 開始對最後一次設定的範圍（/setarea 多邊形）做清掃，掃完會自動轉成返航。
// 「家」的位置用按下開始當下船所在的位置重新記一次，掃完就是回到這裡。
// 回傳 false 代表沒辦法開始（還沒設定範圍），讓 HTTP 回應可以告訴 App 原因。
bool startRegionScan() {
  if (!regionSet) {
    Serial.println("[範圍清掃] 還沒設定範圍，App 要先呼叫 /setarea");
    return false;
  }
  cruiseActive = true;
  returningHome = false;
  waypointNavActive = false;
  regionScanActive = true;
  homeRecorded = false;
  regionPathBuilt = false;  // 掃描點等第一次有 GPS 定位時才算（要知道船在範圍的哪一側）
  regionPathCount = 0;
  regionPathIndex = 0;
  carSpeed = CRUISE_SPEED;
  return true;
}

// ---------- 座標換算：經緯度 ↔ 以 regionCenter 為原點的公尺座標（東 e、北 n） ----------
// 範圍只有幾十～幾百公尺，用平面近似就很準了。
const double M_PER_DEG_LAT = 111320.0;
void latLngToLocalRef(double refLat, double refLng, double lat, double lng, double &e, double &n) {
  n = (lat - refLat) * M_PER_DEG_LAT;
  e = (lng - refLng) * M_PER_DEG_LAT * cos(refLat * PI / 180.0);
}
void latLngToLocal(double lat, double lng, double &e, double &n) {
  latLngToLocalRef(regionCenterLat, regionCenterLng, lat, lng, e, n);
}
void localToLatLng(double e, double n, double &lat, double &lng) {
  lat = regionCenterLat + n / M_PER_DEG_LAT;
  lng = regionCenterLng + e / (M_PER_DEG_LAT * cos(regionCenterLat * PI / 180.0));
}

// ---------- 多邊形：取最外圈（凸包，Andrew's monotone chain，結果逆時針） ----------
// 輸入 e[]/n[] 共 count 個點，輸出到 outE/outN，回傳最外圈有幾個點（< 3 代表幾乎一直線，圍不出範圍）
int convexHull(const double *e, const double *n, int count, double *outE, double *outN) {
  int idx[MAX_AREA_VERTICES];
  for (int i = 0; i < count; i++) idx[i] = i;
  for (int i = 1; i < count; i++) {            // 依 (e, n) 排序（點很少，插入排序就夠）
    int k = idx[i], j = i - 1;
    while (j >= 0 && (e[idx[j]] > e[k] || (e[idx[j]] == e[k] && n[idx[j]] > n[k]))) { idx[j + 1] = idx[j]; j--; }
    idx[j + 1] = k;
  }
  int h[2 * MAX_AREA_VERTICES];
  int m = 0;
  for (int pass = 0; pass < 2; pass++) {       // 第一輪下半圈、第二輪上半圈
    int base = m;
    for (int t = 0; t < count; t++) {
      int p = (pass == 0) ? idx[t] : idx[count - 1 - t];
      while (m - base >= 2) {
        int a = h[m - 2], b = h[m - 1];
        double cr = (e[b] - e[a]) * (n[p] - n[a]) - (n[b] - n[a]) * (e[p] - e[a]);
        if (cr > 1e-9) break;                  // 左轉才保留；直線上的點也丟掉
        m--;
      }
      h[m++] = p;
    }
    m--;                                       // 每半圈最後一點就是下一半圈的第一點，去掉重複
  }
  for (int i = 0; i < m; i++) { outE[i] = e[h[i]]; outN[i] = n[h[i]]; }
  return m;
}

// 範圍座標：u 沿著 M 前進的方向（長邊）、v 橫跨範圍（短邊）。角度 a 是 u 軸跟「正東」的夾角（逆時針）。
void toSweepFrame(double e, double n, double a, double &u, double &v) {
  u = e * cos(a) + n * sin(a);
  v = -e * sin(a) + n * cos(a);
}
void fromSweepFrame(double u, double v, double a, double &e, double &n) {
  e = u * cos(a) - v * sin(a);
  n = u * sin(a) + v * cos(a);
}

// 多邊形範圍最窄是多寬、在哪個方向（每 5 度試一次）
double minAreaWidth(const double *he, const double *hn, int hc, double &bestAngle) {
  double bestW = 1e18;
  bestAngle = 0;
  for (int deg = 0; deg < 180; deg += 5) {
    double a = deg * PI / 180.0, vmin = 1e18, vmax = -1e18;
    for (int i = 0; i < hc; i++) {
      double u, v;
      toSweepFrame(he[i], hn[i], a, u, v);
      if (v < vmin) vmin = v;
      if (v > vmax) vmax = v;
    }
    if (vmax - vmin < bestW - 1e-9) { bestW = vmax - vmin; bestAngle = a; }
  }
  return bestW;
}

// 給 /setarea 用：檢查、算最外圈，成功才真的換成新範圍。失敗回傳 false，原因寫在 err。
bool setAreaFromVertices(const double *lats, const double *lngs, int count, String &err) {
  if (count < 3) { err = "多邊形至少要 3 個點"; return false; }
  if (count > MAX_AREA_VERTICES) { err = "多邊形最多 " + String(MAX_AREA_VERTICES) + " 個點"; return false; }
  double refLat = 0, refLng = 0;
  for (int i = 0; i < count; i++) {
    if (lats[i] < -90 || lats[i] > 90 || lngs[i] < -180 || lngs[i] > 180 || (lats[i] == 0 && lngs[i] == 0)) {
      err = "第 " + String(i + 1) + " 個點座標不合理";
      return false;
    }
    refLat += lats[i];
    refLng += lngs[i];
  }
  refLat /= count;
  refLng /= count;
  double e[MAX_AREA_VERTICES], n[MAX_AREA_VERTICES];
  for (int i = 0; i < count; i++) {
    latLngToLocalRef(refLat, refLng, lats[i], lngs[i], e[i], n[i]);
    if (sqrt(e[i] * e[i] + n[i] * n[i]) > AREA_MAX_EXTENT_M) {
      err = "第 " + String(i + 1) + " 個點離其他點太遠（超過 " + String(AREA_MAX_EXTENT_M, 0) + " 公尺），是不是點錯了？";
      return false;
    }
  }
  double he[MAX_AREA_VERTICES], hn[MAX_AREA_VERTICES];
  int hc = convexHull(e, n, count, he, hn);
  if (hc < 3) { err = "這些點幾乎在同一直線上，圍不出範圍"; return false; }
  double angle;
  if (minAreaWidth(he, hn, hc, angle) < AREA_MIN_WIDTH_M) { err = "範圍太窄（幾乎一直線），請把點分開一點"; return false; }

  regionCenterLat = refLat;
  regionCenterLng = refLng;
  for (int i = 0; i < hc; i++) { areaHullE[i] = he[i]; areaHullN[i] = hn[i]; }
  areaHullCount = hc;
  areaIgnoredCount = count - hc;
  regionSet = true;
  regionPathBuilt = false; // 換了新範圍，舊路線作廢
  regionPathCount = 0;
  return true;
}

// 船在不在範圍裡；在外面的話，離範圍邊界多遠（公尺）。給安全備援用。
double distOutsideRegion(double lat, double lng) {
  double e, n;
  latLngToLocal(lat, lng, e, n);
  bool inside = true;
  double best = 1e18;
  for (int i = 0; i < areaHullCount; i++) {
    double pe = areaHullE[i], pn = areaHullN[i];
    double qe = areaHullE[(i + 1) % areaHullCount], qn = areaHullN[(i + 1) % areaHullCount];
    if ((qe - pe) * (n - pn) - (qn - pn) * (e - pe) < 0) inside = false; // 逆時針排列：在某條邊的右側 = 在外面
    double le = qe - pe, ln = qn - pn, len2 = le * le + ln * ln;
    double t = len2 > 0 ? ((e - pe) * le + (n - pn) * ln) / len2 : 0;
    if (t < 0) t = 0;
    if (t > 1) t = 1;
    double de = e - (pe + t * le), dn = n - (pn + t * ln);
    double d = sqrt(de * de + dn * dn);
    if (d < best) best = d;
  }
  return inside ? 0 : best;
}

// ---------- M 型路線 ----------
// 範圍在某個 u 位置（沿前進方向）的兩側邊界 v（橫跨範圍方向），已經往內縮 REGION_EDGE_MARGIN_M。
// 回傳 false 代表這個 u 位置不在範圍裡（理論上不會發生，保險用）。
bool regionSideBoundsAt(double u, const double *hu, const double *hv, double &lo, double &hi) {
  double vmin = 1e18, vmax = -1e18;
  int hits = 0;
  for (int j = 0; j < areaHullCount; j++) {
    int k = (j + 1) % areaHullCount;
    if ((hu[j] <= u && hu[k] > u) || (hu[k] <= u && hu[j] > u)) {
      double v = hv[j] + (u - hu[j]) * (hv[k] - hv[j]) / (hu[k] - hu[j]);
      if (v < vmin) vmin = v;
      if (v > vmax) vmax = v;
      hits++;
    }
  }
  if (hits < 2) return false;
  lo = vmin + REGION_EDGE_MARGIN_M;
  hi = vmax - REGION_EDGE_MARGIN_M;
  if (hi < lo) lo = hi = (vmin + vmax) / 2.0;   // 這裡太窄：轉折點放中間
  return true;
}

// 算出 M 的所有轉折點的位置（還沒決定從哪一端出發、哪一側算「近側」）。
// u 沿著範圍的長邊、v 沿著短邊（範圍最窄的方向），轉折點在兩條長邊上。
void buildZigzag() {
  double hu[MAX_AREA_VERTICES], hv[MAX_AREA_VERTICES];
  double narrowAngle;
  minAreaWidth(areaHullE, areaHullN, areaHullCount, narrowAngle); // narrowAngle 方向 = 長邊方向
  zigAngle = narrowAngle;
  double umin = 1e18, umax = -1e18;
  for (int i = 0; i < areaHullCount; i++) {
    toSweepFrame(areaHullE[i], areaHullN[i], zigAngle, hu[i], hv[i]);
    if (hu[i] < umin) umin = hu[i];
    if (hu[i] > umax) umax = hu[i];
  }
  double ulo = umin + REGION_EDGE_MARGIN_M;
  double uhi = umax - REGION_EDGE_MARGIN_M;
  if (uhi < ulo) ulo = uhi = (umin + umax) / 2.0;

  int legs = (int)ceil((uhi - ulo) / REGION_ZIGZAG_STEP_M);
  if (legs < 2) legs = 2;
  if (legs % 2) legs++;                                // M 要偶數筆：近側出發 → 遠側 → 近側 … 最後回到近側
  if (legs > MAX_ZIGZAG_LEGS) legs = MAX_ZIGZAG_LEGS; // 範圍太大：M 自動放寬（MAX_ZIGZAG_LEGS 是偶數）
  double step = (uhi - ulo) / legs;

  zigLegCount = 0;
  int vc = 0;
  for (int k = 0; k <= legs; k++) {
    double u = ulo + k * step, lo, hi;
    if (!regionSideBoundsAt(u, hu, hv, lo, hi)) continue;
    zigU[vc] = u; zigLo[vc] = lo; zigHi[vc] = hi;
    vc++;
  }
  zigLegCount = vc > 1 ? vc - 1 : 0;
}

// 第 k 個轉折點的公尺座標（以 regionCenter 為原點）：偶數個落在近側、奇數個落在遠側，
// 所以第一個和最後一個轉折點（k = 0、k = 筆數）都在近側，畫出來是 M。
void zigVertex(int k, int nearSide, double &e, double &n) {
  int side = (k % 2 == 0) ? nearSide : 1 - nearSide;   // 1 = hi 那側、0 = lo 那側
  fromSweepFrame(zigU[k], side ? zigHi[k] : zigLo[k], zigAngle, e, n);
}

// 依目前範圍算出整條清掃路線（M 型）。
// 路線存成一筆一筆的斜線：[V0, V1], [V1, V2], [V2, V3] …（每筆存起點、終點），
// 沿線走的邏輯走完一筆就直接接下一筆的終點，所以轉折點之間是連續的。
// 「近側」選船所在的那一側，從 M 的哪一端開始也挑離船最近的，少跑冤枉路；
// 起點、終點都在近側，掃完返航的路也比較短。
void buildRegionPath(double boatLat, double boatLng) {
  buildZigzag();

  regionPathCount = 0;
  if (zigLegCount == 0) {
    // 理論上不會發生（範圍太小切不出 M），保險起見至少開到範圍中間
    regionPath[0].lat = regionCenterLat;
    regionPath[0].lng = regionCenterLng;
    regionPathCount = 1;
  } else {
    double be, bn;
    latLngToLocal(boatLat, boatLng, be, bn);

    // rev = 1：從最後一個轉折點倒著走回第一個；side：哪一側當近側。四種組合挑第一個轉折點離船最近的。
    int bestRev = 0, bestSide = 0;
    double bestD = 1e18;
    for (int rev = 0; rev < 2; rev++) {
      for (int side = 0; side < 2; side++) {
        double fe, fn;
        zigVertex(rev ? zigLegCount : 0, side, fe, fn);
        double d = (fe - be) * (fe - be) + (fn - bn) * (fn - bn);
        if (d < bestD) { bestD = d; bestRev = rev; bestSide = side; }
      }
    }
    zigNearSide = bestSide;
    for (int i = 0; i < zigLegCount; i++) {
      int k1 = bestRev ? zigLegCount - i : i;
      int k2 = bestRev ? zigLegCount - i - 1 : i + 1;
      double e1, n1, e2, n2;
      zigVertex(k1, zigNearSide, e1, n1);
      zigVertex(k2, zigNearSide, e2, n2);
      localToLatLng(e1, n1, regionPath[regionPathCount].lat, regionPath[regionPathCount].lng);
      regionPathCount++;
      localToLatLng(e2, n2, regionPath[regionPathCount].lat, regionPath[regionPathCount].lng);
      regionPathCount++;
    }
  }
  regionPathIndex = 0;
  regionPointStartTime = millis();
  regionMinDistToPoint = 1e9;
  regionPathBuilt = true;

  Serial.print("[範圍清掃] M 型路線已規劃：");
  Serial.print(zigLegCount); Serial.print(" 筆斜線、");
  Serial.print(zigLegCount > 0 ? zigLegCount + 1 : 1); Serial.println(" 個轉折點");
}

void advanceRegionPoint() {
  regionPathIndex++;
  regionPointStartTime = millis();
  regionMinDistToPoint = 1e9;
}

void stopCruise() {
  cruiseActive = false;
  returningHome = false;
  waypointNavActive = false;
  regionScanActive = false;
  currentStatus = "stop";
  runCar();
}

void updateCruise() {
  // 持續把 GPS 模組傳來的資料餵給 TinyGPS++ 解析
  while (gpsSerial.available() > 0) {
    gps.encode(gpsSerial.read());
  }

  float heading = readCompassHeading();
  if (heading < 0) {
    // 羅盤讀不到資料，安全起見直接停船，不要亂開
    currentStatus = "stop"; runCar();
    return;
  }

  bool gpsValid = posValid(); // 名稱沿用 gpsValid，實際是「目前有沒有位置」（UWB 或 GPS 其中一個有就算）

  // 第一次收到有效 GPS 定位時，記錄下來當作「家」的座標
  if (!homeRecorded && gpsValid) {
    homeLat = posLat();
    homeLng = posLng();
    homeRecorded = true;
  }

  if (waypointNavActive) {
    // 航點清單走完了，自動停船（不會自動返航，要返航的話使用者要另外按返航）
    if (currentWaypointIndex >= waypointCount) {
      stopCruise();
      return;
    }
    // 導航到座標一定要有 GPS 定位才能算方向跟距離，沒有定位就先停下來等，不要亂開
    if (!gpsValid) {
      currentStatus = "stop"; runCar();
      return;
    }
    double curLat = posLat();
    double curLng = posLng();
    double tLat = waypoints[currentWaypointIndex].lat;
    double tLng = waypoints[currentWaypointIndex].lng;
    double distToTarget = TinyGPSPlus::distanceBetween(curLat, curLng, tLat, tLng);
    if (distToTarget < wpMinDist) wpMinDist = distToTarget;
    // 開過頭：曾經很接近（兩倍到達半徑內），之後距離又明顯變大，代表已經從旁邊擦過去了。
    // 跟範圍清掃同一套保護：轉彎半徑比較大的船，硬要開進 3 公尺內可能會一直繞著航點打轉。
    float wpRadius = arriveRadius(WAYPOINT_RADIUS_M);
    bool passedBy = wpMinDist <= wpRadius * 2.0 && distToTarget > wpMinDist + 2.0;
    if (distToTarget <= wpRadius || passedBy) {
      currentWaypointIndex++; // 到了這個航點，換下一個（下一次 updateCruise 才會真的朝新目標走）
      wpMinDist = 1e9;
      return;
    }
    targetHeading = TinyGPSPlus::courseTo(curLat, curLng, tLat, tLng);
    steerToward(heading, targetHeading);
    return;
  }

  if (returningHome) {
    // 返航一定要有 GPS 定位才能算方向跟距離，沒有定位或定位太舊就先停下來等
    if (!homeRecorded || !gpsValid) {
      currentStatus = "stop"; runCar();
      return;
    }
    double curLat = posLat();
    double curLng = posLng();
    double distToHome = TinyGPSPlus::distanceBetween(curLat, curLng, homeLat, homeLng);
    if (distToHome <= arriveRadius(HOME_RADIUS_M)) {
      stopCruise();
      return;
    }
    targetHeading = TinyGPSPlus::courseTo(curLat, curLng, homeLat, homeLng);
    steerToward(heading, targetHeading);
    return;
  }

  if (regionScanActive) {
    // 範圍清掃一定要有 GPS 定位才能算距離跟方向，沒有定位就先停下來等，不要亂開
    if (!gpsValid) {
      currentStatus = "stop"; runCar();
      return;
    }
    double curLat = posLat();
    double curLng = posLng();

    // 第一次有定位時才規劃路線（要知道船在範圍哪一側，才能從近的那側開始掃）
    if (!regionPathBuilt) {
      buildRegionPath(curLat, curLng);
    }

    // 所有掃描點都走完了 → 清掃完成，自動轉成返航，不用使用者再按一次
    if (regionPathIndex >= regionPathCount) {
      Serial.println("[範圍清掃] 清掃完成，自動返航");
      regionScanActive = false;
      returningHome = true;
      carSpeed = CRUISE_SPEED;
      return; // 下一次 updateCruise 會走到上面的 returningHome 分支
    }

    // 安全備援：已經開始清掃（到過第一個掃描點）之後，如果明顯跑出範圍太多，直接放棄、強制返航。
    // 還在「前往範圍」的路上時不檢查，因為那時候本來就在範圍外。
    if (regionPathIndex > 0 && distOutsideRegion(curLat, curLng) > REGION_SAFETY_MARGIN_M) {
      Serial.println("[範圍清掃] 船跑出範圍太遠，放棄清掃、強制返航");
      regionScanActive = false;
      returningHome = true;
      carSpeed = CRUISE_SPEED;
      return;
    }

    double tLat = regionPath[regionPathIndex].lat;
    double tLng = regionPath[regionPathIndex].lng;
    double distToPoint = TinyGPSPlus::distanceBetween(curLat, curLng, tLat, tLng);
    if (regionMinDistToPoint >= 1e8) {
      // 剛換到這個點／這條線的第一次量測：依目前距離決定逾時時間
      regionPointTimeoutMs = REGION_POINT_TIMEOUT_BASE_MS + (unsigned long)(distToPoint * REGION_POINT_TIMEOUT_PER_M_MS);
    }
    if (distToPoint < regionMinDistToPoint) regionMinDistToPoint = distToPoint;
    bool timedOut = regionPathIndex > 0 && (millis() - regionPointStartTime > regionPointTimeoutMs);

    // ---- 階段一：開到 M 的第一個轉折點（路線上第 0 個點），就是一般的「開到某個點」 ----
    if (regionPathIndex % 2 == 0) {
      float pointRadius = arriveRadius(REGION_POINT_RADIUS_M);
      bool reached = distToPoint <= pointRadius;
      // 開過頭：曾經很接近（兩倍到達半徑內），之後距離又明顯變大，代表已經從旁邊擦過去了，直接算到
      bool passedBy = regionMinDistToPoint <= pointRadius * 2.0 &&
                      distToPoint > regionMinDistToPoint + 2.0;
      if (reached || passedBy || timedOut) {
        advanceRegionPoint();  // 下一個是第一筆斜線的終點 → 進入「沿線走」
        return;
      }
      targetHeading = TinyGPSPlus::courseTo(curLat, curLng, tLat, tLng);
      steerToward(heading, targetHeading);
      return;
    }

    // ---- 階段二：沿著 M 的斜線走（regionPathIndex 是這一筆的終點轉折點，前一個是起點） ----
    // 不是直接瞄準終點開過去，而是瞄準「線上、船前方 REGION_LOOKAHEAD_M 公尺」那一點（追胡蘿蔔法）：
    //   - 船偏離斜線時會先切回線上，再沿著線走，M 不會被走歪、斜線不會互相擠在一起
    //   - 在轉折點轉過來時，不用先精準開到下一筆的起點；轉彎半徑大的船轉寬一點、
    //     晚一點接上線就好，不會因為起點在轉彎圓圈裡面而一直繞圈圈
    double se, sn, ee, en, be, bn;
    latLngToLocal(regionPath[regionPathIndex - 1].lat, regionPath[regionPathIndex - 1].lng, se, sn);
    latLngToLocal(tLat, tLng, ee, en);
    latLngToLocal(curLat, curLng, be, bn);
    double le = ee - se, ln = en - sn, len = sqrt(le * le + ln * ln);
    double along = len > 0.01 ? ((be - se) * le + (bn - sn) * ln) / len : len;

    // 走到這一筆的盡頭（沿著線的方向走到離轉折點 REGION_LINE_END_TOLERANCE_M 以內）就換下一筆。
    // 不用「離轉折點 3 公尺內」判斷，不然每個轉折點都會提早 3 公尺轉彎，M 的尖角碰不到邊。
    if (along >= len - REGION_LINE_END_TOLERANCE_M || timedOut) {
      if (timedOut && along < len - REGION_LINE_END_TOLERANCE_M) {
        Serial.print("[範圍清掃] M 第 "); Serial.print(regionPathIndex / 2 + 1); Serial.println(" 筆斜線逾時，跳過");
      }
      // 直接跳到下一筆的終點（它的起點就是剛剛這個轉折點）：下一筆就從這裡沿線接上去
      advanceRegionPoint();
      advanceRegionPoint();
      return;
    }

    // 瞄準點的位置 = 船在線上的投影「再往回扣掉船離線的距離」+ 前瞻距離。
    // 往回扣是因為：剛轉過轉折點時船在線的旁邊，如果直接用投影位置往前算，船會斜切過去、
    // 把這一筆的前段整段跳過；扣掉之後，離線越遠就瞄得越靠近起點，先回到線上再往前走。
    // （模擬比較過三種瞄準方式，這種在 GPS 有誤差時漏掃最少，而且是唯一一次都沒衝出範圍的）
    double cross = fabs(((be - se) * ln - (bn - sn) * le) / len);
    double carrotS = along - cross;
    if (carrotS < 0) carrotS = 0;
    carrotS += REGION_LOOKAHEAD_M;
    double carrotLat, carrotLng;
    localToLatLng(se + le / len * carrotS, sn + ln / len * carrotS, carrotLat, carrotLng);
    targetHeading = TinyGPSPlus::courseTo(curLat, curLng, carrotLat, carrotLng);
    steerToward(heading, targetHeading);
    return;
  }

  // 一般巡航：直走到快到底（用 GPS 量這段走了多遠）就固定往同一邊掉頭 180 度，
  // 因為是弧線轉彎，掉頭後會走到隔壁的平行線，做出割草機式來回覆蓋路徑；
  // 另外用 GPS 判斷有沒有超出邊界半徑，超出的話優先強制轉回家的方向。
  if (cruiseState == "forward") {
    bool boundaryHit = false;
    float bearingHome = targetHeading;
    if (homeRecorded && gpsValid) {
      double curLat = posLat();
      double curLng = posLng();
      double distFromHome = TinyGPSPlus::distanceBetween(curLat, curLng, homeLat, homeLng);
      if (distFromHome > CRUISE_MAX_RADIUS_M) {
        boundaryHit = true;
        bearingHome = TinyGPSPlus::courseTo(curLat, curLng, homeLat, homeLng);
      }
    }

    // 記錄這一段的起點位置（第一次在這段裡收到有效定位時記錄）
    if (!legStartRecorded && gpsValid) {
      legStartLat = posLat();
      legStartLng = posLng();
      legStartRecorded = true;
    }

    // 這段已經走了多遠：有 GPS 定位才量得出來，是正常情況下「走到底」的判斷依據
    bool legDistanceReached = false;
    if (legStartRecorded && gpsValid) {
      double curLat = posLat();
      double curLng = posLng();
      double legDist = TinyGPSPlus::distanceBetween(curLat, curLng, legStartLat, legStartLng);
      if (legDist > LEG_MAX_DISTANCE_M) legDistanceReached = true;
    }

    // 備援：如果整段時間都沒有 GPS 定位、量不出距離，用計時器強制換方向，避免卡死往同一個方向一直走
    bool legTimeUp = (millis() - legStartTime > LEG_DURATION_MS) && !legStartRecorded;

    if (boundaryHit) {
      // 超出邊界：不是照割草機規律掉頭，是直接轉向家的方位，把船拉回水域範圍內，
      // 哪邊轉比較快到就往哪邊轉，不用強制固定方向。
      targetHeading = bearingHome;
      inLawnmowerTurn = false;
      cruiseState = "turning";
    } else if (legDistanceReached || legTimeUp) {
      // 這次往 turnSign 那邊掉頭；掉頭完成後 turnSign 會反過來（見下面 arrived），
      // 左右交替才能讓每次橫移都往同一側推進，走出一條一條平行排列的路線。
      targetHeading = normalizeAngle(targetHeading + turnSign * TURN_ANGLE_DEG);
      inLawnmowerTurn = true;
      cruiseState = "turning";
    } else {
      steerToward(heading, targetHeading);
    }
  } else { // cruiseState == "turning"
    float err = angleDiff(targetHeading, heading);
    bool arrived = fabs(err) <= HEADING_TOLERANCE_DEG;
    if (arrived) {
      if (inLawnmowerTurn) {
        turnSign = -turnSign; // 下次掉頭換另一邊（邊界逃生轉彎不算，不影響左右交替的順序）
      }
      cruiseState = "forward";
      legStartTime = millis();
      legStartRecorded = false; // 這段剛掉頭完、重新開始走新的一段，起點位置要重新記錄，
                                  // 不然會一直沿用「整趟巡航最一開始」的起點算距離，導致掉頭後
                                  // 量到的距離不對，可能一直不會判斷到「這段走到底了」要再掉頭。
      currentStatus = "forward";
      runCar();
    } else if (inLawnmowerTurn) {
      // 割草機掉頭：180 度時角度差的正負號沒有意義（左轉右轉都是 180），
      // 所以照 turnSign 指定的那一邊一路轉到底，不要讓 steerToward 自己挑方向。
      currentStatus = (turnSign > 0) ? "right" : "left";
      runCar();
    } else {
      // 邊界逃生轉彎：哪邊近就往哪邊轉，趕快轉向回家方向即可，不用固定方向。
      steerToward(heading, targetHeading);
    }
  }
}

// ================== 網頁控制面板（沿用原本的，額外加巡航按鈕跟狀態顯示） ==================
void handleRoot() {
  String html = "<!DOCTYPE html><html><head>";
  html += "<meta charset='UTF-8'>";
  html += "<meta name='viewport' content='width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no'>";
  html += "<style>";
  html += "body { font-family: Arial; text-align: center; background-color: #f2f2f2; margin:0; padding-top: 30px; }";
  html += ".btn { display: inline-block; width: 80px; height: 80px; margin: 10px; background-color: #4CAF50; color: white; ";
  html += "font-size: 24px; font-weight: bold; border: none; border-radius: 50%; cursor: pointer; touch-action: manipulation; ";
  html += "box-shadow: 0 5px #999; }";
  html += ".btn:active { background-color: #3e8e41; box-shadow: 0 2px #666; transform: translateY(3px); }";
  html += ".stop-btn { background-color: #f44336; } .stop-btn:active { background-color: #da190b; }";
  html += ".row { display: flex; justify-content: center; align-items: center; }";
  html += ".slider-container { margin: 30px auto; width: 80%; max-width: 300px; background: white; padding: 15px; border-radius: 10px; box-shadow: 0 2px 5px rgba(0,0,0,0.1); }";
  html += "input[type=range] { width: 100%; height: 15px; border-radius: 5px; background: #ddd; outline: none; }";
  html += "h3 { margin: 5px 0; color: #333; }";
  html += ".auto-btn { display:inline-block; padding: 14px 20px; margin: 8px; background-color:#2563EB; color:white; border:none; border-radius:10px; font-size:18px; }";
  html += "#status { color:#333; font-size:13px; white-space:pre-line; }";
  html += "</style><title>ESP32 Boat Control</title></head><body>";
  html += "<h2>ESP32 水質感測船 Wi-Fi 控制面板</h2>";

  html += "<div class='row'><button class='btn' onclick=\"sendCmd('/forward')\">▲</button></div>";
  html += "<div class='row'>";
  html += "  <button class='btn' onclick=\"sendCmd('/left')\">◀</button>";
  html += "  <button class='btn stop-btn' onclick=\"sendCmd('/stop')\">🛑</button>";
  html += "  <button class='btn' onclick=\"sendCmd('/right')\">▶</button>";
  html += "</div>";
  if (!BACKWARD_DISABLED) {
    html += "<div class='row'><button class='btn' onclick=\"sendCmd('/backward')\">▼</button></div>";
  } else {
    html += "<p style='color:#999;font-size:13px'>後退已停用（馬達反轉會損壞馬達）</p>";
  }

  html += "<div class='slider-container'>";
  html += "  <h3>⏱️ 速度調整: <span id='speedVal'>" + String(carSpeed) + "</span></h3>";
  html += "  <input type='range' min='100' max='255' value='" + String(carSpeed) + "' onchange='updateSpeed(this.value)'>";
  html += "</div>";

  html += "<div class='slider-container'>";
  html += "  <h3>自動巡航</h3>";
  html += "  <button class='auto-btn' onclick=\"sendCmd('/autocruise')\">開始巡航</button>";
  html += "  <button class='auto-btn' onclick=\"sendCmd('/returnhome')\">返航</button>";
  html += "  <button class='auto-btn' onclick=\"sendCmd('/stop')\">停止</button>";
  html += "  <p id='status'>狀態讀取中...</p>";
  html += "</div>";

  html += "<div class='slider-container'>";
  html += "  <h3>航點導航（測試用，之後 App 地圖畫面會自動送座標）</h3>";
  html += "  <textarea id='wpInput' rows='3' style='width:100%;box-sizing:border-box;font-family:monospace;' placeholder='{\"points\":[{\"lat\":24.1234,\"lng\":120.6789},{\"lat\":24.1240,\"lng\":120.6795}]}'></textarea>";
  html += "  <button class='auto-btn' onclick='sendWaypoints()'>送出航點清單</button>";
  html += "  <button class='auto-btn' onclick=\"sendCmd('/startwaypoints')\">開始航點導航</button>";
  html += "  <p id='wpResult'></p>";
  html += "</div>";

  html += "<div class='slider-container'>";
  html += "  <h3>範圍清掃（測試用，App 地圖畫面會自動送）：先設定多邊形範圍，再按開始</h3>";
  html += "  <textarea id='areaInput' rows='3' style='width:100%;box-sizing:border-box;font-family:monospace;' placeholder='{\"points\":[{\"lat\":24.1234,\"lng\":120.6789},{\"lat\":24.1240,\"lng\":120.6795},{\"lat\":24.1236,\"lng\":120.6800}]}'></textarea>";
  html += "  <button class='auto-btn' onclick='sendArea()'>設定多邊形範圍</button>";
  html += "  <button class='auto-btn' onclick=\"sendCmd('/startregionscan')\">開始範圍清掃</button>";
  html += "  <p id='regionResult'></p>";
  html += "</div>";

  html += "<script>";
  html += "function sendCmd(endpoint) { fetch(endpoint); }";
  html += "function sendWaypoints() {";
  html += "  fetch('/setwaypoints', { method: 'POST', headers: {'Content-Type':'application/json'}, body: document.getElementById('wpInput').value })";
  html += "    .then(function(r){ return r.text(); }).then(function(t){ document.getElementById('wpResult').innerText = t; });";
  html += "}";
  html += "function sendArea() {";
  html += "  fetch('/setarea', { method: 'POST', headers: {'Content-Type':'application/json'}, body: document.getElementById('areaInput').value })";
  html += "    .then(function(r){ return r.text(); }).then(function(t){ document.getElementById('regionResult').innerText = t; });";
  html += "}";
  html += "function updateSpeed(val) {";
  html += "  document.getElementById('speedVal').innerText = val;";
  html += "  fetch('/setspeed?val=' + val);";
  html += "}";
  html += "setInterval(function(){ fetch('/status').then(function(r){return r.json();}).then(function(d){";
  html += "  document.getElementById('status').innerText =";
  html += "    '模式:' + d.mode + '　方向:' + d.heading.toFixed(0) + '°\\n' +";
  html += "    '定位:' + (d.posSource == 'uwb' ? ('UWB (x ' + d.uwbX.toFixed(2) + 'm, y ' + d.uwbY.toFixed(2) + 'm)') : d.posSource == 'gps' ? ('GPS (衛星數 ' + d.satellites + ')') : '無（UWB、GPS 都沒有）') + '\\n' +";
  html += "    '離起點:' + (d.homeRecorded ? d.distHome.toFixed(1) + 'm' : '尚未記錄起點') + '\\n' +";
  html += "    '航點:' + (d.waypointCount > 0 ? (d.waypointIndex + '/' + d.waypointCount + '　距離:' + d.distToWaypoint.toFixed(1) + 'm') : '尚未設定') + '\\n' +";
  html += "    '範圍清掃(多邊形):' + (d.regionActive ? (d.regionPhase + '　掃描點 ' + d.regionPointIndex + '/' + d.regionPointCount + '　離下一點 ' + d.distToRegionPoint.toFixed(1) + 'm　離範圍中心 ' + d.distToRegionCenter.toFixed(1) + 'm') : (d.regionSet ? '已設定範圍，未啟動' : '未設定')) + '\\n' +";
  html += "    'GPS字元數:' + d.gpsChars + '　正常句數:' + d.gpsPassed + '　壞掉句數:' + d.gpsFailed;";
  html += "}); }, 1000);";
  html += "</script>";

  html += "</body></html>";
  server.send(200, "text/html", html);
}

void handleStatus() {
  while (gpsSerial.available() > 0) { gps.encode(gpsSerial.read()); }
  float heading = readCompassHeading();
  // gpsValid 沿用舊名稱給 App 用：意思是「目前有沒有位置」（UWB 或 GPS），實際來源看 posSource
  bool gpsValid = posValid();
  double distHome = 0;
  if (homeRecorded && gpsValid) {
    distHome = TinyGPSPlus::distanceBetween(posLat(), posLng(), homeLat, homeLng);
  }
  double distToWaypoint = 0;
  if (waypointNavActive && waypointCount > 0 && currentWaypointIndex < waypointCount && gpsValid) {
    distToWaypoint = TinyGPSPlus::distanceBetween(posLat(), posLng(),
                                                   waypoints[currentWaypointIndex].lat, waypoints[currentWaypointIndex].lng);
  }
  double distToRegionCenter = 0;
  double distToRegionPoint = 0;
  if (regionScanActive && gpsValid) {
    distToRegionCenter = TinyGPSPlus::distanceBetween(posLat(), posLng(), regionCenterLat, regionCenterLng);
    if (regionPathBuilt && regionPathIndex < regionPathCount) {
      distToRegionPoint = TinyGPSPlus::distanceBetween(posLat(), posLng(),
                                                       regionPath[regionPathIndex].lat, regionPath[regionPathIndex].lng);
    }
  }
  // 範圍清掃的階段：idle 沒在清掃 / planning 等 GPS 定位規劃路線 / transit 開往範圍 / scanning 清掃中
  String regionPhase = "idle";
  if (regionScanActive) {
    if (!regionPathBuilt) regionPhase = "planning";
    else if (regionPathIndex == 0) regionPhase = "transit";
    else regionPhase = "scanning";
  }
  String mode = "manual";
  if (cruiseActive) {
    if (waypointNavActive) mode = "waypoints";
    else if (regionScanActive) mode = "regionscan";
    else if (returningHome) mode = "returning";
    else mode = "cruising";
  }
  // 船目前的經緯度，給 App 畫在地圖上用；沒有定位時乾脆給 0，
  // App 那邊一定要先看 gpsValid 是 true 才可以信任這兩個值，不然會畫出 (0,0)（非洲外海）那個怪位置。
  double boatLat = gpsValid ? posLat() : 0.0;
  double boatLng = gpsValid ? posLng() : 0.0;

  String json = "{";
  json += "\"mode\":\"" + mode + "\",";
  json += "\"heading\":" + String(heading) + ",";
  json += "\"gpsValid\":" + String(gpsValid ? "true" : "false") + ",";
  json += "\"posSource\":\"" + String(posSource()) + "\",";
  json += "\"gpsModuleValid\":" + String(gpsFresh() ? "true" : "false") + ",";
  json += "\"uwbAgeMs\":" + String(uwbEverReceived ? (long)(millis() - uwbLastMs) : -1L) + ",";
  json += "\"uwbX\":" + String(uwbX, 2) + ",";
  json += "\"uwbY\":" + String(uwbY, 2) + ",";
  json += "\"uwbPackets\":" + String(uwbPacketCount) + ",";
  json += "\"uwbBad\":" + String(uwbBadCount) + ",";
  json += "\"lat\":" + String(boatLat, 6) + ",";
  json += "\"lng\":" + String(boatLng, 6) + ",";
  json += "\"satellites\":" + String(gps.satellites.isValid() ? gps.satellites.value() : 0) + ",";
  json += "\"homeRecorded\":" + String(homeRecorded ? "true" : "false") + ",";
  json += "\"distHome\":" + String(distHome) + ",";
  json += "\"gpsChars\":" + String(gps.charsProcessed()) + ",";
  json += "\"gpsPassed\":" + String(gps.passedChecksum()) + ",";
  json += "\"gpsFailed\":" + String(gps.failedChecksum()) + ",";
  json += "\"waypointIndex\":" + String(currentWaypointIndex) + ",";
  json += "\"waypointCount\":" + String(waypointCount) + ",";
  json += "\"distToWaypoint\":" + String(distToWaypoint) + ",";
  json += "\"regionActive\":" + String(regionScanActive ? "true" : "false") + ",";
  json += "\"regionSet\":" + String(regionSet ? "true" : "false") + ",";
  json += "\"areaVertexCount\":" + String(areaHullCount) + ",";
  json += "\"regionPhase\":\"" + regionPhase + "\",";
  json += "\"regionCenterLat\":" + String(regionCenterLat, 6) + ",";
  json += "\"regionCenterLng\":" + String(regionCenterLng, 6) + ",";
  json += "\"regionPointIndex\":" + String(regionPathIndex) + ",";
  json += "\"regionPointCount\":" + String(regionPathCount) + ",";
  json += "\"distToRegionCenter\":" + String(distToRegionCenter) + ",";
  json += "\"distToRegionPoint\":" + String(distToRegionPoint);
  json += "}";
  server.send(200, "application/json", json);
}

// App 把使用者在地圖上點的座標，依序包成 JSON 傳過來，格式：
// {"points":[{"lat":24.1234,"lng":120.6789},{"lat":24.1240,"lng":120.6795}]}
void handleSetWaypoints() {
  if (!server.hasArg("plain")) {
    server.send(400, "text/plain", "缺少 JSON 內容（要用 POST，body 放 JSON）");
    return;
  }
  String body = server.arg("plain");
  StaticJsonDocument<2048> doc; // 最多 20 個航點，2048 bytes 綽綽有餘
  DeserializationError err = deserializeJson(doc, body);
  if (err) {
    server.send(400, "text/plain", String("JSON 格式錯誤: ") + err.c_str());
    return;
  }
  // 先全部檢查過、放進暫存，確定都沒問題才換掉原本的清單。
  // 點缺少 lat / lng 的話 as<double>() 會變成 0，船就會往 (0,0)（非洲外海）的方向一直開，所以一定要擋。
  JsonArray arr = doc["points"].as<JsonArray>();
  Waypoint incoming[MAX_WAYPOINTS];
  int count = 0, total = 0;
  for (JsonObject pt : arr) {
    total++;
    if (count >= MAX_WAYPOINTS) continue;
    if (!pt["lat"].is<double>() || !pt["lng"].is<double>()) {
      server.send(400, "text/plain", "第 " + String(total) + " 個航點缺少 lat / lng");
      return;
    }
    double lat = pt["lat"].as<double>(), lng = pt["lng"].as<double>();
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat == 0 && lng == 0)) {
      server.send(400, "text/plain", "第 " + String(total) + " 個航點座標不合理");
      return;
    }
    incoming[count].lat = lat;
    incoming[count].lng = lng;
    count++;
  }
  if (count == 0) {
    server.send(400, "text/plain", "航點清單是空的");
    return;
  }
  for (int i = 0; i < count; i++) waypoints[i] = incoming[i];
  waypointCount = count;
  currentWaypointIndex = 0; // 新清單進來，索引歸零，等按下「開始航點導航」才會真的動
  wpMinDist = 1e9;
  String msg = "已收到 " + String(waypointCount) + " 個航點";
  if (total > count) msg += "（超過上限 " + String(MAX_WAYPOINTS) + " 個，後面 " + String(total - count) + " 個沒收）";
  server.send(200, "text/plain", msg);
}

// App 把使用者在地圖上點的多邊形各個角傳過來，格式（3~12 個點，順序不重要）：
// {"points":[{"lat":24.1234,"lng":120.6789},{"lat":24.1240,"lng":120.6795},{"lat":24.1236,"lng":120.6800}]}
void handleSetArea() {
  if (regionScanActive) {
    server.send(409, "text/plain", "範圍清掃進行中，要改範圍請先按停止");
    return;
  }
  if (!server.hasArg("plain")) {
    server.send(400, "text/plain", "缺少 JSON 內容（要用 POST，body 放 JSON）");
    return;
  }
  StaticJsonDocument<1536> doc; // 12 個點綽綽有餘
  DeserializationError jerr = deserializeJson(doc, server.arg("plain"));
  if (jerr) {
    server.send(400, "text/plain", String("JSON 格式錯誤: ") + jerr.c_str());
    return;
  }
  double lats[MAX_AREA_VERTICES], lngs[MAX_AREA_VERTICES];
  int count = 0;
  JsonArray arr = doc["points"].as<JsonArray>();
  for (JsonObject pt : arr) {
    if (count >= MAX_AREA_VERTICES) { count++; break; } // 多一個就夠判斷「太多」了
    if (!pt["lat"].is<double>() || !pt["lng"].is<double>()) {
      server.send(400, "text/plain", "第 " + String(count + 1) + " 個點缺少 lat / lng");
      return;
    }
    lats[count] = pt["lat"].as<double>();
    lngs[count] = pt["lng"].as<double>();
    count++;
  }
  String err;
  if (!setAreaFromVertices(lats, lngs, count, err)) {
    server.send(400, "text/plain", err);
    return;
  }
  String msg = "已設定多邊形清掃範圍：最外圈 " + String(areaHullCount) + " 個角";
  if (areaIgnoredCount > 0) msg += "（另外 " + String(areaIgnoredCount) + " 個點在範圍內，不影響邊界）";
  server.send(200, "text/plain", msg);
}

// 回傳規劃好的清掃路線（所有掃描點），給 App 在地圖上畫出來。
// 路線要等清掃開始、而且第一次有 GPS 定位後才會算好，在那之前 points 是空的。
void handleRegionPath() {
  String json = "{\"built\":" + String(regionPathBuilt ? "true" : "false");
  json += ",\"index\":" + String(regionPathIndex);
  json += ",\"points\":[";
  for (int i = 0; i < regionPathCount; i++) {
    if (i > 0) json += ",";
    json += "{\"lat\":" + String(regionPath[i].lat, 7) + ",\"lng\":" + String(regionPath[i].lng, 7) + "}";
  }
  json += "]}";
  server.send(200, "application/json", json);
}

// 解析一筆 UWB 位置（UDP 封包或 /setposition 都走這裡）。成功回傳 true，失敗原因寫在 err。
bool applyUwbPosition(double lat, double lng, float x, float y, String &err) {
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat == 0 && lng == 0)) {
    err = "座標不合理";
    return false;
  }
  uwbLat = lat;
  uwbLng = lng;
  uwbX = x;
  uwbY = y;
  uwbLastMs = millis();
  uwbEverReceived = true;
  uwbPacketCount++;
  return true;
}

bool applyUwbJson(const char *text, String &err) {
  StaticJsonDocument<384> doc;
  DeserializationError jerr = deserializeJson(doc, text);
  if (jerr) {
    err = String("JSON 格式錯誤: ") + jerr.c_str();
    return false;
  }
  if (!doc["lat"].is<double>() || !doc["lng"].is<double>()) {
    err = "缺少 lat / lng";
    return false;
  }
  float x = doc["x"].is<float>() ? doc["x"].as<float>() : 0.0f;
  float y = doc["y"].is<float>() ? doc["y"].as<float>() : 0.0f;
  return applyUwbPosition(doc["lat"].as<double>(), doc["lng"].as<double>(), x, y, err);
}

// 把 UDP 收到的 UWB 封包全部處理掉（一次可能積了好幾個，只有最新的那筆會留下來）
void pollUwbUdp() {
  int len;
  while ((len = uwbUdp.parsePacket()) > 0) {
    char buf[384];
    int n = uwbUdp.read(buf, sizeof(buf) - 1);
    if (n <= 0) continue;
    buf[n] = 0;
    String err;
    if (!applyUwbJson(buf, err)) {
      uwbBadCount++;
      static unsigned long lastWarn = 0;
      if (millis() - lastWarn > 2000) {
        lastWarn = millis();
        Serial.print("[UWB] 收到格式不對的封包："); Serial.println(err);
      }
    }
  }
}

// 測試用：瀏覽器打 http://船的IP/setposition?lat=24.1438&lng=120.6847 就能手動餵一個位置
// （UWB 一樣 UWB_TIMEOUT_MS（2 秒）內沒有新位置就失效，要持續測試的話用接收程式送比較方便）
void handleSetPosition() {
  if (!server.hasArg("lat") || !server.hasArg("lng")) {
    server.send(400, "text/plain", "要帶 lat 跟 lng，例如 /setposition?lat=24.1438&lng=120.6847");
    return;
  }
  String err;
  if (!applyUwbPosition(server.arg("lat").toDouble(), server.arg("lng").toDouble(), 0, 0, err)) {
    server.send(400, "text/plain", err);
    return;
  }
  server.send(200, "text/plain", "OK");
}

// ================== setup / loop ==================
void setup() {
  Serial.begin(115200);

  pinMode(AIN1, OUTPUT); pinMode(AIN2, OUTPUT);
  pinMode(BIN1, OUTPUT); pinMode(BIN2, OUTPUT);

  ledcAttach(PWMA, freq, resolution);
  ledcAttach(PWMB, freq, resolution);

  runCar();
  initCompass();
  if (MAG_OFFSET_X == 0.0 && MAG_OFFSET_Y == 0.0) {
    Serial.println("⚠️ 羅盤還沒做硬鐵校正（MAG_OFFSET_X/Y 都是 0），航點導航、返航、範圍清掃的方向可能會偏");
  }
  if (COMPASS_HEADING_OFFSET_DEG == 0.0) {
    Serial.println("提醒：COMPASS_HEADING_OFFSET_DEG 是 0。如果還沒確認過「船頭朝正北時羅盤印 0 度」，請校正一次");
  }
  gpsSerial.begin(GPS_BAUD, SERIAL_8N1, GPS_RX_PIN, GPS_TX_PIN);

  // === Station 模式，連線至手機熱點 ===
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid, password);
  Serial.print("正在連線至手機熱點...");

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("\nWi-Fi 連線成功！");
  // 關掉 WiFi 省電模式：ESP32 預設會讓 WiFi 間歇睡眠，收 UDP（UWB 位置）會延遲甚至掉包，
  // 回應 App 的 /status 也會變慢。船上有電池，這點耗電可以接受。
  WiFi.setSleep(false);

  IPAddress IP = WiFi.localIP();
  Serial.print("馬達控制網址: http://");
  Serial.println(IP);
  Serial.println("（這個 IP 要貼到 App 的「馬達 ESP32 位址」欄位裡）");

  server.on("/", handleRoot);
  server.on("/status", handleStatus);

  server.on("/forward",  []() { cruiseActive = false; returningHome = false; waypointNavActive = false; regionScanActive = false; currentStatus = "forward";  runCar(); server.send(200, "text/plain", "OK"); });
  server.on("/backward", []() {
    cruiseActive = false; returningHome = false; waypointNavActive = false; regionScanActive = false;
    if (BACKWARD_DISABLED) {
      currentStatus = "stop"; runCar();   // 後退封印中：停船，不反轉
      server.send(403, "text/plain", "後退已停用（馬達反轉會損壞馬達），船已停止");
      return;
    }
    currentStatus = "backward"; runCar(); server.send(200, "text/plain", "OK");
  });
  server.on("/left",     []() { cruiseActive = false; returningHome = false; waypointNavActive = false; regionScanActive = false; currentStatus = "left";     runCar(); server.send(200, "text/plain", "OK"); });
  server.on("/right",    []() { cruiseActive = false; returningHome = false; waypointNavActive = false; regionScanActive = false; currentStatus = "right";    runCar(); server.send(200, "text/plain", "OK"); });
  server.on("/stop",     []() { stopCruise(); server.send(200, "text/plain", "OK"); });

  server.on("/setspeed", []() {
    if (server.hasArg("val")) {
      int v = server.arg("val").toInt();
      if (v < 0) v = 0;
      if (v > 255) v = 255;     // PWM 是 8 位元（0~255），超過範圍的數值不能直接寫進去
      carSpeed = v;
      runCar();
    }
    server.send(200, "text/plain", "OK");
  });

  server.on("/autocruise", []() { startCruise(); server.send(200, "text/plain", "OK"); });
  server.on("/returnhome", []() {
    if (startReturnHome()) server.send(200, "text/plain", "OK");
    else server.send(400, "text/plain", "還沒記錄出發點（GPS 還沒定位過），沒辦法返航");
  });

  // 航點導航：App（之後地圖畫面）用 POST 傳座標清單過來，再呼叫這支開始導航
  server.on("/setwaypoints", HTTP_POST, handleSetWaypoints);
  server.on("/startwaypoints", []() {
    startWaypointNav();
    if (waypointNavActive) server.send(200, "text/plain", "OK");
    else server.send(400, "text/plain", "航點清單是空的，要先送出航點清單");
  });

  // 範圍清掃：App 先用 /setarea 傳多邊形的角，再呼叫這支開始清掃，掃完自動返航
  server.on("/startregionscan", []() {
    if (startRegionScan()) server.send(200, "text/plain", "OK");
    else server.send(400, "text/plain", "還沒設定清掃範圍，要先送出範圍");
  });
  server.on("/setarea", HTTP_POST, handleSetArea);   // 多邊形範圍
  server.on("/regionpath", handleRegionPath);

  server.on("/setposition", handleSetPosition);

  server.begin();
  uwbUdp.begin(UWB_UDP_PORT);
  Serial.print("UWB 位置接收中：UDP port "); Serial.println(UWB_UDP_PORT);
}

void loop() {
  // 船在水上訊號不一定穩，熱點斷線時嘗試重連。斷線時怎麼處理船：
  //   - 手動模式：馬上停船（App 已經沒辦法控制了，不能讓它一直往前衝）
  //   - 自動模式（巡航、航點、範圍清掃）：自動模式本來就不需要 WiFi，短暫斷線就繼續跑；
  //     斷超過 WIFI_LOST_RETURN_MS 才改成自動返航，船開回出發點附近通常就回到手機熱點範圍內了。
  //   原本的做法是一斷線就停船，但船開到水域另一頭、剛好超出熱點範圍時，會直接停在水中央回不來。
  static bool wifiLost = false;
  static unsigned long wifiLostSince = 0;
  if (WiFi.status() != WL_CONNECTED) {
    if (!wifiLost) {
      wifiLost = true;
      wifiLostSince = millis();
      Serial.println("WiFi 斷線");
    }
    if (!cruiseActive && currentStatus != "stop") {
      stopCruise();
    }
    if (cruiseActive && !returningHome && millis() - wifiLostSince > WIFI_LOST_RETURN_MS) {
      Serial.println("WiFi 斷線太久，改成自動返航");
      if (!startReturnHome()) stopCruise();
    }
    static unsigned long lastReconnectAttempt = 0;
    if (millis() - lastReconnectAttempt > 5000U) {
      lastReconnectAttempt = millis();
      Serial.println("嘗試重新連線 WiFi...");
      WiFi.disconnect();
      WiFi.begin(ssid, password);
    }
  } else if (wifiLost) {
    wifiLost = false;
    Serial.println("WiFi 重新連上");
    WiFi.setSleep(false); // 重新連線後再關一次省電模式，確保 UWB 封包即時收到
    uwbUdp.stop();
    uwbUdp.begin(UWB_UDP_PORT); // 重新連線後重開 UDP 接收，避免舊的 socket 收不到東西
  }

  // 收電腦送過來的 UWB 位置（要放在自動導航更新之前，導航才會用到最新位置）
  pollUwbUdp();

  // 沒有在自動模式時，也持續餵 GPS 資料給解析器，避免緩衝區塞住、
  // 這樣一按下「開始巡航」或「返航」馬上就有最新的定位可以用。
  while (gpsSerial.available() > 0) {
    gps.encode(gpsSerial.read());
  }

  // 開機後第一次定到位（UWB 或 GPS），就先把這裡記成「家」：這樣只用手動開出去、沒按過自動模式，也能按返航開回來。
  // （開始巡航／範圍清掃時，還是會改用「按下開始當下」的位置當家，跟原本一樣）
  if (!homeRecorded && posValid()) {
    homeLat = posLat();
    homeLng = posLng();
    homeRecorded = true;
    Serial.println("[返航] 開機後第一次定位，記錄為出發點");
  }

  if (cruiseActive) {
    unsigned long now = millis();
    if (now - lastCruiseUpdate >= CRUISE_UPDATE_MS) {
      lastCruiseUpdate = now;
      updateCruise();
    }
  }

  // === 除錯用：每 500 毫秒印一次羅盤讀到的角度，不管是不是在自動模式都會印 ===
  // 確認方法：慢慢轉動船體（或羅盤模組），看這個角度數字會不會跟著平滑變化。
  // 如果數字完全不動、或一直印出 -1.00，代表羅盤沒讀到資料（接線或位址有問題）。
  static unsigned long lastDebugPrint = 0;
  if (millis() - lastDebugPrint > 500) {
    lastDebugPrint = millis();
    float h = readCompassHeading();
    Serial.print("[除錯] 羅盤角度: ");
    Serial.println(h);

    // GPS 除錯：有沒有定位、衛星數、以及目前有沒有記錄到「家」的位置
    bool dbgGpsValid = gps.location.isValid() && gps.location.age() < 2000;
    Serial.print("[除錯] GPS 累計字元數: "); Serial.print(gps.charsProcessed());
    Serial.print("　定位: "); Serial.print(dbgGpsValid ? "有" : "無");
    Serial.print("　衛星數: "); Serial.print(gps.satellites.isValid() ? gps.satellites.value() : 0);
    Serial.print("　正常句數: "); Serial.print(gps.passedChecksum());
    Serial.print("　壞掉句數: "); Serial.print(gps.failedChecksum());
    if (dbgGpsValid) {
      Serial.print("　緯度: "); Serial.print(gps.location.lat(), 6);
      Serial.print("　經度: "); Serial.print(gps.location.lng(), 6);
    }
    Serial.print("　家的位置已記錄: "); Serial.println(homeRecorded ? "是" : "否（開機後還沒抓到第一次定位）");

    Serial.print("[除錯] 定位來源: "); Serial.print(posSource());
    Serial.print("　UWB 收到封包數: "); Serial.print(uwbPacketCount);
    Serial.print("　壞封包: "); Serial.print(uwbBadCount);
    if (uwbEverReceived) {
      Serial.print("　最後一筆 "); Serial.print(millis() - uwbLastMs); Serial.print(" ms 前");
      Serial.print("　x="); Serial.print(uwbX, 2); Serial.print(" y="); Serial.print(uwbY, 2);
      Serial.print("　緯度 "); Serial.print(uwbLat, 7); Serial.print(" 經度 "); Serial.print(uwbLng, 7);
    }
    Serial.println();

    if (regionScanActive) {
      Serial.print("[除錯] 範圍清掃進行中：");
      if (!regionPathBuilt) {
        Serial.println("等 GPS 定位後規劃路線");
      } else {
        Serial.print(regionPathIndex == 0 ? "開往範圍中，" : "清掃中，");
        Serial.print("掃描點 "); Serial.print(regionPathIndex);
        Serial.print("/"); Serial.println(regionPathCount);
      }
    }
  }

  server.handleClient();
}
