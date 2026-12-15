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
  assert.deepEqual(calls, [
    [file.url, false, 0],
    [file.url, true, 10],
    [file.url, true, 20],
    [location.url, true, 10],
    [location.url, true, 20],
  ]);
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

test("renewal rejects unrelated digests and validation errors", async () => {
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
      message === denied ? /exact-revision renewal failed/ : /Content-Range mismatch/,
    );
    assert.equal(renewals, message === denied ? 1 : 0);
  }
});

test("inspection retries transient failures without recording failed reads", async () => {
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

test("terminal dependency errors expose scheme and host but no signed URL", async () => {
  const candidate = { ...file, url: file.url + "?P1=9999999999&secret=hidden" };
  await assert.rejects(
    f.inspectManifestWithRecovery(candidate, {}, false, "x64", new Map(), {
      makeSource: (row) => ({
        size: row.size,
        async read() {
          throw Error(denied);
        },
      }),
      inspect: (source) => source.read(10, 4),
      locationsFor: async () => {
        throw Error("private token must not escape");
      },
    }),
    (error) => {
      assert.match(error.message, /https:\/\/tlu\.dl\.delivery\.mp\.microsoft\.com/);
      assert.match(error.message, /renewal attempted/);
      assert.match(error.message, /exact-revision renewal failed/);
      assert.doesNotMatch(error.message, /P1=|secret|private token|filestreamingservice/);
      assert.equal(f.safeInspectReason(error.message), error.message);
      assert.match(f.safeInspectReason(error.message + "?secret=hidden"), /withheld/);
      return true;
    },
  );
});

test("cancelled inspection does not retry, renew or return partial proof", async () => {
  let cancelled = false;
  let calls = 0;
  await assert.rejects(
    f.inspectManifestWithRecovery(file, {}, false, "x64", new Map(), {
      cancelled: () => cancelled,
      makeSource: (candidate, budget, mode, stopped) => ({
        size: candidate.size,
        async read() {
          calls++;
          cancelled = true;
          assert.equal(stopped(), true);
          throw Error(timeout);
        },
      }),
      inspect: (source) => source.read(10, 4),
      locationsFor: async () => {
        throw Error("unexpected renewal");
      },
    }),
    /Download cancelled/,
  );
  assert.equal(calls, 1);
});

test("cancelled renewal never starts another inspection", async () => {
  let cancelled = false;
  let calls = 0;
  await assert.rejects(
    f.inspectManifestWithRecovery(file, {}, false, "x64", new Map(), {
      cancelled: () => cancelled,
      makeSource: (candidate) => ({
        size: candidate.size,
        async read() {
          calls++;
          throw Error(denied);
        },
      }),
      inspect: (source) => source.read(10, 4),
      locationsFor: async () => {
        cancelled = true;
        return [location];
      },
    }),
    /Download cancelled/,
  );
  assert.equal(calls, 1);
});

test("cancelling an active SOAP request aborts its transport and ignores late callbacks", async () => {
  let cancelled = false;
  let aborted = 0;
  let callbacks;
  const request = f.requestText(
    "https://fe3cr.delivery.mp.microsoft.com/ClientWebService/client.asmx/secured",
    "POST",
    "<fixture/>",
    "application/soap+xml; charset=utf-8",
    () => cancelled,
    (o) => {
      callbacks = o;
      return {
        abort() {
          aborted++;
          o.onabort();
        },
      };
    },
  );
  cancelled = true;
  await assert.rejects(request, /Download cancelled/);
  assert.equal(aborted, 1);
  callbacks.onload({ status: 200, responseText: "<late/>" });
  assert.equal(aborted, 1);
});

test("cancelled automatic planning stops instead of trying the next main package", async () => {
  let cancelled = false;
  let calls = 0;
  const files = [file, { ...file, identifier: file.identifier.replace("8.2501", "8.2208") }];
  await assert.rejects(
    f.autoPlan(
      files,
      "Microsoft.UI.Xaml.2.8",
      "x64",
      "10.0.26100.0",
      () => {},
      false,
      async () => {
        calls++;
        cancelled = true;
        throw Error("Download cancelled");
      },
      () => cancelled,
    ),
    /Download cancelled/,
  );
  assert.equal(calls, 1);
});

test("renewed URL cannot silently abandon the chosen original HTTP mode", async () => {
  let reads = 0;
  await assert.rejects(
    f.inspectManifestWithRecovery(file, {}, true, "x64", new Map(), {
      makeSource: (candidate, budget, mode) => ({
        size: candidate.size,
        async read() {
          reads++;
          throw Error(mode ? denied : timeout);
        },
      }),
      inspect: (source) => source.read(10, 4),
      locationsFor: async () => [{ ...location, httpUrl: null }],
    }),
    /Renewed original HTTP URL unavailable/,
  );
  assert.equal(reads, 2);
});

test("renewal does not reset the original range budget", async () => {
  const budget = { requests: 2, bytes: 8 };
  let renewals = 0;
  await assert.rejects(
    f.inspectManifestWithRecovery(file, budget, false, "x64", new Map(), {
      makeSource: (candidate, shared) => {
        const request = (o) => {
          if (candidate.url === file.url) {
            o.onreadystatechange({ readyState: 2, status: 403 });
          } else {
            o.onload({
              status: 206,
              finalUrl: candidate.url,
              responseHeaders: "Content-Range: bytes 10-13/64",
              response: new Uint8Array(4).buffer,
            });
          }
          return { abort() {} };
        };
        return f.rangeSource(candidate, shared, false, () => false, request);
      },
      inspect: async (source) => {
        await source.read(10, 4);
        await source.read(10, 4);
      },
      locationsFor: async () => {
        renewals++;
        return [location];
      },
    }),
    /Metadata budget exhausted/,
  );
  assert.equal(renewals, 1);
  assert.deepEqual(budget, { requests: 0, bytes: 0 });
});

test("GM error callback preserves exact HTTP failures before range and stream reads", async () => {
  for (const [fields, renewable] of [
    [{}, true],
    [{ status: 410, statusText: "Gone" }, true],
    [{ status: 0 }, false],
    [{ status: "403" }, false],
    [{ finalUrl: undefined }, false],
    [{ finalUrl: file.url + "?secret=hidden" }, false],
    [{ redirected: true }, false],
    [{ error: "permission denied" }, false],
    [{ statusText: "mixed content" }, false],
    [{ diagnosticCode: "ERR_CERT_COMMON_NAME_INVALID" }, false],
  ]) {
    const request = (o) => {
      o.onerror({ status: 403, finalUrl: o.url, statusText: "Forbidden", ...fields });
      return { abort: () => o.onabort() };
    };
    const budget = { requests: 1, bytes: 4 };
    const source = f.rangeSource(file, budget, false, () => false, request);
    for (const action of [
      () => source.read(0, 4),
      () => f.openRangeStream(file, 0, () => false, request),
    ]) {
      await assert.rejects(action, (error) => {
        assert.equal(f.renewalError(error), renewable);
        assert.doesNotMatch(error.message, /hidden|filestreamingservice/);
        const transient = fields.status === 0 && error.message.startsWith("Range network");
        assert.equal(f.eligibleHttpFallback(error), transient, error.message);
        return true;
      });
    }
  }
});
