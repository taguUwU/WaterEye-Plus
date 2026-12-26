"""Receive UWB ranges, compute fixed-height WLS coordinates, convert them to
latitude/longitude and forward them to the boat's motor ESP32.

原本的功能（收 Tag 距離 → 算出 x、y 公尺座標 → 印成 JSON）完全保留，另外多做三件事：
  1. 過濾跳動：UWB 偶爾會因為反射、遮擋算出一個突然跳很遠的位置，這種點先丟掉，
     再做一點平滑，船的導航才不會被一個壞點帶歪。
  2. 換算經緯度：用 receiver_config.json 的 geo 設定（A1 基站經緯度 + x 軸方位角）。
  3. 送給船：用 UDP 把經緯度送到船上馬達 ESP32（韌體 BoatMotorControl2.ino 的 UWB_UDP_PORT），
     船的航點導航、返航、範圍清掃就會改用這個位置。
"""
import argparse
import json
import math
from pathlib import Path
import socket
import sys
import time

import numpy as np

from positioning import fixed_height_trilateration, valid_ranges

ANCHOR_IDS = ("A1", "A2", "A3")


def nlos_weight(value):
    """Same NLOS weighting as the Matplotlib receiver."""
    if value is None or not np.isfinite(value):
        return 1.0
    exponent = np.clip((value - 6.0) * 0.8, -60.0, 60.0)
    return 1.0 / (1.0 + np.exp(exponent))


def validate_config(settings):
    anchors = {name: np.asarray(settings["anchors"][name], dtype=float)
               for name in ANCHOR_IDS}
    if any(point.shape != (3,) or not np.all(np.isfinite(point))
           for point in anchors.values()):
        raise ValueError("Anchor coordinates must contain three finite numbers.")
    matrix = np.array([anchors[name][:2] - anchors["A1"][:2]
                       for name in ("A2", "A3")])
    if np.linalg.matrix_rank(matrix) < 2:
        raise ValueError("A1, A2 and A3 must not be collinear in XY.")
    z = float(settings["positioning"]["fixed_z_m"])
    if not np.isfinite(z):
        raise ValueError("fixed_z_m must be finite.")
    return anchors, z


def calculate(message, anchors, z):
    if not isinstance(message, dict) or not isinstance(message.get("tag"), str):
        raise ValueError("Expected a Tag JSON packet.")
    items = message.get("anchors")
    if not isinstance(items, list):
        raise ValueError("Expected an anchors list.")
    selected = {}
    for item in items:
        if isinstance(item, dict) and item.get("id") in ANCHOR_IDS:
            selected[item["id"]] = item
    distances = valid_ranges(anchors, {
        name: selected.get(name, {}).get("distance") for name in ANCHOR_IDS
    })
    if len(distances) != 3:
        raise ValueError("Need positive distances from A1, A2 and A3 in one packet.")
    nlos = {}
    for name, item in selected.items():
        try:
            value = float(item.get("nlos"))
            nlos[name] = value if np.isfinite(value) else None
        except (TypeError, ValueError):
            nlos[name] = None
    position = fixed_height_trilateration(anchors, distances, nlos, z, nlos_weight)
    if position is None:
        raise ValueError("Position could not be calculated.")
    return {
        "tag": message["tag"],
        "position_m": {axis: round(float(value), 4)
                       for axis, value in zip(("x", "y", "z"), position)},
        "distances_m": {name: distances[name] for name in ANCHOR_IDS},
    }


# ---------------------------------------------------------------------------
# 公尺座標 → 經緯度
# ---------------------------------------------------------------------------
class GeoConverter:
    """把以 A1 為原點的 x、y（公尺）換算成經緯度。

    需要在 receiver_config.json 的 "geo" 填：
      origin_lat / origin_lng：A1 基站的經緯度
      bearing_deg：+x 軸（A2 → A3 的方向）的方位角，正北 0°、順時針，例如朝正東就是 90
      y_is_left_of_x：面向 +x 時，+y 在左手邊就是 true（一般右手座標系）。
                      實測船在水面上算出的 y 是負的、而且位置左右顛倒時，改成 false。
    """

    def __init__(self, geo):
        self.origin_lat = float(geo["origin_lat"])
        self.origin_lng = float(geo["origin_lng"])
        self.bearing = math.radians(float(geo["bearing_deg"]))
        self.y_sign = 1.0 if geo.get("y_is_left_of_x", True) else -1.0
        if not (-90 <= self.origin_lat <= 90 and -180 <= self.origin_lng <= 180):
            raise ValueError("geo.origin_lat / origin_lng 超出範圍")
        # 依原點緯度算出「1 度」實際有幾公尺（WGS84），比固定用 111320 準（台灣緯度差約 0.5%）
        phi = math.radians(self.origin_lat)
        self.m_per_deg_lat = (111132.954 - 559.822 * math.cos(2 * phi)
                              + 1.175 * math.cos(4 * phi))
        self.m_per_deg_lng = 111412.84 * math.cos(phi) - 93.5 * math.cos(3 * phi)

    def to_latlng(self, x, y):
        y = y * self.y_sign
        east = x * math.sin(self.bearing) - y * math.cos(self.bearing)
        north = x * math.cos(self.bearing) + y * math.sin(self.bearing)
        return (self.origin_lat + north / self.m_per_deg_lat,
                self.origin_lng + east / self.m_per_deg_lng)


def make_geo_converter(settings):
    geo = settings.get("geo") or {}
    needed = ("origin_lat", "origin_lng", "bearing_deg")
    if any(geo.get(key) is None for key in needed):
        return None
    return GeoConverter(geo)


# ---------------------------------------------------------------------------
# 跳動過濾 + 平滑
# ---------------------------------------------------------------------------
class JumpFilter:
    """丟掉不合理的跳動，再做簡單平滑。

    船一秒頂多走 max_speed_mps 公尺，跟上一個位置比，距離超過
    jump_margin_m + max_speed_mps × 經過秒數 就當成壞點丟掉。
    連續丟掉 max_rejects 個之後就直接接受新位置（避免船真的移動了卻一直被擋）。
    new_weight：新位置佔的比例，1.0 = 不平滑，越小越平滑但反應越慢。
    """

    def __init__(self, settings):
        self.max_speed = float(settings.get("max_speed_mps", 2.0))
        self.margin = float(settings.get("jump_margin_m", 1.5))
        self.max_rejects = int(settings.get("max_rejects", 5))
        self.new_weight = float(settings.get("new_weight", 0.6))
        self.min_y = settings.get("min_y_m")
        self.state = {}  # tag -> (x, y, time, rejects)

    def update(self, tag, x, y, now):
        """回傳 (x, y) 或 None（這筆被丟掉），以及原因。"""
        if self.min_y is not None and y < float(self.min_y):
            return None, f"y={y:.2f} 小於 min_y_m={self.min_y}（在基站後面，可能是算到鏡像位置）"
        previous = self.state.get(tag)
        if previous is None:
            self.state[tag] = (x, y, now, 0)
            return (x, y), None
        px, py, pt, rejects = previous
        limit = self.margin + self.max_speed * max(now - pt, 0.0)
        jump = math.hypot(x - px, y - py)
        if jump > limit and rejects < self.max_rejects:
            self.state[tag] = (px, py, pt, rejects + 1)
            return None, f"跳動 {jump:.2f} m 超過 {limit:.2f} m"
        if jump > limit:
            sx, sy = x, y  # 連續太多次都跳很遠：當作船真的在那裡，直接採用
        else:
            w = self.new_weight
            sx, sy = px + w * (x - px), py + w * (y - py)
        self.state[tag] = (sx, sy, now, 0)
        return (sx, sy), None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path,
                        default=Path(__file__).with_name("receiver_config.json"))
    parser.add_argument("--port", type=int, help="8002: Boating; 8001: direct Tag UDP")
    parser.add_argument("--boat-host", help="船上馬達 ESP32 的 IP（不填就用設定檔的 boat.host）")
    parser.add_argument("--no-send", action="store_true", help="只算座標、不送給船")
    args = parser.parse_args()
    settings = json.loads(args.config.read_text(encoding="utf-8-sig"))
    anchors, z = validate_config(settings)
    network = settings["network"]
    port = args.port if args.port is not None else int(network["port"])

    geo = make_geo_converter(settings)
    if geo is None:
        print("注意：receiver_config.json 的 geo（A1 經緯度、方位角）還沒填，只會印出 x、y，不會送給船。",
              file=sys.stderr, flush=True)

    boat = settings.get("boat") or {}
    boat_host = args.boat_host or boat.get("host") or ""
    boat_port = int(boat.get("port", 8010))
    send_enabled = (not args.no_send) and bool(boat.get("enabled", True)) and bool(boat_host) and geo is not None
    sender = None
    if send_enabled:
        sender = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sender.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)  # host 可以填廣播位址
        print(f"位置會送到船：{boat_host}:{boat_port}", file=sys.stderr, flush=True)

    jump_filter = JumpFilter(settings.get("filter") or {})
    last_warning = float("-inf")

    def warn(text):
        nonlocal last_warning
        now = time.monotonic()
        if now - last_warning >= 2:
            print(text, file=sys.stderr, flush=True)
            last_warning = now

    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as receiver:
        receiver.bind((network["host"], port))
        print(f"Listening on {network['host']}:{port}; fixed Z={z} m; Ctrl+C to stop.",
              file=sys.stderr, flush=True)
        while True:
            data, _ = receiver.recvfrom(65535)
            try:
                result = calculate(json.loads(data.decode("utf-8")), anchors, z)
            except (UnicodeDecodeError, ValueError, TypeError, OverflowError,
                    np.linalg.LinAlgError) as error:
                warn(f"Skipped packet: {error}")
                continue

            raw = result["position_m"]
            filtered, reason = jump_filter.update(result["tag"], raw["x"], raw["y"], time.monotonic())
            if filtered is None:
                warn(f"Filtered packet: {reason}")
                continue
            fx, fy = filtered
            result["filtered_m"] = {"x": round(fx, 4), "y": round(fy, 4)}

            if geo is not None:
                lat, lng = geo.to_latlng(fx, fy)
                result["lat"] = round(lat, 8)
                result["lng"] = round(lng, 8)
                if sender is not None:
                    packet = json.dumps({"lat": result["lat"], "lng": result["lng"],
                                         "x": round(fx, 3), "y": round(fy, 3)})
                    try:
                        sender.sendto(packet.encode("utf-8"), (boat_host, boat_port))
                        result["sent"] = True
                    except OSError as error:
                        result["sent"] = False
                        warn(f"送給船失敗：{error}")
            print(json.dumps(result, ensure_ascii=False, allow_nan=False), flush=True)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
