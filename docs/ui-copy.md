# UI 文案规范（docs/ui-copy.md）

面向 house-ops 所有用户可见界面文案：`scripts/lib/map-html.mjs`（页面骨架）、
`scripts/lib/map-page.mjs`（交互逻辑与动态文案）、`scripts/dashboard.mjs`（Ink TUI）、
以及未来新增的任何 TUI/地图/报告界面。**只约束用户可见字符串；代码注释、字段名、
JS payload、日志（stderr 调试）不受此约束。**

## 原则

1. **口语化、面向购房者**：文案读者是想买房的人，不是工程师。用短句、说人话、给出动作指引。
2. **内部术语禁止出现在用户可见文案**。包括但不限于：
   `GLOBAL`、`hard_dq`、`DQ`、`provenance`、`Machine Summary`、`SoT`、`ADR-`、`T1-T4`、
   `evaluate`/`scan` 等模式名、字段名（`score_global`、`watchlist.md` 文件名等）。
3. **专业概念翻译成人话**（对照表）：

| 内部/专业说法 | 用户可见文案 |
|---|---|
| 画像（profile） | 需求 |
| 一票否决 / 硬性 DQ / 硬伤 | 有硬伤不推荐 |
| as_of / 快照时间 | 数据日期 |
| 专业图层 | 地图图层 |
| 轨交 | 地铁 |
| 产业核 | 产业园区 |
| 第一梯队 | 优先推荐 |
| 备选对照 | 备选 |
| 高代价 / 硬伤（分层名） | 有硬伤 |
| 盘口温度 / 趋势快照过期 | 趋势数据 / 趋势数据已过期（数据日期 …） |
| watchlist 小区意向表 | 关注清单里的意向小区 |
| 「先跑 node scripts/… build」 | 让 agent 刷新后显示 |

4. **可执行指引优先于术语堆砌**：空态文案要告诉用户下一步做什么（如「先在需求里填工作地点」、
   「让 agent 登记即可」），而不是报内部错误或提脚本命令。

## 工具与守卫结论

- Vale / textlint 这类 linter 需要自配完整中文规则，且对「AI 味 / 术语泄漏」的判断并不可靠
  （它们按英文 style 规则设计，中文口语化判断基本靠运气）。本仓库**不引入**此类依赖。
- 采用「本规范 + 人工改写 + selftest 守卫断言」三件套：
  `scripts/selftest.mjs` 会对生成的 `map.html` 的可见文案节点
  （剔除 `<script>`/`<style>`/注释后扫描）检查禁止词表
  （`GLOBAL`、`hard_dq`、`DQ`、`provenance`、`Machine Summary`、`SoT`、`ADR-`），
  任何术语回流会直接让 selftest 失败。新增用户可见界面时按同样方式接入守卫。
