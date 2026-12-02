#!/usr/bin/env node
// 下载版面 PDF：可断点续传（已存在且校验通过自动跳过），逐个校验 PDF 头尾，最后写 download-results.json
import fs from "node:fs";
import path from "node:path";
import { request, pool, readJson, writeJson, parseArgs, fileNameFor, isPdf, mb, limiter } from "./lib.mjs";

const args = parseArgs();

if (args.help) {
  console.log(`用法: node scripts/download.mjs --out ./epaper

参数:
  --out <dir>        归档目录（scan.mjs 生成的 manifest.json 所在目录），默认 ./epaper
  --conc <N>         并发下载数，默认 5
  --interval <ms>    最小请求间隔，默认 320
  --title-max <N>    文件名中版面名最大字数，默认 20
  --date <YYYY-MM-DD> 只下载某一天（可重复指定）
  --dry-run          只列出将要下载的项，不落盘
  --json             结束时输出机器可读摘要`);
  process.exit(0);
}

const out = path.resolve(args.out || "epaper");
const conc = Number(args.conc) || 5;
const titleMax = Number(args["title-max"]) || 20;
if (args.interval) limiter.minInterval = limiter.floor = Number(args.interval);

const manifestFile = path.join(out, "manifest.json");
const manifest = readJson(manifestFile);
if (!manifest || !Array.isArray(manifest.pages)) {
  console.error(`找不到 ${manifestFile}，请先运行 scripts/scan.mjs`);
  process.exit(1);
}
const { meta } = manifest;
const onlyDates = args.date ? (Array.isArray(args.date) ? args.date : [args.date]) : null;

const pdfRoot = path.join(out, "pdf");
const resultsFile = path.join(out, "download-results.json");

const todo = manifest.pages
  .filter((p) => p.pdfUrl)
  .filter((p) => !onlyDates || onlyDates.includes(p.date));

function targetFor(p) {
  return path.join(pdfRoot, p.date, fileNameFor({ date: p.date, paper: meta.paper, edition: p.edition, title: p.title, titleMax }));
}

function validPdf(file) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return false;
  }
  if (st.size < 50_000) return false; // 版面 PDF 不可能这么小，多半是错误页
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(5);
    fs.readSync(fd, head, 0, 5, 0);
    const tail = Buffer.alloc(16);
    fs.readSync(fd, tail, 0, 16, Math.max(0, st.size - 16));
    return head.toString("latin1").startsWith("%PDF") && tail.toString("latin1").includes("%%EOF");
  } finally {
    fs.closeSync(fd);
  }
}

// 上一轮已成功的保留 ok 标记，便于区分「本次新增 / 历史已有」
const prevOk = new Set();
const prev = readJson(resultsFile);
if (prev && Array.isArray(prev.results)) {
  for (const r of prev.results) if (r.status === "ok") prevOk.add(r.file);
}

const results = [];
let downloaded = 0;
let skipped = 0;
let failed = 0;
let bytes = 0;
const t0 = Date.now();

async function handle(p) {
  const file = targetFor(p);
  const rel = path.relative(out, file).split(path.sep).join("/");

  if (validPdf(file)) {
    skipped++;
    const size = fs.statSync(file).size;
    bytes += size;
    results.push({ date: p.date, edition: p.edition, title: p.title, file: rel, bytes: size, status: prevOk.has(rel) ? "ok" : "cached", url: p.pdfUrl });
    return;
  }
  if (args["dry-run"]) {
    skipped++;
    results.push({ date: p.date, edition: p.edition, title: p.title, file: rel, bytes: 0, status: "planned", url: p.pdfUrl });
    return;
  }

  try {
    const r = await request(p.pdfUrl, { label: "PDF", headers: { Accept: "application/pdf,*/*" } });
    if (r.status !== 200 || !isPdf(r.buf)) {
      throw new Error(`响应异常 status=${r.status} 大小=${r.buf.length}B（可能是错误页）`);
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + ".part";
    fs.writeFileSync(tmp, r.buf);
    fs.renameSync(tmp, file); // 先写 .part 再改名，中断不会留下半截 PDF
    downloaded++;
    bytes += r.buf.length;
    results.push({ date: p.date, edition: p.edition, title: p.title, file: rel, bytes: r.buf.length, status: "ok", url: p.pdfUrl });
  } catch (e) {
    failed++;
    results.push({ date: p.date, edition: p.edition, title: p.title, file: rel, bytes: 0, status: "failed", error: e.message, url: p.pdfUrl });
    console.log(`  [失败] ${rel} :: ${e.message}`);
  }

  const n = downloaded + skipped + failed;
  if (n % 25 === 0 || n === todo.length) {
    const el = Math.max(1, (Date.now() - t0) / 1000);
    const rate = n / el;
    const eta = Math.round((todo.length - n) / Math.max(rate, 0.01));
    console.log(
      `  进度 ${n}/${todo.length}  新下载 ${downloaded} 跳过 ${skipped} 失败 ${failed}  共 ${mb(bytes)}MB  ${rate.toFixed(1)} 个/s  ETA ${eta}s`
    );
  }
}

async function main() {
  if (!todo.length) {
    console.log("清单里没有待下载的 PDF（日期过滤后为空？）");
    return;
  }
  console.log(`报纸    ${meta.paper}（${meta.base}）`);
  console.log(`区间    ${meta.start} ~ ${meta.end}`);
  console.log(`待处理  ${todo.length} 个 PDF${onlyDates ? `（限定日期 ${onlyDates.join(", ")}）` : ""}`);
  console.log(`输出    ${pdfRoot}`);
  if (args["dry-run"]) console.log("模式    预演（不会写文件）");

  await pool(todo, conc, handle);

  results.sort((a, b) => (a.date + a.edition).localeCompare(b.date + b.edition));
  writeJson(resultsFile, {
    meta,
    generatedAt: new Date().toISOString(),
    downloaded,
    skipped,
    failed,
    bytes,
    results,
  });

  const ok = results.filter((r) => r.status !== "failed").length;
  console.log(`\n完成：可用 ${ok} 个（本次新增 ${downloaded}，已有 ${skipped}），失败 ${failed}，合计 ${mb(bytes)} MB`);
  console.log(`明细 -> ${resultsFile}`);
  if (failed) {
    console.log("存在失败项：直接重跑本脚本即可，已下载的会自动跳过（断点续传）。");
    process.exitCode = failed ? 1 : 0;
  }

  if (args.json) {
    console.log("\n---JSON---");
    console.log(JSON.stringify({ ok: !failed, paper: meta.paper, downloaded, skipped, failed, bytes, total: results.length, results: resultsFile }, null, 2));
  }
}

main().catch((e) => {
  console.error("失败：", e.message);
  process.exit(1);
});
