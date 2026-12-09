// lib/map-view-model.mjs — 地图页视图模型（纯函数 seam，C1）。
// 职责：把已加载的输入（报告 / 关注清单 / 小区意向 / 趋势快照 / 画像原文 / 地理缓存）
// 合并、归一、预计算成页面消费的 INITIAL_DATA 形状。不做任何 IO，Node 与测试都可纯调用。
//
// 结构契约（ADR-0004）：先算决策分层（decision.mjs 唯一实现），再批量挂趋势；
// 趋势挂载走 attachTrendToHouses 的整批调用，不做 N+M 标量循环。
// 坐标归一：服务端一次性把报告 coords 与 geoCache 值规整为数值 [lng, lat]，
// 兼容旧缓存里的字符串 JSON 与 [lat, lng] 旧口径；合法坐标原样保留，不改变坐标系语义（仍是 GCJ-02）。

import { num, effectiveProvenance } from './data.mjs';
import { parseProfile } from './profile.mjs';
import { decide, isUserExcluded } from './decision.mjs';
import { attachTrendToHouses } from './trend.mjs';

/**
 * 归一单个坐标值为数值 [lng, lat]；无法解析返回 null。
 * 兼容三类历史口径：
 *   1) 字符串 JSON（旧 geo-cache 写过 "[121.4,31.2]"）；
 *   2) [lng, lat]（首元素 > 70，经度阈值判别，与旧页面 sniff 语义一致）；
 *   3) [lat, lng]（首元素 ≤ 70，交换为 [lng, lat]）。
 */
export function normalizeCoord(value) {
  let v = value;
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s.startsWith('[')) return null;
    try { v = JSON.parse(s); } catch { return null; }
  }
  if (!Array.isArray(v) || v.length < 2) return null;
  const c0 = Number(v[0]);
  const c1 = Number(v[1]);
  if (!Number.isFinite(c0) || !Number.isFinite(c1)) return null;
  // 首元素 > 70 视为经度在前的 [lng, lat]；否则视为 [lat, lng]，交换成 [lng, lat]
  return c0 > 70 ? [c0, c1] : [c1, c0];
}

/** 归一整个 geoCache：非法条目丢弃，合法条目统一为数值 [lng, lat] */
export function normalizeGeoCache(cache) {
  const out = {};
  for (const [key, value] of Object.entries(cache ?? {})) {
    const coord = normalizeCoord(value);
    if (coord) out[key] = coord;
  }
  return out;
}

/**
 * 纯构建地图视图模型。
 * @param {object} inputs
 *   reports    collectReports() 结果（已过滤作废报告）
 *   watchlist  parseWatchlist() 结果
 *   intents    parseCommunityIntents() 结果（小区意向 + 房型段）
 *   trendInfo  loadTrendSnapshot() 结果（可 null；过期由挂载层降级为 null 读数）
 *   rawProfile config/profile.yml 原文（可空串）
 *   geoCache   原始地理编码缓存（值可为旧字符串 / 旧轴序，内部归一）
 *   amapKey / amapSecurity  高德注入凭据（纯透传，缺省空串）
 * @returns INITIAL_DATA 形状：{ reports, watchlist, intents, trendMeta, workAnchor,
 *   profile, rawYaml, geoCache, amapKey, amapSecurity }
 */
export function buildMapViewModel({
  reports = [], watchlist = [], intents = [], trendInfo = null,
  rawProfile = '', geoCache = {}, amapKey = '', amapSecurity = '',
} = {}) {
  const normCache = normalizeGeoCache(geoCache);
  const trendMeta = trendInfo ? {
    as_of: trendInfo.date, stale: trendInfo.stale, age_days: trendInfo.age_days,
    badge: trendInfo.snapshot.calibration?.badge ?? 'uncalibrated',
  } : null;

  const parsedProfile = parseProfile(rawProfile);

  // 备注与地理坐标补充到报告列表中
  // 真实性（ADR-0002）：⛔作废报告已在 data 层过滤不上图；真实性折叠唯一出口 effectiveProvenance
  const watchMap = new Map((watchlist || []).map(w => [w.no, w]));
  const mergedReports = (reports || []).map(r => {
    const w = watchMap.get(r.report_no);
    const key = [r.city, r.district, r.community].filter(Boolean).join('·');
    // 坐标服务端一次归一（报告自带 → 缓存全键 → 缓存小区键），页面不再做轴序嗅探
    const coords = normalizeCoord(r.coords) || normCache[key] || normCache[r.community] || null;
    const wScore = w ? num(w.score) : null;
    const note = w ? w.note : '';
    return {
      ...r,
      coords,
      score_global: (w && wScore != null) ? wScore : (r.score_global ?? null),
      risk_tier: r.risk_tier ?? (w?.risk ?? ''),
      watchlist_note: note,
      user_excluded: isUserExcluded(note),
      authenticity: effectiveProvenance(r, w),
    };
  });

  // 决策分层服务端预计算（scripts/lib/decision.mjs 唯一实现），页面 JS 只渲染；
  // 决策先算、趋势后挂（ADR-0004 结构顺序），整批一次 attachTrendToHouses（过期快照 → null）
  const merged = mergedReports.map(h => ({ ...h, decision: decide(h) }));
  const mergedReportsWithTrend = attachTrendToHouses(merged, trendInfo);

  // 小区分析层（先小区客观面 → 房型段 → 标的）：给每个意向小区挂已评估标的、客观面与温度读数。
  // 客观面只来自报告实采字段（建成年代/权属类型）；温度与房源同一批口径（过期→null）。
  const intentRows = (intents || []).map(ci => ({ community: ci.name }));
  const intentTrends = attachTrendToHouses(intentRows, trendInfo);
  const enrichedIntents = (intents || []).map((ci, i) => {
    const houses = mergedReportsWithTrend.filter(r =>
      ci.linkedNos.includes(String(r.report_no)) || (r.community && r.community.includes(ci.name)));
    const t = intentTrends[i];
    const uniq = arr => [...new Set(arr.filter(v => v != null && v !== ''))];
    return {
      ...ci,
      builtYears: uniq(houses.map(h => h.built_year)),
      propTypes: uniq(houses.map(h => h.type)),
      trend: t.trend_label
        ? { temp: t.trend_temp, label: t.trend_label, right: t.trend_right, events: t.trend_events }
        : null,
      houses: houses.map(h => ({
        report_no: h.report_no, community: h.community, district: h.district,
        total_price_wan: h.total_price_wan ?? null, area_sqm: h.area_sqm ?? null,
        unit_price: h.unit_price ?? null, score_global: h.score_global ?? null,
        decision: h.decision, authenticity: h.authenticity,
        watchlist_note: h.watchlist_note || '', trend_label: h.trend_label ?? null,
      })),
    };
  });

  return {
    reports: mergedReportsWithTrend,
    watchlist: watchlist || [],
    intents: enrichedIntents,
    trendMeta,
    // 工作锚点由画像驱动（buyer.work_location_coords = [经度, 纬度]，intake 采集或地图页写入）；
    // 未设置时地图不绘制锚点与通勤圈，不内置任何默认位置
    workAnchor: {
      coords: (parsedProfile && parsedProfile.buyer && parsedProfile.buyer.work_location_coords) || null,
      label: (parsedProfile && parsedProfile.buyer && parsedProfile.buyer.work_location) || '',
    },
    profile: parsedProfile,
    rawYaml: rawProfile,
    geoCache: normCache,
    amapKey,
    amapSecurity,
  };
}
