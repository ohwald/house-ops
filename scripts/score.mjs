#!/usr/bin/env node
// score.mjs — 六维评分 CLI（零依赖，Node ≥18）
// 口径 SoT：modes/_shared.md「评分公式」；实现 scripts/lib/score.mjs。
//
// 用法:
//   node scripts/score.mjs --facts <观测.json> [--profile <profile.yml>]
//
// --profile 存在时约束只读画像，忽略 JSON 里的 constraints（防止把 walk-away 写松）。
// stdout 是 JSON。exit 0 = 已出分（某一维可以是 not_evaluated）；exit 2 = 观测/画像不合法，没有分数。

import { readFile } from 'node:fs/promises';
import { flag } from './lib/cli.mjs';
import { scoreListing, resolveConstraints } from './lib/score.mjs';

const args = process.argv.slice(2);
const factsPath = flag(args, 'facts');
const profilePath = flag(args, 'profile');

function fail(errors) {
  console.log(JSON.stringify({ ok: false, errors }, null, 2));
  process.exit(2);
}

if (!factsPath) {
  fail(['usage: node scripts/score.mjs --facts <观测.json> [--profile <profile.yml>]']);
}

let raw;
try {
  raw = await readFile(factsPath, 'utf8');
} catch {
  fail([`facts_unreadable:${factsPath}`]);
}
let facts;
try {
  facts = JSON.parse(raw);
} catch {
  fail(['facts_json']);
}
if (facts == null || typeof facts !== 'object' || Array.isArray(facts)) fail(['facts_json']);

let profileText = null;
if (profilePath) {
  try {
    profileText = await readFile(profilePath, 'utf8');
  } catch {
    fail([`profile_unreadable:${profilePath}`]);
  }
}

const constraints = resolveConstraints(profileText, facts.constraints);
if (constraints._errors?.length) fail(constraints._errors);
const result = scoreListing({ constraints, observations: facts.observations ?? {} });
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(2);
