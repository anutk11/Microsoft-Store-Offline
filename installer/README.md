# Native local package POC

Windows 10/11 x64, Visual Studio 2022 MSVC and Windows SDK. Build:
```powershell
cmake -S installer -B build -A x64
cmake --build build --config Release
```
The resulting Windows GUI-subsystem executable has an asInvoker manifest and static MSVC runtime. It uses Windows Appx Packaging APIs to read identities for packages/bundles, BCrypt for SHA-256, and the OS PackageManager.AddPackageAsync for current-user deployment. No PowerShell child process or policy changes.

```powershell
.\build\Release\StoreOfflineInstaller.exe --inspect C:\Packages\app.msixbundle
.\build\Release\StoreOfflineInstaller.exe --check C:\Packages\app.msixbundle EXPECTED_SHA256 EXPECTED_FULL_NAME
.\build\Release\StoreOfflineInstaller.exe --install C:\Packages\app.msixbundle EXPECTED_SHA256 EXPECTED_FULL_NAME C:\Packages\dep.appx DEP_SHA256 DEP_FULL_NAME
```
Replace placeholders with independently obtained trusted metadata. The first triple is the main package, all others are dependencies. Inspection is not signature verification; deployment is subject to Windows signature, license, policy and compatibility checks. Hash/identity matching cannot establish trust if metadata itself is untrusted. Use a trusted local folder; input file handles deny writes/deletes during preflight and deployment, but a complete hardened extraction/TOCTOU design is not implemented. The outer EXE is unsigned; browser-generated installers contain an embedded ZIP64 archive of original packages. Offline compatibility remains application-specific. No automatic elevation, removal, downgrade, provisioning or license bypass.

CI builds and runs non-installing tests only. Calculator installation was reported successful on a disconnected real Windows PC using 0.5.15, with all five required frameworks already present. Clean-machine deployment with absent dependencies and app launch still require verification. Use snapshot and disconnect VM network. No test should alter trust stores or disable Defender.

References:
- https://learn.microsoft.com/en-us/uwp/api/windows.management.deployment.packagemanager.addpackageasync
- https://learn.microsoft.com/en-us/windows/win32/appxpkg/how-to-query-package-identity-information

`--archive-check <path>` verifies the restricted ZIP/ZIP64 format documented in docs/ARCHIVE.md. This does not authenticate packages, extract them or deploy them.

`--embedded-check <archive or EXE path>` validates metadata, stages and checks packages, then cleans up without deploying. Running a stub with its own valid overlay and no arguments stages and checks the packages, displays their identities and requires explicit consent before deployment: graphical Yes/No for interactive Explorer launches, or typing INSTALL in a terminal. The GUI shows Windows-reported progress and a result dialog; console diagnostics remain available. `--gui` explicitly requests graphical consent; `--cli` explicitly requests terminal consent. An Explorer launch without a parent console or redirected standard handles uses graphical consent. The GUI subsystem does not automatically create a console. CLI mode attempts AttachConsole(ATTACH_PARENT_PROCESS) and preserves inherited pipe/file handles. PowerShell or cmd may return immediately for GUI executables when invoked interactively; use Start-Process -Wait -PassThru or subprocess.run when waiting for an exit code; do not rely on shell pipeline behavior. A plain stub without an overlay displays help or an informational dialog. Outer metadata is not authenticated; Windows trust checks occur only on deployment. Staging cleanup is best effort on normal exit/errors, not guaranteed after crash/power loss. Same-user hostile processes are out of scope for this POC.

## GUI-subsystem CLI examples (0.5.34)

```powershell
$p = Start-Process -FilePath .\StoreOfflineInstaller.exe -ArgumentList '--help' -NoNewWindow -Wait -PassThru
$p.ExitCode
# Explicit terminal consent for an embedded installer; use an interactive terminal.
Start-Process -FilePath .\GeneratedInstaller.exe -ArgumentList '--cli' -NoNewWindow -Wait -PassThru
```

CLI mode never displays modal dialogs. Graphical mode still requires explicit confirmation. No silent installation mode has been added. Native smoke, redirected-file and pipe tests are required; Explorer launch and actual deployment UI require manual Windows validation.

## Localized native dialogs (0.5.35)

Explorer launch and `--gui` choose Hebrew or English according to the Windows user UI language. `--gui-he` and `--gui-en` explicitly select the display language. Native TaskDialog uses Common Controls v6, RTL in Hebrew, Cancel as the default consent button, and expandable technical details. If TaskDialog fails, MessageBox fallback still requires explicit consent; CLI never opens these dialogs. The displayed name is untrusted metadata; actual package full identity and manifest publisher remain visible. The result dialog includes localized guidance for packages-in-use, dependency/conflict errors, insufficient disk space and access denied, with original Windows diagnostics in the details area. No changes to signature checks, licensing or deployment policy.

Manual acceptance still required: both languages, 100/150/200% system DPI, long identities, cancel/Escape/close from consent, correct default button, progress responsiveness on large packages, error details and actual Explorer launch. Test with a disposable VM and retain Windows security controls. CI covers builds, resources, CLI and non-interactive translation assertions, not visual layout.

## Production and diagnostic targets (0.5.36)

The default build produces StoreOfflineInstaller.exe without the self-test entrypoint or fixture strings. Configure with `-DMSO_BUILD_DIAGNOSTICS=ON` to additionally build StoreOfflineInstallerDiagnostics.exe; only that executable supports `--self-test`. The production executable retains `--help`, `--inspect`, `--check`, `--archive-check`, `--embedded-check`, and explicit consent for GUI/embedded CLI. CI tests the diagnostic binary separately and runs non-deploying archive, preflight and CLI integration tests on the actual production binary. The embedding tool rejects diagnostic fixture markers in ASCII and UTF-16LE. No trust checks or validation code are removed. Only production binaries are embedded or distributed. Release candidate status is conditional on CI and the remaining real-browser and clean-VM acceptance tests.

## Offline licensing diagnostics

After successful deployment, a best-effort read-only current-user PackageManager query reports SignatureKind=Store (or Developer, Enterprise, System, None, Unknown). The Store-only informational note appears on the GUI success screen and CLI. Query errors or ambiguous bundle registration do not change INSTALL_SUCCESS or its exit code. No automatic launch, license acquisition or policy changes are performed.
