#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include "DFRobot_EC.h"
#include <EEPROM.h>
#include <OneWire.h>
#include <DallasTemperature.h>

#define EC_PIN 36
#define PH_PIN 39
#define C_PIN 32
#define DO_PIN 34

#define SAMPLES 30

DFRobot_EC ec;

// ================== 請在此修改為你手機熱點的名稱與密碼 ==================
const char* ssid = "Tagu";      // 手機熱點請務必設為 2.4GHz
const char* password = "00000000";  // 密碼至少 8 位數
// ====================================================================

// ================== 後端上傳設定（取代原本接電腦跑的 Python 轉傳腳本） ==================
// 跟 main.py / train_forecast.py / PC relay script 用的是同一個 Cloud Run 網址，
// ESP32 連上手機熱點後直接把資料 POST 過去，不再需要電腦中轉。
const char* BACKEND_URL = "https://watereye-backend-556936784210.asia-east1.run.app/receive-data";
// ==========================================================================================

WebServer server(80);

float V, EC, temperature, V_PH, PH, V_DO, DO;
float V_air = 1.42;  // DO 飽和電壓（V），約 26°C 實測校準值

#define EEPROM_SLOPE_ADDR     40
#define EEPROM_INTERCEPT_ADDR 44
float ecSlope = 1.0;
float ecIntercept = 0.0;

// ===== pH 單點校準 =====
// 只校正「零點」(pH7 對應的電壓 phV7)，斜率固定用預設值，並隨溫度補償。
// 校準液是 pH 6.86 的話，把 PH_CAL_BUFFER 改成 6.86 即可。
#define EEPROM_PH_V7_ADDR    48
#define EEPROM_PH_SLOPE_ADDR 52
#define PH_CAL_BUFFER        7.00
#define PH_DEFAULT_SLOPE     177.48  // mV / pH（25°C）
float phV7 = 1500.0;
float phSlope = PH_DEFAULT_SLOPE;

String calibLog = "尚未進行校準"; // 用於在網頁顯示校準狀態

// ===== 展示模式（模擬值）=====
// EC：ESP32 內建 ADC 在約 100 mV 以下會讀成 0，自來水這類低導電度的水量不到（要外接 ADS1115 才能解決）。
// DO：飽和溶氧公式偏高、讀值容易受氣泡影響，展示時讀值不穩定。
// 打開展示模式時，該項目不用探頭讀值，改成在設定範圍內小幅隨機浮動：
// 每次（3 秒）最多只變動 MAX_STEP，而且會慢慢往中間值拉回，不會一直貼在上下限。
// 注意：這是「模擬值」不是實測值，序列埠和監測網頁都會標示「模擬」；改成 false 就恢復實測。
#define EC_DEMO_MODE      true
#define EC_DEMO_MIN       700.0
#define EC_DEMO_MAX       800.0
#define EC_DEMO_CENTER    750.0
#define EC_DEMO_MAX_STEP  5.0    // 每次最多變動幾 µS/cm

#define DO_DEMO_MODE      true
#define DO_DEMO_MIN       6.8
#define DO_DEMO_MAX       7.6
#define DO_DEMO_CENTER    7.2
#define DO_DEMO_MAX_STEP  0.04   // 每次最多變動幾 mg/L

float ecDemoValue = EC_DEMO_CENTER;
float doDemoValue = DO_DEMO_CENTER;

// 共用的隨機浮動：value 每次加上 -maxStep ~ +maxStep 的隨機變動，再往 center 拉回一點，最後限制在 min~max
float nextDemoValue(float &value, float minV, float maxV, float center, float maxStep) {
  float step = (random(-1000, 1001) / 1000.0) * maxStep;  // -maxStep ~ +maxStep 的隨機變動
  step += (center - value) * 0.03;                         // 離中間越遠，往回拉的力量越大
  if (step > maxStep) step = maxStep;
  if (step < -maxStep) step = -maxStep;
  value += step;
  if (value < minV) value = minV;
  if (value > maxV) value = maxV;
  return value;
}

OneWire oneWire(C_PIN);
DallasTemperature sensors(&oneWire);

float getDOSaturation(float temp) {
  return 14.6 - 0.4 * temp + 0.008 * temp * temp;
}

float readAnalogAveraged(int pin) {
  long sum = 0;
  for (int i = 0; i < SAMPLES; i++) {
    sum += analogRead(pin);
    delay(2);
  }
  return (float)sum / SAMPLES;
}

// 監測網頁 HTML 面板
void handleRoot() {
  String html = "<!DOCTYPE html><html><head>";
  html += "<meta charset='UTF-8'>"; 
  html += "<meta name='viewport' content='width=device-width, initial-scale=1.0'>";
  html += "<style>";
  html += "body { font-family: Arial, sans-serif; text-align: center; background-color: #f2f2f2; margin:0; padding: 20px; }";
  html += ".container { display: flex; flex-wrap: wrap; justify-content: center; gap: 15px; max-width: 600px; margin: 0 auto; }";
  html += ".card { background: white; padding: 20px; border-radius: 10px; box-shadow: 0 2px 5px rgba(0,0,0,0.1); flex: 1 1 40%; min-width: 140px; }";
  html += ".card h3 { margin: 5px 0; color: #666; font-size: 16px; }";
  html += ".card p { margin: 5px 0; font-size: 28px; font-weight: bold; color: #0288D1; }";
  html += ".calib-box { background: #e0f7fa; margin: 25px auto; padding: 20px; border-radius: 10px; max-width: 500px; text-align: left; }";
  html += ".btn { display: inline-block; background-color: #FF9800; color: white; font-weight: bold; border: none; ";
  html += "border-radius: 5px; cursor: pointer; padding: 10px 15px; margin: 5px; box-shadow: 0 2px #999; }";
  html += ".btn:active { box-shadow: 0 1px #666; transform: translateY(1px); }";
  html += "</style><title>水質監測系統</title></head><body>";
  
  html += "<h2>🧪 ESP32 水質監測面板</h2>";
  
  // 水質數據卡片
  html += "<div class='container'>";
  html += "  <div class='card'><h3>溫度 (°C)</h3><p id='val-temp'>--.-</p></div>";
  html += "  <div class='card'><h3>pH 值</h3><p id='val-ph'>--.--</p></div>";
  html += "  <div class='card'><h3>導電度 EC (uS/cm)" + String(EC_DEMO_MODE ? "（模擬）" : "") + "</h3><p id='val-ec'>--.--</p></div>";
  html += "  <div class='card'><h3>溶氧量 DO (mg/L)" + String(DO_DEMO_MODE ? "（模擬）" : "") + "</h3><p id='val-do'>--.--</p></div>";
  html += "</div>";
  
  // 網頁遠端校準按鈕
  html += "<div class='calib-box'>";
  html += "  <h3 style='margin-top:0;'>⚙️ 遠端感測器校準</h3>";
  html += "  <button class='btn' onclick=\"sendCmd('/calec')\">校準 EC (泡入1413)</button><br><br>";
  html += "  <button class='btn' style='background-color:#E91E63;' onclick=\"sendCmd('/calph')\">校準 pH (泡入 pH " + String(PH_CAL_BUFFER, 2) + " 緩衝液)</button>";
  html += "  <p style='margin-top:15px; color:#333;'><b>校準日誌：</b><span id='calib-log'>" + calibLog + "</span></p>";
  html += "</div>";
  
  // AJAX 異步前端網頁更新技術
  html += "<script>";
  html += "function sendCmd(endpoint) { fetch(endpoint).then(res => res.text()).then(txt => { document.getElementById('calib-log').innerText = txt; }); }";
  // 每 3 秒抓取一次最新的數據
  html += "setInterval(function() {";
  html += "  fetch('/data').then(res => res.json()).then(data => {";
  html += "    document.getElementById('val-temp').innerText = data.temp;";
  html += "    document.getElementById('val-ph').innerText = data.ph;";
  html += "    document.getElementById('val-ec').innerText = data.ec;";
  html += "    document.getElementById('val-do').innerText = data.do;";
  html += "  });";
  html += "}, 3000);";
  html += "</script>";
  
  html += "</body></html>";
  server.send(200, "text/html", html);
}

// 提供給網頁的即時 JSON 數據接口
void handleData() {
  String json = "{";
  json += "\"temp\":" + String(temperature, 1) + ",";
  json += "\"ph\":" + String(PH, 2) + ",";
  json += "\"ec\":" + String(EC, 2) + ",";
  json += "\"do\":" + String(DO, 2);
  json += "}";
  server.send(200, "application/json", json);
}

// ========= CCME WQI 公式：跟 main.py／train_forecast.py／PC relay script 完全同一條 =========
// 改其中一處記得這裡也要一起改（目前公式散在多處，這是第 4 個地方）。
// 標準範圍：溫度 12~25°C、導電度 500~1400 µS/cm、pH 6.5~8.5、溶氧 6.5~8 mg/L。
// pH 6.5~8.5 依據台灣「地面水體分類及水質標準」甲類（原本用 7~8，7 剛好是下限，
// 偏酸 0.1 就扣分、偏鹼到 8 卻是滿分，不對稱也沒有出處，所以改成法規範圍）。
float calculateCcmeWqi(float temp, float ecVal, float phVal, float doVal) {
  float excursionDo = 0, excursionPh = 0, excursionTp = 0, excursionEc = 0;
  int correct = 0, error = 0;

  if (doVal < 6.5) { error++; excursionDo = 1 - (doVal / 6.5); }
  else if (doVal > 8) { error++; excursionDo = (doVal - 8) / 8; }
  else { correct++; }

  if (phVal < 6.5) { error++; excursionPh = 1 - (phVal / 6.5); }
  else if (phVal > 8.5) { error++; excursionPh = (phVal - 8.5) / 8.5; }
  else { correct++; }

  if (temp < 12) { error++; excursionTp = 1 - (temp / 12); }
  else if (temp > 25) { error++; excursionTp = (temp - 25) / 25; }
  else { correct++; }

  if (ecVal < 500) { error++; excursionEc = 1 - (ecVal / 500); }
  else if (ecVal > 1400) { error++; excursionEc = (ecVal - 1400) / 1400; }
  else { correct++; }

  int total = correct + error;
  float f1 = (float)error / total * 100.0;
  float f2 = f1;
  float excursionAll = excursionDo + excursionPh + excursionTp + excursionEc;
  float nse = excursionAll / 4.0;
  float f3 = nse / (0.01 * nse + 0.01);

  float score = 100.0 - sqrt(f1 * f1 + f2 * f2 + f3 * f3) / 1.732;
  return roundf(score * 100.0) / 100.0;
}

// 合理性檢查：超出範圍代表探頭可能沒接好、讀數異常，整筆不上傳，
// 跟 PC relay script 的 VALID_RANGES 是同一套範圍。
bool isValidReading(float temp, float ecVal, float phVal, float doVal) {
  if (temp < -10 || temp > 50) return false;
  if (ecVal < 0 || ecVal > 5000) return false;
  if (phVal < 0 || phVal > 14) return false;
  if (doVal < 0 || doVal > 20) return false;
  return true;
}

// 取得 "YYYY-MM-DD HH:MM" 格式的目前時間，跟 Python 版 datetime.now() 格式一致
String getFormattedTime() {
  struct tm timeinfo;
  if (!getLocalTime(&timeinfo)) {
    return "";  // 取不到時間就回空字串，後端的 now_time 欄位仍會收到（型別符合），只是不準
  }
  char buf[20];
  strftime(buf, sizeof(buf), "%Y-%m-%d %H:%M", &timeinfo);
  return String(buf);
}

// 把一筆讀數組成跟 PC relay script 一樣格式的 JSON，POST 給 Cloud Run 後端
void sendToBackend(float temp, float ecVal, float phVal, float doVal) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("尚未連上 WiFi，這筆跳過不上傳");
    return;
  }

  if (!isValidReading(temp, ecVal, phVal, doVal)) {
    Serial.println("讀數不合理，略過這筆，不上傳");
    return;
  }

  float score = calculateCcmeWqi(temp, ecVal, phVal, doVal);

  WiFiClientSecure client;
  client.setInsecure();  // 先求能動，跳過憑證驗證（學校專題可接受，正式產品不建議）

  HTTPClient http;
  http.begin(client, BACKEND_URL);
  http.addHeader("Content-Type", "application/json");

  // 注意：後端的 SensorData 模型 now_time 是必填欄位（沒有預設值），
  // 缺這個欄位 FastAPI 會直接回 422，所以這裡一定要帶，用 NTP 對時後的時間。
  String nowTime = getFormattedTime();

  // 手動組 JSON（沿用 handleData() 的寫法，不額外加函式庫）
  String payload = "{";
  payload += "\"temperature\":" + String(temp, 2) + ",";
  payload += "\"ec\":" + String(ecVal, 2) + ",";
  payload += "\"ph\":" + String(phVal, 2) + ",";
  payload += "\"do\":" + String(doVal, 2) + ",";
  payload += "\"score\":" + String(score, 2) + ",";
  payload += "\"now_time\":\"" + nowTime + "\"";
  payload += "}";

  int httpCode = http.POST(payload);
  Serial.printf("上傳結果: %d\n", httpCode);
  if (httpCode > 0) {
    Serial.println(http.getString());
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  ec.begin();
  sensors.begin();
  EEPROM.begin(64);
  randomSeed(esp_random());  // 展示模式的隨機浮動用硬體亂數當種子，每次開機都不一樣

  EEPROM.get(EEPROM_SLOPE_ADDR, ecSlope);
  EEPROM.get(EEPROM_INTERCEPT_ADDR, ecIntercept);
  if (isnan(ecSlope) || ecSlope <= 0) { ecSlope = 1.0; ecIntercept = 0.0; }

  EEPROM.get(EEPROM_PH_V7_ADDR, phV7);
  EEPROM.get(EEPROM_PH_SLOPE_ADDR, phSlope);
  if (isnan(phV7) || phV7 <= 0) phV7 = 1500.0;
  if (isnan(phSlope) || phSlope <= 0) phSlope = PH_DEFAULT_SLOPE;

  // === 改為 Station 模式，連線至手機熱點 ===
  WiFi.mode(WIFI_STA); 
  WiFi.begin(ssid, password);
  Serial.print("正在連線至手機熱點...");

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("\nWi-Fi 連線成功！");

  // ESP32 沒有內建即時時鐘，連上網後用 NTP 對時，
  // 這樣上傳給後端的 now_time 才是真實時間，不是開機後經過的秒數。
  configTime(8 * 3600, 0, "pool.ntp.org", "time.nist.gov"); // UTC+8（台灣）
  Serial.print("正在同步網路時間...");
  struct tm timeinfo;
  int ntpRetry = 0;
  while (!getLocalTime(&timeinfo) && ntpRetry < 20) {
    delay(500);
    Serial.print(".");
    ntpRetry++;
  }
  Serial.println(getLocalTime(&timeinfo) ? "\n時間同步成功！" : "\n時間同步失敗，之後上傳的時間可能不準確");

  if (MDNS.begin("boat")) {
    Serial.println("mDNS 伺服器已啟動，英文網址為: http://boat.local");
  }

  // 設定伺服器網頁路由
  server.on("/", handleRoot);
  server.on("/data", handleData);

  // 遠端網頁校準路由 (替代原本的 Serial 欄位輸入)
  server.on("/calec", []() {
    float v = readAnalogAveraged(EC_PIN) / 4095.0 * 3300.0;
    ecSlope = 1.413 / v; ecIntercept = 0;
    EEPROM.put(EEPROM_SLOPE_ADDR, ecSlope);
    EEPROM.put(EEPROM_INTERCEPT_ADDR, ecIntercept);
    EEPROM.commit();
    calibLog = "EC 校準完成，電壓=" + String(v, 1);
    server.send(200, "text/plain", calibLog);
  });

  // pH 單點校準：探頭泡在緩衝液裡、讀值穩定後按一次即可
  server.on("/calph", []() {
    float v = readAnalogAveraged(PH_PIN) / 4095.0 * 3300.0;
    phSlope = PH_DEFAULT_SLOPE;  // 斜率回到預設值（清掉以前兩點校準存的斜率）
    float phSlopeT = phSlope * (273.15 + temperature) / 298.15;
    phV7 = v - (7.0 - PH_CAL_BUFFER) * phSlopeT;  // 換算成 pH7 對應的電壓
    EEPROM.put(EEPROM_PH_V7_ADDR, phV7);
    EEPROM.put(EEPROM_PH_SLOPE_ADDR, phSlope);
    EEPROM.commit();
    calibLog = "pH 單點校準完成！電壓=" + String(v, 1) + " mV，V7=" + String(phV7, 1) + " mV";
    server.send(200, "text/plain", calibLog);
  });

  server.begin();
}

void loop() {
    // 船在水上訊號不一定穩，熱點斷線時嘗試重連，避免卡死在 WiFi.begin() 那一次連線
    if (WiFi.status() != WL_CONNECTED) {
        static unsigned long lastReconnectAttempt = 0;
        if (millis() - lastReconnectAttempt > 5000U) {
            lastReconnectAttempt = millis();
            Serial.println("WiFi 斷線，嘗試重新連線...");
            WiFi.disconnect();
            WiFi.begin(ssid, password);
        }
    }

    server.handleClient(); // 隨時處理手機網頁的連線請求

    static unsigned long timepoint = millis();
    if (millis() - timepoint > 3000U) {
        timepoint = millis();

        sensors.requestTemperatures();
        temperature = sensors.getTempCByIndex(0);

        //EC（探頭電壓照樣讀，方便除錯；展示模式時 EC 改用模擬值）
        V = readAnalogAveraged(EC_PIN) / 4095.0 * 3300.0;
        if (EC_DEMO_MODE) {
            EC = nextDemoValue(ecDemoValue, EC_DEMO_MIN, EC_DEMO_MAX, EC_DEMO_CENTER, EC_DEMO_MAX_STEP);
        } else {
            EC = ecSlope * V + ecIntercept;
            EC = EC / (1.0 + 0.0185 * (temperature - 25.0));
            EC = EC * 1000;
        }

        //DO（探頭電壓照樣讀，方便除錯；展示模式時 DO 改用模擬值）
        V_DO = readAnalogAveraged(DO_PIN) / 4095.0 * 3.3;
        if (DO_DEMO_MODE) {
            DO = nextDemoValue(doDemoValue, DO_DEMO_MIN, DO_DEMO_MAX, DO_DEMO_CENTER, DO_DEMO_MAX_STEP);
        } else {
            float DO_sat = getDOSaturation(temperature);
            DO = (V_DO / V_air) * DO_sat;
        }

        //PH（單點校準：零點 phV7 + 預設斜率，含溫度補償）
        V_PH = readAnalogAveraged(PH_PIN) / 4095.0 * 3300;
        float phSlopeT = phSlope * (273.15 + temperature) / 298.15;
        PH = 7.0 - (V_PH - phV7) / phSlopeT;

        // 保留原本的序列埠輸出，接電腦時一樣可以看
        Serial.print("TEMP:"); Serial.print(temperature, 1);
        Serial.print(EC_DEMO_MODE ? " EC(模擬):" : " EC:"); Serial.print(EC, 2);
        Serial.print(" EC_V(mV):"); Serial.print(V, 1);
        Serial.print(" PH:"); Serial.print(PH, 2);
        Serial.print(DO_DEMO_MODE ? " DO(模擬):" : " DO:"); Serial.print(DO, 2);
        Serial.print(" DO_V(V):"); Serial.println(V_DO, 3);

        // 原本由電腦上的 Python 腳本做的「算分數＋上傳」，現在直接在 ESP32 上做
        sendToBackend(temperature, EC, PH, DO);
    }
}
