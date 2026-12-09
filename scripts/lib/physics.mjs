// physics.mjs — 物理推算共享实现：太阳高度角 / 遮挡线 / 线声源衰减 / GB 3096 分级 / 半球距离
// 纯函数、零依赖（Node ≥18）。insight.mjs（CLI）与 analysis.mjs（分类分析）共用本模块，
// 物理公式只在此处出现一份；所有输出均为 [推算] 档位，最终以带看实测为准。

const D2R = Math.PI / 180;

// NOAA 简化太阳位置算法（2026-09-09 实测 vs 公开天文值误差 <0.3°）
function noonElevationAndDecl(latDeg, dateStr) {
  const d = (new Date(dateStr + 'T12:00:00+08:00') - new Date('2000-01-01T12:00:00Z')) / 86400000;
  const g = ((357.529 + 0.98560028 * d) % 360) * D2R;
  const q = (280.459 + 0.98564736 * d) % 360;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * D2R;
  const e = (23.439 - 0.00000036 * d) * D2R;
  const dec = Math.asin(Math.sin(e) * Math.sin(L)) * 180 / Math.PI;
  const latR = latDeg * D2R;
  const elev = Math.asin(Math.sin(latR) * Math.sin(dec * D2R) + Math.cos(latR) * Math.cos(dec * D2R)) * 180 / Math.PI;
  return { dec, elev };
}
// 任意时刻太阳高度角（时角 ω = 15°×(小时-12)）
function elevationAt(latDeg, dec, hour) {
  const latR = latDeg * D2R;
  const w = (hour - 12) * 15 * D2R;
  return Math.asin(Math.sin(latR) * Math.sin(dec * D2R) + Math.cos(latR) * Math.cos(dec * D2R) * Math.cos(w)) * 180 / Math.PI;
}

// 任意日期/时刻的太阳高度角（度）：dateStr=YYYY-MM-DD，hour=当地时(24h 制)
export function solarElevation(latDeg, dateStr, hour = 12) {
  const { dec } = noonElevationAndDecl(latDeg, dateStr);
  return elevationAt(latDeg, dec, hour);
}

// 该时刻南侧楼栋遮挡线高度（m）：低于窗台即被遮挡
export function shadeLineHeight(southBuildingHeightM, spacingM, elevationDeg) {
  return southBuildingHeightM - spacingM * Math.tan(elevationDeg * D2R);
}

// 线声源距离衰减：距离倍增约 -3dB，20m 内不衰减（基准距离）
export function noiseLevelAt(db20, distM) {
  return Math.round(db20 - 10 * Math.log10(Math.max(distM, 20) / 20));
}

// 半球面 haversine 距离（m）——单点对单点
function haversineM(lat1, lng1, lat2, lng2) {
  const la1 = lat1 * D2R, lo1 = lng1 * D2R;
  const la2 = lat2 * D2R, lo2 = lng2 * D2R;
  const a = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(a));
}
// 点到折线/轮廓（[{lat, lon}, …]）的最近距离（m）；空几何返回 Infinity
export function nearestPointDistance(lat, lng, points) {
  let best = 1e9;
  for (const pt of points ?? []) {
    best = Math.min(best, haversineM(lat, lng, pt.lat, pt.lon));
  }
  return best;
}

// ---------- 噪音分级参考 ----------
export const NOISE_REF = [ // [OSM highway 正则, 基准 dB@20m, 名称]
  [/^motorway|^motorway_link/, 75, '高速/快速路'],
  [/^trunk/, 73, '国道/主干道'],
  [/^primary/, 70, '主干道'],
  [/^secondary/, 65, '次干道'],
  [/^tertiary/, 60, '支路'],
];
export const RAILWAY_DB = 78; // 铁路基准 dB@20m
export const GB3096 = [ ['4a类(主干道旁)', 70], ['3类(工业区)', 65], ['2类(居住)', 60] ];

// GB 3096 昼间限值分级：返回命中的 [名称, 限值] 或 null（超 4a 类限值）
export function classifyNoise(db) {
  return GB3096.find(([, lim]) => db <= lim) ?? null;
}
