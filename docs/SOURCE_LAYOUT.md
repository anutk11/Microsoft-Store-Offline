# Source layout and reproducible distribution

The build uses ordered lexical source modules, listed in `src/parts.json`. The esbuild text loader links these modules and the build emits their exact UTF-8 bytes. It also parses the complete JavaScript without executing the StorePack runtime. This is a deliberately byte-preserving split, not an independent runtime ES module/API refactor: the existing IIFE, shared lexical bindings, initialization order and browser/CommonJS entry behavior are retained. A normal JS-loader bundle would rewrite formatting and may break the fixed markers used by the native and extension packaging tools.

- `catalog/`: StoreEdge/DisplayCatalog parsing, product identity, offer classification.
- `fe3/`: request envelopes, target profile, FE3 resolution and streaming download/renewal.
- `archive/`: bounded range/ZIP reads, manifests, range replay, SHA-256, ZIP writer and archive assembly.
- `dependencies/`: recursive solver and candidate/transport planning.
- `native/`: audited native-engine marker, verification and loading.
- `winget/`: bounded, allowlisted catalog cross-check.
- `i18n/` and `ui/`: translations, notices, panel and existing event handling.

The header/license and opening/closing scope are separate exact-text fragments. Do not insert extra wrappers, imports or exports into the runtime fragments. Do not format the generated script or lexical fragments automatically. ESLint parses the complete generated script. Test files are not imported into the build. The existing CommonJS export guard is preserved, with no new test code in the distribution.

## Developer commands

```sh
npm ci --ignore-scripts
python tools/sync_version.py
npm run build
npm run build -- --check
npm run lint
npm run format:check
npm test
```

CI verifies the full source graph, byte equality, native embedding marker, and actual native/MV3 packaging. The initial split must retain the pre-split Git blob `f25abdd8d0ca380f49cd9e5cfe1cfa14b012a400` from main commit `ca691fedc341d584639b40f9ffc62e92bca498b6`. This is a recorded migration proof, not a permanent ban on intentional future source changes. Change VERSION using the canonical synchronizer when preparing a new version.
