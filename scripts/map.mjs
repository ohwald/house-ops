#!/usr/bin/env node
// map.mjs — 生成并在地图（高德地图）上可视化聚合决策房源
// 用法:
//   node scripts/map.mjs        # 生成单文件静态页面 data/map.html
//   npm run map                 # 快捷方式
//
// 页面是纯静态的：数据内联进 HTML，不起任何本地服务，也不接受写请求。
// 要改需求画像，在页面里导出 YAML，然后让 agent 写回 config/profile.yml。
// 合并/归一/预计算逻辑在 lib/map-view-model.mjs（纯视图模型）；本文件只做 IO 与 CLI。

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadWorkspaceData } from './lib/data.mjs';
import { buildMapViewModel } from './lib/map-view-model.mjs';
import { renderMapHtml } from './lib/map-html.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GEO_CACHE_PATH = join(ROOT, 'data', 'geo-cache.json');
const DEFAULT_OUT_PATH = join(ROOT, 'data', 'map.html');

// 命令行参数解析
const args = process.argv.slice(2);
const isHelp = args.includes('--help') || args.includes('-h');

if (isHelp) {
  console.log(`
house-ops 地图决策中枢

用法:
  node scripts/map.mjs        # 生成静态页面 data/map.html
  npm run map                 # 快捷方式

选项:
  --out <file>   自定义生成的 HTML 输出路径 (默认: data/map.html)
  --help, -h     查看帮助说明

页面是纯静态的：数据内联在 HTML 里，不起本地服务、不接受写请求。
要修改需求画像，请在页面里导出 YAML，再交给 agent 写回 config/profile.yml。
`);
  process.exit(0);
}

// --serve 已移除：本地服务会暴露画像数据，改为纯静态页面（迁移期给出明确提示）
if (args.includes('--serve')) {
  console.log('⚠️  --serve 已移除：地图现在是纯静态页面，不再启动本地服务。');
  console.log('    直接打开生成的 data/map.html 即可；修改画像请在页面导出 YAML 后交给 agent。');
  process.exit(1);
}

let outPath = DEFAULT_OUT_PATH;
const outIdx = args.indexOf('--out');
if (outIdx !== -1 && args[outIdx + 1]) {
  outPath = resolve(process.cwd(), args[outIdx + 1]);  // resolve：绝对路径按绝对语义处理
}

// 读取本地地理编码缓存（缺失/坏 JSON → 空缓存，不崩溃）
async function loadGeoCache(cachePath) {
  try {
    return JSON.parse(await readFile(cachePath, 'utf8'));
  } catch {
    return {};
  }
}

// 聚合数据加载（IO 层；合并/预计算在 lib/map-view-model.mjs，可独立测试）
async function loadFullData() {
  let geoCache = await loadGeoCache(GEO_CACHE_PATH);
  if (Object.keys(geoCache).length === 0) {
    geoCache = await loadGeoCache(join(ROOT, 'data', '.geo-cache.json')); // 旧版缓存文件名兜底
  }

  const { reports, watchlist, intents, trendInfo, rawProfile } = await loadWorkspaceData(ROOT);

  return buildMapViewModel({
    reports, watchlist, intents, trendInfo, rawProfile, geoCache,
    amapKey: process.env.AMAP_KEY || '',
    amapSecurity: process.env.AMAP_SECURITY || '',
  });
}

async function main() {
  const data = await loadFullData();
  const html = renderMapHtml({ initialData: data });

  // 确保目录存在并写入静态 HTML
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, html, 'utf8');
  console.log(`✅ 地图决策页面已生成: ${outPath}`);
  console.log(`💡 直接在浏览器中打开该文件即可；房源数据有更新时重新运行 npm run map。`);
}

main().catch(err => {
  console.error('❌ 地图生成失败:', err.message);
  process.exit(1);
});
