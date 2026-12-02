# 站点结构参考（sznews.com 数字报）

本文件记录脚本依赖的站点事实。站点改版时先对照这里排查。

## 1. 入口与跳转

`https://sztqb.sznews.com/` 返回一个极简跳转页：

```html
<script>
  if (Mobile.any()) window.location.href = 'https://sztqb.sznews.com/ePaper/index.html#/';
  else             window.location.href = window.location.origin + '/PC/layout/index.html';
</script>
```

`/PC/layout/index.html` 是**最新一期**的静态版面列表页（`<ul id="list">` 里每项是
`<a href="202611/17/node_01.html">第01版 头版</a>` + 一张缩略图）。
因为只列最新一期，所以**历史日期必须按日期路径直接访问**，不能靠这个入口翻页。

## 2. 版面页

```
https://<host>/PC/layout/YYYYMM/DD/node_NN.html
```

例：`https://sztqb.sznews.com/PC/layout/202611/17/node_01.html`

- 任意一版页面都包含**当天全部版面**的左侧导航（`node_01.html` 是最稳的入口）：

  ```html
  <h2>
    <a href="node_01.html" class="nav-item">01 头版</a>
    <a href="node_02.html" class="nav-item">02 要闻</a>
    <a href="node_05.html" class="nav-item">05 建设亚太共同体 促进共同繁荣</a>
  </h2>
  ```

- 页面正文里有一个「点击查看报纸版面」链接，就是版面 PDF：

  ```html
  <a href="../../../../attachment/pdf/202611/17/73726911-ce65-4979-a380-6a66244a8971.pdf"
     class="title-one-banmian-img color-3 title-one-banmian-link" target="_blank">
    <h3>点击查看报纸版面</h3>
    <h4><span class="laiyu">来源：深圳特区报</span><span class="banci"> 版次：01</span></h4>
  </a>
  ```

- 版次另有 `<span class="banci"> 版次：01</span>`，脚本优先用它，取不到时用导航里的序号。

**请求成本**：一版 = 导航页 1 次 + 该版页 1 次；当天第 1 版可复用导航页内容（脚本已这样做）。
一天 N 版 ≈ N+1 次请求。

## 3. PDF 直链

```
https://<host>/attachment/pdf/YYYYMM/DD/<uuid>.pdf
```

- 相对路径里带四个 `../`，脚本用 `attachment/` 之后的部分拼绝对地址。
- UUID 由站点发布时生成，**没有任何可推算的规律**，必须逐版解析页面得到。
- 同一版在不同日期、不同报纸之间 UUID 不重复。

## 4. 反爬（EdgeOne）

高频请求时站点返回 **HTTP 200**，但正文只有约 1KB 的混淆脚本，特征是设置 `EO_Bot_Ssid` Cookie：

```html
<script>function a(a){function n(){... t+="EO_Bot_Ssid="; ...} ...}</script>
```

- 若脚本不识别，就会把这段脚本当成正文（表现为「0 版」）或当成 PDF 存下来（假 PDF）。
- `lib.mjs` 的判定：`content-type` 是 html 且正文 < 2600 字节且包含 `EO_Bot_Ssid`。
- 正确应对：**退避 + 降速 + 保持 Cookie**，不要立刻重试，也不要换 IP 硬刚。
  实测退避 4→8→12s、间隔抬到 1.8–4s 后能自行恢复。

## 5. 出版规律（影响清单数量，不是抓取问题）

| 现象 | 实测 |
| --- | --- |
| 常态版数 | 8 版 |
| 周末 | 常见 4 版 |
| 特刊日 | 可达 20 版（如 2026-08-26）、28 版（2026-11-16，含 16 个周刊页）、16 版（2026-11-17） |
| 跨版连版 | 相邻两版共用同一张横向 PDF，例如 2026-08-26 第10/11版、2026-09-05 第06/07版、2026-11-16 第06/07版 |
| 版面尺寸 | 常规 1008×1462 pt；连版 2123×1462 pt；周刊页 685×1031 pt |
| 单版体积 | 3–8 MB；纯文字公告版可低至 0.3 MB；高像素周刊页可达 40 MB |
| 停更 | 某报可能长期停更（如深圳商报最新一期停在 2026-11-27），检查站点首页列表即可确认 |

## 6. 兄弟报刊

同一套 CMS 的站点（文件名规则、URL 完全一致）：

`sztqb` 深圳特区报 · `szsb` 深圳商报 · `wb` 深圳晚报 · `jb` 晶报 · `szdaily` SHENZHEN DAILY ·
`szjy` 南方教育时报 · `barb` 宝安日报 · `gmxw` 光明新闻 · `lhxw` 龙华新闻

不同系统（本技能不适用）：香港商报 `ebook.hkcd.com.hk`、经济导报 `ebook.jdonline.com.hk`。

## 7. 命名约定

```
<YYYY-MM-DD>_<报纸名>_第<NN>版_<版面简称>.pdf
```

- 日期取版面所属出版日期（不是抓取日期）。
- 版次补零到两位，保证字符串排序正确。
- 版面简称取左侧导航的标签，去掉空格、截断到 `--title-max`（默认 20）字，
  并替换 `\ / : * ? " < > |` 等非法字符。
