---
name: epaper-archiver
description: 按日期批量归档中文报纸数字报（电子报/数字报）的版面 PDF，全流程一条命令。当用户想下载、抓取、批量保存报纸版面 PDF，说「下载电子报」「把最近一个月的报纸版面存下来」「抓某天的头版」「这个日期的报纸帮我存成 PDF」，或给出深圳报业集团 sznews.com 系数字报站点（深圳特区报 sztqb、深圳商报 szsb、深圳晚报 wb、晶报 jb、SHENZHEN DAILY、南方教育时报、宝安日报、光明新闻、龙华新闻）与日期范围时使用。This skill handles the whole pipeline — 版面扫描、清单、断点续传下载、完整性校验、索引页生成 — and deals with EdgeOne 反爬限流。即使请求里没有出现「skill」或「skill 名」，只要任务本质是「把某家报纸某段日期的版面 PDF 收下来」，就应当使用本技能。
license: MIT
compatibility: Node.js >= 18（依赖内置 fetch），无需 npm 安装任何依赖
metadata:
  version: 1.0.0
  tags: [newspaper, epaper, pdf, archive, sznews, scraping]
---

# 数字报版面 PDF 归档

把报纸数字报（电子报）某段日期的全部版面，按 `日期_报纸_第NN版_版面名.pdf` 落盘，并生成可点开的索引页。

## ⚠️ 使用边界（先读）

- 仅供**个人学习与研究**使用。版面内容的著作权归原权利人及出版单位所有。
- 不得用于商业用途、二次传播、训练数据集出售或其他侵犯著作权的行为。
- 站点是公开出版物，抓取时保持克制：默认 320ms 请求间隔、少量并发，不要为了「快」把间隔改成 0。
- 把**代码**开源没有问题，把**下载下来的 PDF** 传上 GitHub / 公开网盘就是侵权，不要那样做。

## 快速开始

在技能目录内（脚本无第三方依赖）：

```bash
# 一条命令跑完：扫描 -> 下载 -> 建索引（最近 1 个月）
node scripts/run.mjs --paper sztqb --months 1 --out ./epaper
```

需要更多控制时，分三步走（推荐先扫描确认清单，再下载，因为下载很占磁盘）：

```bash
node scripts/scan.mjs     --paper sztqb --months 3 --out ./epaper   # 1. 版面清单
node scripts/download.mjs --out ./epaper                            # 2. 下载（可中断续传）
node scripts/index.mjs    --out ./epaper                            # 3. 索引页 + CSV + README
```

`--paper` 可用值见 `node scripts/run.mjs --list-papers`；站点不在内置表里时用
`--base https://example.com --name 报纸名`。

## 工作流程

### 1. 先问清楚四件事

真正开始前，确认（能从对话里推断的就不用问）：

| 要素 | 说明 |
| --- | --- |
| 哪家报纸 | 优先 `--paper <slug>`，内置表见 `papers.mjs` |
| 时间范围 | `--months N` / `--days N` / `--start .. --end`；**注意「最近三个月」通常指含今天在内的 3 个月**，用 `--months 3` 即可 |
| 存哪里 | `--out`，默认 `./epaper` |
| 磁盘够不够 | 每个版面约 **3–8 MB**，日均 4–28 版。一个月约 1.5–2 GB，一年约 20 GB |

估算话术：天数 × 8 版 × 6 MB ≈ 需要多少 GB。若用户只要「头版」，不要全量下载，
改用 `--date` 逐个日期取，或扫描后自行筛选 manifest。

### 2. 扫描（快，先看清单）

```bash
node scripts/scan.mjs --paper sztqb --months 1 --out ./epaper
```

输出每天一行的「N 版 / PDF N」，以及累计版数与无报纸日期。**这一段决定了后面要下多少东西**，
所以扫描完先报数字，再征求用户是否继续（除非用户已经明确说了范围）。

清单会写进 `<out>/manifest.json`，`manifest.pages[]` 每项含
`date / edition / title / pageUrl / pdfUrl`。再次扫描同一目录会**合并**（按日期覆盖旧值），
所以可以分批补齐历史，不用一次扫完。

### 3. 下载（慢，放后台）

```bash
node scripts/download.mjs --out ./epaper
```

- 已存在且校验通过的 PDF 自动跳过 → **中断后直接重跑即可续传**，不要删目录重来。
- 每个文件先写 `.part` 再改名，中途被杀不会留下半截 PDF。
- 下载前校验 `%PDF` 魔数，异常响应（比如反爬挑战页）不会被存成假 PDF。
- 失败会打印 `[失败]` 并在结尾汇总；重跑一次通常就好了。

下载是长任务，**用后台任务跑并轮询日志**，不要阻塞等待；同时告诉用户预计体积与耗时。

### 4. 校验

```bash
node scripts/verify.mjs --out ./epaper
```

检查文件存在、`%PDF` 头、`%%EOF` 尾、过小文件、内容完全重复的版面。
「内容完全相同的两版」通常是**跨版连版**（站点给相邻两版发同一张横向 PDF），属正常现象，不必修。
有异常时它会以退出码 1 结束并列出问题。

### 5. 建索引并汇报

```bash
node scripts/index.mjs --out ./epaper
```

产出 `index.html`（按月分组、点标题直接开 PDF）、`index.csv`、`README.md`。
汇报时给：覆盖天数、版面数、总体积、每天版数是否齐全、异常与已知情况。

## 产物结构

```
epaper/
├── pdf/<YYYY-MM-DD>/<YYYY-MM-DD>_<报纸>_第NN版_<版面名>.pdf
├── index.html          # 可视化索引
├── index.csv           # 日期,报纸,版次,版面,文件,大小MB,状态,原始链接
├── manifest.json       # 版面元数据（含 PDF 直链，可用于重新下载）
├── download-results.json
└── README.md
```

文件名里的「版面名」取自站点左侧版面导航（头版 / 要闻 / 窗口周刊 …），超过 20 字会截断。

## 站点内在结构（排查问题时要用的）

详见 `references/site-structure.md`。三个关键事实：

1. 版面页 `/{PC}/layout/YYYYMM/DD/node_NN.html`，页内左侧 `<a class="nav-item">` 列出当天全部版面，
   正文里有一个指向 PDF 的「点击查看报纸版面」链接。
2. 所以抓一个版面要 **2 次请求**（导航页 + 该版页），一天 N 版就是 N+1 次。清单里的
   `pdfUrl` 就是从每版页面上抠出来的。
3. PDF 直链形如 `/attachment/pdf/YYYYMM/DD/<uuid>.pdf`，UUID 无规律，**无法拼算**，必须逐版解析。

## 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| 所有日期都 0 版 / `[no-nav]` | 多半被反爬拦了：响应是 200 但正文只有约 1KB 的 JS 挑战脚本。脚本会自动识别并退避重试，若持续失败就调大 `--interval`（如 800）重跑 |
| 日志频繁 `[风控]` | 正常，说明自动降速在工作。间隔已被自适应抬高到 1–4s，等它自己恢复，不要并多个实例一起跑 |
| 某些日期 404 | 那天没有出报（节假日/休刊/停更）。脚本记为 `no-issue` 并继续，属正常 |
| 某版取不到 PDF | 站点没发布该版 PDF（广告版、临时撤版），清单里 `pdfUrl: null`，下载会跳过 |
| 大小 0.3 MB 的版面 | 纯文字版（公告、理论），不是坏文件。可用 `pdftotext` 看字数确认 |
| 两版文件一模一样 | 跨版连版，站点行为，保留即可 |
| 某报刊最新日期停在过去 | 该报可能停更或搬迁，不是抓取失败；用站点 `/PC/layout/index.html` 看最新一期日期 |

## 扩展

- 换报刊：`--paper` 内置表没有的，就用 `--base <站点>`（同 CMS 的站点都能用）。
- 只想要部分版面：扫描后过滤 `manifest.json` 再让 `download.mjs` 跑（它只读 manifest）。
- 香港《香港商报》《经济导报》在 `ebook.hkcd.com.hk` / `ebook.jdonline.com.hk`，是另一套系统，本技能不适用。
