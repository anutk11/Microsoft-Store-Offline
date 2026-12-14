const test = require("node:test"),
  assert = require("node:assert/strict");
const f = require(
  process.env.STOREPACK_TEST_ENGINE
    ? require("node:path").resolve(process.env.STOREPACK_TEST_ENGINE)
    : "../userscript/Microsoft-Store-Offline.user.js",
);
const host = "tlu.dl.delivery.mp.microsoft.com";
const base = "https://" + host + "/filestreamingservice/files/";
const original = "http://" + host + "/filestreamingservice/files/";
const file = {
  name: "framework.appx",
  identifier: "Microsoft.UI.Xaml.2.8_8.2501.31001.0_x64__8wekyb3d8bbwe",
  kind: "msix",
  size: 64,
  updateId: "11111111-1111-4111-8111-111111111111",
  revision: "1",
  digest: "a".repeat(40),
  sha256: "b".repeat(64),
  url: base + "old",
  httpUrl: original + "old",
  origin: {
    categories: ["22222222-2222-4222-8222-222222222222"],
    market: "IL",
    arch: "x64",
    os: "10.0.26100.0",
  },
};
const denied = "Server did not honor HTTP Range (status 403)";
const timeout = "Range network error (https://" + host + "; status 408; fetch failed)";
const location = { digest: file.digest, url: base + "new", httpUrl: original + "new" };

test("manifest HTTP fallback renews a 403 once and discards earlier range proofs", async () => {
  const calls = [];
  let renewals = 0;
  const result = await f.inspectManifestWithRecovery(file, {}, true, "x64", new Map(), {
    makeSource: (candidate, budget, mode) => ({
      size: candidate.size,
      async read(offset, length) {
        calls.push([candidate.url, mode, offset]);
        if (!mode) throw Error(timeout);
        if (candidate.url === file.url && offset === 20) throw Error(denied);
        return new Uint8Array(length).fill(candidate.url === file.url ? 1 : 2);
      },
    }),
    inspect: async (source) => {
      await source.read(10, 4);
      await source.read(20, 4);
      return { version: "8.2501.31001.0" };
    },
    locationsFor: async (item) => {
      renewals++;
      assert.equal(item.updateId, file.updateId);
      assert.equal(item.revision, file.revision);
      assert.equal(item.sha256, file.sha256);
      return [location];
    },
  });
  assert.equal(renewals, 1);
  assert.equal(result.file.url, location.url);
  assert.equal(result.allowHttp, true);
  assert.deepEqual(
    calls,
    [
      [file.url, false, 0],
      [file.url, true, 10],
      [file.url, true, 20],
      [location.url, true, 10],
      [location.url, true, 20],
    ],
  );
  assert.deepEqual(
    result.ranges.map((r) => [r.offset, r.sha256]),
    [10, 20].map((offset) => [offset, new f.Sha256().update(new Uint8Array(4).fill(2)).finish()]),
  );
});

test("manifest renewal is bounded and never authorizes HTTP without consent", async () => {
  let renewals = 0;
  const modes = [];
  await assert.rejects(
    f.inspectManifestWithRecovery(file, {}, false, "x64", new Map(), {
      makeSource: (candidate, budget, mode) => ({
        size: candidate.size,
        async read() {
          modes.push(mode);
          throw Error(denied);
        },
      }),
      inspect: (source) => source.read(10, 4),
      locationsFor: async () => {
        renewals++;
        return [location];
      },
    }),
    /status 403/,
  );
  assert.equal(renewals, 1);
  assert.deepEqual(modes, [false, false]);
});

test("manifest renewal rejects unrelated digests and does not retry validation errors", async () => {
  for (const message of [denied, "Content-Range mismatch"]) {
    let renewals = 0;
    await assert.rejects(
      f.inspectManifestWithRecovery(file, {}, false, "x64", new Map(), {
        makeSource: (candidate) => ({
          size: candidate.size,
          async read() {
            throw Error(message);
          },
        }),
        inspect: (source) => source.read(10, 4),
        locationsFor: async () => {
          renewals++;
          return [{ ...location, digest: "c".repeat(40) }];
        },
      }),
      message === denied ? /unavailable|exact original/ : /Content-Range mismatch/,
    );
    assert.equal(renewals, message === denied ? 1 : 0);
  }
});

test("manifest inspection retries transient range failure without renewing or recording failed reads", async () => {
  let reads = 0;
  const result = await f.inspectManifestWithRecovery(file, {}, false, "x64", new Map(), {
    makeSource: (candidate) => ({
      size: candidate.size,
      async read() {
        if (++reads === 1) throw Error(timeout);
        return new Uint8Array(4);
      },
    }),
    inspect: (source) => source.read(10, 4),
    wait: async () => {},
    locationsFor: async () => {
      throw Error("unexpected renewal");
    },
  });
  assert.equal(reads, 2);
  assert.equal(result.ranges.length, 1);
});
