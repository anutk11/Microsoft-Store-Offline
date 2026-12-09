param([Parameter(Mandatory=$true)][string]$Exe)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$Exe = (Resolve-Path $Exe).Path
function Invoke-Expected([int]$Code,[string[]]$Arguments,[string]$Marker) {
    $output = & $Exe @Arguments 2>&1
    $exitCode = $LASTEXITCODE
    $output | Out-Host
    if ($exitCode -ne $Code) { throw "Expected exit $Code, got $exitCode" }
    if ($Marker -and (($output | Out-String) -notmatch [regex]::Escape($Marker))) { throw "Missing marker: $Marker" }
}
Invoke-Expected 0 @('--help') 'local POC'
Invoke-Expected 0 @('--self-test') 'SELF_TEST_PASS'
Invoke-Expected 2 @('--install') 'Invalid arguments'
Invoke-Expected 2 @('--inspect','\\server\share\test.msix') 'absolute local'
$dir = Join-Path ([IO.Path]::GetTempPath()) ('StoreOfflineTest-' + [guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $dir | Out-Null
try {
    $file = Join-Path $dir 'bad #%.msix'
    [IO.File]::WriteAllBytes($file,[byte[]](97,98,99))
    Invoke-Expected 2 @('--check',$file,('0'*64),'Fake_1.0.0.0_x64__fake') 'SHA-256 mismatch'
    $digest = (Get-FileHash $file -Algorithm SHA256).Hash
    Invoke-Expected 3 @('--check',$file,$digest,'Fake_1.0.0.0_x64__fake') 'Windows error'
    $encrypted=Join-Path $dir 'bad.emsix'
    Copy-Item $file $encrypted
    Invoke-Expected 2 @('--check',$encrypted,$digest,'Fake_1.0.0.0_x64__fake') 'encrypted packages rejected'
} finally { Remove-Item -LiteralPath $dir -Recurse -Force }
Write-Host 'NATIVE_SMOKE_PASS'

# Expected failures above deliberately leave a nonzero LASTEXITCODE.
exit 0
