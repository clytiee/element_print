// 预览页：读 payload → 渲染 → 版式设置（即时生效）→ 打印 / 导出单文件 HTML

import {
  DEFAULT_SETTINGS,
  THEME_PRESETS,
  MARGIN_PRESETS,
  FONT_PRESETS,
  BODY_WEIGHTS,
  EREADER_DEFAULTS,
  MOBILE_DEFAULTS,
  LAYOUT_KEYS,
  profileKey,
  pickLayout,
  pickShared,
  loadSettings,
  saveSettings,
  flushSettings,
  forgetProfile,
} from "../shared/settings.js";
import { QUOTES, QUOTES_EN } from "../shared/quotes.js";
import "../shared/site-memory.js";

const params = new URLSearchParams(location.search);
const payloadId = params.get("id") || "";
const STORAGE_KEY = "ep:payload:" + payloadId;

const $ = (id) => document.getElementById(id);
const t = (key, substitutions) => chrome.i18n.getMessage(key, substitutions) || key;
// 界面语言：用于隐藏只对某种语言有意义的设置项（公文版式、中文字体、百度翻译等）
const UI_LANG = String(chrome.i18n.getUILanguage() || "").toLowerCase();
const IS_EN_UI = UI_LANG.startsWith("en");

function applyLocaleVisibility() {
  const hideTag = IS_EN_UI ? "zh" : "en";
  document.querySelectorAll("[data-locale-hide]").forEach((el) => {
    if (el.dataset.localeHide === hideTag) el.hidden = true;
  });
  // 分段控件少一项时改两列，避免隐藏后还留空档
  ["segTheme", "segPageFormat"].forEach((id) => {
    const seg = $(id);
    if (!seg) return;
    const shown = Array.from(seg.querySelectorAll("button")).filter((b) => !b.hidden).length;
    seg.classList.toggle("ep-seg--three", shown === 3);
    seg.classList.toggle("ep-seg--two", shown === 2);
  });
  if (IS_EN_UI && state.settings) {
    // 存量设置里可能还留着中文专属项，英文界面下回落到通用值
    if (state.settings.theme === "gov") {
      state.settings.theme = "paper";
      Object.assign(state.settings, THEME_PRESETS.paper || {});
    }
    if (state.settings.engine === "baidu") state.settings.engine = "deepl";
    if (!fontKeyVisible(state.settings.bodyFont)) state.settings.bodyFont = "times";
    if (state.settings.titleFont !== "inherit" && !fontKeyVisible(state.settings.titleFont)) {
      state.settings.titleFont = "inherit";
    }
    // 英文界面默认把内容翻成英文；用户手动选过则保留其选择
    if (!state.settings.targetLangManual || !state.settings.targetLang) {
      state.settings.targetLang = IS_EN_UI ? "EN" : "ZH";
    }
  } else if (state.settings && (!state.settings.targetLangManual || !state.settings.targetLang)) {
    state.settings.targetLang = "ZH";
  }
}

function applyStaticI18n() {
  document.title = t("previewTitle");
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const msg = t(el.dataset.i18n);
    el.textContent = msg;
    // 提示条会被省略号截断，同步把全文写进 title 供悬停查看
    if (el.id === "hintText") el.title = msg;
  });
  document.querySelectorAll("[data-i18n-title]").forEach((el) => {
    const msg = t(el.dataset.i18nTitle);
    el.title = msg;
    el.setAttribute("aria-label", msg);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });
  const labels = {
    origBtn: "viewSource",
    mixBtn: "viewMixed",
    biBtn: "viewTranslation",
  };
  Object.entries(labels).forEach(([id, key]) => {
    const el = $(id);
    if (el) el.textContent = t(key);
  });

  const titleLabels = {
    editBtn: "editTitle",
    trimBtn: "trimTitle",
    titleBtn: "titleTitle",
    imgBtn: "imgOnTitle",
    iconBtn: "iconsOnTitle",
    restoreBtn: "restoreTitle",
    readBtn: "readModeTitle",
    readExit: "readModeExitTitle",
    readThemeBtn: "readPaletteTitle",
    origBtn: "sourceViewTitle",
    mixBtn: "mixedViewTitle",
    biBtn: "biViewTitle",
  };
  Object.entries(titleLabels).forEach(([id, key]) => {
    const el = $(id);
    if (!el) return;
    el.title = t(key);
    el.setAttribute("aria-label", t(key));
  });

  const fmtTitleKeys = {
    fontDown: "fontDownTitle",
    fontUp: "fontUpTitle",
    bold: "boldTitle",
    italic: "italicTitle",
    underline: "underlineTitle",
    strikeThrough: "strikeTitle",
    justifyLeft: "alignLeftTitle",
    justifyCenter: "alignCenterTitle",
    justifyRight: "alignRightTitle",
    indent: "indentTitle",
    h2: "h2Title",
    h3: "h3Title",
    quote: "quoteTitle",
    ol: "olTitle",
    ul: "ulTitle",
    clearFormat: "clearFormatTitle",
    replace: "replaceTitle",
  };
  document.querySelectorAll(".ep-fmt[data-cmd]").forEach((el) => {
    const key = fmtTitleKeys[el.dataset.cmd];
    if (!key) return;
    el.title = t(key);
    el.setAttribute("aria-label", t(key));
  });

  const placeholders = {
    replaceFind: "replaceFindPlaceholder",
    replaceRepl: "replaceReplPlaceholder",
  };
  Object.entries(placeholders).forEach(([id, key]) => {
    const el = $(id);
    if (el) el.placeholder = t(key);
  });
}

applyStaticI18n();

// 正文图片显示档位：只改预览/打印里的最大宽度，不动抽取下来的原图
const IMG_SIZE_MAX = { small: "40%", mid: "65%", full: "100%" };

// 10.3″ 掌阅 iReader：1404×1872，4:3 竖屏，页面按 157×209mm 排
const EREADER_PAGE = {
  w: "157mm",
  h: "209mm",
  mt: 11,
  mr: 10,
  mb: 11,
  ml: 10,
};

// 华为 Pura 70 Pro：1260×2844，6.77″ 可视矩形约 69.7×157.2mm，取整 70×157mm
const MOBILE_PAGE = {
  w: "70mm",
  h: "157mm",
  mt: 3,
  mr: 3,
  mb: 3,
  ml: 3,
};

// 电纸书默认排版由 settings.js 统一提供

function applyEreaderDefaults(force = false) {
  const s = state.settings;
  if (force || s.bodyWeight === DEFAULT_SETTINGS.bodyWeight) s.bodyWeight = EREADER_DEFAULTS.bodyWeight;
  if (force || s.fontSize === DEFAULT_SETTINGS.fontSize) s.fontSize = EREADER_DEFAULTS.fontSize;
  if (force || s.lineHeightMode === DEFAULT_SETTINGS.lineHeightMode) s.lineHeightMode = EREADER_DEFAULTS.lineHeightMode;
  if (force || s.lineHeight === DEFAULT_SETTINGS.lineHeight) s.lineHeight = EREADER_DEFAULTS.lineHeight;
  if (force || s.paraAfter === DEFAULT_SETTINGS.paraAfter) s.paraAfter = EREADER_DEFAULTS.paraAfter;
}

const isEreader = (s) => s.pageFormat === "ereader";
const isMobile = (s) => s.pageFormat === "mobile";

const state = {
  settings: { ...DEFAULT_SETTINGS },
  profiles: {},
  payload: null,
  lang: "zh",
  ready: false,
  biShown: false, // 本次窗口里由工具栏「翻译」临时开出的对照视图，不写进设置
  view: "source", // source（原文） | mixed（中英混排） | bi（左右对照）
};

// 本地调试入口：预览页控制台用于查看当前设置、payload 与段落译文配对
window.__epDebug = {
  get state() { return state; },
  get payload() { return state.payload; },
  get locale() { return chrome.i18n.getUILanguage(); },
  // 阅读模式的基线网格与分页实测值（没进过阅读模式时为 null）
  get readGrid() { return readMetrics; },
};

// 当前是否处于左右对照视图
function biActive() {
  return state.view === "bi";
}

// 当前是否处于原始中英混排视图
function mixedActive() {
  return state.view === "mixed";
}

// 手机下「翻译」的隐含串行形式：原文段落后紧跟译文段落，上下堆叠
function serialActive() {
  return state.view === "serial";
}

// 记住工具栏所选视图；串行是手机下翻译的内部形式，落盘仍记为 bi
function persistView() {
  state.settings.view = state.view === "serial" ? "bi" : state.view;
  saveSettings(state.settings, state.profiles);
}

// 是否存在可还原的混排快照（抽取时识别到内联译文才会有）
function hasMixed() {
  return Boolean(state.payload && state.payload.mixedHtml);
}

// 翻译引擎：两家凭据各存一份，界面按当前引擎只显示自己那组
function syncBiCreds() {
  const s = state.settings;
  const baidu = s.engine === "baidu";
  $("deeplKeyRow").hidden = baidu;
  $("baiduAppIdRow").hidden = !baidu;
  $("baiduKeyRow").hidden = !baidu;
  $("engineNote").textContent = baidu
    ? t("engineNoteBaidu")
    : t("engineNoteDeepl");
}

function engineReady(s) {
  return s.engine === "baidu"
    ? Boolean(s.baiduAppId && s.baiduKey)
    : Boolean(s.deeplKey);
}

function engineMissingText(s) {
  return s.engine === "baidu"
    ? t("missingBaidu")
    : t("missingDeepl");
}

/* ---------- 工具 ---------- */

function pad(n) {
  return String(n).padStart(2, "0");
}

// 面板上字号、固定行距按 px 显示（打印仍用 pt，1pt = 4/3px @96dpi）
function ptToPx(pt) {
  return Math.round(Number(pt || 0) * 4 / 3 * 10) / 10;
}

function fmtTime(ts) {
  const d = new Date(ts || Date.now());
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const MONTH_EN = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];

// 页面给的时间常常是 ISO（2025-05-10T18:58:58+00:00），显示成「2025年5月10日」这种常见写法；
// 本来就是人话的日期原样保留，时间部分只有非零点才带上
function formatPubDate(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const m = raw.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/
  );
  if (!m) return raw;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const hh = m[4] ? Number(m[4]) : 0;
  const mm = m[5] ? Number(m[5]) : 0;
  if (!y || mo < 1 || mo > 12 || d < 1 || d > 31) return raw;
  const time = hh || mm ? `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}` : "";
  if (state && state.lang === "en") {
    const date = `${MONTH_EN[mo - 1]} ${d}, ${y}`;
    return time ? `${date}, ${time}` : date;
  }
  const date = `${y}年${mo}月${d}日`;
  return time ? `${date} ${time}` : date;
}

function esc(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeFileName(title) {
  const base = String(title || "element-print")
    .replace(/\s+/g, " ")
    .replace(/[\\/:*?"<>|]/g, "")
    .trim()
    .slice(0, 60);
  return base || "element-print";
}

/* ---------- 渲染 ---------- */

const BLOCKISH = new Set([
  "P", "DIV", "SECTION", "ARTICLE", "LI", "UL", "OL", "TD", "TH", "TR",
  "BLOCKQUOTE", "FIGURE", "FIGCAPTION", "HEADER", "FOOTER", "PRE", "TABLE",
  "DL", "DD", "DT", "H1", "H2", "H3", "H4", "H5", "H6", "IMG", "HR",
  "ASIDE", "MAIN", "NAV", "FORM", "FIELDSET",
]);

function hasBlockChild(node) {
  return Array.from(node.children).some((child) => BLOCKISH.has(child.tagName) || child.classList.contains("ep-hd"));
}

/* 段落标题：抽取时 h1–h6 已统一成 .ep-hd + data-lvl，这里仍兼容旧载荷里的标签 */
const HEAD_SEL = ".ep-hd, h1, h2, h3, h4, h5, h6";
function isHead(node) {
  return !!node && node.nodeType === 1 && (node.classList.contains("ep-hd") || /^H[1-6]$/.test(node.tagName));
}
// 段落标题的级别只作为数据存在：1＝一级段落标题，2＝次级，3 以下只加粗
function headLevel(node) {
  if (!node || node.nodeType !== 1) return 0;
  const rank = Number(node.getAttribute("data-rank"));
  if (rank >= 1 && rank <= 6) return rank;
  const cls = /ep-hd--([1-6])/.exec(node.className || "");
  if (cls) return Number(cls[1]);
  const tag = /^H([1-6])$/.exec(node.tagName);
  return tag ? Number(tag[1]) : node.classList.contains("ep-hd") ? 1 : 0;
}

// 段落标题的级别有两套：data-lvl 是原网页的标签级别（只用于回网页取样，保真），
// ep-hd--N 是「正文里的第几级段落标题」（排版只认这个）。h1 常被刊头/文章标题占掉，
// 所以正文里最低的那一级标签要重排成第 1 级，否则第一级样式根本没人用
function rankHeads(root, isPrimary = true) {
  const heads = Array.from(root.querySelectorAll(".ep-hd"));
  if (!heads.length) {
    if (isPrimary) state.headBase = 1;
    return;
  }
  const levels = Array.from(
    new Set(heads.map((el) => Number(el.getAttribute("data-lvl")) || 1))
  ).sort((a, b) => a - b);
  if (isPrimary) state.headBase = levels[0];
  heads.forEach((el) => {
    const lvl = Number(el.getAttribute("data-lvl")) || 1;
    const rank = Math.max(1, Math.min(6, levels.indexOf(lvl) + 1));
    for (let i = 1; i <= 6; i += 1) el.classList.remove("ep-hd--" + i);
    el.classList.add("ep-hd--" + rank);
    el.setAttribute("data-rank", String(rank));
  });
}

// 载荷里正文最低的那一级标签级别（渲染前也能算，供版式取样用）
function payloadHeadBase() {
  if (Number(state.headBase) >= 1) return Number(state.headBase);
  const html = (state.payload && state.payload.html) || "";
  let min = 0;
  for (const m of html.matchAll(/data-lvl="([1-6])"/g)) {
    const v = Number(m[1]);
    if (!min || v < min) min = v;
  }
  return min || 1;
}

function normalizeHeads(root) {
  if (!root) return;
  root.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach((node) => {
    const level = Number(node.tagName.slice(1)) || 1;
    const block = document.createElement("div");
    block.className = ("ep-hd ep-hd--" + level + " " + (node.getAttribute("class") || "")).trim();
    block.setAttribute("data-lvl", String(level));
    while (node.firstChild) block.appendChild(node.firstChild);
    node.replaceWith(block);
  });
}

// 段落开头已经手打了 2 字空格（两个全角，或四个半角）的不再加 CSS 缩进
function hasManualIndent(node) {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const first = walker.nextNode();
  if (!first || !first.data) return false;
  const lead = first.data.match(/^[\s\u3000]*/)[0];
  if (!lead) return false;
  // 源码换行带来的排版空白不算，只取最后一个换行之后连续的空格
  const tail = lead.split(/[\n\r\t]/).pop() || "";
  const wide = (tail.match(/\u3000/g) || []).length;
  const narrow = (tail.match(/ /g) || []).length;
  return wide + narrow / 2 >= 1.5;
}

// 把「只装文字、没有块级子节点」的 div/section 标成段落，
// 否则这些站点的正文不吃首行缩进（它们的段落不是 <p>）
// 标题被剪走、或页面本来就只有个空壳时，正文里会留下空的 <h1></h1>、
// 空 <p></p>：它们在版面上占一段留白，还会被当成段落参与排版，这里统一清掉
function dropEmptyBlocks() {
  Array.from($("body").querySelectorAll("h1,h2,h3,h4,h5,h6,p,div,section,li")).forEach((node) => {
    if (!node.isConnected) return;
    // 还装着图片/表格/列表骨架的不算空
    if (node.querySelector("img,table,hr,figure,pre,ul,ol,blockquote,audio,canvas")) return;
    const text = (node.textContent || "").replace(/\u00a0/g, " ").replace(/\s+/g, "").trim();
    if (text) return;
    node.remove();
  });
}

function markParagraphs(root) {
  root.querySelectorAll("p, div, section, article, dd").forEach((node) => {
    // 段落标题已经是独立角色，不再被当成段落（否则会吃缩进、被段落间距接管）
    if (isHead(node)) return;
    const isTextBlock = node.tagName === "P" || !hasBlockChild(node);
    if (!isTextBlock || !node.textContent.trim()) return;
    if (node.tagName !== "P") node.classList.add("ep-para");
    if (hasManualIndent(node)) node.classList.add("ep-no-indent");
  });
}

// 正文以拉丁字母为主时按西文规则排版（不缩进、靠段间距分段、允许断词）
function detectLang(root) {
  const text = (root.textContent || "").slice(0, 20000);
  const cjk = (text.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  if (!cjk && !latin) return "zh";
  return latin / (latin + cjk) > 0.65 ? "en" : "zh";
}

function probeBilingualSequence(root) {
  // 只取“叶子文字块”，避免同一段文字被父子容器重复计入
  const blocks = Array.from(
    root.querySelectorAll(`p, li, blockquote, .ep-hd, h1, h2, h3, h4, h5, h6, .ep-para`)
  ).filter(
    (node) =>
      !node.querySelector("p, li, blockquote, .ep-hd, h1, h2, h3, h4, h5, h6, .ep-para") &&
      (node.textContent || "").replace(/\s+/g, "").length >= 8
  );
  const seq = [];
  const chars = { zh: 0, en: 0 };
  blocks.forEach((node) => {
    const text = (node.textContent || "").replace(/\s+/g, "");
    const cjk = (text.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
    const latin = (text.match(/[A-Za-z]/g) || []).length;
    if (cjk + latin < 6) return;
    const lang = cjk / (cjk + latin) > 0.65 ? "en" : "zh";
    seq.push(lang);
    chars[lang] += cjk + latin;
  });
  const probe = {
    blocks: seq.length,
    pairs: 0,
    switchRate: 0,
    runs: [],
    runShort: 0,
    shareZh: 0,
    shareEn: 0,
    blockShareZh: 0,
    blockShareEn: 0,
    parity: 0,
    score: 0,
    verdict: false,
    sample: "",
  };
  if (!seq.length) return probe;

  const runs = [];
  seq.forEach((lang, i) => {
    if (i === 0 || lang !== seq[i - 1]) runs.push(1);
    else runs[runs.length - 1] += 1;
    if (i > 0 && lang !== seq[i - 1]) probe.pairs += 1;
  });
  probe.runs = runs;
  probe.switchRate = seq.length > 1 ? probe.pairs / (seq.length - 1) : 0;
  probe.runShort = runs.filter((r) => r <= 3).length / runs.length;
  // 字数份额只作参考：中文一个字信息量大，中英混排的字数天然偏向英文
  const total = chars.zh + chars.en;
  probe.shareZh = total ? chars.zh / total : 0;
  probe.shareEn = total ? chars.en / total : 0;
  // 块数份额才是判据：译文段与原文段数量应当接近
  const zhBlocks = seq.filter((l) => l === "zh").length;
  probe.blockShareZh = zhBlocks / seq.length;
  probe.blockShareEn = 1 - probe.blockShareZh;
  // 奇偶法只留观察值：开头多一个块就会把整条序列的相位挪一格，对插入/缺失太敏感
  const parityOf = () => {
    const groups = [[], []];
    seq.forEach((lang, i) => groups[i % 2].push(lang));
    let hit = 0;
    groups.forEach((group) => {
      if (!group.length) return;
      const zh = group.filter((l) => l === "zh").length;
      hit += Math.max(zh, group.length - zh);
    });
    return hit / seq.length;
  };
  probe.parity = parityOf();
  const balance = Math.min(probe.blockShareZh, probe.blockShareEn) / Math.max(probe.blockShareZh, probe.blockShareEn, 0.0001);
  probe.score = 0.45 * probe.switchRate + 0.35 * balance + 0.2 * probe.runShort;
  probe.sample = seq.slice(0, 40).join(",");
  // 判定：块数够、成对够、交替够密、两种语言块数相当，四条全满足才算双语混排
  probe.verdict =
    probe.blocks >= 8 &&
    probe.pairs >= 6 &&
    probe.switchRate >= 0.6 &&
    probe.blockShareZh >= 0.3 &&
    probe.blockShareZh <= 0.7;
  return probe;
}

function setSheetLang(lang) {
  const sheet = $("sheet");
  sheet.dataset.lang = lang;
  if (lang === "en") sheet.setAttribute("lang", "en");
  else sheet.setAttribute("lang", "zh-CN");
}

/* ---------- 双语混排提示条 ---------- */

let biHintDismissed = false;

// 只在判定成立、且还没进对照视图时提示；忽略后本次提取内不再出现
function syncBiHint() {
  const hint = $("biHint");
  if (!hint) return;
  const probe = state.biProbe;
  const show =
    Boolean(state.payload) &&
    Boolean(probe && probe.verdict) &&
    !biHintDismissed &&
    !biActive() &&
    !serialActive() &&
    !mixedActive();
  hint.hidden = !show;
  if (!show) return;
  $("biHintText").textContent = t("biHintText");
  $("biHintGo").textContent = t("biHintGo");
  $("biHintOff").textContent = t("biHintOff");
}

// 站点记忆提示：本页是按记住的选取提取的，给一行说明 + 两个出口
function syncMemHint(payload) {
  const hint = $("memHint");
  if (!hint) return;
  const mem = payload && payload.siteMemory;
  hint.hidden = !mem;
  if (!mem) return;
  $("memHintText").textContent = t("siteMemoryBar", [mem.selector || ""]);
  $("memUseAuto").textContent = t("siteMemoryUseAuto");
  $("memForget").textContent = t("siteMemoryForget");
}

function showError(text) {
  $("error").textContent = text;
  $("error").hidden = false;
  $("sheetWrap").hidden = true;
  $("printBtn").disabled = true;
  $("exportBtn").disabled = true;
}

function siteNameOf(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return host || t("siteWebPage");
  } catch (e) {
    return t("siteWebPage");
  }
}

// 标题译文：页面翻译过标题时，中文贴在英文标题下面；只在翻译视图里出现
function syncTitleTrans() {
  const el = $("titleTrans");
  const text = (state.payload && state.payload.titleTrans) || "";
  el.textContent = text;
  el.hidden = !text || !(biActive() || serialActive());
}

// 摘要译文：跟标题译文一样，只在对照 / 串行翻译视图里出现
// 摘要往往只是 meta description（翻译插件不会翻译 meta），这种没有译文的摘要
// 在翻译视图里保留原文，末尾附一条不醒目的「无译文」提示（打印时隐藏）
function syncExcerptTrans() {
  const el = $("excerptTrans");
  const src = $("excerpt");
  const pair = $("excerptPair");
  const text = (state.payload && state.payload.excerptTrans) || "";
  const srcText = (state.payload && state.payload.excerpt) || "";
  const show = state.settings ? state.settings.showExcerpt !== false : true;
  const paired = biActive() || serialActive();
  el.textContent = text;
  const showTrans = Boolean(text) && paired && show;
  el.hidden = !showTrans;
  if (!src) return;
  src.hidden = !srcText || !show;
  pair.hidden = src.hidden && el.hidden;
  // 对照模式下摘要较长时，译文挪到右栏并排；短摘要仍贴在原文下面，避免两栏都挤成一窄条
  pair.classList.remove("is-bi");
  let sideBySide = false;
  if (!pair.hidden && showTrans && srcText && biActive()) {
    const lh = parseFloat(getComputedStyle(src).lineHeight) || 0;
    sideBySide = lh > 0 && src.clientHeight / lh >= 3;
  }
  pair.classList.toggle("is-bi", sideBySide);
  let note = src.querySelector(".ep-excerpt-note");
  if (paired && !text) {
    if (!note) {
      note = document.createElement("span");
      note.className = "ep-excerpt-note";
      src.appendChild(note);
    }
    note.textContent = t("excerptNoTrans");
    note.hidden = false;
  } else if (note) {
    note.hidden = true;
  }
}

function updateDocumentTitle() {
  const base = state.payload && state.payload.title ? state.payload.title : "Element Print";
  // 打印成 PDF 时文件名取自文档标题，双语对照要能一眼分辨
  const bi = biActive() || serialActive() ? " - bilingual" : "";
  const suffix = isEreader(state.settings) ? " - e-ink" : "";
  document.title = `${base}${bi}${suffix} · Element Print`;
}

function render(payload) {
  updateDocumentTitle();
  $("title").textContent = payload.title;
  syncTitleTrans();
  $("body").innerHTML = payload.html;
  normalizeHeads($("body"));
  rankHeads($("body"));
  dropEmptyBlocks();
  markParagraphs($("body"));
  $("mixed").innerHTML = payload.mixedHtml || "";
  normalizeHeads($("mixed"));
  rankHeads($("mixed"), false);
  markParagraphs($("mixed"));
  seedPageTranslations(payload);
  const prevLang = state.lang;
  state.lang = detectLang($("body"));
  setSheetLang(state.lang);
  // 中英体例（缩进 / 段后 / 标题字体）是写在套装默认值里的，init 时语言还没判出来，
  // 套装先按 zh 套了一遍；这里语言一确定就按该语言重新套一遍，
  // 否则设置值与基准对不上，「重置版式」会一直亮着（学术版式尤甚）
  if (prevLang !== state.lang) {
    // 换语言前那套档案里，凡是等于旧语言套装默认值的项其实都是体例差异被误记下来的，
    // 先剔掉，再按新语言重套一遍套装
    const key = profileKey(state.settings.theme, state.settings.pageFormat);
    const saved = state.profiles[key];
    if (saved) {
      const oldBase = localeFitFonts({
        ...DEFAULT_SETTINGS,
        ...(langFitPreset(THEME_PRESETS[state.settings.theme] || {}, prevLang) || {}),
      });
      Object.keys(saved).forEach((k) => {
        if (k in oldBase && saved[k] === oldBase[k]) delete saved[k];
      });
    }
    loadThemeProfile(state.settings.theme, state.settings.pageFormat);
    syncControls();
  }
  // 双语混排探测器：只做统计并打日志，不影响任何视图与版式，用来在真实站点上定阈值
  state.biProbe = probeBilingualSequence($("body"));
  if (state.biProbe.blocks >= 4) console.info("[ep:bi-probe]", state.biProbe);
  biHintDismissed = false;
  syncBiHint();
  syncMemHint(payload);
  // 语言判定后基线会随中英体例变化（缩进 / 段后 / 标题字体），
  // 需重算一遍虚线框与重置按钮，避免沿用默认 zh 基线的旧标记
  syncModifiedMarks();
  syncResetBtn();
  refreshWordCount();
  syncTitleTrans(); // 语言判定完才知道能不能进对照视图

  const link = $("siteLink");
  link.textContent = siteNameOf(payload.sourceUrl);
  link.href = payload.sourceUrl;

  const url = $("metaUrl");
  url.textContent = payload.sourceUrl;
  url.href = payload.sourceUrl;
  $("metaTime").textContent = fmtTime(payload.createdAt);

  const author = (payload.author || "").trim();
  const pubDate = formatPubDate(payload.publishedTime);
  $("metaAuthor").textContent = author;
  $("metaAuthor").hidden = !author;
  $("metaPubDate").textContent = pubDate;
  $("metaPubDate").hidden = !pubDate;

  const excerpt = (payload.excerpt || "").trim();
  $("excerpt").textContent = excerpt;
  syncExcerptTrans();
}

/* ---------- @page（含页边距盒里的页眉页脚与页码） ---------- */

// 页脚格言：每次打开预览随机取一句，同一窗口内保持不变；西文正文配英文格言
let quoteLine = "";
let quoteLang = "";

function pickQuote() {
  const pool = state.lang === "en" ? QUOTES_EN : QUOTES;
  if (!pool.length) return "";
  const q = pool[Math.floor(Math.random() * pool.length)];
  return q.t + (state.lang === "en" ? " — " : " —— ") + q.a;
}

function renderQuote() {
  const el = $("pageQuote");
  const endEl = $("endQuote");
  const mob = isMobile(state.settings);
  if (!el) return;
  if (state.settings.showQuote === false) {
    el.textContent = "";
    el.hidden = true;
    if (endEl) { endEl.textContent = ""; endEl.hidden = true; }
    return;
  }
  if (!quoteLine || quoteLang !== state.lang) {
    quoteLine = pickQuote();
    quoteLang = state.lang;
  }
  if (mob && endEl) {
    el.textContent = "";
    el.hidden = true;
    endEl.hidden = false;
    endEl.textContent = quoteLine;
  } else {
    if (endEl) { endEl.textContent = ""; endEl.hidden = true; }
    el.hidden = false;
    el.textContent = quoteLine;
  }
}


function cssString(text) {
  return '"' + String(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

function labelText(node) {
  return ((node && node.textContent) || "").replace(/\s+/g, " ").trim();
}

const GUTTER_FONT = '"EP Plex Sans", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
// 字标与页脚格言用 Georgia；页眉网址用 Verdana；页码/时间戳保持无衬线（Georgia 数字是旧式）
const BRAND_FONT = 'Georgia, "Constantia", "Times New Roman", serif';
const QUOTE_FONT = 'Georgia, "Constantia", "Times New Roman", serif';
const URL_FONT = 'Verdana, "Segoe UI", sans-serif';

function buildPageRule(s) {
  const er = isEreader(s);
  const mob = isMobile(s);
  const sizePage = er ? EREADER_PAGE : mob ? MOBILE_PAGE : null;
  const head = $("pageHead");
  const brand = labelText(head && head.querySelector(".ep-gutter__title")) || "Element Print";
  const src = labelText($("pageSource"));
  // 页脚左下角：随机格言（关闭时留空，右下品牌名仍保留）
  const quote = s.showQuote === false ? "" : quoteLine;


  // 左右两块各占 50%，边框拼成一条整线（页边距盒不能跨盒连画）
  const top = (fam) =>
    `font-family:${fam};font-size:8pt;width:50%;vertical-align:bottom;` +
    `padding:0 0 1.2mm;margin:0 0 6mm;border-bottom:0.5pt solid #c9ccd1;`;
  // 名言较长，页脚左盒放宽到 74%，页码只占剩下的一点
  const bottom = (w, fam) =>
    `font-family:${fam};font-size:8pt;width:${w};vertical-align:top;` +
    `padding:1.2mm 0 0;margin:4mm 0 0;border-top:0.5pt solid #c9ccd1;`;

  const headBoxes = er || mob || s.showHeader === false
    ? ""
    : `@top-left{content:${cssString(brand)};${top(BRAND_FONT)}text-align:left;font-weight:500;letter-spacing:.12em;color:#4a4f57;}` +
      `@top-right{content:${cssString(src)};${top(URL_FONT)}text-align:right;color:#6b6b6b;}`;
  // 电纸书：页脚只保留格言；手机版：无重复页脚，格言在文末；A4：名言 + 页码，受页脚开关控制
  const footBoxes = mob
    ? ""
    : er
      ? `@bottom-left{content:${cssString(quote)};${bottom("100%", QUOTE_FONT)}text-align:left;color:#6b6b6b;}`
      : s.showFooter === false
        ? ""
        : `@bottom-left{content:${cssString(quote)};${bottom(quote ? "74%" : "50%", QUOTE_FONT)}text-align:left;color:#6b6b6b;}` +
          `@bottom-right{content:counter(page) " / " counter(pages);${bottom(quote ? "24%" : "50%", GUTTER_FONT)}text-align:right;color:#6b6b6b;font-variant-numeric:tabular-nums;}`;

  const size = sizePage ? `${sizePage.w} ${sizePage.h}` : "A4";
  const margin = mob
    ? `${MOBILE_PAGE.mt}mm ${MOBILE_PAGE.mr}mm ${MOBILE_PAGE.mb}mm ${MOBILE_PAGE.ml}mm`
    : `${s.marginTop}mm ${s.marginRight}mm ${s.marginBottom}mm ${s.marginLeft}mm`;

  return (
    `@page{size:${size};margin:${margin};` +
    headBoxes +
    footBoxes +
    `}`
  );
}

/* ---------- 版式 ---------- */

// 把抽取时内嵌的网页字体装进预览页：字体名只有在有 @font-face 的文档里才解析得出来
function pageFontFaceCss() {
  const faces = (state.payload && state.payload.pageFont && state.payload.pageFont.faces) || [];
  if (!faces.length) return "";
  return faces
    .map((face) => {
      const range = face.unicodeRange ? `unicode-range:${face.unicodeRange};` : "";
      return `@font-face{font-family:${JSON.stringify(face.family)};src:url(${face.src}) format("${
        face.src.includes("font/woff2") ? "woff2" : face.src.includes("font/woff") ? "woff" : "truetype"
      }");font-weight:${face.weight || 400};font-style:${face.style || "normal"};${range}}`;
    })
    .join("\n");
}

function injectPageFontFaces() {
  const css = pageFontFaceCss();
  let style = document.getElementById("ep-page-fonts");
  if (!css) {
    if (style) style.textContent = "";
  } else {
    if (!style) {
      style = document.createElement("style");
      style.id = "ep-page-fonts";
      document.head.appendChild(style);
    }
    if (style.textContent !== css) style.textContent = css;
  }
  injectRemoteFontLinks();
}

// 字体 CSS 读不到内容时（多数字体 CDN 不开 CORS），直接挂上原样式表地址让浏览器自己加载
function remoteFontLinksHtml() {
  const links = (state.payload && state.payload.pageFont && state.payload.pageFont.remoteStyles) || [];
  return links
    .map((href) => `<link rel="stylesheet" href="${esc(href)}">`)
    .join("\n");
}

function injectRemoteFontLinks() {
  const links = (state.payload && state.payload.pageFont && state.payload.pageFont.remoteStyles) || [];
  const box = document.getElementById("ep-remote-fonts") || (() => {
    const node = document.createElement("div");
    node.id = "ep-remote-fonts";
    node.hidden = true;
    document.head.appendChild(node);
    return node;
  })();
  const wanted = links.join("|");
  if (box.dataset.hrefs === wanted) return;
  box.dataset.hrefs = wanted;
  box.innerHTML = "";
  links.forEach((href) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    box.appendChild(link);
  });
}

// 正文字体栈：选了「自动」且正文是西文时，换成纯拉丁衬线，不挂中文兜底
// 通用族（sans-serif 等）在中文系统上会落到带拉丁字形的中文字体（Noto Sans SC），
// 英文因此显得不对劲；在通用族前面补一层西文字体兜底，中文仍由前面的 CJK 家族接住
function latinFirstStack(stack) {
  const s = String(stack || "").trim();
  if (!s) return s;
  return s.replace(/,\s*(sans-serif|serif|system-ui|monospace|ui-serif|ui-sans-serif)\s*$/i, (m, generic) => {
    const key = generic.toLowerCase();
    const latin =
      key === "serif" || key === "ui-serif"
        ? 'Georgia, "Times New Roman", "Liberation Serif"'
        : key === "monospace"
          ? 'Consolas, "Liberation Mono", "Courier New"'
          : '"Segoe UI", Arial, "Helvetica Neue", Roboto, "Liberation Sans"';
    return `, ${latin}, ${generic}`;
  });
}

function bodyFontStack(key, lang) {
  const preset = FONT_PRESETS[key] || FONT_PRESETS.auto;
  // 「网页原字体」直接沿用抽取时记下的页面字体栈（含全部兜底项），取不到就回落自动
  if (key === "page") {
    const stack = state.payload && state.payload.pageFont && state.payload.pageFont.body
      ? state.payload.pageFont.body.stack
      : "";
    if (stack) return latinFirstStack(stack);
    return FONT_PRESETS.auto.stack;
  }
  if (key === "auto" && lang === "en") {
    return '"Times New Roman", Georgia, "Liberation Serif", serif';
  }
  return preset.stack;
}

// 原版时标题的左右对齐：网页标题居中就居中、居左就居左，标题译文跟随
function pageTitleAlign() {
  const s = state.settings || {};
  if (s.bodyFont !== "page") return "";
  const pf = (state.payload && state.payload.pageFont) || {};
  return (pf.title && pf.title.align) || (pf.body && pf.body.align) || "";
}

// 标题字体：「继承（跟随正文）」时直接复用正文栈
function titleFontStack(s, lang) {
  if (!s.titleFont || s.titleFont === "inherit") return bodyFontStack(s.bodyFont, lang);
  if (s.titleFont === "page") {
    const pf = (state.payload && state.payload.pageFont) || {};
    const stack = (pf.title && pf.title.stack) || (pf.body && pf.body.stack) || "";
    if (stack) return latinFirstStack(stack);
    return FONT_PRESETS.auto.stack;
  }
  return (FONT_PRESETS[s.titleFont] || FONT_PRESETS.auto).stack;
}

// 一级标题字体：「跟随网页」取网页 h1 的字体栈，「继承」复用正文栈；
// 跟随网页但没抓到（页面没写或提取时取不到）时用标题兜底字体，别落到正文那套
function h1FontStack(s, lang) {
  if (!s.h1Font || s.h1Font === "inherit") return "";
  if (s.h1Font === "page") return pageHeadStackByRank(1) || FONT_PRESETS.head.stack;
  return (FONT_PRESETS[s.h1Font] || FONT_PRESETS.auto).stack;
}

// 正文里实际上是哪一级标签在当段落标题：抽取时级别只是数据，
// 排序后「第一级段落标题」可能对应网页的 h2、h3（h1 常被刊头或文章标题占掉）
function headBaseLevel() {
  return Number(state.headBase) >= 1 ? Number(state.headBase) : 1;
}
function pageHeadTag(rank) {
  const lvl = headBaseLevel() + Number(rank || 1) - 1;
  return "h" + Math.min(6, lvl);
}

// 原版时正文里各级标题的字体：取网页对应标题节点的字体栈，没有就继承正文
function pageHeadStack(tag) {
  const s = state.settings || {};
  if (s.bodyFont !== "page") return "";
  const pf = (state.payload && state.payload.pageFont) || {};
  const head = pf.heads && pf.heads[tag];
  return headingStack((head && head.stack) || "");
}

// 原版时正文里各级标题的字体（按序号取：1＝一级段落标题）
function pageHeadStackByRank(rank) {
  return pageHeadStack(pageHeadTag(rank));
}

function pageHeadWeightByRank(rank) {
  return pageHeadWeight(pageHeadTag(rank));
}

// 网页里该级标题的实测字重（数值），取不到返回 null
function pageHeadWeight(tag) {
  const pf = (state.payload && state.payload.pageFont) || {};
  const head = pf.heads && pf.heads[tag];
  const w = head && head.weight;
  return Number.isFinite(w) && w > 0 ? w : null;
}

// 标题的网页字体栈：网页常用自托管字体（Figtree 之类），预览里没有这个字体文件，
// 会一路落到栈尾的系统 sans，Windows 上重字重就成了 Segoe UI Black 那种粗黑。
// 所以栈尾的通用 sans 换成标题兜底字体（Arial / 雅黑 / 苹方），西文中文都有像样的字形
function headingStack(stack) {
  const s = String(stack || "").trim();
  if (!s) return "";
  if (!/,\s*(sans-serif|system-ui|ui-sans-serif)\s*$/i.test(s)) return latinFirstStack(s);
  return s.replace(/,\s*(sans-serif|system-ui|ui-sans-serif)\s*$/i, `, ${FONT_PRESETS.head.stack}`);
}

// 引文块（blockquote）在原版的字体与节奏：字号、行距、上下留白都跟网页；
// 网页的引文通常没有两侧缩进和竖线，这两样在原版下也去掉
function pageQuoteStack() {
  const s = state.settings || {};
  if (s.bodyFont !== "page") return "";
  const pf = (state.payload && state.payload.pageFont) || {};
  return (pf.quote && pf.quote.stack) ? latinFirstStack(pf.quote.stack) : "";
}

function pageQuoteData() {
  const s = state.settings || {};
  if (s.bodyFont !== "page") return null;
  const pf = (state.payload && state.payload.pageFont) || {};
  return pf.quote || null;
}

// 引文的框线、缩进、底色（网页上的块结构与段落结构样式）
function pageQuoteStyle() {
  const s = state.settings || {};
  if (s.bodyFont !== "page") return null;
  const pf = (state.payload && state.payload.pageFont) || {};
  return pf.quoteStyle || null;
}

function quoteBoxVars(data, style) {
  if (!data) {
    return [
      ["--ep-quote-size", "1em"],
      ["--ep-quote-lh", "inherit"],
      ["--ep-quote-mt", "0"],
      ["--ep-quote-mb", "0"],
      ["--ep-quote-mr", "0"],
      ["--ep-quote-ml", "0"],
      ["--ep-quote-pad", "0"],
      ["--ep-quote-border", "0"],
      ["--ep-quote-bg", "transparent"],
      ["--ep-quote-pbg", "transparent"],
      ["--ep-quote-ppad", "0"],
      ["--ep-quote-pmt", "0"],
      ["--ep-quote-pmb", "0"],
      ["--ep-quote-pml", "0"],
      ["--ep-quote-pmr", "0"],
    ];
  }
  const st = style || {};
  const border =
    st.borderW && st.borderStyle && st.borderStyle !== "none"
      ? `${st.borderW}px ${st.borderStyle} ${st.borderColor || "currentColor"}`
      : "0";
  // 网页的引文缩进常常写在里面的段落上（p 的 margin-left），译文那格却只有纯文本容器，
  // 所以把 p 的左右外边距折进 blockquote 的 padding，两边视觉一致
  const plTotal = (st.pl || 0) + (st.pml || 0);
  const prTotal = (st.pr || 0) + (st.pmr || 0);
  return [
    ["--ep-quote-size", data.sizePt ? data.sizePt + "pt" : "1em"],
    ["--ep-quote-lh", data.lineRatio ? String(data.lineRatio) : "inherit"],
    ["--ep-quote-mt", (style ? st.mt || 0 : data.paraBefore || 0) + "px"],
    ["--ep-quote-mb", (style ? st.mb || 0 : data.paraAfter || 0) + "px"],
    ["--ep-quote-mr", (st.mr || 0) + "px"],
    ["--ep-quote-ml", (st.ml || 0) + "px"],
    ["--ep-quote-pad", `${st.pt || 0}px ${prTotal}px ${st.pb || 0}px ${plTotal}px`],
    ["--ep-quote-border", border],
    ["--ep-quote-bg", st.bg || "transparent"],
    ["--ep-quote-pbg", st.pbg || "transparent"],
    ["--ep-quote-ppad", `${st.ppt || 0}px ${st.ppr || 0}px ${st.ppb || 0}px ${st.ppl || 0}px`],
    ["--ep-quote-pmt", (st.pmt || 0) + "px"],
    ["--ep-quote-pmb", (st.pmb || 0) + "px"],
    // 左右外边距已经折进上面的 padding-left/right，段落上不再重复一份
    ["--ep-quote-pml", "0"],
    ["--ep-quote-pmr", "0"],
  ];
}

function applySettings() {
  const s = state.settings;
  const root = document.documentElement;
  const er = isEreader(s);
  const mob = isMobile(s);
  const sizePage = er ? EREADER_PAGE : mob ? MOBILE_PAGE : null;

  root.style.setProperty("--ep-font-size", s.fontSize + "pt");
  root.style.setProperty("--ep-title-size", s.titleSize + "pt");
  root.style.setProperty(
    "--ep-line-height",
    s.lineHeightMode === "fixed" ? s.lineHeightFixed + "pt" : String(s.lineHeight)
  );
  root.style.setProperty("--ep-para-before", s.paraBefore + "px");
  root.style.setProperty("--ep-para-after", s.paraAfter + "px");
  root.style.setProperty("--ep-page-w", sizePage ? sizePage.w : "210mm");
  root.style.setProperty("--ep-page-h", sizePage ? sizePage.h : "297mm");
  root.style.setProperty("--ep-columns", s.columns === 2 ? "2" : "1");
  root.style.setProperty("--ep-img-max", IMG_SIZE_MAX[s.imgSize] || IMG_SIZE_MAX.full);
  root.style.setProperty("--ep-indent", s.indent + "em");
  root.style.setProperty(
    "--ep-mt",
    mob ? MOBILE_PAGE.mt + "mm" : s.marginTop + "mm"
  );
  root.style.setProperty(
    "--ep-mr",
    mob ? MOBILE_PAGE.mr + "mm" : s.marginRight + "mm"
  );
  root.style.setProperty(
    "--ep-mb",
    mob ? MOBILE_PAGE.mb + "mm" : s.marginBottom + "mm"
  );
  root.style.setProperty(
    "--ep-ml",
    mob ? MOBILE_PAGE.ml + "mm" : s.marginLeft + "mm"
  );

  $("sheet").dataset.theme = s.theme || "paper";
  $("sheet").dataset.pageFormat = s.pageFormat || "a4";
  $("sheet").dataset.bodyWeight = s.bodyWeight || "normal";
  $("sheet").dataset.lineHeightMode = s.lineHeightMode || "ratio";
  $("sheet").classList.toggle("is-span-head", Boolean(s.spanHead));
  // 段落可跨页：不区分原文/译文层，所有可见正文容器统一放开 break-inside
  $("body").classList.toggle("is-breakable", Boolean(s.allowBreak));
  $("mixed").classList.toggle("is-breakable", Boolean(s.allowBreak));
  $("bilingual").classList.toggle("is-breakable", Boolean(s.allowBreak));
  $("serial").classList.toggle("is-breakable", Boolean(s.allowBreak));

  // 对照视图由 #bilingual 呈现；混排视图由 #mixed 呈现；手机串行翻译由 #serial 呈现
  const biOn = biActive();
  const mixedOn = mixedActive();
  const serialOn = serialActive();
  $("sheet").classList.toggle("is-bi", biOn);
  $("body").hidden = biOn || mixedOn || serialOn;
  $("mixed").hidden = !mixedOn;
  $("bilingual").hidden = !biOn;
  $("serial").hidden = !serialOn;
  // 对照/串行翻译不再左右分栏；手机竖屏固定单栏
  if (biOn || serialOn || mob) root.style.setProperty("--ep-columns", "1");
  root.style.setProperty("--ep-split", (s.biSplit || 57) + "%");
  if (biResizer) biResizer.hidden = !biOn;
  // 对照/串行下栏数用不上，面板里对应控件跟着置灰（视图切换不重跑 syncControls）
  syncColumnLock();

  injectPageFontFaces();
  root.style.setProperty("--ep-body-font", bodyFontStack(s.bodyFont, state.lang));
  root.style.setProperty("--ep-body-weight", String(BODY_WEIGHTS[s.bodyWeight] || 400));
  root.style.setProperty("--ep-title-font", titleFontStack(s, state.lang));
  // 大标题的排印由右栏「标题」页签统管
  root.style.setProperty("--ep-title-weight", String(BODY_WEIGHTS[s.titleWeight] || 700));
  root.style.setProperty(
    "--ep-title-line",
    s.titleLineMode === "fixed" ? s.titleLineFixed + "pt" : String(s.titleLine)
  );
  root.style.setProperty("--ep-title-mt", s.titleMt + "px");
  root.style.setProperty("--ep-title-mb", s.titleMb + "px");
  // 原版：标题的左右对齐也照网页，标题译文跟在它后面
  const titleAlign = pageTitleAlign();
  if (titleAlign) root.style.setProperty("--ep-title-align", titleAlign);
  else root.style.removeProperty("--ep-title-align");
  // 标题译文不在 .ep-title 内部，继承不到标题的对齐；
  // 标题居中可能是版式规则给的（学术期刊、公文），所以照算出来的对齐写，而不是只看--ep-title-align
  const titleTransEl = $("titleTrans");
  const titleEl = $("title");
  if (titleTransEl && titleEl) {
    const titleTextAlign = getComputedStyle(titleEl).textAlign || "";
    titleTransEl.style.textAlign = titleTextAlign === "start" ? "" : titleTextAlign;
  }

  // 小标题（h1/h2）：字体、字号、字重、行高、段前段后都来自「小标题」页签
  const h1Stack = h1FontStack(s, state.lang);
  // 跟随网页时 h2 取网页自己的字体，没抓到同样退回标题兜底字体；否则与一级标题同栈
  const h2Stack = s.h1Font === "page" ? pageHeadStackByRank(2) || FONT_PRESETS.head.stack : h1Stack;
  root.style.setProperty("--ep-h1-font", h1Stack || "inherit");
  root.style.setProperty("--ep-h2-font", h2Stack || "inherit");
  root.style.setProperty("--ep-h1-size", s.h1Size + "pt");
  // 0 = 跟随一级标题的 0.9 倍（CSS 里的 fallback）
  if (Number(s.h2Size) > 0) root.style.setProperty("--ep-h2-size", Number(s.h2Size) + "pt");
  else root.style.removeProperty("--ep-h2-size");
  root.style.setProperty("--ep-h1-weight", String(BODY_WEIGHTS[s.h1Weight] || 700));
  // h2 的字重：跟随网页时用它自己的，取不到就落回小标题的字重
  const h2Weight = s.h1Font === "page" ? pageHeadWeightByRank(2) : null;
  if (h2Weight) root.style.setProperty("--ep-h2-weight", String(h2Weight));
  else root.style.removeProperty("--ep-h2-weight");
  root.style.setProperty(
    "--ep-h1-line",
    s.h1LineMode === "fixed" ? s.h1LineFixed + "pt" : String(s.h1Line)
  );
  root.style.setProperty("--ep-h1-mt", s.h1Mt + "px");
  root.style.setProperty("--ep-h1-mb", s.h1Mb + "px");

  // h3 及以下不管样式，只加粗（见 article.css），也不再取网页的字体与段前段后
  root.style.setProperty("--ep-quote-font", pageQuoteStack() || "inherit");
  const quoteData = pageQuoteData();
  const quoteStyle = pageQuoteStyle();
  $("sheet").dataset.quotePage = quoteData && quoteStyle ? "1" : "0";
  quoteBoxVars(quoteData, quoteStyle).forEach(([name, value]) => {
    root.style.setProperty(name, value);
  });
  // 文字纯黑：默认的近黑 #16181c 在彩打/彩色 PDF 里会转成 CMY 混色而显灰，
  // 用黑色颜料墨时改成纯黑更实。原版还把网页的文字色一并搬来（浅色已在抽取端剔除）
  const pfColors = (state.payload && state.payload.pageFont) || {};
  const pageInk = s.bodyFont === "page" ? ((pfColors.body && pfColors.body.color) || "") : "";
  const ink = s.inkBlack ? "#000" : pageInk || "#16181c";
  root.style.setProperty("--ep-ink", ink);
  const titleColor = s.bodyFont === "page" ? ((pfColors.title && pfColors.title.color) || ink) : ink;
  root.style.setProperty("--ep-title-color", titleColor);

  $("pageHead").hidden = er || mob || s.showHeader === false;
  // 电纸书固定打开页脚，只显示格言；手机版隐藏重复页脚，格言移到文末；A4 页脚受开关控制并显示页码
  $("pageFoot").hidden = mob || (!er && s.showFooter === false);
  $("pageNo").hidden = er || mob;
  renderQuote();

  $("pageRule").textContent = buildPageRule(s);

  $("metaUrl").hidden = !s.showUrl;
  $("metaTime").hidden = !s.showTime;
  syncExcerptTrans(); // 摘要的显示开关
  // 译文来源角标（页面 / 缓存）：关掉后只留「待翻译」标记，不影响其它版式
  if (s.hideBiBadge) root.style.setProperty("--ep-bi-badge", "none");
  else root.style.removeProperty("--ep-bi-badge");
  updateDocumentTitle();
  const hasAuthor = Boolean((state.payload && state.payload.author || "").trim());
  const hasPubDate = Boolean(formatPubDate(state.payload && state.payload.publishedTime));
  $("meta").hidden = !(s.showUrl || s.showTime || hasAuthor || hasPubDate);

  syncResetBtn();
  fit();
  scheduleWideTables();
  syncBiHint();
  // 阅读模式下改字号、栏数、边距都要重新切页
  applyReadRhythm();
  scheduleReadPages();
}

/* ---------- 双栏时宽表格跨栏 ---------- */

let wideTableTimer = 0;

// 表格的自然宽度要在栏外量：临时改成 max-content 并固定定位，量完立刻移除
function naturalTableWidth(table) {
  const probe = table.cloneNode(true);
  probe.removeAttribute("data-ep-wide");
  probe.style.cssText =
    "position:fixed;left:-10000px;top:0;width:max-content;max-width:none;visibility:hidden;pointer-events:none";
  $("sheet").appendChild(probe);
  const width = Math.max(probe.scrollWidth, probe.offsetWidth);
  probe.remove();
  return width;
}

// column-span 只对多栏容器的直接子元素生效，所以标记最近的、直属于正文的那层容器
function spanHostOf(table, body) {
  let host = table;
  while (host.parentElement && host.parentElement !== body) host = host.parentElement;
  return host;
}

function markWideTables() {
  const body = $("body");
  const tables = Array.from(body.querySelectorAll("table"));
  body.querySelectorAll("[data-ep-wide]").forEach((node) => node.removeAttribute("data-ep-wide"));
  body.querySelectorAll("table[data-ep-fit]").forEach((node) => node.removeAttribute("data-ep-fit"));
  if (!tables.length) return;
  const s = state.settings;
  const twoColumn = s.columns === 2 && !biActive() && !serialActive() && !isMobile(s);
  if (!twoColumn || body.hidden) return;

  const gap = parseFloat(getComputedStyle(body).columnGap) || 0;
  const colWidth = (body.clientWidth - gap) / 2;
  if (!(colWidth > 0)) return;
  const threshold = colWidth * 1.12;

  tables.forEach((table) => {
    const natural = naturalTableWidth(table);
    // 比单栏还宽：跨栏通排
    if (natural > threshold) {
      const host = spanHostOf(table, body);
      // 该层容器里如果还夹着别的正文，跨栏会把那段文字也拉通排；此时只把表格本身标宽
      const stray =
        host === table ? 0 : (host.textContent || "").trim().length - (table.textContent || "").trim().length;
      (stray > 20 ? table : host).setAttribute("data-ep-wide", "1");
    }
    // 连整页正文宽度都塞不下：改成固定列宽，否则表格会顶出纸边（打印看不出来是因为不会横向溢出）
    if (natural > body.clientWidth * 1.02) table.setAttribute("data-ep-fit", "1");
  });
}

function scheduleWideTables() {
  clearTimeout(wideTableTimer);
  // 多栏排版与字体度量要等一帧才稳定，量宽放到下一帧
  wideTableTimer = setTimeout(() => requestAnimationFrame(markWideTables), 120);
}

function fieldOf(id) {
  const node = $(id);
  return node ? node.closest(".ep-field, .ep-check") : null;
}

const MODIFIED_TARGETS = {
  columns: () => fieldOf("segColumns"),
  bodyFont: () => fieldOf("bodyFont"),
  bodyWeight: () => fieldOf("segBodyWeight"),
  titleFont: () => fieldOf("titleFont"),
  fontSize: () => fieldOf("fontSize"),
  titleSize: () => fieldOf("titleSize"),
  titleWeight: () => fieldOf("segTitleWeight"),
  titleLine: () => fieldOf("titleLine"),
  titleMt: () => fieldOf("titleMt"),
  titleMb: () => fieldOf("titleMb"),
  h1Font: () => fieldOf("h1Font"),
  h1Size: () => fieldOf("h1Size"),
  h1Weight: () => fieldOf("segH1Weight"),
  h1Line: () => fieldOf("h1Line"),
  h1Mt: () => fieldOf("h1Mt"),
  h1Mb: () => fieldOf("h1Mb"),
  lineHeightMode: () => fieldOf("segLineMode"),
  lineHeight: () => fieldOf("lineHeight"),
  paraBefore: () => fieldOf("paraBefore"),
  paraAfter: () => fieldOf("paraAfter"),
  indent: () => fieldOf("indent"),
  marginTop: () => fieldOf("marginTop"),
  marginRight: () => fieldOf("marginRight"),
  marginBottom: () => fieldOf("marginBottom"),
  marginLeft: () => fieldOf("marginLeft"),
  showUrl: () => fieldOf("showUrl"),
  showTime: () => fieldOf("showTime"),
  spanHead: () => fieldOf("spanHead"),
  allowBreak: () => fieldOf("allowBreak"),
  showHeader: () => fieldOf("showHeader"),
  showFooter: () => fieldOf("showFooter"),
  showQuote: () => fieldOf("showQuote"),
  biSplit: () => fieldOf("biSplit"),
};

function settingsEqual(key, s, baseline) {
  let actual = s[key];
  let expected = baseline[key];
  if (key === "lineHeight") {
    const fixed = s.lineHeightMode === "fixed";
    actual = fixed ? s.lineHeightFixed : s.lineHeight;
    expected = fixed ? baseline.lineHeightFixed : baseline.lineHeight;
  } else if (key === "titleLine") {
    const fixed = s.titleLineMode === "fixed";
    actual = fixed ? s.titleLineFixed : s.titleLine;
    expected = fixed ? baseline.titleLineFixed : baseline.titleLine;
  } else if (key === "h1Line") {
    const fixed = s.h1LineMode === "fixed";
    actual = fixed ? s.h1LineFixed : s.h1Line;
    expected = fixed ? baseline.h1LineFixed : baseline.h1Line;
  } else if (key === "titleFont") {
    actual = titleFontStack(s, state.lang);
    expected = titleFontStack({ titleFont: expected, bodyFont: baseline.bodyFont }, state.lang);
  }
  return actual === expected;
}

function syncModifiedMarks() {
  const s = state.settings;
  const baseline = getBaseline();
  const colForced = biActive() || serialActive() || isMobile(s);
  Object.entries(MODIFIED_TARGETS).forEach(([key, target]) => {
    const node = target();
    if (!node) return;
    if (key === "columns" && colForced) {
      node.classList.remove("is-modified");
      return;
    }
    node.classList.toggle("is-modified", !settingsEqual(key, s, baseline));
  });
}

// 双语对照/串行翻译与手机竖屏都用不上栏数：整组置灰，「标题跨栏」一并关掉。
// 视图切换不走 syncControls，所以单独抽出来，由 applySettings 每次调用
function syncColumnLock() {
  const s = state.settings;
  const mobNow = isMobile(s);
  const biNow = biActive() || serialActive();
  $("segColumns").classList.toggle("is-disabled", biNow || mobNow);
  $("columnsNote").textContent = biNow
    ? t("columnsLockedBi")
    : mobNow
      ? t("columnsLockedMobile")
      : "";
  // 单栏/固定单栏时，标题跨栏没有意义：禁用并取消勾选
  const twoCol = Number(s.columns) === 2 && !biNow && !mobNow;
  $("spanHead").disabled = !twoCol;
  if (!twoCol) {
    s.spanHead = false;
    $("spanHead").checked = false;
  } else {
    $("spanHead").checked = Boolean(s.spanHead);
  }
}

function syncControls() {
  const s = state.settings;

  $("bodyFont").value = s.bodyFont || "auto";
  $("titleFont").value = s.titleFont || "inherit";
  $("h1Font").value = s.h1Font || "inherit";
  syncFontSelectTitles();
  syncWeightSeg("segBodyWeight", "bodyWeight");
  syncWeightSeg("segTitleWeight", "titleWeight");
  syncWeightSeg("segH1Weight", "h1Weight");
  $("fontSize").value = String(s.fontSize);
  $("titleSize").value = String(s.titleSize);
  $("h1Size").value = String(s.h1Size);

  // 三套行距控件同一种算法：模式切换时换量程、步长与单位
  const bodyLine = syncLineControl({
    modeKey: "lineHeightMode",
    rangeId: "lineHeight",
    ratioKey: "lineHeight",
    fixedKey: "lineHeightFixed",
    sizeKey: "fontSize",
  });
  const titleLine = syncLineControl({
    modeKey: "titleLineMode",
    rangeId: "titleLine",
    ratioKey: "titleLine",
    fixedKey: "titleLineFixed",
    sizeKey: "titleSize",
  });
  const headLine = syncLineControl({
    modeKey: "h1LineMode",
    rangeId: "h1Line",
    ratioKey: "h1Line",
    fixedKey: "h1LineFixed",
    sizeKey: "h1Size",
  });
  [[ "segLineMode", "lineHeightMode" ], [ "segTitleLineMode", "titleLineMode" ], [ "segH1LineMode", "h1LineMode" ]].forEach(
    ([segId, key]) => {
      Array.from($(segId).querySelectorAll("button")).forEach((btn) => {
        btn.classList.toggle("is-active", btn.dataset.value === (s[key] || "ratio"));
      });
    }
  );

  $("paraBefore").value = String(s.paraBefore);
  $("paraAfter").value = String(s.paraAfter);
  $("titleMt").value = String(s.titleMt);
  $("titleMb").value = String(s.titleMb);
  $("h1Mt").value = String(s.h1Mt);
  $("h1Mb").value = String(s.h1Mb);
  $("indent").value = String(s.indent);
  $("marginTop").value = String(s.marginTop);
  $("marginRight").value = String(s.marginRight);
  $("marginBottom").value = String(s.marginBottom);
  $("marginLeft").value = String(s.marginLeft);

  $("showUrl").checked = s.showUrl;
  $("showTime").checked = s.showTime;
  $("spanHead").checked = Boolean(s.spanHead);
  $("allowBreak").checked = Boolean(s.allowBreak);
  $("showUrl").checked = Boolean(s.showUrl);
  $("showExcerpt").checked = s.showExcerpt !== false;
  $("showHeader").checked = s.showHeader !== false;
  $("showFooter").checked = s.showFooter !== false;
  $("showQuote").checked = s.showQuote !== false;
  $("inkBlack").checked = Boolean(s.inkBlack);
  $("hideBiBadge").checked = Boolean(s.hideBiBadge);
  $("closeAfterPrint").checked = Boolean(s.closeAfterPrint);
  $("readAutoFullscreen").checked = Boolean(s.readAutoFullscreen);

  $("bilingualOn").checked = Boolean(s.bilingual);
  $("deeplKey").value = s.deeplKey || "";
  $("biEngine").value = s.engine === "baidu" ? "baidu" : "deepl";
  $("biTargetLang").value = s.targetLang === "ZH" ? "ZH" : "EN";
  $("baiduAppId").value = s.baiduAppId || "";
  $("baiduKey").value = s.baiduKey || "";
  syncBiCreds();
  $("biSplit").value = String(s.biSplit);
  $("vBiSplit").textContent = s.biSplit + " / " + (100 - s.biSplit);
  $("biCacheMax").value = String(s.biCacheMax);

  $("vFontSize").textContent = ptToPx(s.fontSize) + "px";
  $("vTitleSize").textContent = ptToPx(s.titleSize) + "px";
  $("vH1Size").textContent = ptToPx(s.h1Size) + "px";
  $("vLineHeight").textContent = bodyLine.fixed
    ? ptToPx(s.lineHeightFixed) + "px"
    : s.lineHeight.toFixed(2) + "×";
  $("vTitleLine").textContent = titleLine.fixed
    ? ptToPx(s.titleLineFixed) + "px"
    : s.titleLine.toFixed(2) + "×";
  $("vH1Line").textContent = headLine.fixed
    ? ptToPx(s.h1LineFixed) + "px"
    : s.h1Line.toFixed(2) + "×";
  $("vParaBefore").textContent = s.paraBefore + "px";
  $("vParaAfter").textContent = s.paraAfter + "px";
  $("vTitleMt").textContent = s.titleMt + "px";
  $("vTitleMb").textContent = s.titleMb + "px";
  $("vH1Mt").textContent = s.h1Mt + "px";
  $("vH1Mb").textContent = s.h1Mb + "px";
  $("vIndent").textContent = s.indent === 0
    ? t("indentNone")
    : t("indentValue", [String(s.indent), t("indentUnit")]);
  $("vMarginTop").textContent = s.marginTop + "mm";
  $("vMarginRight").textContent = s.marginRight + "mm";
  $("vMarginBottom").textContent = s.marginBottom + "mm";
  $("vMarginLeft").textContent = s.marginLeft + "mm";
  syncRangeSteppers();

  // 四边正好等于某个预置时，对应胶囊高亮
  const activePreset = Object.keys(MARGIN_PRESETS).find((key) => {
    const p = MARGIN_PRESETS[key];
    return (
      p.marginTop === s.marginTop &&
      p.marginRight === s.marginRight &&
      p.marginBottom === s.marginBottom &&
      p.marginLeft === s.marginLeft
    );
  });
  Array.from($("segMarginPreset").querySelectorAll("button")).forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.value === activePreset);
  });

  Array.from($("segPageFormat").querySelectorAll("button")).forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.value === (s.pageFormat || "a4"));
  });

  Array.from($("segColumns").querySelectorAll("button")).forEach((btn) => {
    btn.classList.toggle("is-active", Number(btn.dataset.value) === s.columns);
  });

  Array.from($("segImgSize").querySelectorAll("button")).forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.value === (s.imgSize || "full"));
  });
  // 双语对照、手机竖屏固定单栏；电纸书默认单栏但允许改成双栏
  syncColumnLock();
  const mobNow = isMobile(s);
  // 手机阅读不渲染页眉页脚，对应开关禁用并保持未选中
  $("showHeader").disabled = mobNow;
  $("showFooter").disabled = mobNow;
  if (mobNow) {
    s.showHeader = false;
    s.showFooter = false;
    $("showHeader").checked = false;
    $("showFooter").checked = false;
  }

  // 手机不套用版式模板，模板选择器置灰
  $("segTheme").classList.toggle("is-disabled", mobNow);

  Array.from($("segTheme").querySelectorAll("button")).forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.value === (s.theme || "paper"));
  });

  Array.from($("segLineMode").querySelectorAll("button")).forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.value === (s.lineHeightMode || "ratio"));
  });

  syncModifiedMarks();
}

// 字重四档的分段控件按 settings 里的 key 高亮
function syncWeightSeg(segId, key) {
  const s = state.settings;
  const cur = BODY_WEIGHTS[s[key]] ? s[key] : "normal";
  Array.from($(segId).querySelectorAll("button")).forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.value === cur);
  });
}

// 行距控件：倍数 / 固定磅值两档共用一根滑杆，量程与步长随之切换。
// 值先夹进量程并取有效数，否则残留旧值会让方向键一按就跳回最小值
function syncLineControl(cfg) {
  const s = state.settings;
  const fixed = s[cfg.modeKey] === "fixed";
  const el = $(cfg.rangeId);
  const min = fixed ? 10 : 1;
  const max = fixed ? 40 : 2.4;
  const raw = fixed ? s[cfg.fixedKey] : s[cfg.ratioKey];
  // 固定档取不到有效磅值时，按「倍数 × 字号」回算，而不是掉到最小值 10pt
  const fallback = fixed
    ? Math.round(Number(s[cfg.ratioKey]) * Number(s[cfg.sizeKey]) * 2) / 2
    : Number(raw);
  const num = Number(raw);
  const pick = Number.isFinite(num) ? num : Number.isFinite(fallback) ? fallback : min;
  const value = Math.min(max, Math.max(min, pick));
  el.min = String(min);
  el.max = String(max);
  el.step = fixed ? "0.5" : "0.05";
  el.value = String(value);
  return { fixed, value };
}

// 一根行距滑杆的事件绑定：模式切换时做倍数 ⇄ 磅值换算
function bindLineControl(cfg) {
  const swap = (target) => {
    const s = state.settings;
    if (target === s[cfg.modeKey]) return;
    // 两种模式的数值互算，输入缺失时回落到另一档的有效值，避免算出 NaN 掉到量程端点
    const ratio = Number.isFinite(Number(s[cfg.ratioKey])) ? Number(s[cfg.ratioKey]) : 1.75;
    const size = Number.isFinite(Number(s[cfg.sizeKey])) ? Number(s[cfg.sizeKey]) : 12;
    if (target === "fixed") {
      // 切到固定磅值：按当前倍数换算成磅，避免沿用与该字号无关的旧磅值
      const pt = Math.min(40, Math.max(10, Math.round(ratio * size * 2) / 2));
      update({ [cfg.modeKey]: "fixed", [cfg.fixedKey]: pt });
    } else {
      const fixedRaw = Number(s[cfg.fixedKey]);
      const fixedPt = Number.isFinite(fixedRaw) ? fixedRaw : ratio * size;
      const val = Math.min(2.4, Math.max(1, Math.round((fixedPt / size) * 20) / 20));
      update({ [cfg.modeKey]: "ratio", [cfg.ratioKey]: val });
    }
  };
  $(cfg.segId).addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-value]");
    if (btn) swap(btn.dataset.value);
  });
  $(cfg.rangeId).addEventListener("input", (e) => {
    const value = Number(e.target.value);
    update(
      state.settings[cfg.modeKey] === "fixed"
        ? { [cfg.fixedKey]: value }
        : { [cfg.ratioKey]: value }
    );
  });
}

// 文字排版三页签：标题 / 小标题 / 正文
function showTypePane(name) {
  const key = name === "head" || name === "body" ? name : "title";
  ["title", "head", "body"].forEach((k) => {
    const pane = $(`pane${k[0].toUpperCase()}${k.slice(1)}`);
    if (pane) pane.hidden = k !== key;
  });
  Array.from($("segTypeTab").querySelectorAll("button")).forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.value === key);
  });
  syncRangeSteppers();
}

let fitFrame = 0;

// 手动缩放：Ctrl+滚轮调的纸面比例，null 表示按「适应宽度」自动算
let manualScale = null;
let currentScale = 1;

function fit() {
  // 阅读模式下原纸张是隐藏的（offsetWidth 为 0），页面尺寸由 buildReadPages 自己算
  if (readingMode) return;
  if (fitFrame) cancelAnimationFrame(fitFrame);
  fitFrame = requestAnimationFrame(() => {
    fitFrame = 0;
    const vp = $("viewport");
    const wrap = $("sheetWrap");
    const sheet = $("sheet");
    if (!vp || !sheet) return;

    const sheetW = sheet.offsetWidth || 794;
    const sheetH = sheet.offsetHeight || 1123;
    const availW = vp.clientWidth - 64;
    const autoScale = Math.max(0.4, Math.min(1, availW / sheetW));
    // 用户手动缩放过就照用户的来（可以超过 100%，左栏出横向滚动条）
    const scale =
      manualScale == null
        ? autoScale
        : Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, manualScale));
    currentScale = scale;

    document.documentElement.style.setProperty("--ep-scale", scale.toFixed(3));
    const w = Math.round(sheetW * scale);
    wrap.style.width = w + "px";
    wrap.style.height = Math.round(sheetH * scale) + "px";
    // 纸比视口宽时改成左对齐，横向滚动才找得着边
    wrap.classList.toggle("is-overflow", w > vp.clientWidth - 24);
  });
}

const ZOOM_MIN = 0.3;
const ZOOM_MAX = 2;

// Ctrl+滚轮：只缩放纸面，顶部工具条与右栏保持原样
function onZoomWheel(e) {
  if (!e.ctrlKey || readingMode) return;
  e.preventDefault();
  const base = manualScale == null ? currentScale : manualScale;
  const step = e.deltaY < 0 ? 1.1 : 1 / 1.1;
  const next = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, base * step));
  if (next === manualScale) return;
  manualScale = next;
  fit();
  flashHint(t("zoomLabel") + " " + Math.round(next * 100) + "%");
}

/* ---------- 编辑 ---------- */

let editing = false;

// 编辑作用的容器：平时是 #body；双语对照时是左栏原文列（改动回写到 #body）
function editRoot() {
  return biActive() ? $("bilingual") : $("body");
}

// 双语对照时左栏可编辑的块（每行的原文克隆，改动同步回 #body 的对应节点）
function biEditTargets() {
  const out = [];
  $("bilingual").querySelectorAll(".ep-bi__src").forEach((col) => {
    if (col.firstElementChild) out.push(col.firstElementChild);
  });
  return out;
}

// 编辑时浏览器可能把一句拆成多个块（Enter / 粘贴），这里把它们压回单块 + <br>，
// 否则回写到 #body 后，一个段落会被 collectBiRows 认成好几段
const BI_BLOCKISH = new Set([
  "DIV", "P", "SECTION", "ARTICLE", "LI", "UL", "OL", "TABLE", "TR", "TD", "TH",
  "BLOCKQUOTE", "PRE", "H1", "H2", "H3", "H4", "H5", "H6", "FIGURE", "ADDRESS",
]);

function flattenBiBlocks(root) {
  const blocks = Array.from(root.children).filter((c) => BI_BLOCKISH.has(c.tagName));
  if (!blocks.length) return;
  const out = [];
  Array.from(root.childNodes).forEach((node) => {
    if (node.nodeType === 1 && BI_BLOCKISH.has(node.tagName)) {
      flattenBiBlocks(node); // 先递归压平内层
      if (out.length) out.push(document.createElement("br"));
      Array.from(node.childNodes).forEach((child) => out.push(child));
    } else {
      out.push(node);
    }
  });
  root.replaceChildren(...out);
}

// 左栏一改就回写原文，保证 #body 始终是唯一数据源
function syncBiEdit(e) {
  const col = e.target && e.target.closest ? e.target.closest(".ep-bi__src") : null;
  if (!col || !col.firstElementChild) return;
  const row = col.firstElementChild.__epRow;
  if (!row || !row.node || !row.node.isConnected) return;
  flattenBiBlocks(col.firstElementChild);
  row.node.innerHTML = col.firstElementChild.innerHTML;
}

// 进入编辑时留一份内容快照：Esc 退出时用来判断有没有改动，取消则按快照还原
let editSnapshot = null;

const EDIT_REGIONS = ["title", "titleTrans", "body", "pageHead", "pageFoot", "excerpt", "excerptTrans", "metaAuthor", "metaPubDate"];

function takeEditSnapshot() {
  const snap = {};
  EDIT_REGIONS.forEach((id) => {
    snap[id] = $(id).innerHTML;
  });
  return snap;
}

function editChanged() {
  if (!editSnapshot) return false;
  return EDIT_REGIONS.some((id) => editSnapshot[id] !== $(id).innerHTML);
}

function restoreEditSnapshot() {
  if (!editSnapshot) return;
  EDIT_REGIONS.forEach((id) => {
    if (editSnapshot[id] !== $(id).innerHTML) $(id).innerHTML = editSnapshot[id];
  });
  if (state.payload) {
    state.payload.author = $("metaAuthor").textContent.replace(/\s+/g, " ").trim();
    state.payload.publishedTime = $("metaPubDate").textContent.replace(/\s+/g, " ").trim();
    state.payload.excerpt = $("excerpt")
      .textContent.replace(t("excerptNoTrans"), "")
      .replace(/\s+/g, " ")
      .trim();
    state.payload.titleTrans = $("titleTrans").textContent.replace(/\s+/g, " ").trim();
    state.payload.excerptTrans = $("excerptTrans").textContent.replace(/\s+/g, " ").trim();
    $("metaAuthor").hidden = !state.payload.author;
    $("metaPubDate").hidden = !state.payload.publishedTime;
    $("titleTrans").hidden = !state.payload.titleTrans;
    syncExcerptTrans();
  }
  editSnapshot = null;
  refreshWordCount();
  fit();
}

function setEditing(on) {
  if (on && trimming) setTrimming(false);
  if (on && pickingTitle) setPickingTitle(false);
  editing = on;
  if (on) editSnapshot = takeEditSnapshot();
  const bi = biActive();
  [
    $("title"),
    $("titleTrans"),
    $("pageHead"),
    $("pageFoot"),
    $("excerpt"),
    $("excerptTrans"),
    $("metaAuthor"),
    $("metaPubDate"),
  ].forEach((node) => {
    node.contentEditable = on ? "true" : "false";
    node.spellcheck = false;
  });
  // 正文：双语时编辑左栏原文列，否则编辑 #body 本体
  $("body").contentEditable = on && !bi ? "true" : "false";
  $("body").spellcheck = false;
  $("bilingual").removeEventListener("input", syncBiEdit);
  biEditTargets().forEach((node) => {
    node.contentEditable = on && bi ? "true" : "false";
    node.spellcheck = false;
  });
  if (on && bi) $("bilingual").addEventListener("input", syncBiEdit);
  $("sheet").classList.toggle("is-editing", on);
  // 退出编辑时把图片的选中框一并收掉，别把蓝框留在版面上
  // 双语时图片在左栏克隆里，克隆可能被重排过，按类名全量清一遍更稳
  if (!on) {
    document.querySelectorAll("img.ep-img-selected").forEach((el) => {
      el.classList.remove("ep-img-selected");
      el.style.cursor = "";
    });
    clearImageSelection();
  }
  $("formatBar").hidden = !on;
  if (!on) closeReplacePanel();
  setHint(on ? t("editHint") : baseHint());
  $("editBtn").classList.toggle("is-on", on);
  const editTip = on ? t("done") : t("editTitle");
  $("editBtn").title = editTip;
  $("editBtn").setAttribute("aria-label", editTip);
  if (!on && document.activeElement && document.activeElement.blur) {
    document.activeElement.blur();
  }
  if (!on && state.settings) $("pageRule").textContent = buildPageRule(state.settings);
  // 退出编辑时重排一次对照层：刚改过的段落立刻变成红色「更改」
  if (!on && bi) refreshBilingual();
  // 进入编辑不主动落光标：没有选区就是没有选区，格式栏全部熄灭，点正文之后才跟段落走
  if (on) syncFormatState();
  // 图片：编辑时关掉浏览器自带的拖拽，改用右下角的把手调宽度
  if (on) {
    editRoot().querySelectorAll("img").forEach((img) => {
      img.draggable = false;
    });
  } else {
    clearImageSelection();
  }
  fit();
}

/* ---------- 编辑：图片尺寸 ---------- */

const IMG_MIN_W = 48;
let imgSelected = null; // 当前选中的图片
let imgHandle = null; // 右下角的拖拽把手（挂在 body 上，定位用屏幕坐标）
let imgDrag = null;

function imageHandle() {
  if (imgHandle) return imgHandle;
  imgHandle = document.createElement("button");
  imgHandle.type = "button";
  imgHandle.className = "ep-img-handle";
  imgHandle.title = t("imageResizeTitle");
  imgHandle.setAttribute("aria-label", t("imageResizeTitle"));
  imgHandle.hidden = true;
  document.body.appendChild(imgHandle);
  imgHandle.addEventListener("pointerdown", startImageDrag);
  return imgHandle;
}

function placeImageHandle() {
  const handle = imageHandle();
  if (!imgSelected || !imgSelected.isConnected || !imgSelected.getClientRects().length) {
    handle.hidden = true;
    return;
  }
  const r = imgSelected.getBoundingClientRect();
  handle.hidden = false;
  handle.style.left = `${Math.round(r.right - 8)}px`;
  handle.style.top = `${Math.round(r.bottom - 8)}px`;
}

function selectImage(img) {
  if (imgSelected === img) {
    placeImageHandle();
    return;
  }
  clearImageSelection();
  imgSelected = img;
  imgSelected.draggable = false;
  imgSelected.classList.add("ep-img-selected");
  placeImageHandle();
}

function clearImageSelection() {
  if (imgSelected) imgSelected.classList.remove("ep-img-selected");
  imgSelected = null;
  if (imgHandle) imgHandle.hidden = true;
}

// 图片能用到的最宽空间：多栏时不能超过一栏的宽度，否则会盖住邻栏的文字
function imageMaxWidth(img) {
  const root = editRoot();
  const rootStyle = getComputedStyle(root);
  const cols = Math.max(1, Math.round(parseFloat(rootStyle.columnCount) || 1));
  const gap = parseFloat(rootStyle.columnGap) || 0;
  const rootW = root.clientWidth || root.getBoundingClientRect().width;
  const colW = cols > 1 ? (rootW - gap * (cols - 1)) / cols : rootW;
  // 图片外面还可能套着 figure 之类，再取一层父级的可用宽度
  const parent = img.parentElement;
  const parentW = parent && parent !== root ? parent.clientWidth : colW;
  return Math.max(IMG_MIN_W, Math.min(colW, parentW || colW));
}

// 拖拽时宽度按纸张的缩放折算回排版像素；高度跟着比例走（height: auto）
function startImageDrag(e) {
  if (!imgSelected) return;
  e.preventDefault();
  e.stopPropagation();
  const rect = imgSelected.getBoundingClientRect();
  const layoutW = imgSelected.offsetWidth || rect.width;
  const scale = layoutW ? rect.width / layoutW : 1;
  imgDrag = { x: e.clientX, startW: layoutW, scale: scale || 1, maxW: imageMaxWidth(imgSelected) };
  imageHandle().classList.add("is-dragging");
  window.addEventListener("pointermove", moveImageDrag);
  window.addEventListener("pointerup", endImageDrag, { once: true });
}

function moveImageDrag(e) {
  if (!imgDrag || !imgSelected) return;
  const raw = imgDrag.startW + (e.clientX - imgDrag.x) / imgDrag.scale;
  const w = Math.min(imgDrag.maxW, Math.max(IMG_MIN_W, raw));
  imgSelected.style.width = `${Math.round(w)}px`;
  imgSelected.style.height = "auto";
  imgSelected.style.maxWidth = `${Math.round(imgDrag.maxW)}px`;
  placeImageHandle();
}

function endImageDrag() {
  window.removeEventListener("pointermove", moveImageDrag);
  if (imgHandle) imgHandle.classList.remove("is-dragging");
  imgDrag = null;
  // 双语对照时改的是左栏克隆，直接改样式不触发 input，手动回写一次
  if (imgSelected && biActive()) {
    const col = imgSelected.closest(".ep-bi__src");
    const row = col && col.firstElementChild ? col.firstElementChild.__epRow : null;
    if (row && row.node && row.node.isConnected) row.node.innerHTML = col.firstElementChild.innerHTML;
  }
  // 松开鼠标就收掉选中框：蓝框留着像还没改完
  clearImageSelection();
}

// 双击图片还原原始尺寸
function resetImageSize(img) {
  if (!img) return;
  img.style.width = "";
  img.style.height = "";
  img.style.maxWidth = "";
  placeImageHandle();
  if (biActive()) {
    const col = img.closest(".ep-bi__src");
    const row = col && col.firstElementChild ? col.firstElementChild.__epRow : null;
    if (row && row.node && row.node.isConnected) row.node.innerHTML = col.firstElementChild.innerHTML;
  }
}

// 编辑时图片常被包在 <a> 里（整块外链或放大看图），一点就把预览跳到图片本身。
// 编辑态下拦掉这些链接的跳转，让点击只用来选图/拖尺寸。
function blockImageLinks(e) {
  if (!editing) return;
  const target = e.target;
  const anchor = target && target.closest ? target.closest("a") : null;
  if (!anchor || !editRoot().contains(anchor)) return;
  if (!anchor.querySelector("img")) return;
  e.preventDefault();
  e.stopPropagation();
}

// 预览页里的正文外链：一律另开一个标签，别让预览自己被目标网页顶掉
// （预览页是扩展页，被顶掉后既回不来，也没法后退）
function initPreviewLinks() {
  document.addEventListener("click", (e) => {
    if (editing) return; // 编辑态由 blockImageLinks 负责
    if (e.button !== 0) return;
    const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;
    const href = a.href || "";
    if (!/^https?:/i.test(href)) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      if (chrome && chrome.tabs && chrome.tabs.create) chrome.tabs.create({ url: href });
      else window.open(href, "_blank", "noopener,noreferrer");
    } catch {
      window.open(href, "_blank", "noopener,noreferrer");
    }
  });
}

// 编辑态下点图片即选中它，点别处取消；滚轮滚动、窗口变化时把手跟着走
function initImageResize() {
  document.addEventListener("click", blockImageLinks, true);
  document.addEventListener("auxclick", blockImageLinks, true);
  document.addEventListener("pointerdown", (e) => {
    if (!editing) return;
    const target = e.target;
    if (imgHandle && target === imgHandle) return;
    if (target && target.tagName === "IMG" && editRoot().contains(target)) {
      selectImage(target);
      return;
    }
    clearImageSelection();
  });
  document.addEventListener("dblclick", (e) => {
    if (!editing) return;
    const target = e.target;
    if (target && target.tagName === "IMG" && editRoot().contains(target)) {
      e.preventDefault();
      resetImageSize(target);
    }
  });
  $("viewport").addEventListener("scroll", placeImageHandle, { passive: true });
  window.addEventListener("resize", placeImageHandle);
}

// 光标所在的段落块（正文里的 p / div / li 等）
const PARAGRAPH_SELECTOR = "p, div, li, dd, dt, h1, h2, h3, h4, h5, h6, blockquote, figcaption";

function blockAtCaret() {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return null;
  let node = sel.anchorNode;
  if (node && node.nodeType === 3) node = node.parentElement;
  if (!node || !node.closest) return null;
  const root = editRoot();
  const block = node.closest(PARAGRAPH_SELECTOR);
  if (!block || block === root || !root.contains(block)) return null;
  return block;
}

// 段落实际首行缩进（含版面设置带来的缩进，不只行内值）
function blockIndentPx(block) {
  if (!block) return 0;
  const px = parseFloat(getComputedStyle(block).textIndent);
  return Number.isFinite(px) ? px : 0;
}

// 段首缩进切换：有无之间来回切，切到无时打上 ep-no-indent 免得被版面缩进设置盖回去
function toggleIndent() {
  if (!editing) return;
  const block = blockAtCaret();
  if (!block) return;
  if (block.tagName !== "P") block.classList.add("ep-para");
  if (blockIndentPx(block) > 0.5) {
    block.style.textIndent = "0";
    block.classList.add("ep-no-indent");
  } else {
    block.style.textIndent = "2em";
    block.classList.remove("ep-no-indent");
  }
  // 双语对照时改的是左栏克隆，直接改样式不触发 input，手动回写一次
  if (biActive()) {
    const col = block.closest ? block.closest(".ep-bi__src") : null;
    const row = col && col.firstElementChild ? col.firstElementChild.__epRow : null;
    if (row && row.node && row.node.isConnected) row.node.innerHTML = block.innerHTML;
  }
  syncFormatState();
}

// 格式按钮的高亮态：选区在加粗/斜体里时按钮点亮
function syncFormatState() {
  if (!editing) return;
  const bar = $("formatBar");
  const root = editRoot();
  const sel = window.getSelection();
  // 光标不在可编辑区（比如刚点完按钮、选区已被浏览器清掉）时全部熄灭，别误亮
  if (!sel || !sel.rangeCount || !root.contains(sel.getRangeAt(0).startContainer)) {
    bar.querySelectorAll("button[data-cmd]").forEach((btn) => btn.classList.remove("is-on"));
    return;
  }
  bar.querySelectorAll("button[data-cmd]").forEach((btn) => {
    if (btn.dataset.cmd === "fontUp" || btn.dataset.cmd === "fontDown") return;
    if (btn.dataset.cmd === "clearFormat") return;
    if (btn.dataset.cmd === "indent") {
      btn.classList.toggle("is-on", blockIndentPx(blockAtCaret()) > 0.5);
      return;
    }
    if (btn.dataset.cmd === "h2" || btn.dataset.cmd === "h3") {
      const block = blockAtCaret();
      const want = btn.dataset.cmd === "h3" ? 2 : 1;
      btn.classList.toggle("is-on", Boolean(block) && isHead(block) && headLevel(block) === want);
      return;
    }
    if (btn.dataset.cmd === "quote") {
      const block = blockAtCaret();
      btn.classList.toggle("is-on", Boolean(block) && block.closest("BLOCKQUOTE") !== null);
      return;
    }
    const execCmd =
      btn.dataset.cmd === "ol" ? "insertOrderedList"
      : btn.dataset.cmd === "ul" ? "insertUnorderedList"
      : btn.dataset.cmd;
    let on = false;
    try {
      on = document.queryCommandState(execCmd);
    } catch {
      on = false;
    }
    btn.classList.toggle("is-on", on);
  });
}

// 双语对照时改的是左栏克隆，直接改样式不触发 input，手动回写一次
function syncBiClone(block) {
  if (!biActive() || !block) return;
  const col = block.closest ? block.closest(".ep-bi__src") : null;
  const row = col && col.firstElementChild ? col.firstElementChild.__epRow : null;
  if (row && row.node && row.node.isConnected) row.node.innerHTML = block.innerHTML;
}

// 字号增减：有选区就包一层带 font-size 的 span，光标没选区就改整段
const FONT_MIN_PX = 8;
const FONT_MAX_PX = 48;

function changeFontSize(delta) {
  if (!editing) return;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  const root = editRoot();
  if (!root.contains(range.startContainer)) return;
  const baseEl = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
  const cur = parseFloat(getComputedStyle(baseEl).fontSize) || 16;
  const next = Math.min(FONT_MAX_PX, Math.max(FONT_MIN_PX, Math.round(cur + delta)));

  if (range.collapsed) {
    const block = blockAtCaret();
    if (!block) return;
    block.style.fontSize = next + "px";
    syncBiClone(block);
  } else {
    const frag = range.extractContents();
    const span = document.createElement("span");
    span.style.fontSize = next + "px";
    span.appendChild(frag);
    range.insertNode(span);
    const after = document.createRange();
    after.selectNodeContents(span);
    sel.removeAllRanges();
    sel.addRange(after);
    if (baseEl.closest) syncBiClone(baseEl.closest(PARAGRAPH_SELECTOR));
  }
  syncFormatState();
}

// 块级切换：一级段落标题 / 次级段落标题，已是该级时再点一次退回普通段落。
// 正文里的文章大标题不在 #body 里，所以正文最高一级就是「一级段落标题」，
// 也因此由「标题跨栏」管；级别只存在 data-lvl 与类名里，不产生任何 h 标签
function toggleBlock(name) {
  if (!editing) return;
  const block = blockAtCaret();
  if (!block) return;
  // 工具栏两个按钮对应第 1、2 级段落标题（内部命令名沿用 h2/h3，只是历史包袱）
  const want = String(name) === "h3" ? 2 : 1;
  const same = isHead(block) && headLevel(block) === want;
  const offset = caretTextOffset(block);
  const fresh = same ? demoteHead(block) : promoteHead(block, want);
  if (fresh) {
    if (offset != null) placeCaretAt(fresh, offset);
    syncBiClone(fresh);
  }
  rankHeads($("body"));
  syncFormatState();
}

// 段落标题 ⇄ 普通段落：换壳时把内容整段搬走，内联格式原样保留
function promoteHead(block, rank) {
  // data-lvl 是「回网页取样」用的原始标签级别，按序号换算，别把 h1/h2 的判断带进来
  const lvl = Math.min(6, headBaseLevel() + rank - 1);
  const target = isHead(block) ? block : null;
  const div = target || document.createElement("div");
  if (!target) {
    div.className = "ep-hd";
    while (block.firstChild) div.appendChild(block.firstChild);
    block.replaceWith(div);
  }
  for (let i = 1; i <= 6; i += 1) div.classList.remove("ep-hd--" + i);
  div.classList.add("ep-hd", "ep-hd--" + rank);
  div.classList.remove("ep-para", "ep-no-indent");
  div.setAttribute("data-lvl", String(lvl));
  div.setAttribute("data-rank", String(rank));
  return div;
}

function demoteHead(block) {
  block.classList.remove("ep-hd");
  for (let i = 1; i <= 6; i += 1) block.classList.remove("ep-hd--" + i);
  block.removeAttribute("data-lvl");
  block.removeAttribute("data-rank");
  block.classList.add("ep-para");
  block.classList.remove("ep-no-indent");
  return block;
}

// 光标在容器内的纯文本偏移 / 按偏移把光标放回去：
// 拆改 DOM 后浏览器会丢掉原来的选区，不还原的话下一次点按钮就取不到所在段落
function caretTextOffset(root) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.endContainer)) return null;
  const pre = range.cloneRange();
  pre.selectNodeContents(root);
  pre.setEnd(range.endContainer, range.endOffset);
  return pre.toString().length;
}

function placeCaretAt(root, offset) {
  if (!root) return;
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let left = Math.max(0, offset || 0);
  let node = walker.nextNode();
  while (node) {
    const len = node.nodeValue.length;
    if (left <= len) {
      range.setStart(node, left);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    left -= len;
    node = walker.nextNode();
  }
  range.selectNodeContents(root);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

// 引文块只有一个：已在 blockquote 里再点就取消，而不是往里套第二层
function toggleQuote() {
  if (!editing) return;
  const block = blockAtCaret();
  if (!block) return;
  const outer = block.closest("blockquote");
  if (!outer || !editRoot().contains(outer)) {
    try {
      document.execCommand("formatBlock", false, "<blockquote>");
    } catch {
      return;
    }
    syncBiClone(blockAtCaret());
    syncFormatState();
    return;
  }
  // 取消：拆掉外层 blockquote，把里面的内容还原成普通段落（不留裸文本）
  const offset = caretTextOffset(outer);
  const kids = Array.from(outer.children);
  let replacement = null;
  if (kids.length === 1 && /^(P|DIV)$/.test(kids[0].tagName)) {
    replacement = kids[0];
    outer.replaceWith(replacement);
  } else if (kids.length === 0) {
    replacement = document.createElement("p");
    replacement.innerHTML = outer.innerHTML;
    outer.replaceWith(replacement);
  } else {
    const frag = document.createDocumentFragment();
    kids.forEach((node) => frag.appendChild(node));
    replacement = kids[0];
    outer.replaceWith(frag);
  }
  // 把光标放回替代节点，否则下一次点击取不到段落，按钮就像失效了
  placeCaretAt(replacement, offset);
  const inner = blockAtCaret();
  if (inner) {
    inner.classList.remove("ep-no-indent");
    syncBiClone(inner);
  }
  syncFormatState();
}

// 清除格式：行内格式、字号、缩进、标题/引文/列表一律还原成普通段落
function clearFormatting() {
  if (!editing) return;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  const root = editRoot();
  if (!root.contains(range.startContainer)) return;
  const block = blockAtCaret();

  try {
    document.execCommand("removeFormat");
  } catch {
    /* 命令不可用时继续做元素级清理 */
  }

  // 行内样式（字号、缩进是前面的按钮写进去的，removeFormat 未必带走）
  const scopeEl = range.collapsed
    ? block
    : (range.commonAncestorContainer.nodeType === 3
        ? range.commonAncestorContainer.parentElement
        : range.commonAncestorContainer);
  if (scopeEl && scopeEl.querySelectorAll) {
    [scopeEl].concat(Array.from(scopeEl.querySelectorAll("[style]"))).forEach((node) => {
      if (!node.style) return;
      node.style.fontSize = "";
      node.style.textIndent = "";
      node.classList.remove("ep-no-indent");
      if (!node.getAttribute("style")) node.removeAttribute("style");
    });
  }

  // 块级：列表先退出，再把 h1/h3/blockquote 还原成 p
  if (block) {
    const list = block.closest("ol, ul");
    if (list) {
      try {
        document.execCommand(list.tagName === "OL" ? "insertOrderedList" : "insertUnorderedList", false, null);
      } catch {
        /* 忽略 */
      }
    }
    if (isHead(block) || block.tagName === "BLOCKQUOTE") {
      try {
        document.execCommand("formatBlock", false, "<p>");
      } catch {
        /* 忽略 */
      }
      // 段落标题是 div 上的角色类，退回普通段落时要把角色摘掉
      const back = blockAtCaret();
      if (back && isHead(back)) {
        back.classList.remove("ep-hd");
        for (let i = 1; i <= 6; i += 1) back.classList.remove("ep-hd--" + i);
        back.removeAttribute("data-lvl");
      }
    }
  }
  syncBiClone(blockAtCaret() || block);
  syncFormatState();
}

// 粗体 / 斜体 / 下划线 / 删除线 / 左右对齐，作用于当前选区
// 查找并替换：在标题、正文、页眉页脚的文本节点内全局替换，替换文本留空即删除全部匹配；
// 跨多个标签被切开的片段无法命中（如 Na<sup>+</sup>），属已知边界
let replaceOpen = false;

function closeReplacePanel() {
  replaceOpen = false;
  $("replacePanel").hidden = true;
}

function toggleReplacePanel() {
  if (replaceOpen) {
    closeReplacePanel();
    return;
  }
  replaceOpen = true;
  $("replacePanel").hidden = false;
  $("replaceFind").focus();
}

function replaceInNode(root, find, repl) {
  let count = 0;
  const collect = () => {
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) nodes.push(n);
    return nodes;
  };
  const locate = (nodes, charIdx) => {
    let acc = 0;
    for (const node of nodes) {
      const end = acc + node.nodeValue.length;
      if (charIdx < end) return { node, off: charIdx - acc };
      acc = end;
    }
    const last = nodes[nodes.length - 1];
    return { node: last, off: last ? last.nodeValue.length : 0 };
  };
  let nodes = collect();
  let full = nodes.map((n) => n.nodeValue).join("");
  let idx = full.indexOf(find);
  while (idx >= 0) {
    const end = idx + find.length;
    const start = locate(nodes, idx);
    const endPos = locate(nodes, end);
    const range = document.createRange();
    range.setStart(start.node, start.off);
    range.setEnd(endPos.node, endPos.off);
    range.deleteContents();
    if (repl) range.insertNode(document.createTextNode(repl));
    count++;
    nodes = collect();
    full = nodes.map((n) => n.nodeValue).join("");
    idx = full.indexOf(find);
  }
  return count;
}

function runReplace() {
  const find = $("replaceFind").value;
  const repl = $("replaceRepl").value;
  if (!find) {
    flashHint(t("findEmpty"));
    return;
  }  let count = 0;
  if (biActive()) {
    biEditTargets().forEach((col) => {
      count += replaceInNode(col, find, repl);
      const row = col.__epRow;
      if (row && row.node && row.node.isConnected) row.node.innerHTML = col.innerHTML;
    });
  } else {
    count += replaceInNode($("body"), find, repl);
  }
  [$("title"), $("pageHead"), $("pageFoot")].forEach((r) => {
    count += replaceInNode(r, find, repl);
  });
  flashHint(count ? t("replaceDone", [String(count)]) : t("replaceNone"));
  refreshWordCount();
  fit();
  closeReplacePanel();
  if (count) rememberReplace(find, repl).catch(() => {});
}

/* ---------- 本站记住的替换：编辑时在格式栏下面一行做快捷按钮 ---------- */

const REPLACE_MEM_KEY = "ep:replace-memory";
const REPLACE_MEM_MAX = 20;
let replaceMem = []; // [{ find, repl }]，最新的在前

function replaceHost() {
  try {
    return new URL((state.payload && state.payload.sourceUrl) || "").hostname;
  } catch {
    return "";
  }
}

async function loadReplaceMem() {
  replaceMem = [];
  const host = replaceHost();
  if (!host) return;
  try {
    const got = await chrome.storage.local.get(REPLACE_MEM_KEY);
    const map = (got[REPLACE_MEM_KEY] && typeof got[REPLACE_MEM_KEY] === "object") ? got[REPLACE_MEM_KEY] : {};
    const list = Array.isArray(map[host]) ? map[host] : [];
    replaceMem = list.filter((e) => e && e.find).slice(0, REPLACE_MEM_MAX);
  } catch {
    replaceMem = [];
  }
}

async function saveReplaceMem() {
  const host = replaceHost();
  if (!host) return;
  try {
    const got = await chrome.storage.local.get(REPLACE_MEM_KEY);
    const map = (got[REPLACE_MEM_KEY] && typeof got[REPLACE_MEM_KEY] === "object") ? got[REPLACE_MEM_KEY] : {};
    if (replaceMem.length) map[host] = replaceMem;
    else delete map[host];
    await chrome.storage.local.set({ [REPLACE_MEM_KEY]: map });
  } catch {
    /* 存不下就算了，不影响本次替换 */
  }
}

// 同一对「查找→替换」合并成一条并提到最前，超过 20 条截断
async function rememberReplace(find, repl) {
  if (!find) return;
  replaceMem = replaceMem.filter((e) => !(e.find === find && e.repl === repl));
  replaceMem.unshift({ find, repl });
  replaceMem = replaceMem.slice(0, REPLACE_MEM_MAX);
  await saveReplaceMem();
  renderReplaceBar();
}

const REPLACE_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><text x="1" y="12" font-size="9" fill="currentColor">A</text><path d="M6.4 8h3.4M8.4 5.6L10.8 8L8.4 10.4" stroke="currentColor" fill="none" stroke-width="1.1"/><text x="11" y="12" font-size="9" fill="currentColor">B</text></svg>`;

function renderReplaceBar() {
  const bar = $("replaceBar");
  if (!bar) return;
  const label = (item) => `${item.find} → ${item.repl || t("replaceDeleted")}`;
  bar.innerHTML = "";
  if (!replaceMem.length) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  // 行首说明 + 就地清空：「快捷编辑（清空）：」，后面才是图标
  const caption = document.createElement("span");
  caption.className = "ep-format__caption";
  caption.appendChild(document.createTextNode(t("replaceMemCaption")));
  caption.appendChild(document.createTextNode(t("replaceMemOpen")));
  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "ep-format__clear";
  clear.id = "replaceMemClear";
  clear.textContent = t("replaceMemClearInline");
  clear.title = t("replaceMemClear");
  clear.setAttribute("aria-label", t("replaceMemClear"));
  clear.addEventListener("click", () => {
    replaceMem = [];
    saveReplaceMem()
      .then(renderReplaceBar)
      .catch(() => renderReplaceBar());
  });
  caption.appendChild(clear);
  caption.appendChild(document.createTextNode(t("replaceMemClose")));
  caption.appendChild(document.createTextNode(t("replaceMemCaptionTail")));
  bar.appendChild(caption);
  replaceMem.forEach((item, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ep-fmt";
    btn.dataset.idx = String(i);
    btn.innerHTML = REPLACE_ICON;
    btn.title = label(item);
    btn.setAttribute("aria-label", label(item));
    btn.addEventListener("click", () => applyRemembered(item));
    bar.appendChild(btn);
  });
}

// 点一下即执行：填进面板的输入框再走同一条替换流程
function applyRemembered(item) {
  $("replaceFind").value = item.find;
  $("replaceRepl").value = item.repl;
  runReplace();
}

function applyFormat(cmd) {
  if (!editing) return;
  if (cmd === "replace") {
    toggleReplacePanel();
    return;
  }
  if (cmd === "clearFormat") {
    clearFormatting();
    return;
  }
  if (cmd === "indent") {
    toggleIndent();
    return;
  }
  if (cmd === "fontUp" || cmd === "fontDown") {
    changeFontSize(cmd === "fontUp" ? 1 : -1);
    return;
  }
  if (cmd === "h2" || cmd === "h3") {
    toggleBlock(cmd);
    return;
  }
  if (cmd === "quote") {
    toggleQuote();
    return;
  }
  if (cmd === "ol" || cmd === "ul") {
    try {
      document.execCommand("styleWithCSS", false, true);
      document.execCommand(cmd === "ol" ? "insertOrderedList" : "insertUnorderedList", false, null);
    } catch {
      return;
    }
    const block = blockAtCaret();
    syncBiClone(block);
    syncFormatState();
    return;
  }
  try {
    document.execCommand("styleWithCSS", false, true);
    document.execCommand(cmd, false, null);
  } catch {
    /* 命令不可用时静默，不改动内容 */
  }
  syncFormatState();
}

/* ---------- 删减 ---------- */

const TRIM_BLOCKS = new Set([
  "DIV", "P", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "UL", "OL",
  "FIGURE", "FIGCAPTION", "TABLE", "BLOCKQUOTE", "PRE", "IMG",
  "SECTION", "ARTICLE", "HEADER", "FOOTER", "ADDRESS", "DL", "DT", "DD", "HR",
]);

// 行内元素只有在正文里「裸挂着」（上面没有块级祖先）时才算可删块：
// 段落里的 <a>/<span> 仍归所在段落，点它等于点那一段
const BARE_INLINE = new Set(["A", "SPAN"]);

function isBareInline(node, root) {
  if (!node || !BARE_INLINE.has(node.tagName)) return false;
  let cur = node;
  while (cur && cur !== root) {
    if (TRIM_BLOCKS.has(cur.tagName)) return false;
    cur = cur.parentElement;
  }
  return true;
}

const HINT_TEXT = t("baseHint");
let hintTimer = 0;

// 重跑提示条底部那道蓝光（进页面一次，之后每次换文案再来一次）
function restartHintSweep() {
  const node = $("hintText");
  node.classList.remove("is-sweeping");
  void node.offsetWidth; // 强制回流，动画才能重新开始
  node.classList.add("is-sweeping");
}

// 提示条统一入口：文案真变了才重播蓝光
function setHint(text) {
  const node = $("hintText");
  if (node.textContent === text) return;
  node.textContent = text;
  // 窄栏里提示会被省略号截断，同时把全文写到 title，鼠标悬停能看到整句
  node.title = text;
  restartHintSweep();
}

// 回到基线提示：页面自带逐段译文时说明「译文已放进右栏」，其次提示缺的 API Key，
// 最后才是默认说明。页面自带译文不需要 API，所以那种情况下不再催填 Key
function baseHint() {
  if (hasPageTranslations()) return t("pageTransHint");
  const s = state.settings;
  if (s && !engineReady(s) && biAllowed()) {
    return engineMissingText(s);
  }
  return HINT_TEXT;
}

// 临时占用提示条（几秒后自动回落），用于按钮被拒时的说明
function flashHint(text, ms) {
  clearTimeout(hintTimer);
  setHint(text);
  hintTimer = setTimeout(() => {
    setHint(baseHint());
  }, ms || 2600);
}

/* ---------- 原文字数统计（工具栏正中） ---------- */

let countTimer = 0;

function refreshWordCount() {
  const el = $("wordCount");
  if (!el) return;
  // 只数正文：#body 在双语时仍是原文本身，标题不计入
  const body = ($("body") && $("body").textContent) || "";
  const cjk = (body.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  const words = (body.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g) || []).length;
  const total = cjk + words;
  // 字符数按非空白字符计，空格与换行不算
  const chars = body.replace(/\s/g, "").length;
  if (!total && !chars) {
    el.textContent = "";
    return;
  }
  // 中文只报字数（汉字本身就是字符，再报字符数意义不大）；西文报词数 + 字符数
  el.textContent =
    state.lang === "en"
      ? t("wordCountEn", [total.toLocaleString(), chars.toLocaleString()])
      : t("wordCountZh", [total.toLocaleString()]);
}

function scheduleWordCount() {
  clearTimeout(countTimer);
  countTimer = setTimeout(refreshWordCount, 300);
}

let trimming = false;
let trimHover = null;
let trimPinned = false; // 按 ↑ 选过上级后，光标移动不再跟着重新选
let trimPointerTarget = null; // ↓ 回到指针下的元素用
let trimAnchor = null; // Shift 选中范围的起点（再 Shift 点结尾就框出整段，等确认）
let trimPending = null; // 已框好、等 Enter 确认的范围块

// 行内的可删元素：<a> 一律认（不管在哪一层）；<span> 只认正文里裸挂的
function inlineTrimTarget(node, root) {
  let cur = node;
  while (cur && cur !== root) {
    if (cur.tagName === "A" || (cur.tagName === "SPAN" && isBareInline(cur, root))) {
      // 取最外那层（<a><a> 这种荒唐嵌套，或 a 里再包 a）
      let up = cur;
      while (up.parentElement && up.parentElement !== root && up.parentElement.tagName === cur.tagName) {
        if (cur.tagName === "SPAN" && !isBareInline(up.parentElement, root)) break;
        up = up.parentElement;
      }
      return up;
    }
    if (TRIM_BLOCKS.has(cur.tagName)) return null; // 先撞到块，说明这个行内是段落的一部分
    cur = cur.parentElement;
  }
  return null;
}

// 从指针下的节点往上找最近的内容块（不算正文容器本身）
// 双语对照时一块内容对应一整行对照，悬停/删除都作用在那一行
function trimTarget(node) {
  const bi = biActive();
  const root = bi ? $("bilingual") : $("body");
  let cur = node && node.nodeType === 1 ? node : null;
  if (bi) {
    const row = cur && cur.closest ? cur.closest(".ep-bi__row") : null;
    return row && row.parentElement === root ? row : null;
  }
  // 行内的 <a> / 裸 <span> 优先，点链接就删链接本身，而不是它所在的整段
  const inline = inlineTrimTarget(cur, root);
  if (inline) return inline;
  while (cur && cur !== root) {
    if (TRIM_BLOCKS.has(cur.tagName)) return cur;
    cur = cur.parentElement;
  }
  return null;
}

function clearTrimHover() {
  if (trimHover) trimHover.classList.remove("ep-trim-hover");
  trimHover = null;
}

function clearTrimAnchor() {
  if (trimAnchor) trimAnchor.classList.remove("ep-trim-anchor");
  trimAnchor = null;
}

// 已框好、等确认的范围：不删，只画虚线框
function clearTrimPending() {
  if (trimPending) trimPending.forEach((n) => n.classList.remove("ep-trim-range"));
  trimPending = null;
}

// 展平成可删块列表：含子块的容器继续往下走，只收真正的段落、图、表这类叶子块。
// 这样「div1 里的 p2 → div2 里的 p1」只会删掉这几段，不会把两个 div 整个端走
function trimLeafBlocks(root) {
  const out = [];
  const hasBlockInside = (el) => {
    const stack = Array.from(el.children || []);
    while (stack.length) {
      const node = stack.pop();
      if (TRIM_BLOCKS.has(node.tagName)) return true;
      stack.push(...Array.from(node.children || []));
    }
    return false;
  };
  // 块自己身上的文字（不含嵌套块里的）：有文字就说明它本身就是一条内容
  const ownText = (el) => {
    let text = "";
    for (const node of el.childNodes) {
      if (node.nodeType === 3) text += node.nodeValue;
      else if (node.nodeType === 1 && !TRIM_BLOCKS.has(node.tagName) && !hasBlockInside(node))
        text += node.textContent || "";
    }
    return text.trim();
  };
  const walk = (el) => {
    for (const child of el.children) {
      if (TRIM_BLOCKS.has(child.tagName)) {
        const grouped = hasBlockInside(child);
        // 只包着别的块的容器（ul/ol、包裹用 div、section）往下走，不再算自己一块
        if (grouped && !ownText(child)) {
          walk(child);
          continue;
        }
        // 自身带文字又包着块（「列表说明：」+ ol 这种）：自己算一块，
        // 但里面的块也要收进列表，否则里面的 li 永远取不到
        out.push(child);
        if (grouped) walk(child);
      } else if (isBareInline(child, root)) {
        // 正文里裸挂的 <a>/<span>：当成一块，它里面的行内标签不再单独算
        out.push(child);
      } else {
        walk(child);
      }
    }
  };
  walk(root);
  return out;
}

// 从节点往上找列表里的那个块
function trimBlockOf(node, list) {
  let cur = node;
  while (cur) {
    if (list.includes(cur)) return cur;
    cur = cur.parentElement;
  }
  return null;
}

// Shift 范围：把正文展平成一串叶子块，取起点块到终点块之间的全部（连头带尾）
function trimRange(start, end) {
  const root = biActive() ? $("bilingual") : $("body");
  // 对照模式的行本身就是最外层，删行即可
  const list = biActive() ? Array.from(root.children) : trimLeafBlocks(root);
  const a = trimBlockOf(start, list);
  const b = trimBlockOf(end, list);
  if (!a || !b) return [end];
  const ia = list.indexOf(a);
  const ib = list.indexOf(b);
  if (ia < 0 || ib < 0) return [end];
  const lo = Math.min(ia, ib);
  const hi = Math.max(ia, ib);
  return list.slice(lo, hi + 1);
}

// ↑：把当前悬停块上移一级到最近的内容块（对照模式行已是顶层，不再上爬）
function trimClimb() {
  if (!trimHover) return;
  if (biActive()) return;
  let parent = trimHover.parentElement;
  while (parent && parent !== $("body")) {
    if (TRIM_BLOCKS.has(parent.tagName)) {
      clearTrimHover();
      trimHover = parent;
      trimPinned = true;
      parent.classList.add("ep-trim-hover");
      return;
    }
    parent = parent.parentElement;
  }
}

// ↓：解除锁定，回到指针下的元素
function trimDescend() {
  trimPinned = false;
  const target = trimTarget(trimPointerTarget);
  clearTrimHover();
  if (target) {
    trimHover = target;
    target.classList.add("ep-trim-hover");
  }
}

// 删减态里按下鼠标就掐掉文字选择：否则 Shift 点第二块会像普通文本那样把中间的文字全刷蓝
function onTrimDown(e) {
  if (e.button !== 0) return;
  e.preventDefault();
  const sel = document.getSelection();
  if (sel) sel.removeAllRanges();
}

function onTrimMove(e) {
  trimPointerTarget = e.target;
  if (trimPinned && trimHover) return; // 锁定后光标移动不重选
  const target = trimTarget(e.target);
  if (target === trimHover) return;
  clearTrimHover();
  if (target) {
    trimHover = target;
    target.classList.add("ep-trim-hover");
  }
}

// 删掉一个可删块；双语对照时连 #body 里对应的原文块一起删，导出才不会留残段
function removeTrimTarget(target) {
  if (!target) return;
  if (biActive()) {
    const col = target.querySelector(".ep-bi__src");
    const row = col && col.firstElementChild ? col.firstElementChild.__epRow : null;
    if (row && row.node && row.node.isConnected) row.node.remove();
  }
  target.remove();
}

function onTrimClick(e) {
  let target;
  if (trimPinned && trimHover) {
    // 点在锁定选区之外：解除锁定并回到指针下的元素，不删除；点在选区里才删
    if (!trimHover.contains(e.target)) {
      trimPinned = false;
      target = trimTarget(e.target);
      clearTrimHover();
      if (target) {
        trimHover = target;
        target.classList.add("ep-trim-hover");
      }
      return;
    }
    target = trimHover;
  } else {
    target = trimTarget(e.target);
  }
  if (!target) return;
  e.preventDefault();
  e.stopPropagation();

  // Shift：第一次点记起点，第二次点把起点到终点之间的块全框出来，等 Enter 确认
  if (e.shiftKey) {
    trimPinned = false;
    clearTrimPending();
    if (!trimAnchor || !trimAnchor.isConnected) {
      clearTrimAnchor();
      trimAnchor = target;
      target.classList.add("ep-trim-anchor");
      flashHint(t("trimAnchorHint"));
      return;
    }
    if (trimAnchor === target) {
      clearTrimAnchor();
      flashHint(baseHint());
      return;
    }
    const range = trimRange(trimAnchor, target);
    clearTrimAnchor();
    clearTrimHover();
    trimPinned = false;
    trimPending = range;
    range.forEach((node) => node.classList.add("ep-trim-range"));
    flashHint(t("trimRangeHint"));
    return;
  }

  // 已经框好范围时，普通点击先撤框，不动内容，方便重新瞄
  if (trimPending) {
    clearTrimPending();
    flashHint(baseHint());
    return;
  }

  clearTrimAnchor();
  trimPinned = false;
  clearTrimHover();
  removeTrimTarget(target);
  refreshWordCount();
  fit();
}

// 确认删除已框好的范围
function commitTrimPending() {
  if (!trimPending) return;
  const range = trimPending;
  trimPending = null;
  range.forEach((node) => {
    node.classList.remove("ep-trim-range");
    removeTrimTarget(node);
  });
  refreshWordCount();
  fit();
  flashHint(baseHint());
}

function setTrimming(on) {
  if (on && editing) setEditing(false);
  if (on && pickingTitle) setPickingTitle(false);
  trimming = on;
  const root = biActive() ? $("bilingual") : $("body");
  $("body").classList.toggle("is-trimming", on);
  $("trimBtn").classList.toggle("is-on", on);
  const trimTip = on ? t("exitTrim") : t("trimTitle");
  $("trimBtn").title = trimTip;
  $("trimBtn").setAttribute("aria-label", trimTip);
  setHint(on ? t("trimHint") : baseHint());
  if (on) {
    const sel = document.getSelection();
    if (sel) sel.removeAllRanges();
    root.addEventListener("mousedown", onTrimDown, true);
    root.addEventListener("mousemove", onTrimMove);
    root.addEventListener("click", onTrimClick, true);
  } else {
    root.removeEventListener("mousedown", onTrimDown, true);
    root.removeEventListener("mousemove", onTrimMove);
    root.removeEventListener("click", onTrimClick, true);
    clearTrimHover();
    clearTrimAnchor();
    clearTrimPending();
    trimPinned = false;
    trimPointerTarget = null;
  }
}

/* ---------- 选取一段当标题 ---------- */

let pickingTitle = false;

function onPickMove(e) {
  const target = trimTarget(e.target);
  if (target === trimHover) return;
  clearTrimHover();
  if (target) {
    trimHover = target;
    target.classList.add("ep-trim-hover");
  }
}

function onPickClick(e) {
  const target = trimTarget(e.target);
  if (!target) return;
  e.preventDefault();
  e.stopPropagation();
  clearTrimHover();
  const text = (target.textContent || "").replace(/\s+/g, " ").trim();
  if (!text) return;
  // 换成标题：页面上那行大字与导出用的标题一起换掉
  $("title").textContent = text;
  if (state.payload) {
    state.payload.title = text;
    state.payload.titleTrans = ""; // 页面原带的那句标题译文对新标题已不成立
  }
  syncTitleTrans();
  updateDocumentTitle();
  // 剪切：这一块从正文里拿走（双语时连 #body 里对应的原文块、以及整行对照一起拿）
  let line = null;
  if (biActive()) {
    line = target.closest(".ep-bi__row");
    const col = target.querySelector(".ep-bi__src");
    const row = col && col.firstElementChild ? col.firstElementChild.__epRow : null;
    if (row && row.node && row.node.isConnected) row.node.remove();
  }
  // 只摘克隆会留下空的 <h1>/<p> 和一根空行，连外层行容器一起剪掉
  if (line) {
    if (line.querySelector(".ep-bi__tgt--none")) biPending = Math.max(0, biPending - 1);
    line.remove();
  }
  target.remove();
  dropEmptyBlocks(); // 剪走标题块后，别让空 <h1>/<p> 留在原位
  syncBiButton();
  refreshWordCount();
  setPickingTitle(false);
  fit();
}

function setPickingTitle(on) {
  if (on && editing) setEditing(false);
  if (on && trimming) setTrimming(false);
  pickingTitle = on;
  const root = biActive() ? $("bilingual") : $("body");
  $("body").classList.toggle("is-trimming", on);
  $("titleBtn").classList.toggle("is-on", on);
  const titleTip = on ? t("exitTitle") : t("titleTitle");
  $("titleBtn").title = titleTip;
  $("titleBtn").setAttribute("aria-label", titleTip);
  setHint(on ? t("titleHint") : baseHint());
  if (on) {
    root.addEventListener("mousemove", onPickMove);
    root.addEventListener("click", onPickClick, true);
  } else {
    root.removeEventListener("mousemove", onPickMove);
    root.removeEventListener("click", onPickClick, true);
    clearTrimHover();
  }
}

/* ---------- 有无图 ---------- */

let hideImages = false;

function setImagesHidden(on) {
  hideImages = on;
  $("sheet").classList.toggle("is-noimg", on);
  $("imgBtn").classList.toggle("is-on", on);
  $("imgBtn").classList.toggle("is-off", on);
  const imgTip = on ? t("imagesOffTitle") : t("imagesOnTitle");
  $("imgBtn").title = imgTip;
  $("imgBtn").setAttribute("aria-label", imgTip);
  fit();
}

/* ---------- 去图标 ---------- */

// 图标在抽取阶段就打了标记（data-ep-icon），这里只管按标记显隐：
// 不删节点，再点一次就全回来
let hideIcons = false;

function setIconsHidden(on) {
  hideIcons = on;
  $("sheet").classList.toggle("is-noicon", on);
  $("iconBtn").classList.toggle("is-on", on);
  $("iconBtn").classList.toggle("is-off", on);
  const iconTip = on ? t("iconsOffTitle") : t("iconsOnTitle");
  $("iconBtn").title = iconTip;
  $("iconBtn").setAttribute("aria-label", iconTip);
  fit();
}

/* ---------- 恢复到初始状态 ---------- */

// 把正文、混排层按最初提取的内容重建：删掉的块回来、改过的文字还原、图片重新显示。
// 版式设置（右栏的排版项）不动，那是「版式」不是「内容」
async function restoreOriginal() {
  const payload = state.payload;
  if (!payload) return;
  if (editing) setEditing(false);
  if (trimming) setTrimming(false);
  if (pickingTitle) setPickingTitle(false);
  render(payload);
  setImagesHidden(false);
  setIconsHidden(false);
  biDone = false; // 译文缓存还在，重建对照只是重新取一遍已有结果
  if (biActive() || serialActive()) await refreshBilingual();
  else applySettings();
  if (readingMode) {
    clearReadPages();
    scheduleReadPages();
  }
  fit();
  flashHint(t("restoreDone"));
}

/* ---------- 阅读模式：隐藏右栏设置与顶部工具条，只看版面 ---------- */

let readingMode = false;

// 阅读模式里的全屏按钮：和 F11 一样把浏览器官栏一起收起来，由用户点按钮触发
function enterReadFullscreen() {
  try {
    if (!document.fullscreenElement) {
      const p = document.documentElement.requestFullscreen();
      if (p && p.catch) p.catch(() => {});
    }
  } catch {
    /* 被拒绝就保持普通窗口，不影响阅读模式本身 */
  }
}

function leaveReadFullscreen() {
  if (!document.fullscreenElement) return;
  try {
    const p = document.exitFullscreen();
    if (p && p.catch) p.catch(() => {});
  } catch {
    /* 退出失败就留在全屏，用户可再按 F11 */
  }
}

function syncReadFullscreenBtn() {
  const btn = $("readFsBtn");
  // 只换图标和 title，不加状态类：点击前后外观保持一致
  const on = Boolean(document.fullscreenElement);
  if (btn) {
    const tip = on ? t("readFullscreenExitTitle") : t("readFullscreenTitle");
    btn.title = tip;
    btn.setAttribute("aria-label", tip);
    setBtnIcon(btn, on ? ICON_UNDO2 : ICON_MAXIMIZE);
  }
  // 右上角三个按钮：非全屏是「全屏 · 调色板 · 返回(undo-2)」，
  // 全屏是「返回(undo-2 退出全屏) · 调色板 · 阅读(退出阅读模式)」
  const exit = $("readExit");
  const exitTip = t("readExit");
  if (exit) {
    exit.title = exitTip;
    exit.setAttribute("aria-label", exitTip);
    setBtnIcon(exit, on ? ICON_READ : ICON_UNDO2);
  }
}

/* ---------- 阅读模式：按钮图标 ---------- */

const ICON_READ = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7v14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 12h2M16 8h2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
// 进入阅读模式后一律改用 undo-2（弯回箭头），表示「退回普通排版」
const ICON_UNDO2 = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON_MAXIMIZE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON_HOME = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.5 9.5V21h13V9.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function setBtnIcon(btn, svg) {
  if (!btn) return;
  const old = btn.querySelector("svg");
  if (old) old.outerHTML = svg;
  else btn.insertAdjacentHTML("afterbegin", svg);
}

function setReadingMode(on) {
  readingMode = Boolean(on);
  const app = document.querySelector(".ep-app");
  if (app) app.classList.toggle("is-reading", readingMode);
  const exit = $("readExit");
  if (exit) exit.hidden = !readingMode;
  const theme = $("readTheme");
  if (theme) theme.hidden = !readingMode;
  const fsBtn = $("readFsBtn");
  if (fsBtn) fsBtn.hidden = !readingMode;
  const typeWrap = $("readType");
  if (typeWrap) typeWrap.hidden = !readingMode;
  if (!readingMode) closeReadThemePanel();
  if (!readingMode) closeReadTypePanel();
  const btn = $("readBtn");
  if (btn) btn.classList.toggle("is-on", readingMode);
  // 工具条上的阅读按钮始终是书页图标；右上角那组按钮的图标随全屏状态切换
  setBtnIcon(btn, ICON_READ);
  syncReadFullscreenBtn();
  if (readingMode) {
    applyReadRhythm();
    buildReadPages();
    // 配色与背景的变量只在阅读模式挂上，退出时清掉，免得顶掉「纯黑」等版面设置
    applyReadPalette(readPalette.key, false);
    applyReadBg(readBg, false);
    // 右栏开关「阅读模式直接全屏」：进来就顺带全屏（点按钮属于用户手势，可以直接申请）
    if (state.settings && state.settings.readAutoFullscreen && !document.fullscreenElement) {
      enterReadFullscreen();
    }
  } else {
    clearReadVars();
    clearReadPages();
    leaveReadFullscreen();
  }
  // 画布宽度变了，重新缩放纸张；宽表格也要重新量一次
  fit();
  scheduleWideTables();
}

/* ---------- 阅读模式：书页背景 ---------- */

// 背景是书页外面的那圈地方：默认为一张纸纹图（随插件打包，不内嵌），也可换成纯色或自选图片
const READ_BG_DEFAULT = { type: "image", value: "paper-bg.jpg" };
const READ_BG_KEY = "ep:readBg";
let readBg = { ...READ_BG_DEFAULT };

// 阅读用的这几个变量只在阅读模式挂到 .ep-app 上：挂常了会把「纯黑」等版面设置顶掉
const READ_VARS = [
  "--ep-read-paper",
  "--ep-ink",
  "--ep-title-color",
  "--ep-sub",
  "--ep-rule",
  "--ep-read-sub",
  "--ep-read-bg",
  "--ep-read-bg-image",
  // 阅读模式自己的字号（退出时清掉，免得顶掉版式的字号）
  "--ep-font-size",
];

function clearReadVars() {
  const app = document.querySelector(".ep-app");
  if (!app) return;
  READ_VARS.forEach((name) => app.style.removeProperty(name));
}

function readBgCssValue(bg) {
  if (!bg || !bg.value) return "none";
  if (bg.type !== "image") return "none";
  // 打包里的纸纹是相对路径，自选图片是 dataURL，两种都直接当 url() 用
  return `url("${bg.value}")`;
}

function applyReadBg(bg, persist) {
  readBg = bg && bg.value ? bg : { ...READ_BG_DEFAULT };
  const app = document.querySelector(".ep-app");
  if (app && readingMode) {
    if (readBg.type === "image") {
      app.style.setProperty("--ep-read-bg", "#e9dcc3");
      app.style.setProperty("--ep-read-bg-image", readBgCssValue(readBg));
    } else {
      app.style.setProperty("--ep-read-bg", readBg.value);
      app.style.setProperty("--ep-read-bg-image", "none");
    }
  }
  document.querySelectorAll(".ep-read-theme__dot").forEach((dot) => {
    dot.classList.toggle("is-on", readBg.type === "color" && dot.dataset.bg === readBg.value);
  });
  const pick = $("readBgPick");
  if (pick) pick.classList.toggle("is-on", readBg.type === "image" && readBg.value !== READ_BG_DEFAULT.value);
  if (persist) {
    try {
      localStorage.setItem(READ_BG_KEY, JSON.stringify(readBg));
    } catch {
      /* 图片太大存不下就只影响下次打开，当前这次照样生效 */
    }
  }
}

// 背景图先缩到 1920 宽再存：原图动辄几 MB，localStorage 放不下
function shrinkBackground(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 1920;
      const scale = Math.min(1, max / Math.max(img.width, 1));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("image decode failed"));
    };
    img.src = url;
  });
}

function initReadBackground() {
  document.querySelectorAll(".ep-read-theme__dot").forEach((dot) => {
    // 圆点本身就是那个背景色的样张：色值只写在 data-bg 里，这里直接刷到背景上
    if (dot.dataset.bg) dot.style.background = dot.dataset.bg;
    dot.addEventListener("click", () => applyReadBg({ type: "color", value: dot.dataset.bg }, true));
  });
  const pick = $("readBgPick");
  const file = $("readBgFile");
  if (pick && file) {
    pick.addEventListener("click", () => file.click());
    file.addEventListener("change", async () => {
      const f = file.files && file.files[0];
      file.value = "";
      if (!f) return;
      try {
        const data = await shrinkBackground(f);
        applyReadBg({ type: "image", value: data }, true);
      } catch {
        window.alert(t("readBgFailed"));
      }
    });
  }
  const clear = $("readBgClear");
  if (clear) clear.addEventListener("click", () => applyReadBg({ ...READ_BG_DEFAULT }, true));

  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(READ_BG_KEY) || "null");
  } catch {
    saved = null;
  }
  applyReadBg(saved || READ_BG_DEFAULT, false);
}

/* ---------- 阅读模式：纸墨配色 ---------- */

// 纸色 + 墨色；灰层次（副文本、分隔线）由这两色按比例混出来，避免再手配三四套色
const READ_PALETTES = [
  { key: "light", name: "Light", bg: "#ffffff", ink: "#16181c" },
  { key: "nord", name: "Nord", bg: "#eceff4", ink: "#2e3440" },
  { key: "sepia", name: "Sepia", bg: "#f4ecd8", ink: "#3a3128" },
  { key: "solarized", name: "Solarized", bg: "#fdf6e3", ink: "#586e75" },
  { key: "dark", name: "Dark", bg: "#1c1f23", ink: "#e6e8ea" },
  { key: "nord-dark", name: "Nord", bg: "#2e3440", ink: "#d8dee9" },
  { key: "groove", name: "Groove", bg: "#262220", ink: "#ece6de" },
  { key: "solarized-dark", name: "Solarized", bg: "#002b36", ink: "#93a1a1" },
];

const READ_PALETTE_KEY = "ep:readPalette";
let readPalette = READ_PALETTES[0];

function readPaletteOf(key) {
  return READ_PALETTES.find((p) => p.key === key) || READ_PALETTES[0];
}

// 配色只作用在阅读模式：把纸色和墨色写进 .ep-app 的 CSS 变量，纸张与正文一起继承
function applyReadPalette(key, persist) {
  readPalette = readPaletteOf(key);
  const app = document.querySelector(".ep-app");
  if (app && readingMode) {
    app.style.setProperty("--ep-read-paper", readPalette.bg);
    app.style.setProperty("--ep-ink", readPalette.ink);
    app.style.setProperty("--ep-title-color", readPalette.ink);
    app.style.setProperty("--ep-sub", `color-mix(in srgb, ${readPalette.ink} 62%, ${readPalette.bg})`);
    app.style.setProperty("--ep-rule", `color-mix(in srgb, ${readPalette.ink} 85%, ${readPalette.bg})`);
    app.style.setProperty("--ep-read-sub", `color-mix(in srgb, ${readPalette.ink} 55%, ${readPalette.bg})`);
  }
  const grid = $("readThemeGrid");
  if (grid) {
    Array.from(grid.children).forEach((btn) => {
      btn.classList.toggle("is-on", btn.dataset.key === readPalette.key);
    });
  }
  if (persist) {
    try {
      localStorage.setItem(READ_PALETTE_KEY, readPalette.key);
    } catch {
      /* 存不了也无所谓，下次还是默认 Light */
    }
  }
}

function buildReadThemeGrid() {
  const grid = $("readThemeGrid");
  if (!grid || grid.children.length) return;
  READ_PALETTES.forEach((p) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ep-read-theme__swatch";
    btn.dataset.key = p.key;
    btn.textContent = p.name;
    btn.style.background = p.bg;
    btn.style.color = p.ink;
    btn.addEventListener("click", () => {
      applyReadPalette(p.key, true);
      closeReadThemePanel();
    });
    grid.appendChild(btn);
  });
}

function openReadThemePanel() {
  buildReadThemeGrid();
  const panel = $("readThemePanel");
  if (panel) panel.hidden = false;
  const btn = $("readThemeBtn");
  if (btn) btn.classList.add("is-on");
}

function closeReadThemePanel() {
  const panel = $("readThemePanel");
  if (panel) panel.hidden = true;
  const btn = $("readThemeBtn");
  if (btn) btn.classList.remove("is-on");
}

function toggleReadThemePanel() {
  const panel = $("readThemePanel");
  if (panel && !panel.hidden) closeReadThemePanel();
  else openReadThemePanel();
}

function initReadPalette() {
  let saved = "";
  try {
    saved = localStorage.getItem(READ_PALETTE_KEY) || "";
  } catch {
    saved = "";
  }
  buildReadThemeGrid();
  applyReadPalette(saved || READ_PALETTES[0].key, false);
  const btn = $("readThemeBtn");
  if (btn) btn.addEventListener("click", toggleReadThemePanel);
  document.addEventListener("pointerdown", (e) => {
    const wrap = $("readTheme");
    if (!wrap || wrap.hidden) return;
    if (wrap.contains(e.target)) return;
    closeReadThemePanel();
  });
}

/* ---------- 阅读模式：字号与行距（图标加减，无滑杆） ---------- */

const READ_FONT_MIN = 9;
const READ_FONT_MAX = 20;
const READ_FONT_STEP = 1;
const READ_LINE_MIN = 1;
const READ_LINE_MAX = 2.4;

// 行距格 U 是字号和行距的唯一出口：U = round(字号 × 行距)（行距固定磅值时只看磅值）。
// 真正需要夹住的是 U，字号/行距都从 U 反算，面板上显示的数才对得上网格
// 下限取「最小字号 × 最小行距」：9pt（12px）× 1 = 12px
const READ_U_MIN = 12;
const READ_U_MAX = 44;

function unitOfSettings(s) {
  const fontPx = ptToPx(s.fontSize);
  const box = s.lineHeightMode === "fixed" ? ptToPx(s.lineHeightFixed) : fontPx * s.lineHeight;
  return Math.max(8, Math.round(box));
}

// 阅读模式有自己的字号与行高格：存 settings.readFontPt / readUnitPx（跨版式共享、不参与「已修改」判定），
// 为 0 时跟随版式的字号与行距；改它不再写 fontSize/lineHeight，预览与打印都不受影响
function readFontPtOf(s = state.settings) {
  const v = Number(s.readFontPt);
  return v > 0 ? v : s.fontSize;
}

function readUnitOf(s = state.settings) {
  const v = Number(s.readUnitPx);
  return v > 0 ? Math.round(v) : unitOfSettings(s);
}

// 上限还要受版心约束：一屏至少要排 8 行
function maxReadUnit() {
  const h = (readMetrics && readMetrics.contentH) || 0;
  return h ? Math.min(READ_U_MAX, Math.floor(h / 8)) : READ_U_MAX;
}

function clampReadUnit(u) {
  return Math.min(maxReadUnit(), Math.max(READ_U_MIN, Math.round(u)));
}

// 加减到两端的按钮置灰，点了也不会没反应
function syncReadTypeButtons() {
  const s = state.settings;
  const fontPt = readFontPtOf(s);
  const u = clampReadUnit(readUnitOf(s));
  const fontAtMin = fontPt <= READ_FONT_MIN + 1e-6 || u <= READ_U_MIN;
  const fontAtMax = fontPt >= READ_FONT_MAX - 1e-6 || u >= maxReadUnit();
  const lineAtMin = u <= READ_U_MIN;
  const lineAtMax = u >= maxReadUnit();
  const set = (id, off) => {
    const btn = $(id);
    if (btn) btn.disabled = off;
  };
  set("readFontDown", fontAtMin);
  set("readFontUp", fontAtMax);
  set("readLineDown", lineAtMin);
  set("readLineUp", lineAtMax);
  // 顺手把两个数值显示出来：字号是实际像素，行高就是网格 U
  const fv = $("readFontVal");
  if (fv) fv.textContent = String(Math.round(ptToPx(fontPt)));
  const lv = $("readLineVal");
  if (lv) lv.textContent = String(u);
}

// 阅读模式的字号/行高格只写 readFontPt / readUnitPx，不碰版式设置：
// 预览、打印、重置按钮都不受影响；改完立刻重排阅读页
function commitReadTypography(patch) {
  Object.assign(state.settings, patch);
  saveSettings(state.settings, state.profiles);
  syncReadTypeButtons();
  if (!readingMode) return;
  clearTimeout(readPagesTimer);
  readPagesTimer = 0;
  applyReadRhythm();
  buildReadPages();
}

function stepReadFont(delta) {
  const s = state.settings;
  const cur = readFontPtOf(s);
  const target = Math.min(READ_FONT_MAX, Math.max(READ_FONT_MIN, cur + delta * READ_FONT_STEP));
  if (Math.abs(target - cur) < 1e-6) return;
  const targetPx = ptToPx(target);
  const u0 = clampReadUnit(readUnitOf(s));
  // 字号变了但还装得进当前这一格（行盒里留 20% 余量）就不动 U，只让字贴近格顶；
  // 装不进时才把 U 抬一格，避免字号一大整篇行距跟着跳
  let u = targetPx > u0 * 0.8 ? clampReadUnit(Math.ceil(targetPx / 0.8)) : u0;
  const line = u / targetPx;
  // 行距还要留在合理区间：太松/太紧就回头调 U
  if (line > READ_LINE_MAX) u = clampReadUnit(Math.round(targetPx * READ_LINE_MAX));
  if (line < READ_LINE_MIN) u = clampReadUnit(Math.round(targetPx * READ_LINE_MIN));
  commitReadTypography({ readFontPt: Math.round(target * 100) / 100, readUnitPx: u });
}

function stepReadLine(delta) {
  // 面板上的「行高」就是网格的 U，一次一格（1px）
  const u0 = clampReadUnit(readUnitOf());
  const u = clampReadUnit(u0 + delta);
  if (u === u0) return;
  const fontPx = ptToPx(readFontPtOf());
  const line = u / fontPx;
  if (line < READ_LINE_MIN - 1e-6 || line > READ_LINE_MAX + 1e-6) return;
  commitReadTypography({ readUnitPx: u });
}

function openReadTypePanel() {
  const panel = $("readTypePanel");
  if (panel) panel.hidden = false;
  const btn = $("readTypeBtn");
  if (btn) btn.classList.add("is-on");
  syncReadTypeButtons();
}

function closeReadTypePanel() {
  const panel = $("readTypePanel");
  if (panel) panel.hidden = true;
  const btn = $("readTypeBtn");
  if (btn) btn.classList.remove("is-on");
}

function toggleReadTypePanel() {
  const panel = $("readTypePanel");
  if (panel && !panel.hidden) closeReadTypePanel();
  else {
    closeReadThemePanel(); // 两个面板互斥，同时开着会重叠
    openReadTypePanel();
  }
}

function initReadType() {
  const btn = $("readTypeBtn");
  if (btn) btn.addEventListener("click", toggleReadTypePanel);
  $("readFontDown").addEventListener("click", () => stepReadFont(-1));
  $("readFontUp").addEventListener("click", () => stepReadFont(1));
  $("readLineDown").addEventListener("click", () => stepReadLine(-1));
  $("readLineUp").addEventListener("click", () => stepReadLine(1));
  document.addEventListener("pointerdown", (e) => {
    const wrap = $("readType");
    if (!wrap || wrap.hidden) return;
    if (wrap.contains(e.target)) return;
    closeReadTypePanel();
  });
  syncReadTypeButtons();
}

/* ---------- 阅读模式：基线网格 ---------- */
// 阅读区按「行距格」排：正文行盒 = U px（整数），段间距、标题行盒与段前段后都取 U 的整数倍，
// 版心高再取 floor(可用高 / U) × U。这样翻页一定落在两行之间，不会切出半行
let readUnit = 0;
// 最近一次分页的实测值，调试面板与 __epDebug.readGrid 都读它
let readMetrics = null;

function applyReadRhythm() {
  const app = document.querySelector(".ep-app");
  if (!app || !readingMode) return;
  const s = state.settings;
  // 阅读模式用自己那套字号/行高格（为 0 时跟随版式），与预览、打印互不影响
  const fontPt = readFontPtOf(s);
  const fontPx = ptToPx(fontPt);
  // 真正夹住的是 U：行高格只在 20~44 之间、且一屏至少排 8 行的范围内生效
  const U = clampReadUnit(readUnitOf(s));
  readUnit = U;
  app.style.setProperty("--ep-font-size", fontPt + "pt");
  // 段间距取最近的整数格（小于半格就归零，中文段落本来就不留白）；
  // 标题的间距至少留一格，否则标题会贴住上下文
  const gap = (v, minOne) => {
    if (!(v > 0)) return 0;
    const k = Math.round(v / U);
    return (minOne ? Math.max(1, k) : k) * U;
  };
  const box = (v) => Math.max(U, Math.ceil(v / U) * U);
  const titleBox = s.titleLineMode === "fixed" ? ptToPx(s.titleLineFixed) : ptToPx(s.titleSize) * s.titleLine;
  const h1Box = s.h1LineMode === "fixed" ? ptToPx(s.h1LineFixed) : ptToPx(s.h1Size) * s.h1Line;
  app.style.setProperty("--ep-read-u", U + "px");
  app.style.setProperty("--ep-read-lh", U + "px");
  app.style.setProperty("--ep-read-para-gap", gap(s.paraBefore + s.paraAfter, false) + "px");
  app.style.setProperty("--ep-read-title-lh", box(titleBox) + "px");
  app.style.setProperty("--ep-read-title-mt", gap(s.titleMt, true) + "px");
  app.style.setProperty("--ep-read-title-mb", gap(s.titleMb, true) + "px");
  app.style.setProperty("--ep-read-h1-lh", box(h1Box) + "px");
  app.style.setProperty("--ep-read-h1-mt", gap(s.h1Mt, true) + "px");
  app.style.setProperty("--ep-read-h1-mb", gap(s.h1Mb, true) + "px");
  // 三到六级标题：行盒一整格，段前段后取整数格，间距按原规则里的 0.5em / 0.45em 折算
  app.style.setProperty("--ep-read-sub-head-mt", gap(s.paraBefore + fontPx * 0.5, true) + "px");
  app.style.setProperty("--ep-read-sub-head-mb", gap(fontPx * 0.45, false) + "px");
}

/* ---------- 阅读模式：把非文字块也拽回网格上 ---------- */
// 标题块整体已经用 padding 补到整数格，标题译文、引言、作者日期行本身是多是少都不影响后面；
// 真正会破格的剩下两类：引文（行高与内外边距是 em/mm 的零碎值）和图片/视频/表格（高度不可控）
function normalizeReadBlocks(root, U, pageH) {
  const near = (v) => (v > 0 ? Math.round(v / U) * U : 0);
  // 行盒：网页原样常是 16px×1.9=30.4px 这种带小数的行高，每行多出的零头会一路累积把分页点顶偏，
  // 所以所有文字块的行高一律写成 U 的整数值（px），不再用倍数
  Array.from(root.querySelectorAll("p, .ep-para, li, dd, dt, blockquote, figcaption, .ep-bi__tgt, .ep-bi__text")).forEach(
    (el) => {
      // 标题元素的行盒由 CSS 里的 --ep-read-h1-lh / --ep-read-lh 变量决定，
      // 这里不能写死成 U：28.8px 的 h2 塞进 30px 行盒会被裁掉上下一截
      if (isHead(el)) return;
      el.style.lineHeight = `${U}px`;
    }
  );
  // 图注的段前是 0.35em 这种零碎值，同样归格；图注本身按整格行高排
  Array.from(root.querySelectorAll("figcaption")).forEach((el) => {
    el.style.marginTop = `${near(parseFloat(getComputedStyle(el).marginTop) || 0)}px`;
    el.style.marginBottom = "0px";
  });
  // 标题：行盒固定一整格 U。字号大到格子里塞不下时（行距会挤在一起）就等比缩小字号，
  // 保证标题也落在同一个网格上，翻页切点永远不会劈开标题行
  Array.from(root.querySelectorAll(HEAD_SEL)).forEach((el) => {
    const cs = getComputedStyle(el);
    const fs = parseFloat(cs.fontSize) || U;
    const maxFs = Math.max(U * 0.6, U * 0.78);
    if (fs > maxFs) el.style.fontSize = `${Math.floor(maxFs)}px`;
    el.style.lineHeight = `${U}px`;
  });

  // 段距同样只留 U 的整数倍（不足半格的零头归零）
  Array.from(root.querySelectorAll("p, .ep-para")).forEach((el) => {
    const cs = getComputedStyle(el);
    el.style.marginTop = "0px";
    el.style.marginBottom = `${near(parseFloat(cs.marginBottom) || 0)}px`;
  });
  // 对照行：行间距是 buildBilingual 里 takeRowSpacing 按网页原段距写到行上的
  // （比如 24px），同样归到整数格
  Array.from(root.querySelectorAll(".ep-bi__row")).forEach((el) => {
    const mt = parseFloat(getComputedStyle(el).marginTop) || 0;
    el.style.marginTop = `${near(mt)}px`;
  });
  // 引文：上下留白取到整数格
  const quotes = Array.from(root.querySelectorAll("blockquote"));
  quotes.forEach((el) => {
    const cs = getComputedStyle(el);
    el.style.paddingTop = `${near(parseFloat(cs.paddingTop) || 0)}px`;
    el.style.paddingBottom = `${near(parseFloat(cs.paddingBottom) || 0)}px`;
    el.style.marginTop = `${near(parseFloat(cs.marginTop) || 0)}px`;
    el.style.marginBottom = `${near(parseFloat(cs.marginBottom) || 0)}px`;
  });
  // 图片、视频、表格：先说「一个格子装得下」这件事——比版心高的图在 CSS 里必然被切开，
  // 所以超过一栏能容纳的高度就先等比缩小（缩到 ≤ 版心高的最大整格），
  // 再由 break-inside: avoid-column 把它整块推到下一栏，不被栏边界切断
  const fitH = pageH ? Math.max(U, Math.floor(pageH / U) * U) : 0;
  // 光靠 break-inside: avoid-column 挡不住：多栏流里图片常被切成「上一页下半截 + 下一页完整一张」。
  // 可靠的办法是把图放进原子级内联块（inline-block 建立 BFC，浏览器不会在栏边界拆开它），
  // 于是它要么整块留在本栏，要么整块挪到下一栏
  const makeAtomic = (el) => {
    const fig = el.closest("figure");
    if (fig) {
      fig.style.display = "inline-block";
      fig.style.width = "100%";
      fig.style.verticalAlign = "top";
      return;
    }
    if (el.parentElement && el.parentElement.closest(".ep-atomic")) return;
    const box = document.createElement("span");
    box.className = "ep-atomic";
    box.style.display = "inline-block";
    box.style.width = "100%";
    box.style.verticalAlign = "top";
    box.style.lineHeight = "0";
    el.parentNode.insertBefore(box, el);
    box.appendChild(el);
  };
  Array.from(root.querySelectorAll("img, video, table")).forEach((el) => {
    makeAtomic(el);
    const mt = near(parseFloat(getComputedStyle(el).marginTop) || 0);
    el.style.marginTop = `${mt}px`;
    if (fitH) {
      const box = el.getBoundingClientRect();
      const avail = fitH - mt;
      if (box.height > avail && avail > 0) {
        const k = avail / box.height;
        el.style.maxWidth = "100%";
        el.style.width = `${Math.max(1, Math.floor(box.width * k))}px`;
        el.style.height = "auto";
      }
    }
    const h = el.getBoundingClientRect().height;
    const rem = Math.round((mt + h) % U);
    el.style.marginBottom = rem ? `${U - rem}px` : "0px";
  });
  // 表格：行高按「半格」排（表格字号通常比正文小，整格太松），
  // 行高与单元格内边距都归到 U/2 的整数倍；最后再把整个表格的高度补成 U 的整数倍，
  // 这样表格内部的横向参考线是半格、表格外部的段落仍落在整格上
  Array.from(root.querySelectorAll("table")).forEach((tbl) => {
    const half = U / 2;
    const nearHalf = (v) => (v > 0 ? Math.round(v / half) * half : 0);
    Array.from(tbl.querySelectorAll("th, td")).forEach((cell) => {
      cell.style.lineHeight = `${half}px`;
      const cs = getComputedStyle(cell);
      cell.style.paddingTop = `${nearHalf(parseFloat(cs.paddingTop) || 0)}px`;
      cell.style.paddingBottom = `${nearHalf(parseFloat(cs.paddingBottom) || 0)}px`;
    });
    // 表格自身的上下外边距也归到整格，否则「表格 + 外边距」总高还是带零头
    const tcs = getComputedStyle(tbl);
    tbl.style.marginTop = `${near(parseFloat(tcs.marginTop) || 0)}px`;
    tbl.style.marginBottom = `${near(parseFloat(tcs.marginBottom) || 0)}px`;
    Array.from(tbl.querySelectorAll("tr")).forEach((tr) => {
      const h = tr.getBoundingClientRect().height;
      const rem = Math.round(h % half);
      if (rem > 0.3) {
        Array.from(tr.children).forEach((cell) => {
          const base = parseFloat(getComputedStyle(cell).paddingBottom) || 0;
          cell.style.paddingBottom = `${base + half - rem}px`;
        });
      }
    });
    // 总高补到整格：算上表格自己的上下外边距，补在原子块容器的 padding-bottom 上
    const tcs2 = getComputedStyle(tbl);
    const tblH =
      tbl.getBoundingClientRect().height +
      (parseFloat(tcs2.marginTop) || 0) +
      (parseFloat(tcs2.marginBottom) || 0);
    const remT = Math.round(tblH % U);
    if (remT > 0.6) {
      const wrap = tbl.parentElement && tbl.parentElement.classList.contains("ep-atomic") ? tbl.parentElement : tbl;
      const base = parseFloat(getComputedStyle(wrap).paddingBottom) || 0;
      wrap.style.paddingBottom = `${Math.round(base + U - remT)}px`;
    }
  });
  // 图 + 图注整体也是个整块，高度不一定是整格（图注的行数、段前留白都会带零头），
  // 这里按整个 figure 补一次，保证它下面那一行仍然落在格上
  Array.from(root.querySelectorAll("figure")).forEach((el) => {
    const h = el.getBoundingClientRect().height;
    const rem = Math.round(h % U);
    if (rem > 0.6) {
      const padBase = parseFloat(getComputedStyle(el).paddingBottom) || 0;
      el.style.paddingBottom = `${Math.round(padBase + U - rem)}px`;
    }
  });
}

/* ---------- 阅读模式：按视口高度分页，一次一页 ---------- */

const READ_CONTAINERS = ["body", "bilingual", "mixed", "serial"];
const READ_MAX_W = 1024; // 阅读区最大宽度，再宽就不利于读
const READ_WHEEL_GAP = 330; // 两次滚轮翻页的最小间隔（毫秒）
let readPageCount = 0;
let readIndex = 0;
let readPagesTimer = 0;
let readWheelAt = 0;
let readFlow = null; // 连续多栏的那条流，翻页靠平移它
let readStep = 0;
let readAxis = "x";
let readStops = null; // 非等距翻页的停靠点（双语对照按「对」分页时用）

// 当前在用的正文容器：原文 / 双语对照 / 混排 / 串行。
// 阅读模式下原纸张整块被 CSS 隐藏，容器都量不到布局盒，所以先按当前视图直接选；
// 视图判定不准时才退回到「可见且有内容、文字最多」的旧办法
function readSourceContainer() {
  const id = biActive() ? "bilingual" : mixedActive() ? "mixed" : serialActive() ? "serial" : "body";
  const el = $(id);
  if (el && el.children.length) return el;
  const cands = READ_CONTAINERS.map((cid) => $(cid)).filter(
    (node) => node && node.children.length > 0 && (!node.hidden || node.getClientRects().length > 0)
  );
  if (!cands.length) return $("body");
  return cands.reduce((best, node) =>
    (node.textContent || "").length > (best.textContent || "").length ? node : best
  );
}

function clearReadPages() {
  const host = $("readPages");
  if (host) {
    host.innerHTML = "";
    host.hidden = true;
  }
  readFlow = null;
  readPageCount = 0;
  readIndex = 0;
  readStep = 0;
  readStops = null;
  const pager = $("readPager");
  if (pager) pager.hidden = true;
}

function scheduleReadPages(delay = 120) {
  if (!readingMode) return;
  clearTimeout(readPagesTimer);
  readPagesTimer = setTimeout(() => buildReadPages(), delay);
}

function stripCloneIds(node) {
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  node.removeAttribute("id");
  Array.from(node.children).forEach(stripCloneIds);
}

function showReadPage(index) {
  const pager = $("readPager");
  if (!readFlow) {
    if (pager) pager.hidden = true;
    return;
  }
  readIndex = Math.max(0, Math.min(readPageCount - 1, index));
  // 双语对照按「对」翻，每页高度不等，用停靠点；普通正文仍是等距平移
  const offset =
    readStops && readStops[readIndex] != null ? readStops[readIndex] : readIndex * readStep;
  readFlow.style.transform =
    readAxis === "x" ? `translateX(${-offset}px)` : `translateY(${-offset}px)`;
  if (pager) {
    pager.hidden = readPageCount <= 1;
    const label = pager.querySelector(".ep-read-pager__text");
    if (label) label.textContent = `${readIndex + 1} / ${readPageCount}`;
    const bar = pager.querySelector(".ep-read-pager__bar");
    if (bar) bar.style.width = `${((readIndex + 1) / readPageCount) * 100}%`;
    const home = $("readPagerHome");
    if (home) {
      setBtnIcon(home, ICON_HOME);
      home.disabled = readIndex === 0;
      if (!home.dataset.bound) {
        home.dataset.bound = "1";
        home.addEventListener("click", () => showReadPage(0));
      }
    }
  }
  const vp = $("viewport");
  if (vp) vp.scrollTop = 0;
}

function stepReadPage(delta) {
  if (!readingMode || readPageCount <= 1) return;
  showReadPage(readIndex + delta);
}

// 阅读模式分页：正文排成一条「高度固定、栏数照旧」的连续多栏流，
// 每页窗口只露出一屏（双栏就是一屏两栏），翻页时把这条流整体平移一屏。
// 让 CSS 自己把段落、表格在图流里拆进各栏，比按块切页可靠得多。
function buildReadPages() {
  if (!readingMode) return;
  const host = $("readPages");
  const vp = $("viewport");
  const sheet = $("sheet");
  const source = readSourceContainer();
  if (!host || !vp || !sheet || !source) return;
  // 双语对照 / 手机串行：竖排一条很高的流，一页页往下平移（不做多栏横排）
  const pairFlow = source.id === "bilingual" || source.id === "serial";
  const srcId = source.id;

  // 阅读区宽度有上限：窗口没最大化时贴满，最大化后不再变宽，两边留出背景
  const vpW = vp.clientWidth;
  const vpH = vp.clientHeight;
  const capped = vpW > READ_MAX_W;
  const pageW = capped ? READ_MAX_W : Math.max(320, vpW);
  // 只在左右留白，上下始终贴满：上下露一绺背景很难看
  // 纸高也取整数格：视口高常是 851.625 这类小数，向下取整后页面四边全落在格上
  const pageH = readUnit > 0 ? Math.max(readUnit, Math.floor(Math.max(320, vpH) / readUnit) * readUnit) : Math.max(320, vpH);
  // 背景只在「最大化后两侧留白」时才有意义；没最大化时整屏就是纸，露一绺背景反而难看
  vp.classList.toggle("is-read-wide", capped);

  host.innerHTML = "";
  const page = sheet.cloneNode(false);
  stripCloneIds(page);
  page.classList.add("ep-read-sheet");
  page.style.width = `${pageW}px`;
  page.style.height = `${pageH}px`;
  page.style.minHeight = "0";
  page.style.boxSizing = "border-box";
  // 纸张常态是按窗口缩放的（--ep-scale），克隆过来的缩放会让右边和下边空出一块
  page.style.transform = "none";
  host.appendChild(page);
  host.hidden = false;

  const pageStyle = getComputedStyle(page);
  let contentW = Math.max(
    200,
    pageW - parseFloat(pageStyle.paddingLeft) - parseFloat(pageStyle.paddingRight)
  );
  const contentH0 = Math.max(120, pageH - parseFloat(pageStyle.paddingTop) - parseFloat(pageStyle.paddingBottom));
  // 版心高取整数格：页面底边才落在两行之间
  const contentH = readUnit > 0 ? Math.max(readUnit, Math.floor(contentH0 / readUnit) * readUnit) : contentH0;
  readMetrics = {
    unit: readUnit,
    pageH,
    padTop: parseFloat(pageStyle.paddingTop) || 0,
    padBottom: parseFloat(pageStyle.paddingBottom) || 0,
    contentH0: Math.round(contentH0 * 10) / 10,
    contentH,
    pageW: Math.round(pageW),
    contentW: Math.round(contentW),
    src: srcId,
  };

  const body = source.cloneNode(true);
  stripCloneIds(body);
  body.hidden = false;
  body.removeAttribute("style");
  body.removeAttribute("id");

  // 大标题只在第一页出现：放进流的最前面，它自然只会落在第一栏
  const headNode = sheet.querySelector(".ep-head");
  if (headNode) {
    const head = headNode.cloneNode(true);
    stripCloneIds(head);
    body.insertBefore(head, body.firstChild);
  }
  // 再套一层和版心等宽的裁剪框：纸张的 overflow 只裁到纸边（含页边距），
  // 下一页的第一栏会从页边距里露出一点，所以必须按版心宽度裁
  const clip = document.createElement("div");
  clip.className = "ep-read-clip";
  clip.style.width = `${contentW}px`;
  clip.style.height = `${contentH}px`;
  clip.appendChild(body);
  page.appendChild(clip);

  body.style.width = `${contentW}px`;
  body.style.height = `${contentH}px`;
  body.style.maxHeight = "none";
  body.style.columnFill = "auto";
  body.style.transformOrigin = "top left";

  const bodyStyle = getComputedStyle(body);
  let gap = parseFloat(bodyStyle.columnGap) || 0;
  const cols = Math.max(1, Math.round(parseFloat(bodyStyle.columnCount) || 1));
  readFlow = body;
  if (readMetrics) {
    readMetrics.disp = bodyStyle.display;
    readMetrics.colCount = bodyStyle.columnCount;
    readMetrics.overflowY = bodyStyle.overflow;
  }

  // 栏距与栏宽统一取整数像素，并让「版心宽 + 栏距」正好被栏数整除。
  // 原来 columnGap 是 1em、版心宽带 mm 小数时，每栏的栏距都是 379.xxx 这种值，
  // 翻一页平移一次就偏零点几像素，翻到二十几页就能看出首行和版心上边没对齐
  if (cols > 1) {
    const gapI = Math.round(gap);
    const pitch = Math.floor((Math.floor(contentW) + gapI) / cols);
    if (gapI > 0 && pitch > gapI) {
      contentW = cols * pitch - gapI;
      gap = gapI;
      body.style.columnGap = `${gapI}px`;
      body.style.width = `${contentW}px`;
      clip.style.width = `${contentW}px`;
    }
  }

  // 引文与图片/表格也整到格上，再往下量栏数和停靠点。
  // 必须放在「栏宽取整」之后：版心宽一变，图片（max-width:100%）的渲染高度也会变，
  // 先补白再改宽，补出来的 padding 就白算了
  if (readUnit > 0) normalizeReadBlocks(body, readUnit, contentH);

  // 兜底体检：把流里高度不在整格上的块列出来（类名 + 实测高），
  // 哪个元素还没吃到网格一眼就能看出来
  if (readUnit > 0 && readMetrics) {
    const off = [];
    Array.from(body.children).forEach((el) => {
      const h = el.getBoundingClientRect().height;
      if (!h) return;
      const rem = Math.abs(Math.round(h / readUnit) * readUnit - h);
      if (rem > 1 && rem < readUnit - 1) {
        const cls = el.className ? `.${String(el.className).trim().replace(/\s+/g, ".")}` : "";
        off.push(`${el.tagName.toLowerCase()}${cls} ${Math.round(h * 100) / 100}`);
      }
    });
    readMetrics.offGrid = off.slice(0, 8);
  }

  // 留一份实测值：正文实际行高与段距，和 U 对不上就说明还有元素没吃到网格
  if (readMetrics) {
    const probe = body.querySelector("p, .ep-para");
    if (probe) {
      const cs = getComputedStyle(probe);
      readMetrics.lh = cs.lineHeight;
      readMetrics.gap = cs.marginBottom;
    }
  }

  // 标题块（含副标题、来源行、摘要）的 padding / margin 也是 3mm、1.2mm 这种零碎值，
  // 先各自归格，再把整块高度补到整数格，否则正文第一行的顶边就落在半个格里
  if (readUnit > 0 && body.firstElementChild && body.firstElementChild.classList.contains("ep-head")) {
    const headEl = body.firstElementChild;
    const hp = getComputedStyle(headEl);
    const snap = (v) => (v > 0 ? Math.round(v / readUnit) * readUnit : 0);
    headEl.style.marginTop = "0px";
    headEl.style.marginBottom = "0px";
    headEl.style.paddingTop = `${snap(parseFloat(hp.paddingTop) || 0)}px`;
    headEl.style.paddingBottom = `${snap(parseFloat(hp.paddingBottom) || 0)}px`;
    const headH = headEl.getBoundingClientRect().height;
    const rem = headH % readUnit;
    if (rem > 0.6) {
      const padBase = parseFloat(getComputedStyle(headEl).paddingBottom) || 0;
      headEl.style.paddingBottom = `${Math.round(padBase + readUnit - rem)}px`;
    }
  }

  if (pairFlow) {
    // 双语对照是 flex 竖排：高度锁死后行会被压扁到一屏里（看起来像没正文）。
    // 这里改成块级连续流，再按「行边界」找停靠点，保证一对原文/译文不被拆到两页。
    body.style.display = "block";
    body.style.height = "auto";
    body.style.maxHeight = "none";
    body.style.columnCount = "1";
    body.style.overflow = "visible";
    // 竖排一条很高的流，一页页往下平移。切点默认是 contentH 的整数倍，
    // 但标题的行盒是 2U（28.8px 的 h2 要 60px），切在 30 的倍数上会正好劈开一行；
    // 图、表格同理。所以先把这些「原子块」的位置记下来，切点落进去就整体前移到它上沿
    readAxis = "y";
    const baseTop = body.getBoundingClientRect().top;
    const zones = [];
    body.querySelectorAll("figure, table, .ep-atomic").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.height > 0) zones.push({ top: r.top - baseTop, bottom: r.bottom - baseTop });
    });
    const stops = [0];
    let cur = 0;
    const totalH = body.scrollHeight;
    while (cur + contentH < totalH) {
      let next = cur + contentH;
      const hit = zones.find((z) => z.top > cur + 0.5 && z.top < next - 0.5 && z.bottom > next + 0.5);
      if (hit) next = hit.top;
      if (next <= cur + 0.5) next = cur + contentH;
      stops.push(next);
      cur = next;
    }
    readStops = stops;
    readStep = contentH;
    readPageCount = stops.length;
    window.__epRead = {
      src: srcId,
      pair: true,
      count: readPageCount,
      axis: "y",
      step: readStep,
      scrollH: body.scrollHeight,
      kids: body.children.length,
      contentH,
    };
    Object.assign(readMetrics, {
      pair: true,
      count: readPageCount,
      step: readStep,
      axis: "y",
      scrollH: body.scrollHeight,
      kids: body.children.length,
      gap,
      cols,
    });
    showReadPage(0);
    return;
  }

  if (cols > 1) {
    const colW = Math.max(40, (contentW - gap * (cols - 1)) / cols);
    // 双语对照改块级 + 浮动之后，浮动子元素不一定计入 scrollWidth，
    // 用 scrollWidth 换算总栏数会算成「只有一页」。改量「单栏纵排时的自然高度」再除以版心高
    const keepH = body.style.height;
    const keepCols = body.style.columnCount;
    body.style.height = "auto";
    body.style.columnCount = "1";
    const naturalH = body.scrollHeight;
    body.style.height = keepH;
    body.style.columnCount = keepCols || `${cols}`;
    const totalCols = Math.max(
      cols,
      Math.ceil((naturalH + 1) / contentH),
      Math.round((body.scrollWidth + gap) / (colW + gap))
    );
    readAxis = "x";
    readStops = null;
    readStep = cols * (colW + gap);
    readPageCount = Math.max(1, Math.ceil(totalCols / cols));
    if (readMetrics) readMetrics.naturalH = naturalH;
  } else {
    // 单栏：内容纵向溢出，一屏一页往下移
    readAxis = "y";
    readStops = null;
    readStep = contentH;
    readPageCount = Math.max(1, Math.ceil(body.scrollHeight / contentH));
  }

  window.__epRead = {
    src: srcId,
    pair: false,
    count: readPageCount,
    axis: readAxis,
    cols,
    step: readStep,
    scrollH: body.scrollHeight,
    scrollW: body.scrollWidth,
    kids: body.children.length,
    contentH,
    contentW,
  };
  Object.assign(readMetrics, {
    pair: false,
    count: readPageCount,
    axis: readAxis,
    cols,
    step: readStep,
    scrollH: body.scrollHeight,
    scrollW: body.scrollWidth,
    kids: body.children.length,
    gap,
  });
  showReadPage(0);
}

/* ---------- 外链图片：预览加载完后再回填进存档 ---------- */

const IMG_INLINE_MAX = 40;
const IMG_INLINE_BYTES = 4 * 1024 * 1024;
const IMG_INLINE_TOTAL = 24 * 1024 * 1024;
let inlineTimer = 0;

function blobToDataUrlLite(blob) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => resolve("");
    reader.readAsDataURL(blob);
  });
}

// 抓一张图转成 dataURL：预览这里已经加载过同一张图，多数请求直接命中 HTTP 缓存
async function imageToDataUrl(url) {
  if (!url || /^data:/i.test(url) || !/^https?:/i.test(url)) return "";
  try {
    const res = await fetch(url, { credentials: "omit" });
    if (!res.ok) return "";
    const blob = await res.blob();
    if (!/^image\//i.test(blob.type) || blob.size > IMG_INLINE_BYTES) return "";
    return await blobToDataUrlLite(blob);
  } catch {
    return "";
  }
}

// 把 root 里还是外链的图换成 dataURL；onDone(src, dataUrl) 用来同步替换存档里的字符串。
// 浏览器里没加载成功的图直接跳过，留着外链
async function inlineRemoteImages(root, onDone) {
  const imgs = Array.from(root.querySelectorAll("img")).filter((img) => {
    const raw = img.getAttribute("src") || "";
    return /^https?:/i.test(raw) && img.complete && img.naturalWidth > 0;
  });
  const uniq = [...new Set(imgs.map((img) => img.getAttribute("src")))].slice(0, IMG_INLINE_MAX);
  let total = 0;
  let changed = 0;
  await Promise.all(
    uniq.map(async (src) => {
      if (total > IMG_INLINE_TOTAL) return;
      const dataUrl = await imageToDataUrl(src);
      if (!dataUrl) return;
      total += dataUrl.length;
      changed += 1;
      if (onDone) onDone(src, dataUrl);
      imgs.forEach((img) => {
        if (img.getAttribute("src") === src) img.setAttribute("src", dataUrl);
      });
    })
  );
  return changed;
}

// 导出用：克隆出来的节点是离屏的，图不会真的加载，所以按 URL 直接抓，不依赖 complete
async function inlineForExport(root) {
  const urls = [
    ...new Set(
      Array.from(root.querySelectorAll("img"))
        .map((img) => img.getAttribute("src") || "")
        .filter((src) => /^https?:/i.test(src))
    ),
  ].slice(0, IMG_INLINE_MAX);
  const map = new Map();
  let total = 0;
  await Promise.all(
    urls.map(async (src) => {
      if (total > IMG_INLINE_TOTAL) return;
      const dataUrl = await imageToDataUrl(src);
      if (!dataUrl) return;
      total += dataUrl.length;
      map.set(src, dataUrl);
    })
  );
  if (map.size) {
    root.querySelectorAll("img").forEach((img) => {
      const src = img.getAttribute("src");
      if (src && map.has(src)) img.setAttribute("src", map.get(src));
    });
  }
  return map.size;
}

// 图都加载完（或出错）之后跑一次，把补上的图写回 payload
function scheduleArchiveInlining() {
  if (!state.payload || !payloadId) return;
  const run = async () => {
    const sheet = $("sheet");
    if (!sheet) return;
    const changed = await inlineRemoteImages(sheet, (src, dataUrl) => {
      // 存档里正文是字符串，按原 src 文本替换，导出与再次打开都能直接拿到内嵌图
      ["html", "mixedHtml"].forEach((key) => {
        const txt = state.payload[key];
        if (typeof txt === "string" && txt.includes(src)) {
          state.payload[key] = txt.split(src).join(dataUrl);
        }
      });
    });
    if (changed) {
      try {
        await chrome.storage.local.set({ [STORAGE_KEY]: state.payload });
      } catch {
        /* 存不下就只影响下次打开，当前预览不受影响 */
      }
    }
  };
  // 等图片就位：图多、图大时要给足时间，一次扫完就够
  clearTimeout(inlineTimer);
  inlineTimer = setTimeout(run, 15000);
}

/* ---------- 双语对照（左原文 / 右译文，逐段成对） ---------- */

// 整块不翻译：表格、图、代码这类没有逐句对照的意义，单列铺满一行
const BI_WIDE = new Set(["TABLE", "FIGURE", "IMG", "IFRAME", "VIDEO", "PRE", "HR"]);

const biCache = new Map(); // 段落键 → 译文：内存镜像，启动时从 storage 灌入
const biUsage = new Map(); // 段落键 → 最近使用时间，用于裁旧
const biFresh = new Set(); // 本轮真正发出去翻译过的段落键；不在里面的就是缓存命中

function biStatus(text, isError) {
  const el = $("translateStatus");
  if (!el) return;
  el.textContent = text || "";
  el.classList.toggle("is-error", Boolean(isError));
}

// 工具栏右下方的浮层提示：翻译中 / 已翻译 N 段
let toastTimer = 0;

function showToast(text, done) {
  const el = $("translateToast");
  if (!el) return;
  clearTimeout(toastTimer);
  $("translateToastText").textContent = text;
  el.classList.toggle("is-done", Boolean(done));
  el.hidden = false;
}

function hideToast(delay) {
  clearTimeout(toastTimer);
  if (!delay) {
    $("translateToast").hidden = true;
    return;
  }
  toastTimer = setTimeout(() => {
    $("translateToast").hidden = true;
  }, delay);
}

// 页面上本来就带着译文（浏览器翻译插件插入的中文）：直接把这段译文进缓存，
// 对照视图里就不用再打翻译 API，也不会把钱花在已经翻过的段落上。
let biPageKeys = new Set();
const biPlain = new Map(); // 页面自带译文的原文纯文本兜底，避免哈希口径不一致时漏配
const biPlainPage = new Set();

function seedPageTranslations(payload) {
  const list = (payload && payload.pageTranslations) || [];
  biPageKeys = new Set();
  biPlain.clear();
  biPlainPage.clear();
  if (!list.length) return;
  list.forEach((item) => {
    const src = String((item && item.src) || "").replace(/\s+/g, " ").trim();
    const dst = String((item && item.dst) || "").trim();
    if (!src || !dst) return;
    const key = biTextKey(src);
    biCache.set(key, dst);
    biUsage.set(key, Date.now());
    biPageKeys.add(key);
    biPlain.set(src, dst);
    biPlainPage.add(src);
  });
  persistBiCache();
}

function lookupBi(row) {
  if (row.pageText) return { key: biTextKey(row.text), text: row.pageText, page: true };
  const key = row.text ? biTextKey(row.text) : "";
  let text = key ? biCache.get(key) : "";
  let page = key ? biPageKeys.has(key) : false;
  if (!text && row.text) {
    text = biPlain.get(row.text) || "";
    if (text) page = biPlainPage.has(row.text);
  }
  return { key, text, page };
}

// 正文顶层块即「段」；每段取纯文本送翻，一样一段
// 只是脚注上标的节点（<sup>3,4</sup>）：既不该单独成段，也不该去改上一段的文本
// （文本一动，译文键就变，缓存命中不到，译文会变空白），所以只在展示层搬动
function isPureMark(node) {
  if (!node || !/^(SUP|SUB)$/.test(node.tagName || "")) return false;
  const text = (node.textContent || "").replace(/\s+/g, " ").trim();
  return Boolean(text) && text.length <= 24;
}

// 段首的上标（原文里它本该跟在上一段末尾，被前置译文 span 挤到了段首）
function leadingMark(root) {
  const block = root.firstElementChild;
  if (!block) return null;
  let node = block.firstChild;
  while (node) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (isPureMark(node)) return node;
      if (!String(node.textContent || "").trim()) {
        node = node.firstChild;
        continue;
      }
      return null;
    }
    if (String(node.textContent || "").trim()) return null;
    node = node.nextSibling;
  }
  return null;
}

function collectBiRows() {
  const rows = [];
  const walk = (node, quoteWrap) => {
    Array.from(node.children).forEach((child) => {
      // 表格、图、代码块：整块不切成句，单列铺满一行
      if (BI_WIDE.has(child.tagName)) {
        rows.push({ node: child, text: "", wide: true });
        return;
      }
      // 引文外层保留边框；内部段落仍按段落配对译文，避免整块文本和内层译文键不一致
      if (child.tagName === "BLOCKQUOTE") {
        walk(child, child);
        return;
      }
      // 只装文字的块就是一段（含 div 冒充的段落）
      if (!hasBlockChild(child)) {
        const text = (child.textContent || "").replace(/\s+/g, " ").trim();
        if (!text) return;
        // 只有脚注上标的块：不单独成段，挂成上一行的尾巴（展示层，不改上一段的译文键）
        if (isPureMark(child) && rows.length) {
          const last = rows[rows.length - 1];
          if (!last.wide) {
            last.tail = child;
            return;
          }
        }
        rows.push({ node: child, text, wide: false, quote: quoteWrap });
        return;
      }
      walk(child, quoteWrap);
    });
  };
  walk($("body"));
  return rows;
}

// 页面本身就把译文按段排在原文后面（微信、部分博客常见）：
// 这里按文档顺序把「相邻但语言不同」的两块配成一段，后一块直接当译文用，不必打翻译 API
function langOfText(text) {
  const t = String(text || "").replace(/\s+/g, "");
  const cjk = (t.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  const latin = (t.match(/[A-Za-z]/g) || []).length;
  if (cjk + latin < 6) return "";
  // 与正文语言判定同一口径：中文段落里夹几个英文术语不该被判成英文
  return latin / (cjk + latin) > 0.65 ? "en" : "zh";
}

// 图注、来源说明这类块：只有一种语言、没有对应译文，不能拿去配对，
// 否则会把「原文 → 译文」的节奏打断（“Fig. 1 涡虫”这种短句还会因为拉丁字母占比高被判成英文）
function isCaptionRow(row) {
  const node = row.node;
  if (!node || !node.tagName) return false;
  if (node.tagName === "FIGCAPTION") return true;
  if (node.closest && node.closest("figure, figcaption")) return true;
  const cls = typeof node.className === "string" ? node.className : "";
  if (/caption|fig|photo|credit|img/i.test(cls)) return true;
  const text = (row.text || "").trim();
  return text.length < 160 && /^(图|圖|插图|附圖|附图|Figure|Fig\.|Photo|Source|Credit|来源|图片来源)/i.test(text);
}

function collectNativePairRows() {
  const srcLang = state.lang === "zh" ? "zh" : "en";
  // 先按语言把相邻同文块并成一组：一段原文被拆成两块、或译文分了两段，都算同一组
  const groups = [];
  collectBiRows().forEach((row) => {
    if (row.wide) {
      groups.push({ wide: true, row });
      return;
    }
    if (isCaptionRow(row)) {
      groups.push({ isolated: true, row });
      return;
    }
    const lang = langOfText(row.text);
    const last = groups[groups.length - 1];
    if (!lang) {
      // 太短或看不出语言的块（“（完）”“Notes:”之类）跟着上一组走，别把整条配对链切断
      if (last && !last.wide && !last.isolated && last.lang) {
        last.rows.push(row);
        last.text += "\n" + row.text;
      } else {
        groups.push({ isolated: true, row });
      }
      return;
    }
    if (last && !last.wide && !last.isolated && last.lang === lang) {
      last.rows.push(row);
      last.text += "\n" + row.text;
      return;
    }
    groups.push({ lang, rows: [row], text: row.text, quote: row.quote });
  });

  const rows = [];
  const pushIsolated = (row) => {
    rows.push({ node: row.node, nodes: [row], text: row.text, wide: true });
  };
  for (let i = 0; i < groups.length; i += 1) {
    const g = groups[i];
    if (g.wide) {
      rows.push(g.row);
      continue;
    }
    if (g.isolated) {
      pushIsolated(g.row);
      continue;
    }
    // 图注这类不参与配对的块可以夹在中间：跳过去继续找译文，图注仍按原位置单列
    const skipped = [];
    let j = i + 1;
    while (j < groups.length && groups[j].isolated) {
      skipped.push(groups[j].row);
      j += 1;
    }
    const next = groups[j];
    // 配对方向固定成「原文语言 → 另一种语言」，避免页面顺序反过来时把中文当原文
    if (
      g.lang === srcLang &&
      next &&
      !next.wide &&
      !next.isolated &&
      next.lang &&
      next.lang !== g.lang
    ) {
      skipped.forEach(pushIsolated);
      rows.push({
        node: g.rows[0],
        nodes: g.rows,
        quote: g.quote,
        text: g.text,
        pageText: next.text,
        pageNodes: next.rows,
      });
      i = j;
    } else {
      rows.push({ node: g.rows[0], nodes: g.rows, quote: g.quote, text: g.text });
    }
  }
  return rows;
}

// 只在「探测判定成立、且页面没有抽取到内联译文」时走这套原生配对
function nativePairMode() {
  return Boolean(
    state.biProbe && state.biProbe.verdict && !(state.payload && state.payload.pageTranslations && state.payload.pageTranslations.length)
  );
}

// 段落级译文缓存：按段落文本发请求、按段落存，落盘到 chrome.storage.local。
// 只存译文，键是段落文本的双哈希，所以库里不出现任何原文。
const BI_CACHE_KEY = "ep:bi:cache";
const BI_CACHE_DEFAULT_MAX = 5000; // 上限由设置里的「缓存上限」控制

// 段落文本 → 缓存的键（长度 + 两个不同种子的 32 位哈希，撞车概率可忽略）
function biTextKey(text) {
  const t = String(text);
  let h1 = 5381;
  let h2 = 52711;
  for (let i = 0; i < t.length; i += 1) {
    const c = t.charCodeAt(i);
    h1 = ((h1 * 33) ^ c) >>> 0;
    h2 = ((h2 * 31) + c) >>> 0;
  }
  return t.length + ":" + h1.toString(36) + "." + h2.toString(36);
}

let biCacheTimer = 0;

function biCacheLimit() {
  const n = Number(state.settings && state.settings.biCacheMax);
  return Number.isFinite(n) && n > 0 ? n : BI_CACHE_DEFAULT_MAX;
}

function biCachePayload() {
  const payload = {};
  biCache.forEach((v, k) => {
    payload[k] = [v, biUsage.get(k) || 0];
  });
  return payload;
}

// 面板里显示「多少段 / 多少 MB」：按实际 JSON 的 UTF-8 字节数算
function refreshBiCacheSize() {
  const el = $("biCacheSize");
  if (!el) return;
  const json = JSON.stringify(biCachePayload());
  const bytes = new TextEncoder().encode(json).length;
  const mb = bytes / (1024 * 1024);
  el.textContent = t("cacheSize", [
    String(biCache.size),
    mb < 0.1 ? "<0.1" : mb.toFixed(2),
  ]);
}

async function loadBiCache() {
  try {
    const got = await chrome.storage.local.get(BI_CACHE_KEY);
    const rows = got[BI_CACHE_KEY] || {};
    Object.entries(rows).forEach(([k, v]) => {
      if (Array.isArray(v) && typeof v[0] === "string") biCache.set(k, v[0]);
    });
  } catch {
    /* 读不到就用内存缓存，不影响功能 */
  }
  refreshBiCacheSize();
}

function persistBiCache() {
  clearTimeout(biCacheTimer);
  biCacheTimer = setTimeout(() => {
    const limit = biCacheLimit();
    if (biCache.size > limit) {
      const keep = new Set(
        Array.from(biUsage.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, limit)
          .map(([k]) => k)
      );
      Array.from(biCache.keys()).forEach((k) => {
        if (!keep.has(k)) {
          biCache.delete(k);
          biUsage.delete(k);
        }
      });
    }
    chrome.storage.local.set({ [BI_CACHE_KEY]: biCachePayload() }).catch(() => {});
    refreshBiCacheSize();
  }, 500);
}

async function lookUpTranslations(texts) {
  const s = state.settings;
  const pending = [];
  const pendingTexts = [];
  texts.forEach((t) => {
    if (!t) return;
    const key = biTextKey(t);
    if (biCache.has(key) || biPlain.has(t)) {
      biUsage.set(key, Date.now()); // 记一次使用，裁旧时优先保留常用的
      return;
    }
    if (pendingTexts.indexOf(t) === -1) {
      pending.push(key);
      pendingTexts.push(t);
    }
  });
  if (!pendingTexts.length) return { error: null };

  let resp;
  try {
    resp = await chrome.runtime.sendMessage({
      type: "ep:translate",
      engine: s.engine === "baidu" ? "baidu" : "deepl",
      texts: pendingTexts,
      key: s.deeplKey,
      appid: s.baiduAppId,
      baiduKey: s.baiduKey,
      targetLang: s.targetLang || "ZH",
    });
  } catch (err) {
    return { error: t("biCommFailedPrefix") + String((err && err.message) || err) };
  }
  // 返回 undefined：后台还是旧版本（没重载扩展），消息没人接
  if (resp === undefined) {
    return { error: t("biNoBackground") };
  }
  if (!resp.ok) return { error: resp.error || t("biFailed") };

  pending.forEach((key, i) => {
    const value = (resp.translations && resp.translations[i]) || "";
    if (!value) return;
    biCache.set(key, value);
    biUsage.set(key, Date.now());
    biFresh.add(key);
  });
  persistBiCache();
  return { error: null };
}

// 译文段落右上角的标签：缓存命中（绿）／译文已更新（蓝）／原文改过待译（红）
let biPending = 0; // 待译段落数，决定「翻译」按钮是否可点

function biBadge(tgt, kind) {
  const badge = document.createElement("span");
  badge.className = "ep-bi__badge ep-bi__badge--" + kind;
  badge.textContent =
    kind === "todo"
      ? t("badgeTodo")
      : kind === "done"
        ? t("badgeDone")
        : kind === "page"
          ? t("badgePage")
          : t("badgeCache");
  // 悬停说明这个标签的含义：Page 表示译文原封不动来自网页本身
  if (kind === "page") {
    badge.title = t("badgePageTitle");
    badge.setAttribute("aria-label", t("badgePageTitle"));
  }
  tgt.appendChild(badge);
}

let biResizer = null;

function ensureBiResizer() {
  const box = $("bilingual");
  if (!biResizer) {
    biResizer = document.createElement("div");
    biResizer.id = "biResizer";
    biResizer.className = "ep-bi-resizer";
    biResizer.addEventListener("pointerdown", onBiResizerDown);
  }
  if (biResizer.parentElement !== box) box.appendChild(biResizer);
  return biResizer;
}

function onBiResizerDown(e) {
  if (e.button !== 0) return;
  e.preventDefault();
  const box = $("bilingual");
  const rect = box.getBoundingClientRect();
  biResizer.classList.add("is-dragging");
  const move = (ev) => {
    const ratio = ((ev.clientX - rect.left) / rect.width) * 100;
    const split = Math.round(Math.min(70, Math.max(35, ratio)));
    update({ biSplit: split });
  };
  const up = () => {
    biResizer.classList.remove("is-dragging");
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

// 块首块尾的 <br> 只是原网页排版留下的换行，留着会让原文凭空多出一行、
// 与译文错位；块中间的 <br> 是作者主动换行，不动
function trimBrEdges(el) {
  for (const side of ["first", "last"]) {
    let node = side === "first" ? el.firstChild : el.lastChild;
    while (node) {
      if (node.nodeType === 1 && node.tagName === "BR") {
        const next = side === "first" ? node.nextSibling : node.previousSibling;
        node.remove();
        node = next;
        continue;
      }
      if (node.nodeType === 3 && !node.nodeValue.trim()) {
        const next = side === "first" ? node.nextSibling : node.previousSibling;
        if (next && next.nodeType === 1 && next.tagName === "BR") {
          node = next;
          continue;
        }
      }
      break;
    }
  }
  return el;
}

function sourceClone(row) {
  // 一组可能有多个原始块（同语言的相邻段），一起搬进左栏
  const nodes = row.nodes && row.nodes.length ? row.nodes : [row];
  const build = (item) => trimBrEdges(item.node.cloneNode(true));
  if (nodes.length > 1) {
    const wrap = document.createElement(row.quote ? "blockquote" : "div");
    wrap.className = "ep-bi__srcGroup";
    nodes.forEach((item) => wrap.appendChild(build(item)));
    wrap.__epRow = row;
    return wrap;
  }
  const clone = build(nodes[0]);
  clone.__epRow = row;
  if (row.quote && row.quote !== row.node) {
    const q = row.quote.cloneNode(false);
    q.appendChild(clone);
    return q;
  }
  return clone;
}

// 译文来自页面的多段时，按段拆开显示，而不是挤成一大坨
function fillBiTarget(tgt, row, text) {
  const nodes = row.pageNodes || [];
  if (nodes.length > 1) {
    nodes.forEach((item) => {
      const p = document.createElement("div");
      p.className = "ep-bi__para";
      p.textContent = item.text;
      tgt.appendChild(p);
    });
    return;
  }
  tgt.textContent = text;
}

// 对照行由 flex 容器排布，行与行之间的外边距不会像普通段落那样合并；
// 所以把每个原文块自己的段前段后挪到整行上：行距 = max(上一行的段后, 本行的段前)，
// 与网页里相邻块的自然表现一致，标题那种「上下各 32px」也不会算成 64
function takeRowSpacing(line, row, srcCol, carry) {
  // 间距必须量「原文块」本身：克隆进 ep-bi__src 之后，.ep-bi__src > :first-child
  // 的 margin-top:0 规则已经生效，再量克隆只会得到 0，导致整篇对照行都没有段间距
  const nodes = (row.nodes && row.nodes.length ? row.nodes : [row]).map((item) => item.node);
  let mt = 0;
  let mb = 0;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (first && first.nodeType === Node.ELEMENT_NODE) {
    mt = parseFloat(getComputedStyle(first).marginTop) || 0;
  }
  if (last && last.nodeType === Node.ELEMENT_NODE) {
    mb = parseFloat(getComputedStyle(last).marginBottom) || 0;
  }
  // 克隆自身不要再带间距：格子首块的段前、末块的段后清掉，由行间距统一给
  const group = srcCol.querySelector(".ep-bi__srcGroup");
  const blocks = Array.from((group || srcCol).children);
  if (blocks.length) {
    blocks[0].style.marginTop = "0px";
    blocks[blocks.length - 1].style.marginBottom = "0px";
  }
  line.style.marginTop = Math.max(carry, mt) + "px";
  return mb;
}

function targetTag(row) {
  if (row.quote) return "blockquote";
  return "div";
}

function buildBilingual(rows) {
  const box = $("bilingual");
  box.innerHTML = "";
  ensureBiResizer();
  biPending = 0;
  let carry = 0;
  let prevSrc = null;
  rows.forEach((row) => {
    const line = document.createElement("div");
    line.className = "ep-bi__row" + (row.wide ? " is-wide" : "");

    const src = document.createElement("div");
    src.className = "ep-bi__col ep-bi__src";
    const clone = sourceClone(row);
    src.appendChild(clone);
    // 段首的脚注上标其实是上一段句尾的：只把标记搬到上一格末尾，文本与译文键都不动
    const lead = leadingMark(src);
    if (lead && prevSrc) prevSrc.appendChild(lead);
    // 单独的脚注上标块同样挂到本段末尾
    if (row.tail) src.appendChild(trimBrEdges(row.tail.cloneNode(true)));
    line.appendChild(src);

    if (!row.wide) {
      const { key, text, page } = lookupBi(row);
      // 译文格统一是容器 div，内容放在里面的 .ep-bi__text 里：
      // 这样「译文格的对齐规则」和「引文/标题自己的排版规则」不会挤在同一个元素上抢权重
      const heading = isHead(row.node);
      const tgt = document.createElement("div");
      tgt.className = "ep-bi__col ep-bi__tgt" + (heading ? " is-head" : "");
      // 译文格是纯容器，自己不带标题角色，靠 data-rank 让 CSS 把原文的标题排印照搬
      if (heading) tgt.setAttribute("data-rank", String(headLevel(row.node) || 1));
      const inner = document.createElement(targetTag(row));
      inner.className = "ep-bi__text";
      tgt.appendChild(inner);
      if (text) {
        fillBiTarget(inner, row, text);
        // 页面自带译文优先标注，其次是本次刚翻出来的、再是缓存命中
        biBadge(
          tgt,
          page ? "page" : biFresh.has(key) ? "done" : "cache"
        );
      } else {
        // 没有译文：原文是刚改过（或从未翻过）的段落，等点「翻译」
        tgt.classList.add("ep-bi__tgt--none");
        biPending += 1;
        biBadge(tgt, "todo");
      }
      line.appendChild(tgt);
    }
    box.appendChild(line);
    carry = takeRowSpacing(line, row, src, carry);
    prevSrc = src;
  });
  box.hidden = false;
  syncBiButton();
  // 重排后新克隆丢了 contenteditable，编辑态下要重新挂上
  if (editing) setEditing(true);
}

// 手机隐含串行翻译：原文段落在上，译文段落紧跟在下，不做左右两栏
function buildSerial(rows) {
  const box = $("serial");
  box.innerHTML = "";
  biPending = 0;
  let carry = 0;
  rows.forEach((row) => {
    const line = document.createElement("div");
    line.className = "ep-bi__row is-serial" + (row.wide ? " is-wide" : "");

    const src = document.createElement("div");
    src.className = "ep-bi__col ep-bi__src";
    const clone = sourceClone(row);
    src.appendChild(clone);
    // 单独的脚注上标块挂到本段末尾（同对照视图）
    if (row.tail) src.appendChild(trimBrEdges(row.tail.cloneNode(true)));
    line.appendChild(src);

    if (!row.wide) {
      const { key, text, page } = lookupBi(row);
      const heading = isHead(row.node);
      const tgt = document.createElement(targetTag(row));
      tgt.className = "ep-bi__col ep-bi__tgt" + (heading ? " is-head" : "");
      if (heading) tgt.setAttribute("data-rank", String(headLevel(row.node) || 1));
      if (text) {
        fillBiTarget(tgt, row, text);
        biBadge(
          tgt,
          page ? "page" : biFresh.has(key) ? "done" : "cache"
        );
      } else {
        tgt.classList.add("ep-bi__tgt--none");
        biPending += 1;
        biBadge(tgt, "todo");
      }
      line.appendChild(tgt);
    }
    box.appendChild(line);
    carry = takeRowSpacing(line, row, src, carry);
  });
  box.hidden = false;
  syncBiButton();
}

// 有未译段落才让「翻译」可点；对照未显示时工具栏按钮仍作为入口
function syncBiButton() {
  const active = biActive() || serialActive();
  const pending = biPending > 0;
  const allowed = biAllowed();
  const hasMix = hasMixed();
  $("translateBtn").disabled = !allowed || !pending;
  $("biBtn").disabled = !allowed || (active && !pending);
  $("mixBtn").hidden = !hasMix;
  $("mixSep").hidden = !hasMix;
  $("origMixSep").hidden = !hasMix;
  // 当前处在哪个视图，就把对应那块点亮（原文不再靠置灰表示当前态，置灰会淡得看不见）
  $("origBtn").classList.toggle("is-on", state.view === "source");
  $("mixBtn").classList.toggle("is-on", state.view === "mixed");
  $("biBtn").classList.toggle("is-on", biActive() || serialActive());
  syncTitleTrans(); // 标题译文只跟翻译视图一起出现/隐藏
  syncExcerptTrans();
}

// 译文是否已经就绪：记住上次成功翻译时的原文指纹，内容没变就不再打 API
let biDone = false;
let biSig = "";

// 原文指纹：段落文本拼起来的长度 + 简易 32 位哈希，够分辨「同一篇」和「换了一篇」
function biSignatureOf(rows) {
  const joined = rows.map((row) => row.text).join("\u0001");
  let h = 5381;
  for (let i = 0; i < joined.length; i += 1) h = ((h * 33) ^ joined.charCodeAt(i)) >>> 0;
  return joined.length + ":" + h.toString(36);
}

// 页面自带逐段译文时，即使正文被识别成中文，也允许打开对照/串行查看
function hasPageTranslations() {
  return Boolean(
    state.payload && state.payload.pageTranslations && state.payload.pageTranslations.length
  );
}

// 正文已经是目标语言时翻译没有意义：把入口按钮禁掉，避免误点白烧额度
function biAllowed() {
  if (hasPageTranslations()) return true; // 页面自带译文：与正文语言、目标语言都无关
  const target = state.settings && state.settings.targetLang === "EN" ? "en" : "zh";
  return !state.lang || state.lang !== target;
}

async function refreshBilingual(opts = {}) {
  const s = state.settings;
  if (!biAllowed()) {
    const box = $("bilingual");
    box.hidden = true;
    $("serial").hidden = true;
    box.innerHTML = "";
    state.biShown = false;
    if (state.view === "bi" || state.view === "serial") state.view = "source";
    biStatus(t("biNoNeed"));
    hideToast();
    syncBiButton();
    applySettings();
    return;
  }
  if (!biActive() && !serialActive()) {
    const box = $("bilingual");
    box.hidden = true;
    $("serial").hidden = true;
    box.innerHTML = "";
    biStatus("");
    hideToast();
    syncBiButton();
    applySettings();
    return;
  }

  const native = nativePairMode();
  const rows = native ? collectNativePairRows() : collectBiRows();
  const renderRows = biActive() ? buildBilingual : buildSerial;
  const sig = biSignatureOf(rows);
  biFresh.clear();

  const texts = rows.filter((row) => !row.wide).map((row) => row.text);
  const hit = texts.filter((t) => biCache.has(biTextKey(t)) || biPlain.has(t)).length;
  // 本篇一段译文都没有（首次进来）：自动翻一次，不必先点按钮
  // 页面自带译文时不自动发请求：没配上的段落等用户点「翻译」，别替人烧额度
  // 原生配对的段落译文就取自页面，同样不自动发请求
  const initial = !biDone && hit === 0 && biPageKeys.size === 0 && !native;
  const wantSend = Boolean(opts.send) || initial;

  if (!wantSend) {
    // 只渲染缓存命中的段落，改过的段落留「更改」红标，等点「翻译」
    biStatus("");
    renderRows(rows);
    applySettings();
    return;
  }

  // 没配翻译引擎是可预期的状态（用户自己还没填 Key），不算失败：
  // 只把对照层按缓存渲染出来、状态行提示一句，不写控制台、不弹错误
  if (!engineReady(s)) {
    biStatus(engineMissingText(s));
    renderRows(rows);
    applySettings();
    return;
  }

  let error = null;
  {
    const miss = texts.length - hit;
    biStatus(t("biTranslating"));
    showToast(miss > 0 ? t("biTranslatingN", [String(miss)]) : t("biTranslating"));
    const res = await lookUpTranslations(texts);
    error = res.error;
    if (!error) {
      biDone = true;
      biSig = sig;
      showToast(miss > 0 ? t("biTranslatedN", [String(miss)]) : t("biUpToDate"), true);
      hideToast(1800);
    }
  }

  if (error) {
    // 失败时保留对照层（左原文右空位），只在状态行写清楚原因：
    // 之前直接把整层收掉，看起来像「切回了原文」，反而看不出是翻译失败
    hideToast();
    biStatus(t("biFailedPrefix") + error, true);
    console.warn("[Element Print] 翻译未成功：", error);
    renderRows(rows);
    applySettings();
    return;
  }

  biStatus("");
  renderRows(rows);
  applySettings();
}

/* ---------- 交互 ---------- */

function update(patch) {
  // 动过段前段后，标题的段前段后也跟着正文一起变
  if ("paraBefore" in patch || "paraAfter" in patch) patch.headGapMode = "body";
  // 面板上「小标题」只有一个字号，h1/h2 的层级差按当前比例自动派生：
  // 网页给过 h2 就叫用网页的 h2/h1 比，没有就 0.9
  if ("h1Size" in patch) {
    const cur = state.settings;
    const ratio =
      Number(cur.h1Size) > 0 && Number(cur.h2Size) > 0
        ? Number(cur.h2Size) / Number(cur.h1Size)
        : 0.9;
    patch.h2Size = Math.round(Number(patch.h1Size) * ratio * 2) / 2;
  }
  state.settings = { ...state.settings, ...patch };
  rememberCurrentProfile();
  syncControls();
  applySettings();
  saveSettings(state.settings, state.profiles);
}

// 英文期刊体例：段落不缩进，靠段后留白分隔；中文仍是两字符缩进、段间不留白
function langFitPreset(preset, lang) {
  if (preset.theme !== "academic" || lang !== "en") return preset;
  const fontPx = preset.fontSize * 4 / 3; // pt → px（96dpi）
  return {
    ...preset,
    indent: 0,
    paraAfter: Math.round(fontPx * 0.55),
    titleFont: "auto",
  };
}

// 英文界面没有中文字体可选：套用时把中文专属字体换成拉丁兜底，避免被判成「已修改」
function localeFitFonts(fit) {
  if (!IS_EN_UI) return fit;
  const out = { ...fit };
  if (!fontKeyVisible(out.bodyFont)) out.bodyFont = "times";
  if (out.titleFont !== "inherit" && !fontKeyVisible(out.titleFont)) out.titleFont = "inherit";
  return out;
}

function getBaseline() {
  const s = state.settings;
  if (isMobile(s)) {
    return localeFitFonts({ ...DEFAULT_SETTINGS, ...MOBILE_DEFAULTS });
  }
  const preset = langFitPreset(THEME_PRESETS[s.theme || "paper"], state.lang) || {};
  const baseline = localeFitFonts({ ...DEFAULT_SETTINGS, ...preset });
  if (isEreader(s)) Object.assign(baseline, EREADER_DEFAULTS);
  // 原版用「跟随网页」时，字号/行距/段前段后 的基准就是网页值，重置后不该再标成已修改
  if ((s.theme || "paper") === "paper" && s.bodyFont === "page") {
    const vals = pageLayoutValues();
    if (vals) Object.assign(baseline, vals);
  }
  return baseline;
}

// 「重置版式」只在当前组合参数偏离该组合默认值时可点
function syncResetBtn() {
  const s = state.settings;
  const btn = $("resetBtn");
  if (!btn) return;

  const baseline = getBaseline();
  const colForced = biActive() || serialActive() || isMobile(s);
  const diffKeys = LAYOUT_KEYS.filter((key) => {
    if (key === "columns" && colForced) return false;
    return !settingsEqual(key, s, baseline);
  });
  const dirty = diffKeys.length > 0;
  if (dirty) console.debug("[ElementPrint] 重置版式可用的差异项", diffKeys.map((k) => [k, s[k], baseline[k]]));
  const formatLabel = isEreader(s)
    ? t("ereader")
    : isMobile(s)
      ? t("mobile")
      : t("a4Paper");
  const themeName = themeLabel(baseline.theme || s.theme || "paper");
  btn.disabled = !dirty;
  btn.title = dirty
    ? t("resetTitleActive", [themeName, formatLabel])
    : t("resetTitleFlat", [themeName, formatLabel]);
}

function themeLabel(theme) {
  return theme === "academic"
    ? t("academic")
    : theme === "gov"
      ? t("gov")
      : t("paper");
}

// 只记用户真正改过的项：和「套装默认值 + 本页网页值」比，没动过的项不写进档案，
// 这样下一页照样跟随新网页的字体、字号、间距
function rememberCurrentProfile() {
  const key = profileKey(state.settings.theme, state.settings.pageFormat);
  // 原版跟随网页时，基准要含本页网页值；取不到网页版式（payload 没到 / 该页没有样式样本）时
  // 基准退化成套装默认值，会把整份排版都算成「用户改过」写回档案，进而让每页的重置按钮常亮
  if ((state.settings.theme || "paper") === "paper" && state.settings.bodyFont === "page") {
    if (!state.payload || !pageLayoutValues()) return;
  }
  const baseline = getBaseline();
  const layout = pickLayout(state.settings);
  const diff = {};
  Object.keys(layout).forEach((k) => {
    if (!settingsEqual(k, state.settings, baseline)) diff[k] = layout[k];
  });
  state.profiles[key] = diff;
}

// 原版跟随网页的字号与段落节奏：把抽取时记下的网页值换算成设置项（含夹取范围）。
// 切版式/重置时写进设置；判「已修改」时也以它为准，否则重置后会立刻被标成已修改
function pageLayoutValues() {
  const pf = (state.payload && state.payload.pageFont) || {};
  if (!pf.body && !pf.title) return null;
  const clamp = (v, min, max) => Math.min(max, Math.max(min, Math.round(v * 10) / 10));
  const out = {};
  const body = pf.body || {};
  if (body.sizePt) out.fontSize = clamp(body.sizePt, 8, 18);
  if (body.lineRatio) {
    out.lineHeightMode = "ratio";
    out.lineHeight = clamp(body.lineRatio, 1, 2.4);
    // 固定磅值档的基准也换算好，切换到固定行距后同样不算「已修改」
    const fs = Number(out.fontSize) || clamp(body.sizePt || 12, 8, 18);
    out.lineHeightFixed = Math.min(40, Math.max(10, Math.round(out.lineHeight * fs * 2) / 2));
  }
  if (Number.isFinite(body.paraBefore)) out.paraBefore = clamp(body.paraBefore, 0, 40);
  if (Number.isFinite(body.paraAfter)) out.paraAfter = clamp(body.paraAfter, 0, 48);
  if (Number.isFinite(body.weight)) out.bodyWeight = weightKeyOf(body.weight);

  // 大标题
  const title = pf.title || {};
  if (title.sizePt) out.titleSize = clamp(title.sizePt, 12, 64);
  if (Number.isFinite(title.lineRatio)) {
    out.titleLineMode = "ratio";
    out.titleLine = clamp(title.lineRatio, 1, 2.4);
    out.titleLineFixed = Math.min(60, Math.max(10, Math.round((Number(out.titleSize) || 22) * out.titleLine * 2) / 2));
  }
  if (Number.isFinite(title.paraBefore)) out.titleMt = clamp(title.paraBefore, 0, 24);
  if (Number.isFinite(title.paraAfter)) out.titleMb = clamp(title.paraAfter, 0, 24);
  if (Number.isFinite(title.weight)) out.titleWeight = weightKeyOf(title.weight);

  // 第一级段落标题：正文里最低的那一级标签（h1 常被刊头或文章标题占掉，不能写死取 h1）
  const base = payloadHeadBase();
  const head1 = (pf.heads && pf.heads["h" + Math.min(6, base)]) || {};
  if (head1.sizePt) out.h1Size = clamp(head1.sizePt, 8, 48);
  if (Number.isFinite(head1.lineRatio)) {
    out.h1LineMode = "ratio";
    out.h1Line = clamp(head1.lineRatio, 1, 2.4);
    out.h1LineFixed = Math.min(60, Math.max(10, Math.round((Number(out.h1Size) || 16) * out.h1Line * 2) / 2));
  }
  if (Number.isFinite(head1.paraBefore)) out.h1Mt = clamp(head1.paraBefore, 0, 24);
  if (Number.isFinite(head1.paraAfter)) out.h1Mb = clamp(head1.paraAfter, 0, 24);
  if (Number.isFinite(head1.weight)) out.h1Weight = weightKeyOf(head1.weight);
  // 第二级（如果有）用网页实测字号；没有就保持 0（跟随第一级的 0.9 倍）
  const head2 = (pf.heads && pf.heads["h" + Math.min(6, base + 1)]) || {};
  if (head2.sizePt) out.h2Size = clamp(head2.sizePt, 8, 48);
  return out;
}

// 网页算出来的字重数值映射到面板的四档
function weightKeyOf(px) {
  if (px >= 650) return "bold";
  if (px >= 550) return "semibold";
  if (px >= 450) return "medium";
  return "normal";
}

function loadThemeProfile(theme, pageFormat, reset = false) {
  const isMob = pageFormat === "mobile";
  const preset = isMob
    ? {}
    : langFitPreset(THEME_PRESETS[theme], state.lang) || {};
  const saved = reset ? {} : state.profiles[profileKey(theme, pageFormat)] || {};
  if (isMob) {
    const mobileBase = { ...DEFAULT_SETTINGS, ...MOBILE_DEFAULTS };
    state.settings = { ...mobileBase, ...pickShared(state.settings), ...saved, theme, pageFormat };
    state.settings.columns = 1;
    if (reset) state.settings.headGapMode = "page";
    return true;
  }
  // 起点永远是「套装默认值 + 本页网页值」，再叠加用户改过的项（saved 只存改动项）：
  // 没改过 → 完全跟随新网页；改过某几项 → 只记那几项
  state.settings = { ...DEFAULT_SETTINGS, ...preset, ...pickShared(state.settings), theme, pageFormat };
  if (pageFormat === "ereader" && Object.keys(saved).length === 0) {
    Object.assign(state.settings, EREADER_DEFAULTS);
  }
  if (theme === "paper" && state.settings.bodyFont === "page") {
    const vals = pageLayoutValues();
    if (vals) Object.assign(state.settings, vals);
  }
  // 重置后标题的段前段后回到网页取值（而不是继续跟着正文）
  state.settings.headGapMode = "page";
  Object.assign(state.settings, saved);
  return true;
}

// 切版式：整套参数按该版式的推荐值或已保存的组合档案加载，之后仍可单项微调
function switchTheme(theme, reset = false) {
  if (!reset) rememberCurrentProfile();
  if (!loadThemeProfile(theme, state.settings.pageFormat, reset)) return;
  if (reset) {
    const key = profileKey(theme, state.settings.pageFormat);
    delete state.profiles[key];
    forgetProfile(key); // 落盘时会与存储里的旧档案合并，得显式记下删除
  }
  syncControls();
  applySettings();
  saveSettings(state.settings, state.profiles);
}

function initRangeSteppers() {
  document.querySelectorAll('input[type="range"]').forEach((input) => {
    if (input.closest(".ep-slider")) return;
    const wrap = document.createElement("div");
    wrap.className = "ep-slider";
    input.parentNode.insertBefore(wrap, input);

    const minus = document.createElement("button");
    minus.type = "button";
    minus.className = "ep-slider__btn";
    minus.textContent = "−";
    minus.title = t("decrease");
    minus.setAttribute("aria-label", t("decrease"));

    const plus = document.createElement("button");
    plus.type = "button";
    plus.className = "ep-slider__btn";
    plus.textContent = "+";
    plus.title = t("increase");
    plus.setAttribute("aria-label", t("increase"));

    wrap.append(minus, input, plus);

    const stepInput = (dir) => {
      // 量程与步长要在按下时现读：行距滑块会在倍数/固定磅值之间换量程
      const step = Number(input.step) || 1;
      const min = Number(input.min);
      const max = Number(input.max);
      const cur = Number(input.value);
      // 先按量程夹一次当前值，避免残留旧值导致 next 反而落回最小值
      const base = Math.min(max, Math.max(min, Number.isFinite(cur) ? cur : min));
      let next = Number((base + dir * step).toFixed(2));
      next = Math.min(max, Math.max(min, next));
      if (Number.isFinite(cur) && next === cur) return;
      input.value = String(next);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    minus.addEventListener("click", () => stepInput(-1));
    plus.addEventListener("click", () => stepInput(1));
  });
  syncRangeSteppers();
}

function syncRangeSteppers() {
  document.querySelectorAll(".ep-slider").forEach((wrap) => {
    const input = wrap.querySelector('input[type="range"]');
    if (!input) return;
    const [minus, plus] = wrap.querySelectorAll(".ep-slider__btn");
    const cur = Number(input.value);
    if (minus) minus.disabled = cur <= Number(input.min);
    if (plus) plus.disabled = cur >= Number(input.max);
  });
}

function bindControls() {
  initRangeSteppers();
  showTypePane("title");
  $("segTheme").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-value]");
    if (!btn || $("segTheme").classList.contains("is-disabled")) return;
    switchTheme(btn.dataset.value);
  });
  $("segColumns").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-value]");
    if (!btn || $("segColumns").classList.contains("is-disabled")) return;
    const cols = Number(btn.dataset.value);
    update({ columns: cols, spanHead: cols === 2 ? Boolean(state.settings.spanHead) : false });
  });
  $("segPageFormat").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-value]");
    if (!btn) return;
    const pageFormat = btn.dataset.value;
    if (pageFormat === state.settings.pageFormat) return;
    rememberCurrentProfile();
    loadThemeProfile(state.settings.theme, pageFormat);
    // 翻译视图随输出对象自动切换形式：手机串行，A4/电纸书左右对照
    if (biActive() || serialActive()) {
      state.view = pageFormat === "mobile" ? "serial" : "bi";
      persistView();
      refreshBilingual();
    }
    syncControls();
    applySettings();
    saveSettings(state.settings, state.profiles);
    flushSettings(); // 页面格式选择立刻落盘，不等防抖，避免关窗后丢失
  });
  $("segImgSize").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-value]");
    if (!btn) return;
    update({ imgSize: btn.dataset.value });
  });

  // 行距：三套控件同一套换算规则（倍数 ⇄ 固定磅值）
  [
    { segId: "segLineMode", rangeId: "lineHeight", modeKey: "lineHeightMode", ratioKey: "lineHeight", fixedKey: "lineHeightFixed", sizeKey: "fontSize" },
    { segId: "segTitleLineMode", rangeId: "titleLine", modeKey: "titleLineMode", ratioKey: "titleLine", fixedKey: "titleLineFixed", sizeKey: "titleSize" },
    { segId: "segH1LineMode", rangeId: "h1Line", modeKey: "h1LineMode", ratioKey: "h1Line", fixedKey: "h1LineFixed", sizeKey: "h1Size" },
  ].forEach((cfg) => bindLineControl(cfg));

  $("fontSize").addEventListener("input", (e) => update({ fontSize: Number(e.target.value) }));
  $("bodyFont").addEventListener("change", (e) => update({ bodyFont: e.target.value }));
  $("segBodyWeight").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-value]");
    if (!btn) return;
    update({ bodyWeight: btn.dataset.value });
  });
  $("titleFont").addEventListener("change", (e) => update({ titleFont: e.target.value }));
  $("h1Font").addEventListener("change", (e) => update({ h1Font: e.target.value }));
  $("segTitleWeight").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-value]");
    if (!btn) return;
    update({ titleWeight: btn.dataset.value });
  });
  $("segH1Weight").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-value]");
    if (!btn) return;
    update({ h1Weight: btn.dataset.value });
  });
  $("titleSize").addEventListener("input", (e) => update({ titleSize: Number(e.target.value) }));
  $("h1Size").addEventListener("input", (e) => update({ h1Size: Number(e.target.value) }));
  ["titleMt", "titleMb", "h1Mt", "h1Mb"].forEach((key) => {
    $(key).addEventListener("input", (e) => update({ [key]: Number(e.target.value) }));
  });
  // 文字排版三页签
  $("segTypeTab").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-value]");
    if (!btn) return;
    showTypePane(btn.dataset.value);
  });
  $("paraBefore").addEventListener("input", (e) => update({ paraBefore: Number(e.target.value) }));
  $("paraAfter").addEventListener("input", (e) => update({ paraAfter: Number(e.target.value) }));
  $("indent").addEventListener("input", (e) => update({ indent: Number(e.target.value) }));

  $("segMarginPreset").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-value]");
    if (!btn) return;
    const preset = MARGIN_PRESETS[btn.dataset.value];
    if (preset) update({ ...preset });
  });

  ["marginTop", "marginRight", "marginBottom", "marginLeft"].forEach((key) => {
    $(key).addEventListener("input", (e) => update({ [key]: Number(e.target.value) }));
  });

  $("showUrl").addEventListener("change", (e) => update({ showUrl: e.target.checked }));
  $("showTime").addEventListener("change", (e) => update({ showTime: e.target.checked }));
  $("showExcerpt").addEventListener("change", (e) => update({ showExcerpt: e.target.checked }));
  $("spanHead").addEventListener("change", (e) => update({ spanHead: e.target.checked }));
  $("allowBreak").addEventListener("change", (e) => update({ allowBreak: e.target.checked }));
  $("showHeader").addEventListener("change", (e) => update({ showHeader: e.target.checked }));
  $("showFooter").addEventListener("change", (e) => update({ showFooter: e.target.checked }));
  $("showQuote").addEventListener("change", (e) => update({ showQuote: e.target.checked }));
  $("inkBlack").addEventListener("change", (e) => update({ inkBlack: e.target.checked }));
  $("hideBiBadge").addEventListener("change", (e) => update({ hideBiBadge: e.target.checked }));
  $("closeAfterPrint").addEventListener("change", (e) => update({ closeAfterPrint: e.target.checked }));
  $("readAutoFullscreen").addEventListener("change", (e) => update({ readAutoFullscreen: e.target.checked }));

  // 双语对照：开时先退出编辑/删减（改的是原文 #body，对照层只是只读副本）
  $("bilingualOn").addEventListener("change", (e) => {
    if (e.target.checked) {
      setEditing(false);
      setTrimming(false);
      state.view = "bi";
    } else {
      state.biShown = false; // 关掉开关时，顺手把「翻译」临时开出的视图也收掉
      state.view = "source";
    }
    update({ bilingual: e.target.checked });
    refreshBilingual();
  });
  $("deeplKey").addEventListener("input", (e) => update({ deeplKey: e.target.value }));
  // 双语提示条：确认就走既有的对照开关，忽略则本次提取内不再打扰
  $("biHintGo").addEventListener("click", () => {
    $("bilingualOn").checked = true;
    $("bilingualOn").dispatchEvent(new Event("change"));
  });
  $("biHintOff").addEventListener("click", () => {
    biHintDismissed = true;
    syncBiHint();
  });
  // 站点记忆：改用整页提取 / 忘记本站
  $("memUseAuto").addEventListener("click", async () => {
    const src = state.payload && state.payload.sourceUrl;
    if (src) {
      await chrome.runtime.sendMessage({ type: "ep:reExtractAuto", sourceUrl: src }).catch(() => {});
    }
    $("memHint").hidden = true;
  });
  $("memForget").addEventListener("click", async () => {
    const mem = state.payload && state.payload.siteMemory;
    const api = globalThis.ElementPrintSiteMemory;
    if (mem && mem.key && api) await api.forget(mem.key).catch(() => {});
    $("memHint").hidden = true;
  });
  $("baiduAppId").addEventListener("input", (e) => update({ baiduAppId: e.target.value }));
  $("baiduKey").addEventListener("input", (e) => update({ baiduKey: e.target.value }));
  $("biEngine").addEventListener("change", (e) => {
    update({ engine: e.target.value === "baidu" ? "baidu" : "deepl" });
    // 换引擎等于换一门翻译：把「已翻过」的记号清掉，下次进来会重新尝试
    biDone = false;
    biSig = "";
    syncBiCreds();
    if (biActive() || serialActive()) refreshBilingual();
  });
  $("biTargetLang").addEventListener("change", (e) => {
    update({ targetLang: e.target.value === "ZH" ? "ZH" : "EN", targetLangManual: true });
    biDone = false;
    biSig = "";
    if (biActive() || serialActive()) refreshBilingual({ send: true });
  });

  // 高级区折叠
  $("advToggle").addEventListener("click", () => {
    const open = $("advToggle").getAttribute("aria-expanded") === "true";
    $("advToggle").setAttribute("aria-expanded", open ? "false" : "true");
    $("advBody").hidden = open;
  });
  $("translateBtn").addEventListener("click", () => {
    if (!biAllowed()) return; // 中文正文：按钮虽已置灰，再兜一层
    // 只翻「更改」标着的段落，其余用缓存
    refreshBilingual({ send: true });
  });
  $("biSplit").addEventListener("input", (e) => update({ biSplit: Number(e.target.value) }));
  $("biCacheMax").addEventListener("change", (e) => {
    update({ biCacheMax: Number(e.target.value) });
    persistBiCache(); // 改小上限就立刻裁一次，并把新大小显示出来
  });

  // 工具栏「翻译」：单次行为，只让这一个窗口显示对照，不去动「自动翻译」开关
  $("biBtn").addEventListener("click", () => {
    if (!biAllowed()) return;
    if (!engineReady(state.settings) && !hasPageTranslations()) {
      flashHint(engineMissingText(state.settings));
      return;
    }
    if (!biActive() && !serialActive()) {
      setEditing(false);
      setTrimming(false);
      state.biShown = true;
      // 手机隐含串行翻译；A4/电纸书走左右对照
      state.view = isMobile(state.settings) ? "serial" : "bi";
      persistView();
      refreshBilingual(); // 首次自动翻；之后按缓存渲染，改过的段落标红
      return;
    }
    refreshBilingual({ send: true }); // 已在翻译视图里：只补「更改」的段落
  });

  // 「混排」：还原抽取时保留的原始中英交错快照
  $("mixBtn").addEventListener("click", () => {
    if (state.view === "mixed") return;
    setEditing(false);
    setTrimming(false);
    state.biShown = false;
    state.view = "mixed";
    persistView();
    refreshBilingual();
    applySettings();
  });

  // 「原文」：收起对照/混排视图，回到单栏原文；开着自动翻译就顺手关掉，否则下次刷新又会弹回来
  $("origBtn").addEventListener("click", () => {
    if (state.view === "source") return;
    setEditing(false);
    setTrimming(false);
    state.biShown = false;
    state.view = "source";
    persistView();
    if (state.settings.bilingual) update({ bilingual: false });
    refreshBilingual();
    applySettings();
  });

  $("resetBtn").addEventListener("click", () => {
    switchTheme(state.settings.theme || "paper", true);
  });

  $("printBtn").addEventListener("click", () => {
    clearTrimHover();
    clearTrimAnchor();
    clearTrimPending();
    window.print();
  });

  // 纸面缩放：Ctrl+滚轮只放大/缩小纸张，工具栏与右栏不动
  document.addEventListener("wheel", onZoomWheel, { passive: false });
  window.addEventListener("beforeprint", () => {
    if (state.settings) $("pageRule").textContent = buildPageRule(state.settings);
  });
  window.addEventListener("afterprint", () => {
    if (state.settings && state.settings.closeAfterPrint) {
      flushSettings();
      window.close();
      chrome.runtime.sendMessage({ type: "ep:closePreview" }).catch(() => {});
    }
  });
  $("exportBtn").addEventListener("click", () => {
    exportHtml().catch((err) => showError(t("exportFailedPrefix") + ((err && err.message) || err)));
  });

  $("editBtn").addEventListener("click", () => {
    setEditing(!editing);
  });

  $("replaceGo").addEventListener("click", runReplace);
  $("replaceClose").addEventListener("click", closeReplacePanel);
  [$("replaceFind"), $("replaceRepl")].forEach((inp) => {
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runReplace();
      }
      e.stopPropagation();
    });
  });

  // 编辑/删减都会改变字数，sheet 上的 input 冒泡统一接住（双语左栏也在 sheet 里）
  $("sheet").addEventListener("input", scheduleWordCount);

  // 标题区元信息：编辑后写回 payload，空内容自动隐藏
  const bindMetaEdit = (id, key) => {
    $(id).addEventListener("input", () => {
      const text = $(id).textContent.replace(/\s+/g, " ").trim();
      if (state.payload) state.payload[key] = text;
      $(id).hidden = !text;
    });
  };
  bindMetaEdit("metaAuthor", "author");
  bindMetaEdit("metaPubDate", "publishedTime");
  bindMetaEdit("excerpt", "excerpt");
  bindMetaEdit("excerptTrans", "excerptTrans");
  bindMetaEdit("titleTrans", "titleTrans");

  // 按下时就阻止默认，避免按钮抢走输入焦点导致选区丢失
  $("formatBar").addEventListener("mousedown", (e) => {
    if (e.target.closest("button[data-cmd]")) e.preventDefault();
  });
  $("formatBar").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-cmd]");
    if (btn) applyFormat(btn.dataset.cmd);
  });
  document.addEventListener("selectionchange", syncFormatState);

  // 双语左栏编辑：Enter 只插一个 <br>（否则浏览器会新起一个块，一段被拆成好几段），粘贴只留纯文本
  $("bilingual").addEventListener("keydown", (e) => {
    if (!editing || !biActive()) return;
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    try {
      document.execCommand("insertLineBreak");
    } catch {
      document.execCommand("insertHTML", false, "<br>");
    }
  });
  $("bilingual").addEventListener("paste", (e) => {
    if (!editing || !biActive()) return;
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData("text/plain") || "";
    document.execCommand("insertText", false, text.replace(/\r\n?/g, "\n"));
  });
  $("trimBtn").addEventListener("click", () => {
    setTrimming(!trimming);
  });
  $("titleBtn").addEventListener("click", () => {
    setPickingTitle(!pickingTitle);
  });
  $("imgBtn").addEventListener("click", () => setImagesHidden(!hideImages));
  $("iconBtn").addEventListener("click", () => setIconsHidden(!hideIcons));
  $("restoreBtn").addEventListener("click", () => {
    if (!window.confirm(t("restoreConfirm"))) return;
    restoreOriginal();
  });
  $("readBtn").addEventListener("click", () => setReadingMode(!readingMode));
  $("readExit").addEventListener("click", () => setReadingMode(false));
  $("readFsBtn").addEventListener("click", () => {
    if (document.fullscreenElement) leaveReadFullscreen();
    else enterReadFullscreen();
  });
  document.addEventListener("fullscreenchange", () => {
    syncReadFullscreenBtn();
    scheduleReadPages(200);
  });
  initReadPalette();
  initReadBackground();
  initReadType();
  initImageResize();
  initPreviewLinks();

  // 阅读模式：滚轮翻页（带节流），触控板的小幅滑动不会连翻好几页
  $("viewport").addEventListener(
    "wheel",
    (e) => {
      if (!readingMode || readPageCount <= 1) return;
      if (Math.abs(e.deltaY) < 6) return;
      e.preventDefault();
      const now = Date.now();
      if (now - readWheelAt < READ_WHEEL_GAP) return;
      readWheelAt = now;
      stepReadPage(e.deltaY > 0 ? 1 : -1);
    },
    { passive: false }
  );

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "d") {
      e.preventDefault();
      openReadabilityDebug();
      return;
    }
    // Ctrl+0：纸面回到「适应宽度」
    if ((e.ctrlKey || e.metaKey) && (e.key === "0" || e.code === "Digit0")) {
      e.preventDefault();
      manualScale = null;
      fit();
      flashHint(t("zoomFit"));
      return;
    }
    if (readingMode) {
      if (e.key === "PageDown" || e.key === "ArrowDown" || (e.key === " " && !e.shiftKey)) {
        e.preventDefault();
        stepReadPage(1);
        return;
      }
      if (e.key === "PageUp" || e.key === "ArrowUp" || (e.key === " " && e.shiftKey)) {
        e.preventDefault();
        stepReadPage(-1);
        return;
      }
    }
    if (trimming && (e.key === "Enter" || e.key === " ")) {
      // 框好范围后 Enter/空格确认删除
      if (trimPending) {
        e.preventDefault();
        commitTrimPending();
        return;
      }
    }
    if (trimming && e.key === "ArrowUp") {
      e.preventDefault();
      trimClimb();
      return;
    }
    if (trimming && e.key === "ArrowDown") {
      e.preventDefault();
      trimDescend();
      return;
    }
    if (replaceOpen && e.key === "Escape") {
      e.preventDefault();
      closeReplacePanel();
      return;
    }
    if (e.key !== "Escape") return;
    if (trimming && trimPending) {
      // 有框好的范围时，Esc 先撤框并留在删减模式
      e.preventDefault();
      clearTrimPending();
      clearTrimAnchor();
      flashHint(t("trimHint"));
      return;
    }
    if (readingMode) {
      e.preventDefault();
      setReadingMode(false);
    } else if (trimming) {
      e.preventDefault();
      setTrimming(false);
    } else if (pickingTitle) {
      e.preventDefault();
      setPickingTitle(false);
    } else if (editing) {
      e.preventDefault();
      // 有改动时先确认；确认「取消」等于不保存，按快照还原后退出
      if (editChanged() && window.confirm(t("confirmDiscard"))) {
        restoreEditSnapshot();
      }
      setEditing(false);
    }
  });

  window.addEventListener("resize", () => {
    if (readingMode) {
      scheduleReadPages(180);
      return;
    }
    fit();
    scheduleWideTables();
  });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready
      .then(() => {
        fit();
        scheduleWideTables();
        scheduleReadPages();
      })
      .catch(() => {});
  }

  // 切换原文 / 混排 / 翻译时容器显隐会变，阅读模式要按新的正文重新切页
  const viewWatcher = new MutationObserver(() => scheduleReadPages(200));
  viewWatcher.observe($("sheet"), { subtree: true, attributes: true, attributeFilter: ["hidden"] });
}

/* ---------- 导出单文件 HTML ---------- */

// 导出成单文件时字体要内联成 data URL，否则相对路径在本地文件里失效
async function inlineFontFaces() {
  try {
    const url = chrome.runtime.getURL("src/assets/fonts/ibm-plex-sans-latin.woff2");
    const bytes = new Uint8Array(await fetch(url).then((res) => res.arrayBuffer()));
    let bin = "";
    for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
    const src = `url(data:font/woff2;base64,${btoa(bin)}) format("woff2")`;
    return (
      `@font-face{font-family:"EP Plex Sans";font-style:normal;font-weight:400;font-display:swap;src:${src}}\n` +
      `@font-face{font-family:"EP Plex Sans";font-style:normal;font-weight:500;font-display:swap;src:${src}}`
    );
  } catch (e) {
    return "";
  }
}

async function buildExportHtml() {
  const s = state.settings;
  const cssPaths = [
    "src/shared/article.css",
    "src/shared/themes/academic.css",
    "src/shared/themes/gov.css",
  ];
  const css = (
    await Promise.all(
      cssPaths.map((path) => fetch(chrome.runtime.getURL(path)).then((res) => res.text()))
    )
  ).join("\n");
  // 摘要里的界面字 + 抽取时内嵌的网页字体，一并写进导出文档，存档也保真
  const fontFaces = [await inlineFontFaces(), pageFontFaceCss()].filter(Boolean).join("\n");
  const er = isEreader(s);
  const mob = isMobile(s);
  const sizePage = er ? EREADER_PAGE : mob ? MOBILE_PAGE : null;
  const vars = [
    `--ep-font-size:${s.fontSize}pt`,
    `--ep-title-size:${s.titleSize}pt`,
    `--ep-line-height:${s.lineHeightMode === "fixed" ? s.lineHeightFixed + "pt" : s.lineHeight}`,
    `--ep-para-before:${s.paraBefore}px`,
    `--ep-para-after:${s.paraAfter}px`,
    `--ep-columns:${biActive() || serialActive() || mob ? 1 : s.columns === 2 ? 2 : 1}`,
    `--ep-img-max:${IMG_SIZE_MAX[s.imgSize] || IMG_SIZE_MAX.full}`,
    `--ep-split:${(s.biSplit || 57)}%`,
    `--ep-indent:${s.indent}em`,
    `--ep-body-font:${bodyFontStack(s.bodyFont, state.lang)}`,
    `--ep-body-weight:${BODY_WEIGHTS[s.bodyWeight] || 400}`,
    `--ep-title-font:${titleFontStack(s, state.lang)}`,
    `--ep-title-weight:${BODY_WEIGHTS[s.titleWeight] || 700}`,
    `--ep-title-line:${s.titleLineMode === "fixed" ? s.titleLineFixed + "pt" : s.titleLine}`,
    `--ep-title-mt:${s.titleMt}px`,
    `--ep-title-mb:${s.titleMb}px`,
    ...(pageTitleAlign() ? [`--ep-title-align:${pageTitleAlign()}`] : []),
    `--ep-h1-font:${h1FontStack(s, state.lang) || "inherit"}`,
    `--ep-h2-font:${s.h1Font === "page" ? pageHeadStackByRank(2) || "inherit" : h1FontStack(s, state.lang) || "inherit"}`,
    `--ep-h1-size:${s.h1Size}pt`,
    ...(Number(s.h2Size) > 0 ? [`--ep-h2-size:${Number(s.h2Size)}pt`] : []),
    `--ep-h1-weight:${BODY_WEIGHTS[s.h1Weight] || 700}`,
    ...(s.h1Font === "page" && pageHeadWeightByRank(2)
      ? [`--ep-h2-weight:${pageHeadWeightByRank(2)}`]
      : []),
    `--ep-h1-line:${s.h1LineMode === "fixed" ? s.h1LineFixed + "pt" : s.h1Line}`,
    `--ep-h1-mt:${s.h1Mt}px`,
    `--ep-h1-mb:${s.h1Mb}px`,
    `--ep-quote-font:${pageQuoteStack() || "inherit"}`,
    ...quoteBoxVars(pageQuoteData(), pageQuoteStyle()).map(([name, value]) => `${name}:${value}`),
    `--ep-ink:${(() => {
      const pf = (state.payload && state.payload.pageFont) || {};
      if (s.inkBlack) return "#000";
      return s.bodyFont === "page" ? ((pf.body && pf.body.color) || "#16181c") : "#16181c";
    })()}`,
    `--ep-title-color:${(() => {
      const pf = (state.payload && state.payload.pageFont) || {};
      const ink = s.inkBlack
        ? "#000"
        : s.bodyFont === "page" ? ((pf.body && pf.body.color) || "#16181c") : "#16181c";
      if (s.bodyFont !== "page") return ink;
      return (pf.title && pf.title.color) || ink;
    })()}`,
    `--ep-page-w:${sizePage ? sizePage.w : "210mm"}`,
    `--ep-page-h:${sizePage ? sizePage.h : "297mm"}`,
    `--ep-mt:${mob ? MOBILE_PAGE.mt : s.marginTop}mm`,
    `--ep-mr:${mob ? MOBILE_PAGE.mr : s.marginRight}mm`,
    `--ep-mb:${mob ? MOBILE_PAGE.mb : s.marginBottom}mm`,
    `--ep-ml:${mob ? MOBILE_PAGE.ml : s.marginLeft}mm`,
  ].join(";");

  const sheetCopy = $("sheet").cloneNode(true);
  sheetCopy.classList.remove("is-editing");
  // 「缓存」小标签只是编辑时的提示，不进导出的文档
  sheetCopy.querySelectorAll(".ep-bi__badge, .ep-bi-resizer").forEach((node) => node.remove());
  sheetCopy.querySelectorAll(".ep-trim-hover, .ep-trim-anchor, .ep-trim-range, .is-trimming").forEach((node) => {
    node.classList.remove("ep-trim-hover");
    node.classList.remove("ep-trim-anchor");
    node.classList.remove("ep-trim-range");
    node.classList.remove("is-trimming");
  });
  sheetCopy.querySelectorAll("[contenteditable]").forEach((node) => {
    node.removeAttribute("contenteditable");
    node.removeAttribute("spellcheck");
  });
  // 导出/打印只保留当前视图：原文、混排、对照三选一，其余数据源层整块剔除
  sheetCopy.querySelectorAll("#body, #mixed, #bilingual").forEach((node) => {
    const keep =
      node.id === "body" ? !biActive() && !mixedActive() && !serialActive()
        : node.id === "mixed" ? mixedActive()
          : node.id === "serial" ? serialActive()
            : biActive();
    if (!keep) node.remove();
  });
  // 导出是自包含的单文件：这时图片都已经显示过，借浏览器缓存把还剩下的外链图补成 dataURL
  await inlineForExport(sheetCopy);
  const sheetHtml = sheetCopy.innerHTML;
  const title = state.payload ? state.payload.title : "Element Print";
  const docTitle = er ? `${title} - e-ink` : title;

  return `<!DOCTYPE html>
<html lang="${state.lang === "en" ? "en" : "zh-CN"}">
<head>
<meta charset="utf-8">
<title>${esc(docTitle)}</title>
<style>
${css}
${fontFaces}
${remoteFontLinksHtml()}
:root{${vars};--ep-scale:1}
body{margin:0;background:#fff}
.ep-sheet{margin:0 auto}
${buildPageRule(s)}
@media screen{body{padding:24px}}
@media print{body{padding:0}}
</style>
</head>
<body>
<div class="ep-sheet${s.spanHead ? " is-span-head" : ""}" data-theme="${s.theme || "paper"}" data-page-format="${s.pageFormat || "a4"}" data-lang="${state.lang}" lang="${state.lang === "en" ? "en" : "zh-CN"}">
${sheetHtml}
</div>
</body>
</html>
`;
}

function openReadabilityDebug() {
  const debug = state.payload && state.payload.debug;
  const pf = (state.payload && state.payload.pageFont) || {};
  if (!debug || !debug.html) {
    showToast(t("noReadabilityData"));
    return;
  }
  const rows = [
    [t("debugReadGrid"), (() => {
      const rm = readMetrics;
      if (!rm) return t("debugReadGridNone");
      const lines = [
        `U ${rm.unit}px`,
        `纸张 ${rm.pageW}×${rm.pageH}px（上 ${rm.padTop} / 下 ${rm.padBottom}）`,
        `版心 ${rm.contentH}px ← 可用 ${rm.contentH0}px`,
        `栏数 ${rm.cols || 1}${rm.gap ? ` · 栏距 ${rm.gap}px` : ""}`,
      ];
      if (rm.pair) {
        lines.push(`双语按行分页 · ${rm.count} 页 · ${rm.kids} 行`);
        lines.push(`停靠点 ${(rm.stops || []).map((v) => Math.round(v)).join(", ")}`);
      } else {
        lines.push(`${rm.axis === "x" ? "横向" : "纵向"}平移 · 每页 ${Math.round(rm.step || 0)}px · ${rm.count} 页`);
        lines.push(`流尺寸 ${rm.scrollW}×${rm.scrollH}px`);
      }
      if (rm.offGrid && rm.offGrid.length) {
        lines.push(`破格 ${rm.offGrid.join(" · ")}`);
      }
      return lines.join("\n");
    })()],
    [t("debugTiming"), (() => {
      const tm = (state.payload && state.payload.timing) || {};
      return ["readabilityMs", "fontsMs", "imagesMs", "totalMs"]
        .filter((k) => Number.isFinite(tm[k]))
        .map((k) => `${k.replace(/Ms$/, "")} ${Math.round(tm[k])}ms`)
        .join(" · ");
    })()],
    [t("title"), debug.title],
    [t("debugTitleTrans"), debug.titleTrans],
    [t("debugTitleTransProbe"), (debug.titleTransProbe || []).length
      ? debug.titleTransProbe
          .map((b) => `${b.same ? "✓" : "×"} ${b.host}${b.cls ? "." + String(b.cls).split(" ")[0] : ""} | ${b.src} → ${b.dst}`)
          .join("\n")
      : ""],
    [t("debugByline"), debug.byline],
    [t("debugDate"), debug.publishedTime],
    [t("debugExcerpt"), debug.excerpt],
    [t("debugFallback"), debug.excerptFallback ? t("debugYes") : t("debugNo")],
    [t("debugBodyStack"), (pf.body && pf.body.stack) || ""],
    [t("debugPageColors"), [
      pf.body && pf.body.color ? `正文 ${pf.body.color}` : "",
      pf.title && pf.title.color ? `标题 ${pf.title.color}` : "",
    ].filter(Boolean).join(" · ")],
    [t("debugTitleStack"), (pf.title && pf.title.stack) || ""],
    [t("debugFaces"), (pf.faces || [])
      .map((f) => `${f.family} | ${f.weight} | ${f.style} | ${String(f.src || "").slice(0, 40)}`)
      .join("\n")],
    [t("debugRemoteStyles"), (pf.remoteStyles || []).join("\n")],
    [t("debugFontDiag"), (() => {
      const dg = pf.diag;
      if (!dg) return "";
      const lines = [];
      if (dg.wanted) lines.push("需要家族: " + dg.wanted.join(", "));
      if (dg.ruleFamilies) lines.push("规则里的家族: " + dg.ruleFamilies.join(", "));
      if (Number.isFinite(dg.candidates)) lines.push("候选 @font-face: " + dg.candidates);
      (dg.sheets || []).forEach((s) => lines.push("样式表 " + s));
      (dg.remote || []).forEach((s) => lines.push("外链 " + s));
      return lines.join("\n");
    })()],
  ].filter(([, value]) => String(value || "").trim());
  const metaHtml = rows
    .map(([key, value]) => `<div><span class="k">${esc(key)}</span><span class="v">${esc(value)}</span></div>`)
    .join("");
  const doc = `<!doctype html>
<html lang="${state.lang === "en" ? "en" : "zh-CN"}">
<head>
<meta charset="utf-8" />
<title>${esc(t("debugTitle"))} · ${esc(debug.title || "Element Print")}</title>
<style>
  body { margin: 0; padding: 24px; font: 15px/1.75 -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; color: #16233a; background: #f5f7fa; }
  .meta { max-width: 760px; margin: 0 auto 18px; padding: 12px 16px; border-radius: 10px; background: #fff; box-shadow: 0 2px 10px rgba(15,23,42,.08); }
  .meta div { display: flex; gap: 10px; padding: 3px 0; }
  .meta span { flex: 0 0 auto; min-width: 56px; white-space: nowrap; color: #64748b; }
  .meta .v { flex: 1 1 auto; min-width: 0; white-space: pre-wrap; color: #16233a; }
  main { max-width: 760px; margin: 0 auto; padding: 22px 26px; border-radius: 12px; background: #fff; box-shadow: 0 2px 12px rgba(15,23,42,.08); }
  main img { max-width: 100%; }
</style>
</head>
<body>
  <div class="meta">${metaHtml}</div>
  <main>${debug.html}</main>
</body>
</html>`;
  const blob = new Blob([doc], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const win = window.open(url, "_blank");
  if (!win) showToast(t("debugPopupBlocked"));
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

async function exportHtml() {
  if (!state.payload) return;
  const html = await buildExportHtml();
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const bi = biActive() || serialActive() ? "-bilingual" : "";
  const suffix = isEreader(state.settings) ? "-e-ink" : "";
  a.download = safeFileName(state.payload.title) + bi + suffix + ".html";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

/* ---------- 启动 ---------- */

const FONT_LABEL_KEYS = {
  page: "fontPage",
  auto: "fontAuto",
  song: "fontSong",
  hei: "fontHei",
  kai: "fontKai",
  fangsong: "fontFangSong",
  times: "fontTimes",
  georgia: "fontGeorgia",
  sans: "fontSans",
};

function fontLabel(key) {
  return t(FONT_LABEL_KEYS[key] || "fontAuto");
}

const LATIN_FONT_KEYS = ["times", "georgia", "sans"];

function fontKeyVisible(key) {
  // 「网页原字体」两种界面都保留：它跟随当前页面，不受界面语言限制
  if (key === "page") return true;
  if (!IS_EN_UI) return true;
  return LATIN_FONT_KEYS.includes(key);
}

// 网页字体名：取字体栈里第一个家族，用来在「网页原字体」后面标注具体是哪一款
function stackFamilyName(stack) {
  const first = String(stack || "").split(",")[0].replace(/["']/g, "").trim();
  return first;
}

function pageFontName(kind) {
  const pf = (state.payload && state.payload.pageFont) || {};
  if (kind === "title") {
    return stackFamilyName((pf.title && pf.title.stack) || (pf.body && pf.body.stack));
  }
  if (kind === "h1") {
    const head = pf.heads && pf.heads[pageHeadTag(1)];
    return stackFamilyName((head && head.stack) || (pf.body && pf.body.stack));
  }
  return stackFamilyName(pf.body && pf.body.stack);
}

// 字体下拉的选项直接由 FONT_PRESETS 生成，避免两处各写一份
function fillFontSelects() {
  const entries = Object.entries(FONT_PRESETS).filter(([key]) => fontKeyVisible(key));
  const optionsFor = (kind) =>
    entries
      .map(([key]) => {
        const name = key === "page" ? pageFontName(kind) : "";
        const label = name ? `${fontLabel(key)}（${name}）` : fontLabel(key);
        return `<option value="${key}">${esc(label)}</option>`;
      })
      .join("");
  $("bodyFont").innerHTML = optionsFor("body");
  const withInherit = (html) => `<option value="inherit">${esc(t("inheritBody"))}</option>` + html;
  $("titleFont").innerHTML = withInherit(optionsFor("title"));
  $("h1Font").innerHTML = withInherit(optionsFor("h1"));
  syncFontSelectTitles();
}

// 下拉收起来时文本可能被截断，把完整文案挂到 title 上，悬浮可见
function syncFontSelectTitles() {
  ["bodyFont", "titleFont", "h1Font"].forEach((id) => {
    const sel = $(id);
    if (!sel) return;
    const opt = sel.options[sel.selectedIndex];
    sel.title = opt ? opt.text : "";
  });
}

async function init() {
  const loaded = await loadSettings();
  state.profiles = loaded.profiles || {};
  delete loaded.profiles;
  state.settings = loaded;
  if (isEreader(state.settings)) applyEreaderDefaults();
  await loadBiCache(); // 上次留下的段落译文先灌进内存，命中就不必再打 API
  applyLocaleVisibility();
  fillFontSelects();
  syncControls();
  bindControls();
  window.addEventListener("pagehide", flushSettings);

  if (!payloadId) {
    showError(t("payloadMissing"));
    return;
  }

  let payload = null;
  try {
    const got = await chrome.storage.local.get(STORAGE_KEY);
    payload = got[STORAGE_KEY] || null;
  } catch (err) {
    showError(t("loadFailedPrefix") + ((err && err.message) || err));
    return;
  }

  if (!payload) {
    showError(t("payloadExpired"));
    return;
  }

  state.payload = payload;
  chrome.storage.local.remove(STORAGE_KEY).catch(() => {});
  // 本站记住的替换：一进预览就显示（不依赖编辑模式），没有记录时整行隐藏
  loadReplaceMem()
    .then(renderReplaceBar)
    .catch(() => {});
  // 读过 payload 后重填字体下拉，才能在「网页原字体」后面标出本页真正的字体名
  fillFontSelects();

  // 每次打开都用「套装默认值 + 本页网页值 + 用户改过的项」重建设置，
  // 不带上一页残留；原版跟随网页时，本页的字体、字号、行距、段前段后由此生效
  loadThemeProfile(state.settings.theme, state.settings.pageFormat);
  syncControls();

  render(payload);
  applySettings();
  syncBiButton();
  // 记住上次工具栏所选视图：原文 / 混排 / 翻译；翻译在手机下内部解析为串行
  const hasPageTrans = Boolean(
    payload.pageTranslations && payload.pageTranslations.length
  );
  const savedView = state.settings.view;
  let startSerial = false;
  let startMixed = false;
  let startBi = false;

  if (savedView === "mixed" && hasMixed()) {
    startMixed = true;
  } else if (savedView === "bi" && biAllowed()) {
    startSerial = isMobile(state.settings);
    startBi = !startSerial;
    state.biShown = true;
  } else if (savedView !== "source") {
    // 没有可沿用的记忆时，按内容与输出对象给默认视图
    if (isMobile(state.settings) && hasPageTrans) {
      startSerial = true;
      state.biShown = true;
    } else if (hasMixed()) {
      startMixed = true;
    } else if (state.settings.bilingual || hasPageTrans) {
      startBi = biAllowed();
      state.biShown = startBi;
    }
  }

  state.view = startSerial ? "serial" : startMixed ? "mixed" : startBi ? "bi" : "source";
  applySettings(); // 初始视图是在首次 applySettings 之后才确定，需同步一次容器显隐
  if (startBi || startSerial) refreshBilingual();
  syncBiButton();
  if (startSerial) flashHint(t("serialHint"));
  else if (hasPageTrans) setHint(t("pageTransHint")); // 常态提示，不做超时回落
  // 存档提醒：超限或取不到的图片仍是外链，网址失效后这些图就没了
  if (payload.imagesExternal > 0) {
    flashHint(t("imagesExternalHint", [String(payload.imagesExternal)]));
  }
  state.ready = true;
  scheduleArchiveInlining(); // 图显示出来后再把剩下的外链图回填进存档
  restartHintSweep(); // 进页面先扫一遍
}

init();

