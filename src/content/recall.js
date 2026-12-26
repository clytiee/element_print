// 站点记忆召回：按记住的 CSS 选择器直接取容器，不走 Readability 判定。
// 选择器失效（找不到元素）时通知后台退回整页提取。
(async () => {
  const sel = window.__epSiteSelector;
  delete window.__epSiteSelector;
  // 只防同一次注入被并发跑两遍；跑完必须解除，否则同一页面第二次点图标就不响应了
  if (!sel || window.__epRecallBusy) return;
  window.__epRecallBusy = true;
  const done = () => {
    window.__epRecallBusy = false;
  };

  const api = window.ElementPrintExtract;
  const t = (window.ElementPrintI18n && window.ElementPrintI18n.t) || ((k) => k);
  const key = window.__epSiteKey || "";
  delete window.__epSiteKey;

  function toast(text) {
    let box = document.getElementById("ep-recall-toast");
    if (!box) {
      box = document.createElement("div");
      box.id = "ep-recall-toast";
      box.style.cssText = [
        "position:fixed",
        "left:50%",
        "top:18px",
        "transform:translateX(-50%)",
        "z-index:2147483647",
        "padding:8px 14px",
        "border-radius:8px",
        "background:rgba(28,28,30,.92)",
        "color:#fff",
        "font:13px/1.5 system-ui,sans-serif",
        "box-shadow:0 6px 20px rgba(0,0,0,.3)",
        "pointer-events:none",
      ].join(";");
      document.documentElement.appendChild(box);
    }
    box.textContent = text;
  }

  let node = null;
  try {
    node = document.querySelector(sel);
  } catch {
    node = null;
  }

  if (!node) {
    toast(t("siteMemoryMiss"));
    await chrome.runtime.sendMessage({ type: "ep:memoryMiss" }).catch(() => {});
    done();
    setTimeout(() => {
      const box = document.getElementById("ep-recall-toast");
      if (box) box.remove();
    }, 2600);
    return;
  }

  toast(t("extracting"));
  let noExcerpt = false;
  try {
    const got = await chrome.storage.local.get("ep:no-summary");
    noExcerpt = got["ep:no-summary"] === true;
  } catch {
    noExcerpt = false;
  }
  try {
    const payload = await api.extract(node, {
      sourceUrl: location.href,
      pageTitle: document.title,
      noExcerpt,
    });
    payload.siteMemory = { selector: sel, key };
    await api.savePayload(payload);
  } catch (err) {
    toast(t("extractFailedPrefix") + ((err && err.message) || err));
  } finally {
    done();
    const box = document.getElementById("ep-recall-toast");
    if (box) box.remove();
  }
})();
