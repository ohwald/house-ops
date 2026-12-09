// lib/cli.mjs — CLI 脚手架小件：旗标解析 / 仓库根解析 / 存在性检查（零依赖，Node ≥18）。
// 只收真正被多个脚本重复的代码；各脚本的子命令分派、参数校验、输出格式留在调用方。

import { stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// 读 `--name <value>`：值必须存在且不是下一个旗标（`--name --other` 视为无值）。
// 统一用 `i >= 0`：旧实现里 `i > 0` 会让旗标排在 argv 首位时被漏读（trend.mjs 的历史怪癖）。
export function flag(argv, name, fallback = null) {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
}

// 仓库根解析：显式 `--root <dir>` 优先，其次调用方给的 defaultRoot，
// 都没有就按「脚本目录的上一级」推断（scripts/x.mjs 与 tools/x.mjs 都恰好深一层）。
export function resolveRoot(importMetaUrl, args = [], { defaultRoot } = {}) {
  return flag(args, 'root') ?? defaultRoot ?? join(dirname(fileURLToPath(importMetaUrl)), '..');
}

export async function exists(path) {
  try { await stat(path); return true; } catch { return false; }
}
