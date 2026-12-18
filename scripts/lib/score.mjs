// lib/score.mjs — 六维分数的唯一公式（规则版本 1）
// 口径 SoT：modes/_shared.md「评分公式」节。模型只填观测，不得手写 score_*。
// 同一 constraints + observations 永远得到同一输出。趋势、租售比、流动性不进公式（ADR-0004）。

import { parseProfile } from './profile.mjs';

export const SCORE_RULES = '1';
export const SCORE_SCHEMA = 'house-ops.score/1';
export const GLOBAL_CAP = 2.5;
export const MIN_DIMS_FOR_GLOBAL = 3;
export const PRICE_WEAK_CAP = 4;
export const BAND_STRONG = 4.5;
export const BAND_REC = 4.0;
export const BAND_COND = 3.5;

const SCHOOL_WEIGHTS = ['high', 'medium', 'low', 'none'];
const HOSPITAL_NEEDS = ['none', 'community', 'grade_a'];
const GOALS = ['education', 'investment', 'owner_occupy'];
const ENUMS = {
  anchor_tier: ['deal', 'listing', 'none'],
  floor_band: ['low', 'mid', 'high', 'top', 'bottom'],
  layout_defect: ['none', 'minor', 'major'],
  school_catchment: ['match', 'miss'],
  nuisance: ['none', 'highway', 'substation', 'sewage', 'airport'],
  planning: ['approved_transit', 'approved_harm', 'concept_only'],
  title: ['clean', 'encumbrance', 'seized'],
  transfer: ['ok', 'blocked'],
  accident: ['none_found', 'confirmed'],
  eligibility: ['ok', 'unconfirmed', 'fail'],
  degree_lock: ['none', 'caution', 'blocked'],
  tenure: ['ok', 'fail'],
  relocation_mix: ['yes', 'no'],
  mgmt: ['branded', 'ordinary', 'poor'],
};
const NUMBERS = {
  total_price_wan: { min: 0, exclusive: true },
  area_sqm: { min: 0, exclusive: true },
  commute_minutes: { min: 0, exclusive: true },
  age_years: { min: 0 },
  ask_unit_price: { min: 0, exclusive: true },
  anchor_unit_price: { min: 0, exclusive: true },
  anchor_n: { min: 1, integer: true },
  metro_walk_m: { min: 0 },
  bus_walk_m: { min: 0 },
  hospital_grade_a_km: { min: 0 },
  community_clinic_m: { min: 0 },
  daily_shop_m: { min: 0 },
  mall_km: { min: 0 },
  park_walk_m: { min: 0 },
  remaining_lease_years: { min: 0 },
};
const STRING_KEYS = ['city', 'district', 'layout', 'orientation', 'mgmt_brand'];
const MGMT_BRANDS = ['万科', '绿城', '龙湖', '保利', '华润', '金地', '中海', '万物云'];
const MUST_STATUS = ['met', 'unmet', 'unknown'];

const blank = (v) => {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s || s === '""' || s === "''" || s === 'null' || s === '[]') return null;
  return s;
};

function lineRaw(text, key) {
  const m = new RegExp(`^\\s*${key}:\\s*([^\\n]*)$`, 'm').exec(text ?? '');
  if (!m) return null;
  return m[1].replace(/\s+#.*$/, '').trim();
}

function lineScalar(text, key) {
  return blank(lineRaw(text, key));
}

function lineBool(text, key) {
  const v = lineScalar(text, key);
  if (v === 'true') return true;
  if (v === 'false') return false;
  return null;
}

function inlineList(text, key) {
  const raw = lineRaw(text, key);
  if (raw == null) return [];
  const m = /^\[(.*)\]$/.exec(raw);
  if (!m) return [];
  return m[1].split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
}

function clampHalf(n) {
  const x = Math.round(n * 2) / 2;
  if (x < 1) return 1;
  if (x > 5) return 5;
  return x;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function namesMatch(a, b) {
  const x = String(a ?? '').trim();
  const y = String(b ?? '').trim();
  if (x.length < 2 || y.length < 2) return false;
  return x.includes(y) || y.includes(x);
}

function bedrooms(text) {
  const s = blank(text);
  if (!s) return null;
  const digits = [['五', 5], ['四', 4], ['三', 3], ['两', 2], ['二', 2], ['一', 1]];
  for (const [d, n] of digits) {
    if (s.includes(`${d}居`) || s.includes(`${d}室`) || s.includes(`${d}房`)) return n;
  }
  const m = s.match(/([1-5])\s*室/);
  return m ? Number(m[1]) : null;
}

function numOk(n, rule) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return false;
  if (rule.integer && !Number.isInteger(n)) return false;
  if (rule.exclusive) return n > rule.min;
  return n >= rule.min;
}

function pushError(errors, code) {
  errors.push(code);
}

function readEnum(src, key, errors, out) {
  if (!Object.prototype.hasOwnProperty.call(src, key) || src[key] == null || src[key] === '') return;
  if (!ENUMS[key].includes(src[key])) pushError(errors, `observations.${key}`);
  else out[key] = src[key];
}

function readNumber(src, key, errors, out) {
  if (!Object.prototype.hasOwnProperty.call(src, key) || src[key] == null || src[key] === '') return;
  const n = src[key];
  if (!numOk(n, NUMBERS[key])) pushError(errors, `observations.${key}`);
  else out[key] = n;
}

function readBool(src, key, errors, out) {
  if (!Object.prototype.hasOwnProperty.call(src, key) || src[key] == null || src[key] === '') return;
  const v = src[key];
  if (v === true || v === 'yes') out[key] = true;
  else if (v === false || v === 'no') out[key] = false;
  else pushError(errors, `observations.${key}`);
}

export function normalizeObservations(src) {
  const errors = [];
  const out = {};
  if (src == null) return { observations: out, errors };
  if (typeof src !== 'object' || Array.isArray(src)) {
    return { observations: out, errors: ['observations'] };
  }
  for (const key of Object.keys(ENUMS)) readEnum(src, key, errors, out);
  for (const key of Object.keys(NUMBERS)) readNumber(src, key, errors, out);
  for (const key of ['elevator', 'illegal_area']) readBool(src, key, errors, out);
  for (const key of STRING_KEYS) {
    const s = blank(src[key]);
    if (s) out[key] = s;
  }
  if (src.must_have_status != null) {
    if (typeof src.must_have_status !== 'object' || Array.isArray(src.must_have_status)) {
      pushError(errors, 'observations.must_have_status');
    } else {
      const status = {};
      for (const [item, value] of Object.entries(src.must_have_status)) {
        if (!MUST_STATUS.includes(value)) pushError(errors, `observations.must_have_status.${item}`);
        else status[item] = value;
      }
      out.must_have_status = status;
    }
  }
  return { observations: out, errors };
}

function constraintNumber(v, rule) {
  if (v == null || v === '') return null;
  return numOk(v, rule) ? v : false;
}

export function normalizeConstraints(src = {}) {
  const errors = [];
  const c = {
    city: blank(src.city),
    total_range_wan: null,
    walk_away_wan: null,
    size_range_sqm: null,
    layout: blank(src.layout),
    commute_max_minutes: null,
    building_age_max: null,
    elevator_required: src.elevator_required == null ? null : src.elevator_required,
    min_lease_years: null,
    market_code: blank(src.market_code),
    primary_goal: blank(src.primary_goal),
    school_weight: blank(src.school_weight),
    floor_preference: blank(src.floor_preference),
    orientation_preference: blank(src.orientation_preference),
    commute_by_metro: src.commute_by_metro == null ? null : src.commute_by_metro,
    mobility_limited: src.mobility_limited == null ? null : src.mobility_limited,
    hospital_need: blank(src.hospital_need),
    target_districts: Array.isArray(src.target_districts) ? src.target_districts.map(blank).filter(Boolean) : [],
    must_have: Array.isArray(src.must_have) ? src.must_have.map(blank).filter(Boolean) : [],
    cannot_compromise: Array.isArray(src.cannot_compromise) ? src.cannot_compromise.map(blank).filter(Boolean) : [],
    exclude: Array.isArray(src.exclude) ? src.exclude.map(blank).filter(Boolean) : [],
  };
  if (src.elevator_required != null && typeof src.elevator_required !== 'boolean') pushError(errors, 'constraints.elevator_required');
  if (src.commute_by_metro != null && typeof src.commute_by_metro !== 'boolean') pushError(errors, 'constraints.commute_by_metro');
  if (src.mobility_limited != null && typeof src.mobility_limited !== 'boolean') pushError(errors, 'constraints.mobility_limited');
  const range = src.total_range_wan;
  if (range != null) {
    if (!Array.isArray(range) || range.length < 2 || !numOk(range[0], { min: 0 }) || !numOk(range[1], { min: 0 }) || range[0] > range[1]) {
      pushError(errors, 'constraints.total_range_wan');
    } else c.total_range_wan = [range[0], range[1]];
  }
  const size = src.size_range_sqm;
  if (size != null) {
    if (!Array.isArray(size) || size.length < 2 || !numOk(size[0], { min: 0, exclusive: true }) || !numOk(size[1], { min: 0, exclusive: true }) || size[0] > size[1]) {
      pushError(errors, 'constraints.size_range_sqm');
    } else c.size_range_sqm = [size[0], size[1]];
  }
  for (const [key, rule] of [
    ['walk_away_wan', { min: 0, exclusive: true }],
    ['commute_max_minutes', { min: 0, exclusive: true }],
    ['building_age_max', { min: 0 }],
    ['min_lease_years', { min: 0, exclusive: true }],
  ]) {
    if (src[key] == null || src[key] === '') continue;
    const n = constraintNumber(src[key], rule);
    if (n === false) pushError(errors, `constraints.${key}`);
    else c[key] = n;
  }
  if (c.school_weight && !SCHOOL_WEIGHTS.includes(c.school_weight)) pushError(errors, 'constraints.school_weight');
  if (c.hospital_need && !HOSPITAL_NEEDS.includes(c.hospital_need)) pushError(errors, 'constraints.hospital_need');
  if (c.primary_goal && !GOALS.includes(c.primary_goal)) pushError(errors, 'constraints.primary_goal');
  return { constraints: c, errors };
}

export function constraintsFromProfile(yamlText) {
  const p = parseProfile(yamlText) ?? {};
  const { constraints, errors } = normalizeConstraints({
    city: p.buyer?.city,
    total_range_wan: p.budget?.total_range_wan,
    walk_away_wan: p.budget?.walk_away_wan,
    size_range_sqm: p.preferences?.size_range_sqm,
    layout: p.preferences?.layout,
    commute_max_minutes: p.buyer?.commute_max_minutes,
    building_age_max: p.preferences?.building_age_max,
    elevator_required: p.preferences?.elevator_required,
    min_lease_years: p.market?.min_lease_years,
    market_code: p.market?.code,
    primary_goal: p.intent?.primary_goal,
    school_weight: lineScalar(yamlText, 'school_district_weight'),
    floor_preference: lineScalar(yamlText, 'floor_preference'),
    orientation_preference: lineScalar(yamlText, 'orientation_preference'),
    commute_by_metro: lineBool(yamlText, 'commute_by_metro'),
    mobility_limited: lineBool(yamlText, 'mobility_limited'),
    hospital_need: lineScalar(yamlText, 'hospital_need'),
    target_districts: inlineList(yamlText, 'target_districts'),
    must_have: inlineList(yamlText, 'must_have'),
    cannot_compromise: inlineList(yamlText, 'cannot_compromise'),
    exclude: inlineList(yamlText, 'exclude'),
  });
  return { ...constraints, _source: 'profile', _errors: errors };
}

export function resolveConstraints(profileText, factConstraints) {
  if (profileText != null) return constraintsFromProfile(profileText);
  const { constraints, errors } = normalizeConstraints(factConstraints ?? {});
  return { ...constraints, _source: 'facts', _errors: errors };
}

function schoolImportant(c) {
  return c.school_weight === 'high' || c.primary_goal === 'education';
}

function keywordHits(item, obs, applied) {
  const failed = (id) => applied.some(a => a.code === id && a.delta < 0);
  const seen = (id) => applied.some(a => a.code === id);
  if (/地铁/.test(item)) {
    if (obs.metro_walk_m == null) return null;
    return obs.metro_walk_m > 1200;
  }
  if (/通勤/.test(item)) return seen('commute') ? failed('commute') : null;
  if (/电梯/.test(item)) return obs.elevator == null ? null : obs.elevator === false;
  if (/学区|学校/.test(item)) {
    if (obs.school_catchment == null) return null;
    return obs.school_catchment === 'miss';
  }
  if (/预算|总价/.test(item)) return seen('budget') ? failed('budget') : null;
  if (/面积/.test(item)) return seen('area') ? failed('area') : null;
  if (/户型/.test(item)) return seen('layout') ? failed('layout') : null;
  if (/房龄/.test(item)) return seen('age') ? failed('age') : null;
  if (/三甲|医院/.test(item)) return seen('hospital') ? failed('hospital') : null;
  return undefined;
}

function finishAdditive(base, applied, hard, minApplied, extraCap) {
  if (hard.length) {
    return { status: 'ok', score: 1, hard: true, trace: [...applied, ...hard] };
  }
  if (applied.length < minApplied) {
    return { status: 'not_evaluated', score: null, hard: false, trace: applied };
  }
  let score = base;
  for (const a of applied) score += a.delta;
  score = clampHalf(score);
  if (extraCap != null) score = Math.min(score, extraCap);
  return { status: 'ok', score, hard: false, trace: applied };
}

function scoreFit(c, o) {
  const applied = [];
  const hard = [];
  const dq = (code, detail) => hard.push({ code, delta: null, hard: true, detail });
  const add = (code, delta, detail) => applied.push({ code, delta, hard: false, detail });

  if (c.city && o.city) {
    if (namesMatch(c.city, o.city)) add('city', 0.5, `城市 ${o.city} 对上 ${c.city}`);
    else dq('city', `城市 ${o.city} 对不上 ${c.city}`);
  }
  if (o.total_price_wan != null && c.walk_away_wan != null && o.total_price_wan > c.walk_away_wan) {
    dq('over_walk_away', `总价 ${o.total_price_wan} 超过 walk-away ${c.walk_away_wan}`);
  } else if (o.total_price_wan != null && c.total_range_wan) {
    const [min, max] = c.total_range_wan;
    if (o.total_price_wan < min) add('budget', -0.5, `总价 ${o.total_price_wan} 低于区间 ${min}`);
    else if (o.total_price_wan > max) add('budget', -1, `总价 ${o.total_price_wan} 高于区间 ${max}`);
    else add('budget', 0.5, `总价 ${o.total_price_wan} 在区间内`);
  } else if (o.total_price_wan != null && c.walk_away_wan != null) {
    add('budget', 0.5, `总价 ${o.total_price_wan} 未过 walk-away`);
  }
  if (o.area_sqm != null && c.size_range_sqm) {
    const [min, max] = c.size_range_sqm;
    if (o.area_sqm >= min && o.area_sqm <= max) add('area', 0.5, `面积 ${o.area_sqm} 在区间内`);
    else {
      const bound = o.area_sqm < min ? min : max;
      const over = Math.abs(o.area_sqm - bound) / bound;
      add('area', over <= 0.1 ? -0.5 : -1, `面积 ${o.area_sqm} 越出 ${bound} ${(over * 100).toFixed(1)}%`);
    }
  }
  const wantRooms = bedrooms(c.layout);
  const gotRooms = bedrooms(o.layout);
  if (wantRooms != null && gotRooms != null) {
    if (gotRooms >= wantRooms) add('layout', 0.5, `${gotRooms} 室不少于画像 ${wantRooms} 室`);
    else add('layout', -1, `${gotRooms} 室少于画像 ${wantRooms} 室`);
  }
  if (o.commute_minutes != null && c.commute_max_minutes != null) {
    const max = c.commute_max_minutes;
    if (o.commute_minutes <= max) add('commute', 0.5, `通勤 ${o.commute_minutes} 分钟 ≤ ${max}`);
    else if (o.commute_minutes * 5 <= max * 6) add('commute', -0.5, `通勤 ${o.commute_minutes} 分钟在上限 1.2 倍内`);
    else add('commute', -1, `通勤 ${o.commute_minutes} 分钟超过上限 ${max} 的 1.2 倍`);
  }
  if (c.commute_by_metro === true && o.metro_walk_m != null && o.metro_walk_m > 1200) {
    add('metro_fit', -0.5, `依赖地铁但步行 ${o.metro_walk_m} m > 1200 m`);
  }
  if (c.elevator_required === true || c.mobility_limited === true) {
    if (o.elevator === true) add('elevator', 0.5, '有电梯');
    else if (o.elevator === false) dq('elevator', c.mobility_limited ? '行动不便但无电梯' : '画像要求电梯但没有');
  }
  if (o.age_years != null && c.building_age_max != null) {
    if (o.age_years <= c.building_age_max) add('age', 0.5, `房龄 ${o.age_years} ≤ ${c.building_age_max}`);
    else add('age', -1, `房龄 ${o.age_years} > ${c.building_age_max}`);
  }
  if (c.school_weight === 'high' || c.school_weight === 'medium') {
    if (o.school_catchment === 'match') add('school', c.school_weight === 'high' ? 1 : 0.5, '官方对口');
    else if (o.school_catchment === 'miss') add('school', -1, '确认不对口');
  }
  if (c.hospital_need === 'grade_a') {
    if (o.hospital_grade_a_km != null && o.hospital_grade_a_km <= 3) add('hospital', 0.5, `三甲 ${o.hospital_grade_a_km} km ≤ 3`);
    else if (o.hospital_grade_a_km != null) dq('hospital', `需要三甲但最近 ${o.hospital_grade_a_km} km > 3`);
  } else if (c.hospital_need === 'community') {
    if (o.community_clinic_m != null && o.community_clinic_m <= 1000) add('hospital', 0.5, `社区医疗 ${o.community_clinic_m} m`);
    else if (o.community_clinic_m != null) add('hospital', -0.5, `社区医疗 ${o.community_clinic_m} m > 1000`);
  }
  if (c.target_districts.length && o.district) {
    if (c.target_districts.some(d => namesMatch(d, o.district))) add('district', 0.5, `板块 ${o.district} 在目标内`);
    else add('district', -1, `板块 ${o.district} 不在目标内`);
  }
  if (c.min_lease_years != null && o.remaining_lease_years != null) {
    if (o.remaining_lease_years < c.min_lease_years) dq('lease', `剩余租期 ${o.remaining_lease_years} < ${c.min_lease_years}`);
    else add('lease', 0, `剩余租期 ${o.remaining_lease_years} 达到下限`);
  }
  if (o.relocation_mix === 'yes' && c.exclude.some(item => /回迁|动迁|混居/.test(item))) {
    dq('exclude_mix', '排除清单含回迁/混居，且小区混居坐实');
  }
  if (o.degree_lock === 'blocked' && schoolImportant(c)) {
    dq('degree', '学位锁定，且学区权重为 high 或主诉求是教育');
  }

  for (const item of c.must_have) {
    const hit = keywordHits(item, o, applied);
    if (hit === true) dq('must_have', `硬需求未满足：${item}`);
    else if (hit == null) {
      const st = o.must_have_status?.[item] ?? 'unknown';
      if (st === 'unmet') dq('must_have', `硬需求未满足：${item}`);
      else if (st !== 'met') applied.push({ code: 'must_have_unverified', delta: 0, hard: false, detail: `硬需求未核实：${item}` });
    }
  }
  for (const item of c.cannot_compromise) {
    const hit = keywordHits(item, o, applied);
    if (hit === true) dq('cannot_compromise', `不可让步项为负向：${item}`);
  }

  if (hard.length) return { status: 'ok', score: 1, hard: true, trace: [...applied, ...hard] };
  const scoring = applied.filter(a => a.code !== 'must_have_unverified');
  if (scoring.length < 1) return { status: 'not_evaluated', score: null, hard: false, trace: applied };
  let score = 3;
  for (const row of scoring) score += row.delta;
  return { status: 'ok', score: clampHalf(score), hard: false, trace: applied };
}

function priceFromBp(bp) {
  if (bp <= -800) return { score: 5, band: 'deep_discount' };
  if (bp <= -300) return { score: 4.5, band: 'discount' };
  if (bp <= 300) return { score: 4, band: 'near' };
  if (bp <= 800) return { score: 3, band: 'premium' };
  if (bp <= 1500) return { score: 2, band: 'high' };
  return { score: 1, band: 'extreme' };
}

export function priceBandFromPremium(ask, anchor) {
  const bp = Math.round((ask - anchor) / anchor * 10000);
  return { bp, ...priceFromBp(bp) };
}

function scorePrice(o, errors) {
  const tier = o.anchor_tier ?? null;
  if (tier === 'none' || tier == null || o.ask_unit_price == null || o.anchor_unit_price == null) {
    return { status: 'not_evaluated', score: null, hard: false, trace: [], band: null };
  }
  const ratio = o.ask_unit_price / o.anchor_unit_price;
  if (ratio >= 50 || ratio <= 0.02) {
    pushError(errors, 'observations.unit_mismatch');
    return { status: 'invalid', score: null, hard: false, trace: [], band: null };
  }
  const priced = priceBandFromPremium(o.ask_unit_price, o.anchor_unit_price);
  let score = priced.score;
  const caps = [];
  if (tier === 'listing') caps.push('listing');
  if (o.anchor_n == null || o.anchor_n <= 1) caps.push(o.anchor_n == null ? 'n_missing' : 'n1');
  if (caps.length) score = Math.min(score, PRICE_WEAK_CAP);
  const detail = `${priced.bp}bp band=${priced.band} tier=${tier} n=${o.anchor_n ?? 'missing'}${caps.length ? ` cap=${caps.join('+')}` : ''}`;
  return {
    status: 'ok', score, hard: false, band: priced.band,
    trace: [{ code: 'premium', delta: null, hard: false, detail }],
  };
}

function scoreLocation(o) {
  const applied = [];
  const add = (code, delta, detail) => applied.push({ code, delta, hard: false, detail });
  if (o.metro_walk_m != null && o.metro_walk_m <= 800) add('metro', 1, `地铁步行 ${o.metro_walk_m} m ≤ 800`);
  else if (o.metro_walk_m != null && o.metro_walk_m <= 1200) add('metro', 0.5, `地铁步行 ${o.metro_walk_m} m ≤ 1200`);
  else if (o.metro_walk_m != null && o.bus_walk_m != null && o.bus_walk_m <= 1000) add('metro', 0, `地铁 ${o.metro_walk_m} m，公交 ${o.bus_walk_m} m 内`);
  else if (o.metro_walk_m != null) add('metro', -0.5, `地铁步行 ${o.metro_walk_m} m > 1200 且无近公交`);
  else if (o.bus_walk_m != null) add('metro', o.bus_walk_m <= 1000 ? 0 : -0.5, `公交步行 ${o.bus_walk_m} m`);
  if (o.school_catchment === 'match') add('school', 0.5, '官方对口');
  else if (o.school_catchment === 'miss') add('school', -0.5, '确认不对口');
  if (o.hospital_grade_a_km != null && o.hospital_grade_a_km <= 3) add('medical', 0.5, `三甲 ${o.hospital_grade_a_km} km`);
  else if (o.community_clinic_m != null && o.community_clinic_m <= 1000) add('medical', 0, `社区医疗 ${o.community_clinic_m} m`);
  else if (o.hospital_grade_a_km != null || o.community_clinic_m != null) add('medical', -0.5, '三甲与社区医疗都偏远或缺失一侧且另一侧不达标');
  if (o.daily_shop_m != null && o.daily_shop_m <= 800 && o.mall_km != null && o.mall_km <= 3) add('shop', 0.5, `菜场 ${o.daily_shop_m} m 且商场 ${o.mall_km} km`);
  else if (o.daily_shop_m != null) add('shop', o.daily_shop_m <= 1000 ? 0 : -0.5, `菜场 ${o.daily_shop_m} m`);
  if (o.nuisance && o.nuisance !== 'none') add('environment', -1, `嫌恶设施 ${o.nuisance}`);
  else if (o.nuisance === 'none' && o.park_walk_m != null && o.park_walk_m <= 1000) add('environment', 0.5, `无嫌恶，公园 ${o.park_walk_m} m`);
  else if (o.nuisance === 'none') add('environment', 0, '明确无嫌恶设施');
  if (o.planning === 'approved_transit') add('planning', 0.5, '已批在建轨交');
  else if (o.planning === 'approved_harm') add('planning', -0.5, '已批遮挡或抛压');
  else if (o.planning === 'concept_only') add('planning', 0, '规划仅概念，不加分');
  return finishAdditive(3, applied, [], 2, null);
}

function floorPrefDelta(pref, floor) {
  if (!pref || !floor) return null;
  let delta = 0;
  let hit = false;
  if (/不顶|非顶|不要顶/.test(pref)) {
    hit = true;
    if (floor === 'top') delta -= 0.5;
  }
  if (/不一楼|不底|不要一|不要底/.test(pref)) {
    hit = true;
    if (floor === 'bottom') delta -= 0.5;
  }
  if (/低楼层|低层/.test(pref)) {
    hit = true;
    if (floor === 'low' || floor === 'bottom') delta += 0.5;
    else if (floor === 'high' || floor === 'top') delta -= 0.5;
  }
  if (/高楼层|高层/.test(pref) && !/低楼层|低层/.test(pref)) {
    hit = true;
    if (floor === 'high') delta += 0.5;
    else if (floor === 'low' || floor === 'bottom') delta -= 0.5;
  }
  return hit ? delta : null;
}

function scoreProperty(c, o) {
  const applied = [];
  const add = (code, delta, detail) => applied.push({ code, delta, hard: false, detail });
  if (o.age_years != null) {
    const age = o.age_years;
    const delta = age <= 10 ? 0.5 : age <= 20 ? 0 : age <= 30 ? -0.5 : -1;
    add('age', delta, `房龄 ${age} 年`);
  }
  if (o.floor_band) {
    const base = (o.floor_band === 'top' || o.floor_band === 'bottom') ? -0.5 : 0;
    add('floor', base, `楼层 ${o.floor_band}`);
    const pref = floorPrefDelta(c.floor_preference, o.floor_band);
    if (pref != null) add('floor_pref', pref, `楼层相对画像「${c.floor_preference}」`);
  }
  if (c.orientation_preference && o.orientation) {
    const pref = c.orientation_preference;
    const obs = o.orientation;
    if (pref.includes('南北')) add('orientation', obs.includes('南北') ? 0.5 : -0.5, `朝向 ${obs} / 画像要南北`);
    else if (pref.includes('南')) add('orientation', obs.includes('南') ? 0.5 : -0.5, `朝向 ${obs} / 画像要南`);
  }
  if (o.layout_defect === 'none') add('layout_defect', 0.5, '户型无暗间/拆改/违建');
  else if (o.layout_defect === 'minor') add('layout_defect', -0.5, '户型合法但有缺陷');
  else if (o.layout_defect === 'major') add('layout_defect', -1.5, '暗间、拆承重或违建');
  if (o.elevator === true) add('elevator', 0.5, '有电梯');
  else if (o.elevator === false) add('elevator', -0.5, '无电梯');
  if (o.mgmt === 'branded') {
    if (!o.mgmt_brand || !MGMT_BRANDS.some(b => o.mgmt_brand.includes(b))) {
      return { status: 'invalid', score: null, hard: false, trace: [], error: 'observations.mgmt_brand' };
    }
    add('mgmt', 0.5, `品牌物业 ${o.mgmt_brand}`);
  } else if (o.mgmt === 'ordinary') add('mgmt', 0, '普通物业');
  else if (o.mgmt === 'poor') add('mgmt', -0.5, '物业失修或收缴差');
  if (o.illegal_area === true) add('illegal_area', -1, '违建面积坐实');
  else if (o.illegal_area === false) add('illegal_area', 0, '无违建面积');
  return finishAdditive(3, applied, [], 2, null);
}

function scoreRisk(c, o) {
  const applied = [];
  const hard = [];
  const add = (code, delta, detail) => applied.push({ code, delta, hard: false, detail });
  const dq = (code, detail) => hard.push({ code, delta: null, hard: true, detail });
  if (o.title === 'seized') dq('title', '查封');
  else if (o.title === 'encumbrance') add('title', -1, '抵押未注销');
  else if (o.title === 'clean') add('title', 0, '产权清楚');
  if (o.transfer === 'blocked') dq('transfer', '无法过户');
  else if (o.transfer === 'ok') add('transfer', 0, '可过户');
  if (o.accident === 'confirmed') dq('accident', '事故房坐实');
  else if (o.accident === 'none_found') add('accident', 0, '已查且未发现事故');
  if (o.eligibility === 'fail') dq('eligibility', '购房资格不符');
  else if (o.eligibility === 'unconfirmed') add('eligibility', -1, '资格未确认');
  else if (o.eligibility === 'ok') add('eligibility', 0, '资格符合');
  if (o.tenure === 'fail') dq('tenure', '产权形态硬伤');
  if (o.degree_lock === 'caution') add('degree', -0.5, '学位占用但有释放期');
  else if (o.degree_lock === 'blocked') {
    add('degree', -1, schoolImportant(c) ? '学位锁定且学区是主需求' : '学位锁定');
  }
  if (o.relocation_mix === 'yes' && !c.exclude.some(item => /回迁|动迁|混居/.test(item))) {
    add('relocation', -0.5, '混居，画像未排除');
  }
  if (hard.length) return { status: 'ok', score: 1, hard: true, trace: [...applied, ...hard] };
  const core = ['title', 'transfer', 'accident', 'eligibility'];
  const known = core.filter(k => o[k] != null).length;
  if (known < 2) return { status: 'not_evaluated', score: null, hard: false, trace: applied };
  let extraCap = null;
  if (core.some(k => o[k] == null) || o.title === 'encumbrance' || o.eligibility === 'unconfirmed') extraCap = 3;
  return finishAdditive(5, applied, [], 1, extraCap);
}

function emptyScores() {
  return {
    score_fit: null, score_price: null, score_location: null, score_property: null, score_risk: null,
    score_global: null, score_rules: SCORE_RULES,
  };
}

function field(dim) {
  if (!dim || dim.status !== 'ok') return 'not_evaluated';
  return dim.score;
}

function invalidResult(errors) {
  return {
    ok: false,
    schema: SCORE_SCHEMA,
    score_rules: SCORE_RULES,
    scores: emptyScores(),
    hard_dq_hit: false,
    hard_dq_reasons: [],
    risk_tier: null,
    conclusion: '',
    price_band: null,
    global_inputs: [],
    trace: {},
    errors,
  };
}

export function scoreListing({ constraints = {}, observations = {} } = {}) {
  const normC = constraints._source ? { constraints, errors: constraints._errors ?? [] } : normalizeConstraints(constraints);
  const normO = normalizeObservations(observations);
  const errors = [...(normC.errors ?? []), ...normO.errors];
  if (errors.length) return invalidResult(errors);
  const c = normC.constraints ?? constraints;
  const o = normO.observations;
  const fit = scoreFit(c, o);
  const price = scorePrice(o, errors);
  if (errors.length) return invalidResult(errors);
  const location = scoreLocation(o);
  const property = scoreProperty(c, o);
  if (property.error) return invalidResult([property.error]);
  const risk = scoreRisk(c, o);
  const dims = { fit, price, location, property, risk };
  const hardReasons = [];
  for (const dim of Object.values(dims)) {
    for (const row of dim.trace) if (row.hard) hardReasons.push(row.code);
  }
  const hard = hardReasons.length > 0;
  const globalInputs = Object.entries(dims).filter(([, d]) => d.status === 'ok').map(([k]) => k);
  let scoreGlobal = 'not_evaluated';
  if (hard && globalInputs.length < MIN_DIMS_FOR_GLOBAL) scoreGlobal = GLOBAL_CAP;
  else if (globalInputs.length >= MIN_DIMS_FOR_GLOBAL) {
    const mean = globalInputs.reduce((s, k) => s + dims[k].score, 0) / globalInputs.length;
    scoreGlobal = round1(mean);
    if (hard) scoreGlobal = Math.min(scoreGlobal, GLOBAL_CAP);
  }
  let riskTier = null;
  if (risk.status === 'ok') {
    if (risk.hard || risk.score <= 2) riskTier = 'high';
    else if (risk.score <= 3.5) riskTier = 'caution';
    else riskTier = 'low';
  }
  let conclusion = '';
  if (scoreGlobal !== 'not_evaluated') {
    if (hard || scoreGlobal < BAND_COND) conclusion = 'pass';
    else if (scoreGlobal >= BAND_STRONG) conclusion = 'strong_buy';
    else if (scoreGlobal >= BAND_REC) conclusion = 'worth_viewing';
    else conclusion = 'conditional';
  }
  return {
    ok: true,
    schema: SCORE_SCHEMA,
    score_rules: SCORE_RULES,
    scores: {
      score_fit: field(fit),
      score_price: field(price),
      score_location: field(location),
      score_property: field(property),
      score_risk: field(risk),
      score_global: scoreGlobal,
      score_rules: SCORE_RULES,
    },
    hard_dq_hit: hard,
    hard_dq_reasons: hardReasons,
    risk_tier: riskTier,
    conclusion,
    price_band: price.band ?? null,
    global_inputs: globalInputs,
    trace: {
      fit: fit.trace, price: price.trace, location: location.trace, property: property.trace, risk: risk.trace,
    },
    errors: [],
  };
}
