// Run against an actual unpacked extension in bundled Chromium (MV3).
// The fixture contains no native engines and performs no installation.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
(async () => {
  const extension = path.resolve(process.argv[2]);
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "storepack-mv3-"));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension],
    });
    const worker =
      context.serviceWorkers()[0] ||
      (await context.waitForEvent("serviceworker", { timeout: 20000 }));
    const url = new URL(worker.url()),
      origin = url.protocol + "//" + url.host;
    assert(origin.startsWith("chrome-extension://"));
    const page = await context.newPage(),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(origin + "/app.html");
    assert.equal(await page.title(), "StorePack Offline");
    assert(await page.locator("#empty").isVisible());
    await page.locator("#shellLanguage").selectOption("he");
    assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
    assert.equal(await page.locator("button[type=submit]").textContent(), "פתח אפליקציה");
    await page.locator("#shellLanguage").selectOption("en");
    assert.equal(await page.locator("html").getAttribute("dir"), "ltr");
    assert.equal(await page.locator("button[type=submit]").textContent(), "Open app");
    await page.locator("#product").fill("https://example.org/detail/9WZDNCRFHVN5");
    await page.locator("button[type=submit]").click();
    assert.match(await page.locator("#formStatus").textContent(), /valid Microsoft Store link/);
    await page.locator("#product").fill("https://apps.microsoft.com/detail/9WZDNCRFHVN5");
    await page.locator("button[type=submit]").click();
    await page.waitForURL(origin + "/app.html?id=9WZDNCRFHVN5");
    const panel = page.locator("#ms-offline-poc");
    await panel.locator("#check").waitFor({ state: "visible" });
    await page.waitForFunction(
      () => !document.querySelector("#ms-offline-poc").shadowRoot.querySelector("#check").disabled,
    );
    assert.equal(
      await page.evaluate(() => globalThis.StorePackProductUrl()),
      "https://apps.microsoft.com/detail/9WZDNCRFHVN5",
    );
    assert(await panel.locator("section").isVisible());
    assert(
      await page.evaluate(() => typeof showSaveFilePicker === "function"),
      "extension tab requires native save picker",
    );
    assert(await panel.locator("#toggle").isHidden());
    await panel.locator("#uiLanguage").selectOption("he");
    assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
    assert.equal(await panel.locator("#check").textContent(), "אתר חבילות בחנות");
    assert.equal(await panel.locator("#copyDiagnostic").textContent(), "העתק דוח אבחון");
    await panel.locator("#uiLanguage").selectOption("en");
    assert.equal(await page.locator("html").getAttribute("dir"), "ltr");
    assert.equal(await panel.locator("#check").textContent(), "Find Store packages");
    assert.equal(
      await panel.locator("#copyDiagnostic").textContent(),
      "Copy sanitized diagnostic report",
    );
    assert(await panel.locator("#storeLicenseInfo").isHidden());
    assert(await panel.locator("#win32LicenseInfo").isHidden());
    assert.equal(await panel.locator("#storeLicenseInfo").getAttribute("class"), "info");
    assert.equal(await panel.locator("#win32LicenseInfo").getAttribute("class"), "positive");
    const manifest = await page.evaluate(() => chrome.runtime.getManifest());
    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, ["activeTab"]);
    assert(
      !manifest.content_scripts &&
        !manifest.web_accessible_resources &&
        !manifest.externally_connectable,
    );
    assert.deepEqual(manifest.optional_host_permissions, [
      "http://*.dl.delivery.mp.microsoft.com/*",
    ]);
    assert(
      manifest.host_permissions.includes("https://api.github.com/repos/microsoft/winget-pkgs/*") &&
        manifest.host_permissions.includes(
          "https://raw.githubusercontent.com/microsoft/winget-pkgs/*",
        ),
    );
    assert(await panel.locator("#wingetPanel").isHidden());
    assert.equal(await page.evaluate(() => typeof StorePackWingetFetch), "function");
    assert.equal(
      await page.evaluate(async () => {
        try {
          await StorePackWingetFetch(
            "https://api.github.com/repos/evil/winget-pkgs/git/ref/heads/master",
          );
          return false;
        } catch {
          return true;
        }
      }),
      true,
    );
    // Positive request through the actual extension worker; controlled response.
    const githubUrl = "https://api.github.com/repos/microsoft/winget-pkgs/git/ref/heads/master";
    await worker.evaluate((url) => {
      globalThis.__wingetTestOriginalFetch = globalThis.fetch;
      globalThis.fetch = async (u, opts) => {
        if (
          u !== url ||
          opts.method !== "GET" ||
          opts.credentials !== "omit" ||
          opts.redirect !== "error"
        )
          throw Error("Unexpected Winget worker request");
        const r = new Response('{"ref":"refs/heads/master"}', { status: 200 });
        Object.defineProperty(r, "url", { value: u });
        return r;
      };
    }, githubUrl);
    try {
      const result = await page.evaluate((url) => StorePackWingetFetch(url), githubUrl);
      assert.equal(result.status, 200);
      assert.equal(JSON.parse(result.text).ref, "refs/heads/master");
    } finally {
      await worker.evaluate(() => {
        globalThis.fetch = globalThis.__wingetTestOriginalFetch;
        delete globalThis.__wingetTestOriginalFetch;
      });
    }
    // Controlled responses via extension-page fetch; no external test account.
    const response = await page.evaluate(async () => {
      const url = "https://tlu.dl.delivery.mp.microsoft.com/filestreamingservice/files/abc";
      const original = globalThis.fetch;
      globalThis.fetch = async (u, o) => {
        const r = new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 206,
          headers: { "Content-Range": "bytes 0-3/4" },
        });
        Object.defineProperty(r, "url", { value: url });
        return r;
      };
      try {
        return await new Promise((resolve) =>
          GM_xmlhttpRequest({
            url,
            method: "GET",
            responseType: "arraybuffer",
            headers: { Range: "bytes=0-3" },
            onload: (r) => resolve([...new Uint8Array(r.response)]),
            onerror: () => resolve([]),
          }),
        );
      } finally {
        globalThis.fetch = original;
      }
    });
    assert.deepEqual(response, [1, 2, 3, 4]);
    assert.deepEqual(errors, []);
    console.log("MV3_BROWSER_PASS");
  } finally {
    await context?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
