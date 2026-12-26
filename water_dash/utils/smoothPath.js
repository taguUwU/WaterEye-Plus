// 把一串座標點轉成平滑的 SVG path，讓折線圖／sparkline 看起來是柔順的曲線，而不是點對點的直線鋸齒。
//
// 用的是「單調三次插值」（Fritsch–Carlson，跟 d3 的 curveMonotoneX 同一套做法），
// 不是原本的 Catmull-Rom。差別：Catmull-Rom 在數值突然跳很大的地方會「衝過頭」，
// 曲線跑到資料範圍外面（例如連續一段 17 分後突然跳到 86，跳之前的曲線會先往下凹到 17 以下），
// Android 的 SVG 會把超出畫布的部分切掉，看起來就是線斷掉、變形。
// 單調插值保證兩個點之間的曲線不會超出這兩個點的高低範圍，所以不會凹出去、也不會被切掉。
// 前提：點的 x 要由小到大排（時間序列本來就是）。

function monotoneTangents(points) {
  const n = points.length;
  const slopes = [];
  for (let i = 0; i < n - 1; i += 1) {
    const dx = points[i + 1].x - points[i].x;
    slopes.push(dx === 0 ? 0 : (points[i + 1].y - points[i].y) / dx);
  }
  const m = new Array(n);
  m[0] = slopes[0];
  m[n - 1] = slopes[n - 2];
  for (let i = 1; i < n - 1; i += 1) {
    // 前後斜率方向相反（這個點是高峰或低谷）→ 這裡的切線要水平，曲線才不會衝過這個點
    m[i] = slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2;
  }
  // Fritsch–Carlson 修正：切線太陡的話壓回來，保證每一段都是單調的
  for (let i = 0; i < n - 1; i += 1) {
    if (slopes[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / slopes[i];
    const b = m[i + 1] / slopes[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * slopes[i];
      m[i + 1] = t * b * slopes[i];
    }
  }
  return m;
}

function monotoneSegments(points) {
  const m = monotoneTangents(points);
  let d = '';
  for (let i = 0; i < points.length - 1; i += 1) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const dx = p2.x - p1.x;
    if (dx === 0) {
      d += ` L${p2.x},${p2.y}`;
      continue;
    }
    const cp1x = p1.x + dx / 3;
    const cp1y = p1.y + (m[i] * dx) / 3;
    const cp2x = p2.x - dx / 3;
    const cp2y = p2.y - (m[i + 1] * dx) / 3;
    d += ` C${cp1x},${cp1y} ${cp2x},${cp2y} ${p2.x},${p2.y}`;
  }
  return d;
}

export function buildSmoothLinePath(points) {
  if (!points || points.length === 0) return '';
  if (points.length === 1) return `M${points[0].x},${points[0].y}`;
  return `M${points[0].x},${points[0].y}${monotoneSegments(points)}`;
}

// 用平滑曲線包出一塊可以填色的區域（線下方到底部的封閉路徑）
export function buildSmoothAreaPath(points, baselineY) {
  if (!points || points.length < 2) return '';
  const first = points[0];
  const last = points[points.length - 1];
  return `M${first.x},${baselineY} L${first.x},${first.y}${monotoneSegments(points)} L${last.x},${baselineY} Z`;
}
