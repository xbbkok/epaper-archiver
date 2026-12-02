#!/usr/bin/env node
// 生成归档索引：index.html（按月分组、可点开 PDF）、index.csv、README.md
import fs from "node:fs";
import path from "node:path";
import { readJson, parseArgs, mb } from "./lib.mjs";

const args = parseArgs();
if (args.help) {
  console.log(`用法: node scripts/index.mjs --out ./epaper
参数:
  --out <dir>   归档目录，默认 ./epaper`);
  process.exit(0);
}

const out = path.resolve(args.out || "epaper");
const res = readJson(path.join(out, "download-results.json"));
const manifest = readJson(path.join(out, "manifest.json"));
if (!res && !manifest) {
  console.error(`目录 ${out} 里既没有 download-results.json 也没有 manifest.json，请先扫描/下载。`);
  process.exit(1);
}

const meta = (res && res.meta) || manifest.meta;
const rows = (res ? res.results : manifest.pages.map((p) => ({ ...p, file: "", bytes: 0, status: p.pdfUrl ? "pending" : "no-pdf" })))
  .filter((r) => r.status !== "failed" && r.status !== "no-pdf");

if (!rows.length) {
  console.error("没有可写入索引的版面。");
  process.exit(1);
}

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const byDate = new Map();
for (const r of rows) {
  if (!byDate.has(r.date)) byDate.set(r.date, []);
  byDate.get(r.date).push(r);
}
const dates = [...byDate.keys()].sort();
for (const d of dates) byDate.get(d).sort((a, b) => String(a.edition).localeCompare(String(b.edition)));

const totalBytes = rows.reduce((s, r) => s + (r.bytes || 0), 0);
const added = rows.filter((r) => r.status === "ok").length;
const monthName = (m) => `${m.slice(0, 4)}年${Number(m.slice(5, 7))}月`;
const months = [...new Set(dates.map((d) => d.slice(0, 7)))].sort();

/* ---------------- index.html ---------------- */
const body = months
  .map((mon) => {
    const mDays = dates.filter((d) => d.startsWith(mon));
    const mRows = mDays.flatMap((d) => byDate.get(d));
    const inner = mDays
      .map((d) => {
        const items = byDate.get(d);
        const lis = items
          .map((r) => {
            const ed = String(r.edition).padStart(2, "0");
            const link = r.file ? `<a href="${esc(r.file)}" target="_blank">` : `<a href="${esc(r.url || "#")}" target="_blank">`;
            return `<li>${link}<b>第${ed}版</b> ${esc(r.title)}</a><span>${mb(r.bytes || 0)}MB</span></li>`;
          })
          .join("\n");
        return `<section>
  <h3>${d} <small>${items.length} 版 · ${mb(items.reduce((s, r) => s + (r.bytes || 0), 0))} MB</small></h3>
  <ul>
${lis}
  </ul>
</section>`;
      })
      .join("\n");
    return `<h2>${monthName(mon)} <small>${mDays.length} 天 · ${mRows.length} 版 · ${mb(mRows.reduce((s, r) => s + (r.bytes || 0), 0))} MB</small></h2>
${inner}`;
  })
  .join("\n");

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${esc(meta.paper)} 版面 PDF 归档（${meta.start} ~ ${meta.end}）</title>
<style>
  :root{--ink:#1b1b1f;--muted:#6b7280;--line:#e5e7eb;--accent:#c8102e;--bg:#fafaf9}
  *{box-sizing:border-box}
  body{margin:0 auto;padding:40px 24px 80px;background:var(--bg);color:var(--ink);max-width:1100px;
       font:15px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
  header{border-bottom:3px solid var(--accent);padding-bottom:16px;margin-bottom:28px}
  h1{margin:0 0 6px;font-size:26px;letter-spacing:.5px}
  .meta{color:var(--muted);font-size:13px}
  .stats{display:flex;gap:28px;margin-top:14px;flex-wrap:wrap}
  .stats div{font-size:13px;color:var(--muted)}
  .stats b{display:block;font-size:22px;color:var(--ink)}
  section{background:#fff;border:1px solid var(--line);border-radius:10px;padding:14px 18px;margin-bottom:14px}
  h2{font-size:20px;margin:34px 0 12px;padding-bottom:8px;border-bottom:2px solid var(--accent);
     display:flex;justify-content:space-between;align-items:baseline}
  h3{font-size:16px;margin:0 0 10px;display:flex;justify-content:space-between;align-items:baseline}
  h2 small,h3 small{color:var(--muted);font-weight:400;font-size:12px}
  ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:4px 22px}
  li{display:flex;justify-content:space-between;gap:10px;padding:5px 0;border-bottom:1px dashed var(--line)}
  li span{color:var(--muted);font-size:12px;white-space:nowrap}
  a{color:var(--ink);text-decoration:none}
  a:hover{color:var(--accent);text-decoration:underline}
  b{font-weight:600}
  footer{margin-top:40px;padding-top:14px;border-top:1px solid var(--line);color:var(--muted);font-size:12px}
</style>
</head>
<body>
<header>
  <h1>${esc(meta.paper)} · 版面 PDF 归档</h1>
  <div class="meta">来源 <a href="${esc(meta.base)}" target="_blank">${esc(meta.base)}</a> ｜ 时间范围 ${meta.start} ~ ${meta.end} ｜ 生成于 ${new Date().toLocaleString("zh-CN")}</div>
  <div class="stats">
    <div><b>${dates.length}</b>天</div>
    <div><b>${rows.length}</b>个版面</div>
    <div><b>${mb(totalBytes)}</b>MB</div>
    <div><b>${added}</b>本次新增</div>
  </div>
</header>
${body}
<footer>仅供个人学习与研究使用；版面内容版权归原权利人与出版单位所有，请勿用于商业用途或二次传播。</footer>
</body>
</html>`;
fs.writeFileSync(path.join(out, "index.html"), html, "utf8");

/* ---------------- index.csv ---------------- */
const csv = ["日期,报纸,版次,版面,文件,大小MB,状态,原始PDF链接"];
for (const r of rows) {
  csv.push(
    [
      r.date,
      meta.paper,
      r.edition,
      `"${String(r.title || "").replace(/"/g, '""')}"`,
      `"${r.file || ""}"`,
      (r.bytes ? mb(r.bytes) : "0.0"),
      r.status,
      r.url || "",
    ].join(",")
  );
}
fs.writeFileSync(path.join(out, "index.csv"), "\uFEFF" + csv.join("\r\n"), "utf8");

/* ---------------- README.md ---------------- */
const monthly = months
  .map((m) => {
    const rs = rows.filter((r) => r.date.startsWith(m));
    return `| ${monthName(m)} | ${new Set(rs.map((r) => r.date)).size} | ${rs.length} | ${mb(rs.reduce((s, r) => s + (r.bytes || 0), 0))} |`;
  })
  .join("\n");

const readme = `# ${meta.paper} 版面 PDF 归档

- 站点：${meta.base}
- 范围：${meta.start} ~ ${meta.end}（${dates.length} 天）
- 版面：${rows.length} 个 PDF，合计 ${mb(totalBytes)} MB
- 命名：\`日期_报纸_第NN版_版面名.pdf\`，按日期分目录存放于 \`pdf/日期/\`

## 按月统计

| 月份 | 天数 | 版面数 | 大小(MB) |
| --- | --- | --- | --- |
${monthly}

## 目录

| 路径 | 说明 |
| --- | --- |
| \`pdf/<日期>/\` | 按天归档的版面 PDF |
| \`index.html\` | 可视化索引，浏览器打开即可点开 PDF |
| \`index.csv\` | 索引表（日期/版次/版面/文件/大小/状态/原始链接） |
| \`manifest.json\` | 扫描得到的版面元数据（含 PDF 原始直链） |
| \`download-results.json\` | 下载明细与校验状态 |

## 免责声明

本归档仅供个人学习与研究使用。版面内容的著作权归原权利人及出版单位所有，
请勿用于商业用途、二次传播或其他侵犯著作权的行为。详见仓库 \`DISCLAIMER.md\`。
`;
fs.writeFileSync(path.join(out, "README.md"), readme, "utf8");

console.log(`索引 -> ${path.join(out, "index.html")}`);
console.log(`表格 -> ${path.join(out, "index.csv")}`);
console.log(`说明 -> ${path.join(out, "README.md")}`);
console.log(`${dates.length} 天 / ${rows.length} 版 / ${mb(totalBytes)} MB`);
