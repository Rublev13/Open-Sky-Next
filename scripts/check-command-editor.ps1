# Exercise the packaged command editor with Windows UI Automation. Use only a
# disposable profile and a window from this process, without any global keys.
param([Parameter(Mandatory)][string]$Root, [switch]$Practice)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$exe = Join-Path (Resolve-Path -LiteralPath $Root).Path 'Open Sky Next.exe'
if (Get-Process 'Open Sky Next' -ErrorAction SilentlyContinue | Where-Object Path -eq $exe) {
  throw 'Use an unused copy of the package.'
}
$profileDir = Join-Path ([IO.Path]::GetTempPath()) ('osn-commands-' + [guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $profileDir | Out-Null
$prefs = Join-Path $profileDir 'preferences.json'
$config = @{
  voice = $false
  localVoice = $true
  autoListen = $false
  automaticUpdates = $false
  onboarded = !$Practice
  shortcut = 'Control+Alt+Shift+F11'
  provider = 'here'
  reviewMode = 'all'
  asksLess = $true
}
$arguments = "--user-data-dir=""$profileDir"" --force-renderer-accessibility"
if ($Practice) { $config.setupStep = 'practice' } else { $arguments += ' --settings' }
[IO.File]::WriteAllText($prefs, ($config | ConvertTo-Json))
$proc = Start-Process -FilePath $exe -WorkingDirectory $Root -ArgumentList $arguments -WindowStyle Hidden -PassThru
$russian = @{
  'Commands' = 'Команды'
  'Search commands and phrases' = 'Поиск команд и фраз'
  'Close Google Chrome' = 'Закрой Google Chrome'
  'My phrases' = 'Мои фразы'
  'Save' = 'Сохранить'
  'Skip' = 'Пропустить'
  'Turn on dark mode' = 'Включи тёмную тему'
  'How do I make text bigger?' = 'Как увеличить текст?'
  'Put my screenshots in a folder' = 'Собери мои скриншоты в папку'
}
function Find-CommandControl([string]$Label, [string]$Role) {
  $pidQuery = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$proc.Id)
  $roleQuery = if ($Role -eq 'Instruction') {
    [Windows.Automation.Condition]::TrueCondition
  } else {
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::$Role)
  }
  for ($attempt=0; $attempt -lt 60; $attempt++) {
    Start-Sleep -Milliseconds 250
    if ($proc.HasExited) { throw 'Application closed unexpectedly.' }
    $windows = [Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children, $pidQuery)
    foreach ($window in $windows) {
      if ($window.Current.ProcessId -ne $proc.Id) { throw 'Window owner changed.' }
      $controls = $window.FindAll([Windows.Automation.TreeScope]::Descendants, $roleQuery)
      foreach ($control in $controls) {
        $name = $control.Current.Name
        foreach ($expected in @($Label, $russian[$Label])) {
          if ($Role -eq 'Instruction' -and $name -and $name.Contains($expected) -and $control.Current.IsKeyboardFocusable) { return $control }
          if (($name -eq $expected -or $name.StartsWith($expected + ' ')) -and $control.Current.IsEnabled) { return $control }
        }
      }
    }
  }
  throw "Missing $Role $Label"
}
function Invoke-CommandButton([string]$Label) {
  $button = Find-CommandControl $Label Button
  $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
  Write-Output "Invoked $Label"
}
function Set-CommandField([string]$Label, [string]$Text) {
  $field = Find-CommandControl $Label Edit
  $value = $field.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  if ($value.Current.IsReadOnly) { throw "Read-only $Label" }
  $value.SetValue($Text)
  Write-Output "Edited $Label"
}
try {
  if ($Practice) {
    foreach ($instruction in @('Turn on dark mode', 'How do I make text bigger?', 'Put my screenshots in a folder')) {
      $heading = Find-CommandControl $instruction Instruction
      $skip = Find-CommandControl 'Skip' Button
      if (!$heading.Current.IsKeyboardFocusable -or !$skip.Current.IsKeyboardFocusable -or $skip.Current.IsOffscreen) {
        throw 'Practice instructions or Skip cannot be reached with the keyboard.'
      }
      $skip.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    }
    for ($i=0; $i -lt 40; $i++) {
      Start-Sleep -Milliseconds 250
      if ((Get-Content -LiteralPath $prefs -Encoding utf8 -Raw | ConvertFrom-Json).setupStep -eq 'ready') {
        Write-Output 'All three instructions and Skip buttons were accessible. Practice finished without a desktop request.'
        return
      }
    }
    throw 'The practice step did not finish.'
  }
  Invoke-CommandButton 'Commands'
  Set-CommandField 'Search commands and phrases' 'chrome'
  Invoke-CommandButton 'Close Google Chrome'
  Set-CommandField 'My phrases' 'Закончи просмотр'
  Invoke-CommandButton 'Save'
  $null = Find-CommandControl 'Close Google Chrome' Button
  $stored = (Get-Content -LiteralPath $prefs -Encoding utf8 -Raw | ConvertFrom-Json).commandPhrases
  if ($stored.'close.chrome'.Count -ne 1 -or $stored.'close.chrome'[0] -cne 'Закончи просмотр') {
    throw 'The packaged app did not save the requested command phrase.'
  }
  Invoke-CommandButton 'Close Google Chrome'
  $field = Find-CommandControl 'My phrases' Edit
  if ($field.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value -cne 'Закончи просмотр') {
    throw 'The saved phrase was not restored.'
  }
  Set-CommandField 'My phrases' ''
  Invoke-CommandButton 'Save'
  $null = Find-CommandControl 'Close Google Chrome' Button
  if ((Get-Content -LiteralPath $prefs -Encoding utf8 -Raw | ConvertFrom-Json).commandPhrases.'close.chrome') {
    throw 'The command phrase was not cleared.'
  }
  Write-Output 'Verified accessible search, save, reopen and removal of a Chrome phrase.'
} finally {
  if (!$proc.HasExited) {
    $null = $proc.CloseMainWindow()
    if (!$proc.WaitForExit(6000) -and $proc.Path -eq $exe) {
      # Only the disposable process launched by this test can be closed here.
      $proc.Kill()
      $null = $proc.WaitForExit(5000)
    }
  }
}
