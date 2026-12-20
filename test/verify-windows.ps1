# The release job checks real signatures. This fixture uses text files.
$ErrorActionPreference = "Stop"
$verify = Join-Path $PSScriptRoot '../scripts/verify-windows.ps1'
$fixture = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
$publisher='Open Sky Next Fixture'
$native = 'resources\app.asar.unpacked\node_modules\@koromix\koffi-win32-x64\win32_x64\koffi.node'
$koffi = Join-Path $fixture $native
$speech = 'resources\whisper\whisper-server.exe'

function Get-AuthenticodeSignature([string]$LiteralPath) {
  $kind = Get-Content -LiteralPath $LiteralPath
  $signer = [pscustomobject]@{ Subject = "Open Sky Next Fixture" }
  if ($kind -eq 'Vendor') { $signer.Subject = "Microsoft Corporation" }
  $signer | Add-Member ScriptMethod GetNameInfo { $this.Subject }
  [pscustomobject]@{
    SignerCertificate = $signer
    TimeStamperCertificate = if ($kind -ne 'Untimed') { $signer }
    Status = if ($kind -eq 'Unsigned') { 'NotSigned' } else { 'Valid' }
    StatusMessage = $kind
  }
}

function Expect-Failure([string]$Pattern) {
  try {
    & $verify -Path $fixture -Publisher $publisher
  } catch {
    if ($_.Exception.Message -notmatch $Pattern) { throw }
    return
  }
  throw "Verification unexpectedly passed for $Pattern"
}

try {
  [IO.Directory]::CreateDirectory((Split-Path $koffi)) | Out-Null
  [IO.Directory]::CreateDirectory((Join-Path $fixture (Split-Path $speech))) | Out-Null
  [IO.Directory]::CreateDirectory((Join-Path $fixture 'resources\llama')) | Out-Null
  [IO.Directory]::CreateDirectory((Join-Path $fixture 'resources\gigaam')) | Out-Null
  foreach ($name in 'Open Sky Next.exe', 'dxcompiler.dll', 'ffmpeg.dll', 'Open Sky Next_wer.dll',
                     'vk_swiftshader.dll', 'vulkan-1.dll', $speech,
                     'resources\whisper\whisper-server-compat.exe',
                     'resources\llama\llama-server.exe', 'resources\gigaam\gigaam.exe', $native) {
    Set-Content -LiteralPath (Join-Path $fixture $name) -Value 'Valid'
  }
  Set-Content -LiteralPath (Join-Path $fixture 'd3dcompiler_47.dll') -Value 'Vendor'
  & $verify -Path $fixture -Publisher $publisher
  & $verify -Path (Join-Path $fixture 'Open Sky Next.exe') -Publisher $publisher
  $nested = Join-Path $fixture 'resources\d3dcompiler_47.dll'
  Set-Content -LiteralPath $nested -Value 'Vendor'
  Expect-Failure 'Open Sky Next Fixture.*d3dcompiler_47'
  Remove-Item -LiteralPath $nested
  foreach ($kind in 'Unsigned', 'Untimed', 'Vendor') {
    Set-Content -LiteralPath $koffi -Value $kind
    Expect-Failure 'Open Sky Next Fixture.*koffi.node'
  }
  Set-Content -LiteralPath $koffi -Value 'Valid'
  Remove-Item -LiteralPath (Join-Path $fixture $speech)
  Expect-Failure 'Missing Windows components.*whisper-server.exe'
  Set-Content -LiteralPath (Join-Path $fixture $speech) -Value 'Valid'
  $gigaam = Join-Path $fixture 'resources\gigaam\gigaam.exe'
  Remove-Item -LiteralPath $gigaam
  Expect-Failure 'Missing Windows components.*gigaam.exe'
  Set-Content -LiteralPath $gigaam -Value 'Valid'
  Remove-Item -LiteralPath $koffi
  Expect-Failure 'Missing Windows components.*koffi.node'
} finally {
  if (Test-Path -LiteralPath $fixture) {
    $target = (Resolve-Path -LiteralPath $fixture).ProviderPath
    $temp = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).ProviderPath.TrimEnd('\')
    if ((Split-Path $target -Parent) -ne $temp -or (Split-Path $target -Leaf) -notmatch '^[a-f0-9-]{36}$') { throw 'Unexpected fixture path' }
    Remove-Item -LiteralPath $target -Recurse -Force
  }
}
