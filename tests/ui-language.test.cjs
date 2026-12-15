const test = require("node:test"),
  assert = require("node:assert/strict");
const {
  uiLanguage,
  uiText,
  uiDiagnostic,
  renderOfflineNotice,
} = require("../userscript/Microsoft-Store-Offline.user.js");
test("UI locale defaults to browser and honors explicit language", () => {
  assert.equal(uiLanguage("he-IL"), "he");
  assert.equal(uiLanguage("en-US"), "en");
  assert.equal(uiLanguage("he", "en"), "en");
  assert.equal(uiText("אתר חבילות בחנות", "en"), "Find Store packages");
  assert.equal(uiDiagnostic("Download cancelled", "he"), "ההורדה בוטלה");
  assert.equal(uiDiagnostic("Checking Microsoft endpoints…", "he"), "בודק את שרתי Microsoft…");
  const store = {},
    win = {},
    rec = {};
  renderOfflineNotice(
    { compatible: 1, official: [{ compatibility: "match" }] },
    store,
    win,
    rec,
    "en",
  );
  assert.match(store.textContent, /online license check/);
  assert.match(win.textContent, /ClipSVC/);
});

test("diagnostic report never serializes FE3 URL, cookie, token or local path", () => {
  const f = require("../userscript/Microsoft-Store-Offline.user.js");
  const file = {
    identifier: "Example.App_1.0.0.0_x64__8wekyb3d8bbwe",
    size: 12,
    url: "https://tlu.dl.delivery.mp.microsoft.com/secret?token=private",
    httpUrl: "http://tlu.dl.delivery.mp.microsoft.com/filestreamingservice/files/private",
    cookie: "PRIVATE_COOKIE",
    updateDate: "2024-01-01",
  };
  const plan = {
    main: { file, manifest: { version: "1.0.0.0", architecture: "x64" } },
    dependencies: [],
    targetArch: "x64",
  };
  const report = f.diagnosticPlan(plan);
  assert.equal(report.totalBytes, 12);
  assert.equal(report.packages[0].identity, file.identifier);
  assert.doesNotMatch(JSON.stringify(report), /https?:|token|cookie|private/i);
  const failure = f.diagnosticFailure("Range error status 403 https://example.org/token=secret");
  assert.deepEqual(failure.statusCodes, [403]);
  assert.equal(failure.errorClass, "range-403");
  assert.doesNotMatch(JSON.stringify(failure), /https?:|token|secret/i);
});
