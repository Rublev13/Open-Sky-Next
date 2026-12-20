// Exercise the real Electron / Koffi worker with points covered by our
// own window. Never request permissions, inspect a different application,
// press a control or capture a display.
const { app, BrowserWindow, systemPreferences } = require("electron");
const { Worker } = require("node:worker_threads");
const { once } = require("node:events");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const assert = require("node:assert/strict");
if (process.platform !== "darwin") throw Error("Run on a macOS desktop");
app.setPath("userData", mkdtempSync(join(tmpdir(), "osn-mac-overlay-")));
const timeout = setTimeout(() => {
  console.error("Accessibility worker timed out");
  app.exit(1);
}, 45000);
async function check() {
  const trusted = systemPreferences.isTrustedAccessibilityClient(false);
  const win = new BrowserWindow({
    width: 320,
    height: 170,
    frame: false,
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const worker = new Worker(require.resolve("../app/controls/worker"), {
    env: {},
  });
  const exit = once(worker, "exit");
  const aborted = new Int32Array(new SharedArrayBuffer(4));
  try {
    await win.loadURL(
      "data:text/html,<title>Open Sky Next</title><button>Test</button>",
    );
    win.show();
    for (let i = 0; i < 24; i++) {
      win.setSize(i % 2 ? 340 : 320, 170);
      assert.ok(win.isVisible() && !win.isDestroyed());
      const box = win.getBounds();
      const at = {
        x: box.x + (i % 3 === 0 ? 0 : Math.floor(box.width / 2)),
        y: box.y + Math.floor(box.height / 2),
      };
      const observed = once(worker, "message");
      worker.postMessage({
        method: "snapshot",
        target: { at, excluded: [box] },
        aborted,
      });
      const [result] = await observed;
      assert.equal(result, null);
    }
    worker.postMessage({ method: "close" });
    const [code] = await exit;
    assert.equal(code, 0);
    assert.ok(win.isVisible() && !win.webContents.isCrashed());
    console.log(
      "24 covered points returned no target with an intact macOS worker and window. Accessibility trusted:",
      trusted,
    );
  } finally {
    await worker.terminate();
    win.destroy();
  }
}
app
  .whenReady()
  .then(check)
  .then(() => {
    clearTimeout(timeout);
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
