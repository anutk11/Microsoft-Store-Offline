# Run only in a disposable, isolated Windows desktop VM.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Installer,
    [ValidateSet('Calculator','Paint','MediaPlayer')][string]$App = 'Calculator',
    [Parameter(Mandatory=$true)][string]$ExpectedSHA256,
    [string]$ReportPath = (Join-Path $env:TEMP 'MSO-offline-report.json'),
    [switch]$DisposableVM,
    [switch]$RequireMissingFramework,
    [switch]$AllBundleResources,
    [string[]]$ExpectedResourceFullNames=@()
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
    requireMissingFramework=[bool]$RequireMissingFramework
    allBundleResources=[bool]$AllBundleResources; expectedResourceFullNames=$ExpectedResourceFullNames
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
# Windows GUI executables are not reliably awaited by PowerShell's native
# pipeline. Explicitly capture both streams concurrently and wait for exit.
# Arguments here are fixed switches and a single Windows file path.
function Invoke-InstallerProcess {
    param([string]$Path,[string]$Arguments,[string]$InputLine='')
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Path
    $psi.Arguments = $Arguments
    $psi.UseShellExecute = $false
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    $p = New-Object System.Diagnostics.Process
    $p.StartInfo = $psi
    try {
        if (-not $p.Start()) { throw 'Cannot start installer.' }
        $stdout = $p.StandardOutput.ReadToEndAsync()
        $stderr = $p.StandardError.ReadToEndAsync()
        if ($InputLine) { $p.StandardInput.WriteLine($InputLine) }
        $p.StandardInput.Close()
        # Do not forcibly terminate Windows deployment.
        $p.WaitForExit()
        [pscustomobject]@{ExitCode=$p.ExitCode; Stdout=$stdout.GetAwaiter().GetResult(); Stderr=$stderr.GetAwaiter().GetResult()}
    } finally { $p.Dispose() }
}
function FrameworkEvidence {
    param([string[]]$Identities)
    $installed = @(Get-AppxPackage -PackageTypeFilter Framework)
    foreach ($id in $Identities) {
        $parts = $id.Split('_')
        if ($parts.Count -ne 5 -or $parts[3] -ne '') { throw 'Unexpected standalone framework identity.' }
        $name=$parts[0]; $min=[version]$parts[1]; $arch=$parts[2]; $publisher=$parts[4]
        $matches=@($installed | Where-Object {
            $_.Name -eq $name -and $_.PublisherId -eq $publisher -and
            $_.Architecture.ToString() -eq $arch -and [version]$_.Version -ge $min -and
            $_.IsFramework -and -not $_.IsResourcePackage
        })
        [pscustomobject]@{Requested=$id; CompatibleIdentityPresent=($matches.Count -gt 0); Matches=@($matches | ForEach-Object {$_.PackageFullName})}
    }
}
function Current-Resources {
    @(Get-AppxPackage -PackageTypeFilter Resource | Where-Object { $_.PackageFamilyName -eq $family -and $_.IsResourcePackage } | ForEach-Object {$_.PackageFullName})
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
    $report.resourcesBefore=@(Current-Resources)
    if ($AllBundleResources -and -not $ExpectedResourceFullNames.Count) { throw 'Specify expected resource full names from independently inspected signed bundle to verify resource registration.' }
    foreach($resource in $ExpectedResourceFullNames){
        if ($resource -notmatch ('^'+[regex]::Escape($family.Split('_')[0])+'_\d+\.\d+\.\d+\.\d+_neutral_[A-Za-z0-9.-]+_8wekyb3d8bbwe
    $result = Invoke-InstallerProcess -Path $file -Arguments ('--embedded-check "'+$file+'"')
    $code = $result.ExitCode
    $out = @($result.Stdout -split '\r?\n')
    $report.preflightStderr=$result.Stderr
    $report.preflightExitCode=$code
    if ($code -ne 0 -or ($out -join [Environment]::NewLine) -notmatch 'EMBEDDED_PREFLIGHT_PASS') { throw ('Native preflight failed: '+($out -join [Environment]::NewLine)) }
    $report.preflight=$true
    $checked = @($out | ForEach-Object { "$_" } | Where-Object { $_ -match '^Checked ' })
    $expectedName = $family.Split('_')[0]
    if (-not $checked.Count -or $checked[0] -notmatch ('^Checked '+[regex]::Escape($expectedName)+'_.*_8wekyb3d8bbwe$')) { throw 'Main package does not match expected application.' }
    $report.packageIdentities=@($checked | ForEach-Object { $_.Substring(8) })
    $dependencies=@($report.packageIdentities | Select-Object -Skip 1)
    $report.frameworksBefore=@(FrameworkEvidence -Identities $dependencies)
    $report.missingFrameworkCountBefore=@($report.frameworksBefore | Where-Object {-not $_.CompatibleIdentityPresent}).Count
    if ($RequireMissingFramework -and $report.missingFrameworkCountBefore -eq 0) { throw 'No absent compatible framework identity; use a different clean snapshot.' }
    if ((Read-Host 'Install the verified application in this disposable offline VM? Type INSTALL to confirm') -cne 'INSTALL') { throw 'Deployment consent not given.' }
    Assert-Isolated
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $actual) { throw 'Installer changed after preflight.' }
    $mode=if($AllBundleResources){'--cli-all-resources'}else{'--cli'}
    $result = Invoke-InstallerProcess -Path $file -Arguments $mode -InputLine 'INSTALL'
    $code = $result.ExitCode
    $report.deployExitCode=$code
    $report.deployOutput=$result.Stdout
    $report.deployStderr=$result.Stderr
    if ($code -ne 0 -or $report.deployOutput -notmatch 'INSTALL_SUCCESS') { throw 'Native deployment did not report success.' }
    $report.deployed=$true
    Assert-Isolated
    $after = @(Current-App)
    if (-not $after.Count) { throw 'Application not registered after deployment.' }
    $report.frameworksAfter=@(FrameworkEvidence -Identities $dependencies)
    if (@($report.frameworksAfter | Where-Object {-not $_.CompatibleIdentityPresent}).Count) { throw 'Required compatible framework identity not registered after deployment.' }
    $report.resourcesAfter=@(Current-Resources)
    $report.missingExpectedResources=@($ExpectedResourceFullNames | Where-Object {$_ -notin $report.resourcesAfter})
    if($report.missingExpectedResources.Count){throw 'Expected resource package registration not verified.'}
    if($AllBundleResources -and $report.deployOutput -notmatch 'Installing all included bundle resources'){throw 'All-resource deployment option was not confirmed.'}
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
)) { throw 'Invalid expected resource identity for selected app.' }
        if($report.resourcesBefore -contains $resource){throw 'Expected resource already registered; use a clean VM snapshot.'}
    }
    $result = Invoke-InstallerProcess -Path $file -Arguments ('--embedded-check "'+$file+'"')
    $code = $result.ExitCode
    $out = @($result.Stdout -split '\r?\n')
    $report.preflightStderr=$result.Stderr
    $report.preflightExitCode=$code
    if ($code -ne 0 -or ($out -join [Environment]::NewLine) -notmatch 'EMBEDDED_PREFLIGHT_PASS') { throw ('Native preflight failed: '+($out -join [Environment]::NewLine)) }
    $report.preflight=$true
    $checked = @($out | ForEach-Object { "$_" } | Where-Object { $_ -match '^Checked ' })
    $expectedName = $family.Split('_')[0]
    if (-not $checked.Count -or $checked[0] -notmatch ('^Checked '+[regex]::Escape($expectedName)+'_.*_8wekyb3d8bbwe$')) { throw 'Main package does not match expected application.' }
    $report.packageIdentities=@($checked | ForEach-Object { $_.Substring(8) })
    $dependencies=@($report.packageIdentities | Select-Object -Skip 1)
    $report.frameworksBefore=@(FrameworkEvidence -Identities $dependencies)
    $report.missingFrameworkCountBefore=@($report.frameworksBefore | Where-Object {-not $_.CompatibleIdentityPresent}).Count
    if ($RequireMissingFramework -and $report.missingFrameworkCountBefore -eq 0) { throw 'No absent compatible framework identity; use a different clean snapshot.' }
    if ((Read-Host 'Install the verified application in this disposable offline VM? Type INSTALL to confirm') -cne 'INSTALL') { throw 'Deployment consent not given.' }
    Assert-Isolated
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $actual) { throw 'Installer changed after preflight.' }
    $result = Invoke-InstallerProcess -Path $file -Arguments '--cli' -InputLine 'INSTALL'
    $code = $result.ExitCode
    $report.deployExitCode=$code
    $report.deployOutput=$result.Stdout
    $report.deployStderr=$result.Stderr
    if ($code -ne 0 -or $report.deployOutput -notmatch 'INSTALL_SUCCESS') { throw 'Native deployment did not report success.' }
    $report.deployed=$true
    Assert-Isolated
    $after = @(Current-App)
    if (-not $after.Count) { throw 'Application not registered after deployment.' }
    $report.frameworksAfter=@(FrameworkEvidence -Identities $dependencies)
    if (@($report.frameworksAfter | Where-Object {-not $_.CompatibleIdentityPresent}).Count) { throw 'Required compatible framework identity not registered after deployment.' }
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
