param([Parameter(Mandatory=$true)][string]$Exe)
$ErrorActionPreference='Stop'
$path=(Resolve-Path $Exe).Path
$stream=[IO.File]::OpenRead($path)
$binary=[IO.BinaryReader]::new($stream)
try {
    $stream.Position=60
    $pe=$binary.ReadUInt32()
    $stream.Position=$pe
    if ($binary.ReadUInt32() -ne 0x4550) { throw 'Invalid PE signature' }
    $stream.Position=$pe+24+68
    if ($binary.ReadUInt16() -ne 2) { throw 'Native engine must use Windows GUI subsystem' }
} finally { $binary.Dispose(); $stream.Dispose() }
$source=Get-Content (Join-Path $PSScriptRoot '../../userscript/Microsoft-Store-Offline.user.js') -Raw
if ($source -notmatch '(?m)^// @version +(\d+\.\d+\.\d+)\s*$') { throw 'Missing userscript version' }
$expected=$Matches[1]
$version=[System.Diagnostics.FileVersionInfo]::GetVersionInfo($path)
if ($version.ProductVersion -ne $expected -or $version.FileVersion -ne $expected -or $version.ProductName -ne 'StorePack Offline') {
    throw "Version resource mismatch: $($version.ProductVersion) / $($version.FileVersion), expected $expected"
}
if (-not ('MsoResources' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MsoResources {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern IntPtr LoadLibraryEx(string path, IntPtr file, uint flags);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern IntPtr FindResource(IntPtr module, IntPtr name, IntPtr type);
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern IntPtr LoadResource(IntPtr module, IntPtr resource);
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern IntPtr LockResource(IntPtr resource);
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern uint SizeofResource(IntPtr module, IntPtr resource);
  [DllImport("kernel32.dll")]
  public static extern bool FreeLibrary(IntPtr module);
}
'@
}
$module=[MsoResources]::LoadLibraryEx($path,[IntPtr]::Zero,2)
if ($module -eq [IntPtr]::Zero) { throw 'Cannot open PE resources as data' }
try {
    foreach ($type in @(14,16,24)) {
        $resource=[MsoResources]::FindResource($module,[IntPtr]1,[IntPtr]$type)
        if ($resource -eq [IntPtr]::Zero) { throw "Missing resource type $type" }
    }
    $resource=[MsoResources]::FindResource($module,[IntPtr]1,[IntPtr]24)
    $length=[MsoResources]::SizeofResource($module,$resource)
    if ($length -eq 0 -or $length -gt 65536) { throw 'Invalid manifest size' }
    $pointer=[MsoResources]::LockResource([MsoResources]::LoadResource($module,$resource))
    if ($pointer -eq [IntPtr]::Zero) { throw 'Cannot read manifest' }
    $bytes=[byte[]]::new($length)
    [Runtime.InteropServices.Marshal]::Copy($pointer,$bytes,0,$length)
    $manifest=[Text.Encoding]::UTF8.GetString($bytes)
    if ($manifest -notmatch 'dpiAwareness' -or $manifest -notmatch 'PerMonitorV2,PerMonitor' -or $manifest -notmatch 'asInvoker' -or $manifest -notmatch 'Microsoft.Windows.Common-Controls') { throw 'DPI or UAC manifest missing' }
} finally { [void][MsoResources]::FreeLibrary($module) }
Write-Output "RESOURCE_TEST_PASS $expected"
