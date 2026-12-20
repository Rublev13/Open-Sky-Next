// An opt-in UI Automation probe. A non-activating WPF fixture reports a
// button but has no InvokePattern. The default probe sends no input.
// A disposable GitHub runner can opt into a single real click.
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
$window.ShowActivated = $env:FIXTURE_CLICK -eq '1'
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
if ($window.ShowActivated) {
  $button.Add_MouseLeftButtonUp({
    $button.Background = [Windows.Media.Brushes]::Green
    [Console]::WriteLine('clicked')
  })
}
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

async function exercisePointer(proc, lines, name, at) {
  const { Guard } = require("../app/controls/guard");
  const { platformAccess } = require("../app/controls/platform");
  const { setTimeout: wait } = require("node:timers/promises");
  const ffi = require("koffi"),
    u = ffi.load("user32.dll");
  const front = u.func("void *GetForegroundWindow()");
  const from = u.func("WindowFromPoint", "void *", [
    ffi.struct({ x: "int", y: "int" }),
  ]);
  const owner = u.func(
    "uint32_t GetWindowThreadProcessId(void *, _Out_ uint32_t *)",
  );
  const dc = u.func("void *GetDC(void *)");
  const release = u.func("int ReleaseDC(void *, void *)");
  const pixel = ffi
    .load("gdi32.dll")
    .func("uint32_t GetPixel(void *, int, int)");
  const metric = u.func("int GetSystemMetrics(int)");
  const driver = require("../app/native");
  const window = from(at);
  const events = [];
  lines.on("line", (line) => events.push(line));
  const check = () => {
    const pid = [0];
    assert.ok(
      proc.exitCode === null &&
        window &&
        owner(window, pid) &&
        pid[0] === proc.pid,
    );
    assert.equal(front(), window);
    assert.equal(from(at), window);
    assert.equal(events.length, 0);
    assert.ok(!driver.pressing());
  };
  // Sample only the background of this exact fixture, outside the label.
  const read = () => {
    check();
    const hdc = dc(null);
    assert.ok(hdc);
    try {
      return [-75, 0, 75]
        .map((dx) => {
          const x = at.x + dx,
            y = at.y - 27;
          assert.equal(from({ x, y }), window);
          const value = pixel(hdc, x, y);
          assert.notEqual(value, 0xffffffff);
          return value;
        })
        .join(",");
    } finally {
      release(null, hdc);
    }
  };
  const access = platformAccess();
  // A hosted VM has to compile the inline UIA helper on a cold desktop.
  // Give the probe a separate timing budget and verify the actual UIA
  // response. A timeout alone must never pass this test as "unsent".
  let pointerOnly = false;
  access.limit = 6500;
  access.adapter = createAdapter(
    (...args) => {
      const child = spawn(...args);
      let response = "";
      child.stdout.on("data", (chunk) => {
        response += chunk;
        if (/"pointerOnly"\s*:\s*true\b/.test(response)) pointerOnly = true;
      });
      return child;
    },
    { timeout: 6000 },
  );
  const guard = new Guard({
    access,
    bounds: () => ({ x: 0, y: 0, width: metric(0), height: metric(1) }),
    read,
    approve: ({ item }) => item?.name === name && "click",
    patchMatches: (a, b) => a === b,
  });
  try {
    check();
    access.warm();
    const start = Date.now();
    let focused;
    while (!focused && Date.now() - start < 10000) {
      check();
      await wait(100);
      focused = await access.focus();
    }
    assert.ok(focused?.window, "Waiting for the WPF keyboard focus failed");
    console.log("Cold keyboard helper ready in", Date.now() - start, "ms");
    await guard.observe(read(), true);
    const item = (await guard.observation.map).find(
      (i) => i.name === name && i.role === "button",
    );
    assert.ok(item, "Expected our one foreground button");
    assert.equal(item.target.window, focused.window);
    assert.equal(pointerOnly, false);
    const { x, y, width, height } = item.target.control;
    assert.ok(
      Math.abs(at.x - x - width / 2) <= 2 &&
        Math.abs(at.y - y - height / 2) <= 2,
    );
    const step = { action: "click", x: item.x, y: item.y, effect: "none" };
    const before = await guard.before(step, check);
    assert.equal(before.unanswered, true);
    assert.equal(pointerOnly, true, "Missing the explicit pointer-only reply");
    assert.equal(before.target.control.name, name);
    await guard.recheck(before, step);
    check();
    driver.move(at);
    await wait(20);
    check();
    driver.click(at, "left", 1);
    for (let i = 0; i < 60 && !events.length; i++) await wait(25);
    await wait(250);
    assert.deepEqual(events, ["clicked"]);
    console.log(
      "The foreground WPF button without InvokePattern received exactly one guarded pointer click.",
    );
  } finally {
    guard.reset();
    // The app normally reuses the focus helper for ten minutes. This
    // one-shot fixture is done, so release its stdio handles immediately.
    access.keys.adapter.dispose();
  }
}

async function main() {
  if (process.platform !== "win32") throw Error("Run on Windows.");
  const click = process.argv.includes("--hosted-click");
  if (
    click &&
    !(
      process.env.GITHUB_ACTIONS === "true" &&
      process.env.RUNNER_ENVIRONMENT === "github-hosted" &&
      process.env.GITHUB_REPOSITORY === "Rublev13/Open-Sky-Next" &&
      process.env.GITHUB_EVENT_NAME === "workflow_dispatch"
    )
  )
    throw Error(
      "Pointer mode is restricted to a manually requested GitHub-hosted desktop.",
    );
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
      env: {
        ...process.env,
        FIXTURE_NAME: name,
        FIXTURE_CLICK: click ? "1" : "0",
      },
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
    if (click) return await exercisePointer(proc, lines, name, at);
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
