param([Parameter(Mandatory=$true)][string]$Exe)
$ErrorActionPreference='Stop'
# Load only the process helper's definition, not the offline deployment harness.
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
$exePath=(Resolve-Path $Exe).Path
$r=Invoke-InstallerProcess -Path $exePath -Arguments '--help'
if($r.ExitCode -ne 0 -or $r.Stdout -notmatch 'StorePack Offline installer'){throw 'GUI process capture failed'}
$r=Invoke-InstallerProcess -Path $exePath -Arguments '--inspect "\\server\share\test.msix"'
if($r.ExitCode -ne 2 -or $r.Stderr -notmatch 'absolute local'){throw 'GUI error capture failed'}
Write-Output 'OFFLINE_HARNESS_PROCESS_PASS (no deployment)'
