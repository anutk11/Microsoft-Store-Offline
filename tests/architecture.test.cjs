const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("../userscript/Microsoft-Store-Offline.user.js");
test("Windows architecture hints distinguish x64, x86, ARM64 and ambiguous WOW64", () => {
  for (const [h, arch, source] of [
    [{ architecture: "x86", bitness: "64" }, "x64", "hints"],
    [{ architecture: "arm", bitness: "64" }, "arm64", "hints"],
    [{ architecture: "x86", bitness: "32", wow64: false }, "x86", "hints"],
    [{ architecture: "x86", bitness: "32", wow64: true }, "x64", "estimated"],
    [{ architecture: "x86", bitness: "32" }, "x64", "default"],
    [{ architecture: "arm", bitness: "32" }, "x64", "default"],
    [{}, "x64", "default"],
  ])
    assert.deepEqual(f.architectureHint("Windows", h), { arch, source });
  assert.deepEqual(f.architectureHint("Linux", { architecture: "arm", bitness: "64" }), {
    arch: "x64",
    source: "default",
  });
  assert.deepEqual(f.architectureHint("", {}, "Mozilla/5.0 (Windows NT 10.0; ARM64)"), {
    arch: "arm64",
    source: "estimated",
  });
  assert.deepEqual(f.architectureHint("", {}, "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), {
    arch: "x64",
    source: "estimated",
  });
});
test("architecture detection is bounded and handles privacy denial", async () => {
  const getHighEntropyValues = async (keys) => {
    assert.deepEqual(keys, ["architecture", "bitness", "wow64"]);
    return { architecture: "arm", bitness: "64" };
  };
  assert.deepEqual(
    await f.detectTargetArchitecture({
      userAgentData: { platform: "Windows", getHighEntropyValues },
    }),
    { arch: "arm64", source: "hints" },
  );
  assert.deepEqual(
    await f.detectTargetArchitecture(
      { userAgentData: { platform: "Windows", getHighEntropyValues: () => new Promise(() => {}) } },
      5,
    ),
    { arch: "x64", source: "default" },
  );
  assert.deepEqual(
    await f.detectTargetArchitecture({
      userAgentData: {
        platform: "Windows",
        getHighEntropyValues: async () => {
          throw Error("denied");
        },
      },
    }),
    { arch: "x64", source: "default" },
  );
});
