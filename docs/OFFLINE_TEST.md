# Offline deployment acceptance test

Use a disposable Windows 10/11 desktop VM with a matching architecture, not the production PC. Windows Server CI preflight is not desktop deployment proof. A supported hypervisor such as VirtualBox can be used on Windows Home. Prepare a clean snapshot and standard test user with the target app absent.

1. On the online PC install the built userscript from the Native installer workflow artifact (dist/Microsoft-Store-Offline.user.js, not the raw repository source). Open Calculator in Microsoft Store web, select the guest OS version, check packages, explicitly opt in to original HTTP payload delivery if needed, use automatic selection, and save the EXE.

2. Record the installer SHA-256 on the online PC: ` (Get-FileHash -Algorithm SHA256 -LiteralPath .\Calculator-generated-x64.exe).Hash `.

3. Transfer the installer and tests/offline_vm_test.ps1 by a local read-only share or removable media. Disconnect all guest network adapters at the hypervisor. Keep Defender, certificate stores and deployment policies unchanged.

4. Run as the standard user: `powershell -File .\offline_vm_test.ps1 -Installer .\OfflineSetup-9WZDNCRFHVN5-x64.exe -App Calculator -ExpectedSHA256 <recorded-hash> -DisposableVM`.

5. Confirm YES only if the app actually opens and functions. Save the JSON report, reconnect only after testing, and revert the snapshot. Repeat separately for Paint and Media Player.

The harness checks local adapter state/default routes, transfer integrity, app absent before installation, native preflight, current-user deployment, registration and human-observed launch. These network checks do not independently prove physical isolation. The unsigned EXE hash is not publisher authentication. Windows still enforces package signatures and licensing. Never weaken SmartScreen, Defender, certificate trust or execution policies. No offline pass is claimed until an actual disconnected desktop guest test succeeds.

## Acceptance evidence

0.5.15: user-reported disconnected Calculator deployment returned INSTALL_SUCCESS, exit code 0, with five healthy preinstalled frameworks reused. This is not a clean-VM pass. Missing-framework deployment, offline launch, and other apps remain open. The live CI matrix verifies actual package archives without installing or publishing the package payloads; these reports are not deployment evidence.

## GUI subsystem acceptance (0.5.36+)

The harness now uses a synchronous .NET process helper with concurrently drained stdout/stderr rather than invoking a GUI PE through the PowerShell pipeline. It preflights the exact installer, checks the expected app identity, records compatible framework identities before deployment, requests explicit `INSTALL` consent and invokes `--cli`. It records compatible framework identities after deployment and requires them all to be registered, then confirms the application launches while still offline. A compatible registered identity is not proof of framework health; native deployment independently checks package status before reusing a framework. `-RequireMissingFramework` prevents counting an all-preinstalled case as missing-framework evidence. The harness does not prove hypervisor isolation or automated functional app behavior; disconnect the virtual network and observe launch manually. No deployment is performed by the helper's CI test.

Do not use the harness to uninstall built-in packages or alter the host PC. For x86 or ARM64 tests, use the matching actual Windows environment rather than treating cross-compilation as runtime evidence.

## Bundle resource acceptance (0.5.45)

Use a fresh isolated VM snapshot and a real signed bundle with resources. Independently inspect the original bundle to identify exact resource full names. Pass `-AllBundleResources -ExpectedResourceFullNames @('exact-resource-package-full-name', ...)` to the PowerShell harness with the other required parameters. It invokes the bundle-only `--cli-all-resources` option after explicit INSTALL consent, requires expected resource identities absent before and registered after, and records both inventories. Do not guess full names or remove installed packages to force a test. Standard deployment retains default resource applicability. This tests registration, not whether the application actually renders a translation; manually verify language switching while disconnected. No such real-device test has been completed yet.

## Media Player: installation versus activation

User-reported evidence for Microsoft.ZuneMusic 11.2610.5.0 in clean Windows Sandbox with Networking disabled: the main package and four dependencies installed/registered with Status: Ok. First launch was blocked at PLM prepare for activation; Microsoft-Windows-Store/Operational reported 0xD0000272, ReactiveLicensing and 0x800704cf. Record deployment PASS, fully offline launch FAIL (licensing), not full air-gap acceptance. Record exit code, SignatureKind, registration and launch/event-log evidence independently. A brief online free-app entitlement check may be necessary without a cached/OEM license. Do not alter ClipSVC, LicenseManager, signatures, Developer Mode or security policy.

Winget alternatives are separate links, not part of the verified FE3 archive. A manifest SHA-256 is an expected digest, not proof that downloaded bytes or publisher signatures have been verified. Test standalone/offline operation separately; MSIX/Appx may still require Store licensing.

## Acceptance matrix — record installation separately from launch

Use disposable snapshots, normal Windows policy, recorded SHA-256 and exact identity. These are planned tests, not recorded passes.

| Case | Steps | Expected observation / acceptance gate |
|---|---|---|
| A. Online Sandbox | Enable networking; transfer verified installer; install; record registration and SignatureKind; launch normally. | Deployment and first launch recorded separately. A free-app entitlement may be obtained normally. No account requirement is assumed. |
| B. Offline after activation | Following A, close app; disconnect at hypervisor; confirm routes/adapters; reopen and exercise core features. | Record actual function or licensing/network failure; do not assume cached entitlement persists. |
| C. Windows 11 built-in app | On disposable ordinary Windows 11 VM with existing app, record version/status; install compatible verified same/newer version without removal/downgrade; reopen online/offline separately. | Existing/OEM entitlement may permit launch, but measure; record reused dependencies and version. |
| D. Win32 alternative | Select exact matched developer installer; independently compare SHA-256 and verify publisher signature; transfer to clean VM; disconnect; run normal installer; launch. | Record actual installation and function; a web bootstrapper or app-specific activation may fail. No Store license bypass. |

### Result record (one per case)

```text
Case/date:
Windows build / architecture / snapshot:
App / package full name / source revision:
Installer SHA-256 / signature:
Network before installation / before first launch / relaunch:
Preinstalled packages and frameworks:
Installer exit code / deployment PASS|FAIL:
Registration / Status / SignatureKind:
First launch PASS|FAIL / HRESULT / sanitized event log:
Offline relaunch PASS|FAIL / observed functions:
Notes (no tokens or private paths):
```

## RC3 staged evidence (harness extension, not a completed VM test)

The JSON report now records distinct NATIVE_PREFLIGHT, OFFLINE_DEPLOYMENT, REGISTRATION,
FIRST_LAUNCH and FUNCTIONAL states. CATALOG, FE3, MANIFEST, DEPENDENCIES, DOWNLOAD
and ARCHIVE stay NOT_TESTED in this offline harness: use separately linked online evidence
rather than inferring them from installation. First launch and functional exercise require
separate human confirmations. Reports omit raw subprocess output and paths.

Use `-Scenario CleanAbsent` (default) for missing-dependency acceptance, with
`-RequireMissingFramework` where appropriate. Prepare snapshots with older/newer
compatible frameworks normally; record before/after inventory. For same-version
reinstallation or update, use `-Scenario ExistingSameOrOlder` on a disposable VM with
the app already present. A newer installed main version is never forcibly downgraded;
`-Scenario NewerInstalledPreflightOnly` records preflight without deploying. For an
intentionally corrupted or wrong-architecture **project-controlled fixture** transferred
with its independently recorded SHA-256, use `-Scenario NegativePreflight -ExpectedRejection Hash` for an embedded digest mismatch. Other supported reasons are `Identity`, `Target` (manifest versus engine), and `Roles`. Only exit 2 with the corresponding native message and no success marker counts. A crash, unrelated error or missing output fails the scenario. No removal or security policy alteration.

A real VM remains necessary for missing/older/newer dependency behavior, registration,
reinstallation, licensing failure and launch/function. CI parses the harness and tests
process capture, negative rejection and synthetic framework inventories; it does not run the VM scenarios.

For framework-specific snapshots, `-FrameworkScenario Missing`, `OlderOnly`,
or `NewerPresent` checks the read-only before inventory and refuses deployment if
the expected case is absent. Inventory includes same-family/publisher/architecture
older and newer framework versions and status, not only compatible identities.
Missing requires zero matching family/publisher/architecture entries. Older-only installations are counted separately. After deployment every requested framework must have a compatible version with Status Ok.
No framework is uninstalled or downgraded to manufacture the scenario.
If first launch fails, an optional exact HRESULT can be recorded without raw logs.
