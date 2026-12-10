# Offline deployment acceptance test

Use a disposable Windows 10/11 x64 desktop VM, not the production PC. Windows Server CI preflight is not desktop deployment proof. A supported hypervisor such as VirtualBox can be used on Windows Home. Prepare a clean snapshot and standard test user with the target app absent.

1. On the online PC install the built userscript from the Native installer workflow artifact (dist/Microsoft-Store-Offline.user.js, not the raw repository source). Open Calculator in Microsoft Store web, select the guest OS version, check packages, explicitly opt in to original HTTP payload delivery if needed, use automatic selection, and save the EXE.

2. Record the installer SHA-256 on the online PC: ` (Get-FileHash -Algorithm SHA256 -LiteralPath .\OfflineSetup-9WZDNCRFHVN5-x64.exe).Hash `.

3. Transfer the installer and tests/offline_vm_test.ps1 by a local read-only share or removable media. Disconnect all guest network adapters at the hypervisor. Keep Defender, certificate stores and deployment policies unchanged.

4. Run as the standard user: `powershell -File .\offline_vm_test.ps1 -Installer .\OfflineSetup-9WZDNCRFHVN5-x64.exe -App Calculator -ExpectedSHA256 <recorded-hash> -DisposableVM`.

5. Confirm YES only if the app actually opens and functions. Save the JSON report, reconnect only after testing, and revert the snapshot. Repeat separately for Paint and Media Player.

The harness checks local adapter state/default routes, transfer integrity, app absent before installation, native preflight, current-user deployment, registration and human-observed launch. These network checks do not independently prove physical isolation. The unsigned EXE hash is not publisher authentication. Windows still enforces package signatures and licensing. Never weaken SmartScreen, Defender, certificate trust or execution policies. No offline pass is claimed until an actual disconnected desktop guest test succeeds.

## Acceptance evidence

0.5.15: user-reported disconnected Calculator deployment returned INSTALL_SUCCESS, exit code 0, with five healthy preinstalled frameworks reused. This is not a clean-VM pass. Missing-framework deployment, offline launch, and other apps remain open. The live CI matrix verifies actual package archives without installing or publishing the package payloads; these reports are not deployment evidence.
