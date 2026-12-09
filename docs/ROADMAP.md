# Development gates

1. Live catalog and content resolution: validate Media Player, Calculator, Paint and one Win32 app. Anonymous FE3 handshake first, then SyncUpdates and GetExtendedUpdateInfo2 with exact digest mapping. Reject encrypted/entitlement-required packages without a supported license path. Do not assume FE3 lists all dependencies.
2. Standalone Win32/C++/WinRT installer: static CRT, version-aware PackageManager API, secure temporary extraction, identity/publisher/hash validation and Windows trust enforcement. Prove app launch in a disconnected clean Windows VM. No policy changes.
3. Dependency resolution: nested bundle manifests, publisher/version/OS/architecture constraints, recursion, cycle detection and bounded range fallback.
4. Streaming ZIP64 store archive: open picker during user gesture, bounded memory, audited native stub, explicit payload offset/length, safe cancellation, ZIP fallback.
5. Acceptance: browser integration, malformed archive tests, Windows matrix, Defender behavior and actual offline tests. Outer EXE is not Microsoft-signed.

## Protocol references
- https://github.com/microsoft/winget-cli/blob/master/src/AppInstallerCommonCore/MSStoreDownload.cpp
- https://github.com/StoreDev/StoreLib
- https://jackparker.co.uk/blog/generate-direct-microsoft-store-download-links-via-an-undocumented-api/
- https://www.tampermonkey.net/documentation.php

FE3 Store-specific request shape is undocumented and may change. The current cookie probe is experimental and not yet validated against live Microsoft endpoints.
