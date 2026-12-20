// Linux input is deliberately unprivileged. Never interpolate a prompt into a shell.
const { execFile, spawn } = require("node:child_process");
const { homedir } = require("node:os");
const { gnome, isGnomeWayland } = require("./gnome");
const { normalizeShortcut } = require("./commands");
const { waylandCommands, scrollSteps } = require("./wayland");

function run(file, args, stdin, signal) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      {
        encoding: "buffer",
        timeout: 6000,
        maxBuffer: 48 * 1024 * 1024,
        signal,
      },
      (error, out) => {
        // execFile reports an abort before the helper exits. Its key events
        // must finish before the caller can safely release a partial chord.
        if (signal?.aborted && error?.code === "ABORT_ERR")
          return child.once("close", () => reject(signal.reason));
        if (signal?.aborted) return reject(signal.reason);
        if (error)
          return reject(
            Error(
              error.code === "ENOENT"
                ? "Install " + file + " to use this command."
                : file + " failed. Check your desktop session and permissions.",
            ),
          );
        resolve(out);
      },
    );
    // The clipboard owner outlives wl-copy and inherits its stderr pipe.
    if (file === "wl-copy") child.stderr.destroy();
    child.stdin.on("error", () => {});
    child.stdin.end(stdin);
  });
}
const symbols = {
  enter: "Return",
  tab: "Tab",
  backspace: "BackSpace",
  space: "space",
  escape: "Escape",
  delete: "Delete",
  home: "Home",
  end: "End",
  left: "Left",
  up: "Up",
  down: "Down",
  right: "Right",
  pageup: "Prior",
  pagedown: "Next",
  "-": "minus",
  "=": "equal",
  ",": "comma",
  ".": "period",
  "/": "slash",
  "[": "bracketleft",
  "]": "bracketright",
};
const modifiers = {
  ctrl: "ctrl",
  primary: "ctrl",
  alt: "alt",
  shift: "shift",
  meta: "super",
};
function chord(value) {
  const parts = normalizeShortcut(value)
    .split("+")
    .map((s) => s.trim());
  const key = parts.pop();
  if (
    parts.length > 4 ||
    parts.some((k) => !Object.hasOwn(modifiers, k)) ||
    (!/^[a-z0-9]$/.test(key) && !Object.hasOwn(symbols, key))
  )
    throw Error("Unsupported shortcut");
  return { mods: parts.map((k) => modifiers[k]), key: symbols[key] || key };
}
const apps = {
  files: ["xdg-open", homedir()],
  browser: ["xdg-open", "https://www.google.com"],
  mail: ["xdg-email"],
  calculator: ["gnome-calculator"],
  calendar: ["gnome-calendar"],
  notes: ["obsidian"],
  chrome: ["google-chrome"],
  music: ["spotify"],
  spotify: ["spotify"],
  slack: ["slack"],
  camera: ["snapshot"],
  settings: ["omarchy-menu"],
  textedit: ["gnome-text-editor"],
  notepad: ["gnome-text-editor"],
};
function linux(env = process.env, exec = run, start = spawn) {
  const desktop = env.XDG_CURRENT_DESKTOP || "";
  const gnomeDesktop =
    isGnomeWayland(env) || /(?:^|:)gnome(?:$|:)/i.test(desktop);
  const settings = gnomeDesktop
    ? ["gnome-control-center"]
    : /(?:^|:)kde(?:$|:)/i.test(desktop)
      ? ["systemsettings"]
      : apps.settings;
  async function launch(name, signal) {
    if (!Object.hasOwn(apps, name)) throw Error("Unknown Linux application");
    const [first, ...args] = name === "settings" ? settings : apps[name];
    const executables =
      name === "chrome"
        ? [first, "google-chrome-stable", "chromium", "chromium-browser"]
        : [first];
    for (const bin of executables) {
      signal?.throwIfAborted();
      try {
        await new Promise((resolve, reject) => {
          const child = start(bin, args, {
            stdio: "ignore",
            detached: true,
            shell: false,
          });
          child.once("error", reject);
          child.once("spawn", () => {
            child.unref();
            resolve();
          });
        });
        return;
      } catch (error) {
        // A missing executable is the only case in which it is certain
        // that no application received the command.
        if (error.code !== "ENOENT") break;
      }
    }
    throw Error("Could not open " + first + ". Is it installed?");
  }
  if (isGnomeWayland(env)) {
    const driver = gnome();
    return {
      ...driver,
      launch,
      async press(value) {
        const names = normalizeShortcut(value).split("+");
        chord(names.join("+"));
        await driver.press(names);
      },
    };
  }
  const hypr = Boolean(env.HYPRLAND_INSTANCE_SIGNATURE);
  function supported() {
    if (!hypr && env.WAYLAND_DISPLAY)
      throw Error("Input requires GNOME, Hyprland or an X11 session.");
  }
  async function dispatch(expr) {
    const output = await exec("hyprctl", ["dispatch", expr]);
    if (output.toString().trim() !== "ok")
      throw Error("Hyprland rejected the action. Check your Hyprland version.");
  }
  return {
    hypr,
    // On X11 Electron signals key-down, while xdotool cannot prove that
    // all keys in an approval chord are up before the approved action.
    approvalKeys: hypr,
    wayland: waylandCommands(env, exec),
    launch,
    typing: () => false,
    // Ask X for the actual input focus. A window manager's active window
    // can lag behind it, and the focused child may have no WM_CLASS.
    keyboardTarget:
      env.WAYLAND_DISPLAY || hypr
        ? undefined
        : async (signal) => {
            const id = (
              await exec("xdotool", ["getwindowfocus", "-f"], undefined, signal)
            )
              .toString()
              .trim();
            // X11 reserves None (0) and PointerRoot (1) for non-window focus.
            return /^[1-9]\d{0,9}$/.test(id) &&
              Number(id) > 1 &&
              Number(id) <= 0xffffffff
              ? id
              : null;
          },
    async release() {
      if (hypr) await dispatch("hl.dsp.focus({ last = true })");
    },
    async cursor() {
      const { x, y } = JSON.parse(await exec("hyprctl", ["-j", "cursorpos"]));
      if (!Number.isFinite(x) || !Number.isFinite(y))
        throw Error("Cannot read the Hyprland pointer.");
      return { x, y };
    },
    async monitor() {
      const monitors = JSON.parse(await exec("hyprctl", ["-j", "monitors"]));
      if (monitors.length !== 1)
        throw Error(
          "Hyprland control currently requires a single active output.",
        );
      const { x, y, width, height, scale, transform, name } = monitors[0];
      const rotated = transform % 2 === 1;
      return {
        name,
        x,
        y,
        width: Math.round((rotated ? height : width) / scale),
        height: Math.round((rotated ? width : height) / scale),
      };
    },
    async screenshot(output) {
      return exec("grim", ["-o", output, "-t", "png", "-l", "1", "-"]);
    },
    async move({ x, y }) {
      supported();
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y))
        throw Error("Invalid pointer coordinates.");
      if (hypr)
        return dispatch("hl.dsp.cursor.move({ x = " + x + ", y = " + y + " })");
      await exec("xdotool", ["mousemove", String(x), String(y)]);
    },
    async click(_, button, count) {
      supported();
      if (hypr) {
        for (let i = 0; i < count; i++)
          await exec("wlrctl", ["pointer", "click", button]);
      } else
        await exec("xdotool", [
          "click",
          "--clearmodifiers",
          "--repeat",
          String(count),
          button === "right" ? "3" : "1",
        ]);
    },
    async scroll(dy) {
      supported();
      if (!dy) return;
      const steps = scrollSteps(dy);
      if (hypr) await exec("wlrctl", ["pointer", "scroll", String(steps), "0"]);
      else
        await exec("xdotool", [
          "click",
          "--clearmodifiers",
          "--repeat",
          String(Math.abs(steps)),
          "--delay",
          "12",
          dy > 0 ? "5" : "4",
        ]);
    },
    async press(value, signal) {
      supported();
      signal?.throwIfAborted();
      const { mods, key } = chord(value);
      if (hypr) {
        const wtypeMods = mods.map((m) => (m === "super" ? "logo" : m));
        await exec("wtype", [
          ...wtypeMods.flatMap((m) => ["-M", m]),
          "-k",
          key,
          ...wtypeMods.reverse().flatMap((m) => ["-m", m]),
        ]);
        return;
      }
      try {
        await exec(
          "xdotool",
          ["key", "--clearmodifiers", [...mods, key].join("+")],
          undefined,
          signal,
        );
      } catch (error) {
        // Stop can land between key down and key up. Only release keys in
        // this shortcut, in reverse order, without the cancelled signal.
        if (signal?.aborted)
          await exec("xdotool", ["keyup", key, ...mods.reverse()]);
        throw error;
      }
    },
    async type(text, signal) {
      supported();
      if (hypr) await exec("wtype", ["-"], text, signal);
      else
        await exec(
          "xdotool",
          ["type", "--clearmodifiers", "--delay", "0", "--file", "-"],
          text,
          signal,
        );
    },
  };
}
module.exports = { linux, chord };
