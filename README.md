# Microsoft Store Offline

**0.2.0 — FE3 candidate link resolver POC, not an offline installer.**

Goal: one Tampermonkey script producing a single offline installer for compatible Windows Store apps, without a private server or helper program.

## Try it
Create a new Tampermonkey script and paste userscript/Microsoft-Store-Offline.user.js. Open a product page at https://apps.microsoft.com/, click the fixed bottom-left button, choose US or IL, and check packages. The three independent endpoint results are diagnostic only. FE3 resolution uses anonymous GetCookie, category-scoped SyncUpdates and GetExtendedUpdateInfo2 (FileUrl only). Candidate links are joined by exact digest and restricted to HTTPS Microsoft delivery hosts. Encrypted packages never receive a download link. Cookie values are kept in memory, not displayed. All links are unverified; no offline or digest verification claim is made.

## Tests
Node 22: node --test tests/*.test.cjs
Fixtures are synthetic. CI runs syntax, Node unit tests and browser-native XML tests. Live checks must be performed separately.

## Status
Implemented: product URL detection, SPA polling, isolated panel, catalog/StoreEdge requests, package classification, anonymous FE3 cookie request and candidate URL resolution.
Pending: live validation of FE3 (including redirects, cookie validity and metadata variants), dependency graph, streaming ZIP64, native installer and disconnected Windows tests.
No license bypass, no policy changes, no user account tokens, no executable generated.
See docs/ROADMAP.md.
