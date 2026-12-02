# 排障手册

按顺序自上而下试，多数问题在前两步就解决了。

## 0. 一分钟自检

```bash
node -v                                   # 需要 >= 18（用内置 fetch）
node scripts/run.mjs --list-papers        # 内置报刊表
node scripts/scan.mjs --paper sztqb --days 1 --out ./_probe --interval 800
```

`--days 1 --interval 800` 只抓一天、放宽间隔，是最小可行探测。
能出「N 版 PDF N」说明站点与网络都正常，问题就只剩范围/磁盘/并发。

## 1. 全部日期都是 0 版 / 出现 `[no-nav]`

**症状**：日志里每天都是 `0 版 [no-nav]`，或脚本反复打印 `[风控]` 最后失败。

**原因**：被 EdgeOne 拦了，返回的是 1KB 左右的 JS 挑战页（HTTP 200）。

**处理**：

1. 手动确认响应长度：
   ```bash
   node -e "fetch('https://sztqb.sznews.com/PC/layout/202611/17/node_01.html').then(async r=>{const t=await r.text();console.log(r.status,t.length,/EO_Bot_Ssid/.test(t))})"
   ```
   输出 `200 14388 false` 为正常；`200 986 true` 即挑战页。
2. 等待 1–2 分钟（限流窗口会自然过期），用更大的间隔重跑：`--interval 800`。
3. **不要**同时开多个实例，也不要换用高频重试——那只会延长封禁。

## 2. 某些日期 404

**正常。** 站点那天没有出报（休刊、节假日、停更）。脚本记为 `no-issue` 继续跑。
要确认某天到底有没有报纸，直接看站点 `/PC/layout/index.html` 里最新一期的日期，
或试探 `node_index.html` 是否存在。

## 3. 某版取不到 PDF（`pdfUrl: null`）

站点没发布该版 PDF（常见于临时撤版、纯广告版）。清单里留空，下载跳过。
数量少属正常；如果**整天**都取不到，回到第 1 条排查。

## 4. 下载出现 `[失败]`

- 单个失败：直接重跑 `download.mjs`，已完成的会跳过。
- 大面积失败：多半是触发了限流，`--interval 800 --conc 2` 重跑。
- 报 `响应异常 status=200 大小=986B`：就是挑战页，见第 1 条。

## 5. 校验报 `too-small` / `bad-magic` / `truncated`

- `too-small`（< 50KB）：可能是挑战页或错误页被存下来了。删掉该文件后重下：
  `node scripts/download.mjs --out <dir> --date <日期>`。
- `truncated`：下载中断。删掉该文件重跑。
- 残留 `.part`：中断留下的临时文件，可安全删除。

## 6. 校验报「重复内容」

若两条是同一天相邻版次（如 `第10版` 与 `第11版`），是**跨版连版**，站点正常行为。
不是同一天或不相邻的重复，才需要怀疑解析错位。

## 7. 体积远超预期

单个版面 3–8 MB，特刊页可达 40 MB。估算：`天数 × 日均版数 × 6MB`。
只要头版或特定版面时，删掉 `manifest.json` 里不需要的条目再跑 `download.mjs`；
或先 `--dry-run` 看清单。

## 8. 磁盘空间

下载前先看剩余空间。Windows 上 `Get-PSDrive C` / `fsutil volume diskfree C:` 在某些受限环境
会失败，可改用：

```bash
node -e "console.log(require('fs').statfsSync('.'))"
```

## 9. 想换一份清单 / 重来

- 只重下某个日期：`--date 2026-11-17`（可重复传入多个）。
- 只想重建索引：直接 `node scripts/index.mjs --out <dir>`，不动 PDF。
- 彻底重来：删掉 `<out>/pdf` 与 `<out>/manifest.json`，重新 scan + download。
  **不要**只删 `manifest.json` 而保留 pdf 目录——那会让下一次扫描重新请求全部页面。
