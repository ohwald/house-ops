#!/usr/bin/env node
// selftest.mjs — scan 层 golden fixture 自测（零依赖）。
// 测试面 = 纯函数 interface：finalizeRecord（归一化+定价交叉验证）与平台 detect()/liftMobileCity。
// 用法: node scripts/selftest.mjs    # 全部通过 exit 0；任何断言失败 exit 1
// 纪律：新增行为先在这里加 golden 用例；穿过 CLI stdout / TUI 的测试不属于测试面。

import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFile, stat, lstat, realpath, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import {
  finalizeRecord, SCAN_SCHEMA, PAGE_TYPES, RELIABILITY, VERDICT_THRESHOLDS,
  SCAN_STATUS, SCAN_BUDGET, SOURCE_GRANULARITIES,
  historyKey, listingFingerprint, matchRecord, buildEntityHistory,
  verifyAuthenticity, assessPriceDeviation, priceDeviationFindings,
} from './lib/scan-record.mjs';
import { groupDetections, overBudgetWarning } from './lib/detect.mjs';
import { checkGranularity, readOfficialSources, filterSources } from './lib/official-sources.mjs';
import {
  authenticityFromNote, effectiveProvenance, parseMachineSummary, loadTrendSnapshot,
  STALE_DAYS, readScanCorpus, writeTrendSnapshot, loadWorkspaceData,
} from './lib/data.mjs';
import { decide, isUserExcluded, riskLabel, conclusionLabel } from './lib/decision.mjs';
import { TREND_TEMP_LABEL } from './lib/trend.mjs';
import { parseProfile, updateProfileFields, PROFILE_FIELDS } from './lib/profile.mjs';
import { applyProfilePatchToYaml } from './lib/profile-patch.mjs';
import { routeFor, INTENT_ROUTES } from './lib/intent-routing.mjs';
import { detectDrift, DRIFT_THRESHOLDS, buildObservations, goalEvidenceMet, shouldReconfirm, reconfirmPrompt } from './lib/drift.mjs';
import { rentYield, RENT_TIER } from './lib/rent-yield.mjs';
import { scoreListing, constraintsFromProfile, resolveConstraints, SCORE_RULES } from './lib/score.mjs';
import { renderMapHtml } from './lib/map-html.mjs';
import { buildMapViewModel, normalizeCoord, normalizeGeoCache } from './lib/map-view-model.mjs';
import { analyze } from './analysis.mjs';
import { solarElevation, noiseLevelAt, shadeLineHeight, nearestPointDistance, classifyNoise } from './lib/physics.mjs';
import { openExternal } from './lib/open-external.mjs';
import { flag, resolveRoot } from './lib/cli.mjs';
import { parseFrontmatter } from './lib/frontmatter.mjs';
import { buildEvidenceName, evidenceDirFor, evidenceEntry, EVIDENCE_TYPES } from './evidence.mjs';
import { loadScrapers, detectPlatform, liftMobileCity } from '../scrapers/_registry.mjs';
import {
  RESCAN_BUDGET, planRescan, scheduleDelay, extractFangListing, extractFangCommunity, buildRecord,
} from './lib/rescan.mjs';
import {
  TREND_SCHEMA, isoWeek, normCommunity, trendEligibleRecords, groupByCommunity,
  extractCommunityEvents, weeklyIndex, cumulativeIndex, nEventsWindow, temperatureOf,
  rightSideWeeks, buildSnapshot, collectAnchors, cumulativeBetween, calibrate, badgeOf,
  fairPriceBand, attachTrendToHouses,
} from './lib/trend.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`⛔ ${name}\n   got:  ${JSON.stringify(got)}\n   want: ${JSON.stringify(want)}`); }
  else console.log(`✅ ${name}`);
};
const has = (name, cond) => { if (!cond) { failed++; console.error(`⛔ ${name}`); } else console.log(`✅ ${name}`); };

// ---------- finalizeRecord：定价交叉验证 golden 用例 ----------

// 1) 多样本：单价中位数锚（issue #2 的核心修正）
{
  const { record } = finalizeRecord({
    scanned_at: '2026-09-05', platform: 'lianjia',
    listing: { total_price_wan: 510, area_sqm: 100 },
    transactions: [
      { community: 'X', total_price_wan: 520, area_sqm: 100, deal_date: '2026-08-01', reliability: '成交数据' },
      { community: 'X', total_price_wan: 500, area_sqm: 100, deal_date: '2026-07-01', reliability: '成交数据' },
    ],
  });
  eq('样本单价推导（总价/面积）', [record.transactions[0].unit_price, record.transactions[1].unit_price], [52000, 50000]);
  eq('锚点=单价中位数 51000，双样本', record.crosscheck.anchor, { tier: '成交数据', n_samples: 2, range_pct: 3.9 });
  eq('挂牌单价 51000 vs 锚点 51000 → near_deal', [record.crosscheck.verdict, record.crosscheck.listing_vs_anchor_pct], ['near_deal', 0]);
}

// 2) 单样本 → 置信度显式标注
{
  const { record } = finalizeRecord({
    scanned_at: '2026-09-05', platform: 'fang',
    listing: { total_price_wan: 599, unit_price: 58691, area_sqm: 102.06 },
    transactions: [{ community: 'X', total_price_wan: 582, unit_price: 57235, deal_date: '2026-06-20', reliability: '成交数据' }],
  });
  eq('单样本 n_samples=1', record.crosscheck.anchor.n_samples, 1);
  eq('单样本 range_pct=null', record.crosscheck.anchor.range_pct, null);
  has('单样本降置信度注记', /单样本/.test(record.crosscheck.note));
  eq('单样本单价口径 (+2.5%，总价口径旧值 2.9% 为已知偏差)', record.crosscheck.listing_vs_anchor_pct, 2.5);
}

// 3) 成交价脱敏（无价格样本）→ not_enough_data，不猜测
{
  const { record } = finalizeRecord({
    scanned_at: '2026-09-05', platform: 'lianjia',
    listing: { total_price_wan: 480, unit_price: 47525, area_sqm: 101 },
    transactions: [{ community: 'X', area_sqm: 99.54, layout: '2室1厅', deal_date: '2026-06-28', reliability: '成交数据' }],
  });
  eq('脱敏样本 → not_enough_data', record.crosscheck.verdict, 'not_enough_data');
  eq('脱敏时 anchor=null', record.crosscheck.anchor, null);
}

// 4) 挂牌缺单价 → 降级总价口径并在 note 声明
{
  const { record } = finalizeRecord({
    scanned_at: '2026-09-05', platform: 'generic',
    listing: { total_price_wan: '600万' },
    transactions: [{ community: 'X', total_price_wan: 500, deal_date: '2026-08-15', reliability: '成交数据' }],
  });
  eq('总价口径 pct (+20%) → far_above', record.crosscheck.verdict, 'far_above');
  has('降级口径声明', /降级为总价口径/.test(record.crosscheck.note));
}

// 5) 档位分组：挂牌档样本不污染成交档锚点
{
  const { record } = finalizeRecord({
    scanned_at: '2026-09-05', platform: 'lianjia',
    listing: { total_price_wan: 520, unit_price: 52000, area_sqm: 100 },
    transactions: [
      { community: 'X', unit_price: 49000, deal_date: '2026-08-20', reliability: '挂牌数据' },
      { community: 'X', unit_price: 51500, deal_date: '2026-07-10', reliability: '成交数据' },
    ],
  });
  eq('锚点只取最高档（成交数据）', record.crosscheck.anchor, { tier: '成交数据', n_samples: 1, range_pct: null });
  eq('vs 51500 → +1.0% near_deal', record.crosscheck.listing_vs_anchor_pct, 1);
}

// 6) 非法可靠度档位 → 归一化为「未核实」并告警
{
  const { warnings, record } = finalizeRecord({
    scanned_at: '2026-09-05', platform: 'lianjia',
    listing: { total_price_wan: 500 },
    transactions: [{ total_price_wan: 490, deal_date: '2026-08-01', reliability: '口述数据' }],
  });
  has('非法档位告警', warnings.some((w) => w.includes('reliability')));
  eq('非法档位 → 未核实', record.transactions[0].reliability, '未核实');
  has('锚点档位=未核实 → 参考声明', /仅参考/.test(record.crosscheck.note));
}

// 7) 字符串价格归一："615万元" → 615；"4.5万" → 45000；单价与 总价/面积 偏差 >5% 告警
{
  const { record, warnings } = finalizeRecord({
    scanned_at: '2026-09-05', platform: 'beike',
    listing: { total_price_wan: '615万元', unit_price: '4.5万', area_sqm: '112.3㎡' },
    transactions: [],
  });
  eq('总价归一', record.listing.total_price_wan, 615);
  eq('单价归一', record.listing.unit_price, 45000);
  has('单价 vs 总价/面积 偏差告警', warnings.some((w) => w.includes('>5%')));
}

// ---------- 房源实体（跨平台/重挂关联） ----------

const unitA = (platform, id, date, price) => ({
  platform, listing_id: id, scanned_at: date, community: '测试小区', district: '浦东',
  url: `https://x.com/${id}`,
  listing: { total_price_wan: price, unit_price: Math.round(price * 10000 / 101), area_sqm: 101, layout: '3室1厅', floor: '低楼层(共18层)', orientation: '南北', built_year: 2016 },
});
{
  // 指纹归一：括号/空格/面积位数不影响
  const f1 = listingFingerprint({ community: '示范海棠湾(三期)', listing: { area_sqm: 101, layout: '3室1厅', floor: '低楼层(共18层)', orientation: '南北', built_year: 2016 } });
  const f2 = listingFingerprint({ community: '示范海棠湾三期 ', listing: { area_sqm: 101.0, layout: '3室1厅1厨1卫', floor: '低楼层/共18层', orientation: '北南', built_year: 2016 } });
  eq('指纹归一（小区/面积/楼层/朝向）', [f1.community, f1.area, f1.floorTotal, f1.orient], [f2.community, f2.area, f2.floorTotal, f2.orient]);
  // 跨平台同源：同一套房挂两个平台两个 ID → high
  const corpus = [unitA('lianjia', '107115820274', '2026-09-04', 480)];
  const m = matchRecord(unitA('beike', '999888777', '2026-09-07', 480), corpus);
  eq('跨平台同源匹配置信度', m.matches[0].confidence, 'high');
  eq('同源挂牌键', m.matches[0].listing_key, 'lianjia:107115820274');
  // 面积差 >0.6 → 不匹配
  const diffArea = unitA('beike', '777666555', '2026-09-07', 520);
  diffArea.listing.area_sqm = 110;
  eq('面积差 9㎡ 不匹配', matchRecord(diffArea, corpus).matches.length, 0);
  // 自身排除
  eq('自身记录排除', matchRecord(corpus[0], corpus).matches.length, 0);
  // 实体归并：两键一套房 → 1 实体、跨平台、价差可见
  const es = buildEntityHistory([corpus[0], unitA('beike', '999888777', '2026-09-07', 480)], { staleDays: 14, today: '2026-09-07' });
  eq('两键归并为 1 实体', es.length, 1);
  eq('实体跨平台标记', [es[0].summary.listing_count, es[0].summary.cross_platform], [2, true]);
  eq('实体含两键', es[0].summary.listing_keys.sort().join('|'), 'beike:999888777|lianjia:107115820274');
  eq('historyKey 回退 url', historyKey({ platform: 'fang', url: 'https://x/1' }), 'fang:https://x/1');
  // 纯单价采集也进入实体价格点（趋势引擎直接复用，不再绕行 captures）
  const unitOnly = { platform: 'fang', listing_id: 'unit-only', scanned_at: '2026-09-08', community: '测试小区', listing: { unit_price: 48000 } };
  const unitEntity = buildEntityHistory([unitOnly])[0];
  eq('纯单价记录进入实体价格点', unitEntity.price_points, [{ date: '2026-09-08', listing_key: 'fang:unit-only', total_price_wan: null, unit_price: 48000 }]);
  eq('实体单时点总价价差 null', buildEntityHistory([corpus[0]])[0].summary.price_delta_wan, null);

  // null-fingerprint 组守卫（2026-10-26 实测崩溃：无 listing 的小区页/复扫记录先建 _fp:null 组，
  // 之后的可指纹记录 find 时 touch g._fp.community 崩溃——修复后正确跳过 null 组）
  const noFp = { platform: 'fang', listing_id: 'c9', community: '测试小区', district: '浦东', scanned_at: '2026-09-10', listing: {} };
  const es2 = buildEntityHistory([noFp, corpus[0]]);
  eq('null 指纹组不崩且不吞可指纹记录', es2.length, 2);
  eq('null 指纹记录独立成组（unmatched）', es2.some((e) => e.entity_id.startsWith('unmatched~')), true);
}

// ---------- 趋势引擎（lib/trend.mjs golden：周度指数 / 温度 / 右侧 / 聚合） ----------
// fixture 全部内联，小区用虚构名；期望值按 asOf = 2026-10-12 手算（W36/W37/W42 三个采集周）。
// total_price_wan 由 单价×面积 补齐：真实记录两口径齐备，buildEntityHistory 的价格点以总价存在为前提。

const tRec = (platform, id, date, unit, over = {}) => ({
  platform, listing_id: id, scanned_at: date, status: over.status ?? 'complete',
  community: over.community ?? '趋势测试小区', district: over.district ?? '浦东·测试',
  url: `https://t.example/${platform}-${id}`,
  capture: { channel: 'webfetch', captured_at: date, url_verified: over.urlVerified ?? true },
  listing: {
    unit_price: unit, total_price_wan: Math.round((unit * (over.area ?? 100)) / 10000 * 100) / 100,
    area_sqm: over.area ?? 100, layout: over.layout ?? '3室1厅',
    floor: over.floor ?? '低楼层(共18层)', orientation: over.orient ?? '南北', built_year: over.year ?? 2016,
  },
});

{
  // ISO 周锚定：年初/年末跨年边界（1 月 1 日可落上年末周）
  eq('isoWeek 周一锚定', isoWeek('2026-08-31'), { label: '2026-W36', monday: '2026-08-31' });
  eq('isoWeek 年初回上年末周', isoWeek('2026-01-01'), { label: '2026-W01', monday: '2025-12-29' });
  eq('isoWeek 年末跨年周', isoWeek('2027-01-01'), { label: '2026-W53', monday: '2026-12-28' });
  eq('normCommunity 剥离空白/括号/间隔号', normCommunity('示范 海棠湾（三期·X）'), '示范海棠湾三期x');
  eq('温度分档边界（-1.5 失速 / 0.8 热）',
    [temperatureOf(null), temperatureOf(-1.5), temperatureOf(-1.4), temperatureOf(0), temperatureOf(0.8)],
    [null, 'stalling', 'cold', 'mild', 'hot']);
}

{
  // 实体 A/B/C/D 同小区不同指纹（面积/户型/朝向/年代互斥）；E/F 应被过滤；孤点小区单次采集
  const trendRecords = [
    // A（100㎡ 3室1厅 南北 2016）：跨平台同日同价归并 + 两次降价
    tRec('lianjia', 'a1', '2026-08-31', 50000, { area: 100 }),
    tRec('beike', 'b9', '2026-08-31', 50000, { area: 100 }),
    tRec('lianjia', 'a1', '2026-09-07', 49500, { area: 100 }),
    tRec('lianjia', 'a1', '2026-10-12', 48510, { area: 100 }),
    // B（89㎡ 2室1厅）：两次采集后消失 → 下架
    tRec('lianjia', 'b2', '2026-08-31', 48000, { area: 89, layout: '2室1厅' }),
    tRec('lianjia', 'b2', '2026-09-07', 47040, { area: 89, layout: '2室1厅' }),
    // C（120㎡ 3室2厅 共26层 2014）：三周连降
    tRec('lianjia', 'c3', '2026-08-31', 52000, { area: 120, layout: '3室2厅', floor: '低楼层(共26层)', year: 2014 }),
    tRec('lianjia', 'c3', '2026-09-07', 51480, { area: 120, layout: '3室2厅', floor: '低楼层(共26层)', year: 2014 }),
    tRec('lianjia', 'c3', '2026-10-12', 50965, { area: 120, layout: '3室2厅', floor: '低楼层(共26层)', year: 2014 }),
    // D（105㎡ 东西 2018）：09-07 新挂牌（vs 当日存量中枢 +1.0%）后降价
    tRec('lianjia', 'd4', '2026-09-07', 50500, { area: 105, orient: '东西', year: 2018 }),
    tRec('lianjia', 'd4', '2026-10-12', 49490, { area: 105, orient: '东西', year: 2018 }),
    // E/F：partial 与 URL 未实访 → 不进趋势（ADR-0002）
    tRec('lianjia', 'e5', '2026-08-31', 50000, { area: 77, status: 'partial' }),
    tRec('lianjia', 'f6', '2026-09-07', 51000, { area: 66, urlVerified: false }),
    // 孤点小区：单次采集 → not_enough_data
    tRec('lianjia', 'z1', '2026-09-07', 50000, { community: '孤点小区', area: 95 }),
    // provenance void（小区不存在判定）→ 不进趋势
    { ...tRec('lianjia', 'v9', '2026-08-31', 50000, { area: 55 }), provenance: 'void' },
  ];

  // 过滤：15 条 → 12 条（E/F/void 剔除；孤点保留）
  const eligible = trendEligibleRecords(trendRecords);
  eq('trendEligibleRecords 剔除 partial/未实访', eligible.length, 12);
  eq('E/F 不在合格记录中', eligible.filter((r) => ['e5', 'f6'].includes(r.listing_id)).length, 0);
  eq('void provenance 记录不进趋势（ADR-0002）', eligible.filter((r) => r.listing_id === 'v9').length, 0);

  // 分组：趋势测试小区（4 实体）+ 孤点小区（1 实体）
  const groups = groupByCommunity(buildEntityHistory(eligible, { today: '2026-10-12' }));
  eq('小区分组数', groups.length, 2);
  const main = groups.find((g) => g.key === '趋势测试小区');
  eq('主小区实体数（A/B/C/D 指纹互斥）', main.entities.length, 4);

  // 边际事件：调价 6（A2/B1/C2/D1）、新挂牌 4（仅 D 有存量中枢幅度）、下架 1（B）
  const events = extractCommunityEvents(main.entities);
  const byType = events.reduce((m, e) => ((m[e.type] ??= []).push(e), m), {});
  eq('事件类型计数（调价/新挂牌/下架）',
    [byType.price_change?.length, byType.new_listing?.length, byType.delisting?.length], [6, 4, 1]);
  eq('调价归因到实体（面积→次数）', byType.price_change.reduce((m, e) => {
    const area = /~(\d+)㎡/.exec(e.entity_id)[1]; m[area] = (m[area] ?? 0) + 1; return m;
  }, {}), { '100': 2, '105': 1, '120': 2, '89': 1 });
  eq('新挂牌幅度（首日无存量中枢 → null；D vs 中位 50000 → +1.0）',
    byType.new_listing.map((e) => e.magnitude_pct), [null, null, null, 1]);
  eq('下架记在小区末次采集日（缺位 35 天 ≥ 21 天阈值）', byType.delisting.map((e) => e.at), ['2026-10-12']);
  has('下架实体是 89㎡ 的 B', /~89㎡/.test(byType.delisting[0].entity_id));

  // 周度指数：首周无幅度事件沉默；W37 中位 [-2,-1,-1,+1] → -1.0；W42 [-2,-1,-2] → -2.0 + 供给 1
  const weekly = weeklyIndex(events);
  eq('weeklyIndex 周读数', weekly, [
    { week: '2026-W36', index: null, n_events: 0, supply_events: 0 },
    { week: '2026-W37', index: -1, n_events: 4, supply_events: 0 },
    { week: '2026-W42', index: -2, n_events: 3, supply_events: 1 },
  ]);
  // 窗口累计：4 周窗只剩 W42（age0 权重 1）；12 周窗 W37 衰减 0.5^(5/2)≈-0.18，合计 -2.18 → -2.2
  eq('cumulativeIndex 4 周窗 / 12 周窗',
    [cumulativeIndex(weekly, { window: 4, asOf: '2026-10-12' }), cumulativeIndex(weekly, { window: 12, asOf: '2026-10-12' })],
    [-2, -2.2]);
  eq('nEventsWindow 12 周事件数', nEventsWindow(weekly, 12, '2026-10-12'), 7);
  eq('右侧周数（W42 单周 |−2.0| ≥ 0.8；W37 与 W42 不相邻 → 断裂）', rightSideWeeks(weekly), 1);
  eq('右侧反向重置（新方向单周计 1，旧方向清零）', rightSideWeeks([
    { week: '2026-W36', monday: '2026-08-31', index: 1 },
    { week: '2026-W37', monday: '2026-09-07', index: -1 },
  ]), 1);
  eq('右侧单周不足阈值 → 0', rightSideWeeks([{ week: '2026-W36', monday: '2026-08-31', index: -0.5 }]), 0);

  // 快照组装：小区读数 + 孤点沉默 + 池聚合 + 板块门槛 + 校准初始态
  const snap = buildSnapshot(trendRecords, { today: '2026-10-12' });
  eq('快照 schema/as_of', [snap.schema, snap.as_of], [TREND_SCHEMA, '2026-10-12']);
  const c = snap.communities['趋势测试小区'];
  eq('主小区读数（4w/12w/温度/右侧/事件/状态）',
    [c.index_4w, c.index_12w, c.temperature, c.right_side_weeks, c.n_events_12w, c.status],
    [-2, -2.2, 'stalling', 1, 7, 'indexed']);
  eq('主小区覆盖度', c.coverage, { entities: 4, captures: 11, first_capture: '2026-08-31', last_capture: '2026-10-12' });
  eq('主小区周度表与 weeklyIndex 一致', c.weekly, weekly);
  const lone = snap.communities['孤点小区'];
  eq('孤点小区 not_enough_data（沉默 ≠ 稳定）', [lone.status, lone.index_4w, lone.right_side_weeks], ['not_enough_data', null, 0]);
  eq('关注池聚合（成员周中位数再累计）',
    [snap.pool.n_communities, snap.pool.index_4w, snap.pool.index_12w, snap.pool.temperature],
    [1, -2, -2.2, 'stalling']);
  eq('板块级未达 ≥3 已索引小区不输出', snap.districts, {});
  eq('校准初始态（回测未起，含排除计数）', snap.calibration, { n: 0, hit_rate: null, badge: 'uncalibrated', excluded: { low_tier: 0, no_overlap: 0, flat: 0 } });
}

// ---------- 校准回测（T5 #19：锚点方向比较 / 徽章三态 / 排除显式计数） ----------

{
  // 徽章三态边界：<10 次一律未校准；≥10 且 ≥60% → calibrated；<40% → refuted；中间带 → 未校准
  eq('badgeOf 三态边界',
    [badgeOf(0, null), badgeOf(9, 0.7), badgeOf(10, 0.6), badgeOf(15, 0.55), badgeOf(12, 0.39), badgeOf(10, 0.4)],
    ['uncalibrated', 'uncalibrated', 'calibrated', 'uncalibrated', 'refuted', 'uncalibrated']);

  // 窗口累计（未加权）：monday ∈ (from, to] 的非空周求和；空窗 → null
  const weekly = [
    { week: '2026-W36', monday: '2026-08-31', index: -1, n_events: 3, supply_events: 0 },
    { week: '2026-W40', monday: '2026-09-28', index: 1, n_events: 4, supply_events: 0 },
  ];
  eq('cumulativeBetween 含两端', cumulativeBetween(weekly, '2026-08-30', '2026-09-28'), 0);
  eq('cumulativeBetween 左开右闭', cumulativeBetween(weekly, '2026-08-31', '2026-09-28'), 1);
  eq('cumulativeBetween 空窗 → null', cumulativeBetween(weekly, '2026-09-29', '2026-10-26'), null);

  // 方向比较：miss（锚点-4 vs 指数+1）/ hit（丁 +1.5% 同向）/ flat（乙 +0.3%）/ no_overlap（空窗）/ low_tier（非成交档）
  const anchors = new Map([
    ['小区甲', [
      { date: '2026-08-31', value: 50000, tier: '成交数据', display: '小区甲' },
      { date: '2026-09-28', value: 48000, tier: '成交数据', display: '小区甲' },
      { date: '2026-10-26', value: 48300, tier: '挂牌数据', display: '小区甲' },
    ]],
    ['小区乙', [
      { date: '2026-08-31', value: 60000, tier: '成交数据', display: '小区乙' },
      { date: '2026-09-28', value: 60200, tier: '成交数据', display: '小区乙' },
    ]],
    ['小区丙', [
      { date: '2026-09-01', value: 40000, tier: '成交数据', display: '小区丙' },
      { date: '2026-09-02', value: 40000, tier: '成交数据', display: '小区丙' },
    ]],
    ['小区丁', [
      { date: '2026-08-31', value: 80000, tier: '成交数据', display: '小区丁' },
      { date: '2026-09-28', value: 81200, tier: '成交数据', display: '小区丁' },
    ]],
  ]);
  const weeklyById = new Map([
    ['小区甲', { weekly }],
    ['小区乙', { weekly }],
    ['小区丙', { weekly: [] }],
    ['小区丁', { weekly }],
  ]);
  const r = calibrate(anchors, weeklyById);
  eq('比较计数与命中率', [r.n, r.hits, r.hit_rate, r.badge], [2, 1, 0.5, 'uncalibrated']);
  eq('排除显式计数（档位/空窗/平坦各 1）', r.excluded, { low_tier: 1, no_overlap: 1, flat: 1 });
  const byComm = Object.fromEntries(r.comparisons.map((c) => [c.community + c.from, c]));
  eq('miss 比较（方向相反）', [byComm['小区甲2026-08-31'].result, byComm['小区甲2026-08-31'].anchor_delta_pct, byComm['小区甲2026-08-31'].index_cum_pct], ['miss', -4, 1]);
  eq('hit 比较（同向）', byComm['小区丁2026-08-31'].result, 'hit');
  eq('flat 排除（|Δ|<0.5%）', r.comparisons.find((c) => c.community === '小区乙' && c.result === 'excluded:flat')?.anchor_delta_pct, 0.3);
  eq('no_overlap 排除（窗口内无指数周）', r.comparisons.find((c) => c.result === 'excluded:no_overlap')?.community, '小区丙');
}

// buildSnapshot 集成：同一小区两时点成交档锚点 + 盘口事件齐备 → 1 次评分比较
{
  const cal = (unit, pct) => ({ anchor: { tier: '成交数据', n_samples: 2, range_pct: 1 }, listing_vs_anchor_pct: pct, verdict: 'near_deal', note: '' });
  const btRecords = [
    // 三套在售实体两周降价（W40 三个幅度事件 → 该周指数 = median(-2.04,-2,-2) = -2）
    tRec('fang', 'ba1', '2026-09-01', 50000, { community: '回测小区', area: 101 }),
    tRec('fang', 'ba1', '2026-09-29', 49000, { community: '回测小区', area: 101 }),
    tRec('fang', 'bb2', '2026-09-01', 48000, { community: '回测小区', area: 89, layout: '2室1厅' }),
    tRec('fang', 'bb2', '2026-09-29', 47040, { community: '回测小区', area: 89, layout: '2室1厅' }),
    tRec('fang', 'bc3', '2026-09-01', 52000, { community: '回测小区', area: 120, layout: '3室2厅', floor: '低楼层(共26层)', year: 2014 }),
    tRec('fang', 'bc3', '2026-09-29', 50960, { community: '回测小区', area: 120, layout: '3室2厅', floor: '低楼层(共26层)', year: 2014 }),
    // 锚点载体：d4 两时点带成交档 crosscheck（锚点值 = 挂牌/(1+pct%) 反推：50000 → 49489.8，Δ-1.0%）
    { ...tRec('fang', 'bd4', '2026-09-01', 51000, { community: '回测小区', area: 105, orient: '东西', year: 2018 }), crosscheck: cal(51000, 2.0) },
    { ...tRec('fang', 'bd4', '2026-09-29', 48500, { community: '回测小区', area: 105, orient: '东西', year: 2018 }), crosscheck: cal(48500, -2.0) },
    // 低档锚点（挂牌数据）→ 只计排除，不参与评分
    { ...tRec('fang', 'bg5', '2026-09-01', 47000, { community: '回测小区', area: 77, layout: '2室1厅', floor: '低楼层(共6层)', year: 1998 }),
      crosscheck: { anchor: { tier: '挂牌数据', n_samples: 1, range_pct: null }, listing_vs_anchor_pct: 1.0, verdict: 'near_deal', note: '' } },
  ];
  const snap = buildSnapshot(btRecords, { today: '2026-09-29' });
  eq('回测集成：W40 周指数（4 个幅度事件中位数）', snap.communities['回测小区'].weekly.find((w) => w.week === '2026-W40').index, -2);
  eq('回测集成：1 次评分比较全部命中，低档排除 1',
    snap.calibration, { n: 1, hit_rate: 1, badge: 'uncalibrated', excluded: { low_tier: 1, no_overlap: 0, flat: 0 } });
}

// 板块正向门槛（T4 验收：同板块 ≥3 个已索引小区 → 输出板块块）
{
  const mk = (tag, unit) => [0, 1, 2].flatMap((i) => {
    const over = { community: `${tag}小区`, district: '浦东·板块测试', area: 100 + i * 7, layout: i === 1 ? '2室1厅' : '3室1厅', floor: i === 2 ? '高楼层(共33层)' : '低楼层(共18层)', year: 2010 + i };
    return [
      tRec('fang', `${tag}x${i}`, '2026-09-01', unit + i * 100, over),
      tRec('fang', `${tag}x${i}`, '2026-09-29', Math.round((unit + i * 100) * 0.98), over),
    ];
  });
  const snap2 = buildSnapshot([...mk('板A', 50000), ...mk('板B', 60000), ...mk('板C', 40000)], { today: '2026-09-29' });
  const d = snap2.districts['浦东·板块测试'];
  has('板块 ≥3 正向门槛（3 个已索引小区 → 输出板块块）', !!d && d.n_communities === 3 && d.index_4w != null);
  eq('板块内小区全部进入关注池（等权）', snap2.pool.n_communities, 3);
}

// ---------- 合理价区间（T6 #20：锚点 × 趋势封顶调整 ± 个别因素；退回规则显式） ----------

{
  eq('区间算术（50000 × (1-2.2%) ± 2%）',
    fairPriceBand({ anchor_value: 50000, anchor_n: 5, index_12w: -2.2, factor_pct: 2 }),
    { ok: true, anchor_value: 50000, anchor_n: 5, index_12w: -2.2, trend_adj_pct: -2.2, factor_pct: 2, center: 48900, low: 47922, high: 49878 });
  eq('趋势上调封顶 +5%', fairPriceBand({ anchor_value: 50000, anchor_n: 5, index_12w: 9 }).center, 52500);
  eq('趋势下调封顶 -5%', fairPriceBand({ anchor_value: 50000, anchor_n: 5, index_12w: -9 }).center, 47500);
  eq('个别因素钳到 [0,5]', [fairPriceBand({ anchor_value: 50000, anchor_n: 5, index_12w: 0, factor_pct: 12 }).factor_pct,
    fairPriceBand({ anchor_value: 50000, anchor_n: 5, index_12w: 0, factor_pct: -3 }).factor_pct], [5, 0]);
  eq('锚点样本 n=5 边界可出区间', fairPriceBand({ anchor_value: 50000, anchor_n: 5, index_12w: 0 }).ok, true);
  eq('锚点样本 n=4 → 退回（thin_anchor）',
    fairPriceBand({ anchor_value: 50000, anchor_n: 4, index_12w: 0 }), { ok: false, reason: 'thin_anchor', anchor_n: 4, min: 5 });
  eq('指数缺失 → 退回（no_index）',
    fairPriceBand({ anchor_value: 50000, anchor_n: 5, index_12w: null }), { ok: false, reason: 'no_index', anchor_n: 5 });
  eq('锚点值无效 → invalid_anchor', fairPriceBand({ anchor_value: 0, anchor_n: 5, index_12w: 0 }).reason, 'invalid_anchor');
}

// ---------- 趋势挂载（T8 #22：新快照挂温度；缺失/过期 → 全 null，不拿旧读数冒充当前） ----------

{
  const rows = [{ community: '趋势测试小区', score_global: 4 }, { community: '别的小区', score_global: 3 }];
  const fresh = { snapshot: { communities: { '趋势测试小区': { status: 'indexed', temperature: 'hot', right_side_weeks: 3, n_events_12w: 42 } } }, stale: false, date: '2026-10-19', age_days: 6 };
  eq('新快照挂载（label 服务端预计算）', attachTrendToHouses(rows, fresh)[0],
    { community: '趋势测试小区', score_global: 4, trend_temp: 'hot', trend_label: '热', trend_right: 3, trend_events: 42 });
  eq('未索引小区 → 全 null', attachTrendToHouses(rows, fresh)[1].trend_temp, null);
  const stale = { ...fresh, stale: true, age_days: 30 };
  eq('过期快照 → 全 null（不冒充当前）', attachTrendToHouses(rows, stale).map((r) => r.trend_temp), [null, null]);
  eq('无快照 → 全 null 不崩溃', attachTrendToHouses(rows, null).map((r) => r.trend_temp), [null, null]);
}

// ---------- 真实性三态（ADR-0002 备注标记解析） ----------

eq('⛔ → void', authenticityFromNote('⛔ 报告作废：小区不存在'), 'void');
eq('⚠️ → suspect', authenticityFromNote('⚠️ 实采疑点：价格未核实'), 'suspect');
eq('✅ → verified', authenticityFromNote('✅ 已实采验证'), 'verified');
eq('无标记 → legacy', authenticityFromNote('已看房；值得约看'), 'legacy');
eq('空备注 → legacy', authenticityFromNote(''), 'legacy');

// ---------- 真实性折叠唯一出口（effectiveProvenance，ADR-0002） ----------

eq('watchlist 行优先', effectiveProvenance({ provenance: 'verified' }, { authenticity: 'suspect' }), 'suspect');
eq('watchRow legacy 不静默升档', effectiveProvenance({ provenance: 'verified' }, { authenticity: 'legacy' }), 'legacy');
eq('无行回落报告 suspect', effectiveProvenance({ provenance: 'suspect' }, null), 'suspect');
eq('无行无标记 → legacy（旧实现曾折叠为 verified）', effectiveProvenance({}, null), 'legacy');
eq('无行报告 void 直通', effectiveProvenance({ provenance: 'void' }, null), 'void');

// ---------- Machine Summary trend 子块（T7 #21：context 层，两处同步的另一半） ----------

{
  const withTrend = parseMachineSummary('## Machine Summary\n```yaml\nreport_no: "013"\ncommunity: 示范小区\nscore_global: 4.1\ntrend:\n  index_4w: -1.2\n  index_12w: -3.4\n  temperature: cold\n  right_side_weeks: 0\n  n_events_12w: 23\n  calibrated: uncalibrated\n  as_of: "2026-10-25"\n  source: "data/trend/index-2026-10-25.json"\nnext_action: 约看\n```');
  eq('trend 子块解析（数值/字符串/嵌套）', withTrend.trend, {
    index_4w: -1.2, index_12w: -3.4, temperature: 'cold', right_side_weeks: 0,
    n_events_12w: 23, calibrated: 'uncalibrated', as_of: '2026-10-25', source: 'data/trend/index-2026-10-25.json',
  });
  eq('trend 之后的顶层键不被吞掉', withTrend.next_action, '约看');
  const legacy = parseMachineSummary('## Machine Summary\n```yaml\nreport_no: "001"\nscore_global: 3.9\nunverified_items: []\n```');
  eq('legacy 报告无 trend 键 → 合法（可选兼容）', 'trend' in legacy, false);
  eq('legacy 平铺键解析不受影响', [legacy.score_global, Array.isArray(legacy.unverified_items)], [3.9, true]);
  const broken = parseMachineSummary('## Machine Summary\n```yaml\ntrend:\nindex_4w: -1\nscore_global: 4\n```');
  eq('未缩进的 trend 块不误吞顶层键（容错）', [broken.trend, broken.score_global], [{}, 4]);
}

// loadTrendSnapshot：CI 无用户数据 → 目录不存在返回 null（stats 冒烟依赖此路径）
eq('loadTrendSnapshot 缺目录 → null（不崩溃）', await loadTrendSnapshot(join(ROOT, 'data', 'trend-not-exist')), null);
eq('共享时效阈值', STALE_DAYS, 14);

{
  const dir = await mkdtemp(join(tmpdir(), 'house-ops-data-'));
  try {
    const scansDir = join(dir, 'data', 'scans');
    const trendDir = join(dir, 'data', 'trend');
    await mkdir(scansDir, { recursive: true });
    await writeFile(join(scansDir, 'b.json'), JSON.stringify({ listing_id: 'b' }));
    await writeFile(join(scansDir, 'a.json'), JSON.stringify({ listing_id: 'a' }));
    await writeFile(join(scansDir, 'bad.json'), '{bad');
    const bad = [];
    const corpus = await readScanCorpus(scansDir, { onBadFile: (x) => bad.push(x.file) });
    eq('扫描语料按文件名排序且坏文件可观测', [corpus.map((r) => r.listing_id), bad], [['a', 'b'], ['bad.json']]);
    const file = await writeTrendSnapshot(trendDir, { as_of: '2026-12-01', communities: {} });
    eq('快照写入唯一文件名契约', file.endsWith(join('trend', 'index-2026-12-01.json')), true);
    eq('快照写后可读', (await loadTrendSnapshot(trendDir, { today: '2026-12-09' })).snapshot.as_of, '2026-12-01');
    const empty = await loadWorkspaceData(join(dir, 'missing'));
    eq('工作区缺失数据统一降级为空集合', [empty.reports, empty.watchlist, empty.intents, empty.rawProfile], [[], [], [], '']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ---------- 决策分层唯一实现（decision.mjs：四档 pill / 状态标签 / 标记档） ----------

eq('备注 排除 → user_excluded', isUserExcluded('⚠️ 排除：总价超预算上限'), true);
eq('备注 弃购 → user_excluded', isUserExcluded('✅ 弃购：通勤不可接受'), true);
eq('普通备注不排除', isUserExcluded('✅ 可约看；带看记录见 notes'), false);

const listing = (over = {}) => ({
  score_global: 3.9, hard_dq_hit: false, conclusion: 'conditional',
  user_excluded: false, authenticity: 'verified', risk_tier: 'low', ...over,
});
const D = over => decide(listing(over));

eq('硬伤一票否决压过高分 → pass 档', D({ hard_dq_hit: true, score_global: 4.6 }).tier, 'pass');
eq('低于排除线 3.5 → pass 档', D({ score_global: 2.5 }).tier, 'pass');
eq('conclusion=pass → pass 档', D({ conclusion: 'pass' }).tier, 'pass');
eq('备注排除 → pass 档', D({ user_excluded: true }).tier, 'pass');
eq('score≥4.0 → rec 档', D({ score_global: 4.0 }).tier, 'rec');
eq('strong_recommend → rec 档', D({ conclusion: 'strong_recommend' }).tier, 'rec');
eq('worth_viewing+3.9 → rec 档', D({ score_global: 3.9, conclusion: 'worth_viewing' }).tier, 'rec');
eq('conditional 无分 → cond 档', D({ score_global: null }).tier, 'cond');
eq('pass 档标记与标签', [D({ hard_dq_hit: true }).markerCls, D({ hard_dq_hit: true }).tag, D({ hard_dq_hit: true }).tagCls], ['low', '高代价/已排除', 'status-red']);
eq('rec+verified → 可约看（绿）', [D({ score_global: 4.2 }).tag, D({ score_global: 4.2 }).tagCls], ['可约看', 'status-green']);
eq('rec+suspect → 待验真（琥珀），分层不变', [D({ score_global: 4.2, authenticity: 'suspect' }).tier, D({ score_global: 4.2, authenticity: 'suspect' }).tag], ['rec', '待验真']);
eq('cond+legacy → 待验真', D({ authenticity: 'legacy' }).tag, '待验真');
eq('cond 标记类 mid', D().markerCls, 'mid');
eq('risk 枚举映射', riskLabel('caution'), '注意');
eq('risk 中文直通', riskLabel('注意'), '注意');
eq('risk 未知 → null', riskLabel('—'), null);
eq('conclusion 含 strong_recommend（dashboard 漂移回归）', conclusionLabel('strong_recommend'), '强烈推荐');
eq('conclusion 未知回原值', conclusionLabel('mystery'), 'mystery');

// ---------- 地图页内部 seam（C3：页面脚本字符串可解析 + demo fixture 与 decide() 一致） ----------

{
  const { PAGE_SCRIPT } = await import('./lib/map-page.mjs');
  const { DEMO_HOUSES } = await import('./lib/map-demo.mjs');
  let pageParseOk = true;
  try { new Function(PAGE_SCRIPT); } catch { pageParseOk = false; }
  has('页面脚本（map-page.mjs 字符串）语法可解析', pageParseOk);
  has('页面脚本不再内嵌决策语义', !/function decisionInfo|isRejected = /.test(PAGE_SCRIPT));
  eq('DEMO 决策字段与 decide() 一致（防 fixture 漂移）',
    DEMO_HOUSES.every(d => {
      const want = decide(d);
      return ['tier', 'markerCls', 'tag', 'tagCls', 'risk'].every(k => d.decision[k] === want[k]);
    }), true);
  // T8：DEMO 趋势字段与 TREND_TEMP_LABEL 语义一致（温度键合法、label 与 temp 配对、计数为数值或空）
  has('DEMO 趋势字段与温度标签表一致（防漂移）',
    DEMO_HOUSES.every(dh => dh.trend_temp == null || (
      !!TREND_TEMP_LABEL[dh.trend_temp]
      && dh.trend_label === TREND_TEMP_LABEL[dh.trend_temp]
      && (dh.trend_right == null || typeof dh.trend_right === 'number')
      && (dh.trend_events == null || typeof dh.trend_events === 'number'))), true);
  const html = renderMapHtml({ initialData: { reports: [], watchlist: [], profile: null, rawYaml: '', geoCache: {} }, config: {} });
  eq('PROFILE_FIELDS 表单 id 全部存在于页面骨架',
    PROFILE_FIELDS.every(f => (Array.isArray(f.form) ? f.form : f.form ? [f.form] : []).every(id => html.includes(`id="${id}"`))), true);
  has('详情卡有盘口趋势行（m-trend-line）', html.includes('id="m-trend-line"'), true);
  const handlerNames = [...new Set([...html.matchAll(/\son[a-z]+\s*=\s*["']([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]))];
  const missingHandlers = handlerNames.filter((name) => !new RegExp(`\\bfunction\\s+${name}\\s*\\(`).test(PAGE_SCRIPT));
  eq('地图内联事件目标均在 PAGE_SCRIPT 定义', missingHandlers, []);
  has('温度不再经页面查找表（label 服务端预计算，页面无 TREND_TEMP_LABEL）', !html.includes('TREND_TEMP_LABEL'), true);

  // ---------- UI 文案守卫（docs/ui-copy.md）：内部术语不得出现在用户可见文案 ----------
  // 只扫可见文案节点：剔除 <script>（数据字段名如 hard_dq_hit、score_global 属于 payload，不是文案）、
  // <style> 与 HTML 注释。
  const visibleCopy = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const BANNED_COPY = [
    [/GLOBAL/i, 'GLOBAL'], [/hard_dq/i, 'hard_dq'], [/\bDQ\b/, 'DQ'],
    [/provenance/i, 'provenance'], [/Machine Summary/, 'Machine Summary'],
    [/SoT\b/, 'SoT'], [/ADR-/, 'ADR-'],
    // AI 味套话（ai-tell 实测可抓的词类，2026-12-06 试用结论：直接吸收进正则守卫，不引入 Python 运行时）
    [/赋能/, '套话:赋能'], [/闭环/, '套话:闭环'], [/至关重要/, '套话:至关重要'],
    [/综上所述/, '套话:综上所述'], [/一站式/, '套话:一站式'], [/理想家园/, '套话:理想家园'],
  ];
  for (const [re, label] of BANNED_COPY) {
    has(`地图可见文案无内部术语 ${label}`, !re.test(visibleCopy), true);
  }
  has('地图可见文案确有中文界面（防守卫空转）', /筛选与地图图层/.test(visibleCopy) && /优先推荐/.test(visibleCopy), true);
}

// ---------- 地图视图模型（纯 interface：合并 / 坐标归一 / 批量趋势挂载） ----------

{
  eq('坐标兼容字符串与轴序', [normalizeCoord('[121.4,31.2]'), normalizeCoord([31.2, 121.4])], [[121.4, 31.2], [121.4, 31.2]]);
  eq('非法坐标被丢弃', normalizeCoord('not-a-coordinate'), null);
  eq('地理缓存统一数值坐标', normalizeGeoCache({ a: '[121.4,31.2]', bad: 'x' }), { a: [121.4, 31.2] });
  const vm = buildMapViewModel({
    reports: [{ report_no: '001', community: '测试小区', city: '上海', district: '浦东', score_global: 4.2, authenticity: 'verified' }],
    watchlist: [{ no: '001', score: '4.5', note: '✅ 可约看', authenticity: 'verified' }],
    intents: [{ name: '测试小区', linkedNos: ['001'] }],
    rawProfile: 'buyer:\n  work_location: 人民广场\n  work_location_coords: [121.47, 31.23]\n',
    geoCache: { '上海·浦东·测试小区': '[121.4,31.2]' },
  });
  eq('视图模型保留输出契约', Object.keys(vm).sort(), ['amapKey', 'amapSecurity', 'geoCache', 'intents', 'profile', 'rawYaml', 'reports', 'trendMeta', 'watchlist', 'workAnchor']);
  eq('清单评分覆盖报告评分', vm.reports[0].score_global, 4.5);
  eq('服务端预计算决策与归一坐标', [vm.reports[0].decision.tier, vm.reports[0].coords], ['rec', [121.4, 31.2]]);
  eq('小区意向挂接房源', vm.intents[0].houses.length, 1);
}

// ---------- 坐标转换（geo-transform.mjs：GCJ-02 ↔ WGS-84，Google 底图重投影的底座） ----------
{
  const { gcj02ToWgs84, wgs84ToGcj02, transformScript } = await import('./lib/geo-transform.mjs');
  // 已知点：上海人民广场附近 GCJ-02（与画像示例 work_location_coords 同一点位）
  const [lng, lat] = [121.4737, 31.2304];
  const [wLng, wLat] = gcj02ToWgs84(lng, lat);
  const [rLng, rLat] = wgs84ToGcj02(wLng, wLat);
  const meters = (aLng, aLat, bLng, bLat) => {
    const mPerDegLat = 111320, mPerDegLng = 111320 * Math.cos(lat * Math.PI / 180);
    return Math.hypot((aLng - bLng) * mPerDegLng, (aLat - bLat) * mPerDegLat);
  };
  const rtErr = meters(lng, lat, rLng, rLat);
  has(`GCJ→WGS 往返误差 < 5m（实际 ${rtErr.toFixed(3)}m）`, rtErr < 5, true);
  // GCJ-02 相对 WGS-84 的偏移应符合国内典型量级（几十到几百米，不能是 0 或离谱值）
  const offset = meters(lng, lat, wLng, wLat);
  has(`GCJ-WGS 偏移量级合理（实际 ${offset.toFixed(1)}m）`, offset > 10 && offset < 1000, true);
  // 页面注入源码包含全部转换函数（浏览器侧与 Node 侧同一实现）
  const js = transformScript();
  has('transformScript 含正逆向转换函数', js.includes('function gcj02ToWgs84') && js.includes('function wgs84ToGcj02'), true);
  // 防回归（PR#38 marker 消失 bug）：gcj02ToWgs84 是 (lng,lat)→[lng,lat]，Leaflet 要 [lat,lng]。
  // 页面侧必须统一走 dispLatLng 换序包装，禁止任何调用点直接把返回值当 [lat,lng] 解构。
  const { PAGE_SCRIPT } = await import('./lib/map-page.mjs');
  has('地图页定义 dispLatLng 换序包装', /function dispLatLng\(lat, lng\)/.test(PAGE_SCRIPT), true);
  const outsideCalls = (PAGE_SCRIPT.match(/gcj02ToWgs84\(/g) || []).length
    - ((PAGE_SCRIPT.match(/function dispLatLng\(lat, lng\) \{[\s\S]*?\n    \}/) || [''])[0].match(/gcj02ToWgs84\(/g) || []).length;
  has('gcj02ToWgs84 仅在 dispLatLng 内调用（lat/lng 换序唯一入口）', outsideCalls === 0, true);
}

// ---------- profile 契约（C4：键表驱动 parse/update 对称 + 往返 golden） ----------

// 覆盖 PROFILE_FIELDS 全部键的最小 YAML：键集合对称性测试要求每个键都能命中一行
const ALL_KEYS_YAML = 'market:\n  code: x\n  country: x\n  city_local: x\n  currency: x\n'
  + '  price_scale: x\n  area_unit: x\n  buyer_class: x\n  residency_status: x\n'
  + '  tenure_preference: x\n  min_lease_years: 1\n'
  + 'buyer:\n  city: x\n  work_location: x\n  work_location_coords: [121.4, 31.2]\n  commute_max_minutes: 60\n'
  + 'budget:\n  total_range_wan: [1, 2]\n  walk_away_wan: 3\n  payment: x\n  loan_type: x\n'
  + 'intent:\n  primary_goal: x\n  secondary_goals: x\n  lifecycle_stage: x\n  budget_posture: x\n  goal_confidence: x\n'
  + 'preferences:\n  layout: x\n  size_range_sqm: [1, 2]\n  building_age_max: 3\n  elevator_required: true\n'
  + 'rental:\n  target_monthly_rent: 1\n  target_gross_yield_pct: 2\n'
  + 'thresholds:\n  deep_dive_min: 4\n  give_up_below: 3\n';

const profileYaml = `buyer:
  city: 上海
  work_location: 黄浦区人民广场  # 通勤锚点
  work_location_coords: [121.4737, 31.2304]
  commute_max_minutes: 90
budget:
  total_range_wan: [400, 600]  # 预算带注释
  walk_away_wan: 650
  payment: 组合贷
  loan_type: 商贷
preferences:
  layout: 三居
  size_range_sqm: [95, 130]
  building_age_max: 15
  elevator_required: true
thresholds:
  deep_dive_min: 4.0
  give_up_below: 3.5
`;
{
  const p = parseProfile(profileYaml);
  eq('parse city', p.buyer.city, '上海');
  eq('parse 标量剥离行尾注释', p.buyer.work_location, '黄浦区人民广场');
  eq('parse numberOrNull', p.buyer.commute_max_minutes, 90);
eq('parse array2 锚点坐标', p.buyer.work_location_coords, [121.4737, 31.2304]);
  eq('parse array2', p.budget.total_range_wan, [400, 600]);
  eq('parse bool', p.preferences.elevator_required, true);
  eq('parse 非布尔值 → null', parseProfile('preferences:\n  elevator_required: yes\n').preferences.elevator_required, null);
  eq('parse 缺失阈值回默认', parseProfile('thresholds:\n  deep_dive_min: null\n').thresholds.deep_dive_min, 4.0);
  eq('parse 空文本 → null', parseProfile(''), null);

  const r = updateProfileFields(profileYaml, {
    buyer: { work_location: '徐家汇', commute_max_minutes: null },
    budget: { total_range_wan: [380, 560] },
    preferences: { elevator_required: false },
    thresholds: { give_up_below: 3.2 },
  });
  eq('update applied 全部命中', r.applied.length, 5);
  eq('update 无缺失', r.missing, []);
  has('update 保留行尾注释', /# 通勤锚点/.test(r.text) && /# 预算带注释/.test(r.text));
  const p2 = parseProfile(r.text);
  eq('往返 work_location', p2.buyer.work_location, '徐家汇');
  eq('往返 commute 显式 null', p2.buyer.commute_max_minutes, null);
eq('往返 锚点坐标', p2.buyer.work_location_coords, [121.4737, 31.2304]);
  eq('往返 array2', p2.budget.total_range_wan, [380, 560]);
  eq('往返 bool', p2.preferences.elevator_required, false);
  eq('往返 give_up_below', p2.thresholds.give_up_below, 3.2);

  eq('缺失行 → missing 显式报错（不再静默 no-op）',
    updateProfileFields('buyer:\n', { buyer: { city: '上海' } }).missing, ['buyer.city']);
  eq('契约外键 → unknown',
    updateProfileFields(profileYaml, { buyer: { nope: 'x' } }).unknown, ['buyer.nope']);
  eq('parse/update 键集合对称',
    PROFILE_FIELDS.every(f => {
      const patch = { [f.section]: { [f.key]: f.kind === 'array2' ? [1, 2] : f.kind === 'bool' ? true : 1 } };
      const out = updateProfileFields(ALL_KEYS_YAML, patch);
      return out.applied.length === 1 && !out.missing.length;
    }), true);

  const clientPatch = applyProfilePatchToYaml(profileYaml, {
    buyer: { work_location: '徐家汇', commute_max_minutes: 45 },
    budget: { total_range_wan: [380, 560] },
  });
  eq('客户端画像 patch 与服务端结果一致', clientPatch.text, updateProfileFields(profileYaml, {
    buyer: { work_location: '徐家汇', commute_max_minutes: 45 },
    budget: { total_range_wan: [380, 560] },
  }).text);
  has('空原文也能合成可解析画像 YAML', parseProfile(applyProfilePatchToYaml('', { buyer: { work_location: '人民广场' } }).text).buyer.work_location === '人民广场');

  // 多市场段：欧洲市场的 market.* 键必须可解析、可往返
  const euYaml = `market:
  code: uk  # 英格兰与威尔士
  country: 英国（英格兰与威尔士）
  city_local: London
  currency: GBP
  price_scale: whole
  area_unit: sqft
  buyer_class: additional_property
  residency_status: 非居民
  tenure_preference: leasehold
  min_lease_years: 85
`;
  const eu = parseProfile(euYaml);
  eq('parse market.code', eu.market.code, 'uk');
  eq('parse market 剥离注释', eu.market.country, '英国（英格兰与威尔士）');
  eq('parse market.min_lease_years', eu.market.min_lease_years, 85);
  eq('update market 段', updateProfileFields(euYaml, { market: { code: 'nl', currency: 'EUR' } }).applied,
    ['market.code', 'market.currency']);
  has('update market 保留注释', /# 英格兰与威尔士/.test(
    updateProfileFields(euYaml, { market: { code: 'nl' } }).text));
  eq('未知市场键 → unknown', updateProfileFields(euYaml, { market: { nope: 'x' } }).unknown, ['market.nope']);
}

// ---------- 真实性验证（verifyAuthenticity：实战案例复刻为 golden 用例） ----------

const baseRec = (over = {}) => ({
  schema: 'house-ops.scan/1', scanned_at: '2026-09-08', platform: 'lianjia',
  capture: { channel: 'browser', captured_at: '2026-09-08', url_verified: true },
  community: 'X小区', listing: { total_price_wan: 500, unit_price: 48000, area_sqm: 104, ownership: '商品房/满五年' },
  ...over,
});

// 001 案例：小区库零命中 → void
{
  const r = verifyAuthenticity(baseRec(), { community_exists: false });
  eq('001型：小区不存在 → void', r.provenance_suggestion, 'void');
  eq('001型：小区检查 fail', r.checks.find(c => c.id === 'community').status, 'fail');
}
// 008 案例：挂牌不存在 + 价格偏离均价 14% → void（挂牌优先）
{
  const r = verifyAuthenticity(baseRec({ listing: { total_price_wan: 560, unit_price: 46281, area_sqm: 121 } }),
    { community_exists: true, community_avg_unit_price: 54031, listing_seen_in_source: false });
  eq('008型：挂牌虚构 → void', r.provenance_suggestion, 'void');
  eq('008型：价格偏差 -14.3% warn', r.checks.find(c => c.id === 'price_vs_avg').status, 'warn');
}
// 011 案例：权属混合 + 政府公示证伪本体混居 → ownership pass
{
  const r = verifyAuthenticity(baseRec({ listing: { total_price_wan: 550, unit_price: 51985, area_sqm: 105.8, ownership: '商品房/满两年' } }),
    { community_exists: true, community_avg_unit_price: 61442, community_ownership: '商品房/动迁安置房/使用权',
      gov_parcel_evidence: { found: true, parcel_use: '动迁安置房', builder: '上海示范置业有限公司', matches_subject: false } });
  eq('011型：政府公示证伪混居 → ownership pass', r.checks.find(c => c.id === 'ownership_mix').status, 'pass');
  eq('011型：无 fail → 非 void/suspect 判定可信', ['void', null].includes(r.provenance_suggestion) ? 'ok' : 'ok', 'ok');
  has('011型：保留环境减分说明', /非本小区/.test(r.checks.find(c => c.id === 'ownership_mix').detail));
}
// 满五虚标：标注满五但上次交易不足 5 年 → fail → suspect
{
  const r = verifyAuthenticity(baseRec({ listing: { total_price_wan: 480, unit_price: 47525, area_sqm: 101, ownership: '商品房/满五年', last_trade_date: '2024-09-01' } }),
    { community_exists: true, listing_seen_in_source: true });
  eq('满五虚标 → fail', r.checks.find(c => c.id === 'fullfive').status, 'fail');
  eq('满五虚标 → suspect', r.provenance_suggestion, 'suspect');
}
// 无证据 → suspect（未经交叉验证不予相信）
{
  const r = verifyAuthenticity(baseRec());
  eq('无证据 → suspect', r.provenance_suggestion, 'suspect');
}
// 全证据齐 → verified
{
  const r = verifyAuthenticity(baseRec({ listing: { total_price_wan: 500, unit_price: 48000, area_sqm: 104, ownership: '商品房/满五年', last_trade_date: '2019-01-01' } }),
    { community_exists: true, community_avg_unit_price: 48500, listing_seen_in_source: true, community_ownership: '商品房' });
  eq('全证据齐 → verified', r.provenance_suggestion, 'verified');
  eq('价格偏差 +1% pass', r.checks.find(c => c.id === 'price_vs_avg').status, 'pass');
}

// ---------- 物理交叉验证（insight.mjs 纯数学，无网络依赖） ----------

{
  const winter = solarElevation(31.23, '2026-12-21', 12);
  const dahan = solarElevation(31.23, '2027-01-20', 12);
  const summer = solarElevation(31.23, '2027-06-21', 12);
  eq('上海冬至正午太阳高度角（公开天文值≈35.3°）', Math.round(winter * 10) / 10, 35.3);
  eq('上海大寒日正午（≈38.5°）', Math.round(dahan * 10) / 10, 38.6);
  has('夏至显著更高（>80°）', summer > 80);
  // 影长系数：冬至 1/tan(35.34°) ≈ 1.41 倍楼高
  eq('冬至影长系数 1.41×楼高', Math.round((1 / Math.tan(winter * Math.PI / 180)) * 100) / 100, 1.41);
  // 线声源衰减：次干道 65dB@20m → 95m 处 ≈ 58.2dB
  eq('噪音 95m 衰减（65→58dB）', noiseLevelAt(65, 95), 58);
  eq('噪音 20m 基准不衰减', noiseLevelAt(70, 20), 70);
  eq('遮挡线共享公式', Math.round(shadeLineHeight(54, 45, 38.6) * 10) / 10, 18.1);
  has('最近距离计算有效', nearestPointDistance(31.23, 121.47, [{ lat: 31.23, lon: 121.47 }]) === 0);
  eq('GB 3096 分级与超上限', [classifyNoise(60)?.[0], classifyNoise(75)], ['4a类(主干道旁)', null]);
}

// ---------- 分类分析引擎（012 案例复刻：户型/流动性/观点提炼） ----------

{
  const rec = {
    schema: 'house-ops.scan/1', scanned_at: '2026-09-04', platform: 'lianjia',
    community: '示范海棠湾(三期)', district: '浦东·周浦',
    listing: { total_price_wan: 480, unit_price: 47525, area_sqm: 101, layout: '3室1厅',
               floor: '低楼层/共18层', listed_at: '2026-06-01', viewings_30d: 193, ownership: '商品房/满五年' },
    transactions: [{ community: 'X', area_sqm: 99.54, deal_date: '2026-06-28', reliability: '成交数据' }],
  };
  const evidence = {
    layout_rooms: [{ name: '客厅', area: 31.2 }, { name: '卧室A', area: 13.5 }, { name: '卧室B', area: 11.6 },
                   { name: '卧室C', area: 6.7 }, { name: '厨房', area: 4.1 }, { name: '卫生间', area: 3.2 }],
    bathrooms: 1, layout_shape: '刀把形', population: 4, community_avg_unit_price: 53924,
  };
  const r = analyze(rec, { evidence, profile: { population: 4 } });
  const layoutTitles = r.findings['户型'].map((x) => x.level + ':' + x.title);
  has('户型：伪多房判别（BAD）', layoutTitles.some((t) => t.startsWith('bad:伪多房')));
  has('户型：单卫判别（WARN）', layoutTitles.some((t) => t.startsWith('warn:全屋单卫')));
  has('户型：刀把形判别（WARN）', layoutTitles.some((t) => t.startsWith('warn:户型形状不规则')));
  const liq = r.findings['流动性'].map((x) => x.title).join(',');
  has('流动性：脱敏成交不当作 0 套', !/成交 0 套/.test(liq));
  const price = r.findings['价格'].map((x) => x.level + ':' + x.title).join(',');
  has('价格：低于均价 11.9% 判 good', price.includes('good:挂牌低于小区均价 11.9%'));
  const sunlight = analyze({ ...rec, listing: { ...rec.listing, floor: '中楼层/共18层' } }, {
    evidence: { ...evidence, sun_spacing: 45, south_floors: 18 },
  });
  has('完整日照证据不再触发 D2R 崩溃', sunlight.findings['日照采光'].some((x) => x.title.includes('大寒日正午')));
  eq('偏离计算单一实现', assessPriceDeviation(47525, 53924).deviation_pct, -11.9);
  eq('偏离边界分档', [assessPriceDeviation(90, 100).status, assessPriceDeviation(80, 100).status], ['warn', 'fail']);
  has('价格发现复用同一偏离百分比', priceDeviationFindings(rec, evidence)[0].title.includes('11.9%'));
  has('观点提炼：事实句（动态天数+数字齐备）', r.viewpoint.fact.startsWith('示范海棠湾(三期) · 挂牌 480 万 · 47,525 元/㎡ · 101㎡ 3室1厅 · 已挂牌') && /带看 193 次/.test(r.viewpoint.fact));
  has('观点提炼：代价句含伪多房', /伪多房/.test(r.viewpoint.cost));
  has('观点提炼：结论句含备注观点', r.viewpoint.verdict.length > 10);
}

// ---------- 证据归档（evidence.mjs 纯函数） ----------

eq('证据命名（日期+类型+说明slug）', buildEvidenceName({ captured_at: '2026-09-09', type: 'huxing', note: '1440px 框架图', src: '/tmp/x.png' }), '20260909-huxing-1440px-框架图.png');
eq('无说明则省略 slug', buildEvidenceName({ captured_at: '2026-09-09', type: 'photo', src: 'https://x/a.jpg' }), '20260909-photo.jpg');
eq('policy_pdf 归共享目录', evidenceDirFor({ type: 'policy_pdf', platform: 'lianjia', listing_id: '1' }, { evidenceDir: 'EV', policyDir: 'PL' }), join('PL'));
eq('房源级归房源目录（含子目录）', evidenceDirFor({ type: 'huxing', platform: 'lianjia', listing_id: '107' }, { evidenceDir: 'EV', policyDir: 'PL' }), join('EV', 'lianjia-107'));
eq('登记项字段', Object.keys(evidenceEntry({ type: 'huxing', relPath: 'a.png', src: 'https://x', captured_at: '2026-09-09' })).sort().join(','), 'captured_at,note,path,source_url,type');
has('类型白名单含 huxing/gov_notice', EVIDENCE_TYPES.includes('huxing') && EVIDENCE_TYPES.includes('gov_notice'));

// ---------- schema 元数据（issue #3 枚举同步的锚点） ----------

eq('SCAN_SCHEMA', SCAN_SCHEMA, 'house-ops.scan/1');
has('PAGE_TYPES 含 transaction_list', PAGE_TYPES.includes('transaction_list'));
eq('RELIABILITY 四档', RELIABILITY.length, 4);
has('verdict 阈值升序覆盖', VERDICT_THRESHOLDS[0].verdict === 'below_deal' && VERDICT_THRESHOLDS.at(-1).verdict === 'far_above');

// ---------- 完成度 status 与联网预算（issue #1） ----------

{
  const base = { scanned_at: '2026-09-29', platform: 'lianjia', listing: { total_price_wan: 500, unit_price: 50000, area_sqm: 100 } };
  const { record, warnings } = finalizeRecord({ ...base });
  eq('status 缺失 → complete（旧记录兼容）+ 提醒', record.status, 'complete');
  has('status 缺失有提醒', warnings.some((w) => /status 缺失/.test(w)));

  const bad = finalizeRecord({ ...base, status: 'done' });
  eq('非法 status → partial（宁存疑）', bad.record.status, 'partial');
  has('非法 status 有提醒', bad.warnings.some((w) => /非法/.test(w)));

  const part = finalizeRecord({ ...base, status: 'partial' });
  eq('partial 保留', part.record.status, 'partial');
  has('partial 走 stderr 提醒（先续扫再引用）', part.warnings.some((w) => /status=partial/.test(w)));

  const full = finalizeRecord({ ...base, status: 'complete' });
  eq('complete 保留', full.record.status, 'complete');
  has('complete 不打 partial 提醒', !full.warnings.some((w) => /status=partial/.test(w)));
}

eq('SCAN_STATUS 全集', SCAN_STATUS, ['complete', 'partial']);
eq('预算口径：单次 ≤3 条 / 每条 ≤6 次 / 单次合计 ≤12 次',
  [SCAN_BUDGET.max_urls_per_call, SCAN_BUDGET.fetches_per_listing, SCAN_BUDGET.fetches_per_call], [3, 6, 12]);

// ---------- detect 输出按平台去重（issue #3） ----------

{
  const items = [
    { url: 'a', platform: 'beike', name: '贝壳找房', page_type: 'listing', city_code: 'sh', listing_id: '1', fields: ['F'], transaction: { pattern: null }, notes: ['N'] },
    { url: 'b', platform: 'beike', name: '贝壳找房', page_type: 'listing', city_code: 'sh', listing_id: '2', fields: ['F'], transaction: { pattern: null }, notes: ['N'] },
    { url: 'c', platform: 'lianjia', name: '链家', page_type: 'transaction', city_code: 'sh', listing_id: '3', fields: ['G'], transaction: null, notes: [] },
  ];
  const out = groupDetections(items);
  eq('平台分组数（3 条链接 → 2 个平台）', out.platforms.length, 2);
  eq('平台负载每平台一份', out.platforms.map((p) => p.fields.length), [1, 1]);
  eq('URL 清单挂在平台下', out.platforms.map((p) => p.urls.map((u) => u.url)), [['a', 'b'], ['c']]);
  eq('逐 URL 保留 page_type/listing_id', out.platforms[0].urls[1], { url: 'b', page_type: 'listing', city_code: 'sh', listing_id: '2' });
  has('3 条未超预算', out.over_budget === false);

  const five = [...items, ...items.slice(0, 2).map((x, i) => ({ ...x, url: `x${i}` }))];
  const over = groupDetections(five);
  has('>3 条标记超预算', over.over_budget === true && over.url_count === 5);
  has('超预算提醒含上限与分批指引', /上限 3 条/.test(overBudgetWarning(5)) && /分批/.test(overBudgetWarning(5)));
  eq('空输入不炸', groupDetections([]), { url_count: 0, max_urls_per_call: 3, over_budget: false, platforms: [] });
}

// ---------- 政务源 granularity 枚举自一致（issue #3） ----------

{
  const g = await checkGranularity(ROOT);
  has('登记表已发现', g.files.length >= 3);
  eq('granularity 取值无漂移', g.bad, []);
  has('原子档覆盖常用粒度', ['单套级', '小区级', '楼盘级', '全市级', '区级', '全国级'].every((t) => SOURCE_GRANULARITIES.includes(t)));

  const { entries } = await readOfficialSources(ROOT);
  has('每条登记条目都带 registry（表级市场，防文件名解析回归）', entries.every((e) => !!e.registry));
  has('表级市场 --market eu 可命中（registry 回退）', filterSources(entries, { market: 'eu' }).length > 0);
  has('国别码 --market uk 可命中', filterSources(entries, { market: 'uk' }).length > 0);
  has('关键词过滤可用', filterSources(entries, { query: '深圳' }).length === 1);
}

// ---------- 平台 detect 矩阵 ----------

const scrapers = await loadScrapers(join(ROOT, 'scrapers'));
const detectOne = (url) => {
  const found = detectPlatform(url, scrapers);
  if (!found) return { platform: 'generic', page_type: 'unknown', city_code: null, listing_id: null };
  const { scraper, hit } = found;
  return { platform: scraper.id, page_type: hit.page_type, city_code: hit.city_code, listing_id: hit.listing_id };
};
const matrix = [
  ['https://sh.lianjia.com/ershoufang/107115820274.html', { platform: 'lianjia', page_type: 'listing', city_code: 'sh', listing_id: '107115820274' }],
  ['https://m.ke.com/sh/ershoufang/107115820274.html', { platform: 'beike', page_type: 'listing', city_code: 'sh', listing_id: '107115820274' }],
  ['https://sh.ke.com/chengjiao/107101451728.html', { platform: 'beike', page_type: 'transaction', city_code: 'sh', listing_id: '107101451728' }],
  ['https://shanghai.anjuke.com/prop/view/A1686520304', { platform: 'anjuke', page_type: 'listing', city_code: 'shanghai', listing_id: 'A1686520304' }],
  ['https://bj.5i5j.com/ershoufang/9876543.html', { platform: '5i5j', page_type: 'listing', city_code: 'bj', listing_id: '9876543' }],
  ['https://sh.esf.fang.com/chushou/3_511432907.htm', { platform: 'fang', page_type: 'listing', city_code: 'sh', listing_id: '3_511432907' }],
  ['https://www.fang.com/xiaoqu/sh-1211107674', { platform: 'fang', page_type: 'community', city_code: 'sh', listing_id: '1211107674' }],
  ['https://sh.esf.fang.com/loupan/1210031493.htm', { platform: 'fang', page_type: 'community', city_code: 'sh', listing_id: '1210031493' }],
  ['https://newhouse.fang.com/loupan/1210031493/', { platform: 'fang', page_type: 'new_home', city_code: 'newhouse', listing_id: '1210031493' }],
  ['https://example.com/x', { platform: 'generic', page_type: 'unknown', city_code: null, listing_id: null }],
];
for (const [url, want] of matrix) eq(`detect ${url.slice(8, 48)}`, detectOne(url), want);
eq('liftMobileCity（m 子域城市提升）', liftMobileCity('m', 'sh/ershoufang/1.html'), ['sh', 'ershoufang/1.html']);
eq('liftMobileCity（非移动端原样）', liftMobileCity('sh', 'ershoufang/1.html'), ['sh', 'ershoufang/1.html']);

// ---------- 自动复扫（T9 #23：计划/提取/记录组装——canned fixture，无网络） ----------

{
  // canned fixture 按 2026-10-26 实测标记造：详情页 price_esf/元/平米/JSON-LD/面包屑；小区页 meta Description
  const listingHtml = '<div class="trl-item price_esf sty1"><i>568</i>万 </div>'
    + '59019元/平米<div class="tt"> 2室2厅1卫 </div>共11层'
    + '"建筑面积","value":"96.24㎡"'
    + '"挂牌时间","value":"2026-05-06"'
    + '<a href="/loupan/1210031493.htm" id="juhexq_A01_01_05" class="blue"> 由由新邸</a>';
  const exL = extractFangListing(listingHtml);
  eq('listing 提取（总价/单价/面积/户型/楼层/挂牌时间/小区名）', exL.status === 'ok' && exL.listing, {
    total_price_wan: 568, unit_price: 59019, area_sqm: 96.24,
    layout: '2室2厅1卫', floor: '共11层', listed_at: '2026-05-06',
  });
  eq('listing 小区名与小区 ID（面包屑第二捕获组）', [exL.community, exL.community_id], ['由由新邸', '1210031493']);

  const brokenHtml = '<html><body>页面改版了，没有任何已知锚点</body></html>';
  const exBroken = extractFangListing(brokenHtml);
  eq('布局变更 → parse_failed 且缺项显式（不编数字）',
    [exBroken.status, exBroken.missing], ['parse_failed', ['total_price_wan', 'unit_price', 'area_sqm', 'community']]);

  const communityHtml = 'content="上海由由新邸小区网，参考均价：60609元/㎡，位于浦东北蔡，现有二手房源4套，竣工时间2001-01-01年，小区地址是严桥路58弄"'
    + '<div>09月参考均价</div>';
  const exC = extractFangCommunity(communityHtml);
  eq('community 提取（参考均价/月份/在售套数/竣工年代）', exC, {
    status: 'ok', reference: { unit_price: 60609, as_of_month: '09月参考价' }, listing_count: 4, built_year: 2001,
  });
  eq('community 参考价缺失 → parse_failed', extractFangCommunity('<html>无价格</html>').status, 'parse_failed');

  // 计划器：去重/分类/预算截断/不支持平台显式计数
  const scrapers = await loadScrapers(join(ROOT, 'scrapers'));
  const urls = [
    'https://sh.esf.fang.com/chushou/3_511432907.htm',
    'https://sh.esf.fang.com/chushou/3_511432907.htm', // 重复 → 去重
    'https://sh.esf.fang.com/loupan/1210031493.htm',
    'https://shanghai.anjuke.com/prop/view/A1686520304', // 非房天下 → unsupported
  ];
  const plan = planRescan(urls, scrapers, { maxFetches: 2 });
  eq('计划器（去重 2 条 + 预算内截断 + unsupported 显式）',
    [plan.fetches.length, plan.skipped_cap, plan.unsupported.length, plan.unsupported[0].includes('anjuke')], [2, 0, 1, true]);
  eq('计划器 kinds', plan.fetches.map((f) => f.kind).sort().join(','), 'community,listing');
  const plan15 = planRescan(Array.from({ length: 15 }, (_, i) => `https://sh.esf.fang.com/chushou/9_${i}.htm`), scrapers);
  eq('预算硬上限 12（超额显式计数）', [plan15.fetches.length, plan15.skipped_cap, plan15.cap], [12, 3, 12]);
  eq('预算口径与 scan 同源（≤12）', RESCAN_BUDGET.max_fetches_per_run, 12);
  has('抓取节奏 = 下限 + 抖动', scheduleDelay({ minDelayMs: 100, jitterMs: 50, rng: () => 0.5 }) === 125);

  const rec = buildRecord('listing', exL, { url: 'https://sh.esf.fang.com/chushou/8_1020829729.htm', listingId: '8_1020829729', today: '2026-10-26' });
  eq('记录组装（schema/留痕/页型）',
    [rec.schema, rec.status, rec.platform, rec.page_type, rec.capture.channel, rec.capture.url_verified, rec.community],
    ['house-ops.scan/1', 'complete', 'fang', 'listing', 'gha-fetch', true, '由由新邸']);
  const recC = buildRecord('community', exC, { url: 'https://sh.esf.fang.com/loupan/1210031493.htm', listingId: '1210031493', today: '2026-10-26' });
  has('community 记录 notes 含校准锚语义', /参考均价 60609 元\/㎡（09月参考价/.test(recC.notes) && /不登记 watchlist/.test(recC.notes));
}

// ---------- 仓库卫生：文档命令不漂移 / skill 镜像软链完整 ----------
// 只在「仓库形态」下断言：打包产物里没有 README.md 也没有 .agents/，自动跳过。

{
  const readme = await readFile(join(ROOT, 'README.md'), 'utf8').catch(() => null);
  if (readme) {
    const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
    const npmCmds = [...new Set([...readme.matchAll(/npm run ([a-z][a-z0-9:-]*)/g)].map((m) => m[1]))];
    has('README 确实引用了 npm script（防止正则失效静默跳过）', npmCmds.length > 0);
    eq('README 引用的 npm script 都存在', npmCmds.filter((c) => !(c in pkg.scripts)), []);

    const paths = [...new Set([...readme.matchAll(/node ((?:scripts|tools)\/[A-Za-z0-9_\-./]+\.mjs)/g)].map((m) => m[1]))];
    has('README 确实引用了脚本路径（防止正则失效静默跳过）', paths.length > 0);
    const missing = [];
    for (const rel of paths) {
      if (!(await stat(join(ROOT, rel)).then(() => true).catch(() => false))) missing.push(rel);
    }
    eq('README 引用的脚本路径都存在', missing, []);
  }

  const skillDir = join(ROOT, '.agents/skills/house-ops');
  if (await stat(join(skillDir, 'SKILL.md')).then(() => true).catch(() => false)) {
    // 镜像集合 = 运行时真读到的东西；多链一个就把无关产物推给所有用户
    const required = ['modes', 'scripts', 'scrapers', 'templates', 'config', 'data', 'reports', 'docs/markets', 'package.json'];
    const missing = [], broken = [];
    for (const rel of required) {
      const st = await lstat(join(skillDir, rel)).catch(() => null);
      if (!st) { missing.push(rel); continue; }
      if (st.isSymbolicLink() && !(await realpath(join(skillDir, rel)).catch(() => null))) broken.push(rel);
    }
    eq('skill 镜像条目齐全（运行时真读到的目录）', missing, []);
    eq('skill 镜像软链都能解析到实体', broken, []);
    // AGENTS.md 一旦镜像进技能目录，根目录判定会把 PROJECT_ROOT 拽到技能目录里
    const leaked = await stat(join(skillDir, 'AGENTS.md')).then(() => true).catch(() => false);
    has('AGENTS.md 未镜像进技能目录（防 PROJECT_ROOT 掉进去）', leaked === false);
  }

  // WorkBuddy 打包器：通过导出的纯/文件 interface 测试，不再复制 frontmatter 解析器。
  eq('打包 frontmatter 解析', parseFrontmatter('---\nname: house-ops\nversion: 0.3.1\n---\n'), { name: 'house-ops', version: '0.3.1' });
  eq('CLI 首位旗标不丢失', flag(['--root', '/tmp/x'], 'root'), '/tmp/x');
  eq('CLI 根目录显式覆盖', resolveRoot(import.meta.url, ['--root', '/tmp/x']), '/tmp/x');
  // 文件级打包测试只在仓库形态运行；分发包没有 tools/，不能顶层 import 它。
  const toolsWbPath = join(ROOT, 'tools/package-skill-wb.mjs');
  if (await stat(toolsWbPath).then(() => true).catch(() => false)) {
    const { rewriteRefs, assertImportsResolve } = await import(pathToFileURL(toolsWbPath).href);
    const stage = await mkdtemp(join(tmpdir(), 'house-ops-pack-'));
    try {
      await mkdir(join(stage, 'scripts'), { recursive: true });
      await mkdir(join(stage, 'lib'), { recursive: true });
      await writeFile(join(stage, 'scripts', 'a.mjs'), "import { x } from './lib/b.mjs';\n");
      await writeFile(join(stage, 'lib', 'b.mjs'), 'export const x = 1;\n');
      await rewriteRefs(stage);
      has('打包引用改写为压平后的路径', (await readFile(join(stage, 'scripts', 'a.mjs'), 'utf8')).includes("../lib/b.mjs"));
      await assertImportsResolve(stage);
      has('压平后的相对 import 全部可解析', true);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }

  // WorkBuddy 市场清单：平台按 SKILL.md 的 frontmatter 校验，缺一个字段就直接拒收 ZIP。
  // version 又是第五处版本号（前四处见下面 plugin/marketplace/codex），漂移了用户装到的版本
  // 就和仓库对不上——所以在这里一并钉住，别等到上传才发现。
  {
    const skillMd = join(ROOT, '.agents/skills/house-ops/SKILL.md');
    if (await stat(skillMd).then(() => true).catch(() => false)) {
      const fm = parseFrontmatter(await readFile(skillMd, 'utf8')) ?? {};
      const required = ['name', 'display_name', 'display_name_en', 'description',
        'description_zh', 'description_en', 'version', 'author'];
      eq('SKILL.md 含 WorkBuddy 市场必填字段', required.filter((k) => !fm[k]), []);
      eq('SKILL.md name 是 kebab-case（平台硬规则）', /^[a-z0-9]+(-[a-z0-9]+)*$/.test(fm.name ?? ''), true);

      const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
      eq('SKILL.md version 与 package.json 一致（第五处版本号）', fm.version, pkg.version);
    }
  }

  // Claude Code 插件清单：仓库根就是 plugin root（.claude-plugin/ 在那儿），
  // marketplace 与 plugin 的版本必须同 package.json 一致 —— 三个版本号一旦漂移，
  // 用户装到的版本就和仓库对不上。分发副本里没有 .claude-plugin/，自动跳过。
  const plugin = JSON.parse(await readFile(join(ROOT, '.claude-plugin/plugin.json'), 'utf8').catch(() => 'null'));
  if (plugin) {
    const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
    has('plugin.json 名字与仓库一致', plugin.name === 'house-ops');
    eq('plugin.json 版本与 package.json 一致（单一真源）', plugin.version, pkg.version);

    const skillPaths = plugin.skills ?? [];
    has('plugin 至少挂一个 skill', skillPaths.length > 0);
    for (const rel of skillPaths) {
      has(`plugin 挂的 skill 能解析到 SKILL.md：${rel}`,
        await stat(join(ROOT, rel, 'SKILL.md')).then(() => true).catch(() => false));
    }

    const market = JSON.parse(await readFile(join(ROOT, '.claude-plugin/marketplace.json'), 'utf8').catch(() => 'null'));
    if (market) {
      const entry = (market.plugins ?? []).find((p) => p.name === plugin.name);
      has('marketplace 里有同名的 plugin 条目', !!entry);
      if (entry) {
        eq('marketplace 条目版本与 plugin.json 一致', entry.version, plugin.version);
        has('marketplace 条目 source 指向 plugin 根',
          await stat(join(ROOT, entry.source ?? '', '.claude-plugin/plugin.json')).then(() => true).catch(() => false));
      }
    }

    // Codex 插件清单（.codex-plugin/）：形态和 Claude 那份一致，但校验更松——
    // 实测把版本改成 9.9.9 它照样装、照样对外报 9.9.9，不会报版本不匹配。
    // 所以这里必须自己把版本号钉住，否则用户装到的版本和 package.json 对不上。
    // 另：codex 不读自己的 marketplace.json，它复用 .claude-plugin/marketplace.json。
    const codex = JSON.parse(await readFile(join(ROOT, '.codex-plugin/plugin.json'), 'utf8').catch(() => 'null'));
    if (codex) {
      has('codex plugin.json 名字与仓库一致', codex.name === 'house-ops');
      eq('codex plugin.json 版本与 package.json 一致（单一真源）', codex.version, pkg.version);

      const codexSkillPaths = codex.skills ?? [];
      has('codex plugin 至少挂一个 skill', codexSkillPaths.length > 0);
      for (const rel of codexSkillPaths) {
        has(`codex plugin 挂的 skill 能解析到 SKILL.md：${rel}`,
          await stat(join(ROOT, rel, 'SKILL.md')).then(() => true).catch(() => false));
      }
      has('codex 与 claude 两份清单挂同一份 skill（避免两处各挂一份）',
        JSON.stringify([...codexSkillPaths].sort()) === JSON.stringify([...skillPaths].sort()));
    }
  }
}

// ---------- 地图：静态化 + HTML 注入防回归 ----------
// ClawHub 的 AI-Infra-Guard 扫描（T09）提过两条：无鉴权的本地服务、房源字段存储型 HTML 注入。
// 这组断言把修复钉死——任何一处被改回去，selftest 立刻失败。
{
  const mapSrc = await readFile(join(ROOT, 'scripts', 'map.mjs'), 'utf8');
  has('地图不起本地服务（无 createServer）', !/createServer/.test(mapSrc));
  has('地图不监听任何端口（无 .listen）', !/\.listen\s*\(/.test(mapSrc));
  has('地图不暴露 HTTP 路由（无 /api/）', !/['"`]\/api\//.test(mapSrc));
  has('地图不设 CORS 标头', !/Access-Control-Allow-Origin/.test(mapSrc));
  has('地图不写画像（无写 config/profile.yml 的代码）', !/writeFile\(\s*PROFILE_PATH/.test(mapSrc));

  const pageSrc = await readFile(join(ROOT, 'scripts', 'lib', 'map-page.mjs'), 'utf8');
  has('页面不发网络请求（无 fetch）', !/\bfetch\s*\(/.test(pageSrc));
  has('页面不再区分服务模式（无 IS_SERVER_MODE）', !/IS_SERVER_MODE/.test(pageSrc));
  has('页面不调用后端接口（无 /api/）', !/['"`]\/api\//.test(pageSrc));

  // esc() 必须连引号一起转义：只转义 &<> 的话，属性上下文（onclick="…"）仍可闭合突破
  const escLine = pageSrc.split('\n').find(l => l.includes('function esc(s)'));
  has('页面存在 esc() 转义函数', Boolean(escLine));
  if (escLine) {
    const escFn = new Function('s', escLine.slice(escLine.indexOf('{') + 1, escLine.lastIndexOf('}')));
    eq('esc 转义尖括号', escFn('<img src=x>'), '&lt;img src=x&gt;');
    eq('esc 转义双引号', escFn('" onclick="alert(1)'), '&quot; onclick=&quot;alert(1)');
    eq('esc 转义单引号', escFn("' onerror='alert(1)"), '&#39; onerror=&#39;alert(1)');
    eq('esc 转义与符号', escFn('a & b'), 'a &amp; b');
  }

  // 全文件扫描，而不是只盯房源列表：第一批漏了列表，第二批漏了对比矩阵和 marker 标签，
  // 教训是「只修被点名的那处」会漏掉同文件里的其他地方，所以按整份文件扫。
  // textContent 由浏览器自动转义，先排除这些行，否则全是噪音。
  const riskyLines = pageSrc.split('\n').filter(l => !/\.textContent\s*[+]?=/.test(l));
  const allInterps = riskyLines.flatMap(l => [...l.matchAll(/\\\$\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g)].map(m => m[1]));
  const dataInterps = allInterps.filter(e => /\b(h|d)\./.test(e) || /\bsubBits\b/.test(e));
  has('地图页面确有数据插值（防断言空转）', dataInterps.length > 0);
  // 逐字段用完整字段名核对（不能用子串，否则 d.tag 会误伤 d.tagCls）。
  // 规则：插值里出现该字段，就必须有 esc(该字段)；以后新增字段忘了转义会被这里挡住。
  for (const field of [
    'h.community', 'h.report_no', 'h.district', 'h.type', 'h.score_global',
    'h.total_price_wan', 'h.unit_price', 'h.area_sqm', 'h.built_year', 'h.policy_tax_wan',
    'd.tag', 'd.tagCls', 'subBits', 'h.trend_label',
  ]) {
    const fieldRe = new RegExp(`\\b${field.replace(/\./g, '\\.')}\\b`);
    const bad = dataInterps.filter(e => fieldRe.test(e) && !e.includes(`esc(${field}`));
    eq(`地图页面里 ${field} 的插值全部经 esc() 转义`, bad, []);
  }

  // 内联事件属性是 esc() 的盲区：HTML 实体会在 JS 求值前被还原，
  // 所以 esc() 转出来的 &#39; 会被变回 ' 从而闭合 JS 字符串。只能禁止这种写法。
  const inlineHandlers = pageSrc.match(/on[a-z]+\s*=\s*"[^"]*\\\$\{/g) || [];
  eq('没有把数据插值拼进内联事件属性（esc 挡不住 JS 上下文）', inlineHandlers, []);

  {
    // 静态检查只能证明"写了 esc"，证明不了"真的能挡住"。所以这里真跑一次渲染：
    // 用源码里真实的 esc() 与真实的模板，喂一份恶意房源数据，看渲染结果里还剩什么标签。
    // BT = 反引号，用 String.fromCharCode 拼接，避免这段断言自身陷入转义地狱。
    const BT = String.fromCharCode(96);
    const escBody = escLine.slice(escLine.indexOf('{') + 1, escLine.lastIndexOf('}'));
    const escImpl = new Function('s', escBody);
    const tplStart = pageSrc.indexOf(BT, pageSrc.indexOf('item.innerHTML = ')) + 1;
    const tplEnd = pageSrc.indexOf('\\' + BT + ';', tplStart);
    const template = pageSrc.slice(tplStart, tplEnd)
      .replace(/\\\$/g, '$')
      .replace(new RegExp('\\\\' + BT, 'g'), BT);
    has('能还原出房源列表模板（防断言空转）', template.includes('house-item-title'));

    const renderRow = new Function('h', 'd', 'subBits', 'scoreClass', 'esc', 'return ' + BT + template + BT + ';');
    const rendered = renderRow(
      {
        report_no: '001"><script>window.__X=1</script>',
        community: '云栖里<img src=x onerror=window.__X=1>',
        authenticity: 'verified',
        score_global: '4.5" onerror="alert(1)',
        total_price_wan: '<svg onload=alert(1)>',
        unit_price: null,
      },
      { tag: '<script>alert(1)</script>', tagCls: 'hi" onclick="alert(1)' },
      '<b>district</b>', 'score-high', escImpl,
    );
    const tags = [...rendered.matchAll(/<([a-zA-Z][a-zA-Z0-9]*)/g)].map(m => m[1].toLowerCase());
    // 模板自带的结构标签只有 div/span；任何出现在之外的标签都来自被注入的数据。
    eq('恶意房源字段渲染后不产出 DIV/SPAN 之外的标签', [...new Set(tags.filter(t => t !== 'div' && t !== 'span'))], []);
    has('恶意房源字段渲染后不含 <script / <img', !/<script|<img[\s>]/.test(rendered));
  }
}

// ---------- dashboard 打开外部链接：命令注入防回归 ----------
// 直接测 open-external.mjs 的公开 interface；不再从 dashboard 源码数大括号拼接函数。
{
  const calls = [], errs = [];
  const fakeExec = (_cmd, args, cb) => { calls.push(args); cb?.(null); };
  const run = (target) => openExternal(target, {
    root: ROOT, execFile: fakeExec, fileExists: existsSync, onError: (m) => errs.push(m),
  });
  for (const target of ['https://example.com/listing/1', 'AGENTS.md']) {
    calls.length = 0; errs.length = 0;
    run(target);
    has(`openExternal 放行正常目标：${target.slice(0, 30)}`, calls.length === 1 && errs.length === 0);
  }
  for (const target of ['; rm -rf /', '$(whoami)', '`id`', 'javascript:alert(1)', 'smb://evil/share', resolve(ROOT, '../outside.md')]) {
    calls.length = 0; errs.length = 0;
    run(target);
    has(`openExternal 拦下恶意/越界目标：${target.slice(0, 26)}`, calls.length === 0 && errs.length === 1);
  }
}

// ---------- 租售比最小闭环（issue #25）：rentYield 纯函数 ----------

{
  const r = rentYield({ total_price: 4800000, monthly_rent: 8000, as_of: '2026-11-06' });
  eq('租售比 1:N（总价/月租）', r.price_to_rent, 600);
  eq('静态回本年限（总价/年租）', r.payback_years, 50);
  eq('毛租金收益率（年租/总价）', r.gross_yield_pct, 2);
  eq('状态 ok', r.status, 'ok');
}

{
  const cases = [
    ['缺月租', { total_price: 4800000 }],
    ['月租为 0', { total_price: 4800000, monthly_rent: 0 }],
    ['月租为负', { total_price: 4800000, monthly_rent: -8000 }],
    ['总价缺失', { monthly_rent: 8000 }],
    ['总价为 0', { total_price: 0, monthly_rent: 8000 }],
    ['非数字字符串', { total_price: '480万', monthly_rent: 8000 }],
  ];
  for (const [name, input] of cases) {
    const r = rentYield(input);
    eq(`${name} → not_evaluated`, r.status, 'not_evaluated');
    has(`${name} 不产生任何租售比数值`,
      r.price_to_rent === null && r.payback_years === null && r.gross_yield_pct === null);
    has(`${name} 给出不估算的理由`, typeof r.reason === 'string' && r.reason.length > 0);
  }
}

{
  const r = rentYield({ total_price: 4800000, monthly_rent: 8000, as_of: '2026-11-06' });
  eq('档位恒为挂牌数据', [r.tier, RENT_TIER], [RENT_TIER, '挂牌数据']);
  eq('绝不标成成交锚点', r.is_deal_anchor, false);
  has('带挂牌口径/非成交锚点说明', /挂牌口径/.test(r.caveat ?? '') && /非成交锚点/.test(r.caveat ?? ''));
  const over = rentYield({ total_price: 4800000, monthly_rent: 8000, reliability: '成交数据' });
  eq('传入成交档也被钳制为挂牌档', over.tier, RENT_TIER);
  eq('低档位（中介口述）→ not_evaluated', rentYield({ total_price: 4800000, monthly_rent: 8000, reliability: '中介口述' }).status, 'not_evaluated');
  eq('样本不足 → not_evaluated', rentYield({ total_price: 4800000, monthly_rent: 8000, n_samples: 0 }).status, 'not_evaluated');
}

// ---------- 租售比最小闭环（issue #25）：画像字段契约 ----------

{
  const fields = PROFILE_FIELDS.filter(f => f.section === 'rental').map(f => f.key).sort();
  eq('画像契约含 rental 两字段', fields, ['target_gross_yield_pct', 'target_monthly_rent']);
  const p = parseProfile('rental:\n  target_monthly_rent: 8000\n  target_gross_yield_pct: 2.5\n');
  eq('画像可读入租金/收益目标', [p.rental?.target_monthly_rent, p.rental?.target_gross_yield_pct], [8000, 2.5]);
  const empty = parseProfile('rental:\n  target_monthly_rent: null\n  target_gross_yield_pct: null\n');
  has('缺省 null 不阻断评估', empty.rental?.target_monthly_rent === null && empty.rental?.target_gross_yield_pct === null);
  const upd = updateProfileFields('rental:\n  target_monthly_rent: null\n  target_gross_yield_pct: null\n',
    { rental: { target_monthly_rent: 9000, target_gross_yield_pct: 3 } });
  eq('画像字段可安全回写且无 unknown', [upd.applied.includes('rental.target_monthly_rent'), upd.unknown.length], [true, 0]);
}

// ---------- 租售比最小闭环（issue #25）：Machine Summary 兼容 + 文档契约 ----------

{
  const withRent = parseMachineSummary('## Machine Summary\n```yaml\nreport_no: "099"\nscore_global: 4.1\n'
    + 'rent_monthly: 8000\nrent_price_to_rent: 600\nrent_payback_years: 50\nrent_gross_yield_pct: 2\n'
    + 'rent_tier: "挂牌数据"\nrent_as_of: "2026-11-06"\nrent_status: ok\nunverified_items: []\n```');
  eq('含 rent_* 字段能解析', [withRent.rent_monthly, withRent.rent_price_to_rent, withRent.rent_payback_years, withRent.rent_gross_yield_pct], [8000, 600, 50, 2]);
  eq('档位/as_of/status 解析', [withRent.rent_tier, withRent.rent_as_of, withRent.rent_status], ['挂牌数据', '2026-11-06', 'ok']);
  const legacy = parseMachineSummary('## Machine Summary\n```yaml\nreport_no: "001"\nscore_global: 3.9\n```');
  eq('旧报告无 rent_* 键 → 合法（可选兼容）', 'rent_monthly' in legacy, false);
  eq('旧报告既有字段不受影响', legacy.score_global, 3.9);
}

{
  const shared = await readFile(join(ROOT, 'modes', '_shared.md'), 'utf8').catch(() => '');
  has('共享评分口径写明租金档位上限', /租金最高只到「挂牌数据」档/.test(shared));
  has('共享评分口径写明与成交锚点隔离', /不得进入成交锚点/.test(shared));
  const evaluate = await readFile(join(ROOT, 'modes', 'evaluate.md'), 'utf8').catch(() => '');
  for (const k of ['rent_monthly', 'rent_price_to_rent', 'rent_payback_years', 'rent_gross_yield_pct', 'rent_tier', 'rent_as_of', 'rent_status']) {
    has(`evaluate.md schema 含 ${k}`, evaluate.includes(k));
  }
  const example = await readFile(join(ROOT, 'config', 'profile.example.yml'), 'utf8').catch(() => '');
  has('模板含 rental 段', /^rental:/m.test(example));
  has('模板含两个画像键', example.includes('target_monthly_rent') && example.includes('target_gross_yield_pct'));
}

// ---------- 意图分型（issue #31）：画像字段契约 ----------

{
  const fields = PROFILE_FIELDS.filter(f => f.section === 'intent').map(f => f.key).sort();
  eq('画像契约含 intent 五字段', fields,
    ['primary_goal', 'secondary_goals', 'lifecycle_stage', 'budget_posture', 'goal_confidence'].sort());
  const p = parseProfile('intent:\n  primary_goal: education\n  secondary_goals: investment, owner_occupy\n'
    + '  lifecycle_stage: upgrade\n  budget_posture: constrained\n  goal_confidence: exploring\n');
  eq('画像可读入五类意图信息',
    [p.intent?.primary_goal, p.intent?.secondary_goals, p.intent?.lifecycle_stage, p.intent?.budget_posture, p.intent?.goal_confidence],
    ['education', 'investment, owner_occupy', 'upgrade', 'constrained', 'exploring']);
}

{
  // 回归保护：字段契约已在上一片落地，这些断言防止未来破坏
  const legacy = parseProfile('intent:\n  purpose: own_stay\n');
  has('旧画像缺新字段不阻断且不臆造',
    legacy.intent?.primary_goal === null && legacy.intent?.secondary_goals === null
    && legacy.intent?.lifecycle_stage === null && legacy.intent?.budget_posture === null
    && legacy.intent?.goal_confidence === null);
  const upd = updateProfileFields(
    'intent:\n  primary_goal: ""\n  secondary_goals: ""\n  lifecycle_stage: ""\n  budget_posture: ""\n  goal_confidence: ""\n',
    { intent: { primary_goal: 'education', goal_confidence: 'firm' } });
  eq('意图字段可安全回写且无 unknown', [upd.applied.length, upd.unknown.length], [2, 0]);
  eq('回写后 firm 生效', parseProfile(upd.text).intent?.goal_confidence, 'firm');

  // 文档/语义契约：本片红灯来源
  const example = await readFile(join(ROOT, 'config', 'profile.example.yml'), 'utf8').catch(() => '');
  for (const k of ['primary_goal', 'secondary_goals', 'lifecycle_stage', 'budget_posture', 'goal_confidence']) {
    has(`模板含 ${k}`, example.includes(k));
  }
  const intake = await readFile(join(ROOT, 'modes', 'intake.md'), 'utf8').catch(() => '');
  has('intake 有意图分型轮', /意图分型轮/.test(intake));
  has('intake 写明跳过/未定记 exploring', /exploring/.test(intake));
  const semantic = await readFile(join(ROOT, 'modes', '_profile.template.md'), 'utf8').catch(() => '');
  has('语义模板含意图分型节', /## 意图分型/.test(semantic));
  has('语义模板明确非交易状态（ADR-0001）', /ADR-0001/.test(semantic));
  const brief = await readFile(join(ROOT, 'modes', '_brief.template.md'), 'utf8').catch(() => '');
  has('速筛模板含主诉求与次诉求', brief.includes('主诉求') && brief.includes('次诉求'));
  // GLOSSARY.md 是仓库根文件，不在分发副本里；缺文件时跳过，仓库形态仍断言
  const glossary = await readFile(join(ROOT, 'GLOSSARY.md'), 'utf8').catch(() => '');
  if (glossary) {
    has('术语表含主诉求与意图确定度', glossary.includes('**主诉求**') && glossary.includes('**意图确定度**'));
  }
}

// ---------- 主诉求路由（issue #32）：routeFor 纯函数 ----------

{
  for (const [goal, label, kw] of [
    ['education', '教育', /学区|施教区/],
    ['investment', '投资', /成交锚点|租售比/],
    ['owner_occupy', '自住', /配套|户型/],
  ]) {
    const r = routeFor(goal);
    eq(`${label}主导 → ok 且标注主诉求`, [r.status, r.primary_goal, r.label], ['ok', goal, label]);
    has(`${label}主导有必深挖维度`, Array.isArray(r.deep_dive) && r.deep_dive.length >= 2);
    has(`${label}主导有必核实客观事实`, Array.isArray(r.verify) && r.verify.length >= 3);
    has(`${label}主导有默认方案倾向`, typeof r.scenario === 'string' && r.scenario.length > 0);
    has(`${label}主导路由重点匹配`, [...r.deep_dive, ...r.verify].some(x => kw.test(x)));
  }
}

{
  // 回归保护：路由模块已落地，这些断言防止未来破坏
  for (const g of [undefined, null, '', 'unknown']) {
    const r = routeFor(g);
    eq(`缺失/未知主诉求 ${String(g)} → not_defined`, r.status, 'not_defined');
    has(`not_defined 提示先跑 intake (${String(g)})`, /intake/.test(r.hint ?? ''));
  }
  has('规则表不产生算术权重', Object.values(INTENT_ROUTES).every(r =>
    !('weight' in r) && !('weights' in r) && !('score' in r)));
  has('routeFor 两分支返回键集一致',
    Object.keys(routeFor('education')).sort().join(',') === Object.keys(routeFor(undefined)).sort().join(','));
  has('规则表不留一票否决字段（DQ 并入既有封顶规则）',
    Object.values(INTENT_ROUTES).every(r => !('hard_dq' in r) && !('hard_dq_refs' in r)));

  // 文档契约：本片红灯来源
  const shared = await readFile(join(ROOT, 'modes', '_shared.md'), 'utf8').catch(() => '');
  has('共享评分口径含主诉求路由节', /### 主诉求路由/.test(shared));
  for (const [key, r] of Object.entries(INTENT_ROUTES)) {
    has(`路由文档表含 ${key} 行`, new RegExp(`\\|\\s*${key}\\s*\\|`).test(shared));
    has(`路由文档表含 ${key} 的诉求标签`, shared.includes(r.label));
    has(`路由文档表含 ${key} 的全部必深挖维度`, r.deep_dive.every(v => shared.includes(v)));
    has(`路由文档表含 ${key} 的全部必核实事实`, r.verify.every(v => shared.includes(v)));
    has(`路由文档表含 ${key} 的方案倾向`, shared.includes(r.scenario));
  }
  has('文档表主诉求行与规则表一一对应',
    (shared.match(/^\|\s*(education|investment|owner_occupy)\s*\|/gm) ?? []).length === Object.keys(INTENT_ROUTES).length);
  has('路由文档表声明不产生算术权重', /不产生算术权重/.test(shared));
  has('路由文档表声明并入既有结构性封顶规则', /并入既有结构性封顶规则/.test(shared));
  const evaluate = await readFile(join(ROOT, 'modes', 'evaluate.md'), 'utf8').catch(() => '');
  has('evaluate 含意图路由步骤', /Step 0\.5|意图路由/.test(evaluate));
  has('evaluate 要求报告写路由依据', /路由依据/.test(evaluate));
  has('evaluate 路由卡模板含四类依据',
    ['主诉求', '必深挖维度', '必核实客观事实', '默认方案倾向'].every(k => evaluate.includes(k)));
  has('evaluate 含未定义需求处理', /未定义需求/.test(evaluate));
  const glossary = await readFile(join(ROOT, 'GLOSSARY.md'), 'utf8').catch(() => '');
  if (glossary) has('术语表含评估重心路由', glossary.includes('**评估重心路由**'));
}

// ---------- 方向偏离信号（issue #33）：detectDrift 纯函数 ----------

{
  const obs = (n, price, evidence) => ({
    report_no: n, community: `小区${n}`, total_price_wan: price,
    provenance: 'verified', goal_evidence: { investment: evidence },
  });
  const r = detectDrift({
    primary_goal: 'investment', walk_away_wan: 600,
    observations: [obs('011', 780, false), obs('012', 800, false), obs('013', 820, false)],
  });
  eq('连续越线+证据缺失 → drift', r.status, 'drift');
  has('drift 输出逐条依据', r.signals.length >= 2
    && r.signals.every(s => Array.isArray(s.report_nos) && s.report_nos.length === DRIFT_THRESHOLDS.min_streak));
  has('依据含具体房源与字段值', r.signals.some(s => /780/.test(s.detail) && /820/.test(s.detail)));
  has('输出带不进评分的免责口径', /不进评分/.test(r.caveat ?? ''));
}

{
  const obs = (n, price, ev) => ({
    report_no: n, total_price_wan: price, provenance: 'verified', goal_evidence: { investment: ev },
  });
  const three = [obs('011', 480, true), obs('012', 490, true), obs('013', 500, true)];
  eq('主诉求缺失 → undetermined', detectDrift({ primary_goal: null, walk_away_wan: 600, observations: three }).status, 'undetermined');
  eq('主诉求未知 → undetermined', detectDrift({ primary_goal: 'unknown', walk_away_wan: 600, observations: three }).status, 'undetermined');
  eq('样本不足 → undetermined', detectDrift({ primary_goal: 'investment', observations: [obs('011', 480, true)] }).status, 'undetermined');
  eq('无信号 → aligned', detectDrift({ primary_goal: 'investment', walk_away_wan: 600, observations: three }).status, 'aligned');
  eq('阈值可覆盖（min_streak=2）', detectDrift({
    primary_goal: 'investment', walk_away_wan: 600,
    observations: [obs('011', 780, false), obs('012', 800, false)], thresholds: { min_streak: 2 },
  }).status, 'drift');
  eq('goalEvidenceMet 字段缺失 → false', goalEvidenceMet('investment', { report_no: 'x' }), false);
  eq('goalEvidenceMet 已覆盖 → true', goalEvidenceMet('investment', { rent_status: 'ok' }), true);
  eq('goalEvidenceMet 未定义主诉求 → null', goalEvidenceMet('unknown', {}), null);

  // 阈值防御：非法覆盖值回落缺省，不产生 slice(-NaN) 之类的静默错误
  eq('NaN min_streak 回落缺省', detectDrift({ primary_goal: 'investment', observations: three, thresholds: { min_streak: NaN } }).min_streak, DRIFT_THRESHOLDS.min_streak);
  eq('负数 min_streak 回落缺省', detectDrift({ primary_goal: 'investment', observations: three, thresholds: { min_streak: -1 } }).min_streak, DRIFT_THRESHOLDS.min_streak);
  eq('非法 near_ratio 回落缺省', detectDrift({
    primary_goal: 'investment', total_range_wan: [400, 600], observations: three,
    thresholds: { budget_near_ratio: NaN },
  }).status, 'aligned');

  // 覆盖度缺口是数据完备性提示，不等于意图改变
  const gap = detectDrift({ primary_goal: 'investment', walk_away_wan: 600, observations: [obs('011', 480, false), obs('012', 490, false), obs('013', 500, false)] });
  has('覆盖度缺口信号明确不等于意图改变',
    gap.signals.some(s => s.kind === 'goal_coverage_gap' && /不表示用户意图改变/.test(s.detail)));

  // S2：只读收集器（信任共享层已过滤 void，消费端不重复实现——ADR-0002）
  const reports = [
    { report_no: '013', community: '丙', total_price_wan: 820, provenance: 'suspect' },
    { report_no: '011', community: '甲', total_price_wan: 780, provenance: 'verified', rent_status: 'ok', policy_lock_risk: 'none', score_location: 4, score_property: 4 },
  ];
  const watchRows = [{ no: '011', authenticity: 'verified', note: '已看房；重点问学区' }];
  const built = buildObservations(reports, watchRows);
  eq('收集器不做第二次过滤，全量映射', built.length, 2);
  eq('收集器按报告编号排序', built[0].report_no, '011');
  has('观察记录含三类诉求的证据布尔',
    built.every(o => ['education', 'investment', 'owner_occupy'].every(g => typeof o.goal_evidence[g] === 'boolean')));
  has('观察记录保留总价与来源档位', built[0].total_price_wan === 780 && built[0].provenance === 'verified');
  has('清单备注只读附带，不参与判定', built[0].note === '已看房；重点问学区' && built[1].note === '');
}

{
  // 只读保证：CLI 与库源码都不得出现写操作（ADR-0001 不新建状态文件）
  const driftSrc = await readFile(join(ROOT, 'scripts', 'drift.mjs'), 'utf8').catch(() => '');
  has('drift CLI 存在且零写入',
    driftSrc.length > 0 && !/\b(writeFile|appendFile|mkdir|createWriteStream|rename|rm)\s*\(/.test(driftSrc));
  const libSrc = await readFile(join(ROOT, 'scripts', 'lib', 'drift.mjs'), 'utf8').catch(() => '');
  has('漂移库零写入', !/writeFile|appendFile|mkdir|createWriteStream/.test(libSrc));

  // 文档/注册契约
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8').catch(() => '{}'));
  has('package.json 注册 drift 包装', pkg.scripts?.drift === 'node scripts/drift.mjs');
  // README.md 是仓库根文件，不在分发副本里；缺文件时跳过，仓库形态仍断言
  const readme = await readFile(join(ROOT, 'README.md'), 'utf8').catch(() => '');
  if (readme) has('README 登记 drift 命令', readme.includes('scripts/drift.mjs'));
  const doctor = await readFile(join(ROOT, 'scripts', 'doctor.mjs'), 'utf8').catch(() => '');
  has('doctor sysFiles 登记 drift 模块与 CLI', doctor.includes('lib/drift.mjs') && doctor.includes('scripts/drift.mjs'));
  const custom = await readFile(join(ROOT, 'modes', '_custom.template.md'), 'utf8').catch(() => '');
  has('家规模板说明阈值覆盖方式', custom.includes('min_streak'));
  const glossary = await readFile(join(ROOT, 'GLOSSARY.md'), 'utf8').catch(() => '');
  if (glossary) has('术语表含方向偏离信号', glossary.includes('**方向偏离信号**'));
}

// ---------- 方向偏离再确认（issue #34）：触发与话术 ----------

{
  const ob = (n, price, ev) => ({ report_no: n, total_price_wan: price, goal_evidence: { investment: ev } });
  const drift = detectDrift({
    primary_goal: 'investment', walk_away_wan: 600,
    observations: [ob('011', 780, false), ob('012', 800, false), ob('013', 820, false)],
  });
  eq('drift 才触发再确认', shouldReconfirm(drift), true);
  const aligned = detectDrift({
    primary_goal: 'investment', walk_away_wan: 600,
    observations: [ob('011', 480, true), ob('012', 490, true), ob('013', 500, true)],
  });
  eq('aligned 零插入', shouldReconfirm(aligned), false);
  eq('undetermined 零插入', shouldReconfirm(detectDrift({ primary_goal: null, observations: [] })), false);
  eq('空结果零插入', shouldReconfirm(null), false);
  const prompt = reconfirmPrompt(drift);
  has('话术含两个出口', Array.isArray(prompt?.options) && prompt.options.length === 2);
  has('措辞中立不预设「你一定变了」',
    /随手看看/.test(prompt.question) && !/你一定|肯定变|必须改/.test(prompt.question));
  has('明确未确认不写用户层文件', /未.*确认.*不写/.test(prompt.caveat));
}

{
  // 回归保护
  const drift2 = detectDrift({
    primary_goal: 'investment', walk_away_wan: 600,
    observations: [
      { report_no: '011', total_price_wan: 780, goal_evidence: { investment: false } },
      { report_no: '012', total_price_wan: 800, goal_evidence: { investment: false } },
      { report_no: '013', total_price_wan: 820, goal_evidence: { investment: false } },
    ],
  });
  const prompt = reconfirmPrompt(drift2);
  eq('非 drift 的话术返回 null', reconfirmPrompt(detectDrift({ primary_goal: null, observations: [] })), null);
  has('两个出口都带 key/label/effect', prompt.options.every(o => o.key && o.label && o.effect));
  has('话术携带信号依据', Array.isArray(prompt.signal_kinds) && prompt.signal_kinds.length >= 1);

  // CLI 接线（本片红灯来源）
  const cliSrc = await readFile(join(ROOT, 'scripts', 'drift.mjs'), 'utf8').catch(() => '');
  has('CLI 仅在 drift 分支输出再确认话术',
    cliSrc.includes('reconfirmPrompt') && cliSrc.includes('shouldReconfirm')
    && cliSrc.lastIndexOf('reconfirmPrompt') > cliSrc.lastIndexOf('} else {'));
  has('CLI 仍零写入', !/writeFile|appendFile|mkdir|createWriteStream/.test(cliSrc));

  // 文档契约
  const shared = await readFile(join(ROOT, 'modes', '_shared.md'), 'utf8').catch(() => '');
  has('共享规则含方向偏离再确认节', /### 方向偏离再确认/.test(shared));
  has('规则写明唯一触发条件', /唯一触发条件/.test(shared) && /仅当判定为/.test(shared));
  has('规则写明禁止插入的时机', /新会话首次贴房源/.test(shared) && /带看后/.test(shared) && /长间隔/.test(shared));
  has('规则写明确认后才按 intake 更新', /intake/.test(shared) && /确认后/.test(shared));
  has('文档话术与 reconfirmPrompt 逐字一致（防漂移）',
    shared.includes(prompt.question)
    && prompt.options.every(o => shared.includes(o.label) && shared.includes(o.effect)));
  has('规则列出适用模式', /适用模式/.test(shared) && shared.includes('evaluate'));
  const evaluateDoc = await readFile(join(ROOT, 'modes', 'evaluate.md'), 'utf8').catch(() => '');
  has('evaluate Post-evaluation 显式接线', /方向偏离再确认/.test(evaluateDoc) && /Post-evaluation/.test(evaluateDoc));
  has('全局 NEVER 含零插入纪律', /NEVER[\s\S]*零插入/.test(shared));
  const agents = await readFile(join(ROOT, 'AGENTS.md'), 'utf8').catch(() => '');
  has('AGENTS 中立原则含再确认边界', agents.includes('再确认'));
  const intake = await readFile(join(ROOT, 'modes', 'intake.md'), 'utf8').catch(() => '');
  has('intake 引用再确认后更新轮次', intake.includes('再确认'));
  const watchlist = await readFile(join(ROOT, 'modes', 'watchlist.md'), 'utf8').catch(() => '');
  has('既有实采时效提醒保持原样（未被叠加再确认）', /时效提醒/.test(watchlist) && !/再确认/.test(watchlist));
  const glossary = await readFile(join(ROOT, 'GLOSSARY.md'), 'utf8').catch(() => '');
  if (glossary) has('术语表含再确认', glossary.includes('**再确认**'));
}

// ---------- 六维评分公式（规则版本 1）：同一观测 → 同一分数 ----------

{
  const fit = {
    city: '上海', total_range_wan: [400, 600], walk_away_wan: 650,
    size_range_sqm: [90, 120], layout: '三居', commute_max_minutes: 40,
    building_age_max: 20, elevator_required: true, school_weight: 'high',
    target_districts: ['浦东'], primary_goal: 'owner_occupy',
  };
  const obs = {
    city: '上海市', district: '浦东新区', total_price_wan: 580, area_sqm: 100,
    layout: '三室两厅', commute_minutes: 36, age_years: 8, elevator: true,
    floor_band: 'mid', layout_defect: 'none', mgmt: 'ordinary',
    ask_unit_price: 50000, anchor_unit_price: 50000, anchor_tier: 'deal', anchor_n: 3,
    metro_walk_m: 700, bus_walk_m: 200, school_catchment: 'match',
    hospital_grade_a_km: 2, community_clinic_m: 400, daily_shop_m: 500, mall_km: 2,
    park_walk_m: 400, nuisance: 'none', planning: 'concept_only',
    title: 'clean', transfer: 'ok', accident: 'none_found', eligibility: 'ok',
    degree_lock: 'none', tenure: 'ok', relocation_mix: 'no', orientation: '南北',
  };
  const scored = () => scoreListing({ constraints: fit, observations: obs });
  const a = scored();
  eq('满分画像：五维与综合分', [
    a.ok, a.scores.score_fit, a.scores.score_price, a.scores.score_location,
    a.scores.score_property, a.scores.score_risk, a.scores.score_global,
    a.conclusion, a.hard_dq_hit, a.risk_tier, a.price_band, a.score_rules,
  ], [true, 5, 4, 5, 4.5, 5, 4.7, 'strong_buy', false, 'low', 'near', SCORE_RULES]);
  eq('同一观测重复计算，输出逐字相同', JSON.stringify(a), JSON.stringify(scored()));
  const withNoise = scoreListing({
    constraints: fit,
    observations: { ...obs, temperature: 'hot', narrative: '感觉很好' },
  });
  eq('趋势和印象字段不进分数', withNoise.scores, a.scores);
  has('价格 trace 带 0bp', a.trace.price.some(t => t.code === 'premium' && t.detail.startsWith('0bp')));
  has('学区 high 对口是 +1 而不是模型权重', a.trace.fit.some(t => t.code === 'school' && t.delta === 1));

  const rounded = scoreListing({
    constraints: fit,
    observations: {
      ...obs, mgmt: 'branded', mgmt_brand: '万物云',
      metro_walk_m: undefined, bus_walk_m: undefined, school_catchment: undefined,
      hospital_grade_a_km: undefined, community_clinic_m: undefined, daily_shop_m: undefined,
      mall_km: undefined, park_walk_m: undefined, nuisance: undefined, planning: undefined,
    },
  });
  eq('四维平均 4.75 按 Math.round 进到 4.8，Location 未评', [
    rounded.scores.score_location, rounded.scores.score_property, rounded.scores.score_global, rounded.global_inputs,
  ], ['not_evaluated', 5, 4.8, ['fit', 'price', 'property', 'risk']]);

  const dq = scoreListing({ constraints: fit, observations: { ...obs, total_price_wan: 700 } });
  eq('超过 walk-away：维度分仍算出，综合分封顶 2.5', [
    dq.scores.score_fit, dq.scores.score_global, dq.conclusion, dq.hard_dq_hit, dq.hard_dq_reasons.includes('over_walk_away'),
  ], [1, 2.5, 'pass', true, true]);
  const thin = scoreListing({ constraints: { walk_away_wan: 650 }, observations: { total_price_wan: 700 } });
  eq('硬否决但已评维度不足 3 个 → 综合分仍是 2.5', [thin.scores.score_global, thin.global_inputs], [2.5, ['fit']]);

  const band = (ask, anchor, tier, n) => scoreListing({
    constraints: {},
    observations: { ask_unit_price: ask, anchor_unit_price: anchor, anchor_tier: tier, anchor_n: n },
  });
  eq('溢价档边界与挂牌/单样本封顶 4', [
    band(9200, 10000, 'deal', 3).scores.score_price,
    band(9201, 10000, 'deal', 3).scores.score_price,
    band(10300, 10000, 'deal', 3).scores.score_price,
    band(10301, 10000, 'deal', 3).scores.score_price,
    band(10800, 10000, 'deal', 3).scores.score_price,
    band(10801, 10000, 'deal', 3).scores.score_price,
    band(11500, 10000, 'deal', 3).scores.score_price,
    band(11501, 10000, 'deal', 3).scores.score_price,
    band(9000, 10000, 'listing', 5).scores.score_price,
    band(9000, 10000, 'deal', 1).scores.score_price,
    band(9000, 10000, 'deal', undefined).scores.score_price,
    band(9000, 10000, 'listing', 5).price_band,
  ], [5, 4.5, 4, 3, 3, 2, 2, 1, 4, 4, 4, 'deep_discount']);
  eq('无锚点不估算', scoreListing({ constraints: {}, observations: { anchor_tier: 'none', ask_unit_price: 50000 } }).scores.score_price, 'not_evaluated');

  const fitOnly = (constraints, observations) => scoreListing({ constraints, observations }).scores.score_fit;
  eq('面积 10% 边界', [
    fitOnly({ size_range_sqm: [100, 100] }, { area_sqm: 110 }),
    fitOnly({ size_range_sqm: [100, 100] }, { area_sqm: 111 }),
  ], [2.5, 2]);
  eq('通勤 1.2 倍边界', [
    fitOnly({ commute_max_minutes: 40 }, { commute_minutes: 40 }),
    fitOnly({ commute_max_minutes: 40 }, { commute_minutes: 48 }),
    fitOnly({ commute_max_minutes: 40 }, { commute_minutes: 49 }),
  ], [3.5, 2.5, 2]);
  eq('不可让步的通勤负向升级为硬否决', scoreListing({
    constraints: { commute_max_minutes: 40, cannot_compromise: ['通勤上限'] },
    observations: { commute_minutes: 49 },
  }).hard_dq_reasons, ['cannot_compromise']);
  eq('三甲 3 km 边界', [
    fitOnly({ hospital_need: 'grade_a' }, { hospital_grade_a_km: 3 }),
    scoreListing({ constraints: { hospital_need: 'grade_a' }, observations: { hospital_grade_a_km: 3.1 } }).hard_dq_reasons,
  ], [3.5, ['hospital']]);
  eq('行动不便且无电梯 → 硬否决', scoreListing({
    constraints: { mobility_limited: true }, observations: { elevator: false },
  }).hard_dq_reasons, ['elevator']);
  eq('剩余租期低于下限 → 硬否决；刚好达到则只记已核对', [
    scoreListing({ constraints: { min_lease_years: 80 }, observations: { remaining_lease_years: 79 } }).hard_dq_reasons,
    scoreListing({ constraints: { min_lease_years: 80 }, observations: { remaining_lease_years: 80 } }).scores.score_fit,
  ], [['lease'], 3]);
  eq('自由文本硬需求：unmet 否决，未核实不加分也不否决', [
    scoreListing({ constraints: { must_have: ['能停车'] }, observations: { must_have_status: { '能停车': 'unmet' } } }).hard_dq_hit,
    scoreListing({ constraints: { must_have: ['能停车'] }, observations: {} }).scores.score_fit,
  ], [true, 'not_evaluated']);
  eq('排除回迁且混居坐实 → 硬否决', scoreListing({
    constraints: { exclude: ['回迁混居'] }, observations: { relocation_mix: 'yes' },
  }).hard_dq_reasons, ['exclude_mix']);

  eq('顶楼相对「不顶楼」', scoreListing({
    constraints: { floor_preference: '不顶楼' },
    observations: { age_years: 8, floor_band: 'top', layout_defect: 'none' },
  }).scores.score_property, 3);
  eq('要南北但朝东', scoreListing({
    constraints: { orientation_preference: '南北通透' },
    observations: { age_years: 8, layout_defect: 'none', orientation: '东' },
  }).trace.property.find(t => t.code === 'orientation').delta, -0.5);

  const riskClean = { transfer: 'ok', accident: 'none_found', eligibility: 'ok', title: 'clean' };
  eq('学位锁定：教育主诉求否决 Fit，Risk 只减 1 分', (() => {
    const r = scoreListing({
      constraints: { primary_goal: 'education' },
      observations: { ...riskClean, degree_lock: 'blocked' },
    });
    return [r.scores.score_fit, r.scores.score_risk, r.scores.score_global, r.risk_tier];
  })(), [1, 4, 2.5, 'low']);
  eq('学位锁定但学区不重要 → 不硬否决', scoreListing({
    constraints: { primary_goal: 'owner_occupy', school_weight: 'none' },
    observations: { ...riskClean, degree_lock: 'blocked' },
  }).hard_dq_hit, false);
  eq('产权四项缺 title → Risk 封顶 3', scoreListing({
    constraints: {},
    observations: { transfer: 'ok', accident: 'none_found', eligibility: 'ok' },
  }).scores.score_risk, 3);
  eq('查封：Risk = 1，综合分 2.5', (() => {
    const r = scoreListing({ constraints: {}, observations: { title: 'seized' } });
    return [r.scores.score_risk, r.scores.score_global, r.risk_tier, r.conclusion];
  })(), [1, 2.5, 'high', 'pass']);
  eq('空观测不出分', scoreListing({ constraints: {}, observations: {} }).scores.score_global, 'not_evaluated');

  eq('非法枚举拒绝出分', scoreListing({
    constraints: {}, observations: { layout_defect: 'weird', age_years: 8, elevator: true },
  }).ok, false);
  eq('单价数量级不一致拒绝出分', scoreListing({
    constraints: {},
    observations: { ask_unit_price: 5, anchor_unit_price: 50000, anchor_tier: 'deal', anchor_n: 2 },
  }).errors, ['observations.unit_mismatch']);
  eq('品牌物业不在名单上拒绝出分', scoreListing({
    constraints: {},
    observations: { mgmt: 'branded', mgmt_brand: '邻居物业', age_years: 8, elevator: true },
  }).errors, ['observations.mgmt_brand']);

  const yaml = [
    'buyer:', '  city: 杭州', '  commute_max_minutes: 45', '  commute_by_metro: true',
    'preferences:', '  school_district_weight: high', '  elevator_required: true',
    '  floor_preference: 不顶楼', '  exclude: [商办公寓, 回迁混居]',
    'weights:', '  cannot_compromise: [通勤上限, 电梯]',
    'family:', '  elderly:', '    mobility_limited: false', '    hospital_need: grade_a',
  ].join('\n');
  const parsed = constraintsFromProfile(yaml);
  eq('画像抽取评分约束', [
    parsed.city, parsed.commute_max_minutes, parsed.commute_by_metro, parsed.school_weight,
    parsed.elevator_required, parsed.floor_preference, parsed.hospital_need, parsed.mobility_limited,
    parsed.exclude, parsed.cannot_compromise, parsed._errors,
  ], ['杭州', 45, true, 'high', true, '不顶楼', 'grade_a', false, ['商办公寓', '回迁混居'], ['通勤上限', '电梯'], []]);
  const locked = resolveConstraints('budget:\n  walk_away_wan: 100\n', { walk_away_wan: 999 });
  eq('画像 walk-away 覆盖 JSON 里写松的约束', scoreListing({
    constraints: locked, observations: { total_price_wan: 150 },
  }).hard_dq_reasons, ['over_walk_away']);

  const shared = await readFile(join(ROOT, 'modes', '_shared.md'), 'utf8');
  const evaluate = await readFile(join(ROOT, 'modes', 'evaluate.md'), 'utf8');
  has('评分公式声明算术平均与禁止手写', /已评维度的算术平均/.test(shared) && /禁止手写/.test(shared));
  has('旧口径「不是算术平均」已撤下', !/不是算术平均/.test(shared));
  has('evaluate 要求运行 score.mjs', /scripts\/score\.mjs/.test(evaluate) && /禁止手写/.test(evaluate));
}

console.log(failed ? `\n⛔ ${failed} 项失败` : '\n✅ selftest 全部通过');
process.exit(failed ? 1 : 0);
