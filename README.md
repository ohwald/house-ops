<div align="center">

# house-ops

**Drive your agent, choose the right home.**

A terminal-first house-hunting workspace that runs inside your coding agent — Claude Code, Codex, ZCode, Cursor, any agent that reads `AGENTS.md`. Your needs, local policy, urban planning and market movement, folded into one decision system: it scans, cross-checks and scores, then lands Markdown reports and a TUI console. Every number is sourced. The call stays yours.

[![CI](https://github.com/ohwald/house-ops/actions/workflows/ci.yml/badge.svg)](https://github.com/ohwald/house-ops/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%E2%89%A518-brightgreen)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![PRs Welcome](https://img.shields.io/badge/PRs-welcome-ff69b4)

**English** · [中文](#中文)

</div>

## What it is

house-ops is not an application — it is a **skills + modes + scripts** layer your coding agent executes:

- **No runtime of its own.** Your agent is the runtime. There is no server to deploy, no account, no cloud sync; your data stays in `data/` and `reports/` inside your repo.
- **Deterministic work is scripted.** Platform detection, price normalization, cross-validation, verification tables, statistics: zero-dependency Node ≥18 scripts. Tokens go to judgment, not arithmetic.
- **Reports are plain files.** Every evaluation lands in `reports/{NNN}-{小区}-{日期}.md` with a machine-readable summary block, so the TUI, `stats`, and the map all read the same source of truth.

## Install

```bash
npx skills add ohwald/house-ops
```

That installs the skill into your agent's own skill directory — Claude Code, Codex, Cursor, ZCode, OpenCode and
70+ more ([skills.sh](https://skills.sh/ohwald/house-ops)). The skill folder mirrors the repository
(`modes/`, `scripts/`, `scrapers/`, `templates/`, `config/`, `docs/`), so the installed copy is self-contained:
every mode and every script works after install. `npm install` inside the installed folder is only needed for
the TUI (`npm run dashboard`). On Windows, clone with `git config core.symlinks true` so those mirrors are
real symlinks rather than text files.

For the OpenClaw crowd there is a reviewed listing on ClawHub:

```bash
clawhub install house-ops
```

Or browse it first: [clawhub.ai/ohwald/skills/house-ops](https://clawhub.ai/ohwald/skills/house-ops).

Claude Code users can also take it as a plugin instead:

```bash
/plugin marketplace add ohwald/house-ops
/plugin install house-ops@ohwald
```

Codex reads the same marketplace, so its CLI works too:

```bash
codex plugin marketplace add ohwald/house-ops
codex plugin add house-ops@house-ops
```

WorkBuddy installs from its own skill market — search for **买房决策助手 / House Ops** once the listing is live.
The upload package is a self-contained ZIP (top level must be `house-ops/`, ≤3MB):

```bash
node tools/package-skill-wb.mjs   # → dist/house-ops-<version>.zip
```

In market-managed installs (`~/.workbuddy/skills/house-ops`, `~/.claude/skills/house-ops`, …) your writable
state lives at `~/house-ops-data` instead of inside the skill folder, so a skill upgrade cannot wipe your
profile, reports or viewing notes; `scripts/wb-setup.mjs` sets that up once and is idempotent.

The market only accepts `root/one-directory/file` — a third level makes it reject the whole ZIP, so the
upload copy is flattened: `scripts/lib/` is lifted to `lib/`, `docs/markets/eu.md` becomes
`docs/markets-eu.md`, and `templates/actions/` moves up one level, with relative imports and documented
paths rewritten to match. The script then re-reads the ZIP's real entries and resolves every relative
import, so a newly added third-level directory fails the build instead of failing the upload. The
repository and the ClawHub package keep their original layout.

Inside this repository the skill is already wired up through `.claude/skills/`, so installing the plugin is only
needed when you want house-ops in *another* project. Prefer to clone instead?

```bash
git clone https://github.com/ohwald/house-ops.git && cd house-ops
```

## Works with your agent

The skill entry point is `.agents/skills/house-ops/SKILL.md`. `.claude/skills/house-ops` and `.zcode/skills/house-ops` are symlinks to it — **point any other agent's skill directory at the same folder and it gets the same routing**, or just let the agent read the root `AGENTS.md`.

Inside an agent session:

```text
/house-ops intake        # slash command form
```

…or plain language — the semantic routing table in `AGENTS.md` maps intent to modes:

```text
> triage this listing for me: https://…
> compare 001 and 003
> check the plumbing clauses in this contract draft
```

| Command | What it does |
|---|---|
| `/house-ops intake` | Interview-driven profile: budget, family, school timeline → derived needs & one-vote vetoes |
| `/house-ops triage` | 60-second screening: three questions against your profile |
| `/house-ops scan` | Detect platform, extract listing fields, verify authenticity, collect deal-price anchors, cross-platform dedupe, price history |
| `/house-ops evaluate` | Six-dimension report with sourced numbers + a Global score |
| `/house-ops deep-dive` | Six-axis research on top listings (≥4.0): price history, nuisances, policy, competitors, deal safety, life circle |
| `/house-ops compare` | Multi-listing matrix with scenario trade-offs |
| `/house-ops visit` | Tailored viewing checklist + post-viewing debrief |
| `/house-ops negotiate` | Verification checklist, negotiation room from deal anchors, staged offers, message drafts |
| `/house-ops contract` | 13-point walkthrough of purchase agreements & contracts |
| `/house-ops watchlist` | Candidate list with scores, risk, notes (voided listings auto-hidden) |
| `/house-ops stats` | Score distributions, drop-out analysis, authenticity warnings |
| `/house-ops map` | *(optional, GUI)* decision map — see below |
| `/house-ops doctor` | Repo & data health self-check (`npm run doctor` — no AI needed) |

Pasting a listing link with no command runs `evaluate` by default. `/house-ops` with no argument prints the discovery menu.

## TUI report console

```bash
npm install          # only needed for the TUI (ink + react); the script layer itself is zero-dependency
npm run dashboard
# equivalent: node scripts/dashboard.mjs [PROJECT_ROOT]
```

An [Ink](https://github.com/vadimdemedes/ink) terminal interface reading `reports/` and `data/watchlist.md`: summary header (report count, candidate count, average score), sortable watchlist table (编号 / 小区 / 板块 / 总价 / 评分 / 风险 with a cursor row), score histogram, Top-3 ranked picks, and a full report reader.

| Key | Action |
|---|---|
| `↑` `↓` (or `k` `j`) | Move the cursor |
| `i` | Open the selected property's report in an embedded scroll reader (`↑` `↓` lines, `PgUp`/`PgDn` pages) |
| `p` | Cycle sort: score → number → price |
| `r` | Reload data from disk |
| `o` | Open the original listing URL (or the report file) in your default app |
| `Enter` / `m` | Locate the selected property in the optional map (starts it if needed) |
| `q` / `Esc` | Back to the list / quit |

Non-TTY (piped to a file or CI) prints one static plain-text frame — same data, no interactivity. Listings marked `void` are filtered at the shared data layer (ADR-0002), so the TUI, `stats`, and the map can never disagree.

Below is a real frame rendered from the bundled sample data (`docs/examples/fixture/` — synthetic communities, no real listings). The UI itself is Chinese:

```text
house-ops 购房操作台  2026-10-04  ·  评估报告 5 份 · 候选 5 套 · 均分 3.70

 关注清单 [按综合评分高→低] (上下移动) ───────────────────
   编号   小区/项目       板块              总价万  评分    风险
▶  001    云栖里          上海/浦东金桥     535     4.5     低
   002    澜庭雅苑        上海/闵行莘庄南   480     4.1     低
   ⚠ 003  明湖半岛        上海/松江大学城   520     3.8     中
   ⚠ 004  锦绣年华        上海/嘉定新城     510     3.6     中
   005    梧桐郡          上海/浦东周浦     480     2.5     高

 综合评分分布 ────────────────────────────────────────────
<3.0     █ 1
3.0-3.5  ·
3.5-4.0  ██ 2
4.0-4.5  █ 1
4.5+     █ 1

 Top 高分房源 ────────────────────────────────────────────
1. 001 云栖里  评分 4.5  强推
2. 002 澜庭雅苑  评分 4.1  值得看
3. 003 明湖半岛  评分 3.8  看情况

┌──────────────────────────────────────────────────────────────────────────────┐
│ ↑/↓: 移动 · Enter/m: 地图定位 · i: 报告 · o: 挂牌页 · p: 排序 · r: 刷新 · q: │
│  退出                                                                        │
└──────────────────────────────────────────────────────────────────────────────┘
```

The sample watchlist has a sixth row marked ⛔ (fabricated listing) — it never reaches the table, because void data is filtered at the shared data layer. Reproduce the frame yourself:

```bash
npm install && COLUMNS=90 node scripts/dashboard.mjs docs/examples/fixture
```

A full sample evaluation report: [`docs/examples/fixture/reports/001-yunqili-2026-10-04.md`](docs/examples/fixture/reports/001-yunqili-2026-10-04.md).

## Terminal commands

These run without any agent involved:

| Command | What it does |
|---|---|
| `node scripts/doctor.mjs [PROJECT_ROOT]` | Repo & data health check — exit 0 healthy (⚠️ allowed), exit 1 on a blocking issue |
| `node scripts/selftest.mjs` | Golden tests for the scan & decision layer — exit 0 pass, exit 1 failure |
| `node scripts/stats.mjs [PROJECT_ROOT]` | Score distribution, dimension-level weak spots, authenticity warnings |
| `node scripts/reserve-report-num.mjs` | Atomically allocate the next report number (`001`, `002`, …) |
| `node scripts/trend.mjs build` / `show <community>` | Weekly order-book marginal index per community from rescan history — honest `not_enough_data` during cold start |
| `node scripts/rent.mjs --price <whole> --rent <whole/month>` | Price-to-rent ratio, static payback years, gross rental yield — listing-tier only, never a deal anchor |
| `node scripts/score.mjs --facts <obs.json> [--profile <yml>]` | Six-dimension scores from a closed fact sheet — same sheet, same numbers |
| `node scripts/drift.mjs` | Read-only direction-drift signals from reports & watchlist — never scores, never writes |
| `npm run dashboard` | TUI console above |

Wrappers exist for all of them: `npm run doctor`, `npm run selftest`, `npm run stats`, `npm run scan`, `npm run trend`, `npm run rent`, `npm run score`, `npm run drift`, `npm run insight`, `npm run dashboard`.

### Scanning & verification (`scripts/scan.mjs`)

```bash
node scripts/scan.mjs detect <url> [url...]                    # identify platform/page type; per-platform payload printed once (URLs grouped), warns above 3 URLs
node scripts/scan.mjs normalize <record.json | ->              # price normalization + consistency checks (stdout: record, stderr: warnings)
node scripts/scan.mjs crosscheck <record.json> [--write]       # listing price vs. deal price
node scripts/scan.mjs official [城市]                           # registered government open-data sources
node scripts/scan.mjs history [关键词] [--stale-days N]         # no arg = tracking freshness table; arg = single-property timeline & seller strategy signals
node scripts/scan.mjs verify <record.json> [--evidence ev.json] # authenticity decision table + provenance verdict
```

### Trend readouts (`scripts/trend.mjs`)

Weekly community-level index from order-book marginal events: price changes, new listings and delistings inferred by diffing rescan snapshots (delistings count as supply only — never as sales). Weeks with fewer than 3 magnitude events read `not_enough_data` — silence is not stability. Aggregation caps at your watch pool (districts need ≥3 indexed communities; no city-level index, ADR-0003), and trend signals never enter the score (ADR-0004) — they feed negotiation timing and the map.

```bash
node scripts/trend.mjs build                  # recompute weekly indices → data/trend/index-{date}.json (append-only)
node scripts/trend.mjs show <community>       # readout card: 4w/12w cumulative, temperature, right-side weeks, events
node scripts/trend.mjs backtest               # calibration: anchor-direction vs index-direction comparison table
```

### Direction drift (`scripts/drift.mjs`)

Read-only signals derived from existing evaluation reports and the watchlist: consecutive listings over the budget cap, or missing goal-specific verification fields. Outputs `drift` / `aligned` / `undetermined` with per-listing evidence. Never writes any profile, watchlist or state file; signals only decide whether to ask the user, never enter scoring. Only a `drift` verdict appends one neutral two-option re-confirmation prompt; `aligned` / `undetermined` insert nothing.

```bash
node scripts/drift.mjs --min-streak 5   # threshold override declared in _custom.md
```

### Rent yield (`scripts/rent.mjs`)

Static listing-tier rental metrics: price-to-rent ratio (1:N), static payback years and gross rental yield. Rent tops out at the `挂牌数据` tier — output is always tagged "listing-tier, not a deal anchor" and never feeds deal anchors or fair-price bands. Missing rent, insufficient samples or a lower reliability tier yields `not_evaluated` rather than an estimate.

```bash
node scripts/rent.mjs --price 4800000 --rent 8000 --as-of 2026-11-06
```

### Dimension scores (`scripts/score.mjs`)

The 1–5 scores and the global score are this script's output (ADR-0006). Pass a JSON fact sheet of measurements and closed enums; `--profile` supplies constraints and ignores any `constraints` inside the JSON. Exit 0 prints the scores (a dimension may be `not_evaluated`); exit 2 means the sheet is illegal and there is no score. Trend and rent never enter the formula.

```bash
node scripts/score.mjs --facts observations.json --profile config/profile.yml
```

### Physical inference (`scripts/insight.mjs`)

Zero-dependency estimates for screening only — all output is tagged `[推算]` and must be confirmed on site.

```bash
node scripts/insight.mjs sun     --lat 31.23 --spacing 45 --south-floors 18 --floors 6-8 [--date 2027-01-20]
node scripts/insight.mjs noise   --lat 31.05 --lng 121.24 [--radius 300]
node scripts/insight.mjs spacing --lat 31.05 --lng 121.24 [--radius 400]
node scripts/insight.mjs commute --from 121.592,31.252 --to 121.2386,31.0542 [--peak 1.6]
```

Sunlight (GB 50180 ≥2h on 大寒日), road/rail noise (GB 3096 limits), OSM building spacing, and OSRM driving commute with a peak-hour factor.

## Quick start

```bash
git clone https://github.com/ohwald/house-ops.git
cd house-ops
node scripts/doctor.mjs          # verify the environment — works with no install at all

# Option A: drive it from an agent session (recommended)
#   open this folder in Claude Code / Codex / ZCode / Cursor, then:
#   /house-ops intake            # 3-minute interview → your profile
#   …then paste any listing link for a triage or a full evaluation

# Option B: keep it purely in the terminal
npm install                      # only for the TUI
npm run selftest                 # golden tests should pass
npm run dashboard                # open the TUI console to read reports
```

Requirements: **Node ≥ 18** for every script; the TUI dashboard additionally needs **Node ≥ 20** (ink's dependency chain uses the RegExp `v` flag). Core scripts use built-ins only; `ink` + `react` are pulled in solely for the TUI dashboard. On Node 18 the dashboard exits with a readable message instead of a stack trace.

## Authenticity: why this isn't just "ask an AI about a listing"

Housing data is a hallucination minefield. Listing prices are **strategy**, agent scripts are **marketing**, and a model asked to "evaluate this apartment" will invent communities and discounts. This project once lost 10 reports in one session to exactly that.

| Discipline | In practice |
|---|---|
| Anti-hallucination | Model output or memory is never a fact. Every key figure carries a source tag (`live-captured` / `official` / `user-provided` / `unverified`); a report whose community doesn't exist is **voided, not downgraded**. |
| Cross-validation | Seven scripted checks (URL visited / community exists / listing exists / price vs. median / unit-price consistency / tax cross-check / resettlement mixing) write `provenance` (`verified / suspect / void`) into every record. |
| Graded evidence | Deal data > listing data > agent hearsay > unverified. Where platforms redact deal prices, anchor ladders and liquidity signals (viewings, inventory, absorption) take over. |
| Hard filtering | One-vote vetoes (budget, elevator, mixed resettlement, occupied school quota) cap the score; tiers decide where viewing time goes. |

Void data is invisible at the shared data layer, so every consumer inherits the rule automatically.

## Workflow

```
intake (profile) → spot a listing → triage (60s) → scan (verify + price anchors)
→ evaluate (6-dimension report) → deep-dive → compare → visit → negotiate → contract
→ watchlist / stats (retrospective)
```

Score tiers: **≥4.5 strongly recommended** · **4.0–4.4 worth a viewing** · **3.5–3.9 only with a specific reason** · **<3.5 pass**. Any one-vote veto caps the score at 2.5.

## Platform support

| Platform | Listing capture | Deal records |
|---|---|---|
| Beike / Lianjia (贝壳/链家) | ✅ | ✅ `/chengjiao/` (deal-data tier) |
| Anjuke / 5i5j / Fang.com (安居客/我爱我家/房天下) | ✅ | ❌ estimates only (auto-downgraded, never inflated) |
| Others | generic fallback template | per generic checklist |

> **Compliance stance**: personal research only, manual pace, respect platform terms — no bulk scraping, no captcha/login bypass, no redistribution of page data. This is an independent personal tool, **not affiliated with or endorsed by any platform**; listing data belongs to the platforms. Fork owners may additionally opt into a **low-frequency automated rescan inside their own (private) fork** — see [docs/automated-rescan.md](docs/automated-rescan.md); the upstream repo ships the kit as an inert template, runs nothing itself, and deployment owners own compliance in their deployment.

## Market coverage

Mainland China plus a first European batch (UK / Ireland / France / Netherlands / Germany / Spain) and a first
Asia-Pacific batch (Hong Kong (China) / Singapore / Japan), each with a policy table and a public-data registry
(`templates/policy-notes.{eu,apac}.yml`, `templates/official-sources.{eu,apac}.yml`). The decisive criterion for
including a market was **whether a deal price can be checked per unit by anyone**:

```bash
node scripts/scan.mjs official --market eu     # 17 registry entries, each tagged with its evidence tier
node scripts/scan.mjs official --market apac   # 18 more, for hk / sg / jp
```

Only the UK, Ireland and France publish transaction-level sold prices (Land Registry PPD, PSRA PPR, DVF);
Germany, the Netherlands and Spain do not, so their listings honestly cap out at aggregate/open-registry tiers and
start from `suspect` provenance. Where public sources disagree (Dutch transfer tax, Bremen's GrESt rate) the table
keeps both numbers under `conflict: true` instead of averaging them. Rationale and tier-2 candidates:
[docs/markets/eu.md](docs/markets/eu.md).

The APAC batch splits three ways, and the split is what matters: Hong Kong (China) records the consideration on the
Land Registry, so a sold price can be verified per unit (paid per search); Singapore publishes real transaction-level
HDB resale data from 1990 while private condos only appear through URA caveats, which are voluntary and cover roughly
80–90% of resales; Japan publishes nothing at unit level, so a Japanese listing tops out at "the contracted range for
comparable stock in this area" and the report has to say so out loud. Exit mechanics differ just as sharply — Hong
Kong binds at the provisional agreement and Singapore binds at the option fee, while Japan has no statutory
cooling-off but does have handmoney release and a loan contingency **that only exist if written into the contract**.
Details and the recorded source conflicts: [docs/markets/apac.md](docs/markets/apac.md).

The market also drives the numbers themselves: `config/profile.yml` carries a `market:` block (code, currency,
`price_scale` of `wan` vs `whole`, `area_unit` of `sqm` vs `sqft`, buyer class, tenure, minimum lease years) that
`intake` collects first and every report's units follow — a UK listing quoted in sq ft and GBP never gets silently
read as square metres and 万元. Adding a market means adding two template blocks; nothing in `scripts/` hardcodes the
list, and `node scripts/doctor.mjs` reports which markets are registered.

## Architecture

```
├── AGENTS.md            # master spec: data contract, mode routing, anti-hallucination rules
├── CONTEXT.md           # domain glossary + named module seams
├── modes/*.md           # the brain: 13 workflows, one file per mode
├── scrapers/*.mjs       # platform adapters: one module per platform + filesystem registry
├── scripts/*.mjs        # deterministic layer: scan / stats / doctor / dashboard / insight (zero-dep)
├── scripts/lib/         # shared modules: data, decision, profile, geo, page generator
├── scripts/selftest.mjs # golden tests for the scan & decision layers
├── templates/*.yml      # policy notes / contract checklist / official sources (all with as_of)
├── docs/adr/            # architecture decision records
├── data/  reports/      # YOUR runtime data (gitignored — never committed)
```

**The data contract**: the system layer is versioned and upgradeable; the user layer is yours alone and gitignored. Change your needs → rerun `intake`; personal rules live in `modes/_custom.md`. CI enforces the boundary with a privacy guard.

## Design decisions

- [ADR-0001](docs/adr/0001-no-transaction-status-tracking.md) — no transaction-status tracking (watchlist is a pure candidate list)
- [ADR-0002](docs/adr/0002-data-provenance-verification.md) — data provenance gates (model memory is never a fact source; provenance filtering is a hard constraint)

## Optional extras: the decision map (GUI)

A supplementary view for when you want to see everything spatially. Everything here is optional — the terminal flow above is complete without it.

```bash
node scripts/map.mjs                 # write a single-file static map page to data/map.html
node scripts/map.mjs --out <file>    # custom output path
# npm run map
```

Open `data/map.html` in a browser — that's it. The page is **fully static**: data is inlined into the
HTML, no local server is started, no port is opened, and nothing writes back into the repo. Want to change
your buyer profile? Export the YAML from the page and hand it to your agent to write into `config/profile.yml`.

Coordinates, commute rings, decision filters, a detail panel and a compare matrix. Repo empty? It ships with fictional demo data — toggle ✨ 演示数据 in the UI. From the TUI, `Enter` on a property deep-links straight to it.

![house-ops decision map](docs/screenshots/map-overview.png)

## Contributing

PRs welcome — please read [CONTRIBUTING.md](CONTRIBUTING.md). Commit messages follow English [Conventional Commits](https://www.conventionalcommits.org/); CI (syntax, doctor, golden tests, map smoke, privacy guard) must pass.

## Disclaimer

house-ops output is AI-generated analysis for reference only — not investment, legal, or tax advice. Verify titles and policies yourself before any transaction (all data tables carry `as_of` timestamps), and consult professionals where it matters.

## Acknowledgements

[career-ops](https://github.com/career-ops-hq/career-ops) — the original "turn your agent into a life-ops center" blueprint.

---

<div align="center">

## 中文

**English** · [中文](#中文)

</div>

# house-ops

> **驱动 agent，帮你把房选好。**
>
> 一套**终端优先、面向 agent** 的一体化购房决策体系：跑在你的编码 agent 里（Claude Code、Codex、ZCode、Cursor 均可），
> 把**需求画像、政策税费、城市规划、市场动态**合成同一套判断——扫描、交叉验证、打分，结果落成 Markdown 报告与 TUI 操作台。
> 每个数字都有出处；看房、谈判、拍板，始终是你。

## 它不是应用，是 agent 的执行层

- **没有独立运行时**——你的 agent 就是运行时。无部署、无账号、无云端同步，数据只落在仓库的 `data/` 与 `reports/`。
- **确定性工作交给脚本**——平台识别、价格归一化、成交交叉验证、真实性判定表、统计，以及六维 1–5 分，全部是 Node ≥18 零依赖脚本。token 花在核实事实上，不花在心算分数上。
- **报告是纯文本**——每次评级落 `reports/{NNN}-{小区}-{日期}.md`（含 Machine Summary），TUI、`stats`、地图读的是同一份事实源。

## 安装

```bash
npx skills add ohwald/house-ops
```

这条命令会把技能装进你自己的 Agent 技能目录——Claude Code、Codex、Cursor、ZCode、OpenCode 等 70+ 种
（见 [skills.sh](https://skills.sh/ohwald/house-ops)）。技能目录自带仓库镜像（`modes/`、`scripts/`、
`scrapers/`、`templates/`、`config/`、`docs/`），所以装完即自包含：13 个模式与全部脚本都能直接用；
只有 TUI 需要先在装好的目录里 `npm install`。Windows 克隆时请打开 `git config core.symlinks true`，
否则这些镜像会退化成文本文件。

OpenClaw 用户可以直接装 ClawHub 上经过审核的条目：

```bash
clawhub install house-ops
```

详情页：[clawhub.ai/ohwald/skills/house-ops](https://clawhub.ai/ohwald/skills/house-ops)。

Claude Code 也可以按插件装：

```bash
/plugin marketplace add ohwald/house-ops
/plugin install house-ops@ohwald
```

Codex 读的是同一份市场清单，所以它自己的 CLI 也能装：

```bash
codex plugin marketplace add ohwald/house-ops
codex plugin add house-ops@house-ops
```

WorkBuddy 走它自己的技能市场：上架后在技能市场搜「买房决策助手」即可安装。要自己打包上传，用：

```bash
node tools/package-skill-wb.mjs   # → dist/house-ops-<version>.zip
```

受管安装形态（`~/.workbuddy/skills/house-ops`、`~/.claude/skills/house-ops` 等）下，可写的用户数据
落在 `~/house-ops-data` 而不是技能目录里，技能升级不会覆盖画像、报告和带看记录；
`scripts/wb-setup.mjs` 负责一次性外置，重复运行安全。

市场包另有硬约束：平台只接受「根/一级目录/文件」，第三层会让整个 ZIP 解析失败。所以上传副本会被
压平——`scripts/lib/` 提到包根 `lib/`（`scripts/` 下已有同名 `rescan/trend`，直接并入会互相覆盖），
`docs/markets/eu.md` 变成 `docs/markets-eu.md`，`templates/actions/` 上提一层——相对 import 和文档里
的路径一并改写。打包最后会按 ZIP 的真实条目复查层级、逐个解析相对 import，所以以后新增三层目录是
**打包报错**，不是上传后才被发现。仓库与 ClawHub 形态保持原结构，不受影响。

在本仓库里技能已通过 `.claude/skills/` 直接可用，所以只有想在**别的项目**里用 house-ops 时才需要装插件。也可以直接克隆：

```bash
git clone https://github.com/ohwald/house-ops.git && cd house-ops
```

## 接入各类 Agent

技能入口是 `.agents/skills/house-ops/SKILL.md`，`.claude/skills/house-ops` 与 `.zcode/skills/house-ops` 都是指向它的符号链接。**把任意其他 Agent 的技能目录也软链到同一目录**，或让它直接读取仓库根的 `AGENTS.md`，即可复用同一套路由。

在 Agent 会话里怎么调用：

```text
/house-ops intake          # 斜杠命令形式
```

也可以直接说人话，`AGENTS.md` 的语义路由表会把意图映射到对应模式：

```text
> 帮我速筛这套：https://…
> 对比一下 001 和 003
> 帮我审一下这份合同草稿里的违约条款
```

| 命令 | 作用 |
|---|---|
| `/house-ops intake` | 多轮对话建立需求画像：预算/家庭/入学时间 → 衍生需求与一票否决项 |
| `/house-ops triage` | 60 秒速筛：三问过一遍 |
| `/house-ops scan` | 识别平台、提取挂牌字段、验真、采集成交锚点、跨平台去重、价格历史 |
| `/house-ops evaluate` | 六维评级报告（带来源标记的数字 + 综合评分） |
| `/house-ops deep-dive` | 高分房源（≥4.0）六轴深挖：历史价格/嫌恶设施/政策/竞品/交易安全/生活圈 |
| `/house-ops compare` | 多房源对比矩阵与场景化权衡 |
| `/house-ops visit` | 带看前定制清单 + 带看后复盘 |
| `/house-ops negotiate` | 核实清单、议价空间、分档报价与沟通话术草稿 |
| `/house-ops contract` | 认购书/买卖合同/补充协议 13 点走查 |
| `/house-ops watchlist` | 候选清单与备注（作废房源自动隐藏） |
| `/house-ops stats` | 评分区间分布、失分维度、真实性告警 |
| `/house-ops map` | *（可选 GUI）*房源决策地图，见下文 |
| `/house-ops doctor` | 仓库与数据健康自检（等同 `npm run doctor`，不需要 AI） |

直接粘贴房源链接默认走 `evaluate`；`/house-ops` 不带参数则显示 Discovery 菜单。

## TUI 报告操作台

```bash
npm install          # 只有 TUI 需要（ink + react），脚本层本身零依赖
npm run dashboard
# 等价：node scripts/dashboard.mjs [PROJECT_ROOT]
```

基于 [Ink](https://github.com/vadimdemedes/ink) 的终端界面，读取 `reports/` 与 `data/watchlist.md`：顶部总览（报告数/候选数/均分）、可排序的关注清单表格（编号/小区/板块/总价/评分/风险，带光标行）、综合评分直方图、Top-3 高分榜，以及完整报告阅读器。

| 按键 | 动作 |
|---|---|
| `↑` `↓`（或 `k` `j`） | 上下移动光标 |
| `i` | 打开该房源报告的内嵌滚动阅读器（`↑` `↓` 逐行，`PgUp`/`PgDn` 翻页） |
| `p` | 切换排序：评分 → 编号 → 总价 |
| `r` | 重新从磁盘加载数据 |
| `o` | 用默认程序打开挂牌原网页（无 URL 时打开报告文件） |
| `Enter` / `m` | 在可选地图中定位该房源（未启动则自动拉起） |
| `q` / `Esc` | 返回列表 / 退出 |

非 TTY 环境（管道输出或 CI）自动降级为单帧纯文本，数据一致但不可交互。作废房源在共享数据层即被过滤（ADR-0002），因此 TUI、`stats`、地图三者口径永远一致。

下面是用仓库自带样例数据（`docs/examples/fixture/`，小区与数字全部虚构）真实渲染出的一帧：

```text
house-ops 购房操作台  2026-10-04  ·  评估报告 5 份 · 候选 5 套 · 均分 3.70

 关注清单 [按综合评分高→低] (上下移动) ───────────────────
   编号   小区/项目       板块              总价万  评分    风险
▶  001    云栖里          上海/浦东金桥     535     4.5     低
   002    澜庭雅苑        上海/闵行莘庄南   480     4.1     低
   ⚠ 003  明湖半岛        上海/松江大学城   520     3.8     中
   ⚠ 004  锦绣年华        上海/嘉定新城     510     3.6     中
   005    梧桐郡          上海/浦东周浦     480     2.5     高

 综合评分分布 ────────────────────────────────────────────
<3.0     █ 1
3.0-3.5  ·
3.5-4.0  ██ 2
4.0-4.5  █ 1
4.5+     █ 1

 Top 高分房源 ────────────────────────────────────────────
1. 001 云栖里  评分 4.5  强推
2. 002 澜庭雅苑  评分 4.1  值得看
3. 003 明湖半岛  评分 3.8  看情况

┌──────────────────────────────────────────────────────────────────────────────┐
│ ↑/↓: 移动 · Enter/m: 地图定位 · i: 报告 · o: 挂牌页 · p: 排序 · r: 刷新 · q: │
│  退出                                                                        │
└──────────────────────────────────────────────────────────────────────────────┘
```

样例 watchlist 里还有第 6 行标了 ⛔（虚构房源），但它不会出现在表格里——作废数据在共享数据层就被过滤了。想自己跑出这一帧：

```bash
npm install && COLUMNS=90 node scripts/dashboard.mjs docs/examples/fixture
```

一份完整的示例评估报告：[`docs/examples/fixture/reports/001-yunqili-2026-10-04.md`](docs/examples/fixture/reports/001-yunqili-2026-10-04.md)。

## 终端命令

这些命令不需要 Agent 参与：

| 命令 | 作用 |
|---|---|
| `node scripts/doctor.mjs [PROJECT_ROOT]` | 环境与数据自检：健康 exit 0（允许 ⚠️），存在阻塞项 exit 1 |
| `node scripts/selftest.mjs` | scan / decision 层 golden 测试：通过 exit 0，失败 exit 1 |
| `node scripts/stats.mjs [PROJECT_ROOT]` | 评分区间、低分维度排行、真实性告警 |
| `node scripts/reserve-report-num.mjs` | 原子分配下一个报告编号（`001`、`002`…） |
| `node scripts/trend.mjs build` / `show <小区>` | 周度盘口边际指数（来自复扫历史），冷启动期如实 `not_enough_data` |
| `node scripts/rent.mjs --price <整额> --rent <整额/月>` | 租售比 / 静态回本年限 / 毛租金收益率，仅挂牌档、非成交锚点 |
| `node scripts/score.mjs --facts <观测.json> [--profile <yml>]` | 按封闭事实表计算六维分数；同一张表得到同一组数 |
| `node scripts/drift.mjs` | 只读的方向偏离信号（来自报告与关注清单），不评分、零写入 |
| `npm run dashboard` | 上面的 TUI 操作台 |

以上均有 npm 包装：`npm run doctor` / `selftest` / `stats` / `scan` / `trend` / `rent` / `score` / `drift` / `insight` / `dashboard`。

### 扫描与验真（`scripts/scan.mjs`）

```bash
node scripts/scan.mjs detect <url> [url...]                     # 识别平台/页面类型；平台负载只输出一次（URL 分组），>3 条提示分批
node scripts/scan.mjs normalize <record.json | ->               # 价格归一化 + 一致性检查（记录走 stdout，警告走 stderr）
node scripts/scan.mjs crosscheck <record.json> [--write]        # 挂牌价 vs 成交价交叉验证
node scripts/scan.mjs official [城市]                            # 查政务公开数据源登记表
node scripts/scan.mjs history [关键词] [--stale-days N]          # 无参=追踪时效表；带关键词=单房源时间线与房东策略信号
node scripts/scan.mjs verify <record.json> [--evidence ev.json]  # 真实性判定表 + provenance 建议
```

### 趋势读数（`scripts/trend.mjs`）

由盘口边际事件（调价/新挂牌/下架，从复扫快照对比推断；下架只计供给、不当成交）生成的周度小区指数。周幅度事件 <3 如实输出 `not_enough_data`——沉默 ≠ 稳定。聚合封顶关注池（板块需 ≥3 个已索引小区；无城市级指数，ADR-0003），趋势信号不进六维评分（ADR-0004），只服务议价时机与地图呈现。

```bash
node scripts/trend.mjs build                  # 重算周度指数 → data/trend/index-{date}.json（追加式）
node scripts/trend.mjs show <小区关键词>       # 读数卡：近4/12周累计、温度、右侧周数、事件数
node scripts/trend.mjs backtest               # 校准回测：锚点方向 vs 指数方向比较表
```

### 方向偏离信号（`scripts/drift.mjs`）

只读派生自已有评估报告与关注清单的可复核信号：连续房源越过预算上限、主诉求必核实字段缺失等，输出「偏离 / 未偏离 / 无法判定」及逐条依据。零写入，不修改画像、清单或状态文件；信号只用于决定是否再向用户确认，绝不进评分。仅当判定为「偏离」时才附上一句两个出口的中立再确认，其余路径零插入。

```bash
node scripts/drift.mjs --min-streak 5   # 阈值由 _custom.md 声明后以参数传入
```

### 租售比（`scripts/rent.mjs`）

挂牌口径的静态租金指标：租售比（1:N）、静态回本年限、毛租金收益率。租金最高只到「挂牌数据」档，输出恒标注「挂牌口径、非成交锚点」，不得进入成交锚点或合理价区间。租金缺失、样本不足或档位更低时输出 `not_evaluated`，绝不估算。

```bash
node scripts/rent.mjs --price 4800000 --rent 8000 --as-of 2026-11-06
```

### 六维评分（`scripts/score.mjs`）

1–5 分和综合分只认这个脚本的输出（ADR-0006）。JSON 里只放实测数字和封闭枚举；带 `--profile` 时约束以画像为准，JSON 内的 `constraints` 被忽略。exit 0 是分数（某一维可以是 `not_evaluated`）；exit 2 是事实表不合法，没有分数。趋势和租售比不进公式。

```bash
node scripts/score.mjs --facts 观测.json --profile config/profile.yml
```

### 物理推算（`scripts/insight.mjs`）

零依赖估算，仅用于排除与排序，输出统一标注 `[推算]`，最终以带看实测为准。

```bash
node scripts/insight.mjs sun     --lat 31.23 --spacing 45 --south-floors 18 --floors 6-8 [--date 2027-01-20]
node scripts/insight.mjs noise   --lat 31.05 --lng 121.24 [--radius 300]
node scripts/insight.mjs spacing --lat 31.05 --lng 121.24 [--radius 400]
node scripts/insight.mjs commute --from 121.592,31.252 --to 121.2386,31.0542 [--peak 1.6]
```

日照（GB 50180 大寒日 ≥2h）、道路/铁路噪音（GB 3096 限值对照）、OSM 建筑间距、OSRM 车行通勤（× 高峰系数）。

## 快速开始

```bash
git clone https://github.com/ohwald/house-ops.git
cd house-ops
node scripts/doctor.mjs          # 环境自检，零安装即可跑

# 方式 A：在 Agent 会话中驱动（推荐）
#   用 Claude Code / Codex / ZCode / Cursor 打开本目录，然后：
#   /house-ops intake            # 3 分钟建立需求画像
#   之后直接粘贴房源链接即可速筛或完整评估

# 方式 B：纯终端使用
npm install                      # 仅 TUI 需要
npm run selftest                 # golden 测试应当全绿
npm run dashboard                # 打开 TUI 操作台阅读报告
```

环境要求：**Node ≥ 18**。核心脚本只用内置模块；`ink` + `react` 仅为 TUI 引入。

## 真实性纪律：为什么不是"让 AI 直接评价一套房"

房源数据是幻觉重灾区：挂牌价是**策略**，中介话术是**营销**，直接让模型"评估这套房"，它会编出不存在的小区和打折价——本项目一次会话里作废过 10 份这样的报告。

- **反幻觉**——模型生成或记忆的数据不是事实；关键数字必须带来源标记（`[实采]`/`[政务]`/`[用户输入]`/`[未核实]`）；小区不存在、挂牌虚构的报告直接作废而非降权。
- **交叉验证**——七项判定（URL 实访/小区存在/挂牌存在/价格 vs 均价/单价一致性/满五税费勾稽/回迁混居）由脚本机械执行，`provenance` 三态（`verified / suspect / void`）写入每条记录。
- **证据分档**——成交数据 > 挂牌数据 > 中介口述 > 未核实；成交价被平台脱敏时，改用价格锚点阶梯与流动性信号（带看/在售/去化）。
- **硬性过滤**——一票否决项（预算/电梯/混居/学位占用）直接封顶；分档决定看房时间投向哪里。

作废数据在共享数据层默认不可见，所有下游消费入口自动继承这条规则。

## 工作流

```
intake 建画像 → 看到候选 → triage 速筛 → scan 验真+采价
→ evaluate 评级 → deep-dive 深挖 → compare 对比 → visit 带看
→ negotiate 谈判 → contract 审合同 → watchlist / stats 复盘
```

评分分档：**≥4.5 强烈推荐**｜**4.0–4.4 值得看房**｜**3.5–3.9 有特定理由才看**｜**<3.5 建议放弃**；命中一票否决项直接封顶 2.5。

## 平台支持

| 平台 | 挂牌采集 | 成交明细 |
|---|---|---|
| 贝壳找房 / 链家 | ✅ | ✅ `/chengjiao/`（成交数据档） |
| 安居客 / 我爱我家 / 房天下 | ✅ | ❌ 仅估算行情（自动降档，宁降档不虚标） |
| 其他平台 | generic 兜底清单 | 按通用清单采集 |

> **合规底线**：仅限个人购房研究、手动节奏、遵守平台条款，不绕验证码/登录墙，不公开再分发页面数据。本项目为独立个人工具，**与任何平台无隶属或背书关系**，房源数据归各平台所有。fork 用户可以在**自己的私有 fork** 内另行启用低频自动复扫（模板见 [docs/automated-rescan.md](docs/automated-rescan.md)）：上游只提供惰性模板、自身不运行任何采集，部署方自行承担其部署中的合规责任。

## 市场覆盖范围

中国大陆之外，已纳入第一批欧洲市场（英国/爱尔兰/法国/荷兰/德国/西班牙）与第一批亚太市场
（中国香港/新加坡/日本），各配一张政策表与一份公开数据源登记
（`templates/policy-notes.{eu,apac}.yml`、`templates/official-sources.{eu,apac}.yml`）。
选国的决定性标准是**这套房的成交价能不能被任何人逐套复核**：

```bash
node scripts/scan.mjs official --market eu    # 17 条登记，每条标注落在可靠度四档的哪一层
node scripts/scan.mjs official --market apac  # 另有 18 条，覆盖 hk / sg / jp
```

只有英国（Land Registry PPD）、爱尔兰（PSRA PPR）、法国（DVF）公开了交易级成交价；
德国、荷兰、西班牙没有，因此这些市场的房源诚实封顶在"公开统计/开放登记"档，provenance 从 suspect 起步。
公开来源互相打架的口径（荷兰过户税、不来梅的 GrESt 税率）表里同时保留两个数字并标 `conflict: true`，不做取平均。
选取依据与第二批候选见 [docs/markets/eu.md](docs/markets/eu.md)。

亚太三档的可得性完全不同，这也是报告必须说清楚的部分：中国香港的土地注册处登记册记载成交代价，
能核实单套成交价（按次收费，不是开放数据）；新加坡的组屋转售是真正的交易级开放数据（1990 年起），
但私宅只有 URA 的 caveat——自愿登记、覆盖率约八到九成、异常值被剔除；日本**没有单套级成交价**，
只能到同区同类型的成約区间。退出机制的差别同样致命：中国香港签临时买卖合约即绑定、新加坡 OTP 定金即具约束力，
两地都没有冷静期；日本没有法定冷静期，但「手付解除」与「融资特约」两个阀门**必须写进契约才存在**。
细节与已记录的口径冲突见 [docs/markets/apac.md](docs/markets/apac.md)。

市场规模决定数字怎么读：`config/profile.yml` 的 `market:` 段记录市场码、币种、金额口径（`wan` 万元 vs `whole`
本币整额）、面积单位（sqm vs sqft）、买家分档、产权形态与最短可接受租期，`intake` 第一步采集、后续所有报告
按此输出——英国房源按 sq ft 与英镑报的价，不会被当成平方米和万元读。新增市场只需补两块模板，
`scripts/` 里没有任何硬编码的市场清单，`node scripts/doctor.mjs` 会报告当前登记了哪些市场。

## 架构与数据契约

结构见上方英文 Architecture 一节。**数据契约**：系统层（入库、可升级）与用户层（gitignore、只属于你）严格分离——需求变了重跑 `intake`，家规写进 `modes/_custom.md`；CI 的 privacy guard 强制这条边界。

## 设计决策

- [ADR-0001](docs/adr/0001-no-transaction-status-tracking.md) 不做交易状态跟踪（watchlist 是纯候选清单）
- [ADR-0002](docs/adr/0002-data-provenance-verification.md) 数据真实性门槛（模型记忆不作为事实来源；provenance 过滤是强约束）

## 可选附加功能：房源决策地图（GUI）

纯粹的空间辅助视图，想看分布时再用；上面的终端流程不依赖它。

```bash
node scripts/map.mjs                 # 生成单文件静态页面 data/map.html
node scripts/map.mjs --out <file>    # 自定义输出路径
# npm run map
```

用浏览器直接打开 `data/map.html` 即可。页面是**纯静态的**：数据内联在 HTML 里，不启动本地服务、
不开放端口，也不会往仓库里写任何文件。要修改需求画像，在页面导出 YAML 后交给你的 agent 写回
`config/profile.yml`。

支持坐标上图、通勤圈、决策筛选、详情卡与对比矩阵。仓库为空时自带虚构演示数据，UI 里 ✨ 演示数据 可切换；在 TUI 里按 `Enter` 会深链定位到选中房源。

![房源决策地图](docs/screenshots/map-overview.png)

## 参与贡献

PR 欢迎，请先读 [CONTRIBUTING.md](CONTRIBUTING.md)。提交信息用英文 [Conventional Commits](https://www.conventionalcommits.org/)；CI（语法、doctor、golden 测试、地图冒烟、privacy guard）必须全绿。

## 免责声明

house-ops 输出为 AI 生成的分析参考，不构成投资、法律或税务建议。重大交易请自行核实产权与政策（各数据表均标注 `as_of`），必要时咨询专业人士。

## 致谢

[career-ops](https://github.com/career-ops-hq/career-ops) —— "把 agent 变成生活操作中枢"的原始范式。
