// Read only window identity and state. No window titles, text, UI trees or
// command lines. MonitorFromWindow uses a minimized window's previous bounds.
const images = new Map(
  Object.entries({
    "chrome.exe": "chrome",
    "msedge.exe": "edge",
    "firefox.exe": "firefox",
    "brave.exe": "brave",
    "notepad.exe": "notepad",
    "explorer.exe": "files",
    "taskmgr.exe": "taskmanager",
    "mspaint.exe": "paint",
    "paintstudio.view.exe": "paint",
    "code.exe": "vscode",
    "winword.exe": "word",
    "excel.exe": "excel",
    "powerpnt.exe": "powerpoint",
    "telegram.exe": "telegram",
    "steam.exe": "steam",
    "whatsapp.exe": "whatsapp",
    "ms-teams.exe": "teams",
    "teams.exe": "teams",
    "slack.exe": "slack",
    "spotify.exe": "spotify",
    "systemsettings.exe": "settings",
    "windowscamera.exe": "camera",
  }),
);
const shows = { minimize: 6, maximize: 3, restore: 9 };
// Windows detaches a UWP app's child when the frame is minimized. Read
// PKEY_AppUserModel_ID from the outer frame instead of guessing its child by
// title or the order of processes. No properties are written to the window.
// The SDK's IPropertyStore slots 5 and 2 are GetValue and IUnknown::Release.
function readFrameID(ffi) {
  const shell = ffi.load("shell32.dll"),
    ole = ffi.load("ole32.dll");
  const get = shell.func(
    "int32_t SHGetPropertyStoreForWindow(void *, const void *, _Out_ void **)",
  );
  const clear = ole.func("int32_t PropVariantClear(void *)");
  const iid = Buffer.from("eb8e6d88f28c46448d02cdba1dbdcf99", "hex");
  const key = Buffer.from("55284c9f799f394ba8d0e1d42de1d5f305000000", "hex");
  const value = ffi.proto(
    "int32_t __stdcall NextPropertyValue(void *, const void *, void *)",
  );
  const release = ffi.proto("uint32_t __stdcall NextPropertyRelease(void *)");
  const width = ffi.sizeof("void *");
  return (id) => {
    const out = [null];
    if (get(id, iid, out) < 0 || !out[0]) return null;
    const store = out[0],
      table = ffi.decode(store, "void *");
    const method = (slot) => ffi.decode(table, width * slot, "void *");
    const result = Buffer.alloc(24);
    try {
      if (
        ffi.call(method(5), value, store, key, result) < 0 ||
        result.readUInt16LE(0) !== 31
      )
        return null;
      return ffi.decode(result, 8, "const char16_t *");
    } finally {
      clear(result);
      ffi.call(method(2), release, store);
    }
  };
}
let instance;
function native() {
  if (instance) return instance;
  if (process.platform !== "win32") throw Error("Windows required.");
  const ffi = require("koffi"),
    u = ffi.load("user32.dll"),
    k = ffi.load("kernel32.dll");
  const attr = ffi
    .load("dwmapi.dll")
    .func("int DwmGetWindowAttribute(void *,uint32_t,void *,uint32_t)");
  const next = u.func(
    "void *FindWindowExW(void *,void *,const char16_t *,const char16_t *)",
  );
  const visible = u.func("int IsWindowVisible(void *)");
  const exists = u.func("int IsWindow(void *)");
  const post = u.func("int PostMessageW(void *,uint32_t,uintptr_t,intptr_t)");
  const focus = u.func("int SetForegroundWindow(void *)");
  const enabled = u.func("int IsWindowEnabled(void *)");
  const window = u.func("void *GetWindow(void *,uint32_t)");
  const style = u.func("int32_t GetWindowLongW(void *,int)");
  const foreground = u.func("void *GetForegroundWindow()");
  const fromPoint = u.func("WindowFromPoint", "void *", [
    ffi.struct({ x: "int", y: "int" }),
  ]);
  const ancestor = u.func("void *GetAncestor(void *,uint32_t)");
  const clientRect = u.func("int GetClientRect(void *,void *)");
  const toScreen = u.func("int ClientToScreen(void *,void *)");
  const owner = u.func(
    "uint32_t GetWindowThreadProcessId(void *, _Out_ uint32_t *)",
  );
  const iconic = u.func("int IsIconic(void *)");
  const zoomed = u.func("int IsZoomed(void *)");
  const monitor = u.func("void *MonitorFromWindow(void *, uint32_t)");
  const fromRect = u.func("void *MonitorFromRect(const void *,uint32_t)");
  const info = u.func("int GetMonitorInfoW(void *,void *)");
  const show = u.func("int ShowWindowAsync(void *,int)");
  const open = k.func("void *OpenProcess(uint32_t,int,uint32_t)");
  const image = k.func(
    "int QueryFullProcessImageNameW(void *,uint32_t,void *,_Inout_ uint32_t *)",
  );
  const family = k.func(
    "int GetPackageFamilyName(void *,_Inout_ uint32_t *,void *)",
  );
  const close = k.func("int CloseHandle(void *)");
  const frameID = readFrameID(ffi);
  function program(id) {
    const pid = [0];
    if (!owner(id, pid) || !pid[0] || pid[0] === process.pid) return;
    const handle = open(0x1000, 0, pid[0]);
    if (!handle) return;
    try {
      const data = Buffer.alloc(4096);
      const n = [data.length / 2];
      if (!image(handle, 0, data, n)) return;
      const name = require("node:path")
        .win32.basename(data.toString("utf16le", 0, n[0] * 2))
        .toLowerCase();
      let app = images.get(name);
      if (name === "calculatorapp.exe" || name === "calculator.exe") {
        n[0] = data.length / 2;
        if (
          !family(handle, n, data) &&
          data.toString("utf16le", 0, (n[0] - 1) * 2) ===
            "Microsoft.WindowsCalculator_8wekyb3d8bbwe"
        )
          app = "calculator";
      }
      return { app, pid: pid[0], host: name === "applicationframehost.exe" };
    } finally {
      close(handle);
    }
  }
  function monitorFor({ x, y, width, height }) {
    if (
      ![x, y, width, height].every(Number.isFinite) ||
      width <= 0 ||
      height <= 0
    )
      return null;
    const area = Buffer.alloc(16);
    [x, y, x + width, y + height].forEach((value, i) =>
      area.writeInt32LE(Math.round(value), 4 * i),
    );
    const id = fromRect(area, 0);
    if (!id) return null;
    const data = Buffer.alloc(40);
    data.writeUInt32LE(40);
    if (!info(id, data)) return null;
    // Fractional scaling may round one logical pixel on either edge. A
    // stale rectangle that only overlaps the monitor is not a match.
    for (let i = 0; i < 16; i += 4)
      if (Math.abs(area.readInt32LE(i) - data.readInt32LE(4 + i)) > 3)
        return null;
    // Use the physical edges, never an enlarged DIP estimate. Even a
    // one-pixel error can select a neighbour or reject a maximized window.
    const [left, top, right, bottom] = [4, 8, 12, 16].map((i) =>
      data.readInt32LE(i),
    );
    if (right <= left || bottom <= top) return null;
    return {
      id,
      bounds: { x: left, y: top, width: right - left, height: bottom - top },
    };
  }
  function snapshot(id) {
    if (!id || !visible(id) || !enabled(id) || window(id, 4)) return null; // GW_OWNER
    const flags = style(id, -16),
      extra = style(id, -20);
    // Exclude tool windows, no-activate overlays, child controls, the shell
    // and borderless popups without a system menu.
    if (!(flags & 0x80000) || flags & 0x40000000 || extra & 0x08000080)
      return null;
    const cloaked = Buffer.alloc(4);
    if (attr(id, 14, cloaked, 4) !== 0 || cloaked.readUInt32LE() !== 0)
      return null;
    const screen = monitor(id, 0);
    if (!screen) return null;
    const p = program(id);
    if (p?.host) {
      const child = next(id, null, "Windows.UI.Core.CoreWindow", null);
      const inner = child && program(child);
      // The window handle and frame PID must stay stable even while the
      // Calculator child is reparented during a minimize/restore animation.
      if (frameID(id) === "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App") {
        if (inner && inner.app !== "calculator") return null;
        p.app = "calculator";
      } else if (inner) p.app = inner.app;
      else return null;
    }
    if (!p) return null;
    return {
      id,
      pid: p.pid,
      app: p.app,
      display: screen,
      min: !!(flags & 0x20000),
      max: !!(flags & 0x10000),
      state: iconic(id) ? "minimized" : zoomed(id) ? "maximized" : "normal",
    };
  }
  function windows() {
    const result = [];
    let id = null;
    for (let i = 0; i < 2048; i++) {
      id = next(null, id, null, null);
      if (!id) return result;
      const w = snapshot(id);
      if (w) result.push(w);
    }
    // Never choose a named window out of an incomplete enumeration.
    return [];
  }
  function closeStatus(id, pid) {
    if (!exists(id)) return "closed";
    const current = [0];
    if (!owner(id, current) || current[0] !== pid) return "changed";
    if (!enabled(id)) return "dialog";
    return visible(id) ? "open" : "hidden";
  }
  return (instance = {
    display: (rect) => monitorFor(rect)?.id ?? null,
    bounds: (rect) => monitorFor(rect)?.bounds ?? null,
    foreground,
    client(id) {
      const rect = Buffer.alloc(16);
      if (!clientRect(id, rect)) return null;
      const width = rect.readInt32LE(8),
        height = rect.readInt32LE(12);
      if (width <= 0 || height <= 0 || !toScreen(id, rect)) return null;
      return { x: rect.readInt32LE(0), y: rect.readInt32LE(4), width, height };
    },
    rootAt(point) {
      const window = fromPoint(point);
      return window && ancestor(window, 2); // GA_ROOT, never the popup's owner.
    },
    windows,
    snapshot,
    closeStatus,
    // WM_CLOSE lets the app show its own save or before-unload prompt.
    // Never dismiss a prompt and never terminate a process.
    close: (id, pid) =>
      closeStatus(id, pid) === "open" && !!post(id, 0x10, 0, 0),
    focus: (id) => !!focus(id),
    show: (id, action) =>
      Object.hasOwn(shows, action) && !!show(id, shows[action]),
  });
}
module.exports = { native };
