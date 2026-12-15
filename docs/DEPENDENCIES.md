# Dependency planning POC

The user explicitly selects a main candidate from FE3 results and specifies target architecture and Windows version. Only HTTPS Microsoft CDN range responses with exact 206 Content-Range and body length are accepted. 200 responses abort when possible; no silent full-download fallback. Per-plan request and byte limits, ZIP central-directory and manifest size limits, duplicate rejection and CRC checks reduce memory and malformed-file risks. DEFLATE is decoded with bounded output; stored inner bundle packages are read through relative subranges. External/optional bundles, compressed inner members, ambiguous bundle selection and unsupported dependency kinds fail closed or are reported.

The solver uses required PackageDependency name, exact publisher string (omission uses declaring package publisher), min version, compatible architecture and target device family. Framework candidates must advertise Framework=true, not ResourcePackage, and all recursively required dependencies must be satisfied. Optional dependencies are skipped. Bounded backtracking explores alternatives; cycles and unsatisfied constraints fail. This is a conservative candidate plan, not a Windows deployment simulation or proof of offline eligibility.

Range-read metadata and CRC are not authentication. Full SHA-256 and actual package identity validation, Windows signature/licensing enforcement, trusted product binding, language/resource/optional content selection, real endpoint verification and disconnected testing are still required. The FE3 discovery profile remains Windows 11 x64 even if another planning target is chosen.

References:
- https://learn.microsoft.com/en-us/uwp/schemas/appxpackage/uapmanifestschema/element-packagedependency
- https://learn.microsoft.com/en-us/uwp/schemas/appxpackage/uapmanifestschema/element-targetdevicefamily
- https://learn.microsoft.com/en-us/uwp/schemas/bundlemanifestschema/element-package
- https://developer.mozilla.org/en-US/docs/Web/API/DecompressionStream/DecompressionStream
- https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Range

## Main candidate ordering and incomplete dates

Eligible candidates preserve their original FE3 array index. A fixed lexicographic order
uses date presence, full normalized UTC update timestamp, numeric four-part version,
bundle preference, exact architecture preference, and immutable identity/digest/revision
tie keys (input index only for indistinguishable records). This is deterministic and
transitive. A missing or invalid date is not proof that a candidate is older.
Mixed-date results show the dated group in chronological order and the undated group
by version, explicitly marked unknown. Automatic selection requires manual choice in
that case, including if an undated package might be the newest. When every date is
missing, numeric version is the documented fallback, not proof of recency. Date metadata
is a ranking hint, not a trusted release timeline or evidence of package eligibility.
Manual and automatic export still require the same manifest, publisher, architecture,
dependency, hash and range-replay validation.
