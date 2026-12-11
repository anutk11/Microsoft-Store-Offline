# Security policy

## Supported versions

| Version | Security reports |
| --- | --- |
| Latest published 0.5.x release candidate (currently 0.5.48 RC1) | Accepted |
| Older candidates and historical proofs of concept | Upgrade and reproduce on the latest candidate |
| Unreleased main or review branches | Accepted for reproducible defects in current source; not supported distributions |

There is no stable release yet. This policy is a reporting scope, not a promise of a patch SLA or universal offline compatibility.

## Report a vulnerability privately

Use [GitHub private vulnerability reporting / Security Advisories](https://github.com/anutk11/Microsoft-Store-Offline/security/advisories/new). If private reporting is not enabled or the form is unavailable, use the repository's [Security tab](https://github.com/anutk11/Microsoft-Store-Offline/security) to find a private contact route or ask the maintainer for a private channel without disclosing technical details publicly. Do not open a public issue containing exploit details, tokens, cookies, personal data or confidential package URLs.

Provide the affected version/commit, artifact digest, Windows and browser versions, architecture, affected component, safe minimal reproduction, expected/actual behavior, impact and sanitized logs. Do not attach Microsoft Store payloads or third-party secrets. Coordinate disclosure privately and avoid destructive or unauthorized testing. Acknowledge that the maintainer may need time to reproduce and investigate.

## In scope

- StorePack Userscript, MV3 extension, shared source and transport policy (including redirect/host/path validation).
- Archive and manifest parsing, dependency and identity/role checks, SHA-256, RangeReplay, native stub/resource verification, safe staging and explicit consent.
- Native installer defects, untrusted input handling and distribution/supply-chain integrity, release workflow privileges, checksums and provenance.
- Privacy leaks from StorePack logs or storage.

## Outside scope

- Microsoft Store, Windows, third-party applications and other repositories' own vulnerabilities: report those to their owners.
- Requests to bypass licensing, DRM, ClipSVC/LicenseManager, OS security controls, signature or TLS verification.
- Unsupported package availability or ordinary offline first-launch entitlement failures, network outages, compatibility issues and feature requests without a StorePack security impact.
- Missing Authenticode on the generated outer EXE is documented; a concrete integrity bypass is in scope. Artifact attestation does not imply Windows signing or application entitlement.

Ordinary defects can be reported through the [bug issue form](https://github.com/anutk11/Microsoft-Store-Offline/issues/new?template=bug.yml). For verification and acceptance limitations see [README](README.md), [offline tests](docs/OFFLINE_TEST.md) and [signing](docs/SIGNING.md).
