"""Fixed-height 2D range localization for three or more anchors."""
import numpy as np

# 定位方向：True = 把算出來的 y 前後反過來。
# 用在「船往前走（遠離基站），算出來的點卻往後跑」的情況。
# 這等於把三個基站的 y 座標全部變號（A2、A3 從 0.3 變成 -0.3），
# 所以 receiver_config.json 的基站座標「不要」再跟著改，不然會反兩次又變回來。
# 如果發現反了之後更不對，改回 False 就是原本的方向。
FLIP_Y = True

def valid_ranges(anchors, distances):
    result = {}
    for name, value in distances.items():
        if name not in anchors:
            continue
        try:
            value = float(value)
        except (ValueError, TypeError):
            continue
        if np.isfinite(value) and value > 0:
            result[name] = value
    return result

def fixed_height_trilateration(anchors, distances, nlos_values, z, weight):
    observations = [(name, np.asarray(anchors[name], dtype=float), value)
                    for name, value in valid_ranges(anchors, distances).items()]
    if len(observations) < 3:
        return None
    _, first, first_distance = observations[0]
    rows, target = [], []
    for _, anchor, distance in observations[1:]:
        rows.append(2 * (anchor[:2] - first[:2]))
        target.append(np.dot(anchor[:2], anchor[:2]) - np.dot(first[:2], first[:2])
                      + (z - anchor[2])**2 - (z - first[2])**2
                      - distance**2 + first_distance**2)
    matrix = np.asarray(rows)
    if np.linalg.matrix_rank(matrix) < 2:
        return None
    try:
        xy = np.linalg.lstsq(matrix, np.asarray(target), rcond=None)[0]
        position = np.array([xy[0], xy[1], z], dtype=float)
        for _ in range(10):
            jacobian, residuals = [], []
            for name, anchor, distance in observations:
                delta = position - anchor
                predicted = max(float(np.linalg.norm(delta)), 1e-6)
                scale = np.sqrt(weight(nlos_values.get(name)))
                jacobian.append(scale * delta[:2] / predicted)
                residuals.append(scale * (predicted - distance))
            correction = np.linalg.lstsq(np.asarray(jacobian), -np.asarray(residuals), rcond=None)[0]
            position[:2] += correction
            if np.linalg.norm(correction) < 1e-5:
                break
        if not np.all(np.isfinite(position)):
            return None
        if FLIP_Y:
            position[1] = -position[1]
        return position
    except np.linalg.LinAlgError:
        return None

def constrain_height(ekf, config):
    if config.get("mode", "3d") != "2d":
        return
    ekf.state[2, 0] = float(config.get("fixed_z_m", 0.0))
    ekf.state[5, 0] = 0.0
    for index in (2, 5):
        ekf.covariance[index, :] = 0.0
        ekf.covariance[:, index] = 0.0
