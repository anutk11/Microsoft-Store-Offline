# Signing the outer EXE / חתימה על ה-EXE

The generated StorePack Offline EXE is **unsigned by default**. Its SHA-256 is an integrity check, not publisher authentication. A release provenance attestation links the distributed engine to the build workflow, not to an Authenticode publisher certificate. Original Microsoft Store package signatures remain untouched; Windows enforces their trust and licensing.

The generated EXE contains user-selected package data in an overlay. Signing a base native stub does not automatically authenticate the generated EXE after the overlay is appended. Any future signing design must explicitly verify Authenticode coverage, overlay integrity and final artifact hashes; never assume signing a stub signs every generated file.

## Possible future options

- [SignPath Foundation](https://signpath.org/) offers free code signing to qualifying open-source projects, subject to [eligibility and conditions](https://signpath.org/terms.html). Application and approval are required; no current signing relationship is claimed.
- A maintainer may investigate a trusted Authenticode signing service or certificate. Use protected release environments, restricted identities, explicit approvals, audited reproducible build inputs and secure key custody.
- Check actual Windows signature status with `Get-AuthenticodeSignature -LiteralPath .\Installer.exe`; compare independently obtained SHA-256 using `Get-FileHash -Algorithm SHA256`.

Never store signing credentials or private keys in the repository or workflow. Never sign or re-sign original third-party Store packages, bypass ClipSVC/LicenseManager, enable Developer Mode or disable SmartScreen, Defender, certificate validation or deployment policy to force installation. This document does not implement signing.

עברית: קובץ EXE שנוצר אינו חתום כברירת מחדל. SHA-256 מוכיח שלמות ביחס לערך הצפוי, ולא את זהות המפתח. אפשר לבדוק בעתיד זכאות ל-SignPath Foundation, בכפוף לאישור ולתכנון המכסה גם את נתוני ה-overlay. אין שינוי בחתימות החבילות המקוריות או במדיניות הרישוי של Windows.

## Distribution design comparison (RC3 review)

| Option | Trust boundary | Usability and implementation cost |
|---|---|---|
| Current self-contained generated EXE | Unsigned outer engine/overlay. Exact package digests, inspected ranges, canonical archive and Windows package trust remain mandatory. Independently acquired artifact hash is not a publisher signature. | One offline file; current supported format. |
| Fixed signed launcher + separate data archive | Authenticode validates the launcher under Windows trust policy, not the separate archive. Retain strict ZIP/manifest, SHA-256, identity, role and Windows deployment checks; bind data to authenticated expected metadata independently. | Two files; no per-user signing key in browser; requires a new loader entrypoint and tamper tests. |
| Fixed signed launcher + independently authenticated external manifest/payload | In addition to launcher trust, verify a versioned manifest signature or independently acquired authenticated digest that covers exact package identities, lengths, hashes and roles. Windows still verifies packages. Do not treat self-supplied unsigned hashes as authenticity. | Stronger provenance model; needs a defined trust root, offline verification, key rotation/revocation policy and fail-closed fixtures. |
| Final generated EXE signed after generation by authorized publisher | Must verify the actual final bytes and Authenticode coverage under Windows policy; current EOF-bound ZIP64 format would need explicit redesign and validation of the certificate table. | Per-output signing, sensitive key custody, operational cost; no automatic or remote signing service planned. |

Microsoft describes Authenticode PE hashing exclusions (checksum, certificate table directory and certificate data). An embedded signature does not establish that arbitrary additional data is covered or that an external archive is authentic. Do not append data to an existing signed PE and assume that the result is trusted. The current ZIP reader requires its archive footer at EOF; appending a certificate table is not assumed compatible.

Before choosing a design: test original and tampered payloads using Windows trust verification and independent exact-byte hashes; test signed launcher with modified external data, wrong identities, malformed archive, revoked/untrusted signer and offline trust availability. Never loosen OS policy or use a certificate as padding to carry an unverified payload. No signing key, certificate purchase, signature or release is authorized by this document.

Official references:
- https://learn.microsoft.com/en-us/windows/win32/debug/pe-format
- https://learn.microsoft.com/en-us/windows/win32/secbp/understanding-pe-signatures
- https://learn.microsoft.com/en-us/windows/win32/api/wintrust/nf-wintrust-winverifytrust
- https://learn.microsoft.com/en-us/windows/win32/seccrypto/using-signtool-to-sign-a-file
- https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.security/get-authenticodesignature
