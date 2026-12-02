// 数字报抓取内核：限速、Cookie、反爬挑战识别、版面页/PDF 解析、日期与参数工具
// 无第三方依赖，Node.js >= 18（内置 fetch）
import fs from "node:fs";
import path from "node:path";

export const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ */
/* 全局限速：所有请求共用一个起跑时刻表，被风控时指数退避            */
/* ------------------------------------------------------------------ */
export const limiter = {
  minInterval: Number(process.env.EPAPER_INTERVAL_MS) || 320,
  floor: Number(process.env.EPAPER_INTERVAL_MS) || 320,
  nextSlot: 0,
  async wait() {
    const now = Date.now();
    const at = Math.max(now, this.nextSlot);
    this.nextSlot = at + this.minInterval;
    if (at > now) await sleep(at - now);
  },
  slowDown() {
    this.minInterval = Math.min(4000, Math.round(this.minInterval * 1.8));
  },
  speedUp() {
    this.minInterval = Math.max(this.floor, Math.round(this.minInterval * 0.97));
  },
};

/* ------------------------------------------------------------------ */
/* Cookie：挑战成功后站点会回种 Cookie，后续请求复用                */
/* ------------------------------------------------------------------ */
export const jar = new Map();

function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

function absorb(headers) {
  const sc = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
  for (const line of sc) {
    const first = line.split(";")[0];
    const i = first.indexOf("=");
    if (i > 0) jar.set(first.slice(0, i).trim(), first.slice(i + 1).trim());
  }
}

/* ------------------------------------------------------------------ */
/* 反爬挑战识别                                                       */
/* EdgeOne 对高频请求返回 HTTP 200，但正文只有约 1KB 的 JS 挑战脚本  */
/* （特征是 EO_Bot_Ssid）——不识别就会被当成正常页面或假 PDF 存下来   */
/* ------------------------------------------------------------------ */
export function isChallenge(buf, headers) {
  if (!buf || buf.length > 2600) return false;
  const ct = (headers && headers.get("content-type")) || "";
  if (!/html/i.test(ct)) return false;
  const s = buf.toString("utf8");
  return /EO_Bot_Ssid/.test(s) || /function a\(a\)\{/.test(s);
}

export function isPdf(buf) {
  return !!buf && buf.length > 4 && buf.subarray(0, 4).toString("latin1") === "%PDF";
}

/* ------------------------------------------------------------------ */
/* 请求：限速 -> 挑战识别/退避 -> Cookie -> 重试                      */
/* ------------------------------------------------------------------ */
export async function request(url, opts = {}) {
  const {
    retries = 8,
    headers = {},
    timeoutMs = 90000,
    referer,
    label = "请求",
    quiet = false,
  } = opts;

  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await limiter.wait();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const h = {
        "User-Agent": UA,
        Accept: "*/*",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        ...headers,
      };
      if (referer) h.Referer = referer;
      if (jar.size) h.Cookie = cookieHeader();

      const r = await fetch(url, { headers: h, redirect: "follow", signal: ac.signal });
      absorb(r.headers);
      const buf = Buffer.from(await r.arrayBuffer());

      if (r.status === 404) return { status: 404, buf };

      if (isChallenge(buf, r.headers)) {
        limiter.slowDown();
        const wait = Math.min(45000, 4000 * (attempt + 1));
        if (!quiet) {
          console.log(
            `  [风控] ${url.slice(-56)} 触发挑战页，${wait}ms 后重试（${attempt + 1}/${retries}），请求间隔→${limiter.minInterval}ms`
          );
        }
        await sleep(wait);
        lastErr = new Error("antibot-challenge");
        continue;
      }

      if (r.status === 429 || r.status === 403 || r.status >= 500) {
        limiter.slowDown();
        await sleep(2000 * (attempt + 1));
        lastErr = new Error("HTTP " + r.status);
        continue;
      }

      limiter.speedUp();
      return { status: r.status, buf, headers: r.headers };
    } catch (e) {
      lastErr = e;
      await sleep(Math.min(30000, 1200 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`${label}失败 ${url}：${lastErr && lastErr.message}`);
}

export async function getText(url, opts = {}) {
  const r = await request(url, opts);
  return { ...r, text: r.buf.toString("utf8") };
}

/* ------------------------------------------------------------------ */
/* 并发池：并发度与限速配合，真正的节流在 limiter                   */
/* ------------------------------------------------------------------ */
export async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
      while (true) {
        const k = i++;
        if (k >= items.length) return;
        out[k] = await fn(items[k], k);
      }
    })
  );
  return out;
}

/* ------------------------------------------------------------------ */
/* 日期工具（按本机时区，避免 UTC 跨天）                              */
/* ------------------------------------------------------------------ */
const pad2 = (n) => String(n).padStart(2, "0");

export function toYmd(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function todayYmd() {
  return toYmd(new Date());
}

export function addMonthsClamped(date, months) {
  const d = new Date(date.getTime());
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, lastDay));
  return d;
}

/** 把 --months / --days 换算成闭区间 [start, end] */
export function resolveRange({ start, end, months, days }) {
  const endD = end ? new Date(end + "T00:00:00") : new Date();
  let startD;
  if (start) startD = new Date(start + "T00:00:00");
  else if (months) startD = addMonthsClamped(endD, -Number(months));
  else if (days) {
    startD = new Date(endD.getTime());
    startD.setDate(startD.getDate() - (Number(days) - 1));
  } else startD = addMonthsClamped(endD, -1);
  if (startD > endD) throw new Error(`日期区间非法：${toYmd(startD)} > ${toYmd(endD)}`);
  return { start: toYmd(startD), end: toYmd(endD) };
}

export function datesBetween(start, end) {
  const out = [];
  const s = new Date(start + "T00:00:00");
  const e = new Date(end + "T00:00:00");
  for (let d = new Date(s); d <= e; d.setDate(d.getDate() + 1)) out.push(toYmd(d));
  return out;
}

export function ymdParts(dateStr) {
  const [y, m, d] = dateStr.split("-");
  return { y, m, d, pathPart: `${y}${m}/${d}` };
}

/* ------------------------------------------------------------------ */
/* 版面页解析                                                         */
/* ------------------------------------------------------------------ */
/** 左侧版面导航：<a href="node_01.html" class="nav-item">01 头版</a> */
export function parseNav(html) {
  const items = [];
  const re = /<a\s+href="(node_\d+\.html)"[^>]*class="nav-item"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const raw = m[2]
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const mm = raw.match(/^(\d+)\s*(.*)$/);
    if (!mm) continue;
    items.push({ node: m[1], num: mm[1], title: mm[2].trim() || mm[1] });
  }
  return items;
}

/** 版面 PDF 直链："点击查看报纸版面" 那个 <a href=".../attachment/pdf/..."> */
export function parsePdf(html) {
  const m = html.match(/href="([^"]*\/attachment\/pdf\/[^"]+\.pdf)"/i);
  if (!m) return null;
  const href = m[1].trim();
  if (/^https?:/i.test(href)) return href;
  const i = href.indexOf("attachment/");
  return i >= 0 ? href.slice(i) : href;
}

/** 版次：<span class="banci"> 版次：01</span> */
export function parseEdition(html) {
  const m = html.match(/版次[：:]\s*(\d+)/);
  return m ? m[1] : null;
}

/* ------------------------------------------------------------------ */
/* 文件与参数工具                                                     */
/* ------------------------------------------------------------------ */
export function safeName(s) {
  return String(s)
    .replace(/[\\/:*?"<>|\r\n\t]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 文件名里的版面简称：去空格、限长（默认 20 字） */
export function shortTitle(t, max = 20) {
  const s = safeName(t).replace(/\s+/g, "");
  return s.length > max ? s.slice(0, max) : s;
}

export function fileNameFor({ date, paper, edition, title, titleMax = 20 }) {
  const ed = String(edition || "").padStart(2, "0");
  return `${date}_${safeName(paper)}_第${ed}版_${shortTitle(title, titleMax)}.pdf`;
}

export function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2), "utf8");
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

/** 极简 CLI 解析：--key value / --flag，支持 --key=value */
export function parseArgs(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      out._.push(a);
      continue;
    }
    let key = a.slice(2);
    let val = true;
    const eq = key.indexOf("=");
    if (eq >= 0) {
      val = key.slice(eq + 1);
      key = key.slice(0, eq);
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
      val = argv[++i];
    }
    out[key] = val;
  }
  return out;
}

export function banner(text) {
  console.log(`\n=== ${text} ===`);
}

export function mb(bytes) {
  return (bytes / 1048576).toFixed(1);
}
