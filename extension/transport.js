"use strict";
// This adapter runs only in an extension-owned tab, never in a content script.
// No privileged messages or arbitrary URLs from ordinary web pages.
(() => {
  const LIMIT = 16 * 1024 * 1024;
  const httpPattern = "http://*.dl.delivery.mp.microsoft.com/*";
  function validateRequest(o) {
    const u = new URL(o.url),
      method = o.method || "GET",
      headers = new Headers(o.headers || {});
    if (u.username || u.password || u.port || u.hash || u.href.length > 16384)
      throw Error("Invalid URL");
    const soap =
      u.protocol === "https:" &&
      ((u.hostname === "fe3.delivery.mp.microsoft.com" &&
        u.pathname === "/ClientWebService/client.asmx") ||
        (u.hostname === "fe3cr.delivery.mp.microsoft.com" &&
          u.pathname === "/ClientWebService/client.asmx/secured"));
    const catalog =
      u.protocol === "https:" &&
      ((u.hostname === "displaycatalog.mp.microsoft.com" &&
        /^\/v7\.0\/products\/[A-Z0-9]{12,16}$/i.test(u.pathname)) ||
        (u.hostname === "storeedgefd.dsx.mp.microsoft.com" &&
          /^\/v9\.0\/(?:products|packageManifests)\/[A-Z0-9]{12,16}$/i.test(u.pathname)));
    const payload =
      u.protocol === "https:" &&
      /\.(?:delivery\.mp\.microsoft\.com|download\.windowsupdate\.com)$/.test(u.hostname);
    const http =
      u.protocol === "http:" &&
      /^(?:[a-z0-9-]+\.)*dl\.delivery\.mp\.microsoft\.com$/.test(u.hostname) &&
      /^\/filestreamingservice\/files\/[a-z0-9-]+$/i.test(u.pathname);
    const github =
      u.protocol === "https:" &&
      ((u.hostname === "api.github.com" &&
        ((u.pathname === "/repos/microsoft/winget-pkgs/git/ref/heads/master" && !u.search) ||
          (/^\/repos\/microsoft\/winget-pkgs\/contents\/manifests\/[a-z0-9](?:\/[A-Za-z0-9][A-Za-z0-9.-]{0,119}){0,9}$/.test(
            u.pathname,
          ) &&
            /^\?ref=[a-f0-9]{40}$/.test(u.search)))) ||
        (u.hostname === "raw.githubusercontent.com" &&
          /^\/microsoft\/winget-pkgs\/[a-f0-9]{40}\/manifests\/[a-z0-9](?:\/[A-Za-z0-9][A-Za-z0-9.-]{0,119}){2,10}\.yaml$/.test(
            u.pathname,
          ) &&
          !u.search));
    let cap = LIMIT;
    if (soap) {
      if (
        method !== "POST" ||
        typeof o.data !== "string" ||
        o.data.length > 1024 * 1024 ||
        !headers.get("content-type")?.startsWith("application/soap+xml") ||
        o.responseType
      )
        throw Error("Invalid SOAP request");
    } else if (github) {
      if (
        method !== "GET" ||
        o.data ||
        o.responseType ||
        [...headers].some(([k]) => k !== "accept")
      )
        throw Error("Invalid Winget request");
      cap = 2 * 1024 * 1024;
    } else if (catalog) {
      if (method !== "GET" || o.data || o.responseType) throw Error("Invalid catalog request");
    } else if (payload || http) {
      if (method !== "GET" || o.data || !["arraybuffer", "stream"].includes(o.responseType))
        throw Error("Invalid payload request");
      const m = headers.get("range")?.match(/^bytes=(\d+)-(\d*)$/);
      if (!m || !Number.isSafeInteger(Number(m[1]))) throw Error("Missing range");
      if (o.responseType === "arraybuffer") {
        const end = Number(m[2]),
          start = Number(m[1]);
        if (!m[2] || !Number.isSafeInteger(end) || end < start || end - start + 1 > LIMIT)
          throw Error("Invalid bounded range");
        cap = end - start + 1;
      } else if (m[2]) throw Error("Invalid streaming range");
    } else throw Error("Disallowed endpoint");
    for (const [k] of headers)
      if (!["accept", "content-type", "range", "accept-encoding"].includes(k))
        throw Error("Disallowed header");
    // Browser controls Accept-Encoding; shared parser rejects encoded ranges.
    headers.delete("accept-encoding");
    return { url: u.href, method, headers, cap, http, github };
  }
  async function boundedBody(response, cap, progress) {
    if (!response.body) return new Uint8Array();
    const reader = response.body.getReader(),
      parts = [];
    let size = 0,
      done = false;
    try {
      const length = response.headers.get("content-length");
      if (length !== null && (!/^\d+$/.test(length) || Number(length) > cap))
        throw Error("Oversized response");
      for (;;) {
        const r = await reader.read();
        if (r.done) {
          done = true;
          break;
        }
        if (r.value.length > cap - size) throw Error("Oversized response");
        parts.push(r.value);
        size += r.value.length;
        progress?.({ loaded: size });
      }
      const out = new Uint8Array(size);
      let p = 0;
      for (const b of parts) {
        out.set(b, p);
        p += b.length;
      }
      return out;
    } finally {
      if (!done) await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  function request(
    o,
    fetcher = fetch,
    hasPermission = () => chrome.permissions.contains({ origins: [httpPattern] }),
  ) {
    const controller = new AbortController();
    let ended = false,
      timer;
    const stop = (callback, r) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      controller.abort();
      callback?.(r);
    };
    const handle = {
      abort() {
        stop(o.onabort);
      },
    };
    void (async () => {
      try {
        const spec = validateRequest(o);
        if (spec.http && !(await hasPermission())) {
          stop(o.onerror, { error: "permission denied" });
          return;
        }
        if (ended) return;
        if (o.timeout > 0) timer = setTimeout(() => stop(o.ontimeout), o.timeout);
        const response = await fetcher(spec.url, {
          method: spec.method,
          headers: spec.headers,
          body: spec.method === "POST" ? o.data : undefined,
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          referrerPolicy: "no-referrer",
          signal: controller.signal,
        });
        if (ended) return;
        if (response.redirected || response.url !== spec.url) {
          stop(o.onerror, { error: "redirect" });
          return;
        }
        const result = {
          status: response.status,
          finalUrl: response.url,
          responseHeaders: [...response.headers].map(([k, v]) => k + ": " + v).join("\r\n"),
        };
        o.onreadystatechange?.({ ...result, readyState: 2 });
        if (ended) return;
        if (o.responseType === "stream") {
          clearTimeout(timer);
          o.onloadstart?.({ ...result, response: response.body });
          return;
        }
        const b = await boundedBody(response, spec.cap, o.onprogress);
        if (ended) return;
        const value =
          o.responseType === "arraybuffer"
            ? { response: b.buffer }
            : { responseText: new TextDecoder().decode(b) };
        ended = true;
        clearTimeout(timer);
        o.onload?.({ ...result, ...value });
      } catch (e) {
        if (ended) return;
        // Fetch does not expose trustworthy Chromium TLS/permission/redirect
        // codes. Do not convert ambiguous failures into a silent downgrade.
        stop(o.onerror, {
          diagnosticCode:
            e?.message === "Oversized response"
              ? "ERR_RESPONSE_TOO_LARGE"
              : "ERR_EXTENSION_NETWORK_UNKNOWN",
        });
      }
    })();
    return handle;
  }
  if (typeof module === "object" && module.exports)
    module.exports = { validateRequest, boundedBody, request };
  else {
    Object.defineProperty(globalThis, "StorePackValidateRequest", {
      value: validateRequest,
      writable: false,
      configurable: false,
    });
    Object.defineProperty(globalThis, "StorePackWingetFetch", {
      value: async (url) => {
        const result = await chrome.runtime.sendMessage({ type: "winget-fetch", url });
        if (!result?.ok) throw Error("Winget network unavailable");
        return { status: result.status, text: result.text };
      },
      writable: false,
      configurable: false,
    });
    Object.defineProperty(globalThis, "GM_xmlhttpRequest", {
      value: request,
      writable: false,
      configurable: false,
    });
    Object.defineProperty(globalThis, "StorePackOriginalHttpMode", {
      value: () => true,
      writable: false,
      configurable: false,
    });
    Object.defineProperty(globalThis, "StorePackLoadStub", {
      value: async (resource, size) => {
        if (
          !/^engines\/(?:x64|x86|arm64)\.deflate$/.test(resource) ||
          !Number.isInteger(size) ||
          size < 1 ||
          size > 8 * 1024 * 1024
        )
          throw Error("Invalid native resource");
        const url = chrome.runtime.getURL(resource),
          response = await fetch(url, { credentials: "omit", redirect: "error" });
        if (!response.ok || response.url !== url || response.redirected)
          throw Error("Native resource unavailable");
        return boundedBody(response, size);
      },
      writable: false,
      configurable: false,
    });
    Object.defineProperty(globalThis, "StorePackHttpPermission", {
      value: () => chrome.permissions.request({ origins: [httpPattern] }),
      writable: false,
      configurable: false,
    });
  }
})();
