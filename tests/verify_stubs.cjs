// Verify the actual generated userscript, not a synthetic stub.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const [script, ...pairs] = process.argv.slice(2);
const f = require(require("node:path").resolve(script));
const text = fs.readFileSync(script, "utf8");
const match = text.match(/const EMBEDDED_STUB = (.+); \/\/ @build-stub/);
assert.ok(match, "Missing embedded map");
const entries = JSON.parse(match[1]);
async function main() {
  let raw = 0,
    compressed = 0;
  for (const pair of pairs) {
    const [arch, path] = pair.split("=");
    const expected = fs.readFileSync(path);
    assert.ok(f.stubAvailable(arch));
    assert.deepEqual(Buffer.from(await f.nativeStub(arch)), expected);
    raw += expected.length;
    compressed += Buffer.from(entries[arch].base64, "base64").length;
    const corrupt = { ...entries, [arch]: { ...entries[arch], sha256: "0".repeat(64) } };
    await assert.rejects(f.nativeStub(arch, corrupt), /SHA-256/);
    const small = { ...entries, [arch]: { ...entries[arch], size: 64 } };
    await assert.rejects(f.nativeStub(arch, small), /limit exceeded/);
    const wrong = arch === "x64" ? "arm64" : "x64";
    assert.throws(() => f.verifyStubMachine(expected, wrong), /architecture mismatch/);
    const swapped = { ...entries, [wrong]: entries[arch] };
    await assert.rejects(f.nativeStub(wrong, swapped), /architecture mismatch/);
    console.log(
      arch,
      "STUB_ROUNDTRIP_PASS",
      crypto.createHash("sha256").update(expected).digest("hex"),
    );
  }
  assert.ok(!f.stubAvailable("unknown"));
  await assert.rejects(f.nativeStub("unknown"), /CI-built/);
  console.log(
    JSON.stringify({
      raw,
      compressed,
      userscriptBytes: Buffer.byteLength(text),
      savings: 1 - compressed / raw,
    }),
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
