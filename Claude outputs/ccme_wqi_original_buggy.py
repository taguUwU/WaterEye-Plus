"""
【錯誤版本 / 目前 train_forecast.py、main.py、PKLexecutor.py 裡實際在跑的版本】
逐字從 train_forecast.py 複製出來，沒有任何修改。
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
        excursion_do = (do - 8) - 1        # <-- 問題1：超過上限用「絕對差值 -1」，不是比例
    else:
        correct += 1

    if ph < 7:
        error += 1
        excursion_ph = 1 - (ph / 7)
    elif ph > 8:
        error += 1
        excursion_ph = (ph - 8) - 1        # <-- 問題1（同上，pH 也一樣）
    else:
        correct += 1

    if temperature < 12:
        error += 1
        excursion_tp = 1 - (temperature / 12)
    elif temperature > 25:
        error += 1
        excursion_tp = (temperature - 25) - 1   # <-- 問題1（同上，溫度也一樣）
    else:
        correct += 1

    if ec < 500:
        error += 1
        excursion_ec = 1 - (ec / 500)
    elif ec > 1400:
        error += 1
        excursion_ec = (ec - 1400) - 1     # <-- 問題1（同上，EC 也一樣）
    else:
        correct += 1

    total = correct + error
    f1 = error / total * 100
    f2 = error / total * 100
    excursion_all = excursion_do + excursion_ph + excursion_tp + excursion_ec
    nse = excursion_all / 4
    f3 = nse / (0.01 * nse + 0.01)

    # <-- 問題2：math.sqrt(3) 除在根號「裡面」，標準公式應該是除在根號「外面」
    return round(100 - math.sqrt((f1 ** 2 + f2 ** 2 + f3 ** 2) / math.sqrt(3)), 2)


if __name__ == "__main__":
    score = calculate_ccme_wqi(temperature=11.8, ec=201, ph=7.1, do=10.4)
    print(f"Temperature=11.8, EC=201, PH=7.1, DO=10.4 => WQI = {score}")
