# Microsoft Store Offline

**0.5.8 — FE3 resolver plus native local-package installer POC; not yet a single-file browser-generated installer.**

Goal: one Tampermonkey script producing a single offline installer for compatible Windows Store apps, without a private server or helper program.

## Try it
Create a new Tampermonkey script and paste userscript/Microsoft-Store-Offline.user.js. Open a product page at https://apps.microsoft.com/, click the fixed bottom-left button, choose US or IL, and check packages. The three independent endpoint results are diagnostic only. FE3 resolution uses anonymous GetCookie, category-scoped SyncUpdates and GetExtendedUpdateInfo2 (FileUrl only). Candidate links are joined by exact digest and restricted to HTTPS Microsoft delivery hosts. Encrypted packages never receive a download link. Cookie values are kept in memory, not displayed. All links are unverified; no offline or digest verification claim is made.

## Tests
Node 22: node --test tests/*.test.cjs
Fixtures are synthetic. CI runs syntax, Node unit tests and browser-native XML tests. Live checks must be performed separately.

## Status
Implemented: product URL detection, SPA polling, isolated panel, catalog/StoreEdge requests, package classification, anonymous FE3 cookie request and candidate URL resolution.
Pending: live validation of FE3 (including redirects, cookie validity and metadata variants), dependency graph, streaming ZIP64, embedded installer archive and disconnected Windows tests.
No license bypass, no policy changes, no user account tokens, no browser-generated executable yet.
See docs/ROADMAP.md.

## Native installer
See installer/README.md. A separate experimental Windows console binary performs local SHA-256/manifest identity checks and per-user deployment through PackageManager. Windows CI builds it and runs non-installing smoke tests. The browser pipeline does not yet embed this binary.

## Archive POC
Native --archive-check validates a restricted Store-mode ZIP/ZIP64 payload appended to an EXE, including offsets, filenames, local/central consistency, descriptors and CRC. It does not extract or install packages. See docs/ARCHIVE.md.

## Embedded installer POC
The native stub can now read its own overlay, validate the canonical manifest, stage packages in a restricted local directory, verify SHA-256 and exact full identities, request explicit consent and invoke Windows deployment. Actual offline deployment is not yet proven. No browser writer yet.

## Dependency planning
The userscript now offers a manual main-package selection and target OS/architecture, then inspects bounded HTTP ranges of candidate MSIX files. It reads nested stored bundle members and resolves required framework dependencies by exact publisher, name, architecture, target OS and numeric version, with bounded backtracking. The plan is diagnostic only: no authenticated complete download, no browser archive writer, no offline claim. See docs/DEPENDENCIES.md.

## Experimental browser EXE export
Use the CI-built userscript artifact (not the source file) to enable export. After selecting a main package and resolving dependencies, export requires exact FE3 identity and SHA-256, x64 target, Chrome/Edge save picker and successful bounded range downloads. The writer streams 4 MiB chunks into ZIP64 Store mode with CRC and incremental SHA-256, appends the verified native stub, and aborts the writable file on errors. Offline licensing and installation remain unproven. No signature on the outer EXE. See docs/WRITER.md.

## Live diagnostics
The separate Live Store diagnostics workflow checks public catalog, FE3 cookie, SyncUpdates, matched HTTPS candidate URLs and bounded manifest reads for Media Player, Calculator and Paint. It reports a stage-by-stage result without logging signed URLs or cookies. The diagnostic Chromium transport emulates GM requests; it is not a Tampermonkey integration test. No deployment.

The first live probe received HTTP 403 from DisplayCatalog for all three products. A separate public StoreEdge product endpoint is now attempted if the catalog request fails or returns no category. The probe checks the FE3 cookie even if catalog discovery fails. No authentication bypass, proxy, or TLS downgrade is used.

Live run 48413572474 confirmed StoreEdge category discovery for all three test apps; FE3 GetCookie still failed at the transport layer. The next probe compares Windows and Linux system trust stores (TLS verification remains enabled) and records sanitized transport codes. Secured SOAP requests use FE3CR. Export now requires explicitly validated SHA-256; an invalidated hash cannot fall back to the primary digest.

Live run 48414630774 reached FE3 over verified TLS on Windows, but GetCookie returned HTTP 500 for all three apps. Linux failed certificate chain validation (UNABLE_TO_GET_ISSUER_CERT_LOCALLY). The anonymous GetCookie request now uses the public empty-ticket 1.40 structure and reports only bounded SOAP fault codes on HTTP errors. TLS verification remains mandatory; no credentials or certificate exceptions are introduced.

## Public payload transport experiment
0.5.4 live Windows CI resolved catalog, FE3 cookie, revisions, SHA-256 and URLs for all three test products. The attempted HTTPS upgrade of the original CDN URLs failed hostname validation. Version 0.5.5 introduces an explicit opt-in for exact original HTTP payload URLs, only with authenticated FE3 SHA-256 metadata. HTTP does not authenticate the transport or protect confidentiality. All selected package bytes must match SHA-256 and every inspected range must match the final bytes; otherwise the file writer aborts. Catalog and SOAP remain HTTPS. Windows signature/license checks remain in force. The live diagnostic uses this public payload mode, with a 32 MiB full-hash cap; actual Tampermonkey mixed-content behavior and offline deployment remain unverified.

## Live end-to-end preflight
Windows live run 48421778606 verified the complete SHA-256 of Media Player (12,417,253 bytes) and Calculator (16,316,867 bytes); Paint manifest passed but full hash was skipped by the 32 MiB diagnostic limit. Linux still fails FE3 certificate validation. New real-overlay job ranks x64 Calculator candidates, resolves dependencies, writes a temporary actual EXE through the browser writer, and invokes native --embedded-check. It publishes only a diagnostic report, not Microsoft package binaries. No deployment. The new job is a test under development, not an established success.

## Offline acceptance and automatic selection
Real Calculator overlay preflight passed in run 48422634628, with six packages and 40,123,427 output bytes. Automatic selection now shares the live integration planner for the three established product bindings. Other products still require manual selection. See docs/OFFLINE_TEST.md for the isolated desktop VM acceptance harness. No actual offline installation or launch is claimed yet.

## Browser compatibility fix
A real Tampermonkey screenshot reported Range body length mismatch and default selection of a UI.Xaml dependency. Range verification now accepts genuine cross-realm ArrayBuffers via the intrinsic byteLength getter, retains exact size checks and reports expected/received bytes separately from type errors. Known products only show ranked main-package candidates in the main selector; framework candidates remain in the dependency pool. Raw diagnostics are collapsed. The cross-realm explanation is a hypothesis pending a repeat test in Tampermonkey; no range validation was weakened.
