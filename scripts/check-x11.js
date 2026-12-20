// This opt-in test only targets a newly created input in an isolated Xvfb
// session on a disposable Linux runner. It never uses the developer desktop.
const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { linux } = require("../app/linux");
const env = process.env;
assert.equal(process.platform, "linux");
assert.equal(env.GITHUB_ACTIONS, "true");
assert.equal(env.RUNNER_ENVIRONMENT, "github-hosted");
assert.match(env.DISPLAY || "", /^:\d+$/);
assert.match(env.XAUTHORITY || "", /\/xvfb-run\.[^/]+\/Xauthority$/);
assert.ok(!env.WAYLAND_DISPLAY);
app.setPath("userData", fs.mkdtempSync(path.join(env.RUNNER_TEMP, "osk-x11-")));
const xdo = (...args) => execFileSync("xdotool", args, { timeout: 3000 });
app
  .whenReady()
  .then(async () => {
    const driver = linux();
    assert.equal(driver.approvalKeys, false);
    const win = new BrowserWindow({
      width: 440,
      height: 200,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    await win.loadURL(
      "data:text/html," +
        encodeURIComponent(
          '<html><title>Open Sky Next test</title><body><input id="entry" autofocus></body></html>',
        ),
    );
    const id = String(win.getNativeWindowHandle().readUInt32LE(0));
    const read = () =>
      win.webContents.executeJavaScript(
        'document.getElementById("entry").value',
      );
    xdo("windowfocus", "--sync", id);
    await win.webContents.executeJavaScript(
      'document.getElementById("entry").focus()',
    );
    const signal = AbortSignal.timeout(12000);
    assert.equal(await driver.keyboardTarget(signal), id);
    assert.equal(await read(), "");
    try {
      xdo("keydown", "Control_L", "Shift_L");
      await delay(190);
      assert.equal(await driver.keyboardTarget(signal), id);
      await driver.type("test, ok", signal);
    } finally {
      xdo("keyup", "Shift_L", "Control_L");
    }
    await delay(200);
    assert.equal(await read(), "test, ok");
    assert.equal(await driver.keyboardTarget(signal), id);
    await driver.press("ctrl+a", signal);
    await driver.type("plain", signal);
    await delay(200);
    assert.equal(await read(), "plain");
    win.destroy();
    console.log(
      "X11 input stayed plain with held Ctrl and Shift, and the next shortcut and text worked.",
    );
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
