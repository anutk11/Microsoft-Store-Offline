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
$exePath=(Resolve-Path $Exe).Path
$r=Invoke-InstallerProcess -Path $exePath -Arguments '--help'
if($r.ExitCode -ne 0 -or $r.Stdout -notmatch 'Microsoft Store Offline installer'){throw 'GUI process capture failed'}
$r=Invoke-InstallerProcess -Path $exePath -Arguments '--inspect "\\server\share\test.msix"'
if($r.ExitCode -ne 2 -or $r.Stderr -notmatch 'absolute local'){throw 'GUI error capture failed'}
Write-Output 'OFFLINE_HARNESS_PROCESS_PASS (no deployment)'
