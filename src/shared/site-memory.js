// 站点记忆：记住某个站点上人工选取的正文容器，下次按 host + 路径前缀自动复用。
// 既被 Service Worker import，也被内容脚本注入，所以写成不依赖模块语法的 IIFE。
(function (root) {
  const KEY = "ep:site-memory";
  // 公共前缀至少要长过 "/"，还得断在路径分隔处（/authorv_、/mingjus/），
  // 否则 /menu 与 /message 这种会被合并成 /m，等于整站误命中
  const MIN_PREFIX = 2;
  const PREFIX_BREAK = /[/_.-]$/;

  function splitUrl(url) {
    try {
      const u = new URL(url);
      return { host: u.hostname, path: u.pathname || "/" };
    } catch {
      return null;
    }
  }

  function splitKey(key) {
    const i = String(key).indexOf("|");
    return i < 0 ? [key, ""] : [key.slice(0, i), key.slice(i + 1)];
  }

  function commonPrefix(a, b) {
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return a.slice(0, i);
  }

  async function readAll() {
    try {
      const got = await chrome.storage.local.get(KEY);
      const map = got[KEY];
      return map && typeof map === "object" ? map : {};
    } catch {
      return {};
    }
  }

  async function writeAll(map) {
    await chrome.storage.local.set({ [KEY]: map });
  }

  // 命中最长前缀的那条
  function lookupIn(map, url) {
    const parts = splitUrl(url);
    if (!parts) return null;
    let best = null;
    for (const key of Object.keys(map)) {
      const [host, prefix] = splitKey(key);
      if (host !== parts.host) continue;
      if (!parts.path.startsWith(prefix)) continue;
      if (!best || prefix.length > best.prefix.length) {
        best = { key, host, prefix, selector: map[key] && map[key].selector };
      }
    }
    return best && best.selector ? best : null;
  }

  async function lookup(url) {
    return lookupIn(await readAll(), url);
  }

  // 记住一个站点：同 host 的旧条目如果和新路径有足够长的公共前缀，就合并成一条更通用的记忆
  async function remember(url, selector) {
    const parts = splitUrl(url);
    if (!parts || !selector) return null;
    const map = await readAll();
    let prefix = parts.path;
    for (const key of Object.keys(map)) {
      const [host, old] = splitKey(key);
      if (host !== parts.host) continue;
      if (parts.path.startsWith(old)) {
        // 已有记忆已经覆盖这一页，只更新选择器
        prefix = old;
        delete map[key];
        break;
      }
      const cp = commonPrefix(old, parts.path);
      if (cp.length >= MIN_PREFIX && PREFIX_BREAK.test(cp)) {
        prefix = cp;
        delete map[key];
      }
    }
    const key = parts.host + "|" + prefix;
    map[key] = { selector, at: Date.now() };
    await writeAll(map);
    return { key, selector };
  }

  async function forget(key) {
    const map = await readAll();
    if (map[key]) {
      delete map[key];
      await writeAll(map);
    }
  }

  function unique(sel) {
    try {
      return document.querySelectorAll(sel).length === 1;
    } catch {
      return false;
    }
  }

  // 给选中的节点生成 CSS 路径：优先用唯一 id 锚定，否则逐级 nth-of-type 到唯一为止
  function cssPath(node) {
    if (!node || node.nodeType !== 1) return "";
    const parts = [];
    let el = node;
    while (el && el.nodeType === 1 && el.localName !== "html") {
      if (el.id) {
        const byId = "#" + CSS.escape(el.id);
        if (unique(byId)) {
          parts.unshift(byId);
          return parts.join(" > ");
        }
      }
      let sel = el.localName;
      const parent = el.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter((c) => c.localName === el.localName);
        if (same.length > 1) sel += ":nth-of-type(" + (same.indexOf(el) + 1) + ")";
      }
      parts.unshift(sel);
      if (unique(parts.join(" > "))) return parts.join(" > ");
      el = parent;
    }
    return parts.join(" > ");
  }

  const api = { KEY, readAll, writeAll, lookup, lookupIn, remember, forget, cssPath };
  root.ElementPrintSiteMemory = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
