# Changelog

Historical implementation checkpoints, not claims of present-day compatibility. The original versioned notes below are preserved as written; some describe tests that were still pending at that time. See [roadmap](docs/ROADMAP.md) for outstanding acceptance gates. The recorded checkpoints do not imply that every intervening version had a public release.

## 0.5.49 RC1 review (unreleased)

- New version number, so this build can be told apart from 0.5.48 RC2 in Tampermonkey and in reports. Supersedes the unpublished 0.5.48 RC3 review.
- Simpler three-step panel: one click prepares, one click saves. Technical controls moved to Advanced settings; short help bubbles explain unavoidable terms in Hebrew and English.
- Plain-language failure cards, including internet filtering: direct evidence (block page, block status, replaced certificate, removed partial downloads) is separated from possible causes, with a ready request for the filtering provider. No bypass is offered. Only host names, status numbers and known classes are kept, in memory.
- Plain HTTP is offered at the moment HTTPS fails and still needs an explicit click.
- Automatic selection continues with partial FE3 dates when no undated package can be newer by version; otherwise the choice stays manual.
- Clearer installer dialogs. Package identity and publisher remain visible; hash, identity, role, signature and licensing checks are unchanged.
- No release, deployment acceptance or signature is implied by this entry.

## 0.5.48 RC3 review (unreleased)

- Identify both CI preview ZIPs by commit, record their channel and verify compressed native engine content in both packagers.
- Preserve chronological ordering when FE3 dates are partial; require manual choice for mixed dates, and document version-only fallback.
- Recover exact-revision payload URLs during inspection, discard partial proof, bound retries, and cancel manual/automatic inspection.
- Replace raw diagnostic JSON with allowlisted evidence fields; copy a sanitized report.
- Record TLS observations without trust overrides; separate compatibility, preflight, deployment, registration, launch and functional evidence.
- No tag, release, deployment acceptance or signature is implied by this entry.

## 0.2.0 implementation notes
The candidate resolver uses an experimental fixed Windows 11 x64 Retail profile and public FE3 category baseline. Sources: https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-wusp/2f66a682-164f-47ec-968e-e43c0a85dc21 and https://jackparker.co.uk/blog/generate-direct-microsoft-store-download-links-via-an-undocumented-api/ . Candidate links require HTTPS Microsoft CDN hosts and digest matching; no decryption metadata is requested. No claim of entitlement, offline installation or complete dependency coverage. Live validation remains open. Browser tests use synthetic fixtures.

## 0.3.0 local native installer POC
Added an x64 MSVC /MT console implementation with local-file checks, SHA-256 and expected package full-name matching, package/bundle manifest readers, URI encoding and one PackageManager deployment operation for main plus dependencies. CI builds and checks imports; no live deployment test yet. The archive reader, protected temporary extraction, GUI and browser integration remain open. Gate 2 is not accepted until a real app launches in an offline VM.

## 0.3.1 archive reader
Native build 0.3.0 compiled successfully. Its smoke assertions passed but the shell propagated the final expected nonzero exit; fixed the test harness. Added a bounded, strict ZIP/ZIP64 structural and CRC reader with synthetic archive fixtures. Extraction, metadata authenticity, browser writer and actual deployment remain separate gates.

## 0.3.2 staging and consent
Added strict canonical JSON manifest, exact file coverage, bounded CRC/SHA-256 copying to a randomized user/SYSTEM ACL-protected staging directory, second preflight after staging, and self-overlay consent before the existing deployment call. CI exercises unsigned synthetic MSIX preflight and cancellation only; same-user hostile processes and abrupt termination are not fully mitigated. No trust-policy changes or actual deployment in CI. Next: browser-side writer and dependency resolver; gate 2 still requires disconnected VM deployment.

## 0.4.0 dependency POC
Added bounded ZIP32/ZIP64 central-directory range reader, manifest CRC/inflate caps, nested stored bundle inspection, target family/architecture checks, bounded recursive framework solver and UI selection. Candidate list limited to 24, network metadata budget 32 MiB/220 requests, central directory limit 4 MiB and manifest limit 1 MiB. No full-download fallback, language/resource provisioning, optional bundle support, publisher canonicalization, authenticating full package hashes or automatic product-to-main binding yet. FE3 target profile remains x64. Live Store API and offline deployment remain open. Next gate: browser ZIP64 writer and trusted digest/identity binding.

## 0.5.0 browser builder POC
Added bounded range-to-disk streaming (not GM responseType stream), incremental SHA-256, strict ZIP64 writer, publisher-ID binding, x64-only export and CI embedding of the native stub. Build artifact is the standalone userscript. Export requires a SHA-256 from FE3 metadata and refuses ambiguous/failed manifest inspections. No server-side code or helper. Live API compatibility, genuine offline deployment, language/resource selection, signature of outer EXE and browser save-picker integration remain to be verified.

## 0.5.1 live diagnostics
0.5.0 Windows build, cross-language ZIP64 check, userscript embedding and browser/unit fixtures passed. Added independent live endpoint workflow, restricted HTTPS upgrade for FE3 CDN URLs, explicit SHA-256 algorithm/conflict validation, and caught stub errors in the export handler. Live probe uses a CI-only pinned browser driver and a restricted Node transport, not Tampermonkey. No full download or offline deployment claim. Reference for HTTP FE3 URLs: https://jackparker.co.uk/blog/generate-direct-microsoft-store-download-links-via-an-undocumented-api/ .

## 0.5.2 catalog fallback
Live diagnostic run 48413352748 returned HTTP 403 for all three DisplayCatalog product requests; no package URL or manifest reached. Added the alternate public StoreEdge v9 product endpoint and Payload.Skus fulfillment parser, with fallback unit tests. FE3 cookie is now independently probed when catalog fails. HTTPS remains mandatory; no assertion that StoreEdge or FE3 is reachable yet. Reference: https://github.com/1NobleCyber/Get-MSStoreDownloadLinks/blob/main/Get-MSStoreDownloadLinks.ps1 .

## 0.5.3 TLS diagnostics and digest fail-closed fix
StoreEdge category discovery succeeded for all three applications in live run 48413572474; FE3 GetCookie returned generic network errors. Added sanitized transport error codes and Windows/Linux CI matrix using Node system trust, without disabling TLS or importing certificates. Corrected secured endpoint to fe3cr.delivery.mp.microsoft.com, allowed exact additional validated digest matching, removed unsafe fallback when SHA-256 validation rejected metadata. Reference: https://pkg.go.dev/github.com/deploymenttheory/go-sdk-winmediafoundry/pkg/wuproto/soap . Real FE3 connectivity and actual installation remain unverified.

## 0.5.4 GetCookie protocol correction
Live run 48414630774 confirmed catalog success on both platforms. Windows received HTTP 500 from FE3; Linux reported UNABLE_TO_GET_ISSUER_CERT_LOCALLY. Updated GetCookie to the anonymous empty MSA TicketType/User, empty oldCookie and protocolVersion 1.40 shape documented in https://github.com/1NobleCyber/Get-MSStoreDownloadLinks/blob/main/Get-MSStoreDownloadLinks.ps1 . Added safe SOAP fault-code reporting without logging response bodies, cookies, or credentials. The change is a protocol hypothesis pending live confirmation, not a proven solution. No TLS bypass or license override.

## 0.5.5 original payload URL and metadata replay
Run 48414957929 proved FE3 end-to-end metadata on Windows: 57/64/34 files and SHA-256 respectively; CDN HTTPS hostname mismatch prevented all range reads. Linux FE3 certificate validation still fails. Microsoft documents HTTP payload transport (https://learn.microsoft.com/en-us/windows/deployment/do/delivery-optimization-workflow). The default is still HTTPS; user may explicitly opt into exact original HTTP payload URLs from authenticated FE3 only, with required SHA-256 and metadata-range replay during full download. No credentials, no arbitrary HTTP URLs, no TLS exceptions. HTTP exposes content and URL to the network and allows denial of service; preflight metadata is untrusted until replay and full digest verification. Also changed resolver to inspect plausible required framework identities rather than every historical candidate, with conservative bounds. Added live bounded full hash probe and unit tests. This is not a full Windows Delivery Optimization implementation or offline compatibility claim.

## 0.5.6 real package integration
Windows live probe confirmed full verified bytes for Media Player 1.5.216.0 and Calculator 10.2103.8.0; Paint 11.2507.371.0 manifest only. Added deterministic main candidate ranking, stale UI selection protection, and a real Calculator overlay integration job with bounded candidate attempts and 384 MiB output cap. This job uses the same solver, writer, range-replay and native preflight paths as production but an emulated browser transport and Node sink. Actual deployment, Tampermonkey save picker, licensing, and Linux TLS remain open. CI deletes the temporary app-containing EXE and publishes only diagnostics.

## 0.5.7 offline acceptance and UI auto selection
Live Calculator overlay run 48422634628 succeeded: six original packages, 40,123,427 bytes, native preflight exit 0. Added shared bounded automatic candidate planner and UI button for Calculator, Paint and Media Player, with stale-selection and concurrency checks. Added explicit offline desktop VM harness with transfer hash, adapter/default-route guard, absent-before check, native deployment, registration and human-confirmed activation. Harness not yet executed in a disconnected desktop guest. Linux FE3 TLS and actual Tampermonkey integration remain open.

## 0.5.8 real-browser feedback
0.5.7 catalog, native build and Windows real overlay tests passed. User screenshot showed UI.Xaml as main and Range body length mismatch. Added cross-realm ArrayBuffer regression test, strict intrinsic brand/length validation and ranked product-bound main options. Collapsed advanced logs and preserved full dependency pool. Need actual Tampermonkey retest; Linux TLS remains unresolved.

## 0.5.28 implementation checkpoint
- 0.5.27 catalog/native CI passed (48451933631 / 48451933615), including byte-identical ZIP64 after simulated stream interruption. Actual Tampermonkey streaming and offline launch remain unverified.
- 0.5.28 build tool compresses raw native binaries with deflate-raw before Base64 and records original length and SHA-256. The browser lazily decodes one architecture, caps inflation and verifies hash, PE machine and optional-header magic before opening a writable file. The file picker still runs during the user gesture before asynchronous decoding. The x64-only artifact remains available; a separate dependent job builds x86/ARM64 and emits a three-architecture standalone userscript. Actual generated files are checked byte-for-byte, with corrupt hash/size and swapped architecture fixtures. CI and ARM64 runtime acceptance pending.

## 0.5.39 acceptance checkpoint

- 0.5.36 full native/catalog/additional architecture CI passed (48457860220); production builds exclude self-test code. 0.5.37 cancellation and save guard CI passed (48459220221/48459220157).
- 0.5.38 adds role-aware preflight and ZIP boundary tests. Native CI failed while generating a synthetic test package (FullTrust entry point required capability), not in actual Windows deployment. Changed fixture to ordinary application entry point; pending retest. Live Paint (831,029,407 bytes) and Media Player (46,420,262 bytes) native preflight passed, Calculator failed on CDN ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR; Linux FE3 issuer trust failure remains. 0.5.39 recognizes the specific observed CDN alert only in original-HTTP selection with explicit prior consent and authenticated SHA-256; no metadata TLS bypass, no fallback on policy/redirect/integrity errors. Live retest required.
- Added independent portable libFuzzer targets with ASan/UBSan, seeded valid v1/v2 and ZIP32/ZIP64 fixtures, 50,000 runs per target, 64 KiB mutation cap, 1 GiB RSS limit, per-input timeout and crash artifact retention. These exercise native parser code, not Windows deployment APIs, actual packages, browser transport, or arbitrary-size archives. A bounded fuzz pass is not proof of security.
- Release candidate remains gated on real Tampermonkey streaming/cancellation, offline clean desktop installation and launch, manual native UI checks, and actual ARM64 execution. Cross-builds and native preflight are not offline deployment proof.

## 0.5.41 universal distribution

One end-user RC ZIP includes all three compressed native engines. The x64-only artifact is retained only for internal CI. The browser uses local User-Agent Client Hints (architecture, bitness, wow64) with a bounded timeout, falls back conservatively to x64 when uncertain, displays the chosen target, and preserves a manual override across Store SPA navigation. The override never changes a previously built EXE. Real ARM64 execution and physical-device hint accuracy remain field-test gates. Reference: https://learn.microsoft.com/microsoft-edge/web-platform/how-to-detect-win11 .

## 0.5.42 resource inventory

0.5.41 universal release candidate passed native and catalog CI (48583336215 / 48583336298). Added bounded resource qualifier inventory for standalone and nested app manifests, resource members declared by the bundle and their ZIP directory presence, and separately advertised neutral resource candidates matching the exact main family and version. The guided and manual UI disclose language qualifiers and external/missing resources. Directory presence is not independent resource-package identity validation; the original complete bundle still undergoes FE3 SHA-256 and Windows trust checks. Separate resources are diagnostic only, not included or submitted as frameworks. No signed bundle is unpacked/rebuilt for deployment. Windows resource selection/registration and external package APIs require separate real-device acceptance. Sources: https://learn.microsoft.com/en-us/uwp/schemas/bundlemanifestschema/element-package and https://learn.microsoft.com/en-us/uwp/api/windows.management.deployment.packagemanager.addpackageasync . Browser fixtures cover qualifiers, foreign namespaces, missing members and same-family exact-version matching; pending CI.

## 0.5.44 review follow-up

0.5.43 native and catalog CI passed (48586248132, 48586247435); live diagnostics still has a failure. Review follow-up: independent StorePack Offline product branding (repository and file paths retained; users must disable the former script when upgrading), Win32 architecture labels and catalog hash copy, seven explicit market-to-locale profiles, PerMonitorV2 manifest plus WM_DPICHANGED layout/font scaling, and localized newer-version conflict. New market availability and multi-monitor GUI behavior require live testing. The public RC package remains universal. External resource installation cannot be inferred from resource inventory: PackageCatalog.AddResourcePackageAsync obtains resources from the original installation source and is not evidence of standalone local URI deployment. Keep resource packages excluded from framework dependencies until a supported offline deployment path is established and tested. MV3 migration and clean offline desktop acceptance remain separate release gates; no browser-store publication or trademark clearance has been performed.

## 0.5.45 bundle resource deployment

0.5.44 universal candidate passed native/catalog CI (48587667902/48587668022). The verified embedded GUI now offers an unchecked TaskDialog checkbox for original bundles only; explicit consent enables DeploymentOptions.InstallAllResources, otherwise None. No separate resource is treated as a framework; CLI default unchanged. Diagnostic self-tests check all relevant flag combinations. No extra network access, package modification, forced downgrade, or policy override. Actual resource registration remains a field-test gate. Microsoft API reference: https://learn.microsoft.com/en-us/uwp/api/windows.management.deployment.deploymentoptions .

## 0.5.46–0.5.47 shared core and licensing

- Universal userscript and MV3 extension share transport policy, dependency planning and verified native engines. Added FE3 recency/ranking diagnostics, Windows presets, encrypted offer notices and bounded transport caching.
- Resource packaging verifies the native bytes and architecture; shared protocol and Chromium regression suites exercise both distributions.
- Added explicit offline deployment versus first-launch licensing guidance and read-only activation diagnostics (including user-reported Media Player HRESULTs). Windows trust and entitlement enforcement remain unchanged.

## 0.5.48 RC1 — 2026-12-11

- Bounded optional Winget cross-check of the official repository, with strict endpoint validation and no new runtime origins beyond the reviewed GitHub endpoints.
- Hebrew/English shared UI, canonical VERSION, MIT license, native and MV3 packaging, pinned workflow actions and least-privilege checkout/attestation jobs.
- First tagged GitHub prerelease: [v0.5.48-rc1](https://github.com/anutk11/Microsoft-Store-Offline/releases/tag/v0.5.48-rc1). 118 JavaScript tests, 62 packaged core tests and 7 extension tests passed. Release workflow succeeded on its second attempt after an initial transparency-log service error. All four payload checksums and all five published asset attestations were independently verified.
- Native builds cover x64, x86 and ARM64. Real offline activation, actual ARM64 deployment and unsigned outer EXE remain separate acceptance limitations. Live Windows diagnostics passed; the known Linux FE3 certificate validation failure remains fail-closed.

## Unreleased — code quality

- Developer-only npm toolchain and canonical version mirrors.
- Ordered lexical source modules assembled through esbuild without changing the original distributed userscript bytes. Separate formatting and CI checks.
- Dedicated roadmap, changelog and security-reporting documentation.

## Historical protocol references

- https://github.com/microsoft/winget-cli/blob/master/src/AppInstallerCommonCore/MSStoreDownload.cpp
- https://github.com/StoreDev/StoreLib
- https://jackparker.co.uk/blog/generate-direct-microsoft-store-download-links-via-an-undocumented-api/
- https://www.tampermonkey.net/documentation.php

FE3 Store-specific request shape is undocumented and may change. Early checkpoints used an experimental cookie probe; later live runs validated portions of that protocol.
