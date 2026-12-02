#!/usr/bin/env node
// 一键跑完整流程：scan -> download -> index
// 适合「把最近 N 个月的报纸版面存下来」这类一句话任务
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, resolveRange } from "./lib.mjs";
import { resolvePaper, listPapers } from "./papers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = parseArgs();

if (args["list-papers"]) {
  console.log(listPapers());
  process.exit(0);
}
if (args.help) {
  console.log(`用法: node scripts/run.mjs --paper sztqb --months 1 --out ./epaper

参数与 scan.mjs 相同（--paper/--base/--name/--months/--days/--start/--end/--out/--conc/--interval），
另有 --skip-download 只扫描与建索引，--skip-index 不生成索引。`);
  process.exit(0);
}

const paper = resolvePaper(args);
const out = args.out || "epaper";
const range = resolveRange(args);

const common = ["--out", out];
for (const k of ["conc", "interval", "title-max"]) if (args[k]) common.push("--" + k, String(args[k]));
const scanArgs = [...common, args.paper ? "--paper" : "--base", args.paper ? String(args.paper) : paper.base];
if (args.name) scanArgs.push("--name", String(args.name));
if (args.start) scanArgs.push("--start", String(args.start));
if (args.end) scanArgs.push("--end", String(args.end));
if (args.months) scanArgs.push("--months", String(args.months));
if (args.days) scanArgs.push("--days", String(args.days));

function run(script, argv) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(here, script), ...argv], { stdio: "inherit" });
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${script} 退出码 ${code}`))));
    child.on("error", reject);
  });
}

async function main() {
  console.log(`目标：${paper.name}  ${range.start} ~ ${range.end}  ->  ${path.resolve(out)}`);
  await run("scan.mjs", scanArgs);
  if (!args["skip-download"]) await run("download.mjs", common);
  if (!args["skip-index"]) await run("index.mjs", ["--out", out]);
  console.log("\n全部完成。用浏览器打开 index.html 即可浏览，或直接进 pdf/<日期>/ 取文件。");
}

main().catch((e) => {
  console.error("\n流程中断：", e.message);
  process.exit(1);
});
