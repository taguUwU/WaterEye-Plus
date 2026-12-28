// ================== 羅盤硬鐵校正小程式 ==================
// 只是拿來「量出」MAG_OFFSET_X / MAG_OFFSET_Y 這兩個數字，跟主程式 BoatMotorControl2.ino
// 沒有關係，馬達、GPS 都不會動，單純讀羅盤而已。
//
// 使用方式：
// 1. 把這支程式燒進 ESP32（跟主程式用同一片板子、同一個羅盤模組，接線也一樣：
//    I2C_SDA = 21, I2C_SCL = 22）。
// 2. 打開序列埠監控視窗（鮑率 115200）。
// 3. 把羅盤模組裝在「船上實際會裝的那個位置」（很重要：校正要跟實際安裝位置、
//    附近線材馬達位置一致，拆下來拿在手上轉效果會不準），然後緩慢、平穩地把它
//    轉完整一整圈（360 度），大概花 15~20 秒轉完，水平轉，不要翻面、不要晃動。
// 4. 轉完之後看序列埠印出來的 MAG_OFFSET_X / MAG_OFFSET_Y 建議值（這兩個數字
//    會隨著你轉動持續更新，轉完整整一圈、數字穩定不太跳動之後，那組數值就是了）。
// 5. 把這兩個數字填回 BoatMotorControl2.ino 裡的 MAG_OFFSET_X / MAG_OFFSET_Y。
// 6. 校正好之後要重新燒錄回主程式 BoatMotorControl2.ino，不要留著這支校正程式在船上跑。

#include <Wire.h>

const int I2C_SDA = 21;
const int I2C_SCL = 22;
const uint8_t QMC5883L_ADDR = 0x0D;

int16_t minX = 32767, maxX = -32768;
int16_t minY = 32767, maxY = -32768;

void initCompass() {
  Wire.begin(I2C_SDA, I2C_SCL);
  Wire.beginTransmission(QMC5883L_ADDR);
  Wire.write(0x0B); Wire.write(0x01);
  Wire.endTransmission();
  Wire.beginTransmission(QMC5883L_ADDR);
  Wire.write(0x09); Wire.write(0x1D);
  Wire.endTransmission();
}

bool readRaw(int16_t &x, int16_t &y) {
  Wire.beginTransmission(QMC5883L_ADDR);
  Wire.write(0x00);
  if (Wire.endTransmission(false) != 0) return false;
  Wire.requestFrom((int)QMC5883L_ADDR, 6);
  if (Wire.available() < 6) return false;
  x = (int16_t)(Wire.read() | (Wire.read() << 8));
  y = (int16_t)(Wire.read() | (Wire.read() << 8));
  int16_t z = (int16_t)(Wire.read() | (Wire.read() << 8));
  (void)z;
  return true;
}

void setup() {
  Serial.begin(115200);
  delay(500);
  initCompass();
  Serial.println("=== 羅盤硬鐵校正 ===");
  Serial.println("把羅盤裝在船上實際位置，緩慢轉完整一圈（約15~20秒），");
  Serial.println("看下面的 MAG_OFFSET_X / MAG_OFFSET_Y 數字轉完後穩定下來就可以用了。");
  Serial.println();
}

void loop() {
  int16_t x, y;
  if (readRaw(x, y)) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;

    float offsetX = (maxX + minX) / 2.0;
    float offsetY = (maxY + minY) / 2.0;

    Serial.print("raw x=");  Serial.print(x);
    Serial.print(" y=");     Serial.print(y);
    Serial.print("   範圍 x[");  Serial.print(minX); Serial.print(",");  Serial.print(maxX); Serial.print("]");
    Serial.print(" y[");  Serial.print(minY); Serial.print(",");  Serial.print(maxY); Serial.print("]");
    Serial.print("   ---> MAG_OFFSET_X = "); Serial.print(offsetX, 1);
    Serial.print("   MAG_OFFSET_Y = "); Serial.println(offsetY, 1);
  } else {
    Serial.println("羅盤讀取失敗，檢查接線 / I2C 位址");
  }
  delay(100);
}
