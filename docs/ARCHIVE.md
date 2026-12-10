# MSO archive format v1 (experimental)

A normal Store-mode ZIP or ZIP64 archive follows the EXE stub. ZIP offsets are relative to the archive beginning, not the EXE. A raw ZIP is also accepted. The EOCD comment is exactly 24 bytes: ASCII MSOZIP01, little-endian uint64 prefix length, little-endian uint64 ZIP length (including comment). The declared span must end at EOF. ZIP64 EOCD and locator are checked separately. No multi-disk or extra trailing bytes. A nonzero prefix must start with MZ; this is not a PE authenticity check.

Only manifest.json, exactly one main.{msix,appx,msixbundle,appxbundle} and dep-NNN with those extensions are permitted. ASCII names, no paths, no duplicate names, no encrypted or compressed entries, no arbitrary extras or entry comments. Max 129 entries, 1 MiB central directory and 1 MiB manifest. ZIP64 size/offset extra fields and signed data descriptors supported. Local records must cover the data area exactly, without overlap or gaps. CRC-32 checked in bounded chunks. CRC is not cryptographic authentication.

## Canonical manifest v1
Exact ASCII JSON without whitespace, escapes, extra keys or duplicate keys. Key order is fixed: `{"version":1,"files":[{"file":"main.msix","sha256":"<64 lowercase hex>","identity":"<package full name>"}]}`. Dependencies follow the main item in the same form. Every package entry must be listed exactly once, and package identities must be unique case-insensitively. Field characters are ASCII alphanumerics, dot, hyphen and underscore. The reader stages only permitted package names, checks CRC, SHA-256 and actual full identity, then asks for explicit consent on self-execution. The manifest itself is not signed and does not establish trusted provenance. No licenses or OS policies are changed.

## Canonical manifest v2 and preflight (0.5.38)

Version 2 uses fixed key order `version`, `displayNameUtf8`, `target`, `files`. The display name is lowercase hex of bounded UTF-8 (512 bytes, at most 256 UTF-16 code units); controls and directional overrides are rejected. The target must match the native engine's architecture. The v1 reader remains supported. Both embedded and standalone package preflight now require application/bundle as main and standalone frameworks as dependencies, as independently read from the actual packages. A preflight pass is not signature verification, license validation, proof of dependency completeness, or a deployment test. CI uses synthetic unsigned application/framework fixtures for preflight and cancellation only, never deploying them.

## Canonical manifest v3 (0.5.47)

For FE3-sourced main MSIX/Appx packages, v3 retains all v2 fields and inserts the exact string key/value `"mainKind":"store-msix"` between `target` and `files`. Unknown kinds, extra or duplicate keys, and incorrect order are rejected; v1/v2 remain accepted. Target validation applies to v2 and v3. Unsigned metadata is a source hint only, not a signature or entitlement claim; post-install messaging uses actual Windows Package.SignatureKind. All identity, role, SHA-256 and archive checks remain mandatory.
