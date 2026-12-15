# Run only in a disposable, isolated Windows desktop VM.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Installer,
    [ValidateSet('Calculator','Paint','MediaPlayer')][string]$App = 'Calculator',
    [Parameter(Mandatory=$true)][string]$ExpectedSHA256,
    [string]$ReportPath = (Join-Path $env:TEMP 'MSO-offline-report.json'),
    [switch]$DisposableVM,
    [ValidateSet('CleanAbsent','ExistingSameOrOlder','NewerInstalledPreflightOnly','NegativePreflight')][string]$Scenario = 'CleanAbsent',
    [ValidateSet('Hash','Identity','Target','Roles')][string]$ExpectedRejection,
    [switch]$RequireMissingFramework,
    [ValidateSet('Any','Missing','OlderOnly','NewerPresent')][string]$FrameworkScenario='Any',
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
function New-StageEvidence {
    [ordered]@{CATALOG='NOT_TESTED'; FE3='NOT_TESTED'; MANIFEST='NOT_TESTED'; DEPENDENCIES='NOT_TESTED'; DOWNLOAD='NOT_TESTED'; ARCHIVE='NOT_TESTED'; NATIVE_PREFLIGHT='NOT_TESTED'; OFFLINE_DEPLOYMENT='NOT_TESTED'; REGISTRATION='NOT_TESTED'; FIRST_LAUNCH='NOT_TESTED'; FUNCTIONAL='NOT_TESTED'}
}
$report = [ordered]@{
    app=$App; family=$family; startedUtc=[DateTime]::UtcNow.ToString('o')
    os=(Get-CimInstance Win32_OperatingSystem).Caption
    build=(Get-CimInstance Win32_OperatingSystem).BuildNumber
    status='failed'; scenario=$Scenario; preflight=$false; deployed=$false; registered=$false; launchObserved=$false; functionalObserved=$false
    stages=(New-StageEvidence)
    frameworkScenario=$FrameworkScenario; requireMissingFramework=[bool]$RequireMissingFramework
    allBundleResources=[bool]$AllBundleResources; expectedResourceFullNames=$ExpectedResourceFullNames
}
function Test-ExpectedRejection {
    param($Result,[string]$Reason)
    $messages=@{
        Hash='Embedded SHA-256 mismatch'
        Identity='Embedded package identity mismatch'
        Target='Installer target does not match native engine'
        Roles='Invalid deployment roles: main must be an application and dependencies must be standalone frameworks'
    }
    return ($messages.ContainsKey($Reason) -and $Result.ExitCode -eq 2 -and
        $Result.Stdout -notmatch 'EMBEDDED_PREFLIGHT_PASS|INSTALL_SUCCESS' -and
        ([string]$Result.Stderr).Trim() -ceq $messages[$Reason])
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
        $sameFamily=@($installed | Where-Object {
            $_.Name -eq $name -and $_.PublisherId -eq $publisher -and
            $_.Architecture.ToString() -eq $arch -and
            $_.IsFramework -and -not $_.IsResourcePackage
        })
        $matches=@($sameFamily | Where-Object { [version]$_.Version -ge $min })
        $newer=@($sameFamily | Where-Object { [version]$_.Version -gt $min })
        $older=@($sameFamily | Where-Object { [version]$_.Version -lt $min })
        [pscustomobject]@{Requested=$id; Absent=($sameFamily.Count -eq 0); HealthyCompatiblePresent=(@($matches | Where-Object { [string]$_.Status -eq 'Ok' }).Count -gt 0); CompatibleIdentityPresent=($matches.Count -gt 0); Matches=@($matches | ForEach-Object {$_.PackageFullName}); OlderOnly=($older.Count -gt 0 -and -not $matches.Count); NewerPresent=($newer.Count -gt 0); Inventory=@($sameFamily | Select-Object PackageFullName,Version,Status)}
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
    $before=@(Current-App)
    $report.absentBefore=($before.Count -eq 0)
    $report.registeredBefore=@($before | Select-Object Name,PackageFullName,Version,Status)
    if ($Scenario -eq 'CleanAbsent' -and $before.Count) { throw 'App already registered. Use a clean test user/VM snapshot without the target app.' }
    if ($Scenario -in @('ExistingSameOrOlder','NewerInstalledPreflightOnly') -and -not $before.Count) { throw 'Scenario requires an existing app on a disposable VM.' }
    if ($Scenario -eq 'NegativePreflight' -and ($AllBundleResources -or $RequireMissingFramework)) { throw 'Negative preflight cannot assert deployment or resource results.' }
    if (($Scenario -eq 'NegativePreflight') -ne [bool]$ExpectedRejection) { throw 'Specify ExpectedRejection only and always for negative fixtures.' }
    if ($Scenario -eq 'NegativePreflight') { $report.expectedRejection=$ExpectedRejection }
    $report.resourcesBefore=@(Current-Resources)
    if ($AllBundleResources -and -not $ExpectedResourceFullNames.Count) { throw 'Specify expected resource full names from independently inspected signed bundle.' }
    foreach($resource in $ExpectedResourceFullNames){
        if ($resource -notmatch ('^'+[regex]::Escape($family.Split('_')[0])+'_\d+\.\d+\.\d+\.\d+_neutral_[A-Za-z0-9.-]+_8wekyb3d8bbwe$')) { throw 'Invalid expected resource identity for selected app.' }
        if($report.resourcesBefore -contains $resource){throw 'Expected resource already registered; use a clean VM snapshot.'}
    }
    $result = Invoke-InstallerProcess -Path $file -Arguments ('--embedded-check "'+$file+'"')
    $code = $result.ExitCode
    $out = @($result.Stdout -split '\r?\n')
    $report.preflightExitCode=$code
    $pass=($code -eq 0 -and ($out -join [Environment]::NewLine) -match 'EMBEDDED_PREFLIGHT_PASS')
    $report.stages.NATIVE_PREFLIGHT=if($pass){'PASS'}else{'FAIL'}
    if ($Scenario -eq 'NegativePreflight') {
        if (-not (Test-ExpectedRejection $result $ExpectedRejection)) { throw 'Expected native rejection was not observed.' }
        $report.status='expected-preflight-rejection'
        exit 0
    }
    if (-not $pass) { throw 'Native preflight failed.' }
    $report.preflight=$true
    $checked = @($out | ForEach-Object { "$_" } | Where-Object { $_ -match '^Checked ' })
    $expectedName = $family.Split('_')[0]
    if (-not $checked.Count -or $checked[0] -notmatch ('^Checked '+[regex]::Escape($expectedName)+'_.*_8wekyb3d8bbwe$')) { throw 'Main package does not match expected application.' }
    $report.packageIdentities=@($checked | ForEach-Object { $_.Substring(8) })
    $requestedVersion=[version]($report.packageIdentities[0].Split('_')[1])
    $newer=@($before | Where-Object { [version]$_.Version -gt $requestedVersion })
    if ($Scenario -eq 'NewerInstalledPreflightOnly') {
        if (-not $newer.Count) { throw 'Scenario requires a newer installed version.' }
        $report.status='preflight-only-newer-installed'
        exit 0
    }
    if ($newer.Count) { throw 'Refusing to attempt downgrade of existing application.' }
    $dependencies=@($report.packageIdentities | Select-Object -Skip 1)
    $report.frameworksBefore=@(FrameworkEvidence -Identities $dependencies)
    $report.missingFrameworkCountBefore=@($report.frameworksBefore | Where-Object {$_.Absent}).Count
    if (($RequireMissingFramework -or $FrameworkScenario -eq 'Missing') -and $report.missingFrameworkCountBefore -eq 0) { throw 'No absent compatible framework identity; use a different clean snapshot.' }
    if ($FrameworkScenario -eq 'OlderOnly' -and -not @($report.frameworksBefore | Where-Object {$_.OlderOnly}).Count) { throw 'No required framework has only older installed versions.' }
    if ($FrameworkScenario -eq 'NewerPresent' -and -not @($report.frameworksBefore | Where-Object {$_.NewerPresent}).Count) { throw 'No required framework has a newer installed version.' }
    if ((Read-Host 'Install the verified application in this disposable offline VM? Type INSTALL to confirm') -cne 'INSTALL') { throw 'Deployment consent not given.' }
    Assert-Isolated
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $actual) { throw 'Installer changed after preflight.' }
    $mode=if($AllBundleResources){'--cli-all-resources'}else{'--cli'}
    $result = Invoke-InstallerProcess -Path $file -Arguments $mode -InputLine 'INSTALL'
    $code = $result.ExitCode
    $report.deployExitCode=$code
    $deployOutput=$result.Stdout
    $report.signatureKind=if($deployOutput -match 'SignatureKind=(Store|Developer|Enterprise|System|None|Unknown)'){$Matches[1]}else{'Unknown'}
    $report.deployed=($code -eq 0 -and $deployOutput -match 'INSTALL_SUCCESS')
    $report.stages.OFFLINE_DEPLOYMENT=if($report.deployed){'PASS'}else{'FAIL'}
    if (-not $report.deployed) { throw 'Native deployment did not report success.' }
    Assert-Isolated
    $after = @(Current-App)
    $report.stages.REGISTRATION='FAIL'
    if (-not $after.Count) { throw 'Application not registered after deployment.' }
    if (-not @($after | Where-Object { [version]$_.Version -eq $requestedVersion -and $_.Status.ToString() -eq 'Ok' }).Count) { throw 'Requested version and healthy package registration not verified.' }
    $report.frameworksAfter=@(FrameworkEvidence -Identities $dependencies)
    if (@($report.frameworksAfter | Where-Object {-not $_.HealthyCompatiblePresent}).Count) { throw 'Healthy compatible framework not registered after deployment.' }
    $report.resourcesAfter=@(Current-Resources)
    $report.missingExpectedResources=@($ExpectedResourceFullNames | Where-Object {$_ -notin $report.resourcesAfter})
    if($report.missingExpectedResources.Count){throw 'Expected resource package registration not verified.'}
    if($AllBundleResources -and $deployOutput -notmatch 'Installing all included bundle resources'){throw 'All-resource deployment option was not confirmed.'}
    $report.registered=$true
    $report.stages.REGISTRATION='PASS'
    $report.registeredPackages=@($after | Select-Object Name,PackageFullName,Version,Status)
    $appIds = @(Get-StartApps | Where-Object { $_.AppID -like "$family!*" })
    $report.launchEntries=@($appIds | Select-Object Name,AppID)
    if (-not $appIds.Count) { throw 'No Start menu application entry; launch not verified.' }
    Start-Process explorer.exe -ArgumentList ('shell:AppsFolder\'+$appIds[0].AppID)
    $answer = Read-Host 'Did the app actually open while offline? Type YES to confirm'
    Assert-Isolated
    $report.launchObserved=($answer -ceq 'YES')
    $report.stages.FIRST_LAUNCH=if($report.launchObserved){'PASS'}else{'FAIL'}
    if (-not $report.launchObserved) {
        $observed=Read-Host 'Optional observed launch HRESULT (0x followed by 8 hex digits; otherwise press Enter)'
        if ($observed -match '^0x[0-9a-fA-F]{8}$') { $report.launchHResult=$observed }
        throw 'Application launch was not confirmed.'
    }
    $functionAnswer=Read-Host 'Did you exercise a core app function successfully while offline? Type YES to confirm'
    Assert-Isolated
    $report.functionalObserved=($functionAnswer -ceq 'YES')
    $report.stages.FUNCTIONAL=if($report.functionalObserved){'PASS'}else{'FAIL'}
    if (-not $report.functionalObserved) { throw 'Offline function was not confirmed.' }
    $report.status='passed'
} catch {
    $report.error='Acceptance gate failed; inspect local stage states and exit codes.'
} finally {
    $report.finishedUtc=[DateTime]::UtcNow.ToString('o')
    $report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $ReportPath -Encoding UTF8
    Write-Host "Report: $ReportPath"
    Write-Host "Result: $($report.status)"
}
if ($report.status -ne 'passed') { exit 1 }
exit 0
