UWB coordinate receiver

Copy this entire folder to the destination computer. Install Python 3.10 or newer.
No Matplotlib, model files, Arduino libraries, or original project are required.

First run (PowerShell, inside this folder):
  powershell -ExecutionPolicy Bypass -File .\run_receiver.ps1 -InstallDependencies
Later runs:
  powershell -ExecutionPolicy Bypass -File .\run_receiver.ps1

Default input: raw Tag JSON forwarded by Boating to UDP 8002.
On the sending computer, set boating.destination_host to the recipient computer's
LAN IPv4 address, set destination_port to 8002, and enable Boating forwarding.
Allow inbound UDP 8002 on the receiving computer's firewall.

Direct Tag broadcast input instead of Boating:
  powershell -ExecutionPolicy Bypass -File .\run_receiver.ps1 -Port 8001
Connect to the Tag's Wi-Fi network and allow inbound UDP 8001.
Avoid running another receiver on the same computer and UDP port.

Edit receiver_config.json to match ACTUAL anchor coordinates, in meters.
A2 and A3 currently use Y=0.3; physically move them accordingly.
Anchors must not be collinear in XY. A narrow triangle gives poor geometry
far from the anchors; receiving a coordinate does not guarantee its accuracy.

Output: one JSON object per valid packet on standard output, for example:
  {"tag":"T1","position_m":{"x":0.5,"y":3.0,"z":0.0},"distances_m":{"A1":3.0414,"A2":3.3601,"A3":2.8792}}
Status and skipped-packet warnings go to standard error.
All three positive distances must be present in the same Tag packet.
Ranges are used as supplied by Tag firmware; they may be cached or have nonzero cia.
This receiver does not synchronize or quality-filter those ranges.

Coordinates use the existing fixed-height, NLOS-weighted WLS algorithm copied
from backend/positioning.py. No EKF smoothing is applied, so coordinates may
differ from the Matplotlib filtered point. Z equals fixed_z_m from the config;
it is not an independently measured height.

Stop with Ctrl+C.


==========================================================================
【新增】把 UWB 位置送給船（取代壞掉的 GPS）
==========================================================================

原本的功能都沒變，另外多了：跳動過濾、換算經緯度、用 UDP 送給船上的馬達 ESP32。
船上要燒新版的 BoatMotorControl2.ino（有 UWB 接收功能，UDP port 8010）。

一、網路
  跑這個程式的電腦，要跟船上 ESP32 連同一個網路（手機熱點 Tagu）。
  電腦還要收得到 Tag 的資料（Boating 轉送到這台電腦的 8002，或直接收 Tag 的 8001）。
  Windows 防火牆要允許 Python 收發 UDP（第一次執行跳出視窗時按「允許」）。

二、receiver_config.json 要填的

  1. anchors：三個基站實際擺放的公尺座標（跟原本一樣）。
     建議擺成「比較胖的三角形」，不要三點幾乎一直線，不然離遠一點左右誤差會很大。

  2. geo：公尺座標怎麼對到地圖（不填的話只會印 x、y，不會送給船）
       origin_lat / origin_lng：A1 基站的經緯度（建議在衛星地圖上點 A1 實際擺的位置）
       bearing_deg：+x 軸方向（從 A2 看向 A3）的方位角，正北 0、正東 90、順時針。
                    用手機指南針量，離金屬遠一點、多量幾次取平均。差 1 度，20 公尺外會偏約 35 公分。
       y_is_left_of_x：面向 +x 時 +y 在左手邊填 true（一般情況）。
                       如果實測地圖上船的位置左右顛倒，改成 false。
     範例：
       "geo": {"origin_lat": 24.143832, "origin_lng": 120.684768, "bearing_deg": 90, "y_is_left_of_x": true}

  3. boat：送到哪裡
       host：預設 "255.255.255.255"（廣播，不用知道船的 IP）。
             如果船收不到（ESP32 序列埠的「UWB 收到封包數」一直是 0），
             改填船的 IP（就是 App 裡「馬達 ESP32 位址」那個，例如 "172.20.10.5"），
             或執行時加參數：.\run_receiver.ps1 -BoatHost 172.20.10.5
       port：8010（要跟韌體的 UWB_UDP_PORT 一樣）

  4. filter：過濾跳動（一般不用改）
       max_speed_mps：船最快每秒幾公尺，超過這個速度的跳動當成壞點丟掉
       jump_margin_m：允許的額外跳動距離
       max_rejects：連續丟掉幾個之後就直接相信新位置
       new_weight：平滑程度，1.0 = 不平滑；越小越穩但反應越慢
       min_y_m：船一定在基站前方的話可以填 0，算到基站後面（岸上）的位置會直接丟掉。
                基站擺得太扁時，偶爾會算到鏡像的錯誤位置，這個可以擋掉。

三、只想看座標、不送給船：
  .\run_receiver.ps1 -NoSend

四、輸出多了這幾個欄位：
  filtered_m：過濾、平滑後的 x、y
  lat / lng：換算後的經緯度
  sent：有沒有送給船

五、怎麼確認船有收到：
  - ESP32 序列埠每 0.5 秒會印「[除錯] 定位來源: uwb　UWB 收到封包數: …」
  - App「航點導航」頁上方會顯示「定位：UWB」
  - 船超過 2 秒沒收到新位置，就當作 UWB 斷了（有 GPS 的話會自動改用 GPS，都沒有就停船等待）
