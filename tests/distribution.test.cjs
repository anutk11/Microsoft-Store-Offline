const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

test("distribution provenance and embedded engine integrity", () => {
  const python = process.platform === "win32" ? "python" : "python3";
  const result = spawnSync(python, ["-B", "tests/distribution_test.py"], {
    cwd: path.join(__dirname, ".."),
    encoding: "utf8",
    timeout: 60000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
