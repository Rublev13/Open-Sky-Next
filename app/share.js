// A screen choice lasts until quit. Keep it separate from saved preferences:
// the same display ID on another day can mean a different screen.
const missing = "Choose a screen in Settings → More.";
class WorkScreen {
  constructor(screen, physicalBounds) {
    this.screen = screen;
    this.physicalBounds = physicalBounds;
  }
  all() {
    return this.screen.getAllDisplays?.() ?? [];
  }
  options(includeSingle = false) {
    const displays = this.all();
    if (!includeSingle && displays.length < 2 && this.id == null) return [];
    const main = this.screen.getPrimaryDisplay().id;
    return displays
      .filter((d) => this.unique(d.id, displays))
      .map(({ id, label, bounds, scaleFactor = 1 }) => {
        const pixels = this.physicalBounds?.(bounds);
        return {
          id,
          main: id === main,
          label,
          width: pixels?.width ?? Math.round(bounds.width * scaleFactor),
          height: pixels?.height ?? Math.round(bounds.height * scaleFactor),
          scale: Math.round(scaleFactor * 100),
          selected: !this.disconnected && id === (this.id ?? main),
        };
      })
      .sort((a, b) => Number(b.main) - Number(a.main));
  }
  unique(id, displays = this.all()) {
    if (!Number.isSafeInteger(id) || id === -1 || id === -10) return;
    const matches = displays.filter((d) => d.id === id);
    if (matches.length === 1) return matches[0];
  }
  choose(id) {
    if (!this.options(true).some((d) => d.id === id)) throw Error(missing);
    this.id = this.all().length > 1 ? id : undefined;
    this.disconnected = false;
  }
  removed(id) {
    // Even if the OS reuses the ID, don't share a replacement unasked.
    if (this.id != null && this.id === id) this.disconnected = true;
  }
  display() {
    if (this.id == null) return this.screen.getPrimaryDisplay();
    const found = this.unique(this.id);
    if (!found || this.disconnected) throw Error(missing);
    return found;
  }
  source(sources, number) {
    const { id } = this.display();
    if (id !== this.screen.getPrimaryDisplay().id) {
      const matches = sources.filter((s) => s.display_id === String(id));
      // Older Windows capture APIs omit all display IDs. With exactly
      // two screens and the primary positively identified, one remains.
      if (
        number &&
        sources.length === 2 &&
        this.all().length === 2 &&
        this.unique(this.screen.getPrimaryDisplay().id) &&
        sources.every((s) => !s.display_id && /^screen:\d+:0$/.test(s.id))
      ) {
        const main = primarySource(
          sources,
          this.screen.getPrimaryDisplay().id,
          number,
        );
        if (main) return sources.find((s) => s !== main) ?? null;
      }
      return matches.length === 1 ? matches[0] : null;
    }
    if (sources.length === 1 && !sources[0].display_id && this.all().length > 1)
      return null;
    return primarySource(sources, id, number);
  }
}

// Electron names the display of each screen, except on Windows when it
// captures without DirectX. There `screen:<number>:0` carries the number
// Windows gives the display, and `number()` asks Windows for the main one's.
function primarySource(sources, id, number) {
  const only = (list) => (list.length === 1 ? list[0] : null);
  const named = sources.filter((s) => s.display_id === String(id));
  if (named.length) return only(named);
  if (sources.length <= 1) return sources[0]?.display_id ? null : only(sources);
  if (!number || sources.some((s) => s.display_id)) return null;
  const main = number();
  if (!Number.isSafeInteger(main)) return null;
  return only(sources.filter((s) => s.id.startsWith(`screen:${main}:`)));
}

// Finding the screens can take a second. Speaking or asking for something else
// in that time must not withdraw the share. Only Stop does.
function createShare(find) {
  let session = 0;
  return {
    end: () => session++,
    async answer(callback) {
      const mine = session;
      let video = null;
      try {
        const found = await find();
        if (mine === session) video = found;
      } catch {}
      // Electron accepts one answer and throws if the window is gone.
      try {
        callback(video ? { video } : null);
      } catch {}
    },
  };
}

// Round on the requested grid and keep the result inside the chosen display.
function screenPoint(bounds, point) {
  const offset = (value, length) =>
    Math.min(length - 1, Math.max(0, Math.round((value * length) / 1000)));
  return {
    x: bounds.x + offset(point.x, bounds.width),
    y: bounds.y + offset(point.y, bounds.height),
  };
}
// The bar and visibility checks use DIPs. A Windows input and both
// overlays share one rounded pixel in the native monitor rectangle.
function displayTarget(bounds, point, pixels) {
  const at = screenPoint(bounds, point);
  if (pixels === undefined) return { at, input: at };
  if (!pixels) throw Error("Paused · The target changed. Ask again.");
  const input = screenPoint(pixels, point);
  return {
    at,
    input,
    anchor: { x: input.x - pixels.x, y: input.y - pixels.y },
  };
}
module.exports = {
  createShare,
  primarySource,
  WorkScreen,
  screenPoint,
  displayTarget,
};
