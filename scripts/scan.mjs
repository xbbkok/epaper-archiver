#!/usr/bin/env node
// 扫描版面清单：遍历日期 -> 版面页 -> 提取版次/版面名/PDF 直链，写入 manifest.json（可与已有清单合并）
import path from "node:path";
import {
  pool, getText, datesBetween, resolveRange, ymdParts,
  parseNav, parsePdf, parseEdition, writeJson, readJson, parseArgs, limiter,
} from "./lib.mjs";
import { resolvePaper, listPapers } from "./papers.mjs";

const args = parseArgs();

if (args["list-papers"]) {
  console.log("内置报刊（--paper <slug>）：");
  console.log(listPapers());
  process.exit(0);
}
if (args.help) {
  console.log(`用法: node scripts/scan.mjs --paper sztqb --months 1 --out ./epaper

参数:
  --paper <slug>      内置报刊标识（--list-papers 查看），或用 --base 指定站点
  --base <url>        数字报站点首页，如 https://sztqb.sznews.com
  --name <名称>        报纸显示名（用于文件名与索引），默认取内置表
  --months <N>        最近 N 个月（含今天）
  --days <N>          最近 N 天
  --start <YYYY-MM-DD> 起始日（与 --end 搭配）
  --end <YYYY-MM-DD>   结束日，默认今天
  --out <dir>         归档目录，默认 ./epaper
  --conc <N>          并发数，默认 2（真正的节流由全局请求间隔控制）
  --interval <ms>     最小请求间隔，默认 320
  --json              结束时输出机器可读摘要`);
  process.exit(0);
}

const paper = resolvePaper(args);
const out = path.resolve(args.out || "epaper");
const range = resolveRange(args);
const conc = Number(args.conc) || 2;
if (args.interval) limiter.minInterval = limiter.floor = Number(args.interval);

const manifestFile = path.join(out, "manifest.json");
const old = readJson(manifestFile);
if (old && old.meta && old.meta.base !== paper.base) {
  console.error(
    `输出目录已被另一份报纸占用：${old.meta.base}\n请为 ${paper.base} 指定不同的 --out，避免清单混杂。`
  );
  process.exit(1);
}

async function scanDate(dateStr) {
  const { pathPart } = ymdParts(dateStr);
  const firstUrl = `${paper.base}/PC/layout/${pathPart}/node_01.html`;
  const first = await getText(firstUrl, { referer: `${paper.base}/PC/layout/index.html`, label: "版面页" });
  if (first.status === 404) return { date: dateStr, pages: [], note: "no-issue" };

  const nav = parseNav(first.text);
  if (nav.length === 0) return { date: dateStr, pages: [], note: "no-nav" };

  const pages = await pool(nav, conc, async (it) => {
    const pageUrl = `${paper.base}/PC/layout/${pathPart}/${it.node}`;
    let pdfUrl = null;
    let edition = null;
    let err = null;
    if (it.node === "node_01.html") {
      pdfUrl = parsePdf(first.text);
      edition = parseEdition(first.text);
    } else {
      try {
        const r = await getText(pageUrl, { referer: firstUrl, label: "版面页" });
        if (r.status === 200) {
          pdfUrl = parsePdf(r.text);
          edition = parseEdition(r.text);
        }
      } catch (e) {
        err = e.message;
      }
    }
    const abs = pdfUrl && /^https?:/i.test(pdfUrl) ? pdfUrl : pdfUrl ? `${paper.base}/${pdfUrl}` : null;
    return { date: dateStr, edition: edition || it.num, title: it.title, pageUrl, pdfUrl: abs, err };
  });

  return { date: dateStr, pages, note: "" };
}

async function main() {
  const dates = datesBetween(range.start, range.end);
  console.log(`站点    ${paper.base}（${paper.name}）`);
  console.log(`区间    ${range.start} ~ ${range.end}，共 ${dates.length} 天`);
  console.log(`输出    ${out}`);
  if (old) console.log(`合并    已有清单 ${old.meta.days?.length ?? 0} 天 / ${old.pages?.length ?? 0} 版`);

  const newPages = [];
  const newDays = [];
  for (const d of dates) {
    try {
      const r = await scanDate(d);
      const ok = r.pages.filter((p) => p.pdfUrl).length;
      const gap = r.pages.length - ok;
      console.log(
        `  ${d}  ${String(r.pages.length).padStart(2)} 版   PDF ${String(ok).padStart(2)}` +
          (gap ? `  (缺 ${gap})` : "") +
          (r.note ? `  [${r.note}]` : "")
      );
      newDays.push({ date: d, pages: r.pages.length, pdf: ok, note: r.note });
      newPages.push(...r.pages);
    } catch (e) {
      console.log(`  ${d}  ERROR ${e.message}`);
      newDays.push({ date: d, pages: 0, pdf: 0, note: "error: " + e.message });
    }
  }

  // 合并：本次扫描日期覆盖旧值，其余保留（支持分批累加归档）
  const scanned = new Set(newDays.map((d) => d.date));
  const pages = [...(old?.pages || []).filter((p) => !scanned.has(p.date)), ...newPages].sort(
    (a, b) => (a.date + String(a.edition).padStart(2, "0")).localeCompare(b.date + String(b.edition).padStart(2, "0"))
  );
  const days = [...(old?.meta?.days || []).filter((d) => !scanned.has(d.date)), ...newDays].sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  const covered = days.filter((d) => d.pages > 0).map((d) => d.date);
  const meta = {
    base: paper.base,
    paper: paper.name,
    slug: paper.slug,
    scannedAt: new Date().toISOString(),
    start: covered[0],
    end: covered[covered.length - 1],
    coveredDays: covered.length,
    noIssueDays: days.filter((d) => d.note === "no-issue").map((d) => d.date),
    totalPages: pages.length,
    pdfPages: pages.filter((p) => p.pdfUrl).length,
    days,
  };
  writeJson(manifestFile, { meta, pages });

  const missing = pages.filter((p) => !p.pdfUrl);
  console.log(`\n清单 -> ${manifestFile}`);
  console.log(`累计 ${pages.length} 版（${covered.length} 天有报），${meta.pdfPages} 个 PDF 直链`);
  if (missing.length) {
    console.log(`注意：${missing.length} 个版面没取到 PDF 直链（多为站点未发布该版 PDF）：`);
    for (const p of missing.slice(0, 8)) console.log(`  ${p.date} 第${p.edition}版 ${p.title}`);
    if (missing.length > 8) console.log(`  ...另有 ${missing.length - 8} 个`);
  }
  const noIssue = meta.noIssueDays;
  if (noIssue.length) console.log(`无报纸日期（休刊/未发布）：${noIssue.join(", ")}`);

  if (args.json) {
    console.log("\n---JSON---");
    console.log(JSON.stringify({ ok: true, base: paper.base, paper: paper.name, start: meta.start, end: meta.end, days: covered.length, pages: pages.length, pdfPages: meta.pdfPages, missing: missing.length, manifest: manifestFile }, null, 2));
  }
}

main().catch((e) => {
  console.error("失败：", e.message);
  process.exit(1);
});
