// Full panel journey in Chromium against an in-page imitation of Microsoft's
// endpoints: discovery, dependency planning, saving, HTTP consent and filter
// explanations. No real network, package or installation is involved.
const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const { deflateRawSync, crc32 } = require("node:zlib");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const engine = require("../userscript/Microsoft-Store-Offline.user.js");

const publisher =
  "CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US";
const publisherId = engine.publisherId(publisher);
const host = "tlu.dl.delivery.mp.microsoft.com";
const category = "22222222-2222-4222-8222-222222222222";
const sha = (b) => createHash("sha256").update(b).digest("hex");

function zip(name, text) {
  const data = Buffer.from(text),
    n = Buffer.from(name),
    crc = crc32(data);
  const local = Buffer.alloc(30),
    central = Buffer.alloc(46),
    end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(n.length, 26);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(n.length, 28);
  const offset = 30 + n.length + data.length;
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + n.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([local, n, data, central, n, end]);
}
function appx(name, version, framework, dependency = "") {
  return zip(
    "AppxManifest.xml",
    `<?xml version="1.0" encoding="utf-8"?><Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"><Identity Name="${name}" Publisher="${publisher}" Version="${version}" ProcessorArchitecture="x64"/><Properties><DisplayName>${name}</DisplayName>${framework ? "<Framework>true</Framework>" : ""}</Properties><Dependencies><TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0"/>${dependency}</Dependencies></Package>`,
  );
}
const need = `<PackageDependency Name="Microsoft.VCLibs.140.00" MinVersion="14.0.30704.0" Publisher="${publisher}"/>`;
const packages = [
  ["Microsoft.WindowsCalculator", "11.2610.5.0", false, "2026-10-15T00:00:00Z", need],
  // A missing date on an older version must not stop automatic selection.
  ["Microsoft.WindowsCalculator", "10.1906.55.0", false, "", need],
  ["Microsoft.VCLibs.140.00", "14.0.33519.0", true, "2025-05-01T00:00:00Z", ""],
].map(([name, version, framework, date, dep], i) => {
  const bytes = appx(name, version, framework, dep);
  return {
    name,
    version,
    date,
    bytes: bytes.toString("base64"),
    size: bytes.length,
    sha256: sha(bytes),
    sha1: createHash("sha1").update(bytes).digest("hex"),
    full: `${name}_${version}_x64__${publisherId}`,
    id: i + 1,
    updateId: randomUUID(),
    path: "/filestreamingservice/files/" + randomUUID(),
  };
});
const stub = Buffer.alloc(128);
stub.write("MZ");
stub.writeUInt32LE(64, 60);
stub.writeUInt32LE(0x4550, 64);
stub.writeUInt16LE(0x8664, 68);
stub.writeUInt16LE(0x20b, 88);
const source = fs.readFileSync(
  path.join(__dirname, "../userscript/Microsoft-Store-Offline.user.js"),
  "utf8",
);
const marker = "const EMBEDDED_STUB = null; // @build-stub";
assert.equal(source.split(marker).length, 2);
const ready = source.replace(
  marker,
  "const EMBEDDED_STUB = " +
    JSON.stringify({
      x64: {
        encoding: "deflate-raw",
        base64: deflateRawSync(stub).toString("base64"),
        size: stub.length,
        sha256: sha(stub),
      },
    }) +
    ";",
);

// Runs in the page. Mode selects which fault the imitation network injects.
function installNetwork({ packages, host, category, family, mode }) {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const soap = (body) =>
    '<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body>' +
    body +
    "</s:Body></s:Envelope>";
  const cookie = "<Expiration>2099-01-01T00:00:00Z</Expiration><EncryptedData>AAAA</EncryptedData>";
  const sync = () =>
    soap(
      "<SyncUpdatesResponse><SyncUpdatesResult><NewUpdates>" +
        packages
          .map(
            (p) =>
              `<UpdateInfo><ID>${p.id}</ID><Xml>${esc(`<UpdateIdentity UpdateID="${p.updateId}" RevisionNumber="1"/><Properties${p.date ? ` CreationDate="${p.date}"` : ""}/>`)}</Xml></UpdateInfo>`,
          )
          .join("") +
        "</NewUpdates><ExtendedUpdateInfo><Updates>" +
        packages
          .map(
            (p) =>
              `<Update><ID>${p.id}</ID><Xml>${esc(`<ExtendedProperties PackageIdentityName="${p.name}"/><Files><File FileName="${p.updateId}.appx" Digest="${p.sha1}" DigestAlgorithm="SHA1" Size="${p.size}" InstallerSpecificIdentifier="${p.full}"><AdditionalDigest Algorithm="SHA256">${p.sha256}</AdditionalDigest></File></Files>`)}</Xml></Update>`,
          )
          .join("") +
        "</Updates></ExtendedUpdateInfo></SyncUpdatesResult></SyncUpdatesResponse>",
    );
  const catalog = {
    Product: {
      LocalizedProperties: [{ ProductTitle: "Windows Calculator", PublisherName: "Microsoft" }],
      DisplaySkuAvailabilities: [
        {
          Sku: {
            Properties: {
              FulfillmentData: { WuCategoryId: category, PackageFamilyName: family },
              Packages: [],
            },
          },
        },
      ],
    },
  };
  globalThis.__mode = mode;
  globalThis.__requests = [];
  globalThis.GM_xmlhttpRequest = (o) => {
    const u = new URL(o.url),
      m = globalThis.__mode;
    globalThis.__requests.push(u.protocol + "//" + u.hostname);
    const send = (status, more) =>
      setTimeout(
        () => o.onload({ status, finalUrl: o.url, responseHeaders: "", ...more }),
        globalThis.__delay || 5,
      );
    const fail = (more) => setTimeout(() => o.onerror({ status: 0, ...more }), 5);
    if (u.hostname.startsWith("displaycatalog")) {
      if (m === "block-page")
        send(200, {
          responseText: "<!DOCTYPE html><html><body>הדף נחסם על ידי נטפרי</body></html>",
        });
      else send(200, { responseText: JSON.stringify(catalog) });
    } else if (u.hostname.startsWith("storeedgefd")) {
      if (m === "block-page") send(418, { responseText: "blocked" });
      else if (u.pathname.includes("packageManifests")) send(404, { responseText: "" });
      else send(200, { responseText: '{"Payload":{"Skus":[]}}' });
    } else if (u.hostname.startsWith("fe3")) {
      if (o.data.includes("<GetCookie "))
        send(200, {
          responseText: soap("<GetCookieResult>" + cookie + "</GetCookieResult>"),
        });
      else if (o.data.includes("<SyncUpdates ")) send(200, { responseText: sync() });
      else {
        const p = packages.find((x) => o.data.includes(x.updateId));
        send(200, {
          responseText: soap(
            `<GetExtendedUpdateInfo2Result><FileLocations><FileLocation><FileDigest>${p.sha1}</FileDigest><Url>http://${host}${p.path}</Url></FileLocation></FileLocations></GetExtendedUpdateInfo2Result>`,
          ),
        });
      }
    } else {
      const https = u.protocol === "https:";
      if (https && m === "http-only") fail({ error: "net::ERR_CERT_COMMON_NAME_INVALID" });
      else if (m === "no-certificate") fail({ error: "net::ERR_CERT_AUTHORITY_INVALID" });
      else if (m === "whole-file")
        setTimeout(
          () => o.onreadystatechange({ readyState: 2, status: 200, responseHeaders: "" }),
          5,
        );
      else {
        const p = packages.find((x) => x.path === u.pathname),
          [, a, b] = o.headers.Range.match(/(\d+)-(\d+)/).map(Number);
        const bytes = Uint8Array.from(atob(p.bytes), (c) => c.charCodeAt(0));
        if (m === "modified-save" && globalThis.__saving && a === 0) bytes[bytes.length - 23] ^= 1;
        send(206, {
          responseHeaders: `Content-Range: bytes ${a}-${b}/${p.size}\r\n`,
          response: bytes.slice(a, b + 1).buffer,
        });
      }
    }
    return { abort() {} };
  };
  globalThis.GM_getValue = () => undefined;
  globalThis.GM_setValue = () => {};
  globalThis.showSaveFilePicker = async (options) => {
    globalThis.__saving = true;
    globalThis.__saved = { name: options.suggestedName, chunks: [], closed: false };
    return {
      createWritable: async () => ({
        write: async (b) => void globalThis.__saved.chunks.push(new Uint8Array(b)),
        close: async () => void (globalThis.__saved.closed = true),
        abort: async () => void (globalThis.__saved.aborted = true),
      }),
    };
  };
}

(async () => {
  const shots = process.env.STOREPACK_SCREENSHOTS;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const family = "Microsoft.WindowsCalculator_" + publisherId;
  async function open(mode, locale = "he-IL", viewport = { width: 900, height: 900 }) {
    const context = await browser.newContext({ locale, viewport });
    const page = await context.newPage();
    page.faults = [];
    page.on("pageerror", (e) => page.faults.push(e.message));
    await page.route("**/*", (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: "<!doctype html><title>Store</title><body style='background:#eef1f5'></body>",
      }),
    );
    await page.goto("https://apps.microsoft.com/detail/9WZDNCRFHVN5");
    await page.evaluate(installNetwork, { packages, host, category, family, mode });
    await page.addScriptTag({ content: ready });
    await page.locator("#toggle").click();
    const shot = async (name) => {
      if (shots)
        await page.locator("section").screenshot({ path: path.join(shots, name + ".png") });
    };
    return { page, shot, q: (id) => page.locator("#" + id) };
  }
  const start = async ({ page, q }) => {
    await page.waitForFunction(
      () => !document.querySelector("#ms-offline-poc").shadowRoot.querySelector("#check").disabled,
    );
    await q("check").click();
  };
  const problem = async ({ q }, kind) => {
    await q("problem").waitFor({ state: "visible", timeout: 30000 });
    assert.equal(await q("problem").getAttribute("data-kind"), kind);
  };
  const enabled = ({ page }) =>
    page.waitForFunction(
      () => !document.querySelector("#ms-offline-poc").shadowRoot.querySelector("#save").disabled,
      null,
      { timeout: 30000 },
    );
  try {
    // One click prepares; a second click saves a structurally complete file.
    let ui = await open("ok");
    await ui.shot("1-start");
    await start(ui);
    await enabled(ui);
    assert.match(await ui.q("catalogStatus").textContent(), /Windows Calculator/);
    assert.match(await ui.q("planSummary").textContent(), /11\.2610\.5\.0.*רכיב עזר אחד/);
    assert(await ui.q("problem").isHidden());
    await ui.shot("2-ready");
    await ui.q("save").click();
    await ui.q("nextSteps").waitFor({ state: "visible" });
    await ui.shot("3-saved");
    const saved = await ui.page.evaluate(() => ({
      name: __saved.name,
      closed: __saved.closed,
      size: __saved.chunks.reduce((n, b) => n + b.length, 0),
      plain: __requests.some((x) => x.startsWith("http://")),
    }));
    assert.equal(saved.name, "Windows Calculator-11.2610.5.0-x64.exe");
    assert(saved.closed && saved.size > 1000 && !saved.plain);
    assert.deepEqual(ui.page.faults, []);

    // HTTPS fails: nothing uses plain HTTP until the person approves it.
    ui = await open("http-only");
    await start(ui);
    await problem(ui, "http");
    assert(!(await ui.page.evaluate(() => __requests.some((x) => x.startsWith("http://")))));
    await ui.shot("4-approve-http");
    await ui.q("problemAction").click();
    await enabled(ui);
    assert(await ui.q("allowHttp").evaluate((x) => x.checked));
    await ui.q("save").click();
    await ui.q("nextSteps").waitFor({ state: "visible" });
    assert.deepEqual(ui.page.faults, []);

    // A block page is named, with a request that can be sent to the provider.
    ui = await open("block-page");
    await start(ui);
    await problem(ui, "blocked");
    assert.match(await ui.q("problemTitle").textContent(), /נטפרי/);
    assert.match(await ui.q("problemHosts").textContent(), /displaycatalog\.mp\.microsoft\.com/);
    assert(await ui.q("copyFilter").isVisible());
    await ui.shot("5-filter");
    await ui.page.evaluate(() => (globalThis.__mode = "ok"));
    await ui.q("retry").click();
    await enabled(ui);
    assert(await ui.q("problem").isHidden());

    for (const [mode, kind] of [
      ["no-certificate", "certificate"],
      ["whole-file", "partial"],
    ]) {
      ui = await open(mode);
      await start(ui);
      await problem(ui, kind);
      assert(await ui.q("copyFilter").isVisible());
      assert(await ui.q("save").isDisabled());
    }

    // A file changed on the way is refused and never finalized.
    ui = await open("modified-save", "en-US");
    await start(ui);
    await enabled(ui);
    await ui.q("save").click();
    await problem(ui, "modified");
    assert(await ui.page.evaluate(() => __saved.aborted && !__saved.closed));
    assert.match(await ui.q("problemTitle").textContent(), /changed/);
    await ui.shot("6-modified-en");

    // Help bubbles stay on screen on a phone-sized window.
    ui = await open("ok", "he-IL", { width: 360, height: 640 });
    await ui.q("settings").locator("> summary").click();
    for (const tip of await ui.page.locator("#settings .tip").all()) {
      await tip.click();
      const box = await ui.q("bubble").boundingBox();
      assert(
        box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 360 && box.y + box.height <= 640,
      );
      await ui.page.keyboard.press("Escape");
      assert(await ui.q("bubble").isHidden());
    }
    await ui.page.locator("#settings .tip").first().click();
    if (shots) await ui.page.screenshot({ path: path.join(shots, "7-bubble.png") });
    console.log("FRIENDLY_FLOW_PASS");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
