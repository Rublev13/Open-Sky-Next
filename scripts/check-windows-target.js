// Opt-in Windows test. A non-activating fixture owns the only button
// we can invoke. No keyboard events, global clicks or desktop images.
const { app, screen, nativeImage } = require("electron");
const { spawn } = require("node:child_process");
const { join } = require("node:path");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const { screenPoint } = require("../app/share");
const { platformAccess } = require("../app/controls/platform");
const { controlMap, hit } = require("../app/controls/map");
if (process.platform !== "win32")
  throw Error("Run this test on a Windows desktop.");
app.setPath("userData", mkdtempSync(join(tmpdir(), "sky-target-")));

const fixture = String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Windows.Forms;
using System.Runtime.InteropServices;
public class TargetTest: Form {
  protected override bool ShowWithoutActivation {get{return true;}}
  protected override CreateParams CreateParams {
    get {var options = base.CreateParams; options.ExStyle |= 0x08000000; return options;}
  }
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr handle,int state);
}
'@
if([TargetTest]::SetThreadDpiAwarenessContext([IntPtr](-4)) -eq [IntPtr]::Zero){throw 'DPI awareness'}
if($env:TARGET_STATE -eq "1"){
  $form=[Windows.Forms.Form]::new()
  $form.Text="Open Sky Next - window test"
}else{
  $form=[TargetTest]::new()
  $form.FormBorderStyle='None'
  $form.ShowInTaskbar=$false
}
$form.TopMost=$true
$form.AutoScaleMode='None'
$form.StartPosition='Manual'
$form.Bounds=[Drawing.Rectangle]::new(([int]$env:TARGET_X-140),([int]$env:TARGET_Y-49),280,98)
$button=[Windows.Forms.Button]::new()
$button.Text=$env:TARGET_NAME
$button.Dock='Fill'
if($env:TARGET_MODEL -eq '1'){
  $left=[int]$env:TARGET_INNER_X
  $top=[int]$env:TARGET_INNER_Y
  $form.Bounds=[Drawing.Rectangle]::new(([int]$env:TARGET_X-$left),([int]$env:TARGET_Y-$top),800,480)
  $form.BackColor=[Drawing.Color]::White
  $button.Dock='None'
  $button.Bounds=[Drawing.Rectangle]::new(($left-150),($top-90),300,180)
  $button.AccessibleName=$env:TARGET_NAME
  $button.Text=''
  $button.FlatStyle='Flat'
  $button.FlatAppearance.BorderSize=0
  $button.BackColor=[Drawing.Color]::FromArgb(12,48,250)
}
$form.Controls.Add($button)
# Render our form only. Never read pixels from the desktop, even if another
# window covers the test button while the model is thinking.
function Write-FixtureImage {
  if($env:TARGET_MODEL -ne '1'){return}
  $bmp=[Drawing.Bitmap]::new(800,480)
  $bytes=[IO.MemoryStream]::new()
  try{
    $form.DrawToBitmap($bmp,$form.ClientRectangle)
    $bmp.Save($bytes,[Drawing.Imaging.ImageFormat]::Png)
    [Console]::WriteLine('png '+[Convert]::ToBase64String($bytes.ToArray()))
  }finally{$bytes.Dispose();$bmp.Dispose()}
}
$timer=[Windows.Forms.Timer]::new()
$timer.Interval=12000
if($env:TARGET_MODEL -eq '1'){$timer.Interval=125000}
$timer.add_Tick({$form.Close()})
$form.add_Shown({
  $timer.Start()
  if($env:TARGET_STATE -eq "1"){
    # Keep the PowerShell host hidden. Only show the controlled test frame.
    [void][TargetTest]::ShowWindow($form.Handle,4)
    [Console]::WriteLine($form.Handle.ToInt64())
  }
  else{
    [void][TargetTest]::ShowWindow($form.Handle,4)
    Write-FixtureImage
    [Console]::WriteLine("ready")
  }
})
$button.add_Click({
  if($env:TARGET_MODEL -eq '1'){
    $button.BackColor=[Drawing.Color]::FromArgb(12,180,28)
    $form.Refresh()
    Write-FixtureImage
  }
  $button.Enabled=$false
  [Console]::WriteLine("clicked")
  $timer.Interval=500
})
[Windows.Forms.Application]::Run($form)
$timer.Dispose()
$form.Dispose()
`;

// Place the test window at its actual monitor coordinates on an artificial
// desktop. Only our own WinForms pixels are copied. Approximate the same
// 1440-pixel JPEG as the live capture path, including any fractional DPI.
function syntheticDesktop(pixels, { width, height }, left, top) {
  assert.ok(width * height <= 33554432, "Oversized synthetic display.");
  assert.ok(
    left >= 0 && top >= 0 && left + 800 <= width && top + 480 <= height,
    "The fixture has to fit entirely on the selected monitor.",
  );
  const buffer = Buffer.alloc(width * height * 4);
  buffer.fill(Buffer.from([204, 202, 200, 255]));
  for (let y = 0; y < 480; y++)
    pixels.copy(
      buffer,
      ((top + y) * width + left) * 4,
      y * 3200,
      (y + 1) * 3200,
    );
  const ratio = Math.min(1, 1440 / Math.max(width, height));
  const jpeg = nativeImage
    .createFromBitmap(buffer, { width, height })
    .resize({
      width: Math.round(width * ratio),
      height: Math.round(height * ratio),
      quality: "best",
    })
    .toJPEG(78);
  const photo = nativeImage.createFromBuffer(jpeg);
  assert.deepEqual(photo.getSize(), {
    width: Math.round(width * ratio),
    height: Math.round(height * ratio),
  });
  return "data:image/jpeg;base64," + jpeg.toString("base64");
}
async function check(display, index, state = false, infer = null) {
  const adapter = platformAccess();
  const full = !!infer && process.argv.includes("--desktop");
  const native = screen.dipToScreenRect(null, display.bounds);
  const desired = screenPoint(display.bounds, {
    x: full
      ? process.argv.includes("--second")
        ? 640
        : 724
      : index % 2
        ? 637
        : 363,
    y: full
      ? process.argv.includes("--second")
        ? 641
        : 347
      : index % 2
        ? 583
        : 417,
  });
  const at = screen.dipToScreenPoint(desired);
  const shifted = process.argv.includes("--offset");
  const cx = shifted ? 560 : 400,
    cy = shifted ? 144 : 240;
  const name =
    "OSN test " +
    [...randomBytes(16)]
      .map((b) => String.fromCharCode(65 + (b % 26)))
      .join("");
  const system = process.env.SystemRoot;
  const dir = join(system, "System32", "WindowsPowerShell", "v1.0");
  const env = {
    PATH: [dir, system, join(system, "System32")].join(";"),
    PSModulePath: join(dir, "Modules"),
    TARGET_X: String(at.x),
    TARGET_Y: String(at.y),
    TARGET_INNER_X: String(cx),
    TARGET_INNER_Y: String(cy),
    TARGET_NAME: name,
    TARGET_STATE: state ? "1" : "0",
    TARGET_MODEL: infer ? "1" : "0",
  };
  for (const key of [
    "SystemRoot",
    "WINDIR",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "ProgramData",
    "ProgramFiles",
    "ComSpec",
  ])
    env[key] = process.env[key];
  const child = spawn(
    join(dir, "powershell.exe"),
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-Command", fixture],
    {
      shell: false,
      windowsHide: true,
      cwd: dir,
      env,
      stdio: ["ignore", "pipe", "inherit"],
      timeout: infer ? 135000 : 18000,
    },
  );
  const events = [];
  const pictures = [];
  const closed = once(child, "close");
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (infer && line.startsWith("png ") && line.length < 64000)
      pictures.push(Buffer.from(line.slice(4), "base64"));
    else events.push(line.slice(0, 40));
  });
  // Check ownership before even enumerating UIA. Probe both the intended point
  // and its round trip through the normalized control coordinates.
  const ffi = require("koffi");
  const lib = ffi.load("user32.dll");
  const point = ffi.struct({ x: "int", y: "int" });
  const from = lib.func("WindowFromPoint", "void *", [point]);
  const owner = lib.func(
    "unsigned int GetWindowThreadProcessId(void *, void *)",
  );
  const front = lib.func("void *GetForegroundWindow()");
  const foreground = () => {
    const out = Buffer.alloc(4);
    owner(front(), out);
    return out.readUInt32LE(0) === child.pid;
  };
  const ours = (where) => {
    const out = Buffer.alloc(4);
    if (child.exitCode !== null || events.length !== 1) return false;
    owner(from(where), out);
    return out.readUInt32LE(0) === child.pid;
  };
  try {
    const start = Date.now();
    while (
      !events.length &&
      child.exitCode === null &&
      Date.now() - start < 6000
    )
      await wait(30);
    if (state) {
      assert.match(events[0], /^\d+$/);
      const handle = BigInt(events[0]);
      const os = require("../app/windows-state").native();
      const {
        WindowCommands,
        windowCommand,
      } = require("../app/window-command");
      const ourWindow = () =>
        child.exitCode === null && os.snapshot(handle)?.pid === child.pid;
      const onDisplay = os.display(native);
      assert.ok(onDisplay);
      const changes = [];
      const controller = new WindowCommands(() => ({
        ...os,
        // The only selectable handle belongs to the test process.
        foreground: () => handle,
        windows: () => [],
        show(target, action) {
          assert.equal(target, handle);
          assert.ok(ourWindow());
          changes.push(action);
          return os.show(target, action);
        },
      }));
      await wait(300);
      if (!ourWindow()) {
        const pid = Buffer.alloc(4);
        owner(handle, pid);
        const style = lib.func("int32_t GetWindowLongW(void *,int)");
        console.log("Fixture properties", {
          matchesPid: pid.readUInt32LE() === child.pid,
          visible: lib.func("int IsWindowVisible(void *)")(handle),
          enabled: lib.func("int IsWindowEnabled(void *)")(handle),
          style: (style(handle, -16) >>> 0).toString(16),
          extra: (style(handle, -20) >>> 0).toString(16),
          owned: !!lib.func("void *GetWindow(void *,uint32_t)")(handle, 4),
          root: !!os.snapshot(handle),
        });
      }
      assert.ok(ourWindow());
      assert.equal(os.snapshot(handle).display, onDisplay);
      for (const [phrase, expected] of [
        ["Сверни окно", "minimized"],
        ["Разверни окно", "maximized"],
        ["Восстанови размер окна", "normal"],
      ]) {
        const command = windowCommand(phrase);
        const status = await controller.change(command, {
          signal: AbortSignal.timeout(3000),
          bounds: native,
          safe: ourWindow,
        });
        assert.equal(status, command.action);
        await wait(330);
        const observed = os.snapshot(handle);
        assert.equal(observed.display, onDisplay);
        assert.equal(observed.state, expected);
      }
      assert.deepEqual(changes, ["minimize", "maximize", "restore"]);
      console.log(
        "Verified native window states",
        native.width + "x" + native.height,
        display.scaleFactor * 100 + "%",
        changes.join(", "),
      );
      // Only close the new fixture by its verified HWND.
      assert.ok(ourWindow());
      assert.ok(
        lib.func("int PostMessageW(void *,uint32_t,uintptr_t,intptr_t)")(
          handle,
          16,
          0,
          0,
        ),
      );
      assert.equal((await closed)[0], 0);
      return;
    }
    assert.deepEqual(events, ["ready"]);
    await wait(180);
    assert.ok(ours(at), "The test window is not on top at the intended point.");
    const useFront = foreground();
    const anchor = useFront ? {} : { at };
    const started = Date.now();
    const snapshot = await adapter.run("snapshot", anchor);
    console.log(
      "Test window",
      useFront ? "foreground" : "background",
      "snapshot took",
      Date.now() - started,
      "ms",
    );
    assert.ok(snapshot, "No accessible test window");
    const map = controlMap(snapshot, native);
    const item = map.find((c) => c.name === name && c.role === "button");
    assert.ok(item, "Could not locate the fixture button");
    assert.equal(hit(map, item.x, item.y), item);
    const round = screen.dipToScreenPoint(screenPoint(display.bounds, item));
    assert.ok(
      Math.abs(round.x - at.x) <= Math.ceil(native.width / 2000) + 1 &&
        Math.abs(round.y - at.y) <= Math.ceil(native.height / 2000) + 1,
      "The button center moved across coordinate systems",
    );
    assert.ok(ours(round));
    const target = { ...item.target, ...(useFront ? {} : { at: round }) };
    assert.equal(await adapter.run("matches", target), true);
    const press = async (proposed) => {
      const safe = () => ours(at) && ours(round) && ours(proposed);
      assert.ok(safe());
      assert.equal(await adapter.run("matches", target), true);
      assert.equal(
        await adapter.run("press", {
          ...target,
          check: safe,
        }),
        true,
      );
    };
    if (infer) {
      await require("./check-local-action").checkButton(infer, {
        desired: full ? item : { x: (cx * 1000) / 800, y: (cy * 1000) / 480 },
        ru: process.argv.includes("--ru"),
        frame(index) {
          assert.equal(pictures.length, index + 1);
          const image = nativeImage.createFromBuffer(pictures[index]);
          assert.deepEqual(image.getSize(), { width: 800, height: 480 });
          const pixels = image.toBitmap();
          const center = (cy * 800 + cx) * 4;
          assert.deepEqual(
            [...pixels.subarray(center, center + 3)],
            index ? [28, 180, 12] : [250, 48, 12],
          );
          if (full)
            return syntheticDesktop(
              pixels,
              native,
              at.x - native.x - cx,
              at.y - native.y - cy,
            );
          return "data:image/png;base64," + pictures[index].toString("base64");
        },
        async press({ x, y }) {
          const { x: px, y: py } = full
            ? screen.dipToScreenPoint(screenPoint(display.bounds, { x, y }))
            : {
                x: at.x - cx + Math.round((800 * x) / 1000),
                y: at.y - cy + Math.round((480 * y) / 1000),
              };
          assert.ok(
            Math.abs(px - at.x) < 150 && Math.abs(py - at.y) < 90,
            "The model missed the button at " + x + ", " + y + ".",
          );
          assert.equal(
            hit(
              map,
              ((px - native.x) * 1000) / native.width,
              ((py - native.y) * 1000) / native.height,
            ),
            item,
          );
          await press({ x: px, y: py });
          const start = Date.now();
          while (events.length === 1 && Date.now() - start < 1800)
            await wait(30);
          assert.deepEqual(events, ["ready", "clicked"]);
        },
      });
    } else await press(round);
    const [exit] = await closed;
    assert.equal(exit, 0);
    assert.deepEqual(events, ["ready", "clicked"]);
    console.log(
      "Windows UI Automation",
      native.width + "x" + native.height,
      display.scaleFactor * 100 + "%",
      at,
      "->",
      round,
      "one verified button press",
    );
  } finally {
    adapter.close();
    if (child.exitCode === null) child.kill();
    await closed;
  }
}
app
  .whenReady()
  .then(async () => {
    const flag = process.argv.indexOf("--infer");
    if (flag !== -1) {
      const primary = screen.getPrimaryDisplay();
      const display = process.argv.includes("--second")
        ? screen.getAllDisplays().find((d) => d.id !== primary.id)
        : primary;
      assert.ok(display, "No second display.");
      await check(
        display,
        0,
        false,
        process.argv
          .slice(flag + 1)
          .filter(
            (s) => !["--second", "--offset", "--ru", "--desktop"].includes(s),
          ),
      );
      return app.quit();
    }
    for (const [index, display] of screen.getAllDisplays().entries()) {
      await check(display, index);
      if (process.argv.includes("--states")) await check(display, index, true);
    }
    app.quit();
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
