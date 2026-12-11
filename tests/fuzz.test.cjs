// Deterministic property tests. No real network or external packages.
const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("../userscript/Microsoft-Store-Offline.user.js");

function rng(seed) {
  let x = seed >>> 0;
  return (n) => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) % n;
  };
}
test("randomized dependency graphs agree with exhaustive independent oracle", async () => {
  const rand = rng(20261210),
    names = ["Example.A", "Example.B", "Example.C", "Example.D"];
  const publisher = "CN=Fixture",
    pub = f.publisherId(publisher),
    os = "10.0.26100.0";
  const dep = (name, min) => ({ name, publisher, min: min + ".0.0.0", optional: false });
  const entry = (name, v, requirements, framework = true) => ({
    manifest: {
      name,
      publisher,
      version: v + ".0.0.0",
      architecture: "x64",
      framework,
      resource: false,
      unsupported: [],
      families: [{ name: "Windows.Desktop", min: "10.0.0.0" }],
      requirements,
    },
    file: {
      name: name + ".msix",
      kind: "msix",
      identifier: name + "_" + v + ".0.0.0_x64__" + pub,
      architecture: "x64",
    },
  });
  const required = (manifest) => manifest.requirements.filter((d) => !d.optional);
  function verify(main, selected) {
    const active = new Set(),
      done = new Set();
    function visit(name) {
      if (active.has(name)) return false;
      if (done.has(name)) return true;
      const e = selected.get(name);
      if (!e) return false;
      active.add(name);
      for (const d of required(e.manifest)) {
        const child = selected.get(d.name);
        if (
          !child ||
          Number(child.manifest.version.split(".")[0]) < Number(d.min.split(".")[0]) ||
          !visit(d.name)
        )
          return false;
      }
      active.delete(name);
      done.add(name);
      return true;
    }
    for (const d of required(main.manifest)) {
      const child = selected.get(d.name);
      if (
        !child ||
        Number(child.manifest.version.split(".")[0]) < Number(d.min.split(".")[0]) ||
        !visit(d.name)
      )
        return null;
    }
    return done;
  }
  for (let trial = 0; trial < 500; trial++) {
    const reqs = () =>
      names
        .filter(() => rand(4) === 0)
        .map((name) => ({ ...dep(name, 1 + rand(3)), optional: rand(5) === 0 }));
    const main = entry("Example.App", 1, reqs(), false),
      pool = [];
    for (const name of names)
      for (let v = 1; v <= 2; v++) if (rand(5) !== 0) pool.push(entry(name, v, reqs()));
    // Oracle enumerates all assignments (including absence), then independently
    // checks reachable constraints and cycles. It does not call either solver.
    const options = names.map((n) => [null, ...pool.filter((e) => e.manifest.name === n)]);
    function enumerate(i, selected) {
      if (i === names.length) return verify(main, selected) !== null;
      for (const e of options[i]) {
        if (e) selected.set(names[i], e);
        else selected.delete(names[i]);
        if (enumerate(i + 1, selected)) return true;
      }
      selected.delete(names[i]);
      return false;
    }
    const possible = enumerate(0, new Map()),
      map = new Map(pool.map((e) => [e.file, e]));
    // Shuffle to make the result independent of catalog order.
    for (let i = pool.length - 1; i > 0; i--) {
      const j = rand(i + 1);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    let result, error;
    try {
      result = await f.lazyDependencyPlan(
        main,
        pool.map((e) => e.file),
        "x64",
        os,
        async (file) => map.get(file),
      );
    } catch (e) {
      error = e;
    }
    assert.equal(
      !!result,
      possible,
      "trial " + trial + ": " + (error?.message || "unexpected success"),
    );
    if (result) {
      const selected = new Map(result.dependencies.map((e) => [e.manifest.name, e]));
      const closure = verify(main, selected);
      assert(closure, "invalid returned closure " + trial);
      assert.equal(
        closure.size,
        result.dependencies.length,
        "extraneous or duplicate dependency " + trial,
      );
      assert.deepEqual(result.warnings, []);
    } else assert.match(error.message, /Missing, conflicting, or cyclic/);
  }
});
test("ZIP64 parser and manifest reader handle 1500 reproducible byte mutations", async () => {
  const rand = rng(0x4d534f31),
    out = [],
    writer = new f.ZipWriter({
      async write(b) {
        out.push(Buffer.from(b));
      },
    });
  const raw = Buffer.from("<Package>fixture</Package>"),
    main = Buffer.from("package fixture");
  for (const [name, b] of [
    ["manifest.json", raw],
    ["main.msix", main],
  ])
    await writer.add(name, b.length, [b], new f.Sha256().update(b).finish());
  await writer.finish();
  const seed = Buffer.concat(out);
  function source(b) {
    return {
      size: b.length,
      async read(o, n) {
        assert(
          Number.isSafeInteger(o) &&
            Number.isSafeInteger(n) &&
            o >= 0 &&
            n >= 0 &&
            o <= b.length &&
            n <= b.length - o,
          "out-of-bounds parser read",
        );
        return new Uint8Array(b.subarray(o, o + n));
      },
    };
  }
  const initial = await f.zipDirectory(source(seed));
  assert.equal(await f.manifestEntry(source(seed), initial.get("manifest.json")), raw.toString());
  let rejected = 0,
    accepted = 0;
  for (let i = 0; i < 1500; i++) {
    let b = Buffer.from(seed);
    if (i % 5 === 0) b = b.subarray(0, rand(b.length));
    else if (i % 5 === 1) {
      b = Buffer.alloc(rand(seed.length + 1));
      for (let p = 0; p < b.length; p++) b[p] = rand(256);
    } else b[rand(b.length)] ^= 1 << rand(8);
    let manifest;
    try {
      const src = source(b),
        entries = await f.zipDirectory(src);
      assert(entries.size > 0 && entries.size <= 30000);
      if (!entries.has("manifest.json")) {
        accepted++;
        continue;
      }
      manifest = await f.manifestEntry(src, entries.get("manifest.json"));
    } catch (e) {
      // A parser rejection is expected; runtime exceptions and invariant
      // failures (including invalid read bounds) must fail the campaign.
      assert.equal(e.constructor, Error, "unexpected exception " + i + ": " + e);
      rejected++;
      continue;
    }
    assert.equal(manifest, raw.toString(), "corrupted manifest accepted " + i);
    accepted++;
  }
  assert(rejected > 0 && accepted > 0);
  console.log(JSON.stringify({ zipMutations: 1500, rejected, accepted }));
});
