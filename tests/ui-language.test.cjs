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
