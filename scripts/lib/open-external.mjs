// open-external.mjs — 安全打开外部 URL 或工作区内文件（dashboard 与测试共用）
// 外部目标绝不拼进 shell 字符串；http(s) 交给浏览器，其余仅允许工作区内真实存在的文件。

import { execFile as nodeExecFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HTTP_URL = /^https?:\/\//i;
const ANY_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * @param {string} target URL / file:// / 工作区内相对路径
 * @param {object} options 测试可注入 root、execFile、fileExists、platform、onError
 */
export function openExternal(target, {
  root = process.cwd(),
  execFile = nodeExecFile,
  fileExists = existsSync,
  platform = process.platform,
  onError = (message) => console.error(message),
} = {}) {
  if (!target) return;
  const raw = String(target).trim();
  let openArg = null;

  if (HTTP_URL.test(raw)) {
    openArg = raw;
  } else if (/^file:\/\//i.test(raw) || !ANY_SCHEME.test(raw)) {
    let abs = raw;
    let tail = '';
    if (/^file:\/\//i.test(raw)) {
      const u = new URL(raw);
      tail = u.search + u.hash;
      abs = fileURLToPath(u.href.slice(0, u.href.length - tail.length));
    } else {
      abs = resolve(root, raw);
    }
    if (!(abs === root || abs.startsWith(root + sep)) || !fileExists(abs)) {
      onError(`⛔ 拒绝打开（不在工作区内或文件不存在）: ${raw.slice(0, 80)}`);
      return;
    }
    openArg = pathToFileURL(abs).href + tail;
  } else {
    onError(`⛔ 拒绝打开（只允许 http/https 与工作区内文件）: ${raw.slice(0, 80)}`);
    return;
  }

  const cmd = platform === 'darwin' ? 'open' : platform === 'win32' ? 'cmd' : 'xdg-open';
  execFile(cmd, platform === 'win32' ? ['/c', 'start', '', openArg] : [openArg],
    (err) => { if (err) onError(`打开失败: ${err.message}`); });
}
