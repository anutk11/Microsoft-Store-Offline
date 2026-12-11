const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const root = path.join(__dirname, "..");
const src = path.join(root, "src");

test("ordered lexical modules reproduce every committed userscript byte", () => {
  const parts = JSON.parse(fs.readFileSync(path.join(src, "parts.json"), "utf8"));
  assert(Array.isArray(parts) && parts.length > 1);
  assert.equal(new Set(parts).size, parts.length);
  for (const part of parts) {
    assert.match(part, /^[a-z0-9-]+(?:\/[a-z0-9-]+)*\.jsfrag$/);
  }
  function collect(dir, prefix = "") {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const relative = prefix + entry.name;
      if (entry.isDirectory()) return collect(path.join(dir, entry.name), relative + "/");
      assert(entry.isFile(), "Unexpected non-regular source entry");
      return [relative];
    });
  }
  assert.deepEqual(collect(src).sort(), ["parts.json", ...parts].sort());
  const combined = Buffer.concat(parts.map((part) => fs.readFileSync(path.join(src, part))));
  const committed = fs.readFileSync(path.join(root, "userscript/Microsoft-Store-Offline.user.js"));
  assert(
    combined.equals(committed),
    "Source module order or bytes differ from committed userscript",
  );
  const first = fs.readFileSync(path.join(src, parts[0]), "utf8");
  assert(first.startsWith("// ==UserScript==\n"));
  assert(first.includes("\n// ==/UserScript==\n"));
});
