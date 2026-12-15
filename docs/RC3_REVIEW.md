# Proposed v0.5.49-rc1 (not released)

This replaces the earlier proposal to tag v0.5.48-rc3: VERSION is now 0.5.49, so the build is distinguishable from the published 0.5.48 RC2. This branch is a review preview, not an approved public release. Do not merge, tag or publish without explicit maintainer approval.

## Proposed release notes

- Deterministic chronological candidate ordering, stable tie-breaking, and manual selection when mixed missing dates make recency uncertain.
- Bounded same-revision manifest recovery; preserve transport consent, expected hashes and RangeReplay evidence. Cancel active inspection and renewal; discard partial plans.
- Sanitized diagnostic copy, clearer package details, and Hebrew/English presentation.
- TLS observations and signing design documentation; compatibility evidence and distinct offline acceptance stages.
- Regression coverage for disk write errors, range budgets, dependency recovery, cancellation and candidate permutations.

## Installing a review preview

1. Download the artifact from a successful Release distributions run for the exact reviewed commit (GitHub sign-in may be required). Verify its SHA256SUMS.txt. Preview names do not imply a published RC3 tag.
2. Disable other copies of the script/extension. Use the built userscript with Tampermonkey or unpack the built MV3 extension in a supported Chromium browser using its normal local extension testing mechanism.
3. Select the product, target architecture and Windows version; discover packages and inspect a candidate. Choose manually if dates are mixed. HTTPS remains preferred. Original HTTP requires explicit consent and authenticated SHA-256 metadata.
4. Start with the default Range downloader. Record the EXE hash. Follow OFFLINE_TEST.md in a disposable, network-isolated Windows VM. Do not turn off OS security controls.
5. Report the exact commit, product ID, selected target, sanitized diagnostics and failing stage. Do not share signed URLs, cookies, tokens or personal paths.

## Acceptance gates

- Exact-head functional, formatting, source-build, browser/MV3, native, fuzz and distribution checks with actual checksum evidence.
- Keep any live endpoint failures visible. Linux certificate-chain validation and CDN hostname errors are distinct from application logic. Do not bypass TLS.
- Real user-browser field reproduction of the RC2 408/HTTP/XAML 403 scenario; streaming memory, resume and cancellation verification.
- Disposable Windows desktop VM installation with absent/older/newer frameworks; separate registration, first-launch and functional results. Cross-building ARM64 is not native ARM64 deployment evidence.
- Encrypted/optional/external resources are not universally supported. The generated outer EXE is unsigned; MSIX signatures and Windows licensing are not bypassed. First launch may require entitlement/network access. Native save-picker support is browser dependent.

See COMPATIBILITY.md, OFFLINE_TEST.md, TAMPERMONKEY_TEST.md, SIGNING.md and TLS_DIAGNOSTICS.md.

The preview workflow emits SHA-256 values for its artifacts. Associate recorded values with the exact successful run and commit, rather than embedding mutable artifact hashes in source. A tagged release would require fresh checksum and provenance verification.
