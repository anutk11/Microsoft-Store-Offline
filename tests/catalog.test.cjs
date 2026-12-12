const test = require("node:test");
const assert = require("node:assert/strict");
const {
  productId,
  endpoints,
  packageType,
  parseCatalog,
  parseManifest,
  cookieEnvelope,
} = require("../userscript/Microsoft-Store-Offline.user.js");
test("recognize detail routes", () => {
  for (const p of [
    "/detail/9wzdncrfj3pt",
    "/detail/media-player/9wzdncrfj3pt?hl=he",
    "/en-us/detail/9wzdncrfj3pt/",
  ])
    assert.equal(productId("https://apps.microsoft.com" + p), "9WZDNCRFJ3PT");
  assert.equal(productId("https://apps.microsoft.com/search?id=9wzdncrfj3pt"), null);
  assert.equal(productId("https://example.com/detail/9wzdncrfj3pt"), null);
  assert.equal(productId("invalid"), null);
});
test("only valid endpoint inputs", () => {
  assert.throws(() => endpoints("../bad"));
  assert.throws(() => endpoints("9WZDNCRFJ3PT", "US&x"));
  assert.match(endpoints("9WZDNCRFJ3PT").catalog, /catalogIds=4/);
});
test("classify package formats without guessing", () => {
  assert.equal(packageType("MsixBundle"), "msix");
  assert.equal(packageType(".eappxbundle"), "encrypted");
  assert.equal(packageType("exe"), "win32");
  assert.equal(packageType("foo"), "unknown");
});
test("parse catalog fixture", () => {
  const p = parseCatalog({
    Product: {
      DisplaySkuAvailabilities: [
        {
          Sku: {
            SkuId: "0015",
            Properties: {
              Packages: [
                {
                  PackageId: "sample",
                  PackageFormat: "MsixBundle",
                  Architectures: ["x64"],
                  FulfillmentData: '{"WuCategoryId":"category"}',
                },
              ],
            },
          },
        },
      ],
    },
  });
  assert.equal(p[0].kind, "msix");
  assert.equal(p[0].wuCategoryId, "category");
  assert.deepEqual(p[0].architectures, ["x64"]);
});
test("unknown catalog schema fails", () => assert.throws(() => parseCatalog({})));
test("parse original installer metadata and reject unsafe URLs", () => {
  const installers = parseManifest({
    Data: {
      Versions: [
        {
          PackageVersion: "1",
          Installers: [
            {
              InstallerType: "exe",
              Architecture: "x64",
              InstallerUrl: "https://vendor.example/setup.exe",
              InstallerSha256: "a".repeat(64),
            },
            { InstallerUrl: "javascript:alert(1)" },
            { InstallerUrl: "http://vendor.example/setup.exe" },
          ],
        },
      ],
    },
  });
  assert.equal(installers.length, 1);
  assert.equal(installers[0].sha256, "a".repeat(64));
  assert.equal(installers[0].kind, "win32");
});
test("missing digest remains unverified", () => {
  assert.equal(
    parseManifest({
      data: { Versions: [{ Installers: [{ InstallerUrl: "https://vendor.example/a.exe" }] }] },
    })[0].sha256,
    null,
  );
});
test("unexpected manifest schema fails", () => assert.throws(() => parseManifest({})));
test("anonymous SOAP cookie envelope", () => {
  const s = cookieEnvelope("12345678-1234-1234-1234-123456789abc", "2026-12-09T20:00:00Z");
  assert.match(s, /GetCookie/);
  assert.match(s, /2026-12-09T20:05:00.000Z/);
  assert.match(s, /ClientMSA/);
});
test("SOAP input validation", () => {
  assert.throws(() => cookieEnvelope("<bad>", "2026-12-09T20:00:00Z"));
  assert.throws(() => cookieEnvelope("12345678-1234-1234-1234-123456789abc", "invalid"));
});

const fe3 = require("../userscript/Microsoft-Store-Offline.user.js");
const category = "12345678-1234-1234-1234-123456789abc",
  now = "2026-12-09T20:00:00Z",
  cookie = { data: "a&b", expires: "2026-12-09T21:00:00Z" };
test("category is read from SKU fulfillment even without Packages", () => {
  assert.deepEqual(
    fe3.catalogCategories({
      Product: {
        DisplaySkuAvailabilities: [
          { Sku: { Properties: { FulfillmentData: { WuCategoryId: category } } } },
        ],
      },
    }),
    [category],
  );
});
test("category deduplication and invalid values", () => {
  assert.deepEqual(
    fe3.catalogCategories({
      Product: {
        DisplaySkuAvailabilities: [
          {
            Sku: {
              Properties: {
                FulfillmentData: JSON.stringify({ WuCategoryId: category }),
                Packages: [{ WuCategoryId: category }, { WuCategoryId: "bad" }],
              },
            },
          },
        ],
      },
    }),
    [category],
  );
});
test("sync is scoped and XML escapes cookie", () => {
  const x = fe3.syncEnvelope(category, cookie, "US", category, now);
  assert.match(x, /FilterAppCategoryIds/);
  assert.match(x, /a&amp;b/);
  assert.match(x, /\/SyncUpdates/);
  assert.throws(() => fe3.syncEnvelope("bad", cookie, "US", category, now));
});
test("info request asks for URL only and targets secured endpoint", () => {
  const x = fe3.infoEnvelope({ updateId: category, revision: "1" }, cookie, "US", category, now);
  assert.match(x, /client.asmx\/secured/);
  assert.match(x, /FileUrl/);
  assert.doesNotMatch(x, /FileDecryption/);
});
test("digest matching rejects non-CDN, expired and encrypted", () => {
  const digest = "a".repeat(64),
    file = { digest, kind: "msix" },
    host = "https://tlu.dl.delivery.mp.microsoft.com/file";
  assert.equal(
    fe3.matchLocations(
      [file],
      [{ digest, url: "https://evil.delivery.mp.microsoft.com.example.org/file" }],
    )[0].url,
    null,
  );
  assert.equal(fe3.matchLocations([file], [{ digest, url: host + "?P1=1" }])[0].url, null);
  assert.equal(fe3.matchLocations([file], [{ digest, url: host }])[0].url, host);
  assert.equal(
    fe3.matchLocations([{ ...file, kind: "encrypted" }], [{ digest, url: host }])[0].url,
    null,
  );
});
test("base64 and hex digests normalize identically", () => {
  assert.equal(fe3.digestKey(Buffer.alloc(32, 1).toString("base64")), "01".repeat(32));
  assert.equal(fe3.digestKey("bad"), null);
});

const dep = require("../userscript/Microsoft-Store-Offline.user.js");
test("numeric version ordering and validation", () => {
  assert.ok(dep.compareVersion("10.0.0.0", "9.99.0.0") > 0);
  assert.throws(() => dep.compareVersion("1.0", "1.0.0.0"));
  assert.throws(() => dep.compareVersion("65536.0.0.0", "1.0.0.0"));
});
const fixture = (name, v = "1.0.0.0", requirements = [], other = {}) => ({
  file: { name },
  manifest: {
    name,
    publisher: "CN=Test",
    version: v,
    architecture: "x64",
    framework: true,
    resource: false,
    unsupported: [],
    families: [{ name: "Windows.Desktop", min: "10.0.17763.0" }],
    requirements,
    ...other,
  },
});
const req = (name, min = "1.0.0.0", publisher = "CN=Test") => ({
  name,
  min,
  publisher,
  optional: false,
});
const target = "10.0.22621.0";
test("recursive dependency resolution, version and publisher", () => {
  const main = fixture("Example.App", "1.0.0.0", [req("Example.Lib", "2.0.0.0")], {
    framework: false,
  });
  const lib = fixture("Example.Lib", "2.0.0.0", [req("Example.Base")]);
  const result = dep.solveDependencies(
    main,
    [
      fixture("Example.Lib", "99.0.0.0", [], { publisher: "CN=Other" }),
      fixture("Example.Lib"),
      lib,
      fixture("Example.Base"),
    ],
    "x64",
    target,
  );
  assert.deepEqual(
    result.dependencies.map((x) => x.manifest.name),
    ["Example.Lib", "Example.Base"],
  );
  assert.equal(result.status, "manifest-plan-unverified");
});
test("architecture and OS constraints", () => {
  const main = fixture("Example.App", "1.0.0.0", [req("Example.Lib")], { framework: false });
  assert.throws(() =>
    dep.solveDependencies(
      main,
      [fixture("Example.Lib", "1.0.0.0", [], { architecture: "arm64" })],
      "x64",
      target,
    ),
  );
  assert.throws(() =>
    dep.solveDependencies(
      main,
      [
        fixture("Example.Lib", "1.0.0.0", [], {
          families: [{ name: "Windows.Desktop", min: "10.0.99999.0" }],
        }),
      ],
      "x64",
      target,
    ),
  );
  assert.throws(() =>
    dep.solveDependencies(
      main,
      [
        fixture("Example.Lib", "1.0.0.0", [], {
          families: [{ name: "Windows.Desktop", min: "10.0.26000.0" }],
        }),
      ],
      "x64",
      target,
    ),
  );
});
test("conflict backtracking", () => {
  const main = fixture(
    "Example.App",
    "1.0.0.0",
    [req("Example.Lib"), req("Example.Base", "2.0.0.0")],
    { framework: false },
  );
  const newest = fixture("Example.Lib", "3.0.0.0", [req("Missing.Lib")]);
  const older = fixture("Example.Lib", "2.0.0.0", [req("Example.Base")]);
  const result = dep.solveDependencies(
    main,
    [newest, older, fixture("Example.Base", "1.0.0.0"), fixture("Example.Base", "2.0.0.0")],
    "x64",
    target,
  );
  assert.equal(result.dependencies[0].manifest.version, "2.0.0.0");
  assert.equal(result.dependencies[1].manifest.version, "2.0.0.0");
});
test("cycles and unknown dependency kinds fail closed", () => {
  const main = fixture("Example.App", "1.0.0.0", [req("Example.Lib")], { framework: false });
  assert.throws(() =>
    dep.solveDependencies(
      main,
      [fixture("Example.Lib", "1.0.0.0", [req("Example.Lib")])],
      "x64",
      target,
    ),
  );
  assert.throws(() =>
    dep.solveDependencies(
      { ...main, manifest: { ...main.manifest, unsupported: ["HostRuntimeDependency"] } },
      [],
      "x64",
      target,
    ),
  );
});
test("range response must be exact and HTTPS CDN", () => {
  const r = {
    status: 206,
    finalUrl: "https://tlu.dl.delivery.mp.microsoft.com/a",
    responseHeaders: "Content-Range: bytes 5-7/20\r\n",
    response: new ArrayBuffer(3),
  };
  assert.equal(dep.rangeReply(r, 5, 7, 20).length, 3);
  assert.throws(() => dep.rangeReply({ ...r, status: 200 }, 5, 7, 20));
  assert.throws(() =>
    dep.rangeReply({ ...r, responseHeaders: "Content-Range: bytes 5-8/20" }, 5, 7, 20),
  );
  assert.throws(() => dep.rangeReply({ ...r, finalUrl: "https://example.org/a" }, 5, 7, 20));
});
