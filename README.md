# StorePack Offline

**0.5.49 RC1 — review candidate, not a stable release. The last published release is v0.5.48-rc2.**

An independent project, not affiliated with or endorsed by Microsoft. A single Tampermonkey userscript creates a standalone offline EXE for compatible Microsoft Store packages. It does not need a private server or a separately installed helper. Windows still enforces package trust, licensing and deployment policy.

## Download and use

Prefer [GitHub Releases](https://github.com/anutk11/Microsoft-Store-Offline/releases) for tagged builds (public assets do not require a GitHub account). If no release has been published, use the CI artifacts below. Tags must match `VERSION`: `v0.5.48-rc2` publishes a prerelease, and `v0.5.48` publishes a regular release only when the maintainer intentionally creates that tag on main history. Verify the release `SHA256SUMS.txt` before use.

Open the [Native installer workflow](https://github.com/anutk11/Microsoft-Store-Offline/actions/workflows/installer.yml), choose a successful run, and download the `release-candidate` artifact. It contains one universal ZIP supporting x64, x86 and ARM64. The browser estimates the current Windows architecture locally, shows the selected target, and permits manual override for another computer. Verify SHA-256 against the accompanying checksums, extract and import the included userscript into Tampermonkey on Chrome or Edge. The raw source userscript does not include native engines. See [START-HERE](docs/START-HERE.md) for instructions in English and Hebrew.

The candidate ZIP contains the standalone script, quickstart, build-info.json and SHA256SUMS.txt. The external checksum covers the universal ZIP. Internal x64 artifacts remain for CI, not end-user distribution. Build metadata identifies the exact source commit, run and native engine hashes. These are CI artifacts, not signed releases or independent publisher authentication.

## Upgrading from Microsoft Store Offline

The visible userscript name has changed to StorePack Offline. Disable the previous script in Tampermonkey before importing the new one, to avoid duplicate panels. The repository and script filename remain unchanged.

## Supported behavior

- Public anonymous catalog and FE3 discovery with verified TLS, exact digest matching and bounded package metadata reads.
- Explicit consent for original Microsoft HTTP payload delivery only when eligible and authenticated SHA-256 metadata is present. No disabling TLS validation or silent downgrade.
- Framework dependency planning with version, architecture and publisher constraints; unresolved metadata warnings block export. Optional, separately delivered resources and host runtime dependencies are not generally resolved.
- ZIP64 single-file export with CRC-32, SHA-256, inspected-range replay, bounded retry, URL renewal and cancellation. Optional streaming needs field validation.
- Native Windows GUI/CLI, Hebrew and English, explicit consent, bounded staging and package role/identity validation. No administrative elevation, policy changes or license bypass. The outer EXE is unsigned.
- Original Win32 installer links are separate, sorted by target architecture and show catalog SHA-256 when provided; hashes are not locally verified. Seven market profiles are available (US, IL, GB, CA, AU, DE, FR). Encrypted packages are unsupported.

## Limitations / Offline Behavior

- **Win32 (StoreEdgeFD):** no dependency on Microsoft Store licensing (ClipSVC). Prefer a compatible standalone installer for air-gapped systems. Web bootstrappers, application activation, updates or external runtime downloads may still require internet; original links are not packaged or verified here.
- **Updating or reinstalling a built-in Store app:** a valid cached/local or OEM entitlement can allow deployment and launch offline on ordinary Windows 10/11. This is not guaranteed for every machine or app.
- **First installation of a Store-signed MSIX/Appx without a local entitlement (e.g. clean Sandbox or LTSC):** the verified local packages and included dependencies can deploy offline, subject to Windows trust and compatibility checks. First launch may require a brief online reactive licensing check by LicenseManager/ClipSVC. The user-reported disconnected Media Player test produced `0xD0000272` followed by `0x800704cf`. A Microsoft account is not required in the tested free-app scenario; other licensing requirements may differ. The installer does not bypass licensing, launch the app automatically or change security policy.

After successful deployment the native installer reports the main package's read-only SignatureKind when available. Unknown means the query was unavailable or inconclusive; it is not a deployment failure.

## Verification status

See [compatibility evidence](docs/COMPATIBILITY.md) for product-specific results and [TLS diagnostics](docs/TLS_DIAGNOSTICS.md) for the unresolved Linux trust failure.

0.5.40 passed native CI for all three architectures and JavaScript tests, including 500 generated dependency graphs and 1,500 ZIP mutations. The portable native parser fuzz campaign passed 100,000 iterations with ASan/UBSan on 0.5.39. Live run [48579451972](https://github.com/anutk11/Microsoft-Store-Offline/actions/runs/48579451972) passed Windows archive creation and native preflight for Calculator, Paint and Media Player. Linux FE3 certificate validation failed; no trust exceptions were added. Native preflight is not deployment or signature validation.

The user-reported 0.5.15 Calculator deployment reused five existing frameworks. Clean desktop deployment with absent frameworks, offline app launch, manual GUI, actual Tampermonkey streaming/cancellation and native ARM64 execution remain acceptance gates. Do not disable operating system security controls.

## Development

Node 22: `npm test` (or `node --test tests/*.test.cjs`). Developer-only tools: `npm ci --ignore-scripts`, then `npm run lint`, `npm run format`, and `npm run build`. No runtime npm dependencies. Edit the ordered source modules under `src/`, not the generated userscript; `npm run build` regenerates the committed distribution, and `npm run build -- --check` rejects byte drift. See [source layout](docs/SOURCE_LAYOUT.md). Native builds require MSVC and the Windows SDK plus Python for resource generation. See [installer documentation](installer/README.md), [archive format](docs/ARCHIVE.md), [changelog](CHANGELOG.md), [roadmap](docs/ROADMAP.md), [offline acceptance](docs/OFFLINE_TEST.md) and [Tampermonkey acceptance](docs/TAMPERMONKEY_TEST.md). Live CI publishes reports only, not Store app payloads. Diagnostic native binaries are never embedded or distributed in candidate ZIPs.

## Optional Winget cross-check

After Store discovery, explicitly request a search of Microsoft’s community `microsoft/winget-pkgs` repository. Anonymous GitHub code search is unavailable, so discovery is bounded to exact candidate directory paths (package family and publisher/name), with optional case-sensitive manual PackageIdentifier. Only numeric versions and supported multi-file installer manifests are considered; no exhaustive catalog search. Exact PFN, ProductId or exact normalized publisher + package name from the default en-US locale are required; ambiguous results are suppressed. HTTPS links and manifest SHA-256 are shown, not downloaded or verified against bytes. Win32 installer type is not proof of publisher provenance or full offline operation. MSIX/Appx signature kind and entitlement remain unknown until checked by Windows; the UI never promises ClipSVC independence for them. Verify the downloaded file and its publisher signature before running it. Requests are anonymous, restricted to the official repository, pinned to a commit, bounded, on demand, and cached for eight hours (including no match); rate limits fail quietly. Tampermonkey uses private GM storage, MV3 uses extension-origin storage and a restricted worker. Store packaging is unchanged.

Branch CI also uploads an explicitly named `storepack-offline-mv3-preview` artifact for testing; main retains the existing release-candidate artifacts. No stable release is created.

## License

StorePack Offline source code is licensed under the [MIT License](LICENSE). Third-party Store packages retain their own licenses; this license does not grant rights to those packages.

## Version source

`VERSION` is canonical. Run `python tools/sync_version.py` after changing it; CI rejects drift in the checked-in userscript header, panel, manifest, package.json (and lockfile, when present), and README. Native resources and distribution builders read or validate against VERSION. The version synchronizer also updates the source header and panel fragments; rebuild and check before committing.

GitHub permissions declare only the Winget repository paths, and extension CSP and both transport validators enforce the repository/path allowlist. Chromium ignores path components of host permissions, so they are not a path-level security boundary by themselves. Tampermonkey's @connect is host-level; the shared Winget endpoint validator restricts every request and rejects unexpected redirects.

## Offline installation versus first launch

Offline refers to transferring and installing verified local packages and available dependencies, not a promise of offline activation. A Store-signed app may need a brief online entitlement check at first launch without a cached/OEM license. In a user-reported clean Windows Sandbox with networking disabled, Media Player (Microsoft.ZuneMusic 11.2610.5.0) and four dependencies registered successfully with Status Ok; first launch failed with PLM `0xD0000272`, then ReactiveLicensing `0x800704cf`. Record deployment PASS and launch FAIL separately. Never disable ClipSVC, LicenseManager, TLS or signing policy. See [offline acceptance](docs/OFFLINE_TEST.md).

עברית: אופליין מתייחס להתקנת החבילות והתלויות המאומתות. הפעלה ראשונה של אפליקציה חתומת Store עשויה לדרוש אינטרנט לבדיקת רישיון. בדיקת Media Player ב-Sandbox מנותק הצליחה בהתקנה ונכשלה בהפעלה הראשונה.

## Verify release provenance

For tagged releases produced by the release workflow, verify the checksums, then use the GitHub CLI with network access:

```powershell
gh attestation verify .\Microsoft-Store-Offline-0.5.48-rc2.zip --repo anutk11/Microsoft-Store-Offline --signer-workflow anutk11/Microsoft-Store-Offline/.github/workflows/release.yml
```

Replace the filename with each downloaded release asset and repeat (including `LICENSE` and `SHA256SUMS.txt`). The general syntax is `gh attestation verify <file> --repo anutk11/Microsoft-Store-Offline`. Only tagged releases are attested; branch previews intentionally are not. An optional `--signer-workflow` restriction pins verification to this release workflow. Attestations link a digest to the GitHub workflow; they are not Authenticode signatures and do not establish offline launch, publisher identity or safety of a third-party package. See [GitHub provenance documentation](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations).

## Signing

The generated outer EXE is unsigned by default. See [Signing the EXE](docs/SIGNING.md) for possible future Authenticode options and limitations.

## Security and bug reports

Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). For ordinary reproducible defects, use the [bug report form](https://github.com/anutk11/Microsoft-Store-Offline/issues/new?template=bug.yml).
