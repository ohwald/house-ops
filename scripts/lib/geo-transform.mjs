// lib/geo-transform.mjs — GCJ-02（火星坐标，高德数据 SoT）↔ WGS-84 确定性互转。
// 算法 = 标准 eviltransform（公开的克拉索夫斯基椭球偏移拟合 + 迭代逆解）。
// 两个用途：
// 1) Node 侧（selftest golden 断言：已知点往返误差 < 5m）；
// 2) 页面侧：transformScript() 把函数源码注入 map.html 的 <script>，
//    切到 Google 底图（WGS-84 瓦片）时把 GCJ-02 标记/圆圈/路径重投影，切回高德用原始坐标。
// 注意：data/geo-cache.json 始终保持 GCJ-02 唯一 SoT，任何转换只在渲染层发生。

const PI = Math.PI;
const A = 6378245.0; // 克拉索夫斯基椭球长半轴
const EE = 0.00669342162296594323; // 第一偏心率平方

function transformLat(x, y) {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
  ret += (20.0 * Math.sin(y * PI) + 40.0 * Math.sin(y / 3.0 * PI)) * 2.0 / 3.0;
  ret += (160.0 * Math.sin(y / 12.0 * PI) + 320 * Math.sin(y * PI / 30.0)) * 2.0 / 3.0;
  return ret;
}

function transformLng(x, y) {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
  ret += (20.0 * Math.sin(x * PI) + 40.0 * Math.sin(x / 3.0 * PI)) * 2.0 / 3.0;
  ret += (150.0 * Math.sin(x / 12.0 * PI) + 300.0 * Math.sin(x / 30.0 * PI)) * 2.0 / 3.0;
  return ret;
}

function outOfChina(lng, lat) {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

// [dLng, dLat]：GCJ-02 相对 WGS-84 的偏移（度）
function delta(lng, lat) {
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = lat / 180.0 * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / ((A * (1 - EE)) / (magic * sqrtMagic) * PI);
  dLng = (dLng * 180.0) / (A / sqrtMagic * Math.cos(radLat) * PI);
  return [dLng, dLat];
}

// WGS-84 → GCJ-02（正向，一次计算）
export function wgs84ToGcj02(lng, lat) {
  if (outOfChina(lng, lat)) return [lng, lat];
  const [dLng, dLat] = delta(lng, lat);
  return [lng + dLng, lat + dLat];
}

// GCJ-02 → WGS-84（逆向，迭代逼近；收敛到厘米级）
export function gcj02ToWgs84(lng, lat) {
  if (outOfChina(lng, lat)) return [lng, lat];
  let wLng = lng, wLat = lat;
  for (let i = 0; i < 4; i++) {
    const [dLng, dLat] = delta(wLng, wLat);
    wLng = lng - dLng;
    wLat = lat - dLat;
  }
  return [wLng, wLat];
}

// 把上述函数源码拼成可在浏览器 <script> 中直接执行的片段（零重复：String() 同源）。
export function transformScript() {
  const parts = [transformLat, transformLng, outOfChina, delta, wgs84ToGcj02, gcj02ToWgs84];
  return 'const PI = Math.PI, A = 6378245.0, EE = 0.00669342162296594323;\n'
    + parts.map(f => f.toString()).join('\n');
}
