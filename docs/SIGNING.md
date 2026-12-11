# Signing the outer EXE / חתימה על ה-EXE

The generated StorePack Offline EXE is **unsigned by default**. Its SHA-256 is an integrity check, not publisher authentication. A release provenance attestation links the distributed engine to the build workflow, not to an Authenticode publisher certificate. Original Microsoft Store package signatures remain untouched; Windows enforces their trust and licensing.

The generated EXE contains user-selected package data in an overlay. Signing a base native stub does not automatically authenticate the generated EXE after the overlay is appended. Any future signing design must explicitly verify Authenticode coverage, overlay integrity and final artifact hashes; never assume signing a stub signs every generated file.

## Possible future options

- [SignPath Foundation](https://signpath.org/) offers free code signing to qualifying open-source projects, subject to [eligibility and conditions](https://signpath.org/terms.html). Application and approval are required; no current signing relationship is claimed.
- A maintainer may investigate a trusted Authenticode signing service or certificate. Use protected release environments, restricted identities, explicit approvals, audited reproducible build inputs and secure key custody.
- Check actual Windows signature status with `Get-AuthenticodeSignature -LiteralPath .\Installer.exe`; compare independently obtained SHA-256 using `Get-FileHash -Algorithm SHA256`.

Never store signing credentials or private keys in the repository or workflow. Never sign or re-sign original third-party Store packages, bypass ClipSVC/LicenseManager, enable Developer Mode or disable SmartScreen, Defender, certificate validation or deployment policy to force installation. This document does not implement signing.

עברית: קובץ EXE שנוצר אינו חתום כברירת מחדל. SHA-256 מוכיח שלמות ביחס לערך הצפוי, ולא את זהות המפתח. אפשר לבדוק בעתיד זכאות ל-SignPath Foundation, בכפוף לאישור ולתכנון המכסה גם את נתוני ה-overlay. אין שינוי בחתימות החבילות המקוריות או במדיניות הרישוי של Windows.
