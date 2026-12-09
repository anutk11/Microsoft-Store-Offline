# Microsoft Store Offline

**0.1.1 — catalog and FE3 handshake POC, not an offline installer.**

Goal: one Tampermonkey script producing a single offline installer for compatible Windows Store apps, without a private server or helper program.

## Try it
Create a new Tampermonkey script and paste userscript/Microsoft-Store-Offline.user.js. Open a product page at https://apps.microsoft.com/, click the fixed bottom-left button, choose US or IL, and check packages. The three independent endpoint results are diagnostic only. The FE3 probe requests an anonymous session cookie and reports only status/expiry, not the cookie value. No MSIX URLs are resolved yet. Win32 links are unverified; no offline or digest verification claim is made.

## Tests
Node 22: node --test tests/*.test.cjs
Fixtures are synthetic. CI is configured for syntax and unit tests. Live checks must be performed separately.

## Status
Implemented: product URL detection, SPA polling, isolated panel, catalog/StoreEdge requests, package classification, anonymous FE3 cookie request.
Pending: live validation, SyncUpdates, GetExtendedUpdateInfo2, dependency graph, streaming ZIP64, native installer and disconnected Windows tests.
No license bypass, no policy changes, no user account tokens, no executable generated.
See docs/ROADMAP.md.
