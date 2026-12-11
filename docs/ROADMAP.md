# Roadmap and outstanding acceptance gates

Historical implementation notes and completed checkpoints are in [CHANGELOG.md](../CHANGELOG.md). The current tagged release is a release candidate. Passing CI, native preflight or provenance verification is not proof of general offline installation or activation.

## A — correctness, supported offers, transport and packaging

- [ ] Live product matrix: Media Player, Calculator, Paint and at least one original Win32 installer; exercise nondefault FE3 architecture, OS and locale profiles. Resolve Linux FE3 issuer trust using the normal system trust chain only; never disable TLS or import arbitrary certificates.
- [ ] Real Tampermonkey and MV3 sessions: prove HTTPS-first download, informed consent for exact original authenticated FE3 HTTP payload URLs, bounded cancellation and retry, stream fragmentation/reconnection, expired URL renewal, sink failures and final digest mismatch. SHA-256 and inspected-range replay remain mandatory. No fallback on integrity or policy errors.
- [ ] Dependency graph coverage: publisher/version/OS/architecture constraints, recursion, cycles, bounded ZIP64/nested bundle inspection, compressed inner bundle fallback limits, and explicit HostRuntimeDependency handling. Fail closed for unsupported dependency types.
- [ ] Native runtime/deployment matrix on actual x64, x86 and ARM64 Windows. Cross-compilation and PE/resource verification do not prove ARM64 execution. Measure the universal distribution footprint without removing supported architecture targets.
- [ ] Real resource/language registration for original bundles; separate resources remain diagnostic unless a supported offline deployment path is proved. Do not modify signed packages or treat resources as frameworks.

## B — product and compatibility

- [ ] Clean isolated desktop VM offline deployment and launch with absent dependencies, registration, first-launch licensing, failures/rollback and packages-in-use. Cover Windows versions/architectures, Hebrew user/staging paths and >300 MB packages. Use Sandbox where available or a disposable VM; leave OS protections enabled.
- [ ] Explicit E2E matrix: simple app, many frameworks, language/resource selection, large package, original Win32 offer, encrypted package exclusion, packages-in-use and Hebrew path. Confirm save picker in a fresh user gesture and actual GUI/CLI behavior (redirected output, exit codes, HiDPI, Hebrew/English, multi-monitor).
- [ ] Preserve explicit install/HTTP consent, canonical manifest validation, role and identity checks, and fail-closed Windows trust/licensing. First installation and first launch are distinct; see [offline acceptance](OFFLINE_TEST.md).

## C — distribution and stable release

- [ ] Real browser extension installation and upgrade acceptance; assess browser-store policies and trademark requirements before store publication.
- [ ] Optional Authenticode-signed engine plus separate payload distribution. Signing a stub before appending an overlay is not a valid signature strategy. Define independent payload verification; no guarantee of SmartScreen reputation. See [signing](SIGNING.md).
- [ ] Final independent security review, reproducible source build, clean-machine field acceptance, signed/provenance-verified distribution checks and documented residual limitations before a stable release.
- [ ] Keep tests and generated Userscript/MV3 in sync; no additional network origins or policy overrides without explicit review.

References: [source layout](SOURCE_LAYOUT.md), [archive format](ARCHIVE.md), [dependency planning](DEPENDENCIES.md), [Tampermonkey acceptance](TAMPERMONKEY_TEST.md), [offline acceptance](OFFLINE_TEST.md).
