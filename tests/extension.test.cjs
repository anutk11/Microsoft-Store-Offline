const test = require("node:test"),
  assert = require("node:assert/strict");
const { validateRequest, boundedBody, request } = require("../extension/transport.js");
const cdn = "https://tlu.dl.delivery.mp.microsoft.com/filestreamingservice/files/abc";
const catalog = "https://displaycatalog.mp.microsoft.com/v7.0/products/9WZDNCRFHVN5";
const range = {
  method: "GET",
  url: cdn,
  responseType: "arraybuffer",
  headers: { Range: "bytes=0-3", "Accept-Encoding": "identity" },
};
test("extension transport accepts only scoped metadata and bounded Microsoft payload requests", () => {
  assert.equal(validateRequest(range).cap, 4);
  assert.equal(validateRequest(range).headers.has("accept-encoding"), false);
  assert.equal(validateRequest({ url: catalog }).method, "GET");
  assert.equal(validateRequest({ ...range, url: cdn.replace("https:", "http:") }).http, true);
  assert.equal(
    validateRequest({ ...range, responseType: "stream", headers: { Range: "bytes=4-" } }).cap,
    16 * 1024 * 1024,
  );
  for (const bad of [
    { ...range, url: "https://evil.example/file" },
    { ...range, url: "https://tlu.dl.delivery.mp.microsoft.com.evil.example/file" },
    { ...range, url: cdn.replace("https:", "http:") + "/other" },
    { ...range, url: cdn.replace("https://", "https://user@") },
    { ...range, url: cdn + "#fragment" },
    { ...range, headers: { Range: "bytes=0-9999999999999999999" } },
    { ...range, headers: { Range: "bytes=0-20000000" } },
    { ...range, headers: { Range: "bytes=0-3", Authorization: "secret" } },
    { url: catalog, method: "POST", data: "x" },
    {
      url: "http://fe3.delivery.mp.microsoft.com/ClientWebService/client.asmx",
      method: "POST",
      data: "x",
    },
  ])
    assert.throws(() => validateRequest(bad));
});
function reply(bytes, url = cdn, headers = { "Content-Range": "bytes 0-3/4" }) {
  const r = new Response(new Uint8Array(bytes), { status: 206, headers });
  Object.defineProperty(r, "url", { value: url });
  return r;
}
function result(o, fetcher, permission) {
  return new Promise((resolve) =>
    request(
      {
        ...o,
        onload: (r) => resolve(["load", r]),
        onerror: (r) => resolve(["error", r]),
        ontimeout: () => resolve(["timeout"]),
        onabort: () => resolve(["abort"]),
      },
      fetcher,
      permission,
    ),
  );
}
test("extension fetch omits credentials, disallows redirects and checks body cap", async () => {
  let opts;
  const [kind, r] = await result(range, async (u, o) => {
    opts = o;
    return reply([1, 2, 3, 4]);
  });
  assert.equal(kind, "load");
  assert.deepEqual([...new Uint8Array(r.response)], [1, 2, 3, 4]);
  assert.equal(opts.credentials, "omit");
  assert.equal(opts.redirect, "error");
  assert.equal(opts.referrerPolicy, "no-referrer");
  assert.equal((await result(range, async () => reply([1, 2, 3, 4, 5])))[0], "error");
  assert.equal(
    (await result(range, async () => reply([1, 2, 3, 4], cdn + "?redirected")))[0],
    "error",
  );
});
test("HTTP permission refusal never sends request and ambiguous failures are not mislabeled", async () => {
  let sent = 0;
  const [kind, r] = await result(
    { ...range, url: cdn.replace("https:", "http:") },
    async () => {
      sent++;
    },
    async () => false,
  );
  assert.equal(kind, "error");
  assert.equal(r.error, "permission denied");
  assert.equal(sent, 0);
  const [k, e] = await result(range, async () => {
    throw TypeError("Failed to fetch");
  });
  assert.equal(k, "error");
  assert.equal(e.diagnosticCode, "ERR_EXTENSION_NETWORK_UNKNOWN");
});
test("abort interrupts active extension fetch without late success", async () => {
  let signal,
    loaded = false;
  const pending = new Promise((resolve) => {
    const h = request(
      {
        ...range,
        onload: () => {
          loaded = true;
        },
        onabort: resolve,
      },
      async (u, o) => {
        signal = o.signal;
        return new Promise(() => {});
      },
    );
    setTimeout(() => h.abort(), 5);
  });
  await pending;
  assert(signal.aborted);
  assert.equal(loaded, false);
});
test("stream response delivers reader without buffering payload", async () => {
  const r = await new Promise((resolve, reject) =>
    request(
      {
        ...range,
        responseType: "stream",
        headers: { Range: "bytes=0-" },
        onloadstart: resolve,
        onerror: reject,
      },
      async () => reply([1, 2, 3, 4]),
    ),
  );
  const reader = r.response.getReader();
  assert.deepEqual([...(await reader.read()).value], [1, 2, 3, 4]);
  assert((await reader.read()).done);
});

test("shared offline notices are conditional and cleared", () => {
  const { renderOfflineNotice } = require("../userscript/Microsoft-Store-Offline.user.js");
  const store = {},
    win32 = {},
    recommend = {};
  renderOfflineNotice(
    { compatible: 1, official: [{ compatibility: "match" }] },
    store,
    win32,
    recommend,
  );
  assert.equal(store.hidden, false);
  assert.match(store.textContent, /רישיון מקומי/);
  assert.equal(win32.hidden, false);
  assert.match(win32.textContent, /ClipSVC/);
  assert.match(win32.textContent, /Web Bootstrapper/);
  assert.equal(recommend.hidden, false);
  renderOfflineNotice(
    { compatible: 1, official: [{ compatibility: "different" }] },
    store,
    win32,
    recommend,
  );
  assert.equal(recommend.hidden, true);
  renderOfflineNotice({ compatible: 0, official: [] }, store, win32, recommend);
  for (const element of [store, win32, recommend]) {
    assert.equal(element.hidden, true);
    assert.equal(element.textContent, "");
  }
});

test("Winget transport is restricted to exact official repository, pinned paths and GET", () => {
  const sha = "a".repeat(40),
    api = "https://api.github.com/repos/microsoft/winget-pkgs/";
  const urls = [
    api + "git/ref/heads/master",
    api + "contents/manifests/m/Microsoft/Terminal?ref=" + sha,
    "https://raw.githubusercontent.com/microsoft/winget-pkgs/" +
      sha +
      "/manifests/m/Microsoft/Terminal/1.0/Microsoft.Terminal.installer.yaml",
  ];
  for (const url of urls) {
    assert.equal(validateRequest({ url }).github, true);
    assert.equal(validateRequest({ url }).cap, 2 * 1024 * 1024);
  }
  for (const url of [
    api + "contents/manifests/m?ref=master",
    api + "issues",
    api.replace("microsoft/", "evil/") + "git/ref/heads/master",
    urls[2].replace(sha, "master"),
    urls[2] + "?x=1",
    urls[2].replace("https:", "http:"),
  ])
    assert.throws(() => validateRequest({ url }));
  assert.throws(() => validateRequest({ url: urls[0], method: "POST" }));
  assert.throws(() => validateRequest({ url: urls[0], headers: { Authorization: "secret" } }));
});
