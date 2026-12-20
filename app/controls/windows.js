const { spawn } = require("node:child_process");
const { win32: path } = require("node:path");
const { cleanName, focusData } = require("./map");

// Windows PowerShell ships with the .NET Framework UI Automation client. Keep
// it out of Electron's UI thread: a single provider call can block indefinitely.
// This entire command is constant. Only a PID, window token, point and (after
// verifying the response) a fixed acknowledgement travel over stdin.
// The separate Calculator mode accepts one arithmetic button and expected
// numeric display at a time. Neither interface accepts script or user text.
const script = String.raw`
$ErrorActionPreference = 'Stop'
$writer = [IO.StreamWriter]::new([Console]::OpenStandardOutput(), [Text.UTF8Encoding]::new($false))
$writer.AutoFlush = $true
# Use the installed .NET Framework's WPF assemblies directly. A name-only
# Add-Type can spend the entire input deadline searching for a module.
$wpf = [IO.Path]::Combine([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory(), 'WPF')
$references = foreach ($lib in 'WindowsBase', 'UIAutomationTypes', 'UIAutomationClient') {
  $file = [IO.Path]::Combine($wpf, $lib + '.dll')
  [void][Reflection.Assembly]::LoadFrom($file)
  $file
}
Import-Module -Name ([IO.Path]::Combine($PSHOME, 'Modules', 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Utility.psd1'))
Add-Type -ReferencedAssemblies $references -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Windows;
using System.Windows.Automation;

public sealed class ControlInfo {
  public string id, role, name;
  public double x, y, width, height;

  public bool Same(ControlInfo other) {
    return other != null && id == other.id && role == other.role && name == other.name &&
      x == other.x && y == other.y && width == other.width && height == other.height;
  }
}

public sealed class Place {
  public string id;
  public double x, y, width, height;

  public static Place From(Rect box) {
    return box.IsEmpty || box.Width < 1 || box.Height < 1 ? null :
      new Place { x = box.X, y = box.Y, width = box.Width, height = box.Height };
  }
}

public sealed class FocusInfo {
  public string window;
  public Place frame, field, visible;
}

public sealed class ActiveWindow {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr window, IntPtr after, string cls, string name);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int id);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
  static extern int GetPackageFamilyName(IntPtr process, ref uint size, StringBuilder family);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr window, out int pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr window);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out Edges edges, int size);
  struct Edges { public int left, top, right, bottom; }
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, int flags);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Pixel point);
  struct Pixel { public int x, y; }

  public string window;
  public List<ControlInfo> controls = new List<ControlInfo>();
  public bool pointerOnly;
  readonly IntPtr handle;
  readonly Pixel? anchor;
  readonly int owner, self;
  readonly AutomationElement root;
  readonly CacheRequest cache = new CacheRequest();
  readonly TreeWalker walker = TreeWalker.ControlViewWalker;
  readonly Stopwatch timer = Stopwatch.StartNew();
  int remaining = 512;
  AutomationElement target;

  static string Identity(AutomationElement element, string prefix) {
    int[] id = element.GetRuntimeId();
    if (id == null || id.Length == 0) throw new InvalidOperationException();
    using (var sha = SHA256.Create()) {
      var bytes = Encoding.UTF8.GetBytes(prefix + ":" + String.Join(".", id));
      return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
    }
  }

  public ActiveWindow(int self) : this(self, null) {}

  public ActiveWindow(int self, int x, int y) : this(self, new Pixel { x = x, y = y }) {}

  ActiveWindow(int self, Pixel? point) {
    this.self = self;
    // PER_MONITOR_AWARE_V2 keeps the native hit test in UIA physical pixels.
    if (SetThreadDpiAwarenessContext(new IntPtr(-4)) == IntPtr.Zero)
      throw new InvalidOperationException();
    anchor = point;
    handle = point.HasValue ? GetAncestor(WindowFromPoint(point.Value), 2) : GetForegroundWindow();
    GetWindowThreadProcessId(handle, out owner);
    if (self <= 0 || owner == self || owner <= 0 || !Active()) throw new InvalidOperationException();
    root = AutomationElement.FromHandle(handle);
    if (root.Current.ProcessId == self || root.Current.IsPassword || root.Current.IsOffscreen)
      throw new InvalidOperationException();
    using (var app = Process.GetProcessById(owner))
      window = Identity(root, owner + ":" + app.StartTime.Ticks + ":" + handle);
    cache.Add(AutomationElement.ControlTypeProperty);
    cache.Add(AutomationElement.ProcessIdProperty);
    cache.Add(AutomationElement.IsPasswordProperty);
    cache.Add(AutomationElement.IsOffscreenProperty);
    cache.Add(AutomationElement.IsEnabledProperty);
    cache.Add(AutomationElement.BoundingRectangleProperty);
  }

  public bool Active() {
    int pid;
    var front = GetForegroundWindow();
    bool visible = anchor.HasValue ?
      front != IntPtr.Zero && front != handle && GetAncestor(WindowFromPoint(anchor.Value), 2) == handle :
      front == handle;
    return handle != IntPtr.Zero && visible &&
      GetWindowThreadProcessId(handle, out pid) != 0 && pid == owner &&
      IsWindowVisible(handle) && IsWindowEnabled(handle) && !IsIconic(handle);
  }

  // Which control gets the keys. Only an opaque ID and a place. Its name, kind
  // and text are never asked for.
  public static FocusInfo Focus(int self) {
    var view = new ActiveWindow(self);
    var info = new FocusInfo {
      window = view.window, frame = Place.From(view.root.Current.BoundingRectangle)
    };
    // A maximized window's invisible resize borders can extend onto a
    // second display. DWM reports its visible frame in physical pixels.
    Edges edges;
    if (IsZoomed(view.handle) && DwmGetWindowAttribute(view.handle, 9, out edges, 16) == 0 &&
        edges.right > edges.left && edges.bottom > edges.top) {
      info.visible = Place.From(new Rect(edges.left, edges.top, edges.right-edges.left, edges.bottom-edges.top));
    }
    try {
      var element = AutomationElement.FocusedElement;
      if (element != null && element.Current.ProcessId != self && element.Current.HasKeyboardFocus &&
          !Automation.Compare(element, view.root)) {
        var field = Place.From(element.Current.BoundingRectangle);
        if (field != null) {
          field.id = Identity(element, view.window);
          info.field = field;
        }
      }
    } catch (Exception) {
      info.field = null;
    }
    return view.Active() ? info : null;
  }

  bool Allowed(AutomationElement element) {
    var info = element.Cached;
    var type = info.ControlType;
    return info.ProcessId > 0 && info.ProcessId != self && info.IsEnabled && !info.IsPassword && !info.IsOffscreen &&
      type != ControlType.Edit && type != ControlType.ComboBox && type != ControlType.Spinner &&
      type != ControlType.Window;
  }

  static string Role(ControlType type) {
    if (type == ControlType.Button) return "button";
    if (type == ControlType.Hyperlink) return "link";
    if (type == ControlType.CheckBox) return "checkbox";
    if (type == ControlType.TabItem) return "tab";
    if (type == ControlType.RadioButton) return "radio";
    if (type == ControlType.MenuItem) return "menuitem";
    return null;
  }

  AutomationElement Hit(int x, int y) {
    var hwnd = WindowFromPoint(new Pixel { x = x, y = y });
    if (hwnd == IntPtr.Zero || GetAncestor(hwnd, 2 /* GA_ROOT */) != handle) return null;
    var element = AutomationElement.FromPoint(new Point(x, y));
    // A button's caption or icon can be the deepest element at its center.
    for (int i = 0; i < 4 && element != null; i++) {
      var type = element.Current.ControlType;
      if (type != ControlType.Text && type != ControlType.Image) return element;
      element = walker.GetParent(element);
    }
    return null;
  }

  ControlInfo Read(AutomationElement element) {
    var info = element.Cached;
    string role = Role(info.ControlType);
    var box = info.BoundingRectangle;
    if (role == null || box.IsEmpty || box.Width < 1 || box.Height < 1) return null;
    int x = checked((int)Math.Floor(box.X + box.Width / 2));
    int y = checked((int)Math.Floor(box.Y + box.Height / 2));
    var hit = Hit(x, y);
    if (hit == null || !Automation.Compare(element, hit)) return null;
    if (role == "button" && (bool)element.GetCurrentPropertyValue(AutomationElement.IsTogglePatternAvailableProperty))
      role = "switch";
    // Never cache Name across the tree or inspect text/value patterns.
    string name = element.Current.Name;
    if (String.IsNullOrWhiteSpace(name) || name.Length > 96) return null;
    return new ControlInfo {
      id = Identity(element, info.ProcessId.ToString()), role = role, name = name,
      x = box.X, y = box.Y, width = box.Width, height = box.Height
    };
  }

  bool Done() {
    return remaining <= 0 || timer.ElapsedMilliseconds >= 600 || controls.Count >= 96;
  }

  public void Walk() { Visit(root, 0); }

  void Visit(AutomationElement parent, int depth) {
    if (depth >= 32 || Done()) return;
    var node = walker.GetFirstChild(parent, cache);
    while (node != null && !Done()) {
      remaining--;
      if (Allowed(node)) {
        var row = Read(node);
        if (row != null) controls.Add(row);
        Visit(node, depth + 1);
      }
      if (Done()) return;
      node = walker.GetNextSibling(node, cache);
    }
  }

  public void Probe(int x, int y, bool press) {
    var hit = Hit(x, y);
    if (hit == null) return;
    var node = hit.GetUpdatedCache(cache);
    var ancestor = node;
    for (int depth = 0; depth < 32 && ancestor != null; depth++) {
      if (!Allowed(ancestor)) return;
      ancestor = walker.GetParent(ancestor, cache);
      if (ancestor != null && Automation.Compare(ancestor, root)) {
        var row = Read(node);
        if (row == null) return;
        // Matching a physical point only needs identity and geometry. Some
        // Chromium buttons support a pointer but expose no InvokePattern.
        controls.Add(row);
        if (press && row.role == "button") {
          object pattern;
          pointerOnly = !node.TryGetCurrentPattern(InvokePattern.Pattern, out pattern);
          if (!pointerOnly) target = node;
        }
        return;
      }
    }
  }

  public bool Press() {
    object pattern;
    if (target == null || controls.Count != 1 || controls[0].role != "button" ||
        !target.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) return false;
    var current = target.GetUpdatedCache(cache);
    if (!Allowed(current) || !controls[0].Same(Read(current)) ||
        !current.Current.IsEnabled || !Active()) return false;
    ((InvokePattern)pattern).Invoke();
    return true;
  }

  // Only a blank Microsoft Calculator in the foreground on the selected
  // display. Never clear a pending calculation, alter its mode or type.
  int[] area;
  int calculatorOwner;
  IntPtr calculatorHandle;
  AutomationElement calculatorRoot;
  AutomationElement result;
  string expected = "0";
  bool OnScreen() {
    Edges box;
    int currentOwner;
    if(!Active() || GetAncestor(calculatorHandle,2)!=GetAncestor(handle,2) ||
       GetWindowThreadProcessId(calculatorHandle,out currentOwner)==0 ||
       currentOwner!=calculatorOwner) return false;
    if(DwmGetWindowAttribute(GetAncestor(handle, 2), 9, out box, 16)==0 &&
       box.right>box.left && box.bottom>box.top)
      return box.left>=area[0] && box.top>=area[1] &&
        box.right<=area[0]+area[2] && box.bottom<=area[1]+area[3];
    // UI Automation also reports physical pixels. Require full containment
    // even when the compositor can't return its visible frame.
    Rect rect=root.Current.BoundingRectangle;
    return !rect.IsEmpty && rect.Width>0 && rect.Height>0 &&
      rect.Left>=area[0] && rect.Top>=area[1] &&
      rect.Right<=area[0]+area[2] && rect.Bottom<=area[1]+area[3];
  }
  AutomationElement Find(string id) {
    return calculatorRoot.FindFirst(TreeScope.Descendants,
      new PropertyCondition(AutomationElement.AutomationIdProperty, id));
  }
  bool Shows(string digits) {
    var info=result.Current;
    if(info.IsOffscreen || info.IsPassword || info.ProcessId!=calculatorOwner) return false;
    // Display labels are localized. Accept only integers matching the
    // independently computed value, including any grouping separators.
    return System.Text.RegularExpressions.Regex.Replace(info.Name, @"[^0-9]", "")==digits;
  }
  public bool BeginCalculator(long targetHandle, int[] bounds) {
    calculatorHandle=FindWindowEx(handle,IntPtr.Zero,"Windows.UI.Core.CoreWindow",null);
    if(calculatorHandle==IntPtr.Zero) calculatorHandle=handle;
    if (calculatorHandle.ToInt64()!=targetHandle || bounds==null || bounds.Length!=4 ||
        GetWindowThreadProcessId(calculatorHandle,out calculatorOwner)==0) return false;
    area=bounds;
    if (!OnScreen()) return false;
    var process=OpenProcess(0x1000,false,calculatorOwner);
    if (process==IntPtr.Zero) return false;
    try {
      uint size=256;
      var name=new StringBuilder((int)size);
      if(GetPackageFamilyName(process,ref size,name)!=0 ||
         name.ToString()!="Microsoft.WindowsCalculator_8wekyb3d8bbwe") return false;
    } finally { CloseHandle(process); }
    calculatorRoot=AutomationElement.FromHandle(calculatorHandle);
    result=Find("CalculatorResults");
    var formula=Find("CalculatorExpression");
    // On localized builds an empty, collapsed formula still has a label.
    return result!=null && Shows("0") &&
      (formula==null || String.IsNullOrWhiteSpace(formula.Current.Name) ||
       (formula.Current.IsOffscreen &&
        !System.Text.RegularExpressions.Regex.IsMatch(formula.Current.Name, @"[\d+*/×÷−=()-]"))) && OnScreen();
  }
  public bool CalculatorStep(string button,string after) {
    if(!OnScreen() || !Shows(expected) ||
       !System.Text.RegularExpressions.Regex.IsMatch(after, @"^[0-9]{1,16}$")) return false;
    string id;
    switch(button) {
      case "+": id="plusButton";break;
      case "-": id="minusButton";break;
      case "*": id="multiplyButton";break;
      case "/": id="divideButton";break;
      case "=": id="equalButton";break;
      default:
        if(button.Length!=1 || button[0]<'0' || button[0]>'9') return false;
        id="num"+button+"Button";break;
    }
    var key=Find(id);
    object pattern;
    if(key==null || key.Current.ProcessId!=calculatorOwner ||
       key.Current.ControlType!=ControlType.Button || !key.Current.IsEnabled ||
       key.Current.IsPassword || key.Current.IsOffscreen ||
       !key.TryGetCurrentPattern(InvokePattern.Pattern,out pattern) ||
       !Shows(expected) || !OnScreen()) return false;
    ((InvokePattern)pattern).Invoke();
    expected=after;
    for(int i=0;i<35;i++) {
      System.Threading.Thread.Sleep(15);
      if(!OnScreen()) return false;
      if(Shows(expected)) return true;
    }
    return false;
  }
}
'@
$line = [Console]::ReadLine()
if ($null -eq $line) { exit 0 }
$request = ConvertFrom-Json -InputObject $line
if ($request.calculator) {
  $calculator = [ActiveWindow]::new($request.self)
  if (!$calculator.BeginCalculator([long]$request.calculator,[int[]]$request.area)) { exit 1 }
  for ($i=0; $i -lt 20; $i++) {
    $writer.WriteLine('next')
    $line=[Console]::ReadLine()
    if ($null -eq $line -or $line -cnotmatch '^([0-9+*/=-]) ([0-9]{1,16})$') { exit 1 }
    if (!$calculator.CalculatorStep($Matches[1],$Matches[2])) { exit 1 }
    if ($Matches[1] -eq '=') { $writer.WriteLine('done'); exit 0 }
  }
  exit 1
}
# Compiling takes a second, so this one stays and answers until stdin closes.
if ($request.follow) {
  while ($null -ne $line) {
    $request = ConvertFrom-Json -InputObject $line
    $focus = $null
    if ($request.self) { try { $focus = [ActiveWindow]::Focus($request.self) } catch {} }
    $writer.WriteLine((ConvertTo-Json -InputObject @{ id = $request.id; focus = $focus } -Depth 4 -Compress))
    $line = [Console]::ReadLine()
  }
  exit 0
}
# Starting took until here. From now on the app is being asked.
$writer.WriteLine('"ready"')
if ($request.at) {
  $view = [ActiveWindow]::new($request.self, $request.at.x, $request.at.y)
} else {
  $view = [ActiveWindow]::new($request.self)
}
if ($request.window) {
  if ($request.window -cne $view.window) { exit 1 }
  $view.Probe($request.x, $request.y, [bool]$request.press)
} else {
  $view.Walk()
}
if (!$view.Active()) { exit 1 }
$writer.WriteLine((ConvertTo-Json -InputObject $view -Depth 4 -Compress))
if ($request.press -and [Console]::ReadLine() -ceq 'invoke') {
  $writer.WriteLine($view.Press().ToString().ToLowerInvariant())
}
`;

const roles = new Set([
  "button",
  "link",
  "tab",
  "checkbox",
  "radio",
  "menuitem",
  "switch",
]);
const token = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function item(value) {
  if (!value) return null;
  const { id, name, role, x, y, width, height } = value;
  if (
    !token(id) ||
    !roles.has(role) ||
    !cleanName(name) ||
    ![x, y, width, height].every(
      (n) => Number.isFinite(n) && Math.abs(n) <= 1_000_000,
    ) ||
    width < 1 ||
    height < 1
  )
    return null;
  return { id, name, role, x, y, width, height };
}

function snapshotData(value) {
  if (
    !token(value?.window) ||
    !Array.isArray(value.controls) ||
    value.controls.length > 96
  )
    return null;
  const controls = value.controls.map(item).filter(Boolean);
  if (new Set(controls.map((c) => c.id)).size !== controls.length) return null;
  return { window: value.window, controls };
}

function sameTarget(reply, window, expected) {
  if (
    reply?.window !== window ||
    !Array.isArray(reply.controls) ||
    reply.controls.length !== 1
  )
    return false;
  const current = item(reply.controls[0]);
  return (
    current &&
    Object.keys(expected).every((key) => current[key] === expected[key])
  );
}

function openHelper(start) {
  const { SystemRoot = "C:\\Windows", TEMP, TMP } = process.env;
  const dir = path.join(SystemRoot, "System32", "WindowsPowerShell", "v1.0");
  return start(
    path.join(dir, "powershell.exe"),
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Mta", "-Command", script],
    {
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
      cwd: dir,
      env: {
        SystemRoot,
        WINDIR: SystemRoot,
        TEMP,
        TMP,
        // PowerShell and the .NET compiler need their normal per-user cache
        // directories. Keep provider keys and third-party module paths out.
        USERPROFILE: process.env.USERPROFILE,
        APPDATA: process.env.APPDATA,
        LOCALAPPDATA: process.env.LOCALAPPDATA,
        ProgramData: process.env.ProgramData,
        ProgramFiles: process.env.ProgramFiles,
        ComSpec: path.join(SystemRoot, "System32", "cmd.exe"),
        PATH: [path.join(SystemRoot, "System32"), SystemRoot, dir].join(";"),
        PSModulePath: path.join(dir, "Modules"),
      },
    },
  );
}

function createAdapter(
  start = process.platform === "win32" && spawn,
  { timeout = 1850 } = {},
) {
  function run(method, options) {
    const { window, control, signal, check } = options ?? {};
    const reading = method === "snapshot",
      press = method === "press";
    const failure = reading ? null : false;
    if (!start || signal?.aborted) return Promise.resolve(failure);
    const request = { self: process.pid };
    if (options?.at) {
      const { x, y } = options.at;
      if (
        ![x, y].every(
          (v) => Number.isSafeInteger(v) && Math.abs(v) <= 1_000_000,
        )
      )
        return Promise.resolve(failure);
      request.at = { x, y };
    }
    let expected;
    if (!reading) {
      expected = item(control);
      if (!token(window) || !expected || (press && expected.role !== "button"))
        return Promise.resolve(false);
      request.window = window;
      request.x = Math.floor(expected.x + expected.width / 2);
      request.y = Math.floor(expected.y + expected.height / 2);
      request.press = press;
    }

    return new Promise((resolve) => {
      let child,
        buffer = "",
        checking = false,
        confirmed = false,
        result,
        done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearTimeout(ready);
        signal?.removeEventListener("abort", cancel);
        if (child?.exitCode === null) child.kill();
        resolve(value);
      };
      const cancel = () => finish(failure);
      // Starting PowerShell takes about a second, and longer on a slow computer.
      // If it wasn't ready in time, that doesn't mean the control changed, so
      // the caller is told: "late" for a check, "unsent" for a press. That's
      // only said while nothing can have been pressed. Once it's ready, an app
      // that keeps it waiting is a different matter and counts as a no.
      const unknown = reading ? null : press ? "unsent" : "late";
      let ready, stuck;
      const late = () =>
        finish(confirmed || checking || stuck ? failure : unknown);
      const deadline = performance.now() + timeout;
      const timer = setTimeout(late, timeout);
      try {
        child = openHelper(start);
        signal?.addEventListener("abort", cancel, { once: true });
        child.once("error", late);
        child.stdin.once("error", cancel);
        child.stdout.once("error", cancel);
        child.once("close", (code) =>
          finish(
            code === 0 && result !== undefined && !buffer && !signal?.aborted
              ? result
              : failure,
          ),
        );
        child.stdout.setEncoding("utf8").on("data", async (chunk) => {
          if (done) return;
          buffer += chunk;
          if (checking || buffer.length > 96 * 1024 || result !== undefined)
            return cancel();
          if (!ready && /^"ready"\r?\n/.test(buffer)) {
            buffer = buffer.replace(/^"ready"\r?\n/, "");
            ready = setTimeout(() => (stuck = true), 600);
          }
          if (!buffer.includes("\n")) return;
          try {
            const reply = JSON.parse(buffer);
            buffer = "";
            if (reading) return (result = snapshotData(reply));
            if (confirmed) return (result = reply === true);
            if (signal?.aborted || !sameTarget(reply, window, expected))
              return cancel();
            if (!press) return (result = true);
            if (
              Object.hasOwn(reply, "pointerOnly") &&
              typeof reply.pointerOnly !== "boolean"
            )
              return cancel();

            // A user may take over while PowerShell or a provider starts.
            if (check) {
              checking = true;
              if ((await check()) === false) return cancel();
              checking = false;
            }
            if (done || signal?.aborted) return cancel();
            if (reply.pointerOnly) {
              // EOF without "invoke". Only a clean helper exit can report
              // this outcome. The guard still checks focus and pixels and
              // never uses the pointer for background or named activation.
              result = "unsent";
              child.stdin.end();
              return;
            }
            // Too little time left to hear how the press went. Nothing was
            // pressed yet, so say that instead.
            if (performance.now() >= deadline - 400) return finish(unknown);
            confirmed = true;
            child.stdin.end("invoke\n");
          } catch {
            cancel();
          }
        });
        const line = JSON.stringify(request) + "\n";
        if (press) child.stdin.write(line);
        else child.stdin.end(line);
      } catch {
        cancel();
      }
    });
  }
  return {
    snapshot: (options) => run("snapshot", options),
    matches: (options) => run("matches", options),
    press: (options) => run("press", options),
  };
}

// Only subtract narrow, contained resize borders reported by DWM.
function windowsFocus(focus) {
  const result = focusData(focus, token);
  const outer = result?.frame;
  if (!outer || !focus.visible) return result;
  const inner = focusData(
    { window: result.window, frame: focus.visible },
    token,
  ).frame;
  if (!inner) return result;
  const borders = [
    inner.x - outer.x,
    inner.y - outer.y,
    outer.x + outer.width - inner.x - inner.width,
    outer.y + outer.height - inner.y - inner.height,
  ];
  if (borders.every((n) => n >= 0 && n <= 32)) result.frame = inner;
  return result;
}
// One helper that stays ready between requests, because starting it takes about
// a second. It only looks when asked, and leaves after a while without work.
function createKeys(
  start = process.platform === "win32" && spawn,
  idle = 600_000,
) {
  let helper,
    count = 0,
    // How often it left without a single answer, such as where PowerShell isn't
    // allowed. Starting it again and again wouldn't help.
    failures = 0;
  function close(old = helper) {
    if (!old) return;
    if (helper === old) helper = undefined;
    clearTimeout(old.idle);
    for (const resolve of old.waiting.values()) resolve(null);
    old.waiting.clear();
    if (old.child.exitCode === null) old.child.kill();
  }
  function open() {
    if (helper) return helper;
    if (failures >= 3) throw Error("The keyboard helper doesn’t start.");
    const current = (helper = {
      child: openHelper(start),
      waiting: new Map(),
      buffer: "",
    });
    const gone = () => {
      if (helper === current && !current.ready) failures++;
      close(current);
    };
    current.gone = gone;
    const { child } = current;
    child.once("error", gone).once("close", gone);
    child.stdin.once("error", gone);
    child.stdout.once("error", gone);
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      current.buffer += chunk;
      const lines = current.buffer.split("\n");
      current.buffer = lines.pop();
      if (current.buffer.length > 4096) return gone();
      for (const line of lines)
        try {
          const { id, focus } = JSON.parse(line);
          current.ready = true;
          failures = 0;
          current.waiting.get(id)?.(windowsFocus(focus));
        } catch {
          return gone();
        }
    });
    child.unref?.();
    return current;
  }
  function ask(request, signal) {
    if (!start || signal?.aborted) return Promise.resolve(null);
    return new Promise((resolve) => {
      let current;
      try {
        current = open();
      } catch {
        helper = undefined;
        return resolve(null);
      }
      const id = ++count;
      // A helper that never answers is stuck, so it goes. The first answer can
      // take several seconds on a slow computer.
      const stuck = setTimeout(
        () => current.gone(),
        current.ready ? 5000 : 30_000,
      );
      stuck.unref();
      const abort = () => resolve(null);
      current.waiting.set(id, (value) => {
        clearTimeout(stuck);
        current.waiting.delete(id);
        signal?.removeEventListener("abort", abort);
        resolve(value);
      });
      signal?.addEventListener("abort", abort, { once: true });
      clearTimeout(current.idle);
      current.idle = setTimeout(() => close(current), idle);
      current.idle.unref();
      current.child.stdin.write(
        JSON.stringify({ ...request, follow: true, id }) + "\n",
      );
    });
  }
  const warm = () => void ask({});
  return {
    // Until it's ready, the answer is unknown. Waiting would only hold up the
    // request, and by then the picture is too old for the answer.
    async focus({ signal } = {}) {
      if (helper?.ready) return ask({ self: process.pid }, signal);
      if (!helper && !signal?.aborted) warm();
      return null;
    },
    warm,
    dispose: () => close(),
  };
}

function calculatorSteps(math) {
  if (!math?.inCalculator || !/^(?:0|[1-9]\d{0,15})$/.test(math.value)) return;
  const pair = /^(0|[1-9]\d{0,8})([+*/-])(0|[1-9]\d{0,8})$/.exec(
    math.expression,
  );
  if (!pair) return;
  const [, left, op, right] = pair;
  const enter = (number) =>
    Array.from(number, (digit, i) => digit + " " + number.slice(0, i + 1));
  return [...enter(left), op + " " + left, ...enter(right), "= " + math.value];
}

// Only the main process can request this, after an explicit local Calculator
// command. One acknowledgement per button. Nothing is retried on timeout.
function showInCalculator(
  math,
  { signal, target, bounds, check },
  start = spawn,
) {
  const steps = calculatorSteps(math);
  const area = [bounds?.x, bounds?.y, bounds?.width, bounds?.height];
  if (
    !steps ||
    !target ||
    !/^[1-9]\d{0,19}$/.test(String(target)) ||
    !area.every((n) => Number.isSafeInteger(n) && Math.abs(n) <= 1000000) ||
    area[2] <= 0 ||
    area[3] <= 0 ||
    signal.aborted ||
    !check()
  )
    return false;
  return new Promise((resolve) => {
    let child,
      buffer = "",
      finished = false;
    const timer = setTimeout(cancel, 8000);
    function finish(ok) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      if (child) {
        child.stdin.end();
        if (!ok) child.kill();
      }
      resolve(ok);
    }
    function cancel() {
      finish(false);
    }
    signal.addEventListener("abort", cancel, { once: true });
    try {
      child = openHelper(start);
      child.once("error", cancel).once("close", cancel);
      child.stdin.on("error", cancel);
      child.stdout
        .on("error", cancel)
        .setEncoding("utf8")
        .on("data", (chunk) => {
          if (finished) return;
          buffer += chunk;
          if (buffer.length > 12) return cancel();
          if (!buffer.endsWith("\n")) return;
          const reply = buffer.replace(/\r?\n$/, "");
          buffer = "";
          try {
            if (signal.aborted || !check()) return cancel();
            if (reply === "done" && !steps.length) return finish(true);
            if (reply !== "next" || !steps.length) return cancel();
            child.stdin.write(steps.shift() + "\n");
          } catch {
            cancel();
          }
        });
      child.stdin.write(
        JSON.stringify({
          self: process.pid,
          calculator: String(target),
          area,
        }) + "\n",
      );
    } catch {
      cancel();
    }
  });
}
module.exports = {
  createAdapter,
  createKeys,
  calculatorSteps,
  showInCalculator,
  ...createAdapter(),
};
