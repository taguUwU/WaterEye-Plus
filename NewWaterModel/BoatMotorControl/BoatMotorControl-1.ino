#include <WiFi.h>
#include <WebServer.h>

// 定義馬達 A 腳位
const int PWMA = 25;
const int AIN1 = 26;
const int AIN2 = 27;

// 定義馬達 B 腳位
const int BIN1 = 14;
const int BIN2 = 18;
const int PWMB = 13;

// 定義 PWM 參數
const int freq = 5000;
const int resolution = 8;
int carSpeed = 200;          // 預設速度 (100 ~ 255)

// 轉彎時，內側（要轉的那一側）馬達降到 carSpeed 的這個比例，形成弧線轉彎，
// 不再是原地自轉。數字越小轉彎越急，數字越接近 1 轉彎越平緩。
const float TURN_SLOWDOWN_RATIO = 0.4;

String currentStatus = "stop";

// ================== 改成連上手機熱點（跟感測器那顆 ESP32 做法一致） ==================
// 原本是 WiFi.softAP() 自己開熱點，手機連上去就上不了網、看不到 Cloud Run 資料；
// 改成 STA 模式連到手機熱點，手機可以同時連這顆 ESP32（區域網路）跟 Cloud Run（行動網路）。
const char* ssid = "你的手機熱點名稱";      // 手機熱點請務必設為 2.4GHz
const char* password = "你的手機熱點密碼";  // 密碼至少 8 位數
// ====================================================================================

WebServer server(80);

// ================== 核心修改：已修正為一左一右對稱槳葉推進邏輯 ==================
void runCar() {
  if (currentStatus == "forward") {
    // 【前進】現在一左一右對稱了，兩邊馬達的電平邏輯必須「相同」，才能同時產生向後的推力
    digitalWrite(AIN1, HIGH); digitalWrite(AIN2, LOW);
    digitalWrite(BIN1, HIGH); digitalWrite(BIN2, LOW);
    ledcWrite(PWMA, carSpeed);
    ledcWrite(PWMB, carSpeed);
  }
  else if (currentStatus == "backward") {
    // 【後退】兩邊同時反轉
    digitalWrite(AIN1, LOW);  digitalWrite(AIN2, HIGH);
    digitalWrite(BIN1, LOW);  digitalWrite(BIN2, HIGH);
    ledcWrite(PWMA, carSpeed);
    ledcWrite(PWMB, carSpeed);
  }
  else if (currentStatus == "left") {
    // 【左轉】改成弧線轉彎：兩邊馬達都維持「前進」方向，左馬達(A)降速、
    // 右馬達(B)維持原速，船頭會往左偏，不再是原地自轉（原本是左馬達反轉）
    digitalWrite(AIN1, HIGH); digitalWrite(AIN2, LOW);
    digitalWrite(BIN1, HIGH); digitalWrite(BIN2, LOW);
    ledcWrite(PWMA, (int)(carSpeed * TURN_SLOWDOWN_RATIO)); // 左馬達減速
    ledcWrite(PWMB, carSpeed);                              // 右馬達維持原速
  }
  else if (currentStatus == "right") {
    // 【右轉】同樣改成弧線轉彎：右馬達(B)降速、左馬達(A)維持原速
    digitalWrite(AIN1, HIGH); digitalWrite(AIN2, LOW);
    digitalWrite(BIN1, HIGH); digitalWrite(BIN2, LOW);
    ledcWrite(PWMA, carSpeed);                              // 左馬達維持原速
    ledcWrite(PWMB, (int)(carSpeed * TURN_SLOWDOWN_RATIO)); // 右馬達減速
  }
  else {
    // 【停止】兩邊都斷電
    digitalWrite(AIN1, LOW); digitalWrite(AIN2, LOW);
    digitalWrite(BIN1, LOW); digitalWrite(BIN2, LOW);
    ledcWrite(PWMA, 0);
    ledcWrite(PWMB, 0);
  }
}
// ====================================================================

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
  html += "</style><title>ESP32 Boat Control</title></head><body>";
  html += "<h2>ESP32 水質感測船 Wi-Fi 控制面板</h2>";

  html += "<div class='row'><button class='btn' onclick=\"sendCmd('/forward')\">▲</button></div>";
  html += "<div class='row'>";
  html += "  <button class='btn' onclick=\"sendCmd('/left')\">◀</button>";
  html += "  <button class='btn stop-btn' onclick=\"sendCmd('/stop')\">🛑</button>";
  html += "  <button class='btn' onclick=\"sendCmd('/right')\">▶</button>";
  html += "</div>";
  html += "<div class='row'><button class='btn' onclick=\"sendCmd('/backward')\">▼</button></div>";

  html += "<div class='slider-container'>";
  html += "  <h3>⏱️ 速度調整: <span id='speedVal'>" + String(carSpeed) + "</span></h3>";
  html += "  <input type='range' min='100' max='255' value='" + String(carSpeed) + "' onchange='updateSpeed(this.value)'>";
  html += "</div>";

  html += "<script>";
  html += "function sendCmd(endpoint) { fetch(endpoint); }";
  html += "function updateSpeed(val) {";
  html += "  document.getElementById('speedVal').innerText = val;";
  html += "  fetch('/setspeed?val=' + val);";
  html += "}";
  html += "</script>";

  html += "</body></html>";
  server.send(200, "text/html", html);
}

void setup() {
  Serial.begin(115200);

  pinMode(AIN1, OUTPUT); pinMode(AIN2, OUTPUT);
  pinMode(BIN1, OUTPUT); pinMode(BIN2, OUTPUT);

  ledcAttach(PWMA, freq, resolution);
  ledcAttach(PWMB, freq, resolution);

  runCar();

  // === 改為 Station 模式，連線至手機熱點（不再自己開 AP） ===
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid, password);
  Serial.print("正在連線至手機熱點...");

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("\nWi-Fi 連線成功！");

  IPAddress IP = WiFi.localIP();
  Serial.print("馬達控制網址: http://");
  Serial.println(IP);
  Serial.println("（這個 IP 要貼到 App 的「馬達 ESP32 位址」欄位裡）");

  server.on("/", handleRoot);
  server.on("/forward", []() { currentStatus = "forward"; runCar(); server.send(200, "text/plain", "OK"); });
  server.on("/backward", []() { currentStatus = "backward"; runCar(); server.send(200, "text/plain", "OK"); });
  server.on("/left", []() { currentStatus = "left"; runCar(); server.send(200, "text/plain", "OK"); });
  server.on("/right", []() { currentStatus = "right"; runCar(); server.send(200, "text/plain", "OK"); });
  server.on("/stop", []() { currentStatus = "stop"; runCar(); server.send(200, "text/plain", "OK"); });

  server.on("/setspeed", []() {
    if (server.hasArg("val")) {
      carSpeed = server.arg("val").toInt();
      runCar();
    }
    server.send(200, "text/plain", "OK");
  });

  server.begin();
}

void loop() {
  // 船在水上訊號不一定穩，熱點斷線時嘗試重連，避免卡死連不回去
  if (WiFi.status() != WL_CONNECTED) {
    static unsigned long lastReconnectAttempt = 0;
    if (millis() - lastReconnectAttempt > 5000U) {
      lastReconnectAttempt = millis();
      Serial.println("WiFi 斷線，嘗試重新連線...");
      // 斷線時先保險停船，避免失去連線時馬達還在轉
      currentStatus = "stop";
      runCar();
      WiFi.disconnect();
      WiFi.begin(ssid, password);
    }
  }

  server.handleClient();
}
