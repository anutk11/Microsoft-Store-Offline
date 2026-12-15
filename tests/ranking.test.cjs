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

test("date policy preserves uncertainty including an actually newest undated package", async () => {
  const newestUnknown = row("3000.0.0.0", undefined);
  const invalid = row("9999.0.0.0", "2026-02-30T00:00:00Z");
  const expected = [recent, old, invalid, newestUnknown];
  assert.deepEqual(order([newestUnknown, invalid, old, recent]), expected);
  const inputs = [old, recent, newestUnknown];
  assert.equal(f.rankingDatePolicy(f.rankMainCandidates(inputs, family, "x64")), "manual-mixed");
  let called = false;
  await assert.rejects(
    f.autoPlan(
      inputs,
      family,
      "x64",
      "10.0.26100.0",
      () => {},
      false,
      async () => {
        called = true;
      },
    ),
    /choose a main package manually/,
  );
  assert.equal(called, false);
  assert.deepEqual(order([unknown, newestUnknown, invalid]), [invalid, newestUnknown, unknown]);
  assert.equal(
    f.rankingDatePolicy(f.rankMainCandidates([unknown, invalid], family, "x64")),
    "version-only",
  );
});

test("partial dates are accepted only when date and version agree", async () => {
  const policy = (rows) => f.rankingDatePolicy(f.rankMainCandidates(rows, family, "x64"));
  const older = row("10.0.0.0", "2020-01-01T00:00:00Z");
  assert.equal(policy([older, recent, unknown]), "agreed");
  assert.equal(policy([older, recent, row("11.2610.5.1", undefined)]), "manual-mixed");
  // A dated legacy version (2019.x) is known to be older, whatever its number.
  assert.equal(policy([old, recent, unknown]), "agreed");
  assert.equal(policy([recent, row("2020.1.0.0", undefined)]), "manual-mixed");
  // The undated 11.x package may well be newer than the dated 2019.x one.
  assert.equal(policy([old, row("11.0.0.0", undefined)]), "manual-mixed");
  const tried = [];
  await assert.rejects(
    f.autoPlan(
      [older, unknown, recent],
      family,
      "x64",
      "10.0.26100.0",
      () => {},
      false,
      (files, i) => {
        tried.push(files[i]);
        throw Error("unavailable");
      },
    ),
    /No verified candidate plan/,
  );
  assert.deepEqual(tried, [recent], "never falls back to an uncertain order");
});

test("fixed tie keys, numeric four-part versions and eligible architectures", () => {
  const date = "2024-05-01T00:00:00Z";
  const a = row("1.2.3.10", date);
  const b = row("1.2.3.9", date);
  const neutral = row("1.2.3.10", date, "neutral");
  const bundle = row("1.2.3.10", date, "neutral", true);
  const x86 = row("9999.0.0.0", date, "x86");
  const arm = row("9999.0.0.0", date, "arm64");
  const framework = { ...a, identifier: "Example.Framework_9999.0.0.0_x64__" + pub };
  const tie = { ...a, sha256: "b".repeat(64) };
  for (const input of permutations([a, b, neutral, bundle, tie])) {
    assert.deepEqual(order([...input, x86, arm, framework]), [bundle, a, tie, neutral, b]);
  }
  const sameDay = row("1.0.0.0", "2024-05-01T15:00:00Z");
  assert.deepEqual(order([a, sameDay]), [sameDay, a]);
});

test("seeded shuffled subsets preserve pair ordering and transitivity", () => {
  let seed = 123456789;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pool = Array.from({ length: 12 }, (_, i) =>
    row(
      i + 1 + ".2.3.4",
      i % 4 === 0 ? undefined : "2024-01-" + String(1 + (i % 5)).padStart(2, "0"),
    ),
  );
  const baseline = order(pool);
  for (let run = 0; run < 200; run++) {
    const shuffled = [...pool];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const subset = shuffled.filter(() => random() < 0.75);
    assert.deepEqual(
      order(subset),
      baseline.filter((item) => subset.includes(item)),
    );
  }
});

test("autoPlan accepts numeric ordering when all dates are missing", async () => {
  const rows = [unknown, row("12.0.0.0", null)];
  const result = await f.autoPlan(
    rows,
    family,
    "x64",
    "10.0.26100.0",
    () => {},
    false,
    async (files, index) => ({
      main: {
        file: files[index],
        manifest: {
          name: family,
          publisher,
          architecture: "x64",
          version: files[index].identifier.split("_")[1],
        },
      },
      dependencies: [],
      warnings: [],
      status: "manifest-plan-unverified",
    }),
  );
  assert.equal(result.candidate.version, "12.0.0.0");
});
