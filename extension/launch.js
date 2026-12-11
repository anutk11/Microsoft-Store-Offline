"use strict";
(() => {
  function parseProduct(raw) {
    const s = String(raw || "").trim();
    if (/^[A-Z0-9]{12,16}$/i.test(s)) return s.toUpperCase();
    try {
      const u = new URL(s),
        p = u.pathname.split("/").filter(Boolean),
        id = p.at(-1);
      if (
        u.origin === "https://apps.microsoft.com" &&
        p.includes("detail") &&
        /^[A-Z0-9]{12,16}$/i.test(id || "")
      )
        return id.toUpperCase();
    } catch {}
    return null;
  }
  const id = parseProduct(new URL(location.href).searchParams.get("id"));
  const product = document.getElementById("product"),
    form = document.getElementById("productForm");
  product.value = id ? "https://apps.microsoft.com/detail/" + id : "";
  document.getElementById("empty").hidden = !!id;
  // Only a validated ID is handed to the existing application engine.
  Object.defineProperty(globalThis, "StorePackProductUrl", {
    value: () => (id ? "https://apps.microsoft.com/detail/" + id : ""),
    writable: false,
    configurable: false,
  });
  let translateShell = (value) => value;
  const shellLanguage = document.getElementById("shellLanguage");
  Object.defineProperty(globalThis, "StorePackLocalizeShell", {
    value: (lang, translate, onLanguage) => {
      translateShell = translate;
      document.documentElement.lang = lang;
      document.documentElement.dir = lang === "he" ? "rtl" : "ltr";
      for (const el of document.querySelectorAll("[data-i18n]"))
        el.textContent = translate(el.dataset.i18n);
      document.getElementById("shellLanguageLabel").hidden = !!id;
      shellLanguage.value = lang;
      shellLanguage.onchange = () => onLanguage(shellLanguage.value);
      const status = document.getElementById("formStatus");
      if (status.textContent)
        status.textContent = translate("יש להזין קישור תקין מחנות Microsoft או מזהה מוצר.");
    },
    writable: false,
    configurable: false,
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const next = parseProduct(product.value);
    if (!next) {
      document.getElementById("formStatus").textContent = translateShell(
        "יש להזין קישור תקין מחנות Microsoft או מזהה מוצר.",
      );
      return;
    }
    if (next === id) return;
    location.href = chrome.runtime.getURL("app.html") + "?id=" + encodeURIComponent(next);
  });
})();
