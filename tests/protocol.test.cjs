const test = require("node:test"),
  assert = require("node:assert/strict");
const f = require(
  process.env.STOREPACK_TEST_ENGINE
    ? require("node:path").resolve(process.env.STOREPACK_TEST_ENGINE)
    : "../userscript/Microsoft-Store-Offline.user.js",
);
test("FE3 HTTP CDN candidates upgrade without allowing other hosts or ports", () => {
  assert.equal(
    f.httpsCdnCandidate("http://tlu.dl.delivery.mp.microsoft.com/a?P1=123"),
    "https://tlu.dl.delivery.mp.microsoft.com/a?P1=123",
  );
  for (const u of [
    "http://example.org/a",
    "http://user@tlu.dl.delivery.mp.microsoft.com/a",
    "https://tlu.dl.delivery.mp.microsoft.com:444/a",
    "ftp://tlu.dl.delivery.mp.microsoft.com/a",
    "https://tlu.dl.delivery.mp.microsoft.com.evil.org/a",
  ])
    assert.equal(f.httpsCdnCandidate(u), null);
});
test("SHA256 metadata must be explicit and consistent", () => {
  const node = (v, alg = "SHA256") => ({
    localName: "AdditionalDigest",
    textContent: v,
    getAttribute: () => alg,
  });
  const file = (children, alg = "SHA1") => ({ children, getAttribute: () => alg });
  const h = "a".repeat(64),
    other = "b".repeat(64);
  assert.equal(f.fileSha256(file([node(h)]), "c".repeat(40)), h);
  assert.equal(f.fileSha256(file([node(h), node(other)]), "c".repeat(40)), null);
  assert.equal(f.fileSha256(file([], "SHA1"), h), null);
  assert.equal(f.fileSha256(file([], "SHA256"), h), h);
  assert.equal(f.fileSha256(file([node(h, "NotSHA256")]), "c".repeat(40)), null);
});

test("alternate catalog schema extracts only valid unique categories", () => {
  const id = "12345678-1234-1234-1234-123456789abc";
  assert.deepEqual(
    f.edgeCategories({
      Payload: {
        Skus: [
          { FulfillmentData: JSON.stringify({ WuCategoryId: id }) },
          { FulfillmentData: { WuCategoryId: id.toUpperCase() } },
          { FulfillmentData: "bad" },
        ],
      },
    }),
    [id],
  );
  assert.throws(() => f.edgeCategories({}));
});
test("catalog discovery falls back without credentials", async () => {
  const calls = [],
    id = "12345678-1234-1234-1234-123456789abc";
  const r = await f.discoverCatalog("9WZDNCRFJ3PT", "US", async (url) => {
    calls.push(url);
    if (url.includes("displaycatalog")) throw Error("HTTP 403");
    return { Payload: { Skus: [{ FulfillmentData: { WuCategoryId: id } }] } };
  });
  assert.equal(r.source, "StoreEdge products");
  assert.deepEqual(r.categories, [id]);
  assert.equal(calls.length, 2);
  assert.match(r.errors[0], /403/);
  await assert.rejects(
    f.discoverCatalog("9WZDNCRFJ3PT", "US", async () => {
      throw Error("HTTP 403");
    }),
    /StoreEdge products/,
  );
});

test("secured SOAP action uses FE3CR endpoint", () => {
  const id = "12345678-1234-1234-1234-123456789abc",
    now = "2026-12-09T20:00:00Z";
  const x = f.infoEnvelope(
    { updateId: id, revision: "1" },
    { data: "cookie", expires: "2026-12-09T21:00:00Z" },
    "US",
    id,
    now,
  );
  assert.equal(
    f.FE3_SECURED,
    "https://fe3cr.delivery.mp.microsoft.com/ClientWebService/client.asmx/secured",
  );
  assert.ok(x.includes(f.FE3_SECURED + "</a:To>"));
});
test("file location may match validated additional SHA256", () => {
  const digest = "a".repeat(40),
    sha256 = "b".repeat(64),
    url = "https://tlu.dl.delivery.mp.microsoft.com/a";
  assert.equal(
    f.matchLocations([{ kind: "msix", digest, sha256 }], [{ digest: sha256, url }])[0].url,
    url,
  );
  assert.equal(
    f.matchLocations([{ kind: "msix", digest, sha256: null }], [{ digest: sha256, url }])[0].url,
    null,
  );
});

test("GetCookie uses explicit empty anonymous MSA ticket and version 1.40", () => {
  const x = f.cookieEnvelope("12345678-1234-1234-1234-123456789abc", "2026-12-09T20:00:00Z");
  assert.match(x, /<TicketType Name="MSA" Version="1.0" Policy="MBI_SSL"><User\/><\/TicketType>/);
  assert.match(x, /<oldCookie\/>/);
  assert.match(x, /<protocolVersion>1\.40<\/protocolVersion>/);
  assert.doesNotMatch(x, /<User>[^<]+/);
});

test("HTTP payload opt-in requires exact original allowlisted URL and trusted SHA256", () => {
  const http =
      "http://tlu.dl.delivery.mp.microsoft.com/filestreamingservice/files/abc-123?P1=9999999999",
    url = http.replace("http:", "https:");
  const item = { kind: "msix", url, httpUrl: http, sha256: "b".repeat(64) };
  assert.equal(f.originalHttpCdn(http), http);
  assert.equal(f.payloadUrl(item), url);
  assert.equal(f.payloadUrl(item, true), http);
  assert.equal(f.payloadUrl({ ...item, sha256: null }, true), url);
  assert.equal(f.payloadUrl({ ...item, httpUrl: null }, true), url);
  for (const bad of [
    "http://example.com/filestreamingservice/files/a",
    "http://tlu.dl.delivery.mp.microsoft.com:8080/filestreamingservice/files/a",
    "http://user@tlu.dl.delivery.mp.microsoft.com/filestreamingservice/files/a",
    "http://tlu.dl.delivery.mp.microsoft.com/a",
  ])
    assert.equal(f.originalHttpCdn(bad), null);
  const got = f.matchLocations(
    [{ kind: "msix", digest: "a".repeat(40), sha256: item.sha256 }],
    [{ digest: "a".repeat(40), url, httpUrl: http }],
  )[0];
  assert.equal(got.httpUrl, http);
});
test("HTTP response must match the exact original URL", () => {
  const url = "http://tlu.dl.delivery.mp.microsoft.com/filestreamingservice/files/abc",
    r = {
      status: 206,
      finalUrl: url,
      responseHeaders: "Content-Range: bytes 0-2/3",
      response: new ArrayBuffer(3),
    };
  assert.equal(f.rangeReply(r, 0, 2, 3, url).length, 3);
  assert.throws(() => f.rangeReply(r, 0, 2, 3));
  assert.throws(() => f.rangeReply({ ...r, finalUrl: url + "?new=1" }, 0, 2, 3, url));
});

test("range accepts genuine foreign-realm ArrayBuffer, rejects spoofed or wrong-length values", () => {
  const vm = require("node:vm");
  const b = vm.runInNewContext("new Uint8Array([1,2,3]).buffer");
  assert.equal(b instanceof ArrayBuffer, false);
  const url = "https://tlu.dl.delivery.mp.microsoft.com/a";
  const r = {
    status: 206,
    finalUrl: url,
    responseHeaders: "Content-Range: bytes 0-2/3",
    response: b,
  };
  assert.deepEqual([...f.rangeReply(r, 0, 2, 3)], [1, 2, 3]);
  assert.throws(
    () => f.rangeReply({ ...r, response: new ArrayBuffer(2) }, 0, 2, 3),
    /expected 3 bytes, received 2/,
  );
  assert.throws(
    () =>
      f.rangeReply(
        { ...r, response: { byteLength: 3, [Symbol.toStringTag]: "ArrayBuffer" } },
        0,
        2,
        3,
      ),
    /not an ArrayBuffer/,
  );
  assert.throws(
    () => f.rangeReply({ ...r, response: new Uint8Array(3) }, 0, 2, 3),
    /not an ArrayBuffer/,
  );
});
test("main selector for known product excludes framework candidates while retaining pool indices", () => {
  const base = {
    name: "app.msix",
    kind: "msix",
    url: "https://tlu.dl.delivery.mp.microsoft.com/a",
    sha256: "a".repeat(64),
  };
  const rows = [
    { ...base, identifier: "Microsoft.UI.Xaml.2.4_2.42007.9001.0_x64__8wekyb3d8bbwe" },
    { ...base, identifier: "Microsoft.WindowsCalculator_10.0.0.0_x64__8wekyb3d8bbwe" },
    {
      ...base,
      name: "app.msixbundle",
      identifier: "Microsoft.WindowsCalculator_2021.2607.0.0_neutral_~_8wekyb3d8bbwe",
    },
  ];
  assert.deepEqual(f.mainChoices(rows, "Microsoft.WindowsCalculator", "x64"), [2, 1]);
  assert.deepEqual(f.mainChoices(rows, "Microsoft.WindowsCalculator", "arm64"), [2]);
  assert.deepEqual(f.mainChoices(rows, null, "x64"), [0, 1, 2]);
});

test("range diagnostics identify transport without exposing signed URL or server content", () => {
  const url = "http://tlu.dl.delivery.mp.microsoft.com/filestreamingservice/files/abc?P1=secret";
  assert.equal(
    f.rangeNetworkDetail({ status: 0, error: "net::ERR_BLOCKED_BY_CLIENT " + url }, url),
    "http://tlu.dl.delivery.mp.microsoft.com; status 0; ERR_BLOCKED_BY_CLIENT",
  );
  assert.equal(
    f.rangeNetworkDetail({ status: 0, error: "@connect permission denied " + url }, url),
    "http://tlu.dl.delivery.mp.microsoft.com; status 0; permission denied",
  );
  assert.equal(
    f.rangeNetworkDetail({ status: 403, error: "arbitrary response body secret" }, url),
    "http://tlu.dl.delivery.mp.microsoft.com; status 403",
  );
});

test("catalog binding uses category-scoped full package family and refuses conflicts", () => {
  const cat = "12345678-1234-1234-1234-123456789abc",
    pfn = "Example.App_8wekyb3d8bbwe";
  const sku = (d) => ({ FulfillmentData: d });
  const data = { WuCategoryId: cat, PackageFamilyName: pfn };
  const b = {
    Payload: {
      Skus: [
        sku(data),
        sku(JSON.stringify(data)),
        sku({ PackageFamilyName: "Other.App_8wekyb3d8bbwe" }),
        sku({ WuCategoryId: cat, PackageFamilyName: "bad" }),
      ],
    },
  };
  assert.deepEqual(f.catalogFamilies(b, "StoreEdge"), [pfn.toLowerCase()]);
  assert.deepEqual(
    f.catalogFamilies(
      { Product: { DisplaySkuAvailabilities: [{ Sku: { Properties: sku(data) } }] } },
      "DisplayCatalog",
    ),
    [pfn.toLowerCase()],
  );
  assert.deepEqual(f.selectProductBinding("UNKNOWN", [pfn.toLowerCase()]), {
    family: pfn.toLowerCase(),
    source: "catalog",
  });
  assert.equal(
    f.selectProductBinding("UNKNOWN", [pfn.toLowerCase(), "other.app_8wekyb3d8bbwe"]).family,
    null,
  );
  assert.equal(f.selectProductBinding("9WZDNCRFHVN5", [pfn.toLowerCase()]).source, "conflict");
  assert.equal(
    f.selectProductBinding("9WZDNCRFHVN5", []).family,
    "Microsoft.WindowsCalculator_8wekyb3d8bbwe",
  );
  assert.equal(f.selectProductBinding("UNKNOWN", []).family, null);
});
test("full-family ranking excludes same-name packages of a different publisher", () => {
  const base = {
    name: "app.msix",
    kind: "msix",
    url: "https://tlu.dl.delivery.mp.microsoft.com/a",
    sha256: "a".repeat(64),
  };
  const rows = [
    { ...base, identifier: "Example.App_9.0.0.0_x64__0000000000000" },
    { ...base, identifier: "Example.App_1.0.0.0_x64__8wekyb3d8bbwe" },
  ];
  assert.deepEqual(f.mainChoices(rows, "example.app_8wekyb3d8bbwe", "x64"), [1]);
  assert.deepEqual(f.mainChoices(rows, "Example.App", "x64"), [0, 1]);
});

test("FE3 target profile uses explicit architecture, Windows version and locale", () => {
  const cat = "12345678-1234-1234-1234-123456789abc",
    uuid = cat,
    now = "2026-12-09T20:00:00Z",
    cookie = { data: "cookie", expires: "2026-12-09T21:00:00Z" };
  assert.match(
    f.deviceAttributes("IL", "arm64", "10.0.26100.0"),
    /OSArchitecture=ARM64;OSVersion=10\.0\.26100\.0;/,
  );
  assert.match(
    f.deviceAttributes("IL", "arm64", "10.0.26100.0"),
    /InstallLanguage=he-IL;OSUILocale=he-IL;/,
  );
  assert.match(
    f.deviceAttributes("US", "x86", "10.0.19045.0"),
    /OSArchitecture=x86;OSVersion=10\.0\.19045\.0;/,
  );
  assert.doesNotMatch(
    f.syncEnvelope(cat, cookie, "IL", uuid, now, "arm64", "10.0.26100.0"),
    /en-IL/,
  );
  assert.match(
    f.infoEnvelope(
      { updateId: cat, revision: "1" },
      cookie,
      "IL",
      uuid,
      now,
      "arm64",
      "10.0.26100.0",
    ),
    /OSArchitecture=ARM64/,
  );
  assert.throws(() => f.targetProfile("IL", "invalid", "10.0.26100.0"));
  assert.throws(() => f.targetProfile("IL", "x64", "10.0.99999.0"));
  assert.equal(
    new URL(f.endpoints("9WZDNCRFHVN5", "IL").edgeCatalog).searchParams.get("locale"),
    "he-il",
  );
});
test("bounded retry only for transient failures, never integrity or permission failures", async () => {
  let count = 0;
  const delays = [];
  const got = await f.readWithRetry(
    async () => {
      if (++count < 4) throw Error("Range timeout");
      return "ok";
    },
    () => false,
    async (ms) => delays.push(ms),
  );
  assert.equal(got, "ok");
  assert.equal(count, 4);
  assert.deepEqual(delays, [500, 1000, 2000]);
  count = 0;
  await assert.rejects(
    f.readWithRetry(
      async () => {
        count++;
        throw Error("Content-Range mismatch");
      },
      () => false,
      async () => {},
    ),
    /Content-Range/,
  );
  assert.equal(count, 1);
  count = 0;
  await assert.rejects(
    f.readWithRetry(
      async () => {
        count++;
        throw Error("Range network error (https://example; permission denied)");
      },
      () => false,
      async () => {},
    ),
    /permission denied/,
  );
  assert.equal(count, 1);
  count = 0;
  await assert.rejects(
    f.readWithRetry(
      async () => {
        count++;
        throw Error("Range timeout");
      },
      () => false,
      async () => {},
    ),
    /Range timeout/,
  );
  assert.equal(count, 4);
  let cancelled = false;
  await assert.rejects(
    f.readWithRetry(
      async () => {
        throw Error("Range timeout");
      },
      () => cancelled,
      async () => {
        cancelled = true;
      },
    ),
    /Download cancelled/,
  );
});

test("Win32 offers are visible separately and never treated as MSIX payloads", () => {
  const installer = { kind: "win32", type: "exe", url: "https://vendor.example/setup.exe" };
  const offers = f.classifyOffers(
    [
      installer,
      { ...installer, url: "http://vendor.example/setup.exe" },
      { ...installer, kind: "msix" },
    ],
    [],
    null,
    "x64",
  );
  assert.deepEqual(offers.official, [{ ...installer, compatibility: "unknown" }]);
  assert.equal(offers.compatible, 0);
  assert.equal(offers.encryptedOnly, false);
});
test("encrypted main product cannot be mistaken for a downloadable framework", () => {
  const family = "example.app_8wekyb3d8bbwe",
    base = {
      name: "app.msix",
      kind: "msix",
      url: "https://tlu.dl.delivery.mp.microsoft.com/a",
      sha256: "a".repeat(64),
    };
  const encrypted = {
    kind: "encrypted",
    name: "app.emsixbundle",
    identifier: "Example.App_1.0.0.0_neutral_~_8wekyb3d8bbwe",
    url: null,
  };
  const dep = { ...base, identifier: "Example.Framework_1.0.0.0_x64__8wekyb3d8bbwe" };
  const offers = f.classifyOffers([], [encrypted, dep], family, "x64");
  assert.equal(offers.encryptedOnly, true);
  assert.equal(offers.compatible, 0);
  const clear = { ...base, identifier: "Example.App_1.0.0.0_x64__8wekyb3d8bbwe" };
  assert.equal(f.classifyOffers([], [encrypted, dep, clear], family, "x64").encryptedOnly, false);
  assert.equal(f.classifyOffers([], [encrypted, dep], null, "x64").encryptedOnly, false);
});

const renewalFixture = () => {
  const cat = "12345678-1234-1234-1234-123456789abc",
    identity = "Example.App_1.0.0.0_x64__8wekyb3d8bbwe";
  const item = {
    kind: "msix",
    file: "main.msix",
    identity,
    size: 4 * 1024 * 1024 + 3,
    updateId: cat,
    revision: "1",
    digest: "a".repeat(40),
    sha256: "b".repeat(64),
    url: "https://tlu.dl.delivery.mp.microsoft.com/filestreamingservice/files/abc",
    allowHttp: false,
    origin: { categories: [cat], market: "US", arch: "x64", os: "10.0.22621.1" },
  };
  const row = {
    ...item,
    name: "original.msix",
    identifier: identity,
    url: item.url + "?P1=9999999999",
    httpUrl: item.url.replace("https:", "http:") + "?P1=9999999999",
  };
  return { item, row };
};
test("renewal preserves exact original revision, both digests, size, identity and HTTPS mode", () => {
  const { item, row } = renewalFixture();
  const renewed = f.renewedPayload({ ...item, allowHttp: true }, [row]);
  assert.equal(renewed.url, row.url);
  assert.equal(renewed.allowHttp, false);
  for (const patch of [
    { size: 1 },
    { sha256: "c".repeat(64) },
    { digest: "d".repeat(40) },
    { revision: "2" },
    { identifier: "Other.App_1.0.0.0_x64__8wekyb3d8bbwe" },
    { name: "original.appx" },
    { kind: "encrypted" },
  ]) {
    assert.throws(() => f.renewedPayload(item, [{ ...row, ...patch }]), /exact original/);
  }
  assert.throws(() => f.renewedPayload(item, [row, row]), /exact original/);
  assert.throws(() => f.renewedPayload(item, [{ ...row, url: item.url + "?P1=1" }]), /expired/);
  assert.equal(f.urlExpired(item.url + "?P1=100", 99000, 30000), true);
});
test("chunk renewal resumes at committed offset, not beginning of package", async () => {
  const { item, row } = renewalFixture(),
    offsets = [],
    events = [];
  let renewed = false,
    count = 0;
  const options = {
    makeSource: (current) => ({
      async read(p, n) {
        offsets.push(p);
        if (p > 0 && !renewed) throw Error("Server did not honor HTTP Range (status 403)");
        return new Uint8Array(n).fill(p === 0 ? 1 : 2);
      },
    }),
    renew: async (old) => {
      count++;
      renewed = true;
      return f.renewedPayload(old, [row]);
    },
    wait: async () => {},
  };
  const stream = f.downloadChunks(
    item,
    (p) => events.push(p),
    () => false,
    options,
  );
  const first = await stream.next();
  assert.equal(first.value.length, 4 * 1024 * 1024);
  assert.deepEqual(events, []);
  const second = await stream.next();
  assert.deepEqual([...second.value], [2, 2, 2]);
  assert.deepEqual(events, [4 * 1024 * 1024]);
  assert.equal((await stream.next()).done, true);
  assert.equal(count, 1);
  assert.deepEqual(offsets, [0, 4 * 1024 * 1024, 4 * 1024 * 1024]);
  assert.deepEqual(events, [4 * 1024 * 1024, item.size]);
});
test("integrity failure never renews or restarts download", async () => {
  const { item } = renewalFixture();
  let renewals = 0;
  const gen = f.downloadChunks(
    item,
    () => {},
    () => false,
    {
      makeSource: () => ({
        async read() {
          throw Error("Content-Range mismatch");
        },
      }),
      renew: async () => {
        renewals++;
      },
      wait: async () => {},
    },
  );
  await assert.rejects(gen.next(), /Content-Range mismatch/);
  assert.equal(renewals, 0);
});

test("focused renewal matches original digest without replacing trusted metadata", async () => {
  const { item, row } = renewalFixture();
  let requested;
  const next = await f.renewPayload(item, async (x) => {
    requested = x;
    return [{ digest: item.digest, url: row.url, httpUrl: row.httpUrl }];
  });
  assert.equal(requested.updateId, item.updateId);
  assert.equal(requested.revision, item.revision);
  assert.equal(next.sha256, item.sha256);
  assert.equal(next.identity, item.identity);
  assert.equal(next.size, item.size);
  assert.equal(next.url, row.url);
  await assert.rejects(
    f.renewPayload(item, async () => [{ digest: "f".repeat(40), url: row.url }]),
    /unavailable/,
  );
});
test("stream header validation rejects 200 on resume, wrong range, encoding and redirect", () => {
  const { item } = renewalFixture(),
    url = item.url;
  const good = {
    status: 206,
    finalUrl: url,
    responseHeaders:
      "Content-Range: bytes 2-" +
      (item.size - 1) +
      "/" +
      item.size +
      "\r\nContent-Length: " +
      (item.size - 2),
  };
  assert.doesNotThrow(() => f.streamHeaders(good, 2, item.size, url));
  assert.throws(() => f.streamHeaders({ ...good, status: 200 }, 2, item.size, url), /status 200/);
  assert.throws(
    () =>
      f.streamHeaders(
        { ...good, responseHeaders: good.responseHeaders.replace("bytes 2-", "bytes 0-") },
        2,
        item.size,
        url,
      ),
    /Content-Range/,
  );
  assert.throws(
    () =>
      f.streamHeaders(
        { ...good, responseHeaders: good.responseHeaders + "\r\nContent-Encoding: gzip" },
        2,
        item.size,
        url,
      ),
    /Encoded/,
  );
  assert.throws(
    () => f.streamHeaders({ ...good, finalUrl: "https://example.org/a" }, 2, item.size, url),
    /host or redirect/,
  );
  assert.throws(
    () =>
      f.streamHeaders(
        { ...good, responseHeaders: good.responseHeaders + "\r\nContent-Length: 2" },
        2,
        item.size,
        url,
      ),
    /Duplicate/,
  );
  assert.doesNotThrow(() =>
    f.streamHeaders(
      { status: 200, finalUrl: url, responseHeaders: "Content-Length: " + item.size },
      0,
      item.size,
      url,
    ),
  );
});
test("stream coalescing enforces exact remaining size and discards uncommitted partial data", async () => {
  let closed;
  const chunks = [new Uint8Array([1, 2]), new Uint8Array([3, 4, 5]), new Uint8Array([6, 7])];
  const session = {
    read: async () => (chunks.length ? { value: chunks.shift(), done: false } : { done: true }),
    close: (x) => {
      closed = x;
    },
  };
  const out = [];
  for await (const b of f.coalescedStream(session, 7, () => false, 3)) out.push([...b]);
  assert.deepEqual(out, [[1, 2, 3], [4, 5, 6], [7]]);
  assert.equal(closed, false);
  const over = {
    read: async () => ({ value: new Uint8Array(4), done: false }),
    close: (x) => {
      closed = x;
    },
  };
  await assert.rejects(f.coalescedStream(over, 3, () => false, 3).next(), /Download size mismatch/);
  assert.equal(closed, true);
});
test("stream resumes at committed boundary after interruption, dropping buffered tail", async () => {
  const { item } = renewalFixture(),
    size = 1024 * 1024 + 7,
    offsets = [],
    events = [],
    closures = [];
  const target = { ...item, size };
  const options = {
    stream: true,
    wait: async () => {},
    openStream: async (_, start) => {
      offsets.push(start);
      let calls = 0;
      return {
        async read() {
          calls++;
          if (start === 0) {
            if (calls === 1) return { done: false, value: new Uint8Array(1024 * 1024 + 2).fill(1) };
            throw Error("Stream interrupted");
          }
          return calls === 1 ? { done: false, value: new Uint8Array(7).fill(2) } : { done: true };
        },
        close: (abort) => closures.push(abort),
      };
    },
  };
  const it = f.downloadChunks(
    target,
    (p) => events.push(p),
    () => false,
    options,
  );
  assert.equal((await it.next()).value.length, 1024 * 1024);
  assert.deepEqual(events, []);
  assert.deepEqual([...(await it.next()).value], Array(7).fill(2));
  assert.equal((await it.next()).done, true);
  assert.deepEqual(offsets, [0, 1024 * 1024]);
  assert.deepEqual(events, [1024 * 1024, size]);
  assert.deepEqual(closures, [true, false]);
});
test("unsupported stream falls back at current offset, but invalid headers never fall back", async () => {
  const { item } = renewalFixture(),
    target = { ...item, size: 3 };
  let ranges = 0;
  const options = {
    stream: true,
    openStream: async () => {
      throw Error("Stream initialization unavailable");
    },
    makeSource: () => ({
      read: async (p, n) => {
        ranges++;
        assert.equal(p, 0);
        return new Uint8Array(n);
      },
    }),
  };
  const out = [];
  for await (const b of f.downloadChunks(
    target,
    () => {},
    () => false,
    options,
  ))
    out.push(b.length);
  assert.deepEqual(out, [3]);
  assert.equal(ranges, 1);
  await assert.rejects(
    f
      .downloadChunks(
        target,
        () => {},
        () => false,
        {
          ...options,
          openStream: async () => {
            throw Error("Stream Content-Range mismatch");
          },
        },
      )
      .next(),
    /Content-Range/,
  );
  assert.equal(ranges, 1);
});
test("idle watchdog aborts stream and cancels reader", async () => {
  const { item } = renewalFixture(),
    target = { ...item, size: 3 };
  let aborted = 0,
    cancelled = 0;
  const request = (o) => {
    o.onloadstart({
      status: 206,
      finalUrl: target.url,
      responseHeaders: "Content-Range: bytes 0-2/3",
      response: {
        getReader: () => ({
          read: () => new Promise(() => {}),
          cancel: () => {
            cancelled++;
            return Promise.resolve();
          },
        }),
      },
    });
    return {
      abort() {
        aborted++;
      },
    };
  };
  const session = await f.openRangeStream(target, 0, () => false, request, 5);
  await assert.rejects(session.read(), /Stream idle timeout/);
  assert.equal(aborted, 1);
  assert.equal(cancelled, 1);
});

test("generic network failures retry with bounds but explicit policy or TLS failures do not", () => {
  for (const prefix of ["Range", "Stream"]) {
    for (const detail of [
      "",
      "; status 0",
      "; status 0; fetch failed",
      "; ERR_INTERNET_DISCONNECTED",
    ]) {
      assert.equal(
        f.transientNetworkDetail(prefix + " network error (https://example" + detail + ")", prefix),
        true,
      );
    }
    for (const detail of [
      "; status 0; TLS error",
      "; status 0; permission denied",
      "; ERR_CERT_COMMON_NAME_INVALID",
      "; ERR_BLOCKED_BY_CLIENT",
      "; status 403",
      "; redirect",
    ]) {
      assert.equal(
        f.transientNetworkDetail(prefix + " network error (https://example" + detail + ")", prefix),
        false,
      );
    }
  }
});
test("FE3 session cookie must retain at least one minute of validity", () => {
  const now = 1000000;
  assert.equal(
    f.usableCookie({ data: "x", expires: new Date(now + 61000).toISOString() }, now),
    true,
  );
  assert.equal(
    f.usableCookie({ data: "x", expires: new Date(now + 59000).toISOString() }, now),
    false,
  );
  assert.equal(
    f.usableCookie({ data: "", expires: new Date(now + 61000).toISOString() }, now),
    false,
  );
});
test("cancellation rejects a pending stream read without waiting for idle watchdog", async () => {
  const { item } = renewalFixture(),
    target = { ...item, size: 3 };
  let aborted = 0,
    readerCancelled = 0,
    stop = false;
  const request = (o) => {
    o.onloadstart({
      status: 206,
      finalUrl: target.url,
      responseHeaders: "Content-Range: bytes 0-2/3",
      response: {
        getReader: () => ({
          read: () => new Promise(() => {}),
          cancel: () => {
            readerCancelled++;
            return Promise.resolve();
          },
        }),
      },
    });
    return {
      abort() {
        aborted++;
      },
    };
  };
  const session = await f.openRangeStream(target, 0, () => stop, request, 30000);
  const pending = session.read();
  stop = true;
  await assert.rejects(pending, /Download cancelled/);
  assert.equal(aborted, 1);
  assert.equal(readerCancelled, 1);
});
test("renewal cannot loop on a permanent 403 at the same offset", async () => {
  const { item, row } = renewalFixture();
  let calls = 0;
  const gen = f.downloadChunks(
    item,
    () => {},
    () => false,
    {
      makeSource: () => ({
        async read() {
          throw Error("Server did not honor HTTP Range (status 403)");
        },
      }),
      renew: async (old) => {
        calls++;
        return f.renewedPayload(old, [row]);
      },
      wait: async () => {},
    },
  );
  await assert.rejects(gen.next(), /limit reached/);
  assert.equal(calls, 2);
});
test("interrupted stream produces byte-identical ZIP64 archive, with hash and CRC verified", async () => {
  const { item } = renewalFixture(),
    size = 2 * 1024 * 1024 + 7,
    bytes = new Uint8Array(size);
  bytes.fill(1, 0, 1024 * 1024);
  bytes.fill(2, 1024 * 1024);
  const proofStart = 1024 * 1024 + 100 * 1024,
    proofLength = 400 * 1024;
  const target = {
    ...item,
    size,
    sha256: new f.Sha256().update(bytes).finish(),
    ranges: [
      {
        offset: proofStart,
        length: proofLength,
        sha256: new f.Sha256()
          .update(bytes.subarray(proofStart, proofStart + proofLength))
          .finish(),
      },
    ],
  };
  const offsets = [];
  const options = {
    stream: true,
    wait: async () => {},
    openStream: async (_, start) => {
      offsets.push(start);
      let calls = 0;
      return {
        async read() {
          calls++;
          if (start === 0) {
            if (calls === 1)
              return { done: false, value: bytes.slice(0, 1024 * 1024 + 300 * 1024) };
            throw Error("Stream interrupted");
          }
          return calls === 1 ? { done: false, value: bytes.slice(start) } : { done: true };
        },
        close() {},
      };
    },
  };
  const build = async (source) => {
    const out = [];
    await f.buildArchive(
      { write: async (b) => out.push(Buffer.from(b)) },
      new Uint8Array([77, 90]),
      [target],
      source,
    );
    return Buffer.concat(out);
  };
  const expected = await build(async function* () {
    yield bytes;
  });
  const actual = await build((item, notify, cancelled) =>
    f.downloadChunks(item, notify, cancelled, options),
  );
  assert.deepEqual(actual, expected);
  assert.deepEqual(offsets, [0, 1024 * 1024]);
});

test("backoff cancellation interrupts a pending wait without another read", async () => {
  let count = 0,
    stop = false;
  const result = f.readWithRetry(
    async () => {
      count++;
      throw Error("Range timeout");
    },
    () => stop,
    () => new Promise(() => {}),
  );
  setTimeout(() => {
    stop = true;
  }, 10);
  await assert.rejects(result, /Download cancelled/);
  assert.equal(count, 1);
});
test("explicit cookie fault refreshes once; other faults do not retry", async () => {
  const gets = [],
    sends = [],
    clears = [];
  const get = async (force) => {
    gets.push(force);
    return force ? "fresh" : "cached";
  };
  const result = await f.withFreshCookieRetry(
    get,
    async (c) => {
      sends.push(c);
      if (c === "cached") throw Error("HTTP 500 (SOAP s:Sender/wu:InvalidCookie)");
      return "ok";
    },
    (c) => clears.push(c),
  );
  assert.equal(result, "ok");
  assert.deepEqual(gets, [false, true]);
  assert.deepEqual(sends, ["cached", "fresh"]);
  assert.deepEqual(clears, ["cached"]);
  gets.length = 0;
  await assert.rejects(
    f.withFreshCookieRetry(
      get,
      async () => {
        throw Error("HTTP 500 (SOAP s:Sender/wu:CookieExpired)");
      },
      () => {},
    ),
    /CookieExpired/,
  );
  assert.deepEqual(gets, [false, true]);
  gets.length = 0;
  await assert.rejects(
    f.withFreshCookieRetry(
      get,
      async () => {
        throw Error("HTTP 403");
      },
      () => {},
    ),
    /403/,
  );
  assert.deepEqual(gets, [false]);
});
function lazyFixture() {
  const publisher = "CN=Test",
    p = f.publisherId(publisher),
    os = "10.0.26100.0";
  const dep = (name, min = "1.0.0.0") => ({ name, publisher, min, optional: false });
  const entry = (name, v, requirements = [], framework = true) => ({
    manifest: {
      name,
      publisher,
      version: v,
      architecture: "x64",
      framework,
      resource: false,
      unsupported: [],
      families: [{ name: "Windows.Desktop", min: "10.0.0.0" }],
      requirements,
    },
    file: {
      kind: "msix",
      name: "a.msix",
      identifier: name + "_" + v + "_x64__" + p,
      architecture: "x64",
      url: "https://tlu.dl.delivery.mp.microsoft.com/a",
    },
  });
  return { dep, entry, os };
}
test("lazy dependency inspection skips older versions after a complete verified graph", async () => {
  const { dep, entry, os } = lazyFixture(),
    main = entry("Example.App", "1.0.0.0", [dep("Example.Lib")], false);
  const older = entry("Example.Lib", "1.0.0.0"),
    newer = entry("Example.Lib", "2.0.0.0");
  const calls = [];
  const result = await f.lazyDependencyPlan(
    main,
    [older.file, newer.file],
    "x64",
    os,
    async (file) => {
      calls.push(file);
      assert.equal(file, newer.file);
      return newer;
    },
  );
  assert.deepEqual(calls, [newer.file]);
  assert.deepEqual(result.dependencies, [newer]);
  assert.deepEqual(result.warnings, []);
});
test("lazy resolver backtracks when a newer framework graph is unsatisfiable", async () => {
  const { dep, entry, os } = lazyFixture(),
    main = entry("Example.App", "1.0.0.0", [dep("Example.Lib")], false);
  const older = entry("Example.Lib", "1.0.0.0"),
    newer = entry("Example.Lib", "2.0.0.0", [dep("Missing.Lib")]);
  const map = new Map([
    [older.file, older],
    [newer.file, newer],
  ]);
  const result = await f.lazyDependencyPlan(
    main,
    [older.file, newer.file],
    "x64",
    os,
    async (file) => map.get(file),
  );
  assert.deepEqual(result.dependencies, [older]);
  assert.deepEqual(result.warnings, []);
});
test("unreadable newer or unknown identity remains blocking; irrelevant publisher is skipped", async () => {
  const { dep, entry, os } = lazyFixture(),
    main = entry("Example.App", "1.0.0.0", [dep("Example.Lib")], false);
  const older = entry("Example.Lib", "1.0.0.0"),
    newer = entry("Example.Lib", "2.0.0.0");
  const wrong = {
    ...newer.file,
    identifier: newer.file.identifier.replace(/[^_]+$/, "0000000000000"),
  };
  const unknown = { ...newer.file, identifier: "Example.Lib_unknown" };
  const calls = [];
  const result = await f.lazyDependencyPlan(
    main,
    [wrong, unknown, older.file, newer.file],
    "x64",
    os,
    async (file) => {
      calls.push(file);
      if (file === newer.file) throw Error("Range timeout");
      return older;
    },
  );
  assert.deepEqual(calls, [newer.file, older.file]);
  assert.equal(result.warnings.length, 2);
  assert.deepEqual(result.dependencies, [older]);
});

test("planning prefers HTTPS and only chooses original HTTP after consent and eligible failure", async () => {
  const { item, row } = renewalFixture(),
    file = { ...item, httpUrl: row.httpUrl };
  let calls = 0;
  const ok = () => ({
    async read() {
      calls++;
      return new Uint8Array([80, 75, 3, 4]);
    },
  });
  assert.equal(await f.choosePayloadTransport(file, {}, false, ok), false);
  assert.equal(calls, 0);
  assert.equal(await f.choosePayloadTransport(file, {}, true, ok), false);
  assert.equal(calls, 1);
  const fail = (message) => () => ({
    async read() {
      throw Error(message);
    },
  });
  assert.equal(
    await f.choosePayloadTransport(
      file,
      {},
      true,
      fail("Range network error (https://example; status 0; ERR_TLS_CERT_ALTNAME_INVALID)"),
    ),
    true,
  );
  assert.equal(await f.choosePayloadTransport(file, {}, true, fail("Range timeout")), true);
  for (const msg of [
    "Content-Range mismatch",
    "Range network error (https://example; permission denied)",
    "Unexpected range response host or redirect",
    "Encoded range response",
  ]) {
    await assert.rejects(f.choosePayloadTransport(file, {}, true, fail(msg)));
  }
  assert.equal(
    await f.choosePayloadTransport({ ...file, httpUrl: "http://attacker.example/a" }, {}, true, ok),
    false,
  );
  await assert.rejects(
    f.choosePayloadTransport(file, {}, true, () => ({ read: async () => new Uint8Array(4) })),
    /ZIP local header/,
  );
});

test("active range request aborts immediately when cancellation is observed", async () => {
  const { item } = renewalFixture();
  let stop = false,
    aborted = 0,
    opts;
  const src = f.rangeSource(
    item,
    { requests: 1, bytes: 3 },
    false,
    () => stop,
    (o) => {
      opts = o;
      return {
        abort() {
          aborted++;
          o.onabort?.();
        },
      };
    },
  );
  const pending = src.read(0, 3);
  stop = true;
  await assert.rejects(pending, /Download cancelled/);
  assert.equal(aborted, 1);
  // Late extension callbacks after abort must be ignored.
  opts.onload({ status: 206, response: new ArrayBuffer(3) });
});
test("already cancelled range never opens a network request", async () => {
  const { item } = renewalFixture();
  let opened = 0;
  const budget = { requests: 1, bytes: 3 };
  const src = f.rangeSource(
    item,
    budget,
    false,
    () => true,
    () => {
      opened++;
    },
  );
  await assert.rejects(src.read(0, 3), /Download cancelled/);
  assert.equal(opened, 0);
  assert.equal(budget.requests, 1);
});
test("range response after cancellation cannot become a committed chunk", async () => {
  const { item } = renewalFixture();
  let cancelled = false,
    aborted = 0,
    opts;
  const source = f.rangeSource(
    item,
    { requests: 1, bytes: 3 },
    false,
    () => cancelled,
    (o) => {
      opts = o;
      return {
        abort() {
          aborted++;
        },
      };
    },
  );
  const pending = source.read(0, 3);
  cancelled = true;
  opts.onload({ status: 206, response: new ArrayBuffer(3) });
  await assert.rejects(pending, /Download cancelled/);
  assert.equal(aborted, 1);
});

test("observed CDN internal TLS alert permits only consent-gated original HTTP", async () => {
  const { item, row } = renewalFixture(),
    file = { ...item, httpUrl: row.httpUrl };
  const error = Error(
    "Range network error (https://tlu.dl.delivery.mp.microsoft.com; ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR)",
  );
  let calls = 0;
  const fail = () => ({
    async read() {
      calls++;
      throw error;
    },
  });
  assert.equal(await f.choosePayloadTransport(file, {}, false, fail), false);
  assert.equal(calls, 0);
  assert.equal(await f.choosePayloadTransport(file, {}, true, fail), true);
  assert.equal(calls, 1);
  assert.equal(f.transientRangeError(error), false);
  const mixed = f.rangeNetworkDetail(
    { message: "ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR; permission denied" },
    file.url,
  );
  assert.match(mixed, /permission denied/);
  assert.equal(f.eligibleHttpFallback(Error("Range network error (" + mixed + ")")), false);
});

test("failed metadata in an abandoned newer transitive branch remains blocking", async () => {
  const { dep, entry, os } = lazyFixture(),
    main = entry("Example.App", "1.0.0.0", [dep("Example.Lib")], false);
  const older = entry("Example.Lib", "1.0.0.0"),
    newer = entry("Example.Lib", "2.0.0.0", [dep("Example.Child")]),
    child = entry("Example.Child", "1.0.0.0");
  const unrelated = entry("Unrelated.Lib", "1.0.0.0");
  const map = new Map([
    [older.file, older],
    [newer.file, newer],
  ]);
  const calls = [];
  const result = await f.lazyDependencyPlan(
    main,
    [older.file, newer.file, child.file, unrelated.file],
    "x64",
    os,
    async (file) => {
      calls.push(file);
      if (file === child.file) throw Error("Range timeout");
      return map.get(file);
    },
  );
  assert.deepEqual(result.dependencies, [older]);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0].error, /Unresolved alternate dependency branch/);
  assert.equal(result.warnings[0].file, child.file.identifier);
  assert(!calls.includes(unrelated.file));
});

test("package plan refuses unresolved warnings independently of UI", () => {
  assert.throws(
    () =>
      f.packagePlan({
        status: "manifest-plan-unverified",
        warnings: [{ error: "Unresolved alternate dependency branch" }],
      }),
    /Uninspected candidates/,
  );
});

test("stream request has no fixed total timeout and ignores empty chunks", async () => {
  const { item } = renewalFixture();
  let options,
    reads = 0,
    closed = 0;
  const session = await f.openRangeStream(
    { ...item, size: 3 },
    0,
    () => false,
    (o) => {
      options = o;
      o.onloadstart({
        status: 206,
        finalUrl: item.url,
        responseHeaders: "Content-Range: bytes 0-2/3",
        response: {
          getReader: () => ({
            read: async () =>
              ++reads === 1
                ? { done: false, value: new Uint8Array(0) }
                : reads === 2
                  ? { done: false, value: new Uint8Array([1, 2, 3]) }
                  : { done: true },
            cancel: async () => {
              closed++;
            },
          }),
        },
      });
      return { abort() {} };
    },
  );
  assert.equal(options.timeout, 0);
  const chunks = [];
  for await (const b of f.coalescedStream(session, 3, () => false, 3)) chunks.push(...b);
  assert.deepEqual(chunks, [1, 2, 3]);
  assert.equal(closed, 0);
});
test("only connection refusal cached per host, bounded and consent gated", async () => {
  const { item, row } = renewalFixture(),
    file = { ...item, httpUrl: row.httpUrl },
    host = new URL(file.url).hostname,
    cache = new Map();
  let calls = 0;
  const refuse = () => ({
    async read() {
      calls++;
      throw Error("Range network error (https://" + host + "; ERR_CONNECTION_REFUSED)");
    },
  });
  assert.equal(await f.choosePayloadTransport(file, {}, true, refuse, cache), true);
  assert.equal(await f.choosePayloadTransport(file, {}, true, refuse, cache), true);
  assert.equal(calls, 1);
  assert.equal(await f.choosePayloadTransport(file, {}, false, refuse, cache), false);
  cache.set(host, Date.now() - 1);
  assert.equal(await f.choosePayloadTransport(file, {}, true, refuse, cache), true);
  assert.equal(calls, 2);
  for (const code of ["ERR_SSL_PROTOCOL_ERROR", "ERR_SSL_VERSION_OR_CIPHER_MISMATCH"])
    assert(
      f.eligibleHttpFallback(Error("Range network error (https://" + host + "; " + code + ")")),
    );
  for (const code of [
    "ERR_CERT_AUTHORITY_INVALID",
    "ERR_CERT_REVOKED",
    "ERR_BLOCKED_BY_CLIENT",
    "permission denied",
    "redirect",
  ])
    assert(
      !f.eligibleHttpFallback(Error("Range network error (https://" + host + "; " + code + ")")),
    );
});
test("catalog title is sanitized and bound to main family; filename cannot contain paths", () => {
  assert.equal(
    f.catalogTitle(
      { Product: { LocalizedProperties: [{ ProductTitle: "Media Player" }] } },
      "DisplayCatalog",
    ),
    "Media Player",
  );
  assert.equal(f.catalogTitle({ Payload: { Title: "Paint" } }, "StoreEdge"), "Paint");
  assert.equal(f.safeDisplayName("ms-resource:AppName"), "");
  assert.equal(f.safeDisplayName("Fake\u202e.exe"), "");
  const { entry } = lazyFixture(),
    main = entry("Example.App", "1.0.0.0", [], false),
    plan = { main };
  assert.equal(f.namedPlan(plan, "Real title", "Other.App").displayName, undefined);
  assert.equal(f.namedPlan(plan, "Real title", "Example.App").displayName, "Real title");
  assert.equal(
    f.installerFileName({ identity: main.file.identifier, displayName: "../Test: App" }, "x64"),
    "-Test- App-1.0.0.0-x64.exe",
  );
});

test("expanded market profiles use consistent catalog and FE3 locales", () => {
  const profiles = {
    US: "en-US",
    IL: "he-IL",
    GB: "en-GB",
    CA: "en-CA",
    AU: "en-AU",
    DE: "de-DE",
    FR: "fr-FR",
  };
  for (const [market, locale] of Object.entries(profiles)) {
    const urls = f.endpoints("9WZDNCRFHVN5", market),
      profile = f.targetProfile(market);
    assert.equal(profile.language, locale);
    assert.equal(new URL(urls.edgeCatalog).searchParams.get("locale"), locale.toLowerCase());
    assert.equal(new URL(urls.catalog).searchParams.get("languages").split(",")[0], locale);
    assert.match(
      f.deviceAttributes(market),
      new RegExp("InstallLanguage=" + locale + ";OSUILocale=" + locale + ";"),
    );
  }
  assert.throws(() => f.targetProfile("ZZ"), /Unsupported market/);
});
test("Win32 offers prioritize matching architecture without asserting binary trust", () => {
  const base = { kind: "win32", url: "https://vendor.example/setup.exe", sha256: "a".repeat(64) };
  const offers = f.classifyOffers(
    [{ ...base, architecture: "x86" }, { ...base }, { ...base, architecture: "AMD64" }],
    [],
    null,
    "x64",
  );
  assert.deepEqual(
    offers.official.map((x) => x.compatibility),
    ["match", "unknown", "different"],
  );
  assert.equal(offers.official[0].sha256, base.sha256);
  assert.equal(f.officialCompatibility({ architecture: "ARM64" }, "arm64"), "match");
  assert.equal(f.officialCompatibility({ architecture: "x64" }, "arm64"), "different");
});

test("FE3 date ordering selects reset-version Media Player and autoPlan follows ranking", async () => {
  const { entry, os } = lazyFixture();
  const make = (version, updateDate) => {
    const e = entry("Microsoft.ZuneMusic", version, [], false);
    Object.assign(e.file, { sha256: "a".repeat(64), size: 100, updateDate });
    return e;
  };
  const old = make("2019.22031.10091.0", "2019-07-01T00:00:00Z"),
    recent = make("11.2610.5.0", "2026-10-15T00:00:00Z");
  const entries = [old, recent],
    files = entries.map((e) => e.file);
  assert.equal(
    f.rankMainCandidates(files, "Microsoft.ZuneMusic", "x64")[0].version,
    recent.manifest.version,
  );
  const result = await f.autoPlan(
    files,
    "Microsoft.ZuneMusic",
    "x64",
    os,
    () => {},
    false,
    async (_, i) => ({
      main: entries[i],
      dependencies: [],
      warnings: [],
      status: "manifest-plan-unverified",
      targetArch: "x64",
    }),
  );
  assert.equal(result.candidate.version, recent.manifest.version);
  recent.file.updateDate = old.file.updateDate;
  assert.equal(
    f.rankMainCandidates(files, "Microsoft.ZuneMusic", "x64")[0].version,
    old.manifest.version,
  );
  recent.file.updateDate = null;
  assert.equal(
    f.rankMainCandidates(files, "Microsoft.ZuneMusic", "x64")[0].version,
    old.manifest.version,
  );
  assert.equal(f.fe3Date("2026-02-30T00:00:00Z"), null);
  assert.equal(f.fe3Date("2026-01-01T24:00:00Z"), null);
  assert.equal(f.fe3Date("not a date"), null);
  assert.equal(f.fe3Date("2019-07-01"), "2019-07-01T00:00:00.000Z");
});
test("lazy dependency failures identify missing, old, incompatible, bundle and inspected candidates", async () => {
  const { dep, entry, os } = lazyFixture(),
    main = entry("Example.App", "1.0.0.0", [dep("Example.Lib", "2.0.0.0")], false);
  const old = entry("Example.Lib", "1.0.0.0"),
    current = entry("Example.Lib", "2.0.0.0");
  const solve = (files, inspect) => f.lazyDependencyPlan(main, files, "x64", os, inspect);
  await assert.rejects(
    solve([], async () => null),
    /Example\.Lib >= 2\.0\.0\.0: No matching standalone FE3 candidate/,
  );
  await assert.rejects(
    solve([old.file], async () => old),
    /Highest FE3 version 1\.0\.0\.0 is below minimum/,
  );
  current.manifest.families = [{ name: "Windows.Desktop", min: "10.0.26200.0" }];
  await assert.rejects(
    solve([current.file], async () => current),
    /Windows MinVersion 10\.0\.26200\.0 exceeds target 10\.0\.26100\.0/,
  );
  const bundle = {
    ...current.file,
    name: "dep.msixbundle",
    identifier: current.file.identifier.replace("_x64__", "_neutral_~_"),
  };
  await assert.rejects(
    solve([bundle], async () => null),
    /Unsupported framework bundle candidate/,
  );
  await assert.rejects(
    solve([current.file], async () => {
      throw Error("Range timeout (https://tlu.dl.delivery.mp.microsoft.com)");
    }),
    /Example\.Lib >= 2\.0\.0\.0: Inspect 2\.0\.0\.0 failed: Range timeout/,
  );
  await assert.rejects(
    solve([current.file], async () => {
      throw Error("https://secret.example/?token=secret");
    }),
    (e) => e.message.includes("details withheld") && !e.message.includes("token"),
  );
});
test("encrypted display policy only warns when no compatible clear candidate exists", () => {
  assert.deepEqual(f.encryptedVisibility({ encrypted: 4, encryptedOnly: false }), {
    warning: false,
    details: true,
  });
  assert.deepEqual(f.encryptedVisibility({ encrypted: 4, encryptedOnly: true }), {
    warning: true,
    details: false,
  });
  assert.deepEqual(f.encryptedVisibility({ encrypted: 0, encryptedOnly: false }), {
    warning: false,
    details: false,
  });
});
test("timeout host cache is short lived and never bypasses explicit consent", async () => {
  const { item, row } = renewalFixture(),
    file = { ...item, httpUrl: row.httpUrl },
    cache = new Map();
  let calls = 0;
  const fail = () => ({
    async read() {
      calls++;
      throw Error("Range timeout");
    },
  });
  assert.equal(await f.choosePayloadTransport(file, {}, true, fail, cache), true);
  assert.equal(await f.choosePayloadTransport(file, {}, true, fail, cache), true);
  assert.equal(calls, 1);
  assert.equal(await f.choosePayloadTransport(file, {}, false, fail, cache), false);
  cache.set(new URL(file.url).hostname, Date.now() - 1);
  assert.equal(await f.choosePayloadTransport(file, {}, true, fail, cache), true);
  assert.equal(calls, 2);
  assert.equal(f.targetProfile("IL").os, "10.0.26100.0");
});

test("auto selection avoids repeating a terminal 403 for the same dependency", async () => {
  const { dep, entry, os } = lazyFixture();
  const first = entry("Example.App", "3.0.0.0", [dep("Example.Lib")], false);
  const second = entry("Example.App", "2.0.0.0", [dep("Example.Lib")], false);
  const third = entry("Example.App", "1.0.0.0", [dep("Other.Lib")], false);
  const blocked = entry("Example.Lib", "1.0.0.0");
  const other = entry("Other.Lib", "1.0.0.0");
  const entries = [first, second, third, blocked, other];
  for (const item of entries) Object.assign(item.file, { sha256: "a".repeat(64), size: 100 });
  const files = entries.map((item) => item.file);
  const calls = [];
  const failure =
    "Server did not honor HTTP Range (status 403) [https://tlu.dl.delivery.mp.microsoft.com; renewal attempted]";
  const planner = (rows, index, arch, target, notify, http, unused, failures) =>
    f.planCandidates(
      rows,
      index,
      arch,
      target,
      notify,
      http,
      async (file) => {
        calls.push(file);
        if (file === blocked.file) throw Error(failure);
        return entries.find((item) => item.file === file).manifest;
      },
      failures,
    );
  for (let attempt = 1; attempt <= 2; attempt++) {
    const result = await f.autoPlan(files, "Example.App", "x64", os, () => {}, false, planner);
    assert.equal(result.candidate.version, "1.0.0.0");
    assert.equal(result.failures.length, 2);
    assert.ok(result.failures.every((row) => row.error.includes(failure)));
    assert.equal(calls.filter((file) => file === blocked.file).length, attempt);
    assert.equal(calls.filter((file) => file === other.file).length, attempt);
  }
});
