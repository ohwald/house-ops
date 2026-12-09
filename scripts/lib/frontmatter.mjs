// frontmatter.mjs — SKILL.md 顶层 frontmatter 的最小共享解析器
// 只解析 `key: value` 顶层标量；块标量（>-）只判键存在，不解析值。
// 分发副本与打包器共用，避免 selftest 复制一份解析逻辑。

export function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const out = {};
  for (const line of m[1].split('\n')) {
    const kv = /^([a-z][a-z0-9_-]*):(.*)$/i.exec(line);
    if (kv) out[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return out;
}