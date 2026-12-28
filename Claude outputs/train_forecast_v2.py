"""
重新訓練「未來水質趨勢預測」模型 v2
=================================
跟 train_forecast.py（目前線上版本的訓練腳本）用的是同一套方法論
（RandomForestRegressor、EC 用 log1p/expm1、依時間 80/20 切分、
遞迴多步評估），差別只在資料來源：

舊版：water_quality_raw.csv，其實是「4 段各自獨立的 24 小時紀錄」
      拼在一起，真正可用的訓練樣本數很小（扣掉暖機後僅約 1150 筆）。

新版：post_data/ 底下 5 個「真實測站」的匯出資料（中正碼頭、北新橋、
      成美長壽橋、承德橋、臺北橋），每個測站橫跨 4~8 年、5 分鐘一筆，
      合計原始約 343 萬筆。這才是真正大量、長期的真實資料。

重要：這裡刻意**不**使用使用者另外上傳的 5 個新 forecast_*.joblib——
那些檔案被包成 forecast_runtime.InputAdapter 這個自訂類別，而
forecast_runtime 這個模組在使用者電腦上找不到，joblib 連載入都會失敗
（ModuleNotFoundError），部署上去 /predict-trend 會直接變成永久 503。
改成在這裡用同一套「裸的 RandomForestRegressor」方式重新訓練，
存出來的檔案格式跟目前 docker_test/main.py 完全相容，不用改任何程式碼，
而且訓練過程透明、可重現、誠實可驗證。

資料清理規則（跟現有系統一致，不是另外發明）：
  - 任一項讀數剛好是 0（目前只有 DO 會出現這種情況）視為無效讀數，
    這跟 main.py／PKLexecutor.py 的 _is_valid_reading／資料驗證邏輯一致。
  - 真實資料並非無縫的 5 分鐘網格，中間有不少感測器離線造成的缺值區間
    （各測站約 92~98% 的時間點覆蓋率）。lag 特徵只在「連續、剛好間隔
    5 分鐘」的區塊內建立，絕不跨越缺值區間或測站邊界去抓「上一筆」，
    否則會把不相鄰的讀數誤當成時間上相鄰，模型會學到不存在的假規律。
"""
import glob
import json
import math
import os
import time

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, r2_score

DATA_DIR = "/mnt/user-data/uploads/post_data"
OUT_DIR = os.path.dirname(os.path.abspath(__file__))

METRICS = ["Temperature", "EC", "PH", "DO"]
COL_MAP = {"temp": "Temperature", "ec": "EC", "ph": "PH", "do": "DO"}
LAG_STEPS = 6
HORIZON_STEPS = 12
STEP_MINUTES = 5


def calculate_ccme_wqi(temperature, ec, ph, do):
    """跟 main.py／PKLexecutor.py／train_forecast.py 完全同一條公式，不能改動。"""
    excursion_do = excursion_ph = excursion_tp = excursion_ec = 0.0
    correct = error = 0

    if do < 6.5:
        error += 1; excursion_do = 1 - (do / 6.5)
    elif do > 8:
        error += 1; excursion_do = (do - 8) / 8
    else:
        correct += 1

    if ph < 6.5:  # pH 6.5~8.5：台灣地面水體甲類標準（原本 7~8）
        error += 1; excursion_ph = 1 - (ph / 6.5)
    elif ph > 8.5:
        error += 1; excursion_ph = (ph - 8.5) / 8.5
    else:
        correct += 1

    if temperature < 12:
        error += 1; excursion_tp = 1 - (temperature / 12)
    elif temperature > 25:
        error += 1; excursion_tp = (temperature - 25) / 25
    else:
        correct += 1

    if ec < 500:
        error += 1; excursion_ec = 1 - (ec / 500)
    elif ec > 1400:
        error += 1; excursion_ec = (ec - 1400) / 1400
    else:
        correct += 1

    total = correct + error
    f1 = error / total * 100
    f2 = error / total * 100
    excursion_all = excursion_do + excursion_ph + excursion_tp + excursion_ec
    nse = excursion_all / 4
    f3 = nse / (0.01 * nse + 0.01)
    return round(100 - math.sqrt(f1 ** 2 + f2 ** 2 + f3 ** 2) / 1.732, 2)


def _identity(x):
    return x


TRANSFORMS = {
    "Temperature": (_identity, _identity),
    "EC": (np.log1p, np.expm1),
    "PH": (_identity, _identity),
    "DO": (_identity, _identity),
}

t0 = time.time()

# --------------------------------------------------------------------------
# 1. 讀取 5 個真實測站，各自清理、切出「連續 5 分鐘」區塊
# --------------------------------------------------------------------------
frames = []
station_summary = []
for path in sorted(glob.glob(os.path.join(DATA_DIR, "*.csv"))):
    name = os.path.splitext(os.path.basename(path))[0]
    df = pd.read_csv(path, encoding="utf-8-sig")
    df.columns = [c.strip() for c in df.columns]
    df = df.rename(columns=COL_MAP)
    df["time"] = pd.to_datetime(df["time"], format="%Y/%m/%d %H:%M:%S")
    df = df.sort_values("time").drop_duplicates(subset="time").reset_index(drop=True)

    before = len(df)
    valid = (df["DO"] != 0)
    for m in METRICS:
        valid &= df[m].notna()
    df = df[valid].reset_index(drop=True)
    dropped_invalid = before - len(df)

    gap = df["time"].diff().dt.total_seconds()
    df["block"] = (gap != 300).cumsum()
    df["station"] = name

    for metric in METRICS:
        forward, _ = TRANSFORMS[metric]
        df[f"{metric}_m"] = forward(df[metric])

    frames.append(df)
    n_blocks = df["block"].nunique()
    station_summary.append({
        "station": name, "raw_rows": before, "valid_rows": len(df),
        "dropped_invalid_zero": dropped_invalid, "n_blocks": n_blocks,
        "time_start": str(df["time"].min()), "time_end": str(df["time"].max()),
    })
    print(f"{name}: {before} -> {len(df)} 筆有效（丟棄 {dropped_invalid} 筆 DO=0），"
          f"切成 {n_blocks} 個連續 5 分鐘區塊，{df['time'].min()} ~ {df['time'].max()}")

all_df = pd.concat(frames, ignore_index=True)
print(f"\n合計 {len(all_df)} 筆有效讀數，橫跨 {len(frames)} 個真實測站\n")

# --------------------------------------------------------------------------
# 2. 建立 lag 特徵 —— 只在同一個 (station, block) 內 shift，不跨區塊/測站
# --------------------------------------------------------------------------
feature_cols = []
grouped = all_df.groupby(["station", "block"], sort=False)
for lag in range(1, LAG_STEPS + 1):
    for metric in METRICS:
        col = f"{metric}_lag{lag}"
        all_df[col] = grouped[f"{metric}_m"].shift(lag)
        feature_cols.append(col)

feat_df = all_df.dropna(subset=feature_cols).reset_index(drop=True)
print(f"可用於訓練的樣本數（扣掉每個區塊暖機用的前 {LAG_STEPS} 筆）：{len(feat_df)}")

# --------------------------------------------------------------------------
# 3. 依「每個測站自己的時間先後」切 80/20（不可隨機切，會洩漏未來資訊）
# --------------------------------------------------------------------------
train_parts, test_parts, split_info = [], [], []
for station_id, g in feat_df.groupby("station", sort=False):
    s_idx = int(len(g) * 0.8)
    train_parts.append(g.iloc[:s_idx])
    test_parts.append(g.iloc[s_idx:])
    split_info.append({
        "station": station_id, "total_rows": len(g),
        "train_rows": s_idx, "test_rows": len(g) - s_idx,
        "train_start": str(g["time"].iloc[0]), "train_end": str(g["time"].iloc[s_idx - 1]),
        "test_start": str(g["time"].iloc[s_idx]), "test_end": str(g["time"].iloc[-1]),
    })
# 注意：這裡刻意不 reset_index —— train_df/test_df 保留 feat_df 原本的整數位置索引，
# 後面遞迴評估要靠「同一個區塊內，整數位置是連續的」這個性質直接用 iloc 往後取資料，
# 如果 reset_index 打亂位置關係，會導致評估階段拿到完全不相關的列（之前一版的 bug）。
train_df = pd.concat(train_parts)
test_df = pd.concat(test_parts)
print(f"訓練集 {len(train_df)} 筆 / 測試集 {len(test_df)} 筆（每個測站各自依時間先後切 80/20 後合併）\n")

split_df = pd.DataFrame(split_info)
split_df.to_csv(os.path.join(OUT_DIR, "split_info_v2.csv"), index=False)
print(split_df.to_string(index=False))

# --------------------------------------------------------------------------
# 4. 每個指標各訓練一個「下一步（+5分鐘）」模型 —— 存成裸的
#    RandomForestRegressor，跟現在 docker_test 裡的格式完全一致
# --------------------------------------------------------------------------
models = {}
one_step_metrics = {}
for metric in METRICS:
    _, inverse = TRANSFORMS[metric]
    tfit = time.time()
    # 跟 train_forecast.py（舊版、2000 多筆資料）比起來，這裡訓練樣本數多了快 3000 倍
    # （266 萬 vs. 約 920 筆），若沿用 max_features=1.0（每次分裂看全部 24 個特徵）、
    # bootstrap=全量，單棵樹在這個資料量下就要跑非常久、200 棵樹不現實。改成
    # max_features="sqrt"（每次分裂只看約 5 個特徵）+ max_samples=0.5（每棵樹仍用
    # 133 萬筆的子樣本，遠大於舊版全部資料量），是處理大資料量隨機森林的標準做法，
    # 不是為了「做出好看數字」而簡化模型；樹深從 8 調到 10 彌補每次分裂看到的特徵變少。
    model = RandomForestRegressor(
        n_estimators=150, max_depth=10, max_features="sqrt", max_samples=0.5,
        random_state=42, n_jobs=-1,
    )
    model.fit(train_df[feature_cols], train_df[f"{metric}_m"])
    pred_m = model.predict(test_df[feature_cols])
    pred_actual = inverse(pred_m)
    mae = mean_absolute_error(test_df[metric], pred_actual)
    r2 = r2_score(test_df[metric], pred_actual)
    one_step_metrics[metric] = {"mae": float(mae), "r2": float(r2)}
    models[metric] = model
    print(f"[單步 +5min] {metric:<12s} MAE={mae:.4f}  R2={r2:.4f}  (fit {time.time()-tfit:.1f}s)")

# --------------------------------------------------------------------------
# 5. 遞迴多步評估（向量化：一次對所有起點批次預測，而不是一筆一筆跑）
#
# 對測試集裡每個 (station, block)，每隔 HORIZON_STEPS 取一個起點，
# 起點本身的 lag 特徵就是遞迴的第 1 步輸入（跟訓練時用的 lag 定義完全一致），
# 之後每一步把模型自己的預測值當成新的最近一筆讀數，整批一起往前滾動。
# --------------------------------------------------------------------------
eligible_feat_rows = []
actual_rows = {m: [] for m in METRICS + ["Score"]}  # 每個 list 存 (n_windows, HORIZON_STEPS) 的其中一列

for (station_id, block_id), g in test_df.groupby(["station", "block"], sort=False):
    n = len(g)
    if n < HORIZON_STEPS:
        continue
    # g 本身是 test_df（已依時間排序）的一個連續切片，iloc 位置關係在區塊內一定連續，
    # 直接用 g.iloc 往後取資料即可，不需要靠任何 index 標籤運算。
    g_feat = g[feature_cols].values
    g_vals = g[METRICS].values
    for p in range(0, n - HORIZON_STEPS + 1, HORIZON_STEPS):
        eligible_feat_rows.append(g_feat[p])
        window_t, window_ec, window_ph, window_do, window_score = [], [], [], [], []
        for k in range(HORIZON_STEPS):
            t, ec, ph, do = g_vals[p + k]
            window_t.append(t); window_ec.append(ec); window_ph.append(ph); window_do.append(do)
            window_score.append(calculate_ccme_wqi(t, ec, ph, do))
        actual_rows["Temperature"].append(window_t)
        actual_rows["EC"].append(window_ec)
        actual_rows["PH"].append(window_ph)
        actual_rows["DO"].append(window_do)
        actual_rows["Score"].append(window_score)

n_windows = len(eligible_feat_rows)
print(f"\n遞迴 {HORIZON_STEPS} 步（{HORIZON_STEPS * STEP_MINUTES} 分鐘）評估起點數：{n_windows}")

actual_matrix = {m: np.array(actual_rows[m]) for m in METRICS + ["Score"]}
cur_features = np.array(eligible_feat_rows, dtype=float)
# feature_cols 排列是 [T_lag1,EC_lag1,PH_lag1,DO_lag1, T_lag2,...,DO_lag6]，
# 每一步只要把「最新一筆」(4 欄) 放到最前面、整體往右推 4 欄即可。
pred_matrix = {m: np.zeros((n_windows, HORIZON_STEPS)) for m in METRICS}
pred_matrix_score = np.zeros((n_windows, HORIZON_STEPS))

teval = time.time()
for step in range(HORIZON_STEPS):
    step_pred_m = {}
    for metric in METRICS:
        step_pred_m[metric] = models[metric].predict(cur_features)
    for metric in METRICS:
        _, inverse = TRANSFORMS[metric]
        actual_space = inverse(step_pred_m[metric])
        pred_matrix[metric][:, step] = actual_space
    pred_matrix_score[:, step] = [
        calculate_ccme_wqi(
            pred_matrix["Temperature"][w, step], pred_matrix["EC"][w, step],
            pred_matrix["PH"][w, step], pred_matrix["DO"][w, step],
        )
        for w in range(n_windows)
    ]
    new_latest = np.column_stack([step_pred_m[m] for m in METRICS])  # (N,4) 建模空間
    cur_features = np.concatenate([new_latest, cur_features[:, :-4]], axis=1)
print(f"向量化遞迴評估耗時 {time.time()-teval:.1f}s")

step_mae = {m: [] for m in METRICS + ["Score"]}
for step in range(HORIZON_STEPS):
    for metric in METRICS:
        mae = mean_absolute_error(actual_matrix[metric][:, step], pred_matrix[metric][:, step])
        step_mae[metric].append(round(float(mae), 4))
    mae = mean_absolute_error(actual_matrix["Score"][:, step], pred_matrix_score[:, step])
    step_mae["Score"].append(round(float(mae), 4))

final_step_metrics = {}
last = HORIZON_STEPS - 1
print(f"\n[遞迴 {HORIZON_STEPS} 步後，也就是 {HORIZON_STEPS * STEP_MINUTES} 分鐘後] 準確度（n={n_windows}）：")
for metric in METRICS:
    mae = mean_absolute_error(actual_matrix[metric][:, last], pred_matrix[metric][:, last])
    r2 = r2_score(actual_matrix[metric][:, last], pred_matrix[metric][:, last])
    final_step_metrics[metric] = {"mae": float(mae), "r2": float(r2), "n": int(n_windows)}
    print(f"  {metric:<12s} MAE={mae:.4f}  R2={r2:.4f}")
mae = mean_absolute_error(actual_matrix["Score"][:, last], pred_matrix_score[:, last])
r2 = r2_score(actual_matrix["Score"][:, last], pred_matrix_score[:, last])
final_step_metrics["Score"] = {"mae": float(mae), "r2": float(r2), "n": int(n_windows)}
print(f"  {'Score':<12s} MAE={mae:.4f}  R2={r2:.4f}")

# --------------------------------------------------------------------------
# 6. 存模型 —— 裸的 RandomForestRegressor，跟現在 main.py 的
#    joblib.load(f"forecast_{metric.lower()}.joblib") 直接相容
# --------------------------------------------------------------------------
for metric in METRICS:
    filename = os.path.join(OUT_DIR, f"forecast_{metric.lower()}.joblib")
    joblib.dump(models[metric], filename)
    print(f"已儲存 {filename}")

meta = {
    "metrics": METRICS,
    "lag_steps": LAG_STEPS,
    "horizon_steps": HORIZON_STEPS,
    "step_minutes": STEP_MINUTES,
    "feature_cols": feature_cols,
    "log1p_metrics": [m for m in METRICS if TRANSFORMS[m][0] is not _identity],
    "one_step_eval": one_step_metrics,
    "recursive_1h_eval": final_step_metrics,
    "step_mae": step_mae,
    "training_data": {
        "source": "post_data/（5 個真實測站，2026-10-22 匯出）",
        "stations": station_summary,
        "total_valid_rows": int(len(all_df)),
        "total_training_samples_after_lag": int(len(feat_df)),
    },
}
joblib.dump(meta, os.path.join(OUT_DIR, "forecast_meta.joblib"))
with open(os.path.join(OUT_DIR, "forecast_meta.json"), "w", encoding="utf-8") as f:
    json.dump(meta, f, ensure_ascii=False, indent=2)
print("已儲存 forecast_meta.joblib / forecast_meta.json")
print(f"\n全部完成，總耗時 {time.time()-t0:.1f}s")
