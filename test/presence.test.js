const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");
const { compileFunction } = require("node:vm");
const { Presence, entries, beside } = require("../app/presence");

const tr = (text) => text;
const ids = (state) =>
  entries({
    tr,
    keys: ["Ctrl", "Space"],
    updates: true,
    settings: true,
    listening: false,
    ...state,
  })
    .filter((item) => !item.line)
    .map((item) => item.id);

test("the menu offers what makes sense now, and always a way out", () => {
  assert.deepEqual(ids(), ["show", "listen", "settings", "updates", "quit"]);
  // Stop comes first while something happens, and once.
  assert.deepEqual(ids({ busy: true }), [
    "stop",
    "show",
    "settings",
    "updates",
    "quit",
  ]);
  assert.deepEqual(ids({ listening: true }).slice(0, 2), ["show", "stop"]);
  // Without voice there's nothing to start. A fix leads.
  assert.deepEqual(
    ids({ listening: undefined, fix: { id: "mic", label: "Turn on" } }),
    ["mic", "show", "settings", "updates", "quit"],
  );
  assert.deepEqual(
    ids({ listening: undefined, updates: false, settings: false }),
    ["show", "quit"],
  );
});

test("the menu page can only pick something it was offered", () => {
  const chosen = [];
  const menu = {
    state: () => ({ tr, keys: [] }),
    choose: (id) => chosen.push(id),
  };
  for (const id of ["listen", "stop", "constructor", "quit"])
    Presence.prototype.pick.call(menu, id);
  assert.deepEqual(chosen, ["quit"]);
});

test("the menu opens next to its icon and stays on that screen", () => {
  const size = { width: 250, height: 300 };
  const screen = (x, workY, workHeight) => () => ({
    bounds: { x, y: 0, width: 1440, height: 900 },
    workArea: { x, y: workY, width: 1440, height: workHeight },
  });
  // Under the menu bar on a Mac, also in the corner of a second display.
  assert.deepEqual(
    beside({ x: 700, y: 0, width: 30, height: 24 }, size, screen(0, 25, 875)),
    { x: 590, y: 30, ...size },
  );
  assert.equal(
    beside(
      { x: 2850, y: 0, width: 30, height: 24 },
      size,
      screen(1440, 25, 875),
    ).x,
    2880 - 250 - 10,
  );
  // Above the taskbar on Windows.
  const above = beside(
    { x: 1300, y: 860, width: 24, height: 40 },
    size,
    screen(0, 0, 852),
  );
  assert(above.y + size.height <= 852 - 10);
});
function loadPresence(electron, platform) {
  const file = require.resolve("../app/presence");
  const load = createRequire(file);
  const module = { exports: {} };
  compileFunction(
    readFileSync(file, "utf8"),
    ["require", "module", "process", "__dirname"],
    { filename: file },
  )(
    (name) => (name === "electron" ? electron : load(name)),
    module,
    { platform, execPath: "Open Sky Next.exe" },
    path.dirname(file),
  );
  return module.exports.Presence;
}

test("a stale Windows tray menu and its queued events cannot crash or reopen a replacement", () => {
  const app = new EventEmitter(),
    ipcMain = new EventEmitter(),
    sent = [],
    chosen = [];
  class BrowserWindow extends EventEmitter {
    destroyed = false;
    page = Object.assign(new EventEmitter(), {
      isLoading: () => true,
      isDestroyed: () => this.destroyed,
      setWindowOpenHandler() {},
      send: (...message) => sent.push(message),
    });
    isDestroyed() {
      return this.destroyed;
    }
    isVisible() {
      assert.equal(this.destroyed, false, "Object has been destroyed");
      return false;
    }
    get webContents() {
      assert.equal(this.destroyed, false, "Object has been destroyed");
      return this.page;
    }
    hide() {
      assert.equal(this.destroyed, false, "Object has been destroyed");
    }
    destroy() {
      this.destroyed = true;
      this.emit("closed");
    }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    loadFile() {}
  }
  const WindowsPresence = loadPresence(
    { app, ipcMain, BrowserWindow },
    "win32",
  );
  const p = new WindowsPresence({
    state: () => ({ tr, keys: [] }),
    tr,
    choose: (id) => chosen.push(id),
  });
  p.tray = { isDestroyed: () => false };
  p.popup();
  const old = p.menu;
  old.destroyed = true;
  ipcMain.emit("menu:choose", { sender: old.page }, "quit");
  ipcMain.emit("menu:size", { sender: old.page }, 100);
  p.popup();
  assert.notEqual(p.menu, old);
  const next = p.menu;
  old.emit("closed");
  old.page.emit("did-finish-load");
  old.emit("blur");
  assert.equal(p.menu, next);
  assert.deepEqual(chosen, []);
  assert.deepEqual(sent, []);
  next.page.emit("did-finish-load");
  assert.equal(sent.length, 1);
  ipcMain.emit("menu:choose", { sender: next.page }, "quit");
  assert.deepEqual(chosen, ["quit"]);
  next.destroy();
  assert.ok(!p.menu);
  app.emit("before-quit");
  p.popup();
  assert.ok(!p.menu);
});
test("a Mac started as an accessory gets the full app icon and a working Dock menu", async () => {
  const app = new EventEmitter();
  let policy = "accessory",
    icon,
    menu;
  app.setActivationPolicy = (value) => (policy = value);
  app.dock = {
    isVisible: () => policy === "regular",
    setIcon: (image) => (icon = image),
    setMenu: (items) => (menu = items),
    hide: () => (policy = "accessory"),
    show: async () => {},
  };
  const MacPresence = loadPresence(
    {
      app,
      ipcMain: new EventEmitter(),
      Menu: { buildFromTemplate: (items) => items },
      nativeImage: {
        createFromPath: (file) => ({
          file,
          resize: () => ({}),
          isEmpty: () => false,
        }),
      },
      Tray: class extends EventEmitter {
        setToolTip() {}
        destroy() {}
      },
    },
    "darwin",
  );
  const chosen = [];
  const presence = new MacPresence({
    state: () => ({ tr, keys: [] }),
    choose: (id) => chosen.push(id),
    tr,
  });
  await presence.apply("both");
  assert.equal(app.dock.isVisible(), true);
  assert.equal(path.basename(icon.file), "icon.png");
  assert.ok(presence.tray);
  menu[0].click();
  assert.deepEqual(chosen, ["show"]);
  await presence.apply("bar");
  assert.equal(app.dock.isVisible(), false);
  icon = undefined;
  await presence.apply("dock");
  assert.equal(app.dock.isVisible(), true);
  assert.equal(path.basename(icon.file), "icon.png");
  assert.ok(!presence.tray);
  // A failed Dock-only transition must leave a way to reach the app.
  await presence.apply("bar");
  app.setActivationPolicy = () => {
    throw Error("Unavailable");
  };
  app.dock.show = async () => {
    throw Error("Unavailable");
  };
  await presence.apply("dock");
  assert.ok(presence.tray);
  const opening = Promise.withResolvers();
  app.dock.show = async () => {
    await opening.promise;
    policy = "regular";
  };
  const pending = presence.apply("dock");
  await presence.apply("bar");
  opening.resolve();
  await pending;
  assert.equal(app.dock.isVisible(), false);
  assert.ok(presence.tray);
});

test("the hidden window behind the Windows taskbar button lets Opensky quit", () => {
  const app = new EventEmitter();
  const windows = [];
  const electron = {
    app,
    ipcMain: new EventEmitter(),
    BrowserWindow: class extends EventEmitter {
      constructor() {
        super();
        windows.push(this);
      }
      setOpacity() {}
      minimize() {}
      isDestroyed = () => false;
    },
  };
  const WindowsPresence = loadPresence(electron, "win32");
  const chosen = [];
  new WindowsPresence({
    state: () => ({}),
    choose: (id) => chosen.push(id),
    open() {},
    tr,
  }).taskbar(true);
  const close = () => {
    let stayed = false;
    windows[0].emit("close", { preventDefault: () => (stayed = true) });
    return stayed;
  };
  // “Close window” in the taskbar means Quit.
  assert.equal(close(), true);
  assert.deepEqual(chosen, ["quit"]);
  // Quitting closes every window, and this one must not refuse.
  app.emit("before-quit");
  assert.equal(close(), false);
  assert.deepEqual(chosen, ["quit"]);
});
