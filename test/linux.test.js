const { test } = require("node:test");
const assert = require("node:assert/strict");
const { linux, chord } = require("../app/linux");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const path = require("node:path");

test("Omarchy launch, Stop and window rules refer to this fork", () => {
  const lua = readFileSync(
    path.join(__dirname, "../packaging/omarchy/opensky.lua"),
    "utf8",
  );
  assert.match(lua, /"open-sky-next"\)/);
  assert.match(lua, /"open-sky-next --stop"\)/);
  for (const html of ["bar", "overlay"]) {
    const title = readFileSync(
      path.join(__dirname, "../app/" + html + ".html"),
      "utf8",
    ).match(/<title>(.+?)<\/title>/)[1];
    assert.ok(lua.includes('title = "^' + title + '$"'), title);
  }
});
test("Linux prefers installed Chrome and tries another fixed binary only if no program started", async () => {
  const start = (errors, calls) => (file, args, options) => {
    calls.push([file, ...args]);
    assert.equal(options.shell, false);
    const child = new EventEmitter();
    child.unref = () => {};
    const code = errors.shift();
    queueMicrotask(() =>
      code
        ? child.emit("error", Object.assign(new Error(), { code }))
        : child.emit("spawn"),
    );
    return child;
  };
  for (const [errors, expected] of [
    [[], ["google-chrome"]],
    [["ENOENT"], ["google-chrome", "google-chrome-stable"]],
    [
      ["ENOENT", "ENOENT"],
      ["google-chrome", "google-chrome-stable", "chromium"],
    ],
  ]) {
    const calls = [];
    const desktop = linux(
      { XDG_CURRENT_DESKTOP: "ubuntu:GNOME" },
      assert.fail,
      start(errors, calls),
    );
    await desktop.launch("chrome");
    assert.deepEqual(
      calls,
      expected.map((name) => [name]),
    );
    await desktop.launch("settings");
    assert.deepEqual(calls.at(-1), ["gnome-control-center"]);
    await assert.rejects(
      async () => desktop.launch("chrome; other"),
      /Unknown/,
    );
    assert.equal(calls.length, expected.length + 1);
  }
  const calls = [];
  const desktop = linux({}, assert.fail, start(["EACCES"], calls));
  await assert.rejects(desktop.launch("chrome"), /Could not open/);
  assert.deepEqual(calls, [["google-chrome"]]);
  const stop = new AbortController();
  const interrupted = linux({}, assert.fail, (...args) => {
    const child = start(["ENOENT"], calls)(...args);
    stop.abort();
    return child;
  });
  await assert.rejects(interrupted.launch("chrome", stop.signal), {
    name: "AbortError",
  });
  assert.deepEqual(calls, [["google-chrome"], ["google-chrome"]]);
});
const hypr = {
  HYPRLAND_INSTANCE_SIGNATURE: "test",
  WAYLAND_DISPLAY: "wayland-1",
};
test("X11 reads the actual keyboard focus and rejects ambiguous window IDs", async () => {
  const controller = new AbortController();
  let output = "6291463\n";
  const driver = linux({}, async (file, args, input, signal) => {
    assert.equal(file, "xdotool");
    assert.deepEqual(args, ["getwindowfocus", "-f"]);
    assert.equal(input, undefined);
    assert.equal(signal, controller.signal);
    return Buffer.from(output);
  });
  assert.equal(await driver.keyboardTarget(controller.signal), "6291463");
  for (output of ["", "0", "1", "11\n22", "-42", "4294967296", "unknown"])
    assert.equal(await driver.keyboardTarget(controller.signal), null);
});
test("map a rotated, fractional-scale Hyprland monitor to logical coordinates", async () => {
  const output = {
    name: "DP-2",
    x: 12,
    y: 34,
    width: 2400,
    height: 1800,
    scale: 1.5,
    transform: 1,
  };
  const driver = linux(hypr, async () => JSON.stringify([output]));
  assert.deepEqual(await driver.monitor(), {
    name: "DP-2",
    x: 12,
    y: 34,
    width: 1200,
    height: 1600,
  });
  await assert.rejects(
    linux(hypr, async () => "[{},{}]").monitor(),
    /single active output/,
  );
});
test("Hyprland dispatch accepts integer coordinates only and keeps text on stdin", async () => {
  const calls = [];
  const driver = linux(hypr, async (...args) => {
    calls.push(args);
    return "ok";
  });
  const { signal } = new AbortController();
  await driver.move({ x: -42, y: 55 });
  await driver.type("--help $(id)", signal);
  await driver.press("primary+shift+v");
  await driver.click({}, "left", 2);
  await driver.scroll(-600);
  await assert.rejects(driver.move({ x: "0);", y: 20 }));
  assert.deepEqual(calls, [
    ["hyprctl", ["dispatch", "hl.dsp.cursor.move({ x = -42, y = 55 })"]],
    ["wtype", ["-"], "--help $(id)", signal],
    [
      "wtype",
      ["-M", "ctrl", "-M", "shift", "-k", "v", "-m", "shift", "-m", "ctrl"],
    ],
    ["wlrctl", ["pointer", "click", "left"]],
    ["wlrctl", ["pointer", "click", "left"]],
    ["wlrctl", ["pointer", "scroll", "-6", "0"]],
  ]);
});
test("X11 uses xdotool, other Wayland compositors never fall through to X11 input", async () => {
  const calls = [];
  const exec = async (...args) => calls.push(args);
  const driver = linux({}, exec);
  const { signal } = new AbortController();
  await driver.press("alt+tab", signal);
  await driver.type("hello", signal);
  await driver.click({}, "right", 2);
  await driver.scroll(200);
  assert.equal(driver.approvalKeys, false);
  await assert.rejects(
    linux({ WAYLAND_DISPLAY: "wayland-0" }, exec).type("no"),
    /Hyprland/,
  );
  assert.deepEqual(calls, [
    ["xdotool", ["key", "--clearmodifiers", "alt+Tab"], undefined, signal],
    [
      "xdotool",
      ["type", "--clearmodifiers", "--delay", "0", "--file", "-"],
      "hello",
      signal,
    ],
    ["xdotool", ["click", "--clearmodifiers", "--repeat", "2", "3"]],
    [
      "xdotool",
      ["click", "--clearmodifiers", "--repeat", "2", "--delay", "12", "5"],
    ],
  ]);
  for (const name of ["ctrl+--help", "__proto__", "a+b", "alt+"])
    assert.throws(() => chord(name));
});
test("X11 never starts a cancelled shortcut or retries a failed key", async () => {
  const driver = linux({}, assert.fail);
  await assert.rejects(driver.press("alt+tab", AbortSignal.abort()), /aborted/);
  const calls = [];
  const broken = linux({}, async (_, args) => {
    calls.push(args);
    throw Error("Helper failed");
  });
  await assert.rejects(
    broken.press("enter", new AbortController().signal),
    /Helper failed/,
  );
  assert.deepEqual(calls, [["key", "--clearmodifiers", "Return"]]);
});
test("meta maps to logo for wtype on Hyprland and stays super for xdotool on X11", async () => {
  const hyprCalls = [];
  const hyprDriver = linux(hypr, async (...args) => {
    hyprCalls.push(args);
    return "ok";
  });
  await hyprDriver.press("meta+shift+enter");
  assert.deepEqual(hyprCalls, [
    [
      "wtype",
      [
        "-M",
        "logo",
        "-M",
        "shift",
        "-k",
        "Return",
        "-m",
        "shift",
        "-m",
        "logo",
      ],
    ],
  ]);

  const x11Calls = [];
  const x11Driver = linux({}, async (...args) => x11Calls.push(args));
  await x11Driver.press("meta+d");
  assert.deepEqual(x11Calls, [
    ["xdotool", ["key", "--clearmodifiers", "super+d"], undefined, undefined],
  ]);
});
