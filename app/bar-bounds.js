// The bar at rest. It only grows when there is something to show.
const compact = { width: 240, height: 42 };

// Keep the bar's top center as its anchor. A panel that grows near a
// display edge may have to shift, but closing it should undo that shift.
// Dragging either size establishes a new anchor on the current display.
class BarBounds {
  // At fractional scale Electron can report a larger size than we set.
  fit(screen, current, size = this.last ?? current) {
    const display = screen.getDisplayMatching(current);
    const { bounds, workArea } = display;
    // Electron can return a display even when the bar's screen is gone.
    if (
      current.x + current.width <= bounds.x ||
      current.y + current.height <= bounds.y ||
      current.x >= bounds.x + bounds.width ||
      current.y >= bounds.y + bounds.height
    ) {
      const main = screen.getPrimaryDisplay();
      return this.place(main.workArea, null, size, main);
    }
    return this.place(workArea, current, size, display);
  }

  // Where the bar hangs, for a sheet that should line up with it.
  anchor(area) {
    if (
      area &&
      this.last &&
      (this.center < area.x ||
        this.center >= area.x + area.width ||
        this.last.y < area.y ||
        this.last.y >= area.y + area.height)
    )
      return;
    return this.last && { center: this.center, top: this.last.y };
  }

  place(area, current, size = compact, display) {
    this.availableHeight = area.height;
    const within = (value, low, high) =>
      Math.min(high, Math.max(low, Math.ceil(value)));
    const width = within(size.width, 180, Math.min(area.width, 480));
    const height = within(size.height, compact.height, area.height - 24);
    if (!current) {
      this.center = area.x + area.width / 2;
      this.top = area.y + 7;
    } else if (current.x !== this.last?.x || current.y !== this.last?.y) {
      this.center = current.x + (this.last?.width ?? current.width) / 2;
      this.top = current.y;
    }
    const x = Math.max(
      area.x,
      Math.min(
        Math.round(this.center - width / 2),
        area.x + area.width - width,
      ),
    );
    const y = Math.max(
      area.y,
      Math.min(this.top, area.y + area.height - height),
    );
    // At 150%, y=7 starts half way through a physical pixel. Windows
    // rounds both edges out. Snap only when a nearby pixel is exact.
    const scale = display?.scaleFactor ?? 1;
    function align(value, origin, low, high) {
      for (const delta of [0, 1, -1, 2, -2]) {
        const n = value + delta;
        if (n >= low && n <= high && Number.isInteger((n - origin) * scale))
          return n;
      }
      return value;
    }
    this.last = {
      x: align(
        x,
        display?.bounds.x ?? area.x,
        area.x,
        area.x + area.width - width,
      ),
      y: align(
        y,
        display?.bounds.y ?? area.y,
        area.y,
        area.y + area.height - height,
      ),
      width,
      height,
    };
    return this.last;
  }
}
// The Dock or the taskbar took or gave back some room, for example for the icon
// of an app that just opened. Nothing on the display moved, so clicks still
// land where they should.
const onlyRoom = (metrics) =>
  Array.isArray(metrics) &&
  metrics.length > 0 &&
  metrics.every((metric) => metric === "workArea");

// An XDR headroom notification can have an empty metrics list. Keep the
// session only when the event and the entire Mac desktop agree. Copy values
// since display objects can change in place between notifications.
function geometry(display) {
  const { x, y, width, height } = display?.bounds ?? {};
  const { id, rotation, scaleFactor } = display ?? {};
  if (
    ![id, x, y, width, height].every(Number.isSafeInteger) ||
    id === -1 ||
    id === -10 ||
    width <= 0 ||
    height <= 0 ||
    ![0, 90, 180, 270].includes(rotation) ||
    !Number.isFinite(scaleFactor) ||
    scaleFactor <= 0
  )
    return null;
  return [x, y, width, height, rotation, scaleFactor].join(",");
}

function monitorLayout(screen) {
  try {
    const displays = new Map();
    for (const display of screen.getAllDisplays()) {
      const key = geometry(display);
      if (!key || displays.has(display.id)) return null;
      displays.set(display.id, key);
    }
    const primary = screen.getPrimaryDisplay();
    if (displays.get(primary.id) !== geometry(primary)) return null;
    return { displays, primary: primary.id };
  } catch {
    return null;
  }
}

function trackDisplayLayout(screen, platform = process.platform) {
  if (platform !== "darwin") return (_, metrics) => onlyRoom(metrics);
  let current = monitorLayout(screen);
  return (display, metrics) => {
    const before = current;
    current = monitorLayout(screen);
    if (!Array.isArray(metrics) || (metrics.length && !onlyRoom(metrics)))
      return false;
    if (
      !before ||
      !current ||
      before.primary !== current.primary ||
      before.displays.size !== current.displays.size ||
      current.displays.get(display?.id) !== geometry(display)
    )
      return false;
    for (const [id, key] of before.displays)
      if (current.displays.get(id) !== key) return false;
    return true;
  };
}

// A WM_DPICHANGED during a cross-monitor move can resize the new bounds
// using the previous monitor's scale. Reapply once, ignoring pixel rounding.
function placeWindow(win, bounds, platform = process.platform) {
  win.setBounds(bounds);
  if (platform !== "win32") return;
  const actual = win.getBounds();
  if (
    Math.abs(actual.width - bounds.width) > 2 ||
    Math.abs(actual.height - bounds.height) > 2
  )
    win.setBounds(bounds);
}
// Allow only one native size correction per bar. Electron can still move
// or expand it immediately while the Windows worker is finishing.
const corrections = new WeakMap();
function placeBar(win, bounds, screen, driver) {
  placeWindow(win, bounds);
  if (!driver.resizeBar) return;
  const pending = corrections.get(win);
  if (pending) {
    pending.next = bounds;
    pending.drag = null;
    return;
  }
  if (
    bounds.height !== compact.height ||
    win.getBounds().height <= bounds.height + 2
  )
    return;
  const { scaleFactor } = screen.getDisplayMatching(bounds);
  const handle = win.getNativeWindowHandle();
  const current = { next: null, drag: null };
  function dragging(_event, { x, y }) {
    current.drag = { x, y };
  }
  win.on("will-move", dragging);
  corrections.set(win, current);
  function finish() {
    corrections.delete(win);
    win.off("will-move", dragging);
    if ((!current.next && !current.drag) || win.isDestroyed()) return;
    // Even SWP_NOMOVE can restore a stale origin if a newer setBounds
    // overlaps the worker. Only manual moves emit will-move on Windows.
    const actual = win.getBounds();
    const next = { ...(current.next || bounds), ...current.drag };
    if (Object.keys(next).some((key) => Math.abs(actual[key] - next[key]) > 2))
      placeBar(win, next, screen, driver);
  }
  try {
    driver.resizeBar(
      handle,
      Math.round(bounds.width * scaleFactor),
      Math.round(bounds.height * scaleFactor),
      finish,
    );
  } catch {
    // If no worker is available, retain Electron's slightly taller bar.
    corrections.delete(win);
    win.off("will-move", dragging);
  }
}
module.exports = {
  compact,
  BarBounds,
  onlyRoom,
  trackDisplayLayout,
  placeWindow,
  placeBar,
};
