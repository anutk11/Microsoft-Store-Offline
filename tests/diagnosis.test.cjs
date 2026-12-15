const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("../userscript/Microsoft-Store-Offline.user.js");
const meta = "https://displaycatalog.mp.microsoft.com/v7.0/products/9WZDNCRFHVN5?token=SECRET";
const cdn = "https://tlu.dl.delivery.mp.microsoft.com/filestreamingservice/files/abc?P1=SECRET";
const kind = (r, url = meta, extra) => f.classifyNetwork(r, url, extra).kind;

test("only direct evidence is reported as a filter block", () => {
  assert.equal(kind({ status: 418, finalUrl: meta }), "blocked");
  assert.equal(kind({ status: 200, finalUrl: meta, responseText: "<!DOCTYPE html>" }), "blocked");
  assert.deepEqual(
    f.classifyNetwork({ status: 302, finalUrl: "https://netfree.link/block/" }, meta),
    {
      kind: "blocked",
      status: 302,
      vendor: "NetFree",
    },
  );
  // Microsoft's own servers also answer 403 with an HTML page.
  assert.equal(
    kind({ status: 403, finalUrl: cdn, responseHeaders: "Content-Type: text/html" }, cdn),
    "denied",
  );
  assert.equal(kind({ status: 0 }), "unreachable");
  assert.equal(kind({ status: 503, finalUrl: meta }), "busy");
  assert.equal(kind({ status: 200, finalUrl: cdn }, cdn, { range: true }), "partial");
  assert.equal(kind({ status: 0, error: "net::ERR_CERT_AUTHORITY_INVALID" }), "certificate");
  assert.equal(kind({ status: 0, error: "net::ERR_CERT_COMMON_NAME_INVALID" }, cdn), "hostname");
  assert.equal(kind({ status: 0, error: "not allowed by @connect" }), "permission");
});

test("explanations exist in both languages and never leak request details", () => {
  const cases = [
    [{ status: 418 }, "blocked", true],
    [{ status: 0, error: "net::ERR_CERT_AUTHORITY_INVALID SECRET" }, "certificate", true],
    [{ status: 0 }, "unreachable", true],
    [{ status: 503 }, "busy", false],
    [{ status: 403 }, "denied", true],
  ];
  for (const [reply, expected, filter] of cases) {
    f.netReset();
    f.netFailed(reply, cdn, { range: true });
    for (const lang of ["he", "en"]) {
      const card = f.explainFailure("Main manifest: failed", lang);
      assert.equal(card.kind, expected);
      assert.equal(card.filter, filter);
      assert.deepEqual(card.hosts, ["tlu.dl.delivery.mp.microsoft.com"]);
      const text =
        JSON.stringify(card) + f.filterRequestText(card, lang) + JSON.stringify(f.netSummary());
      assert.doesNotMatch(text, /SECRET|filestreamingservice|P1=/);
      assert.equal(/[א-ת]/.test(card.title), lang === "he");
    }
  }
  f.netReset();
});

test("a later answer clears the fault, and HTTP is offered only without consent", () => {
  f.netReset();
  f.netWorked(meta);
  f.netFailed({ status: 0 }, cdn, { range: true, httpAvailable: true });
  assert.equal(f.explainFailure("x").action, "http");
  assert.equal(f.explainFailure("x", "he", { httpAllowed: true }).kind, "unreachable");
  f.netWorked(cdn);
  assert.equal(f.explainFailure("x").kind, "other");
  assert.equal(f.explainFailure("x", "he", { online: false }).kind, "offline");
  assert.equal(f.explainFailure("Download cancelled").kind, "cancelled");
  assert.equal(f.explainFailure("Main manifest: Unsupported app manifest namespace").kind, "other");
  f.netReset();
});

test("a blocked request records the fault and a web page is never parsed as data", async () => {
  f.netReset();
  const reply = (r) => (o) => {
    queueMicrotask(() => o.onload({ finalUrl: o.url, ...r }));
    return { abort() {} };
  };
  await assert.rejects(
    f.requestText(
      meta,
      "GET",
      undefined,
      undefined,
      () => false,
      reply({ status: 200, responseText: "<html>נטפרי" }),
    ),
    /Web page received/,
  );
  assert.deepEqual(f.netSummary().failed, [
    {
      host: "displaycatalog.mp.microsoft.com",
      scheme: "https",
      kind: "blocked",
      status: 200,
      filter: "NetFree",
    },
  ]);
  await f.requestText(
    meta,
    "GET",
    undefined,
    undefined,
    () => false,
    reply({ status: 200, responseText: "{}" }),
  );
  assert.deepEqual(f.netSummary().failed, []);
  f.netReset();
});

test("glossary is complete in Hebrew and English", () => {
  for (const term of Object.keys(f.GLOSSARY)) {
    for (const lang of ["he", "en"]) {
      const [title, text] = f.glossaryEntry(term, lang);
      assert.ok(title.length > 3 && text.length > 30, term);
      assert.equal(/[א-ת]/.test(text), lang === "he", term);
    }
  }
  assert.equal(f.glossaryEntry("missing"), null);
});
