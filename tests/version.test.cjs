const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
test("VERSION is canonical and all checked-in mirrors agree", () => {
  const v = read("VERSION").trim();
  assert.match(v, /^\d+\.\d+\.\d+$/);
  const script = read("userscript/Microsoft-Store-Offline.user.js");
  assert.equal(script.match(/^\/\/ @version\s+(\S+)$/m)?.[1], v);
  assert.equal(script.match(/StorePack Offline · (\d+\.\d+\.\d+) · Windows/)?.[1], v);
  assert.equal(read("src/header.jsfrag").match(/^\/\/ @version\s+(\S+)$/m)?.[1], v);
  assert.equal(
    read("src/ui/panel.jsfrag").match(/StorePack Offline · (\d+\.\d+\.\d+) · Windows/)?.[1],
    v,
  );
  assert.equal(JSON.parse(read("extension/manifest.json")).version, v);
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.version, v);
  assert.equal(pkg.private, true);
  assert.deepEqual(pkg.dependencies || {}, {});
  const lock = path.join(__dirname, "..", "package-lock.json");
  if (fs.existsSync(lock)) {
    const data = JSON.parse(read("package-lock.json"));
    assert.equal(data.version, v);
    assert.equal(data.packages[""].version, v);
  }
  assert.equal(read("README.md").match(/^\*\*(\d+\.\d+\.\d+) RC[1-9][0-9]* —/m)?.[1], v);
});
