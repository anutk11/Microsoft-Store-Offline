// Compare actual MV3 engine resources to the same native binaries and userscript.
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto");
const [directory, script, ...pairs] = process.argv.slice(2),
  root = path.resolve(directory);
const f = require(path.join(root, "engine.js")),
  u = require(path.resolve(script));
const src = fs.readFileSync(path.join(root, "engine.js"), "utf8");
const entries = JSON.parse(src.match(/const EMBEDDED_STUB = (.+); \/\/ @build-stub/)[1]);
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
assert.equal(manifest.version, src.match(/^\/\/ @version\s+(\S+)/m)[1]);
assert.equal(manifest.manifest_version, 3);
assert.deepEqual(Object.keys(entries).sort(), ["arm64", "x64", "x86"]);
assert(!manifest.web_accessible_resources && !manifest.externally_connectable);
// Compare licensing behavior of the actual packaged engines, not just source.
for (const offers of [
  { compatible: 0, official: [] },
  { compatible: 1, official: [] },
  { compatible: 0, official: [{ compatibility: "match" }] },
  { compatible: 1, official: [{ compatibility: "match" }] },
  { compatible: 1, official: [{ compatibility: "different" }] },
]) {
  const rendered = (engine) => {
    const elements = [{}, {}, {}];
    engine.renderOfflineNotice(offers, ...elements);
    return elements;
  };
  assert.deepEqual(rendered(f), rendered(u));
}
const hint = {
  file: "main.msix",
  identity: "Example.App_1.0.0.0_x64__0000000000000",
  sha256: "a".repeat(64),
  targetArch: "x64",
  displayName: "Example",
  mainKind: "store-msix",
};
assert.deepEqual(f.archiveManifest([hint]), u.archiveManifest([hint]));
assert.equal(f.archiveManifest([hint]).version, 3);
console.log("MV3_SHARED_LICENSING_PASS");
for (const key of [
  "parseWingetYaml",
  "wingetInstallerRows",
  "wingetEndpoint",
  "lookupWinget",
  "wingetHashCommand",
])
  assert.equal(typeof f[key], "function");
assert.equal(f.wingetHashCommand("a".repeat(64)), u.wingetHashCommand("a".repeat(64)));
const load = async (resource, size) => {
  const b = fs.readFileSync(path.join(root, resource));
  assert.equal(b.length, size);
  return new Uint8Array(b);
};
(async () => {
  assert.equal(pairs.length, 3);
  for (const pair of pairs) {
    const [arch, file] = pair.split("="),
      e = entries[arch],
      expected = fs.readFileSync(file);
    assert(!Object.hasOwn(e, "base64"));
    assert.equal(e.resource, "engines/" + arch + ".deflate");
    const binary = await f.nativeStub(arch, entries, load);
    assert.deepEqual(Buffer.from(binary), expected);
    assert.deepEqual(binary, await u.nativeStub(arch));
    assert.equal(crypto.createHash("sha256").update(binary).digest("hex"), e.sha256);
    await assert.rejects(
      f.nativeStub(arch, { ...entries, [arch]: { ...e, sha256: "0".repeat(64) } }, load),
      /SHA-256/,
    );
    await assert.rejects(
      f.nativeStub(arch, { ...entries, [arch]: { ...e, resource: "../bad" } }, load),
      /resource/,
    );
    await assert.rejects(
      f.nativeStub(arch, entries, async () => new Uint8Array(1)),
      /length/,
    );
    const wrong = arch === "x64" ? "arm64" : "x64";
    await assert.rejects(
      f.nativeStub(
        wrong,
        { [wrong]: { ...e, resource: "engines/" + wrong + ".deflate" } },
        async () => load(e.resource, e.packedSize),
      ),
      /architecture mismatch/,
    );
    console.log(arch, "MV3_RESOURCE_ROUNDTRIP_PASS", e.sha256);
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
