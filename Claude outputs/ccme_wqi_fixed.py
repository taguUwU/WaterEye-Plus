"""
【建議修正版本 / 尚未套用到專案裡任何檔案，只是提案】

跟原本版本比，只改了兩處，其餘（下限的 excursion 算法、F1=F2、
nse = excursion_all/4）維持不變，因為驗算後那些不是真的錯誤，
是「單次量測 4 個參數」這個應用情境下必然如此、且跟官方 CCME 精神一致的簡化。

修正1：超過上限的 excursion，改成跟低於下限對稱的「比例式」
    低於下限：1 - (value / min)
    超過上限：(value - max) / max      <-- 原本是 (value - max) - 1

修正2：最外層合成公式，1.732（≈√3）改成除在根號外面，不是根號裡面
    WQI = 100 - [ sqrt(F1² + F2² + F3²) / 1.732 ]     <-- 原本是 sqrt((F1²+F2²+F3²) / sqrt(3))

驗證用官方文件：
    CCME Water Quality Index 1.0 — Technical Report,
    Canadian Council of Ministers of the Environment, 2001.
    （搜尋關鍵字 "CCME WQI User's Manual" 或 "CCME 1.0 Technical Report"，
    裡面第 F1/F2/F3 公式跟最終合成公式的段落可以直接對照。）
"""
import math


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
        excursion_do = (do - 8) / 8            # 修正1
    else:
        correct += 1

    if ph < 7:
        error += 1
        excursion_ph = 1 - (ph / 7)
    elif ph > 8:
        error += 1
        excursion_ph = (ph - 8) / 8             # 修正1
    else:
        correct += 1

    if temperature < 12:
        error += 1
        excursion_tp = 1 - (temperature / 12)
    elif temperature > 25:
        error += 1
        excursion_tp = (temperature - 25) / 25  # 修正1
    else:
        correct += 1

    if ec < 500:
        error += 1
        excursion_ec = 1 - (ec / 500)
    elif ec > 1400:
        error += 1
        excursion_ec = (ec - 1400) / 1400       # 修正1
    else:
        correct += 1

    total = correct + error
    f1 = error / total * 100
    f2 = error / total * 100
    excursion_all = excursion_do + excursion_ph + excursion_tp + excursion_ec
    nse = excursion_all / 4
    f3 = nse / (0.01 * nse + 0.01)

    # 修正2：1.732 放在根號外面
    return round(100 - math.sqrt(f1 ** 2 + f2 ** 2 + f3 ** 2) / 1.732, 2)


if __name__ == "__main__":
    score = calculate_ccme_wqi(temperature=11.8, ec=201, ph=7.1, do=10.4)
    print(f"Temperature=11.8, EC=201, PH=7.1, DO=10.4 => WQI = {score}")
