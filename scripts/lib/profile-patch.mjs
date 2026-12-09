// profile-patch.mjs — 画像表单 patch → 保真 YAML 的纯实现
// Node 测试与地图页共用同一份实现；地图页通过 profilePatchScript() 注入函数源码，
// 避免在 PAGE_SCRIPT 外层模板里再维护一套带二次转义的正则/字符串副本。

import { PROFILE_FIELDS } from './profile.mjs';

export function serializeProfileValue(f, v) {
  if (f.kind === 'array2') return `${v?.[0] ?? ''}, ${v?.[1] ?? ''}`;
  if (f.kind === 'bool') return v ? 'true' : 'false';
  if (f.kind === 'number' || f.kind === 'numberOrNull') {
    return (v === null || v === undefined || v === '') ? 'null' : String(v);
  }
  return String(v ?? '');
}

/**
 * 将契约字段 patch 合并进 YAML 原文：保留注释、缩进、数组括号与未知字段。
 * 原文缺字段时显式放入 missing；空原文则按契约段序合成最小 YAML。
 */
export function applyProfilePatchToYaml(text, patch) {
  const base = String(text ?? '');
  const applied = [], missing = [];
  if (!base.trim()) {
    const lines = [];
    let lastSection = null;
    PROFILE_FIELDS.forEach((f) => {
      const sp = patch[f.section];
      if (!sp || sp[f.key] === undefined) return;
      if (f.section !== lastSection) { lines.push(`${f.section}:`); lastSection = f.section; }
      const value = serializeProfileValue(f, sp[f.key]);
      lines.push(`  ${f.key}: ${f.kind === 'array2' ? `[${value}]` : value}`);
      applied.push(`${f.section}.${f.key}`);
    });
    return { text: `${lines.join('\n')}\n`, applied, missing };
  }

  const lines = base.split('\n');
  PROFILE_FIELDS.forEach((f) => {
    const sp = patch[f.section];
    if (!sp || sp[f.key] === undefined) return;
    const prefix = `  ${f.key}:`;
    const index = lines.findIndex((line) => line.startsWith(prefix));
    if (index < 0) { missing.push(`${f.section}.${f.key}`); return; }
    const line = lines[index];
    const colon = line.indexOf(':');
    let start = colon + 1;
    while (line[start] === ' ' || line[start] === '\t') start++;
    const value = serializeProfileValue(f, sp[f.key]);
    if (f.kind === 'array2') {
      const close = line.indexOf(']', start);
      if (close < 0) { missing.push(`${f.section}.${f.key}`); return; }
      lines[index] = `${line.slice(0, start)}[${value}${line.slice(close)}`;
    } else {
      const hash = line.indexOf('#', start);
      const end = hash < 0 ? line.length : hash;
      const content = line.slice(start, end);
      const trailing = content.slice(content.trimEnd().length);
      lines[index] = line.slice(0, start) + value + trailing + (hash < 0 ? '' : line.slice(hash));
    }
    applied.push(`${f.section}.${f.key}`);
  });
  return { text: lines.join('\n'), applied, missing };
}

// 浏览器只接受文本源码；PROFILE_FIELDS 由 map-html.mjs 注入同名全局常量。
export function profilePatchScript() {
  return `${serializeProfileValue.toString()}\n${applyProfilePatchToYaml.toString()}`;
}
