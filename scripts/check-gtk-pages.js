// Use the Linux catalog and actual X11 driver on a disposable Xvfb display.
// No desktop portal is requested. Wayland tests check its message boundary.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { join } = require("node:path");
const { createInterface } = require("node:readline");
const { setTimeout: delay } = require("node:timers/promises");
const { CommandCatalog } = require("../app/command-catalog");
const { linux } = require("../app/linux");

async function check() {
  const { env } = process;
  assert.equal(process.platform, "linux");
  assert.equal(env.GITHUB_ACTIONS, "true");
  assert.equal(env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.match(env.DISPLAY || "", /^:\d+$/);
  assert.match(env.XAUTHORITY || "", /\/xvfb-run\.[^/]+\/Xauthority$/);
  assert.ok(!env.WAYLAND_DISPLAY && !env.HYPRLAND_INSTANCE_SIGNATURE);
  const driver = linux();
  const catalog = new CommandCatalog("linux");
  const xdo = (...args) =>
    execFileSync("xdotool", args, { timeout: 3000, encoding: "utf8" }).trim();
  const document = spawn(
    "/usr/bin/python3",
    ["-I", "-B", join(__dirname, "gtk-pages.py")],
    {
      stdio: ["ignore", "pipe", "inherit"],
      env: { ...env, GDK_BACKEND: "x11" },
    },
  );
  const lines = createInterface({ input: document.stdout });
  let id, offset, failure;
  document.on("error", (e) => {
    failure = e;
  });
  lines.on("line", (line) => {
    try {
      const [xid, position] = JSON.parse(line);
      assert.ok(Number.isInteger(xid) && xid > 1 && xid <= 0xffffffff);
      assert.ok(Number.isFinite(position) && position >= 0);
      id ??= String(xid);
      assert.equal(String(xid), id);
      offset = position;
    } catch (e) {
      failure = e;
    }
  });
  const healthy = () => {
    if (failure) throw failure;
    assert.equal(document.exitCode, null, "GTK3 document closed early");
    assert.equal(document.signalCode, null);
  };
  async function waitFor(test) {
    for (let i = 0; i < 120; i++) {
      healthy();
      if (test()) return;
      await delay(35);
    }
    throw Error("The document did not reach the expected position: " + offset);
  }
  try {
    await waitFor(() => id && offset === 0);
    assert.equal(xdo("getwindowpid", id), String(document.pid));
    xdo("windowfocus", "--sync", id);
    xdo("mousemove", "--window", id, "310", "210");
    const signal = AbortSignal.timeout(15000);
    for (const [text, action, down] of [
      ["Страница вниз", "press", true],
      ["Страница вверх", "press", false],
      ["Прокрути вниз", "scroll", true],
      ["Прокрути вверх", "scroll", false],
    ]) {
      const step = catalog.match(text, "ru").step;
      assert.equal(step.action, action);
      const before = offset;
      assert.equal(await driver.keyboardTarget(signal), id);
      assert.equal(xdo("getwindowpid", id), String(document.pid));
      healthy();
      if (action === "press") await driver.press(step.text, signal);
      else await driver.scroll(step.dy);
      await waitFor(() => (down ? offset > before : offset < before));
      await delay(250);
      healthy();
      assert.ok(down ? offset > before : offset < before);
      console.log("GTK3 X11", text, before, "to", offset);
    }
  } finally {
    lines.close();
    if (document.pid && document.exitCode === null && !document.signalCode)
      document.kill();
  }
}

check().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
