# Compatibility evidence

Generated from `compatibility.json` using `python tools/render_compatibility.py`. Each row is an exact historical observation, not a guarantee for all versions or systems. PASS for download is evidenced by the successful complete archive writer with SHA-256 and RangeReplay. Native preflight is not deployment, package signature verification or first launch. No current RC3 offline deployment claim.

Source commit: `0f7d871bdfc4a5fa3076f908d011385df1a52f0b`.

| Product | Product ID | Family | Version | Arch | Date (UTC) | Windows / target | Catalog | FE3 | Manifest | Dependencies | Download | Archive | Native preflight | Offline deployment | Registration | First launch | Functional | Bytes | Limitations | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Calculator | 9WZDNCRFHVN5 | Microsoft.WindowsCalculator_8wekyb3d8bbwe | 2021.2607.0.0 | x64 | 2026-12-14 | Windows Server 2022 CI; target 10.0.26100.0 | PASS | PASS | PASS | PASS | PASS | PASS | PASS | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED | 39664310 | CI preflight only; Store entitlement and desktop deployment not verified | [CI job](https://github.com/anutk11/Microsoft-Store-Offline/actions/runs/49197923065/job/151348286578) |
| Paint | 9PCFS5B6T72H | Microsoft.Paint_8wekyb3d8bbwe | 11.2609.441.0 | x64 | 2026-12-14 | Windows Server 2022 CI; target 10.0.26100.0 | PASS | PASS | PASS | PASS | PASS | PASS | PASS | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED | 830499767 | CI preflight only; Store entitlement and desktop deployment not verified | [CI job](https://github.com/anutk11/Microsoft-Store-Offline/actions/runs/49197923065/job/151348286674) |
| Media Player | 9WZDNCRFJ3PT | Microsoft.ZuneMusic_8wekyb3d8bbwe | 11.2610.5.0 | x64 | 2026-12-14 | Windows Server 2022 CI; target 10.0.26100.0 | PASS | PASS | PASS | PASS | PASS | PASS | PASS | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED | 51538942 | CI preflight only; Store entitlement and desktop deployment not verified | [CI job](https://github.com/anutk11/Microsoft-Store-Offline/actions/runs/49197923065/job/151348286746) |

## Earlier user-reported observations (not RC3 acceptance)

- Calculator 0.5.15: deployment succeeded with five already installed frameworks; absent-framework installation and offline function were not established.
- Media Player 11.2610.5.0: disconnected Sandbox registration reported successful; first launch failed with licensing errors 0xD0000272 and 0x800704cf. See [offline acceptance](OFFLINE_TEST.md).
- Photos, Notepad, Snipping Tool, Terminal, Voice Recorder and Clock: not tested in this evidence matrix. Do not infer support from product family alone.
