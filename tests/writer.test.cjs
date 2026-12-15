const test = require("node:test"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto");
const {
  Sha256,
  ZipWriter,
  publisherId,
  packagePlan,
  buildArchive,
} = require("../userscript/Microsoft-Store-Offline.user.js");
const hash = (b) => crypto.createHash("sha256").update(b).digest("hex");
test("incremental SHA-256 agrees with Node across block boundaries", () => {
  for (const size of [0, 1, 55, 56, 63, 64, 65, 127, 128, 129, 1024, 100001]) {
    const b = crypto.randomBytes(size),
      h = new Sha256();
    for (let i = 0; i < b.length; i += 17) h.update(b.subarray(i, i + 17));
    assert.equal(h.finish(), hash(b));
  }
});
test("publisher ID known Microsoft example", () => {
  assert.equal(
    publisherId("CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US"),
    "8wekyb3d8bbwe",
  );
});
test("wrong digest poisons writer", async () => {
  const z = new ZipWriter({ write: async () => {} });
  await assert.rejects(z.add("main.msix", 3, [Buffer.from("abc")], "0".repeat(64)), /SHA-256/);
  await assert.rejects(z.finish());
});
test("package plan rejects missing SHA256 and mismatched publisher", () => {
  const manifest = {
    name: "Example.App",
    publisher: "CN=Test",
    version: "1.0.0.0",
    architecture: "x64",
  };
  const file = {
    name: "app.msix",
    kind: "msix",
    size: 3,
    url: "https://tlu.dl.delivery.mp.microsoft.com/a",
    identifier: "Example.App_1.0.0.0_x64__" + publisherId(manifest.publisher),
    digest: "a".repeat(40),
  };
  const p = { status: "manifest-plan-unverified", main: { file, manifest }, dependencies: [] };
  assert.throws(() => packagePlan(p), /No SHA-256/);
  file.sha256 = "b".repeat(64);
  assert.equal(packagePlan(p)[0].sha256, file.sha256);
  file.identifier = file.identifier.replace(/[^_]+$/, "0000000000000");
  assert.throws(() => packagePlan(p), /identity mismatch/);
});
test("bundle identity uses neutral tilde resource marker", () => {
  const manifest = {
    name: "Example.App",
    publisher: "CN=Test",
    version: "1.0.0.0",
    bundleVersion: "2.0.0.0",
    architecture: "x64",
  };
  const file = {
    name: "app.msixbundle",
    kind: "msix",
    size: 3,
    url: "https://tlu.dl.delivery.mp.microsoft.com/a",
    identifier: "Example.App_2.0.0.0_neutral_~_" + publisherId(manifest.publisher),
    digest: "a".repeat(64),
    sha256: "a".repeat(64),
  };
  assert.equal(
    packagePlan({
      status: "manifest-plan-unverified",
      main: { file, manifest },
      dependencies: [],
    })[0].file,
    "main.msixbundle",
  );
});
test("archive footer and cancellation", async () => {
  const chunks = [],
    sink = { write: async (b) => chunks.push(Buffer.from(b)) };
  const data = Buffer.from("abc"),
    item = {
      file: "main.msix",
      size: 3,
      sha256: hash(data),
      identity: "Example.App_1.0.0.0_x64__0000000000000",
    };
  await buildArchive(sink, Buffer.from("MZ"), [item], () => [data]);
  const b = Buffer.concat(chunks);
  assert.equal(b.subarray(-24, -16).toString(), "MSOZIP01");
  assert.equal(b.readBigUInt64LE(b.length - 16), 2n);
  assert.equal(b.readBigUInt64LE(b.length - 8), BigInt(b.length - 2));
  await assert.rejects(
    buildArchive(
      sink,
      Buffer.from("MZ"),
      [item],
      () => [data],
      () => {},
      () => true,
    ),
    /cancelled/,
  );
});

test("rejected explicit SHA256 cannot fall back to primary digest", () => {
  const manifest = {
    name: "Example.App",
    publisher: "CN=Test",
    version: "1.0.0.0",
    architecture: "x64",
  };
  const file = {
    name: "app.msix",
    kind: "msix",
    size: 3,
    url: "https://tlu.dl.delivery.mp.microsoft.com/a",
    identifier: "Example.App_1.0.0.0_x64__" + publisherId(manifest.publisher),
    digest: "a".repeat(64),
    sha256: null,
  };
  assert.throws(
    () =>
      packagePlan({
        status: "manifest-plan-unverified",
        main: { file, manifest },
        dependencies: [],
      }),
    /No SHA-256/,
  );
});

test("metadata range replay supports overlapping ranges across download chunks", () => {
  const { RangeReplay } = require("../userscript/Microsoft-Store-Offline.user.js"),
    b = Buffer.from("0123456789");
  const records = [
    { offset: 2, length: 5, sha256: hash(b.subarray(2, 7)) },
    { offset: 4, length: 4, sha256: hash(b.subarray(4, 8)) },
  ];
  const r = new RangeReplay(records, b.length);
  r.add(b.subarray(0, 3));
  r.add(b.subarray(3, 6));
  r.add(b.subarray(6));
  r.finish();
  const bad = new RangeReplay(records, b.length);
  bad.add(Buffer.from("012X456789"));
  assert.throws(() => bad.finish(), /differ from inspected/);
});
test("export refuses metadata tampering even if full package hash is correct", async () => {
  const data = Buffer.from("abc"),
    item = {
      file: "main.msix",
      size: 3,
      sha256: hash(data),
      identity: "Example.App_1.0.0.0_x64__0000000000000",
      ranges: [{ offset: 1, length: 1, sha256: hash(Buffer.from("x")) }],
    };
  await assert.rejects(
    buildArchive({ write: async () => {} }, Buffer.from("MZ"), [item], () => [data]),
    /differ from inspected/,
  );
});

test("rank actual main candidates by version and architecture, exclude resource and unsigned metadata", () => {
  const { rankMainCandidates } = require("../userscript/Microsoft-Store-Offline.user.js");
  const base = {
    name: "app.msix",
    kind: "msix",
    url: "https://tlu.dl.delivery.mp.microsoft.com/a",
    sha256: "a".repeat(64),
  };
  const row = (v, a = "x64", r = "", extra = {}) => ({
    ...base,
    identifier: "Example.App_" + v + "_" + a + "_" + r + "_0000000000000",
    ...extra,
  });
  const list = [
    row("1.0.0.0"),
    row("2.0.0.0", "x86"),
    row("3.0.0.0", "neutral", "~", { name: "app.msixbundle" }),
    row("3.0.0.0"),
    row("4.0.0.0", "neutral", "en-us"),
    row("5.0.0.0", "x64", "", { sha256: null }),
  ];
  assert.deepEqual(
    rankMainCandidates(list, "Example.App", "x64").map((x) => x.index),
    [2, 3, 0],
  );
});

test("automatic selection is limited to established product bindings", () => {
  const { knownProductFamily } = require("../userscript/Microsoft-Store-Offline.user.js");
  assert.equal(knownProductFamily("9WZDNCRFHVN5"), "Microsoft.WindowsCalculator");
  assert.equal(knownProductFamily("unknown"), null);
  assert.equal(knownProductFamily("toString"), null);
});
test("automatic planning tries compatible versions and verifies identity", async () => {
  const { autoPlan, publisherId } = require("../userscript/Microsoft-Store-Offline.user.js");
  const publisher = "CN=Test",
    name = "Example.App",
    suffix = publisherId(publisher);
  const files = ["2.0.0.0", "1.0.0.0"].map((v) => ({
    name: "main.msix",
    identifier: name + "_" + v + "_x64__" + suffix,
    kind: "msix",
    url: "https://tlu.dl.delivery.mp.microsoft.com/a",
    sha256: "a".repeat(64),
    size: 3,
  }));
  const tried = [];
  const fake = async (f, i) => {
    tried.push(i);
    if (i === 0) throw Error("missing dependency");
    return {
      status: "manifest-plan-unverified",
      main: { file: f[i], manifest: { name, publisher, version: "1.0.0.0", architecture: "x64" } },
      dependencies: [],
      warnings: [],
    };
  };
  const r = await autoPlan(files, name, "x64", "10.0.26100.0", () => {}, false, fake);
  assert.deepEqual(tried, [0, 1]);
  assert.equal(r.candidate.version, "1.0.0.0");
  assert.equal(r.items.length, 1);
  await assert.rejects(
    autoPlan(files, "Wrong.App", "x64", "10.0.26100.0", () => {}, false, fake),
    /No compatible/,
  );
});

test("save picker receives genuine page receiver synchronously", async () => {
  const { savePicker } = require("../userscript/Microsoft-Store-Offline.user.js");
  const options = { suggestedName: "OfflineSetup.exe" },
    handle = { name: "OfflineSetup.exe" };
  let invoked = false;
  const page = {
    showSaveFilePicker(o) {
      assert.equal(this, page);
      assert.equal(o, options);
      invoked = true;
      return Promise.resolve(handle);
    },
  };
  const p = savePicker(page, options);
  assert.equal(invoked, true);
  assert.equal(await p, handle);
  assert.throws(() => savePicker({}, options), /Chrome\/Edge save picker required/);
});
test("save picker does not retry after denial or cancellation", async () => {
  const { savePicker } = require("../userscript/Microsoft-Store-Offline.user.js");
  let n = 0;
  const page = {
    showSaveFilePicker() {
      n++;
      return Promise.reject(Object.assign(Error("Cancelled"), { name: "AbortError" }));
    },
  };
  await assert.rejects(savePicker(page, {}), { name: "AbortError" });
  assert.equal(n, 1);
});

test("aggregate progress advances across packages without resetting", async () => {
  const a = Buffer.from("abc"),
    b = Buffer.from("12345");
  const items = [a, b].map((data, i) => ({
    file: i ? "dep-001.msix" : "main.msix",
    size: data.length,
    sha256: hash(data),
    identity: "Example.App" + i + "_1.0.0.0_x64__0000000000000",
  }));
  const seen = [];
  async function* source(item, notify) {
    const data = item === items[0] ? a : b;
    notify(1, data.length);
    yield data.subarray(0, 1);
    notify(data.length, data.length);
    yield data.subarray(1);
  }
  await buildArchive({ write: async () => {} }, Buffer.from("MZ"), items, source, (msg, p) => {
    assert.equal(p.total, 8);
    seen.push(p.received);
  });
  assert.deepEqual(seen, [0, 1, 3, 3, 3, 4, 8, 8, 8]);
});

test("v2 canonical metadata retains strict integrity fields and safe display label", () => {
  const { archiveManifest } = require("../userscript/Microsoft-Store-Offline.user.js");
  const item = {
    file: "main.msix",
    sha256: "a".repeat(64),
    identity: "Example.App_1.0.0.0_x64__0000000000000",
  };
  assert.equal(archiveManifest([item]).version, 1);
  const main = { ...item, targetArch: "x64", displayName: "מחשבון" };
  const v2 = archiveManifest([main]);
  assert.deepEqual(v2, {
    version: 2,
    displayNameUtf8: Buffer.from("מחשבון").toString("hex"),
    target: "x64",
    files: [item],
  });
  for (const displayName of [
    "ms-resource:AppName",
    "\u202eFake",
    "\u0000test",
    "a".repeat(257),
    "",
  ])
    assert.equal(
      Buffer.from(archiveManifest([{ ...main, displayName }]).displayNameUtf8, "hex").toString(),
      "Example.App",
    );
  assert.throws(
    () => archiveManifest([{ ...main, targetArch: "invalid" }]),
    /Invalid installer target/,
  );
});

test("v3 FE3 source hint preserves hashes and v1/v2 compatibility", () => {
  const { archiveManifest } = require("../userscript/Microsoft-Store-Offline.user.js");
  const item = {
    file: "main.msix",
    identity: "Example.App_1.0.0.0_x64__0000000000000",
    sha256: "a".repeat(64),
  };
  assert.equal(archiveManifest([item]).version, 1);
  const target = { ...item, targetArch: "x64", displayName: "Example" };
  assert.equal(archiveManifest([target]).version, 2);
  const v3 = archiveManifest([{ ...target, mainKind: "store-msix" }]);
  assert.deepEqual(Object.keys(v3), ["version", "displayNameUtf8", "target", "mainKind", "files"]);
  assert.equal(v3.version, 3);
  assert.equal(v3.mainKind, "store-msix");
  assert.deepEqual(v3.files, [item]);
});

test("packagePlan carries FE3 source hint only on the main target item", () => {
  const manifest = {
    name: "Example.App",
    publisher: "CN=Test",
    version: "1.0.0.0",
    architecture: "x64",
  };
  const file = {
    name: "app.msix",
    kind: "msix",
    size: 3,
    url: "https://tlu.dl.delivery.mp.microsoft.com/a",
    identifier: "Example.App_1.0.0.0_x64__" + publisherId(manifest.publisher),
    sha256: "a".repeat(64),
    origin: { categories: [], market: "US", arch: "x64", os: "10.0.26100.0" },
  };
  const plan = {
    status: "manifest-plan-unverified",
    targetArch: "x64",
    main: { file, manifest },
    dependencies: [],
  };
  const { archiveManifest } = require("../userscript/Microsoft-Store-Offline.user.js");
  assert.equal(packagePlan(plan)[0].mainKind, "store-msix");
  assert.equal(archiveManifest(packagePlan(plan)).version, 3);
  delete file.origin;
  assert.equal(archiveManifest(packagePlan(plan)).version, 2);
});

test("disk-full fixture stops payload reads and never emits archive footer", async () => {
  const chunks = [];
  let reads = 0;
  let closed = false;
  const data = Buffer.from("fixture-payload");
  const item = {
    file: "main.msix",
    size: data.length * 2,
    sha256: hash(Buffer.concat([data, data])),
    identity: "Example.App_1.0.0.0_x64__0000000000000",
  };
  const sink = {
    async write(bytes) {
      if (Buffer.from(bytes).equals(data))\n        throw Object.assign(Error("Disk full"), { code: "ENOSPC" });
      chunks.push(Buffer.from(bytes));
    },
  };
  async function* source() {
    try {
      reads++;
      yield data;
      reads++;
      yield data;
    } finally {
      closed = true;
    }
  }
  await assert.rejects(buildArchive(sink, Buffer.from("MZ"), [item], source), /Disk full/);
  assert.equal(reads, 1);
  assert.equal(closed, true);
  assert.equal(Buffer.concat(chunks).includes(Buffer.from("MSOZIP01")), false);
});
