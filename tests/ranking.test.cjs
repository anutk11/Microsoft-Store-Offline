const test = require("node:test");
const assert = require("node:assert/strict");
const f = require(
  process.env.STOREPACK_TEST_ENGINE
    ? require("node:path").resolve(process.env.STOREPACK_TEST_ENGINE)
    : "../userscript/Microsoft-Store-Offline.user.js",
);
const family = "Microsoft.ZuneMusic";
const publisher = "CN=Ranking fixture";
const pub = f.publisherId(publisher);
const row = (version, updateDate, arch = "x64", bundle = false, extra = {}) => ({
  kind: "msix",
  name: bundle ? "app.msixbundle" : "app.msix",
  identifier: family + "_" + version + "_" + (bundle ? "neutral_~" : arch + "_") + "_" + pub,
  sha256: "a".repeat(64),
  url: "https://tlu.dl.delivery.mp.microsoft.com/a",
  size: 128,
  updateDate,
  ...extra,
});
const old = row("2019.22031.10091.0", "2019-07-01T00:00:00Z");
const recent = row("11.2610.5.0", "2026-10-15T00:00:00Z");
const unknown = row("10.0.0.0", undefined);
const order = (files) => f.rankMainCandidates(files, family, "x64").map((x) => files[x.index]);
function permutations(rows) {
  if (!rows.length) return [[]];
  return rows.flatMap((row, i) =>
    permutations(rows.filter((_, j) => i !== j)).map((rest) => [row, ...rest]),
  );
}

test("missing date never reverses chronological order of two dated candidates", () => {
  assert.deepEqual(order([old, recent]), [recent, old]);
  for (const input of permutations([old, recent, unknown])) {
    assert.ok(order(input).indexOf(recent) < order(input).indexOf(old));
  }
});
