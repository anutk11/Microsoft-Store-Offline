param([Parameter(Mandatory=$true)][string]$Exe)
$ErrorActionPreference = 'Stop'
# GUI-subsystem processes must be awaited explicitly.
python (Join-Path $PSScriptRoot 'cli_stdio.py') (Resolve-Path $Exe).Path
exit $LASTEXITCODE
