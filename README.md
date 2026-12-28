# WaterEye+ 智慧水質分析系統

**AquaMind：結合動態巡航、即時感知與風險預測之智慧水質監測系統**

🏆 中科大 115 年專題競賽第 3 名

國立臺中科技大學 資訊工程系 畢業專題。

一艘可以**自動航行的水質檢測船**，搭配手機 App：船在水面上自動巡航、即時量測水質（水溫、pH、導電度、溶氧），資料上傳雲端後，App 可以查看即時數值、歷史紀錄、水質分數、AI 趨勢預測，還能問智慧助理、遙控船的航線。

---

## 系統架構

```mermaid
flowchart LR
    subgraph 船上
        S[感測 ESP32<br/>水溫・pH・EC・DO]
        M[馬達 ESP32<br/>導航・羅盤]
    end
    subgraph 岸邊
        U[UWB 基站 A1~A3] -->|距離| PC[電腦<br/>uwb_receiver]
    end
    PC -->|UDP 8010<br/>船的經緯度| M
    S -->|HTTPS 每 3 秒| B[雲端後端<br/>FastAPI on Cloud Run]
    B <--> F[(Firebase<br/>Firestore)]
    B --> AI[預測模型<br/>Claude 智慧助理]
    App[手機 App<br/>water_dash] -->|查資料・預測・聊天| B
    App -->|WiFi 遙控・航點・範圍清掃| M
```

| 部分 | 做什麼 |
|---|---|
| 感測 ESP32 | 每 3 秒量一次水質，算出 CCME WQI 水質分數，直接上傳到後端 |
| 馬達 ESP32 | 控制兩顆馬達；支援遙控、航點導航、M 型範圍清掃、返航 |
| UWB 接收程式 | 用三個基站的距離算出船的位置（取代 GPS），換算成經緯度送給船 |
| 後端 | 接收資料、存進 Firestore、提供歷史資料、AI 趨勢預測、智慧助理 |
| App | 即時水質、歷史報表、預測圖表、智慧助理、船隻控制與地圖 |

---

## 資料夾說明

| 資料夾 | 內容 |
|---|---|
| `water_dash/` | 手機 App（Expo + React Native + Expo Router） |
| `docker_test/` | 後端（FastAPI），部署在 Google Cloud Run；`forecast_*.joblib` 是 4 個預測模型 |
| `NewWaterModel/WaterECAnalysis2/` | **感測 ESP32** 程式（水溫、pH、EC、DO、上傳後端） |
| `BoatMotorControl2/` | **馬達 ESP32** 程式（導航、UWB 接收、範圍清掃） |
| `uwb_receiver/` | 電腦端 UWB 定位接收程式（Python），詳細說明見裡面的 `README.txt` |
| `NewWaterModel/` | 早期的水質分數／溶氧模型與訓練程式（`training/`）、資料（`Data/`） |
| `Claude outputs/` | 工具程式：預測模型訓練（`train_forecast_v2.py`）、羅盤校正（`compass_calibration.ino`）、GPS／羅盤測試、驗證報告 |

---

## 快速開始

### 1. 手機 App（water_dash）

需要：[Node.js](https://nodejs.org/)（LTS 版）

```bash
cd water_dash
npm install          # 第一次下載專案後要跑，會裝回 node_modules
npx expo start       # 啟動，手機掃 QR code
npx expo start -c    # 畫面沒更新時，清快取再啟動
```

- 後端網址寫在 `services/api.js` 的 `API_BASE_URL`。
- Firebase 設定在 `services/firebaseConfig.js`。
- 地圖頁用到 `expo-maps`，需要 development build（`npx expo run:android` 或 EAS build），Expo Go 可能無法顯示地圖。

### 2. 後端（docker_test）

需要：Python 3.11

API：

| 方法 | 路徑 | 用途 |
|---|---|---|
| POST | `/receive-data` | 感測 ESP32 上傳一筆水質資料 |
| GET | `/history` | 取得歷史資料 |
| GET | `/predict-trend` | AI 預測未來 1 小時（每 5 分鐘一步）的水質 |
| POST | `/assistant/chat` | 智慧助理（呼叫 Claude API） |

**在自己電腦上跑**（PowerShell）：

```powershell
cd docker_test
pip install -r requirements.txt
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\你的路徑\firebase-adminsdk 金鑰.json"
$env:ANTHROPIC_API_KEY = "你的 Claude API 金鑰"    # 不用智慧助理可以不設
python main.py                                     # 開在 http://localhost:8080
```

打開 `http://localhost:8080/docs` 可以直接測試每個 API。

**部署到 Cloud Run**（已安裝並登入 gcloud）：

```bash
cd docker_test
gcloud run deploy watereye-backend --source . --region asia-east1
```

雲端上的金鑰已經設定在 Cloud Run／Secret Manager，重新部署會沿用，不用另外設。

### 3. 感測 ESP32（NewWaterModel/WaterECAnalysis2）

Arduino IDE 需要：

- 開發板：**ESP32**（開發板管理員安裝 esp32）
- 程式庫：`DFRobot_EC`、`OneWire`、`DallasTemperature`

接腳：EC → GPIO36、pH → GPIO39、DO → GPIO34、水溫（DS18B20）→ GPIO32

燒錄前修改程式開頭：

```cpp
const char* ssid = "手機熱點名稱";      // 一定要 2.4GHz
const char* password = "熱點密碼";
```

燒錄後手機連同一個熱點，打開 `http://boat.local` 可以看即時數值、做校準。

**校準**

| 感測器 | 方法 |
|---|---|
| EC | 探頭泡進 **1413 µS/cm** 校準液 → 網頁按「校準 EC」 |
| pH | 探頭泡進 **pH 7.00** 緩衝液，讀值穩定後 → 網頁按「校準 pH」（單點校準）；用 pH 6.86 校準液的話，把 `PH_CAL_BUFFER` 改成 6.86 |
| DO | 探頭沾濕放在空氣中（或泡進打氣 10～20 分鐘的飽和水），電壓穩定後把電壓填進 `V_air`，重新燒錄 |

**展示模式（模擬值）**

```cpp
#define EC_DEMO_MODE  true   // EC 用 700~800 µS/cm 的模擬值
#define DO_DEMO_MODE  true   // DO 用 6.8~7.6 mg/L 的模擬值
```

- 打開時，該項目**不是實測值**，序列埠和 `boat.local` 網頁會標示「模擬」。上傳到後端的資料不會另外標記，所以這段時間的 EC／DO 資料不能當實驗結果，也不要拿來訓練模型。
- 改成 `false` 就恢復實測。
- 原因：ESP32 內建 ADC 在約 100 mV 以下會讀成 0，低導電度的水（例如自來水）量不到，之後要外接 **ADS1115** 解決。

### 4. 馬達 ESP32（BoatMotorControl2）

Arduino IDE 需要：

- 開發板：**ESP32**
- 程式庫：`TinyGPSPlus`、`ArduinoJson`（作者 Benoit Blanchon）

燒錄前確認：

- `ssid`／`password`：跟感測 ESP32、UWB 電腦連**同一個手機熱點**。
- `MAG_OFFSET_X`／`MAG_OFFSET_Y`：羅盤硬鐵校正值，換羅盤或換安裝位置要用 `Claude outputs/compass_calibration.ino` 重新量。

導航方式：

- **航點導航**：算出目標方位角跟羅盤比較，差 8° 以內直走，超過就差速轉彎；離目標 1.2 m（UWB）／3 m（GPS）內算到達。
- **範圍清掃**：在 App 地圖上圈出多邊形，船走 **M 型（之字形）**路線，用「追胡蘿蔔法」沿線前進。
- **位置來源**：UWB 優先，2 秒沒收到 UWB 才改用 GPS；都沒有會自動停船。

### 5. UWB 定位接收（uwb_receiver）

需要：Python 3.10 以上

```powershell
cd uwb_receiver
powershell -ExecutionPolicy Bypass -File .\run_receiver.ps1 -InstallDependencies   # 第一次
powershell -ExecutionPolicy Bypass -File .\run_receiver.ps1                        # 之後
```

- `receiver_config.json` 要填：三個基站的實際公尺座標（`anchors`）、A1 的經緯度和 +x 軸方位角（`geo`）。`geo` 沒填的話只會印 x、y，不會送給船。
- 電腦要跟馬達 ESP32 連同一個熱點，防火牆要允許 Python 收發 UDP。
- 完整說明見 `uwb_receiver/README.txt`。

---

## 水質分數（CCME WQI）

四項指標的合格範圍：

| 指標 | 合格範圍 |
|---|---|
| 水溫 | 12～25 °C |
| 導電度 EC | 500～1400 µS/cm |
| pH | 6.5～8.5（台灣地面水體甲類標準） |
| 溶氧 DO | 6.5～8 mg/L |

分數 = 100 − √(F1² + F2² + F3²) ÷ 1.732：F1 是超標項目的比例，F2 是超標次數的比例（每次只算單筆資料，所以 F2 = F1），F3 是超標的幅度。

公式同時寫在**感測 ESP32、後端 `main.py`、訓練程式**，改其中一處要一起改。

---

## 團隊協作（GitHub Desktop）

**第一次下載**：GitHub Desktop →「File」→「Clone repository」→ 選 `WaterEye-Plus`

**每次開始工作前**：按「Fetch origin」→ 有新東西就按「Pull origin」，先拿到組員的最新版本

**改完程式後**：

1. 左邊會列出改過的檔案。
2. Summary 寫改了什麼（例如：`pH 改成單點校準`）。
3. 按「Commit to main」（存檔）。
4. 按「Push origin」（上傳）。

兩個人不要同時改同一個檔案，容易衝突。

---

## ⚠️ 安全注意

以下檔案**不能上傳**，`.gitignore` 已經排除，需要的組員請私下傳：

- Firebase 管理員金鑰（`*firebase-adminsdk*.json`）
- Claude API 金鑰（只放在環境變數或 Cloud Run Secret Manager）

倉庫設為**私人（Private）**，因為程式裡有熱點密碼和 Google 地圖 API 金鑰。

---

## 已知限制

- ESP32 內建 ADC 在低電壓有盲區，低導電度的水量不到（規劃外接 ADS1115）。
- 感測 ESP32 的飽和溶氧公式在 25 °C 以上偏高，DO 實測值會偏大，要改用查表。
- 多支探頭放在同一攤水裡會互相電氣干擾，目前沒有隔離模組。
- 預測模型用台北的測站資料訓練，實際用在魚塭前要用當地資料重新調整。
