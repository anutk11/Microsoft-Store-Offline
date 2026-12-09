# MSO archive format v1 (experimental)

A normal Store-mode ZIP or ZIP64 archive follows the EXE stub. ZIP offsets are relative to the archive beginning, not the EXE. A raw ZIP is also accepted. The EOCD comment is exactly 24 bytes: ASCII MSOZIP01, little-endian uint64 prefix length, little-endian uint64 ZIP length (including comment). The declared span must end at EOF. ZIP64 EOCD and locator are checked separately. No multi-disk or extra trailing bytes. A nonzero prefix must start with MZ; this is not a PE authenticity check.

Only manifest.json, exactly one main.{msix,appx,msixbundle,appxbundle} and dep-NNN with those extensions are permitted. ASCII names, no paths, no duplicate names, no encrypted or compressed entries, no arbitrary extras or entry comments. Max 129 entries, 1 MiB central directory and 1 MiB manifest. ZIP64 size/offset extra fields and signed data descriptors supported. Local records must cover the data area exactly, without overlap or gaps. CRC-32 checked in bounded chunks. CRC is not cryptographic authentication.

The reader does not yet parse manifest.json, extract payloads or install from the overlay. Future work must validate manifest schema, trusted SHA-256 and exact package identities, create a protected extraction directory, and invoke the existing Windows deployment path only after explicit consent. No licenses or OS policies are changed.
