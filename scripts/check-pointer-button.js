// An opt-in UI Automation probe. A non-activating WPF fixture reports a
// button but has no InvokePattern. Never send keyboard or mouse events.
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { createInterface } = require("node:readline");
const { once } = require("node:events");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const { createAdapter } = require("../app/controls/windows");

const fixture = String.raw`
$ErrorActionPreference = 'Stop'
$wpf = [IO.Path]::Combine([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory(), 'WPF')
$references = foreach ($lib in 'WindowsBase', 'UIAutomationTypes', 'PresentationCore', 'PresentationFramework') {
  $file = [IO.Path]::Combine($wpf, $lib + '.dll')
  [void][Reflection.Assembly]::LoadFrom($file)
  $file
}
Add-Type -AssemblyName System.Xaml
$references += [System.Xaml.XamlReader].Assembly.Location
Add-Type -ReferencedAssemblies $references -WarningAction SilentlyContinue -TypeDefinition @'
using System.Windows;
using System.Windows.Controls;
using System.Windows.Automation;
using System.Windows.Automation.Peers;
public class PointerButton : Border {
  protected override AutomationPeer OnCreateAutomationPeer() {
    return new PointerPeer(this);
  }
  class PointerPeer : FrameworkElementAutomationPeer {
    public PointerPeer(PointerButton owner) : base(owner) {}
    protected override AutomationControlType GetAutomationControlTypeCore() {
      return AutomationControlType.Button;
    }
    protected override string GetClassNameCore() { return "PointerButton"; }
    protected override string GetNameCore() { return AutomationProperties.GetName(Owner); }
    public override object GetPattern(PatternInterface kind) { return null; }
  }
}
'@
$window = [Windows.Window]::new()
$window.Title = 'Open Sky Next test'
$window.Width = 292
$window.Height = 90
$window.WindowStartupLocation = 'CenterScreen'
$window.WindowStyle = 'None'
$window.ResizeMode = 'NoResize'
$window.ShowInTaskbar = $false
$window.ShowActivated = $false
$window.Topmost = $true
$button = [PointerButton]::new()
$button.Background = [Windows.Media.Brushes]::MidnightBlue
$button.Focusable = $true
[Windows.Automation.AutomationProperties]::SetName($button, $env:FIXTURE_NAME)
$caption = [Windows.Controls.TextBlock]::new()
$caption.Text = 'Open Sky Next · UI Automation'
$caption.HorizontalAlignment = 'Center'
$caption.VerticalAlignment = 'Center'
$caption.IsHitTestVisible = $false
$caption.Foreground = [Windows.Media.Brushes]::White
$button.Child = $caption
$window.Content = $button
$window.Add_ContentRendered({
  $pt = $button.PointToScreen([Windows.Point]::new(146,45))
  [Console]::WriteLine(('{0} {1}' -f [int]$pt.X,[int]$pt.Y))
})
$timer = [Windows.Threading.DispatcherTimer]::new()
$timer.Interval = [TimeSpan]::FromSeconds(35)
$timer.Add_Tick({$window.Close()})
$window.Add_Closed({[Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown()})
$timer.Start()
$window.Show()
[Windows.Threading.Dispatcher]::Run()
`;

async function main() {
  if (process.platform !== "win32") throw Error("Run on Windows.");
  const name = "Test " + randomBytes(6).toString("hex").replace(/\d/g, "x");
  const file = join(
    process.env.SystemRoot,
    "System32/WindowsPowerShell/v1.0/powershell.exe",
  );
  const proc = spawn(
    file,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-Command", fixture],
    {
      windowsHide: true,
      stdio: ["ignore", "pipe", "inherit"],
      env: { ...process.env, FIXTURE_NAME: name },
    },
  );
  const lines = createInterface({ input: proc.stdout });
  try {
    const [point] = await Promise.race([
      once(lines, "line", { signal: AbortSignal.timeout(15000) }),
      once(proc, "exit").then(() => {
        throw Error("Fixture closed");
      }),
    ]);
    assert.match(point, /^-?\d+ -?\d+$/);
    const [x, y] = point.split(" ").map(Number);
    const at = { x, y };
    const adapter = createAdapter(spawn, { timeout: 5000 });
    const result = await adapter.snapshot({ at });
    const button = result?.controls.find(
      (c) => c.name === name && c.role === "button",
    );
    assert.ok(button, "No button at the test point");
    const target = { window: result.window, control: button, at };
    assert.equal(await adapter.matches(target), true);
    let checked = false;
    assert.equal(
      await adapter.press({ ...target, check: () => (checked = true) }),
      "unsent",
    );
    assert.ok(checked);
    assert.equal(
      await adapter.matches({
        ...target,
        control: { ...button, name: "Changed" },
      }),
      false,
    );
    console.log(
      "The WPF button matched without InvokePattern. No invocation or pointer event was sent.",
    );
  } finally {
    lines.close();
    if (proc.exitCode === null) proc.kill();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
