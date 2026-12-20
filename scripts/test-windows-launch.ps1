# Use an isolated profile on a clean release runner.
param([Parameter(Mandatory)][string]$Root)
$ErrorActionPreference = 'Stop'
$exe = Join-Path $Root 'Open Sky Next.exe'
$expected = Join-Path $Root 'resources\app.asar.unpacked\node_modules\@koromix\koffi-win32-x64\win32_x64\koffi.node'
if (Get-Process -Name 'Open Sky Next' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }) {
  throw 'This copy of Open Sky Next is already running.'
}

$profileDir = Join-Path $env:RUNNER_TEMP ([guid]::NewGuid().ToString())
$started = Get-Date
$proc = Start-Process -FilePath $exe -ArgumentList "--user-data-dir=""$profileDir""" -WindowStyle Hidden -PassThru
try {
  # An Electron startup error can leave a process sitting in a modal dialog.
  # Require the native module from this package, not just a live process.
  $loaded = $false
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 1
    $proc.Refresh()
    if ($proc.HasExited) { throw "Open Sky Next exited on launch ($($proc.ExitCode))" }
    if ($expected -in @($proc.Modules | ForEach-Object { $_.FileName })) {
      $loaded = $true
      break
    }
  }
  if (!$loaded) { throw "Open Sky Next did not load $expected" }
  Start-Sleep -Seconds 3
  if ($proc.HasExited) { throw "Open Sky Next exited after loading Koffi" }
  Write-Host "Open Sky Next launched and loaded $expected"
  $blocks = Get-WinEvent -FilterHashtable @{
    LogName = 'Microsoft-Windows-CodeIntegrity/Operational'
    Id = 3077
    StartTime = $started
  } -ErrorAction SilentlyContinue | Where-Object { $_.Message -match 'Open Sky Next|koffi\.node|dxcompiler\.dll|gigaam\.exe' }
  if ($blocks) { throw 'Code Integrity blocked an Open Sky Next component during launch.' }
} finally {
  if (!$proc.HasExited) { $proc.Kill($true) }
  $proc.WaitForExit(10000) | Out-Null
}
