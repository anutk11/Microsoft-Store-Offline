# Run only in a disposable, isolated Windows desktop VM.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Installer,
    [ValidateSet('Calculator','Paint','MediaPlayer')][string]$App = 'Calculator',
    [Parameter(Mandatory=$true)][string]$ExpectedSHA256,
    [string]$ReportPath = (Join-Path $env:TEMP 'MSO-offline-report.json'),
    [switch]$DisposableVM
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$families = @{
    Calculator = 'Microsoft.WindowsCalculator_8wekyb3d8bbwe'
    Paint = 'Microsoft.Paint_8wekyb3d8bbwe'
    MediaPlayer = 'Microsoft.ZuneMusic_8wekyb3d8bbwe'
}
$family = $families[$App]
$report = [ordered]@{
    app=$App; family=$family; startedUtc=[DateTime]::UtcNow.ToString('o')
    os=(Get-CimInstance Win32_OperatingSystem).Caption
    build=(Get-CimInstance Win32_OperatingSystem).BuildNumber
    status='failed'; preflight=$false; deployed=$false; registered=$false; launchObserved=$false
}
function Assert-Isolated {
    $active = @(Get-NetAdapter -IncludeHidden -ErrorAction Stop | Where-Object {
        $_.Status -eq 'Up' -and $_.InterfaceDescription -notmatch 'Loopback'
    })
    if ($active.Count) { throw 'Network adapter is Up. Disconnect all VM network adapters at the hypervisor first.' }
    $routes = @(Get-NetRoute -ErrorAction Stop | Where-Object {
        $_.DestinationPrefix -in @('0.0.0.0/0','::/0') -and $_.InterfaceIndex -ne 1
    })
    if ($routes.Count) { throw 'Default network route exists. Test aborted.' }
}
function Current-App {
    @(Get-AppxPackage | Where-Object { $_.PackageFamilyName -eq $family -and -not $_.IsResourcePackage })
}
try {
    if (-not $DisposableVM) { throw 'Explicit -DisposableVM acknowledgement required.' }
    Assert-Isolated
    $report.isolationChecked=$true
    if ($ExpectedSHA256 -notmatch '^[a-fA-F0-9]{64}$') { throw 'ExpectedSHA256 must be 64 hex digits.' }
    $file = (Resolve-Path -LiteralPath $Installer).Path
    if ([IO.Path]::GetExtension($file) -ne '.exe') { throw 'Expected an EXE installer.' }
    $actual = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
    if ($actual -ne $ExpectedSHA256) { throw 'Installer SHA-256 mismatch.' }
    $report.installerSHA256=$actual
    if (@(Current-App).Count) { throw 'App already registered. Use a clean test user/VM snapshot without the target app.' }
    $report.absentBefore=$true
    $out = & $file --embedded-check $file 2>&1
    $code = $LASTEXITCODE
    $report.preflightExitCode=$code
    if ($code -ne 0 -or ($out -join [Environment]::NewLine) -notmatch 'EMBEDDED_PREFLIGHT_PASS') { throw ('Native preflight failed: '+($out -join [Environment]::NewLine)) }
    $report.preflight=$true
    $checked = @($out | ForEach-Object { "$_" } | Where-Object { $_ -match '^Checked ' })
    $expectedName = $family.Split('_')[0]
    if (-not $checked.Count -or $checked[0] -notmatch ('^Checked '+[regex]::Escape($expectedName)+'_.*_8wekyb3d8bbwe$')) { throw 'Main package does not match expected application.' }
    $report.packageIdentities=@($checked | ForEach-Object { $_.Substring(8) })
    Assert-Isolated
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $actual) { throw 'Installer changed after preflight.' }
    $out = 'INSTALL' | & $file 2>&1
    $code = $LASTEXITCODE
    $report.deployExitCode=$code
    $report.deployOutput=($out -join [Environment]::NewLine)
    if ($code -ne 0 -or $report.deployOutput -notmatch 'INSTALL_SUCCESS') { throw 'Native deployment did not report success.' }
    $report.deployed=$true
    Assert-Isolated
    $after = @(Current-App)
    if (-not $after.Count) { throw 'Application not registered after deployment.' }
    $report.registered=$true
    $report.registeredPackages=@($after | Select-Object Name,PackageFullName,Version,Status)
    $appIds = @(Get-StartApps | Where-Object { $_.AppID -like "$family!*" })
    $report.launchEntries=@($appIds | Select-Object Name,AppID)
    if (-not $appIds.Count) { throw 'No Start menu application entry; launch not verified.' }
    Start-Process explorer.exe -ArgumentList ('shell:AppsFolder\'+$appIds[0].AppID)
    $answer = Read-Host 'Did the app actually open and function while offline? Type YES to confirm'
    Assert-Isolated
    $report.launchObserved=($answer -ceq 'YES')
    if (-not $report.launchObserved) { throw 'Application launch was not confirmed.' }
    $report.status='passed'
} catch {
    $report.error=$_.Exception.Message
} finally {
    $report.finishedUtc=[DateTime]::UtcNow.ToString('o')
    $report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $ReportPath -Encoding UTF8
    Write-Host "Report: $ReportPath"
    Write-Host "Result: $($report.status)"
}
if ($report.status -ne 'passed') { exit 1 }
exit 0
