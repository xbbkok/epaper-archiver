// 深圳报业集团数字报（sznews.com 系）报刊清单
// 这些站点共用同一套数字报 CMS：版面页 /PC/layout/YYYYMM/DD/node_NN.html，PDF /attachment/pdf/YYYYMM/DD/<uuid>.pdf
export const PAPERS = {
  sztqb: { host: "sztqb.sznews.com", name: "深圳特区报" },
  szsb: { host: "szsb.sznews.com", name: "深圳商报" },
  wb: { host: "wb.sznews.com", name: "深圳晚报" },
  jb: { host: "jb.sznews.com", name: "晶报" },
  szdaily: { host: "szdaily.sznews.com", name: "SHENZHEN DAILY" },
  szjy: { host: "szjy.sznews.com", name: "南方教育时报" },
  barb: { host: "barb.sznews.com", name: "宝安日报" },
  gmxw: { host: "gmxw.sznews.com", name: "光明新闻" },
  lhxw: { host: "lhxw.sznews.com", name: "龙华新闻" },
};

export function resolvePaper({ paper, base, name }) {
  if (paper && PAPERS[paper]) {
    const p = PAPERS[paper];
    return { base: `https://${p.host}`, name: name || p.name, slug: paper };
  }
  if (base) {
    const url = base.replace(/\/+$/, "");
    let host = "";
    try { host = new URL(url).hostname; } catch {}
    const slug = host.split(".")[0] || "epaper";
    const preset = Object.values(PAPERS).find((p) => p.host === host);
    return { base: url, name: name || (preset && preset.name) || slug, slug };
  }
  throw new Error("需要 --paper <slug> 或 --base <https://站点域名>；可用 --list-papers 查看内置报刊。");
}

export function listPapers() {
  return Object.entries(PAPERS)
    .map(([slug, p]) => `  ${slug.padEnd(9)} ${p.name.padEnd(12)} https://${p.host}`)
    .join("\n");
}
