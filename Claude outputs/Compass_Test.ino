#include <Wire.h>

// GY-271 接線：VCC→3.3V、GND→GND、SCL→GPIO22、SDA→GPIO21
const int I2C_SDA = 21;
const int I2C_SCL = 22;

const uint8_t QMC5883L_ADDR = 0x0D;
const uint8_t HMC5883L_ADDR = 0x1E;

bool isQMC = false;
bool isHMC = false;

unsigned long lastPrint = 0;

// 掃描 I2C 匯流排，看模組實際回應在哪個位址，順便確認是 QMC5883L 還是 HMC5883L
void scanI2C() {
  Serial.println("開始掃描 I2C 位址...");
  bool found = false;
  for (uint8_t addr = 1; addr < 127; addr++) {
    Wire.beginTransmission(addr);
    uint8_t err = Wire.endTransmission();
    if (err == 0) {
      found = true;
      Serial.print("找到裝置，位址 = 0x");
      if (addr < 16) Serial.print("0");
      Serial.println(addr, HEX);
      if (addr == QMC5883L_ADDR) {
        isQMC = true;
        Serial.println("  → 這是 QMC5883L 的位址，晶片是 QMC5883L");
      }
      if (addr == HMC5883L_ADDR) {
        isHMC = true;
        Serial.println("  → 這是 HMC5883L 的位址，晶片是真的 HMC5883L（跟程式預設不同，要另外改讀取方式，跟我說一聲）");
      }
    }
  }
  if (!found) {
    Serial.println("⚠️ 完全沒掃到任何 I2C 裝置！檢查：SDA 接 21、SCL 接 22 有沒有接對、VCC/GND 有沒有接、有沒有接錯成別組腳位");
  }
  Serial.println("掃描結束");
  Serial.println("------");
}

void initQMC5883L() {
  Wire.beginTransmission(QMC5883L_ADDR);
  Wire.write(0x0B); Wire.write(0x01); // SET/RESET period，官方建議值
  Wire.endTransmission();
  Wire.beginTransmission(QMC5883L_ADDR);
  Wire.write(0x09); Wire.write(0x1D); // 連續量測, 200Hz, 8G, OSR512
  Wire.endTransmission();
}

// 回傳 true 代表成功讀到資料，x/y/z 用傳參數帶出來
bool readQMC5883L(int16_t &x, int16_t &y, int16_t &z) {
  Wire.beginTransmission(QMC5883L_ADDR);
  Wire.write(0x00);
  if (Wire.endTransmission(false) != 0) return false;
  Wire.requestFrom((int)QMC5883L_ADDR, 6);
  if (Wire.available() < 6) return false;
  x = (int16_t)(Wire.read() | (Wire.read() << 8));
  y = (int16_t)(Wire.read() | (Wire.read() << 8));
  z = (int16_t)(Wire.read() | (Wire.read() << 8));
  return true;
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Wire.begin(I2C_SDA, I2C_SCL);
  Serial.println("==============================================");
  Serial.println("羅盤測試開始");
  Serial.println("==============================================");
  scanI2C();

  if (isQMC) {
    initQMC5883L();
    Serial.println("已依 QMC5883L 初始化完成，開始讀取方向。");
    Serial.println("請拿著模組慢慢順時針轉一圈，觀察角度是不是從 0 平滑增加到 360：");
    Serial.println("- 如果角度隨順時針轉動而增加 → 正常，程式不用改");
    Serial.println("- 如果角度隨順時針轉動反而減少 → 之後在主程式把 COMPASS_INVERT_TURN_SIGN 設成 true");
    Serial.println("------");
  } else if (isHMC) {
    Serial.println("偵測到的是 HMC5883L，不是 QMC5883L，這支測試程式的讀取邏輯不適用，先跟我說，我改一版給你。");
  } else {
    Serial.println("沒掃到羅盤，先解決上面列出的接線問題，再重新上傳這支程式測試。");
  }
}

void loop() {
  if (!isQMC) return; // 沒偵測到 QMC5883L 就不繼續讀，避免印一堆沒意義的錯誤

  if (millis() - lastPrint > 300) {
    lastPrint = millis();
    int16_t x, y, z;
    if (!readQMC5883L(x, y, z)) {
      Serial.println("讀取失敗（I2C 沒回應），檢查接線有沒有鬆掉");
      return;
    }
    float heading = atan2((float)y, (float)x) * 180.0 / PI;
    if (heading < 0) heading += 360.0;

    Serial.print("X=");  Serial.print(x);
    Serial.print("  Y="); Serial.print(y);
    Serial.print("  Z="); Serial.print(z);
    Serial.print("  → 角度: "); Serial.print(heading, 1);
    Serial.println(" 度");
  }
}
