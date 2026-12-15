param([Parameter(Mandatory=$true)][string]$Exe)
$ErrorActionPreference='Stop'
# Load only helper definitions, not the offline deployment harness.
$harness=Join-Path $PSScriptRoot '../../tests/offline_vm_test.ps1'
$tokens=$null;$errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path $harness).Path,[ref]$tokens,[ref]$errors)
if($errors.Count){throw ($errors | Out-String)}
$fn=$ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Invoke-InstallerProcess'},$true)
if(-not $fn){throw 'Missing process helper'}
. ([scriptblock]::Create($fn.Extent.Text))
$stageFn=$ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'New-StageEvidence'},$true)
if(-not $stageFn){throw 'Missing evidence initialization helper'}
. ([scriptblock]::Create($stageFn.Extent.Text))
$stages=New-StageEvidence
$expected=@('CATALOG','FE3','MANIFEST','DEPENDENCIES','DOWNLOAD','ARCHIVE','NATIVE_PREFLIGHT','OFFLINE_DEPLOYMENT','REGISTRATION','FIRST_LAUNCH','FUNCTIONAL')
if(($stages.Keys -join ',') -ne ($expected -join ',') -or @($stages.Values | Where-Object {$_ -ne 'NOT_TESTED'}).Count){throw 'Unexpected initial evidence states'}
Write-Output 'OFFLINE_HARNESS_STAGE_SCHEMA_PASS (no deployment)'
foreach ($name in @('Test-ExpectedRejection','FrameworkEvidence')) {
    $definition=$ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
    if(-not $definition){throw "Missing $name"}
    . ([scriptblock]::Create($definition.Extent.Text))
}
$fixture=@{ExitCode=2; Stdout=''; Stderr="Embedded SHA-256 mismatch`r`n"}
if(-not (Test-ExpectedRejection $fixture Hash)){throw 'Valid negative fixture rejected'}
if(Test-ExpectedRejection $fixture Identity){throw 'Wrong rejection accepted'}
foreach($code in @(0,3,4,-1073741819)){
    $fixture.ExitCode=$code
    if(Test-ExpectedRejection $fixture Hash){throw 'Unexpected exit accepted'}
}
$fixture.ExitCode=2
$fixture.Stdout='EMBEDDED_PREFLIGHT_PASS'
if(Test-ExpectedRejection $fixture Hash){throw 'Contradictory success accepted'}
$fixture.Stdout=''
$fixture.Stderr='Access denied'
if(Test-ExpectedRejection $fixture Hash){throw 'Unrelated error accepted'}
& {
    function Get-AppxPackage { param($PackageTypeFilter) $inventory }
    $id='Example.Lib_2.0.0.0_x64__abc'
    $inventory=@()
    if(-not (FrameworkEvidence $id).Absent){throw 'Missing framework not detected'}
    $inventory=[pscustomobject]@{Name='Example.Lib';PublisherId='abc';Architecture='x64';IsFramework=$true;IsResourcePackage=$false;Version='1.0.0.0';Status='Ok';PackageFullName='Example.Lib_1.0.0.0_x64__abc'}
    $row=FrameworkEvidence $id
    if($row.Absent -or -not $row.OlderOnly -or $row.HealthyCompatiblePresent){throw 'Older framework misclassified'}
    $inventory.Version='3.0.0.0'
    $inventory.Status='Modified'
    $row=FrameworkEvidence $id
    if(-not $row.NewerPresent -or $row.HealthyCompatiblePresent){throw 'Unhealthy framework accepted'}
    $inventory.Status='Ok'
    if(-not (FrameworkEvidence $id).HealthyCompatiblePresent){throw 'Healthy framework rejected'}
    $inventory.PublisherId='other'
    if(-not (FrameworkEvidence $id).Absent){throw 'Different publisher accepted'}
}
Write-Output 'OFFLINE_HARNESS_REJECTION_AND_FRAMEWORK_PASS (synthetic inventory, no deployment)'
$exePath=(Resolve-Path $Exe).Path
$r=Invoke-InstallerProcess -Path $exePath -Arguments '--help'
if($r.ExitCode -ne 0 -or $r.Stdout -notmatch 'StorePack Offline installer'){throw 'GUI process capture failed'}
$r=Invoke-InstallerProcess -Path $exePath -Arguments '--inspect "\\server\share\test.msix"'
if($r.ExitCode -ne 2 -or $r.Stderr -notmatch 'absolute local'){throw 'GUI error capture failed'}
Write-Output 'OFFLINE_HARNESS_PROCESS_PASS (no deployment)'
