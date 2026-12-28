"""
訓練「未來水質趨勢預測」模型
=================================
資料來源：使用者提供的 24 小時、每 5 分鐘一筆的感測紀錄
（水質資料.csv，欄位：Temperature, EC, PH, DO）

設計說明
--------
既有的 NewPredictScore0.975.pkl 是「瞬時分數模型」：
    (Temperature, EC, PH, DO) -> 目前這一筆的水質分數
它不能預測「未來」的數值，因為它沒有時間維度的資訊。

這支腳本訓練的是「趨勢預測模型」：
    過去 6 筆讀數（近 30 分鐘）的 4 項指標
        -> 下一筆讀數（5 分鐘後）的 4 項指標
每個指標各訓練一個 RandomForestRegressor（Temperature / EC / PH / DO）。

要預測更遠的未來（例如 1 小時 = 12 步），就把模型預測出來的值
當作新的「過去讀數」，重複套用模型 12 次（遞迴預測 / recursive forecasting）。
這樣可以畫出一條連續的「未來趨勢線」，而不是只給一個未來的點。

每一步預測出的 (Temperature, EC, PH, DO) 會再用 CCME 水質指數公式
（calculate_ccme_wqi，跟 main.py／PKLexecutor.py 用的是同一條公式）
算出「預測分數」。原本是丟進 NewPredictScore0.975.pkl 這顆 RandomForest
去算分數，但那顆模型只是在「模仿」CCME 公式、而且模仿得很粗糙（全部
資料只會輸出 13 種分數值），所以改成直接算公式本身：精確、不需要
模型、也不會有近似誤差。
"""
import json
import math
import warnings

import joblib
import matplotlib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, r2_score

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.font_manager as fm

for _font_path in [
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf",
]:
    try:
        fm.fontManager.addfont(_font_path)
        _font_name = fm.FontProperties(fname=_font_path).get_name()
        plt.rcParams["font.family"] = _font_name
        break
    except Exception:
        continue
plt.rcParams["axes.unicode_minus"] = False

warnings.filterwarnings("ignore", category=UserWarning)

RAW_CSV = "water_quality_raw.csv"

METRICS = ["Temperature", "EC", "PH", "DO"]
LAG_STEPS = 6          # 用過去 6 筆（30 分鐘）當作特徵
HORIZON_STEPS = 12     # 遞迴預測 12 步（1 小時）
STEP_MINUTES = 5


# --------------------------------------------------------------------------
# CCME 水質指數（Water Quality Index）— 跟 main.py／PKLexecutor.py 用的
# 是同一條公式，標準範圍：水溫 12~25°C／導電度 500~1400 µS/cm／
# pH 7~8／溶氧 6.5~8 mg/L。三個檔案的公式必須完全一致，改其中一處
# 記得三處都要一起改。
# --------------------------------------------------------------------------
def calculate_ccme_wqi(temperature, ec, ph, do):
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

    if ph < 7:
        error += 1
        excursion_ph = 1 - (ph / 7)
    elif ph > 8:
        error += 1
        excursion_ph = (ph - 8) / 8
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

# --------------------------------------------------------------------------
# 1. 讀取並清理資料
#
# 重要發現：這份 CSV 其實是「4 段各自獨立的 24 小時紀錄」前後接在一起
# （很可能是 4 個不同站點/來源各匯出一份，再合併成一個檔案），
# 而不是單一站點連續 96 小時的資料。4 段各 289 筆（24hr / 5min + 1），
# 且每段內部時間戳記完全相同（都是 6/6 20:00 ~ 6/7 20:00）。
# 如果直接依時間排序，會把 4 段資料交錯在一起，
# 產生「上一筆其實是別的站點」這種不存在的假時序，模型會學壞。
# 所以這裡改成用「原始檔案裡的區塊順序」切出 4 段，各自視為獨立的時間序列。
# --------------------------------------------------------------------------
print("讀取資料...")
df = pd.read_csv(RAW_CSV, encoding="utf-8")
# 第一欄站名在匯出時已經變成亂碼問號，內容本身沒有資訊量，直接捨棄
df = df.drop(columns=[df.columns[0]])
df["time"] = pd.to_datetime(df["time"])

BLOCK_SIZE = 289  # 24hr * 60 / 5 + 1
n_blocks = len(df) // BLOCK_SIZE
df["station"] = df.index // BLOCK_SIZE
df = df[df["station"] < n_blocks].reset_index(drop=True)
print(f"共 {len(df)} 筆，切成 {n_blocks} 段獨立的 24 小時序列（每段 {BLOCK_SIZE} 筆）")

for station_id, g in df.groupby("station"):
    diffs = g["time"].diff().dt.total_seconds().dropna() / 60
    ok = (diffs == STEP_MINUTES).mean() * 100
    print(f"  第 {station_id} 段：{g['time'].min()} ~ {g['time'].max()}，{ok:.0f}% 剛好是 {STEP_MINUTES} 分鐘間隔")

# --------------------------------------------------------------------------
# 2. 用 CCME 公式幫每一筆歷史資料算出 Score（訓練資料原本沒有這欄）
# --------------------------------------------------------------------------
df["Score"] = df.apply(lambda r: calculate_ccme_wqi(r["Temperature"], r["EC"], r["PH"], r["DO"]), axis=1)
print(f"歷史分數範圍：{df['Score'].min():.1f} ~ {df['Score'].max():.1f}（平均 {df['Score'].mean():.1f}）")

# --------------------------------------------------------------------------
# 2.5 每個指標的「建模空間」轉換
#
# EC（導電度）平時大約在 100~200 之間，但污染事件發生時可以瞬間衝到
# 5000 以上，數值尺度差了 50 倍。直接拿原始數值訓練，樹模型的切分點
# 會被這種極端尖峰主宰，很難學到「正常範圍內的相對變化」，遞迴多步
# 預測時誤差會被放大到不成比例。改用 log1p 轉換（訓練/預測都在 log
# 空間，最後再用 expm1 轉回實際數值）可以大幅壓縮尖峰的影響，讓模型
# 更穩定。其餘三項指標（Temperature / PH / DO）波動平緩，維持原始數值即可。
# --------------------------------------------------------------------------
def _identity(x):
    return x


TRANSFORMS = {
    "Temperature": (_identity, _identity),
    "EC": (np.log1p, np.expm1),
    "PH": (_identity, _identity),
    "DO": (_identity, _identity),
}

for metric in METRICS:
    forward, _ = TRANSFORMS[metric]
    df[f"{metric}_m"] = forward(df[metric])

# --------------------------------------------------------------------------
# 3. 建立 lag 特徵：X = 過去 LAG_STEPS 筆的 4 項指標（建模空間），
#    y = 下一筆的該指標（建模空間）
# --------------------------------------------------------------------------
def build_lag_features(frame: pd.DataFrame, lag_steps: int) -> pd.DataFrame:
    feature_cols = []
    out = frame.copy()
    # 一定要用 groupby('station').shift()，不能對攤平的整份資料直接 shift，
    # 否則某一段開頭的前幾筆會錯誤地把「上一段結尾的讀數」當成自己的 lag 特徵。
    grouped = out.groupby("station")
    for lag in range(1, lag_steps + 1):
        for metric in METRICS:
            col = f"{metric}_lag{lag}"
            out[col] = grouped[f"{metric}_m"].shift(lag)
            feature_cols.append(col)
    out.attrs["feature_cols"] = feature_cols
    return out


feat_df = build_lag_features(df, LAG_STEPS)
feature_cols = feat_df.attrs["feature_cols"]
feat_df = feat_df.dropna(subset=feature_cols).reset_index(drop=True)
print(f"可用訓練樣本數（扣掉暖機用的前 {LAG_STEPS} 筆）：{len(feat_df)}")

# --------------------------------------------------------------------------
# 4. 依時間切分訓練 / 測試集（不能用隨機切分，會洩漏未來資訊）
#
# 一樣要以「每一段獨立序列自己的時間先後」各切 80/20，再合併，
# 不能對攤平後的整份資料切一刀 —— 否則測試集可能整段都是同一個站點，
# 訓練集完全沒看過另一個站點的任何資料，評估結果會失真。
# --------------------------------------------------------------------------
train_parts = []
test_parts = []
for station_id, g in feat_df.groupby("station"):
    s_idx = int(len(g) * 0.8)
    train_parts.append(g.iloc[:s_idx])
    test_parts.append(g.iloc[s_idx:])
train_df = pd.concat(train_parts).reset_index(drop=True)
test_df = pd.concat(test_parts).reset_index(drop=True)
print(f"訓練集 {len(train_df)} 筆 / 測試集 {len(test_df)} 筆（每段各自依時間先後切 80/20 後合併）")

# --------------------------------------------------------------------------
# 5. 每個指標各訓練一個「下一步」模型
# --------------------------------------------------------------------------
models = {}
one_step_metrics = {}
for metric in METRICS:
    _, inverse = TRANSFORMS[metric]
    model = RandomForestRegressor(n_estimators=200, max_depth=8, random_state=42, n_jobs=-1)
    model.fit(train_df[feature_cols], train_df[f"{metric}_m"])
    pred_m = model.predict(test_df[feature_cols])
    pred_actual = inverse(pred_m)
    mae = mean_absolute_error(test_df[metric], pred_actual)
    r2 = r2_score(test_df[metric], pred_actual)
    one_step_metrics[metric] = {"mae": mae, "r2": r2}
    models[metric] = model
    print(f"[單步 +5min] {metric:<12s} MAE={mae:.3f}  R2={r2:.3f}")

# --------------------------------------------------------------------------
# 6. 遞迴多步預測評估：從測試集裡多個起點各往前滾動 HORIZON_STEPS 步，
#    跟真實值比較，量出「1 小時後」預測到底有多準
# --------------------------------------------------------------------------
def recursive_forecast(station_df: pd.DataFrame, start_idx: int, steps: int):
    """
    station_df: 只含「單一一段獨立 24 小時序列」的資料（已 reset_index，
                局部 index 從 0 開始），絕對不能是跨站點攤平的整份 df，
                否則往回取 LAG_STEPS 筆時可能取到別段資料的尾巴。
    start_idx: 從這個 index（含）往回取 LAG_STEPS 筆當作起始視窗，
               預測 start_idx 之後的 steps 步
    回傳: list[dict]，每一步的 Temperature/EC/PH/DO/Score 預測值
    """
    # 視窗維持在「建模空間」（EC 是 log1p 過的），跟訓練時的 lag 特徵一致；
    # 對外回傳的 results 則一律換回「實際數值」，給評估、畫圖、Score 模型使用。
    model_cols = [f"{m}_m" for m in METRICS]
    window = station_df.iloc[start_idx - LAG_STEPS + 1 : start_idx + 1][model_cols].values.tolist()
    results = []
    for _ in range(steps):
        # 特徵順序要跟訓練時一致：lag1 是最近一筆，lag_steps 是最舊一筆
        row = {}
        for lag in range(1, LAG_STEPS + 1):
            values = window[-lag]
            for metric, value in zip(METRICS, values):
                row[f"{metric}_lag{lag}"] = value
        feature_vector = pd.DataFrame([row])[feature_cols]

        next_model_values = {}
        next_values = {}
        for metric in METRICS:
            pred_m = float(models[metric].predict(feature_vector)[0])
            _, inverse = TRANSFORMS[metric]
            next_model_values[metric] = pred_m
            next_values[metric] = float(inverse(pred_m))

        score = calculate_ccme_wqi(next_values["Temperature"], next_values["EC"], next_values["PH"], next_values["DO"])
        next_values["Score"] = score
        results.append(next_values)

        window.append([next_model_values[m] for m in METRICS])
        window.pop(0)
    return results


# 每一段獨立序列各自在自己的測試段（後 20%）裡，每隔 HORIZON_STEPS 找一個起點，
# 滾動預測，跟真實值比對 —— 同樣不能跨段，否則視窗會混到別段資料。
eval_rows = []
for station_id, station_df in df.groupby("station"):
    station_df = station_df.reset_index(drop=True)
    station_split_idx = int(len(station_df) * 0.8)
    idx = station_split_idx + LAG_STEPS
    while idx + HORIZON_STEPS < len(station_df):
        forecast = recursive_forecast(station_df, idx, HORIZON_STEPS)
        for step, pred in enumerate(forecast, start=1):
            actual_idx = idx + step
            if actual_idx >= len(station_df):
                break
            actual = station_df.iloc[actual_idx]
            eval_rows.append(
                {
                    "station": station_id,
                    "step": step,
                    **{f"actual_{m}": actual[m] for m in METRICS + ["Score"]},
                    **{f"pred_{m}": pred[m] for m in METRICS + ["Score"]},
                }
            )
        idx += HORIZON_STEPS

eval_df = pd.DataFrame(eval_rows)
print(f"\n遞迴多步評估樣本數：{len(eval_df)}（測試集裡每 {HORIZON_STEPS} 步取一個起點滾動預測）")

final_step_metrics = {}
print(f"\n[遞迴 {HORIZON_STEPS} 步後，也就是 {HORIZON_STEPS * STEP_MINUTES} 分鐘後] 準確度：")
last_step_df = eval_df[eval_df["step"] == HORIZON_STEPS]
for metric in METRICS + ["Score"]:
    mae = mean_absolute_error(last_step_df[f"actual_{metric}"], last_step_df[f"pred_{metric}"])
    r2 = r2_score(last_step_df[f"actual_{metric}"], last_step_df[f"pred_{metric}"])
    final_step_metrics[metric] = {"mae": mae, "r2": r2}
    print(f"  {metric:<12s} MAE={mae:.3f}  R2={r2:.3f}")

# --------------------------------------------------------------------------
# 6.5 每一步（不只是最後一步）的 MAE，讓 app 可以畫出「越往未來、
# 不確定範圍越寬」的信賴區間帶，而不是只給單一一個準確度數字。
# 這份資料只有 4 段獨立的 24 小時序列，測試樣本數不多，這個誤差曲線
# 本身會有雜訊，但比完全不呈現不確定性、讓使用者誤以為每一步都一樣準要誠實。
# --------------------------------------------------------------------------
step_mae = {metric: [] for metric in METRICS + ["Score"]}
for step in range(1, HORIZON_STEPS + 1):
    step_df = eval_df[eval_df["step"] == step]
    for metric in METRICS + ["Score"]:
        mae = mean_absolute_error(step_df[f"actual_{metric}"], step_df[f"pred_{metric}"])
        step_mae[metric].append(round(float(mae), 4))

# --------------------------------------------------------------------------
# 7. 畫一張示範圖：挑測試集尾端一個時間點，畫出「過去 2 小時實際值」
#    + 「未來 1 小時預測趨勢」 vs 「未來 1 小時實際值」（Score 為例）
# --------------------------------------------------------------------------
last_station_id = df["station"].max()
demo_station_df = df[df["station"] == last_station_id].reset_index(drop=True)
demo_idx = len(demo_station_df) - HORIZON_STEPS - 1
demo_forecast = recursive_forecast(demo_station_df, demo_idx, HORIZON_STEPS)

history_window = 24  # 過去 2 小時
past_slice = demo_station_df.iloc[demo_idx - history_window + 1 : demo_idx + 1]
future_actual_slice = demo_station_df.iloc[demo_idx + 1 : demo_idx + 1 + HORIZON_STEPS]

fig, axes = plt.subplots(2, 1, figsize=(9, 8), sharex=False)

ax = axes[0]
ax.plot(past_slice["time"], past_slice["Score"], color="#93C5FD", label="過去實際分數")
future_times = future_actual_slice["time"].tolist()
ax.plot(future_times, future_actual_slice["Score"], color="#34D399", label="未來實際分數")
ax.plot(future_times, [p["Score"] for p in demo_forecast], color="#F87171", linestyle="--", marker="o", markersize=3, label="模型預測分數")
ax.axvline(past_slice["time"].iloc[-1], color="gray", linestyle=":", linewidth=1)
ax.set_title("示範：水質分數 — 過去 2 小時實際 vs 未來 1 小時預測")
ax.set_ylabel("Score")
ax.legend(loc="best", fontsize=9)
ax.tick_params(axis="x", rotation=30)

ax = axes[1]
last_step_df_sorted = last_step_df
ax.scatter(last_step_df_sorted["actual_Score"], last_step_df_sorted["pred_Score"], alpha=0.6, color="#2563EB")
lims = [
    min(last_step_df_sorted["actual_Score"].min(), last_step_df_sorted["pred_Score"].min()),
    max(last_step_df_sorted["actual_Score"].max(), last_step_df_sorted["pred_Score"].max()),
]
ax.plot(lims, lims, color="gray", linestyle="--", linewidth=1)
ax.set_xlabel("實際分數（1 小時後）")
ax.set_ylabel("預測分數（1 小時後）")
ax.set_title(f"測試集：1 小時後預測分數 vs 實際分數（R²={final_step_metrics['Score']['r2']:.3f}）")

fig.tight_layout()
fig.savefig("forecast_evaluation.png", dpi=150)
print("\n已輸出評估圖：forecast_evaluation.png")

# --------------------------------------------------------------------------
# 8. 儲存模型
# --------------------------------------------------------------------------
for metric in METRICS:
    filename = f"forecast_{metric.lower()}.joblib"
    joblib.dump(models[metric], filename)
    print(f"已儲存 {filename}")

meta = {
    "metrics": METRICS,
    "lag_steps": LAG_STEPS,
    "horizon_steps": HORIZON_STEPS,
    "step_minutes": STEP_MINUTES,
    "feature_cols": feature_cols,
    # 哪些指標在「建模空間」用 log1p 轉換過（目前只有 EC）。
    # 後端 main.py 載入模型後，要對這些指標的歷史值先做 log1p 再組 lag 特徵，
    # 模型輸出後再用 expm1 換回實際數值，跟這裡訓練時的處理方式一致。
    "log1p_metrics": [m for m in METRICS if TRANSFORMS[m][0] is not _identity],
    "one_step_eval": one_step_metrics,
    "recursive_1h_eval": final_step_metrics,
    "step_mae": step_mae,
}
joblib.dump(meta, "forecast_meta.joblib")
with open("forecast_meta.json", "w", encoding="utf-8") as f:
    json.dump(meta, f, ensure_ascii=False, indent=2)
print("已儲存 forecast_meta.joblib / forecast_meta.json")

print("\n完成。")
