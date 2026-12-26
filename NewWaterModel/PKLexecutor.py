from datetime import datetime
import math
import re
import serial
import time
import requests

ser = serial.Serial('COM3', 115200, timeout=1)
time.sleep(2)


def calculate_ccme_wqi(temperature, ec, ph, do):
    """CCME Water Quality Index，跟 main.py／train_forecast.py 用的是同一條公式。
    標準範圍：溫度 12~25°C、導電度 500~1400 µS/cm、pH 6.5~8.5、溶氧 6.5~8 mg/L。
    （pH 6.5~8.5 依據台灣「地面水體分類及水質標準」甲類）
    改其中一處記得三處都要一起改。"""
    excursion_do = 0.0
    excursion_ph = 0.0
    excursion_tp = 0.0
    excursion_ec = 0.0
    correct = 0
    error = 0

    if do < 6.5:
        error += 1
        excursion_do = 1 - (do / 6.5)
    elif do > 8:
        error += 1
        excursion_do = (do - 8) / 8
    else:
        correct += 1

    if ph < 6.5:
        error += 1
        excursion_ph = 1 - (ph / 6.5)
    elif ph > 8.5:
        error += 1
        excursion_ph = (ph - 8.5) / 8.5
    else:
        correct += 1

    if temperature < 12:
        error += 1
        excursion_tp = 1 - (temperature / 12)
    elif temperature > 25:
        error += 1
        excursion_tp = (temperature - 25) / 25
    else:
        correct += 1

    if ec < 500:
        error += 1
        excursion_ec = 1 - (ec / 500)
    elif ec > 1400:
        error += 1
        excursion_ec = (ec - 1400) / 1400
    else:
        correct += 1

    total = correct + error
    f1 = error / total * 100
    f2 = error / total * 100
    excursion_all = excursion_do + excursion_ph + excursion_tp + excursion_ec
    nse = excursion_all / 4
    f3 = nse / (0.01 * nse + 0.01)

    return round(100 - math.sqrt(f1 ** 2 + f2 ** 2 + f3 ** 2) / 1.732, 2)


# 後端網址：已改成正式部署好的 Cloud Run 網址，不再送到本機 127.0.0.1:8001。
# Cloud Run 服務本來就是一直開著的，不用另外手動啟動本機後端。
BACKEND_URL = "https://watereye-backend-556936784210.asia-east1.run.app/receive-data"

# 板子現在印出來的格式是 "TEMP:25.00" / "EC:800.00" / "PH:7.50" / "DO:7.20" 這種
# 有明確標籤的單行數字。改用「認標籤」而不是「認第幾行」來解析，
# 這樣不管 DFRobot 函式庫自己插了多少除錯訊息在中間，都不會被打亂。
FIELD_PATTERNS = {
    "temperature": re.compile(r"^TEMP:\s*(-?\d+\.?\d*)"),
    "ec": re.compile(r"^EC:\s*(-?\d+\.?\d*)"),
    "ph": re.compile(r"^PH:\s*(-?\d+\.?\d*)"),
    "do": re.compile(r"^DO:\s*(-?\d+\.?\d*)"),
}

# 合理性檢查：超出這個範圍代表感測器讀數明顯異常（例如探頭沒接好），
# 整筆跳過不上傳，避免把壞資料寫進資料庫、污染圖表跟預測模型。
VALID_RANGES = {
    "temperature": (-10, 50),
    "ec": (0, 5000),
    "ph": (0, 14),
    "do": (0, 20),
}

reading = {}  # 累積中的一筆讀數，集滿 temperature/ec/ph/do 四項才算完整


while True:
    try:
        line = ser.readline().decode(errors="ignore").strip()

        if not line:
            continue

        print("收到數據", line)

        matched_field = None
        for field, pattern in FIELD_PATTERNS.items():
            m = pattern.match(line)
            if m:
                matched_field = field
                reading[field] = float(m.group(1))
                break

        if matched_field is None:
            # 認不得的行（函式庫自己印的除錯訊息、原始電壓等），直接忽略
            continue

        if len(reading) < 4:
            continue

        temperature = reading["temperature"]
        ec = reading["ec"]
        ph = reading["ph"]
        do = reading["do"]

        out_of_range = [
            f"{field}={value}"
            for field, value in reading.items()
            if not (VALID_RANGES[field][0] <= value <= VALID_RANGES[field][1])
        ]
        if out_of_range:
            print("讀數不合理，略過這筆，不上傳：", ", ".join(out_of_range))
            reading = {}
            continue

        try:
            # 直接用 CCME WQI 公式算分數（不用模型預測，公式現算最準）
            score = f"{calculate_ccme_wqi(temperature, ec, ph, do):.2f}"

            # 目前時間
            now_time = datetime.now().strftime('%Y-%m-%d %H:%M')

            # 顯示預測結果
            print("本次讀數", f"溫度={temperature}°C EC={ec}µS/cm PH={ph} DO={do}mg/L")
            print("預測結果", score, "Score")
            print("目前時間", now_time, '\n')
            payload = {
                "temperature": temperature,
                "ec": ec,
                "ph": ph,
                "do": do,
                "score": score,
                "now_time": now_time
            }

            # 用 POST 送到 FastAPI（Cloud Run 正式後端）
            response = requests.post(
                BACKEND_URL,  # 後端 POST /receive-data
                json=payload,
                timeout=10,
            )
            print("上傳結果", response.status_code, response.text)
            time.sleep(1)

        except Exception as e:
            print("解析錯誤:", e)

        reading = {}

    except Exception as e:
        print("發生錯誤:", e)
        break
