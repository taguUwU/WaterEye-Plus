// 範圍清掃的路線規劃，給「航點導航」畫面在按開始之前先畫預覽用。
//
// 船走的是「M 型（之字形）」路線：從靠近船的這一側（近側）出發，斜著碰一下遠側、再斜著碰回近側，
// 一邊往前推進一邊來回，一路掃到另一端；筆數一定是偶數，起點、終點都在近側。
//
// 這裡的演算法刻意跟船上韌體 BoatMotorControl2.ino 的 buildZigzag / regionSideBoundsAt /
// convexHull / minAreaWidth 一模一樣（常數也要一致），這樣預覽畫出來的 M 才會跟船實際走的一樣。
// 改這邊的話，韌體那邊也要一起改（反過來也是）。
//
// 「近側」跟「從哪一端開始」要看船在哪：預覽用 App 目前顯示的船位置（定位或手動擺放的位置）來選，
// 船上則是用按下開始後第一次定位的位置。船沒移動的話兩邊會一樣；清掃開始後，畫面會改畫船上回傳的真正路線。

// ---- 跟韌體對齊的常數 ----
export const ZIGZAG_STEP_M = 5.0; // REGION_ZIGZAG_STEP_M
export const EDGE_MARGIN_M = 1.0; // REGION_EDGE_MARGIN_M
export const MAX_ZIGZAG_LEGS = 40; // MAX_ZIGZAG_LEGS（= MAX_REGION_POINTS / 2，偶數）
export const MAX_AREA_VERTICES = 12; // MAX_AREA_VERTICES
export const AREA_MAX_EXTENT_M = 300.0; // AREA_MAX_EXTENT_M
export const AREA_MIN_WIDTH_M = 1.0; // AREA_MIN_WIDTH_M

const M_PER_DEG_LAT = 111320.0;
const toRad = (d) => (d * Math.PI) / 180;

function toLocal(ref, p) {
  return {
    e: (p.longitude - ref.longitude) * M_PER_DEG_LAT * Math.cos(toRad(ref.latitude)),
    n: (p.latitude - ref.latitude) * M_PER_DEG_LAT,
  };
}

function toLatLng(ref, e, n) {
  return {
    latitude: ref.latitude + n / M_PER_DEG_LAT,
    longitude: ref.longitude + e / (M_PER_DEG_LAT * Math.cos(toRad(ref.latitude))),
  };
}

// Andrew's monotone chain，結果逆時針；直線上的點會被去掉。回傳原陣列中的索引。
function convexHullIndices(pts) {
  const idx = pts.map((_, i) => i).sort((a, b) => pts[a].e - pts[b].e || pts[a].n - pts[b].n);
  const cross = (a, b, p) =>
    (pts[b].e - pts[a].e) * (pts[p].n - pts[a].n) - (pts[b].n - pts[a].n) * (pts[p].e - pts[a].e);
  const half = (order) => {
    const h = [];
    for (const p of order) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], p) <= 1e-9) h.pop();
      h.push(p);
    }
    h.pop();
    return h;
  };
  return [...half(idx), ...half([...idx].reverse())];
}

const toSweep = (e, n, a) => ({ u: e * Math.cos(a) + n * Math.sin(a), v: -e * Math.sin(a) + n * Math.cos(a) });
const fromSweep = (u, v, a) => ({ e: u * Math.cos(a) - v * Math.sin(a), n: u * Math.sin(a) + v * Math.cos(a) });

function minAreaWidth(hull) {
  let bestW = Infinity;
  let bestAngle = 0;
  for (let deg = 0; deg < 180; deg += 5) {
    const a = toRad(deg);
    let vmin = Infinity;
    let vmax = -Infinity;
    for (const p of hull) {
      const { v } = toSweep(p.e, p.n, a);
      vmin = Math.min(vmin, v);
      vmax = Math.max(vmax, v);
    }
    if (vmax - vmin < bestW - 1e-9) {
      bestW = vmax - vmin;
      bestAngle = a;
    }
  }
  return { width: bestW, angle: bestAngle };
}

// M 的轉折點：u 從 ulo 平均推進到 uhi（偶數筆），偶數個轉折點落在近側、奇數個落在遠側。
// sideBoundsAt(u) 回傳 { lo, hi }（已往內縮），或 null（這個 u 不在範圍裡，理論上不會發生）。
// boat：船在範圍座標裡的位置 { u, v }（沒有就用 null，近側固定選 lo 那側）。
// 回傳範圍座標裡的轉折點 [{ u, v }, ...]，順序就是船要走的順序。
function zigzagVertices(ulo, uhi, sideBoundsAt, boat) {
  let legs = Math.ceil((uhi - ulo) / ZIGZAG_STEP_M);
  if (legs < 2) legs = 2;
  if (legs % 2) legs++; // M 要偶數筆：近側出發 → 遠側 → 近側 … 最後回到近側
  if (legs > MAX_ZIGZAG_LEGS) legs = MAX_ZIGZAG_LEGS; // 範圍太大：M 自動放寬
  const step = (uhi - ulo) / legs;
  const bounds = [];
  for (let k = 0; k <= legs; k++) {
    const u = ulo + k * step;
    const b = sideBoundsAt(u);
    if (b) bounds.push({ u, lo: b.lo, hi: b.hi });
  }
  if (bounds.length < 2) return [];

  const vertex = (k, nearSide) => {
    const side = k % 2 === 0 ? nearSide : 1 - nearSide; // 1 = hi 那側、0 = lo 那側
    return { u: bounds[k].u, v: side ? bounds[k].hi : bounds[k].lo };
  };
  // 跟韌體 buildRegionPath 一樣：四種組合（從哪一端開始 × 哪一側當近側）挑第一個轉折點離船最近的
  const last = bounds.length - 1;
  let best = { rev: 0, side: 0, d: Infinity };
  if (boat) {
    for (const rev of [0, 1]) {
      for (const side of [0, 1]) {
        const f = vertex(rev ? last : 0, side);
        const d = (f.u - boat.u) ** 2 + (f.v - boat.v) ** 2;
        if (d < best.d) best = { rev, side, d };
      }
    }
  }
  const verts = bounds.map((_, k) => vertex(k, best.side));
  return best.rev ? verts.reverse() : verts;
}

// 多邊形範圍：先檢查、取最外圈，再沿長邊方向推進、每筆斜線橫跨短邊。boat：船的經緯度（可省略）。
// 回傳 { ok, error, hull: [經緯度...], ignoredCount, path: [經緯度...，依船要走的順序], legCount }
export function planPolygon(points, boat) {
  if (points.length < 3) return { ok: false, error: `至少要 3 個點（目前 ${points.length} 個）` };
  if (points.length > MAX_AREA_VERTICES) return { ok: false, error: `最多 ${MAX_AREA_VERTICES} 個點` };

  const ref = {
    latitude: points.reduce((s, p) => s + p.latitude, 0) / points.length,
    longitude: points.reduce((s, p) => s + p.longitude, 0) / points.length,
  };
  const local = points.map((p) => toLocal(ref, p));
  const far = local.findIndex((p) => Math.hypot(p.e, p.n) > AREA_MAX_EXTENT_M);
  if (far >= 0) return { ok: false, error: `第 ${far + 1} 個點離其他點太遠，是不是點錯了？` };

  const hullIdx = convexHullIndices(local);
  if (hullIdx.length < 3) return { ok: false, error: '這些點幾乎在同一直線上，圍不出範圍' };
  const hull = hullIdx.map((i) => local[i]);
  const { width, angle } = minAreaWidth(hull);
  if (width < AREA_MIN_WIDTH_M) return { ok: false, error: '範圍太窄（幾乎一直線），請把點分開一點' };

  // angle 方向（u 軸）= 長邊方向；v 橫跨範圍
  const hs = hull.map((p) => toSweep(p.e, p.n, angle));
  const umin = Math.min(...hs.map((p) => p.u));
  const umax = Math.max(...hs.map((p) => p.u));
  let ulo = umin + EDGE_MARGIN_M;
  let uhi = umax - EDGE_MARGIN_M;
  if (uhi < ulo) ulo = uhi = (umin + umax) / 2;

  const boatLocal = boat ? toLocal(ref, boat) : null;
  const verts = zigzagVertices(ulo, uhi, (u) => {
    let vmin = Infinity;
    let vmax = -Infinity;
    let hits = 0;
    for (let j = 0; j < hs.length; j++) {
      const p = hs[j];
      const q = hs[(j + 1) % hs.length];
      if ((p.u <= u && q.u > u) || (q.u <= u && p.u > u)) {
        const v = p.v + ((u - p.u) * (q.v - p.v)) / (q.u - p.u);
        vmin = Math.min(vmin, v);
        vmax = Math.max(vmax, v);
        hits++;
      }
    }
    if (hits < 2) return null;
    let lo = vmin + EDGE_MARGIN_M;
    let hi = vmax - EDGE_MARGIN_M;
    if (hi < lo) lo = hi = (vmin + vmax) / 2; // 這裡太窄：轉折點放中間
    return { lo, hi };
  }, boatLocal ? toSweep(boatLocal.e, boatLocal.n, angle) : null);

  return {
    ok: true,
    hull: hull.map((p) => toLatLng(ref, p.e, p.n)),
    ignoredCount: points.length - hull.length,
    path:
      verts.length > 1
        ? verts.map((p) => {
            const { e, n } = fromSweep(p.u, p.v, angle);
            return toLatLng(ref, e, n);
          })
        : [],
    legCount: Math.max(verts.length - 1, 0),
  };
}
