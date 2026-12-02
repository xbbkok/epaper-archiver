#!/usr/bin/env node
// 归档校验：文件是否存在、PDF 头尾是否完整、有无重复内容、按天/按月统计，并报告异常
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { readJson, parseArgs, mb } from "./lib.mjs";

const args = parseArgs();
if (args.help) {
  console.log(`用法: node scripts/verify.mjs --out ./epaper [--json]
检查项：文件存在 / PDF 魔数 / %%EOF 结尾 / 与其他版面完全重复 / 残留 .part`);
  process.exit(0);
}

const out = path.resolve(args.out || "epaper");
const res = readJson(path.join(out, "download-results.json"));
const manifest = readJson(path.join(out, "manifest.json"));
if (!res && !manifest) {
  console.error(`目录 ${out} 里没有清单文件。`);
  process.exit(1);
}
const meta = (res && res.meta) || manifest.meta;
const rows = (res ? res.results : manifest.pages).filter((r) => r.status !== "failed");

const problems = [];
const hashes = new Map();
let ok = 0;
let bytes = 0;
const perDay = new Map();

for (const r of rows) {
  const file = path.join(out, r.file || "");
  if (!r.file) {
    problems.push({ type: "no-file", file: null, note: `${r.date} 第${r.edition}版 无本地文件` });
    continue;
  }
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    problems.push({ type: "missing", file: r.file });
    continue;
  }
  bytes += st.size;
  perDay.set(r.date, (perDay.get(r.date) || 0) + 1);

  const fd = fs.openSync(file, "r");
  const head = Buffer.alloc(5);
  const tail = Buffer.alloc(16);
  fs.readSync(fd, head, 0, 5, 0);
  fs.readSync(fd, tail, 0, 16, Math.max(0, st.size - 16));
  fs.closeSync(fd);
  if (!head.toString("latin1").startsWith("%PDF")) {
    problems.push({ type: "bad-magic", file: r.file });
    continue;
  }
  if (!tail.toString("latin1").includes("%%EOF")) {
    problems.push({ type: "truncated", file: r.file });
    continue;
  }
  if (st.size < 50_000) {
    problems.push({ type: "too-small", file: r.file, note: `${st.size}B` });
    continue;
  }
  ok++;

  const h = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 16);
  if (!hashes.has(h)) hashes.set(h, []);
  hashes.get(h).push(r.file);
}

const dupGroups = [...hashes.values()].filter((g) => g.length > 1);
const partFiles = [];
(function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".part")) partFiles.push(path.relative(out, p));
  }
})(path.join(out, "pdf"));

const dates = [...perDay.keys()].sort();
const months = new Map();
for (const [d, n] of perDay) {
  const m = d.slice(0, 7);
  months.set(m, (months.get(m) || 0) + n);
}

console.log(`报纸    ${meta.paper}（${meta.base}）`);
console.log(`区间    ${meta.start} ~ ${meta.end}`);
console.log(`文件    ${rows.length} 条记录，${ok} 个校验通过，${mb(bytes)} MB`);
console.log(`分布    ${[...months.entries()].sort().map(([m, n]) => `${m}:${n}`).join("  ")}`);
console.log(`重复    ${dupGroups.length} 组内容完全相同的文件（同一张跨版 PDF 被相邻两版共用时属正常）`);
for (const g of dupGroups.slice(0, 6)) console.log(`  · ${g.map((f) => path.basename(f)).join("  ==  ")}`);
if (partFiles.length) console.log(`残留    ${partFiles.length} 个 .part 临时文件（可直接删除）`);

if (problems.length) {
  console.log(`\n异常 ${problems.length} 项：`);
  for (const p of problems.slice(0, 20)) console.log(`  [${p.type}] ${p.file || ""} ${p.note || ""}`);
  if (problems.length > 20) console.log(`  ...另有 ${problems.length - 20} 项`);
} else {
  console.log("\n未发现异常。");
}

if (args.json) {
  console.log("\n---JSON---");
  console.log(
    JSON.stringify(
      { ok: problems.length === 0, paper: meta.paper, files: ok, bytes, months: Object.fromEntries(months), duplicateGroups: dupGroups.length, partFiles: partFiles.length, problems },
      null,
      2
    )
  );
}
process.exit(problems.length ? 1 : 0);
