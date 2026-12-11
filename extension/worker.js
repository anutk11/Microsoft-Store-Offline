"use strict";
// The clicked tab is the only web-page information accessed. No messages from
// pages or arbitrary URL proxy; no persistent access to browsing history.
function productId(raw) {
  try {
    const u = new URL(raw),
      parts = u.pathname.split("/").filter(Boolean),
      id = parts.at(-1);
    return u.origin === "https://apps.microsoft.com" &&
      parts.includes("detail") &&
      /^[A-Z0-9]{12,16}$/i.test(id || "")
      ? id.toUpperCase()
      : null;
  } catch {
    return null;
  }
}
chrome.action.onClicked.addListener((tab) => {
  const id = productId(tab.url);
  chrome.tabs.create({
    url: chrome.runtime.getURL("app.html") + (id ? "?id=" + encodeURIComponent(id) : ""),
  });
});

// Extension-owned app only; no externally_connectable or content script proxy.
importScripts("transport.js");
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    message?.type !== "winget-fetch" ||
    sender.id !== chrome.runtime.id ||
    typeof sender.url !== "string" ||
    sender.url.split("?")[0] !== chrome.runtime.getURL("app.html")
  )
    return;
  if (typeof message.url !== "string" || Object.keys(message).length !== 2) {
    reply({ ok: false });
    return;
  }
  try {
    if (!StorePackValidateRequest({ url: message.url }).github) throw Error("Not Winget");
  } catch {
    reply({ ok: false });
    return;
  }
  GM_xmlhttpRequest({
    method: "GET",
    url: message.url,
    timeout: 15000,
    headers: { Accept: "application/json, text/plain" },
    onload: (r) => reply({ ok: true, status: r.status, text: r.responseText }),
    onerror: () => reply({ ok: false }),
    ontimeout: () => reply({ ok: false }),
    onabort: () => reply({ ok: false }),
  });
  return true;
});
