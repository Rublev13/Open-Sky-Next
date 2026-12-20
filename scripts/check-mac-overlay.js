// Exercise the real Electron / Koffi worker with points covered by our
// own window. The local probe sends no input. Only a disposable GitHub
// runner can use the second, randomly named fixture for a real AXPress.
const { app, BrowserWindow, systemPreferences } = require("electron");
const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { randomBytes } = require("node:crypto");
const { setTimeout: wait } = require("node:timers/promises");
const { createInterface } = require("node:readline");
const { Worker } = require("node:worker_threads");
const { once } = require("node:events");
const { mkdtempSync, mkdirSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const assert = require("node:assert/strict");
if (process.platform !== "darwin") throw Error("Run on a macOS desktop");
const hosted =
  process.env.GITHUB_ACTIONS === "true" &&
  process.env.RUNNER_ENVIRONMENT === "github-hosted" &&
  process.env.GITHUB_REPOSITORY === "Rublev13/Open-Sky-Next" &&
  process.env.GITHUB_EVENT_NAME === "workflow_dispatch";
const label = hosted && process.env.OSN_AX_PROBE;
if (label) app.commandLine.appendSwitch("force-renderer-accessibility");
app.setPath("userData", mkdtempSync(join(tmpdir(), "osn-mac-overlay-")));
const timeout = setTimeout(() => {
  console.error("Accessibility worker timed out");
  app.exit(1);
}, 45000);
async function fixture() {
  assert.match(label, /^Fixture [a-z]{16}$/);
  const win = new BrowserWindow({
    width: 400,
    height: 240,
    show: false,
    frame: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const markup =
    '<button style="position:fixed;inset:30px" onclick="document.title=String(++window.hits)">' +
    label +
    "</button><script>window.hits=0</script>";
  await win.loadURL("data:text/html," + encodeURIComponent(markup));
  win.webContents.on("page-title-updated", (_, title) => {
    if (/^\d+$/.test(title)) console.log("Press " + title);
  });
  win.show();
  app.focus({ steal: true });
  win.focus();
  console.log("Fixture ready");
  await once(win, "closed");
}

async function external(win, worker, aborted) {
  const name = "Fixture " + randomBytes(8).toString("hex").replace(/\d/g, "x");
  const child = spawn(process.execPath, [__filename], {
    env: { ...process.env, OSN_AX_PROBE: name },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const log = createInterface({ input: child.stdout });
  const events = [];
  log.on("line", (line) => events.push(line));
  const ask = async (method, target) => {
    assert.equal(child.exitCode, null);
    const replied = once(worker, "message");
    worker.postMessage({ method, target, aborted });
    return (await replied)[0];
  };
  win.hide();
  try {
    for (let i = 0; i < 120 && !events.includes("Fixture ready"); i++)
      await wait(100);
    assert.ok(events.includes("Fixture ready"));
    let target;
    for (let i = 0; i < 25 && !target; i++) {
      await wait(160);
      const state = await ask("snapshot", { excluded: [] });
      const control = state?.controls.find(
        (c) => c.role === "button" && c.name === name,
      );
      if (control) target = { window: state.window, control };
    }
    assert.ok(target, "The external test button must be visible to AX");
    assert.equal(await ask("matches", target), true);
    const { x, y, width, height } = target.control;
    win.setBounds({
      x: Math.floor(x + width / 2) - 90,
      y: Math.floor(y + height / 2) - 60,
      width: 180,
      height: 120,
    });
    win.setAlwaysOnTop(true);
    win.showInactive();
    await wait(240);
    assert.ok(win.isVisible() && !win.isFocused());
    const covered = { ...target, excluded: [win.getBounds()] };
    for (let i = 0; i < 12; i++)
      assert.equal(await ask("matches", covered), false);
    assert.equal(await ask("press", covered), false);
    win.hide();
    await wait(240);
    assert.equal(await ask("matches", target), true);
    assert.equal(await ask("press", target), true);
    assert.equal(await ask("press", target), false);
    for (let i = 0; i < 30 && !events.includes("Press 1"); i++) await wait(50);
    await wait(200);
    assert.deepEqual(
      events.filter((e) => e.startsWith("Press ")),
      ["Press 1"],
    );
    console.log(
      "Covered AX button rejected. Uncovered button received one AXPress, replay rejected.",
    );
  } finally {
    log.close();
    if (child.exitCode === null) child.kill();
  }
}

// Exercise the actual launcher only on a temporary, hosted Mac desktop.
async function openMovies() {
  const { createOpen } = require("../app/headless/open");
  const home = mkdtempSync(join(tmpdir(), "osn-movies-"));
  const movies = join(home, "Movies");
  mkdirSync(movies);
  mkdirSync(join(home, "Videos"));
  let launched = false;
  const open = createOpen({
    home,
    exec: async (file, args) => {
      assert.equal(file, "/usr/bin/open");
      assert.deepEqual(args, [movies]);
      assert.equal(launched, false);
      await promisify(execFile)(file, args, { timeout: 8000 });
      launched = true;
    },
  });
  const { LocalCommands } = require("../app/commands");
  const step = new LocalCommands().match("open the videos folder");
  assert.deepEqual(step, { action: "open", text: "videos" });
  await open(step.text);
  assert.ok(launched);
  console.log(
    "The Mac launcher opened Movies with a separate Videos folder present.",
  );
}

async function check() {
  if (label) return fixture();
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
    if (hosted && trusted) await external(win, worker, aborted);
    worker.postMessage({ method: "close" });
    const [code] = await exit;
    assert.equal(code, 0);
    assert.ok(!win.isDestroyed() && !win.webContents.isCrashed());
    console.log(
      "24 covered points returned no target with an intact macOS worker and window. Accessibility trusted:",
      trusted,
    );
    if (hosted) await openMovies();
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
