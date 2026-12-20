// An explicit request to calculate in the Windows app can also be shown
// there. The exact local answer is available even if the app is busy.
const { setTimeout: delay } = require("node:timers/promises");
const { calculatorSteps, showInCalculator } = require("./controls/windows");
let find, child;
function activeCalculatorWindow(outer) {
  if (!outer) return null;
  child ??= require("koffi")
    .load("user32.dll")
    .func(
      "void *FindWindowExW(void *, void *, const char16_t *, const void *)",
    );
  return child(outer, null, "Windows.UI.Core.CoreWindow", null) || outer;
}
function calculatorWindows(bounds) {
  if (!find) {
    const ffi = require("koffi");
    const user = ffi.load("user32.dll"),
      kernel = ffi.load("kernel32.dll");
    const next = user.func(
      "void *FindWindowExW(void *, void *, const char16_t *, const void *)",
    );
    const visible = user.func("int IsWindowVisible(void *)");
    const iconic = user.func("int IsIconic(void *)");
    const owner = user.func(
      "uint32_t GetWindowThreadProcessId(void *, _Out_ uint32_t *)",
    );
    const rect = user.func("int GetWindowRect(void *, void *)");
    const open = kernel.func("void *OpenProcess(uint32_t, int, uint32_t)");
    const family = kernel.func(
      "int GetPackageFamilyName(void *, _Inout_ uint32_t *, void *)",
    );
    const close = kernel.func("int CloseHandle(void *)");
    // No window titles or application contents are needed. Limit the list
    // to visible, contained Microsoft Calculator windows on this display.
    find = ({ x, y, width, height }) => {
      const found = [];
      let outer = null;
      for (let i = 0; i < 2048; i++) {
        outer = next(null, outer, null, null);
        if (!outer) return found;
        if (!visible(outer) || iconic(outer)) continue;
        // Packaged Calculator can be a child of ApplicationFrameHost.
        // Only the child has the package identity and the UIA controls.
        const handle = activeCalculatorWindow(outer);
        if (!visible(handle) || iconic(handle)) continue;
        const pid = [0],
          box = Buffer.alloc(16);
        if (!rect(handle, box) || !owner(handle, pid) || !pid[0]) continue;
        const [left, top, right, bottom] = [0, 4, 8, 12].map((i) =>
          box.readInt32LE(i),
        );
        if (
          right <= left ||
          bottom <= top ||
          left < x ||
          top < y ||
          right > x + width ||
          bottom > y + height
        )
          continue;
        const proc = open(0x1000, 0, pid[0]);
        if (!proc) continue;
        try {
          const name = Buffer.alloc(512),
            size = [256];
          if (
            !family(proc, size, name) &&
            name.toString("utf16le", 0, 2 * (size[0] - 1)) ===
              "Microsoft.WindowsCalculator_8wekyb3d8bbwe"
          )
            found.push(handle);
        } finally {
          close(proc);
        }
      }
      throw Error("Could not verify the Calculator window.");
    };
  }
  return find(bounds);
}

async function useCalculator(
  math,
  {
    bounds,
    signal,
    available,
    open,
    foreground,
    focus,
    review,
    windows = calculatorWindows,
    show = showInCalculator,
    delay: wait = delay,
  },
) {
  if (review || !calculatorSteps(math)) return false;
  const safe = () => !signal.aborted && available();
  if (!safe()) return false;
  const before = windows(bounds);
  const old = foreground();
  let target = before.includes(old) ? old : null;
  if (!target) {
    if (math.foregroundOnly) return false;
    if (!safe()) return false;
    await open();
    let changed = false;
    for (let i = 0; i < 40; i++) {
      await wait(100);
      if (!safe()) return false;
      const current = foreground();
      const matches = windows(bounds).filter(
        (handle) => !before.includes(handle),
      );
      if (current && current !== old) changed = true;
      if (!matches.length) continue;
      if (matches.length > 1) return false;
      // The splash can still have focus while the real window already
      // exists. Wait for a natural handoff. Never force it after a change.
      if (current !== matches[0] && changed) continue;
      target = matches[0];
      if (current !== target) {
        if (!safe() || foreground() !== current) return false;
        focus(target);
        await wait(200);
      }
      await wait(150);
      break;
    }
  }
  const check = () => safe() && foreground() === target;
  if (!target || !check()) return false;
  return show(math, { signal, target, bounds, check });
}

module.exports = { useCalculator, calculatorWindows, activeCalculatorWindow };
