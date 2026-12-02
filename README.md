# 报纸数字报版面 PDF 归档器 · epaper-archiver

> 一个 Agent Skill（也可当普通 CLI 用）：把中文报纸的**电子报版面 PDF** 按日期批量归档，
> 命名成 `日期_报纸_第NN版_版面名.pdf`，并生成可点开的索引页。

## ⚠️ 免责声明（务必先读）

本项目**仅供个人学习与研究使用**（for learning and research purposes only）。

- 报纸版面内容的**著作权归原权利人及出版单位所有**，本项目不主张任何版面内容的权利。
- 请勿将下载所得内容用于**商业用途、二次传播、公开发布、数据集售卖**或任何侵犯著作权的行为。
- 使用本项目即表示你已阅读并同意 [`DISCLAIMER.md`](DISCLAIMER.md) 全部条款；
  因使用本项目产生的一切法律责任由使用者自行承担。
- 请遵守目标站点的 `robots.txt`、服务条款与所在地法律法规；抓取时保持低频率，不要对站点造成压力。
- 本仓库**只包含代码，不包含任何报纸版面文件**。

---

## 它能做什么

给定「哪家报纸 + 哪段日期」，一条命令完成：

1. **扫描**每天的版面目录（版次、版面名、PDF 直链）→ `manifest.json`
2. **下载**全部版面 PDF（断点续传、`.part` 原子写入、`%PDF` 魔数校验）→ `pdf/日期/…`
3. **校验**完整性（魔数、`%%EOF`、过小文件、重复内容）→ `verify.mjs`
4. **建索引**（按月分组的 `index.html`、`index.csv`、`README.md`）

内建对 **EdgeOne 反爬**（`EO_Bot_Ssid` JS 挑战页）的识别、Cookie 复用与自适应退避限速，
不会把 1KB 的挑战页误存成「假 PDF」。

![生成的索引页预览](docs/preview.jpg)

## 支持的报刊

深圳报业集团 `sznews.com` 系数字报（共用同一套 CMS）：

| `--paper` | 报纸 | 站点 |
| --- | --- | --- |
| `sztqb` | 深圳特区报 | https://sztqb.sznews.com |
| `szsb` | 深圳商报 | https://szsb.sznews.com |
| `wb` | 深圳晚报 | https://wb.sznews.com |
| `jb` | 晶报 | https://jb.sznews.com |
| `szdaily` | SHENZHEN DAILY | https://szdaily.sznews.com |
| `szjy` | 南方教育时报 | https://szjy.sznews.com |
| `barb` | 宝安日报 | https://barb.sznews.com |
| `gmxw` | 光明新闻 | https://gmxw.sznews.com |
| `lhxw` | 龙华新闻 | https://lhxw.sznews.com |

其它站点只要是同一套数字报 CMS，用 `--base https://站点域名 --name 报纸名` 即可。
（香港《香港商报》《经济导报》是另一套系统，不适用。）

## 使用方式

### 作为 Agent Skill

把本目录放进你的技能目录，例如：

```bash
git clone https://github.com/<you>/epaper-archiver.git ~/.claude/skills/epaper-archiver
# 或 DSH：cp -r epaper-archiver ~/.dsh/skills/
```

之后对 Agent 说「把深圳特区报最近一个月的版面 PDF 下下来」就会命中本技能。

### 作为普通 CLI

只依赖 Node.js ≥ 18（用内置 `fetch`，无 npm 依赖）：

```bash
node scripts/run.mjs --paper sztqb --months 1 --out ./epaper     # 一条命令全流程
```

分步执行便于控制：

```bash
node scripts/scan.mjs     --paper sztqb --start 2026-08-17 --end 2026-11-17 --out ./epaper
node scripts/download.mjs --out ./epaper --conc 5
node scripts/verify.mjs   --out ./epaper
node scripts/index.mjs    --out ./epaper
```

常用参数：

| 参数 | 说明 |
| --- | --- |
| `--paper <slug>` | 内置报刊标识（`--list-papers` 查看） |
| `--base <url>` / `--name <名称>` | 非内置站点与显示名 |
| `--months N` / `--days N` | 相对今天的时间窗（含今天） |
| `--start` / `--end` | 精确日期区间 `YYYY-MM-DD` |
| `--out <dir>` | 归档目录，默认 `./epaper` |
| `--conc N` | 并发（默认扫描 2 / 下载 5） |
| `--interval <ms>` | 最小请求间隔（默认 320，被风控时调大） |
| `--date <YYYY-MM-DD>` | 下载时只取指定日期（可重复） |
| `--dry-run` | 下载预演，不写文件 |
| `--json` | 结束时输出机器可读摘要 |

## 产物结构

```
epaper/
├── pdf/2026-11-17/2026-11-17_深圳特区报_第01版_头版.pdf
├── pdf/2026-11-17/2026-11-17_深圳特区报_第05版_建设亚太共同体促进共同繁荣.pdf
├── index.html          # 按月分组，点标题直接开 PDF
├── index.csv           # 日期,报纸,版次,版面,文件,大小MB,状态,原始PDF链接
├── manifest.json       # 版面清单（含 PDF 直链）
├── download-results.json
└── README.md
```

体积参考：单个版面 **3–8 MB**；日均 4–28 版。一个月约 **1.5–2 GB**，请先确认磁盘空间。

## 已知情况（这些不是 bug）

- **跨版（连版）**：站点给相邻两版发同一张横向 PDF，于是两版文件内容完全相同。按版次各存一份。
- **每日版数不固定**：常态 8 版，周末常 4 版，特刊日可达 20–28 版。
- **版面尺寸不统一**：常规约 1008×1462 pt，连版 2123×1462 pt，周刊页 685×1031 pt。
- **部分版面无 PDF**：站点没发布该版 PDF 时（如个别广告版）清单里为 `null`，自动跳过。
- **某报可能停更**：例如深圳商报最新一期停在 2026-11-27，属出版侧情况，不是抓取失败。

## 工作原理

1. 站点每天有静态版面页 `/PC/layout/YYYYMM/DD/node_NN.html`；
2. 版面页的左侧导航 `<a class="nav-item">` 列出当天所有版面 → 这就是「一天 N 版」的来源；
3. 每版页面的正文里有一个指向 `attachment/pdf/YYYYMM/DD/<uuid>.pdf` 的「点击查看报纸版面」链接；
4. 因此每版需要 2 次请求（导航 + 该版），UUID 不可推算，只能逐版解析。

细节与 HTML 片段见 [`references/site-structure.md`](references/site-structure.md)，
排障手册见 [`references/troubleshooting.md`](references/troubleshooting.md)。

## 许可

代码以 [MIT License](LICENSE) 发布；**该许可仅覆盖代码，不覆盖任何下载所得的版面内容**。

---

## English summary

`epaper-archiver` is an Agent Skill / CLI that batch-archives Chinese newspaper
e-paper page PDFs (Shenzhen Press Group sites on `*.sznews.com`) over a date range,
with resumable downloads, integrity checks, an HTML index, and built-in handling of
the site's EdgeOne anti-bot challenge.

**Disclaimer:** for personal learning and research only. All newspaper content is
copyrighted by its respective rights holders; do not redistribute or use commercially.
The repository contains code only — no newspaper PDFs.
