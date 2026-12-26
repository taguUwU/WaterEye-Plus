from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from fastapi.middleware.cors import CORSMiddleware
import os
import json
import math
import traceback
from datetime import datetime, timedelta, timezone

import joblib
import numpy as np
import pandas as pd
import requests
import firebase_admin
from firebase_admin import credentials, firestore

app = FastAPI()

# 允許跨域請求（CORS設定）
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 初始化 Firebase Admin SDK
# 本機開發：把下載的服務帳戶金鑰 JSON 檔案路徑設進環境變數 GOOGLE_APPLICATION_CREDENTIALS
# 部署到 Cloud Run：透過 Secret Manager 把金鑰內容注入環境變數 FIREBASE_SERVICE_ACCOUNT_JSON
#（不要把金鑰檔案打包進映像檔或上傳到 Git）
firebase_service_account_json = os.environ.get("FIREBASE_SERVICE_ACCOUNT_JSON")
if firebase_service_account_json:
    cred = credentials.Certificate(json.loads(firebase_service_account_json))
else:
    cred = credentials.ApplicationDefault()

firebase_admin.initialize_app(cred)
db = firestore.client()

# --------------------------------------------------------------------------
# 智慧助理：讓「水質助理」串接 Claude API，不再只是關鍵字比對的固定模板。
# 金鑰一樣透過 Secret Manager 注入環境變數 ANTHROPIC_API_KEY，
# 不要把金鑰寫進程式碼或上傳到 Git。沒設定金鑰時 /assistant/chat 會回 503，
# 不影響其他既有功能。
# --------------------------------------------------------------------------
ANTHROPIC_API_KEY = os.environ.get("ANTHROPIC_API_KEY")
ANTHROPIC_MODEL = "claude-sonnet-5"
ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages"

READINGS_COLLECTION = "water_quality_readings"

# 內存資料存儲（保留給舊版 /history 端點相容用）
history_data = []

# --------------------------------------------------------------------------
# AI 水質趨勢預測：載入「趨勢預測模型」，分數則直接用 CCME WQI 公式現算
#（不再用 RandomForest 分數模型去逼近公式——那顆模型的訓練參數把輸出
# 壓成只有 13 種離散值，會讓預測分數看起來卡卡的、不連續。改成直接算
# 公式後，分數會跟 PKLexecutor.py 現場算出來的「目前分數」用同一套邏輯，
# 準確又前後一致。三個地方都用同一條公式，改動時記得三處一起改：
# 這裡、train_forecast.py、NewWaterModel/PKLexecutor.py）
#
#   - forecast_*.joblib：趨勢預測模型，過去 LAG_STEPS 筆 -> 下一筆的該項指標，
#     用遞迴（recursive）方式重複套用，滾出未來 HORIZON_STEPS 步的預測值
#   - _calculate_ccme_wqi()：用預測出來的 (T,EC,PH,DO) 直接算出該步的分數
#
# 用 try/except 包起來、失敗時不讓整個服務掛掉：即使模型檔案有問題，
# /receive-data 和 /history 這些既有功能還是要能正常運作。
# --------------------------------------------------------------------------
MODEL_METRICS = ["Temperature", "EC", "PH", "DO"]
FIELD_TO_MODEL = {"Temperature": "temperature", "EC": "ec", "PH": "ph", "DO": "do"}

FORECAST_META_PATH = "forecast_meta.json"

models_ready = False
model_load_error = None
forecast_models = {}
forecast_meta = {}

try:
    with open(FORECAST_META_PATH, "r", encoding="utf-8") as f:
        forecast_meta = json.load(f)
    for metric in MODEL_METRICS:
        forecast_models[metric] = joblib.load(f"forecast_{metric.lower()}.joblib")
    models_ready = True
    print("[predict-trend] 模型載入成功")
except Exception as exc:  # noqa: BLE001 - 啟動階段任何失敗都要吞下，不能讓服務起不來
    model_load_error = str(exc)
    print(f"[predict-trend] 模型載入失敗，/predict-trend 將無法使用：{exc}")
    traceback.print_exc()


def _calculate_ccme_wqi(temperature, ec, ph, do):
    """CCME Water Quality Index，跟 train_forecast.py／PKLexecutor.py 用的是同一條公式。
    標準範圍：溫度 12~25°C、導電度 500~1400 µS/cm、pH 6.5~8.5、溶氧 6.5~8 mg/L。
    pH 6.5~8.5 依據台灣「地面水體分類及水質標準」甲類（原本 7~8 不對稱、沒有出處）。"""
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

LAG_STEPS = forecast_meta.get("lag_steps", 6)
HORIZON_STEPS = forecast_meta.get("horizon_steps", 12)
STEP_MINUTES = forecast_meta.get("step_minutes", 5)
FEATURE_COLS = forecast_meta.get("feature_cols", [])
LOG1P_METRICS = set(forecast_meta.get("log1p_metrics", []))
STEP_MAE = forecast_meta.get("step_mae", {})


def _to_model_space(metric, value):
    return float(np.log1p(value)) if metric in LOG1P_METRICS else float(value)


def _from_model_space(metric, value):
    return float(np.expm1(value)) if metric in LOG1P_METRICS else float(value)


SENSOR_FIELDS = ("temperature", "ec", "ph", "do")

# 跟 water_dash/utils/waterQuality.js 的 NORMAL_RANGES 用同一套標準
# （也是 CCME WQI 公式的合格範圍），避免助理講的「正常/異常」跟 app 顯示的不一致。
NORMAL_RANGES = {
    "temperature": (12, 25),
    "ec": (500, 1400),
    "ph": (6.5, 8.5),
    "do": (6.5, 8),
}
METRIC_LABELS = {"temperature": "水溫", "ec": "導電度", "ph": "pH 值", "do": "溶氧量"}
METRIC_UNITS = {"temperature": "°C", "ec": "µS/cm", "ph": "", "do": "mg/L"}
CONTEXT_HISTORY_LIMIT = 24  # 智慧助理組背景資訊時，最多參考最近幾筆有效讀數


def _is_valid_reading(data):
    """判斷一筆讀數是不是正常的感測資料，用來擋掉測試時誤傳的 0 值假資料。
    溫度、導電度、pH、溶氧只要有任一項剛好是 0，現實水體幾乎不可能出現這種組合，
    幾乎可以確定是測試/預設資料，不該被寫進資料庫或拿來預測。"""
    for field in SENSOR_FIELDS:
        value = data.get(field)
        if not isinstance(value, (int, float)) or value == 0:
            return False
    return True


def _record_time(data):
    """優先用 Firestore 的 created_at（伺服器時間，最可靠），沒有的話退回 now_time 字串。"""
    created_at = data.get("created_at")
    if created_at is not None:
        try:
            return created_at.astimezone(timezone.utc) if created_at.tzinfo else created_at.replace(tzinfo=timezone.utc)
        except Exception:
            pass
    now_time = data.get("now_time")
    if now_time:
        try:
            parsed = datetime.fromisoformat(str(now_time).replace("Z", "+00:00"))
            return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
        except Exception:
            pass
    return datetime.now(timezone.utc)


def _run_forecast(rows):
    """rows：依時間「舊到新」排序、至少 LAG_STEPS 筆的有效讀數（欄位是 temperature/ec/ph/do）。
    回傳 (forecast_list, base_time)。跟 /predict-trend 用的是同一份邏輯，
    智慧助理組背景資訊時也會呼叫這個函式拿「未來預測」當參考，兩邊不用各寫一次。"""
    base_time = _record_time(rows[-1])

    # 遞迴預測用的滾動視窗，維持「建模空間」（EC 是 log1p 過的數值）
    window = [
        [_to_model_space(metric, row[FIELD_TO_MODEL[metric]]) for metric in MODEL_METRICS]
        for row in rows
    ]

    forecast = []
    for step in range(1, HORIZON_STEPS + 1):
        feature_row = {}
        for lag in range(1, LAG_STEPS + 1):
            values = window[-lag]
            for metric, value in zip(MODEL_METRICS, values):
                feature_row[f"{metric}_lag{lag}"] = value
        feature_vector = pd.DataFrame([feature_row])[FEATURE_COLS]

        next_model_values = {}
        next_actual = {}
        for metric in MODEL_METRICS:
            pred_m = float(forecast_models[metric].predict(feature_vector)[0])
            next_model_values[metric] = pred_m
            next_actual[metric] = _from_model_space(metric, pred_m)

        score = _calculate_ccme_wqi(
            next_actual["Temperature"], next_actual["EC"], next_actual["PH"], next_actual["DO"]
        )
        future_time = base_time + timedelta(minutes=STEP_MINUTES * step)

        forecast.append(
            {
                "step": step,
                "time": future_time.isoformat(),
                "temperature": round(next_actual["Temperature"], 2),
                "ec": round(next_actual["EC"], 1),
                "ph": round(next_actual["PH"], 3),
                "do": round(next_actual["DO"], 2),
                "score": round(score, 1),
                # 每一步的不確定範圍（用實際保留測試資料算出的 MAE），
                # 讓前端可以畫出「越往未來、範圍越寬」的信賴區間帶，
                # 而不是讓使用者誤以為每一步都一樣準。
                "mae": {
                    "temperature": STEP_MAE.get("Temperature", [None] * HORIZON_STEPS)[step - 1],
                    "ec": STEP_MAE.get("EC", [None] * HORIZON_STEPS)[step - 1],
                    "ph": STEP_MAE.get("PH", [None] * HORIZON_STEPS)[step - 1],
                    "do": STEP_MAE.get("DO", [None] * HORIZON_STEPS)[step - 1],
                    "score": STEP_MAE.get("Score", [None] * HORIZON_STEPS)[step - 1],
                },
            }
        )

        window.append([next_model_values[m] for m in MODEL_METRICS])
        window.pop(0)

    return forecast, base_time


def _build_water_context():
    """組一段文字，描述系統裡「現在」真實的水質狀況，餵給 Claude 當背景資訊，
    讓智慧助理回答問題時是根據真實數據在講，不是憑空講水質通用知識。"""
    try:
        query = (
            db.collection(READINGS_COLLECTION)
            .order_by("created_at", direction=firestore.Query.DESCENDING)
            .limit(CONTEXT_HISTORY_LIMIT + 10)
        )
        docs = list(query.stream())
        # 新到舊排序，濾掉無效讀數後只保留最近 CONTEXT_HISTORY_LIMIT 筆
        valid_rows = [doc.to_dict() for doc in docs if _is_valid_reading(doc.to_dict())][:CONTEXT_HISTORY_LIMIT]
    except Exception:
        traceback.print_exc()
        return "目前無法讀取感測資料庫，若使用者詢問即時數據，請誠實告知系統暫時無法取得最新讀數，不要編造數字。"

    if not valid_rows:
        return "目前資料庫裡還沒有任何有效的感測讀數，若使用者詢問即時數據，請誠實告知目前尚無資料，不要編造數字。"

    latest = valid_rows[0]
    lines = ["【目前最新一筆感測讀數】"]
    for metric in SENSOR_FIELDS:
        value = latest.get(metric)
        lo, hi = NORMAL_RANGES[metric]
        in_range = isinstance(value, (int, float)) and lo <= value <= hi
        status = "正常" if in_range else "超出正常範圍"
        lines.append(f"{METRIC_LABELS[metric]}：{value}{METRIC_UNITS[metric]}（合格範圍 {lo}~{hi}，目前{status}）")
    if isinstance(latest.get("score"), (int, float)):
        lines.append(f"水質分數：{latest['score']}")

    # 簡單趨勢：比較這批資料「較新一半」跟「較舊一半」的平均分數
    scores = [r.get("score") for r in valid_rows if isinstance(r.get("score"), (int, float))]
    if len(scores) >= 4:
        half = len(scores) // 2
        newer_avg = sum(scores[:half]) / half
        older_avg = sum(scores[half:]) / (len(scores) - half)
        diff = newer_avg - older_avg
        if abs(diff) < 2:
            trend_text = "最近的水質分數大致持平，沒有明顯變化"
        elif diff > 0:
            trend_text = f"最近的水質分數呈現上升趨勢，比稍早提升了約 {diff:.1f} 分"
        else:
            trend_text = f"最近的水質分數呈現下降趨勢，比稍早下降了約 {abs(diff):.1f} 分"
        lines.append(f"【近期趨勢】{trend_text}")

    # 如果趨勢預測模型可用，順便給「未來預測」當參考
    if models_ready and len(valid_rows) >= LAG_STEPS:
        try:
            rows_for_forecast = valid_rows[:LAG_STEPS][::-1]
            forecast, _ = _run_forecast(rows_for_forecast)
            last = forecast[-1]
            lines.append(
                "【AI預測：約{}分鐘後】溫度 {}°C、導電度 {}µS/cm、pH {}、溶氧 {}mg/L、預測分數 {}"
                "（這是根據近期趨勢推算出來的預測值，不是已經發生的事實，回答時請明確講清楚這是「預測」，"
                "不要講得像是已經量到的數字）".format(
                    STEP_MINUTES * HORIZON_STEPS,
                    last["temperature"],
                    last["ec"],
                    last["ph"],
                    last["do"],
                    last["score"],
                )
            )
        except Exception:
            traceback.print_exc()

    return "\n".join(lines)


ASSISTANT_SYSTEM_PROMPT_TEMPLATE = """你是 WaterEye+ 這個水質監測 App 裡的「水質助理」，服務對象是管理養殖水體的使用者。
請一律用繁體中文回答，語氣親切但簡潔，能一兩句講完的就不要長篇大論。

以下是系統裡「現在」真實的水質資料，回答跟水質現況、趨勢、建議相關的問題時，
請根據這些真實數據回答，不要編造沒有出現在這裡的數字：

{context}

如果使用者問的問題跟水質完全無關，或是問到系統目前還沒有支援的功能（例如設備定位、多站點管理），
請誠實說明目前系統還沒有支援，不需要硬掰答案。"""


class ChatMessage(BaseModel):
    role: str  # "user" 或 "assistant"
    content: str


class ChatRequest(BaseModel):
    message: str
    history: list[ChatMessage] = []


# 智慧助理端點：讓 app 的聊天畫面串接 Claude API，並帶入系統裡真實的水質資料當背景資訊，
# 讓回答是根據當下的真實數據，而不是單純的關鍵字比對固定模板。
@app.post("/assistant/chat")
async def assistant_chat(payload: ChatRequest):
    if not ANTHROPIC_API_KEY:
        raise HTTPException(status_code=503, detail="智慧助理尚未設定 API 金鑰（ANTHROPIC_API_KEY）")

    user_message = payload.message.strip()
    if not user_message:
        raise HTTPException(status_code=400, detail="訊息內容不能是空的")

    context_text = _build_water_context()
    system_prompt = ASSISTANT_SYSTEM_PROMPT_TEMPLATE.format(context=context_text)

    # 組多輪對話歷史 + 這次的新問題，一起送給 Claude，讓它看得懂「那」「這樣正常嗎」這種指代
    messages = [{"role": m.role, "content": m.content} for m in payload.history]
    messages.append({"role": "user", "content": user_message})

    try:
        response = requests.post(
            ANTHROPIC_API_URL,
            headers={
                "x-api-key": ANTHROPIC_API_KEY,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
            },
            json={
                "model": ANTHROPIC_MODEL,
                "max_tokens": 1024,
                "system": system_prompt,
                "messages": messages,
            },
            timeout=30,
        )
        response.raise_for_status()
        data = response.json()
        reply_text = "".join(
            block.get("text", "") for block in data.get("content", []) if block.get("type") == "text"
        ).strip()
        if not reply_text:
            reply_text = "抱歉，我這次沒有產生出回覆，請再問一次看看。"
        return {"reply": reply_text}
    except requests.exceptions.RequestException as e:
        traceback.print_exc()
        raise HTTPException(status_code=502, detail=f"呼叫 AI 助理服務失敗：{e}")
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))


# 定義資料模型
class SensorData(BaseModel):
    temperature: float
    ec: float
    ph: float
    do: float
    score: float
    now_time: str


# 接收資料端點
@app.post("/receive-data")
async def create_sensor_data(data: SensorData):
    try:
        record = data.dict()

        # 擋掉測試時常見的 0 值假資料，不寫進資料庫，避免污染平均值、走勢圖跟預測
        if not _is_valid_reading(record):
            raise HTTPException(
                status_code=422,
                detail="讀數包含不合理的 0 值（temperature/ec/ph/do），已略過、未寫入資料庫",
            )

        history_data.append(record)

        # 同步寫入 Firestore，前端可以即時監聽到這筆新資料
        firestore_record = dict(record)
        firestore_record["created_at"] = firestore.SERVER_TIMESTAMP
        db.collection(READINGS_COLLECTION).add(firestore_record)

        return {"status": "success", "data": record}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# 獲取歷史資料端點（舊版相容，前端之後會改用 Firestore 即時監聽）
@app.get("/history")
async def get_history():
    try:
        return history_data[-10:]
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# AI 水質趨勢預測端點：讀取最近 LAG_STEPS 筆感測紀錄，
# 遞迴預測未來 HORIZON_STEPS 步（預設 12 步 * 5 分鐘 = 1 小時）的
# 溫度／導電度／pH／溶氧，並用 CCME WQI 公式算出每一步的預測分數。
@app.get("/predict-trend")
async def predict_trend():
    if not models_ready:
        raise HTTPException(
            status_code=503,
            detail=f"預測模型尚未就緒：{model_load_error or '未知錯誤'}",
        )

    try:
        # 多抓一點筆數當緩衝：即使最近幾筆混到測試留下的 0 值假資料，
        # 濾掉後還是能湊到 LAG_STEPS 筆真正的感測資料
        query = (
            db.collection(READINGS_COLLECTION)
            .order_by("created_at", direction=firestore.Query.DESCENDING)
            .limit(LAG_STEPS + 20)
        )
        docs = list(query.stream())
        valid_rows = [doc.to_dict() for doc in docs if _is_valid_reading(doc.to_dict())]

        if len(valid_rows) < LAG_STEPS:
            raise HTTPException(
                status_code=400,
                detail=f"有效歷史資料不足，目前只有 {len(valid_rows)} 筆，至少需要 {LAG_STEPS} 筆才能預測",
            )

        # 只取最新的 LAG_STEPS 筆，Firestore 回傳的是「新到舊」，反轉成「舊到新」的時間順序
        rows = valid_rows[:LAG_STEPS][::-1]
        forecast, base_time = _run_forecast(rows)

        return {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "base_time": base_time.isoformat(),
            "step_minutes": STEP_MINUTES,
            "horizon_steps": HORIZON_STEPS,
            "lag_steps": LAG_STEPS,
            "forecast": forecast,
            "eval": {
                "one_step": forecast_meta.get("one_step_eval"),
                "recursive_1h": forecast_meta.get("recursive_1h_eval"),
            },
        }
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))


# Cloud Run 啟動
if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PORT", 8080))
    uvicorn.run(app, host="0.0.0.0", port=port)