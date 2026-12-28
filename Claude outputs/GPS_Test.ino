#include <TinyGPS++.h>
#include <HardwareSerial.h>

// GY-NEO6MV2 接線：模組 TX → 這裡的 GPS_RX_PIN，模組 RX → 這裡的 GPS_TX_PIN（方向是交叉的）
const int GPS_RX_PIN = 16;
const int GPS_TX_PIN = 17;
const uint32_t GPS_BAUD = 9600;

HardwareSerial gpsSerial(1);
TinyGPSPlus gps;

unsigned long lastPrint = 0;

void setup() {
  Serial.begin(115200);
  gpsSerial.begin(GPS_BAUD, SERIAL_8N1, GPS_RX_PIN, GPS_TX_PIN);
  Serial.println("==============================================");
  Serial.println("GPS 測試開始，請拿到戶外、天空視野開闊的地方測試");
  Serial.println("室內幾乎收不到衛星訊號，這是正常的，不是壞掉");
  Serial.println("==============================================");
}

void loop() {
  // 把 GPS 模組傳來的原始資料餵給解析器
  while (gpsSerial.available() > 0) {
    gps.encode(gpsSerial.read());
  }

  if (millis() - lastPrint > 1000) {
    lastPrint = millis();

    Serial.print("累計收到字元數: ");
    Serial.print(gps.charsProcessed());
    Serial.print("　累計定位成功句數: ");
    Serial.println(gps.sentencesWithFix());

    // 開機快 10 秒了幾乎完全沒收到任何字元，代表接線或供電有問題，不是訊號不好的問題
    if (millis() > 10000 && gps.charsProcessed() < 10) {
      Serial.println("⚠️ 幾乎沒收到任何資料，先檢查：");
      Serial.println("   1) 模組的 TX 是不是接到 ESP32 的 GPIO16（不是接反成 RX）");
      Serial.println("   2) 模組的 RX 是不是接到 ESP32 的 GPIO17");
      Serial.println("   3) 模組有沒有通電（大部分模組通電後會有一顆燈先恆亮，定位成功後會開始閃爍）");
      Serial.println("   4) GND 有沒有接");
      Serial.println("------");
      return;
    }

    if (gps.location.isValid()) {
      Serial.print("緯度: "); Serial.print(gps.location.lat(), 6);
      Serial.print("　經度: "); Serial.println(gps.location.lng(), 6);
      Serial.print("衛星數: "); Serial.println(gps.satellites.isValid() ? gps.satellites.value() : 0);
      Serial.print("這筆定位的新舊程度(毫秒，數字越小代表越即時): "); Serial.println(gps.location.age());

      if (gps.date.isValid() && gps.time.isValid()) {
        Serial.printf("GPS 日期時間(UTC，不是台灣時間，要自己+8小時): %04d-%02d-%02d %02d:%02d:%02d\n",
                      gps.date.year(), gps.date.month(), gps.date.day(),
                      gps.time.hour(), gps.time.minute(), gps.time.second());
      }
      Serial.println("✅ 定位成功，可以進到下一步整合羅盤跟馬達程式了");
    } else {
      Serial.println("尚未定位成功：有收到資料，但還沒抓到衛星定位");
      Serial.println("冷啟動（模組第一次用、或很久沒開）可能要等 30 秒到幾分鐘，請保持在戶外不要動");
    }

    Serial.println("------");
  }
}
