// 选取模式：悬停描边 + 点击捕获 → 提取 → 打开预览窗口。

(() => {
  const t = window.ElementPrintI18n ? window.ElementPrintI18n.t : (k) => k;
  const FLAG = "__elementPrintPicker";

  // 再次点击工具栏图标 = 退出选取模式
  if (window[FLAG] && typeof window[FLAG].dispose === "function") {
    window[FLAG].dispose();
    return;
  }

  if (!window.ElementPrintExtract) {
    console.warn("[Element Print] 提取模块未注入，无法进入选取模式");
    return;
  }

  let hovered = null;
  let finished = false;
  let pinned = false; // 按 ↑ 选过上级后，指针还在该元素范围内就不跟着鼠标走
  let lastPt = { x: 0, y: 0 };

  const ui = {
    box: null,
    tag: null,
    bar: null,
    toast: null,
  };

  function el(className, tagName = "div") {
    const node = document.createElement(tagName);
    node.className = className;
    return node;
  }

  function build() {
    ui.box = el("ep-pick-box ep-pick-ui");
    ui.tag = el("ep-pick-tag ep-pick-ui");
    ui.bar = el("ep-pick-bar ep-pick-ui");

    const hint = el("ep-pick-hint", "span");
    hint.textContent = t("pickerHint");
    const exit = el("ep-pick-exit", "button");
    exit.type = "button";
    exit.textContent = t("pickerExit");
    exit.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      dispose();
    });

    ui.bar.appendChild(hint);
    ui.bar.appendChild(exit);

    const root = document.documentElement;
    root.appendChild(ui.box);
    root.appendChild(ui.tag);
    root.appendChild(ui.bar);
  }

  function describeElement(node) {
    const tag = node.tagName.toLowerCase();
    const id = node.id ? `#${node.id}` : "";
    const classes = Array.from(node.classList || []).slice(0, 2);
    const cls = classes.map((name) => `.${name}`).join("");
    return tag + id + cls;
  }

  function paint() {
    if (!hovered) return;
    const rect = hovered.getBoundingClientRect();
    const style = {
      left: rect.left + "px",
      top: rect.top + "px",
      width: Math.max(rect.width, 1) + "px",
      height: Math.max(rect.height, 1) + "px",
    };
    for (const key of Object.keys(style)) ui.box.style[key] = style[key];

    const above = rect.top > 26;
    ui.tag.style.left = Math.max(4, Math.min(rect.left, window.innerWidth - 320)) + "px";
    ui.tag.style.top = (above ? rect.top - 24 : rect.bottom + 6) + "px";

    const size = `${Math.round(rect.width)} × ${Math.round(rect.height)}`;
    ui.tag.textContent = `Element Print · ${describeElement(hovered)} · ${size}`;
  }

  function hover(node) {
    if (!node || node === hovered) {
      paint();
      return;
    }
    hovered = node;
    paint();
  }

  // ↓：取消锁定，回到指针下的元素（可逐级退回向下）
  function descend() {
    if (!pinned) return;
    pinned = false;
    const node = document.elementFromPoint(lastPt.x, lastPt.y);
    if (node && node.tagName && !(node.closest && node.closest(".ep-pick-ui"))) hover(node);
  }

  function onMove(e) {
    if (finished) return;
    lastPt.x = e.clientX;
    lastPt.y = e.clientY;
    const node = document.elementFromPoint(e.clientX, e.clientY);
    if (!node || !node.tagName) return;
    if (node.closest && node.closest(".ep-pick-ui")) return;
    if (pinned && hovered) {
      const rect = hovered.getBoundingClientRect();
      const inside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      if (inside) {
        paint();
        return;
      }
      pinned = false;
    }
    hover(node);
  }

  // ↑：选中当前元素的父级（最多到 body）
  function climb() {
    if (!hovered) return;
    const parent = hovered.parentElement;
    if (!parent || parent === document.documentElement) return;
    pinned = true;
    hover(parent);
  }

  function swallow(e) {
    if (finished) return;
    const path = e.target;
    if (path && path.closest && path.closest(".ep-pick-ui")) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  function onClick(e) {
    if (finished) return;
    const target = e.target;
    if (target && target.closest && target.closest(".ep-pick-ui")) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    const node = pinned && hovered ? hovered : document.elementFromPoint(e.clientX, e.clientY) || hovered;
    if (!node) return;
    capture(node);
  }

  function onKey(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      dispose();
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      climb();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      descend();
    }
  }

  function showToast(text, sticky) {
    if (!ui.toast) {
      ui.toast = el("ep-pick-toast ep-pick-ui");
      document.documentElement.appendChild(ui.toast);
    }
    ui.toast.textContent = text;
    ui.toast.classList.add("is-on");
    if (!sticky) {
      clearTimeout(showToast._t);
      showToast._t = setTimeout(() => hideToast(), 2600);
    }
  }

  function hideToast() {
    if (ui.toast) ui.toast.classList.remove("is-on");
  }

  // 图标右键菜单的「关闭摘要」：手动选取时也照办，不能只在整页识别里生效
  async function summaryDisabled() {
    try {
      const got = await chrome.storage.local.get("ep:no-summary");
      return got["ep:no-summary"] === true;
    } catch {
      return false;
    }
  }

  async function capture(node) {
    if (finished) return;
    finished = true;
    removePickUi();
    showToast(t("extracting"), true);
    try {
      const payload = await window.ElementPrintExtract.extract(node, {
        sourceUrl: location.href,
        pageTitle: document.title,
        noExcerpt: await summaryDisabled(),
      });
      const remembered = await rememberSite(node);
      if (remembered) payload.siteMemory = remembered;
      await window.ElementPrintExtract.savePayload(payload);
      hideToast();
      teardown();
    } catch (err) {
      const msg = (err && err.message) || String(err);
      showToast(t("extractFailedPrefix") + msg);
      finished = false;
      teardown();
    }
  }

  // 站点记忆模式：这次选取顺手记住本站（同 host 的旧记忆会合并成更通用的前缀）
  async function rememberSite(node) {
    const mem = window.ElementPrintSiteMemory;
    if (!mem || !(await inMemoryMode())) return null;
    try {
      const selector = mem.cssPath(node);
      if (!selector) return null;
      const saved = await mem.remember(location.href, selector);
      return saved ? { selector, key: saved.key } : null;
    } catch (err) {
      console.warn("[Element Print] 写入站点记忆失败：", err);
      return null;
    }
  }

  async function inMemoryMode() {
    try {
      const got = await chrome.storage.local.get("ep:extract-mode");
      return got["ep:extract-mode"] === "memory";
    } catch {
      return false;
    }
  }

  function removePickUi() {
    [ui.box, ui.tag, ui.bar].forEach((node) => node && node.remove());
    ui.box = ui.tag = ui.bar = null;
  }

  function teardown() {
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("pointerdown", swallow, true);
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("mousedown", swallow, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("scroll", paint, true);
    window.removeEventListener("resize", paint, true);
    removePickUi();
    setTimeout(hideToast, 2600);
    delete window[FLAG];
  }

  function dispose() {
    finished = true;
    teardown();
  }

  build();
  window[FLAG] = { dispose };

  // 站点记忆模式下走进来 = 本站还没有记忆，提示一句：这次选取会被记住
  inMemoryMode().then((on) => {
    if (on && !finished) showToast(t("siteMemoryPickHint"), true);
  });

  window.addEventListener("mousemove", onMove, true);
  window.addEventListener("pointerdown", swallow, true);
  window.addEventListener("mousedown", swallow, true);
  window.addEventListener("click", onClick, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("scroll", paint, true);
  window.addEventListener("resize", paint, true);
})();
