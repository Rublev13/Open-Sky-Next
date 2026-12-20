// An isolated Chromium document on Windows. Local tests send the wheel
// to this renderer only. Only a disposable hosted desktop can use the
// native wheel, after checking the window, process, display and point.
const { app, BrowserWindow, screen } = require("electron");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { local } = require("../app/commands");
const { Pointer } = require("../app/pointer");
const { bindWheel } = require("../app/windows-scroll");
const { native } = require("../app/windows-state");
assert.equal(process.platform, "win32");
const hosted = process.argv[2] === "--hosted";
if (hosted) {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(process.env.GITHUB_REPOSITORY, "Rublev13/Open-Sky-Next");
  assert.equal(process.env.GITHUB_REF, "refs/heads/main");
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
} else assert.equal(process.argv[2], "--renderer");

app.setPath("userData", mkdtempSync(join(tmpdir(), "osn-doc-wheel-")));
const timeout = setTimeout(() => {
  console.error("Wheel test timed out");
  app.exit(1);
}, 40000);
const options = {
  show: false,
  webPreferences: {
    sandbox: true,
    nodeIntegration: false,
    contextIsolation: true,
  },
};
async function documentWindow() {
  process.once("disconnect", () => app.quit());
  const win = new BrowserWindow({
    ...options,
    width: 560,
    height: 420,
    title: "Open Sky Next wheel test",
  });
  await win.loadURL(
    "data:text/html," +
      encodeURIComponent(
        '<!doctype html><body style="height:12000px;background:linear-gradient(white,lightblue)">Open Sky Next<br>Test document</body>',
      ),
  );
  const area = screen.getPrimaryDisplay().workArea;
  win.setPosition(
    area.x + Math.round((area.width - 560) / 2),
    area.y + Math.round((area.height - 420) / 2),
  );
  win.setAlwaysOnTop(true);
  if (hosted) {
    win.show();
    win.focus();
  } else win.showInactive();
  const view = win.webContents;
  await view.executeJavaScript(
    "scrollTo(0,4800);globalThis.events={wheel:0,mousedown:0,click:0};" +
      "Object.keys(events).forEach(k=>addEventListener(k,()=>events[k]++));0",
  );
  process.on("message", async (cmd) => {
    if (cmd === "close") return win.close();
    if (cmd === "read")
      return process.send(
        await view.executeJavaScript("({y:scrollY,...events})"),
      );
    assert.ok(!hosted && [-600, 600].includes(cmd));
    view.sendInputEvent({
      type: "mouseWheel",
      x: 200,
      y: 150,
      deltaY: -cmd,
      deltaX: 0,
    });
  });
  const closed = once(win, "closed");
  process.send(String(win.getNativeWindowHandle().readBigUInt64LE()));
  await closed;
}
async function check() {
  const desktop = native();
  const os = hosted ? desktop : { ...desktop };
  const driver = require("../app/native");
  const display = screen.getPrimaryDisplay();
  const bounds = os.bounds(screen.dipToScreenRect(null, display.bounds));
  assert.ok(bounds);
  const bar = new BrowserWindow({
    ...options,
    frame: false,
    alwaysOnTop: true,
    focusable: false,
    width: 320,
    height: 60,
    x: display.workArea.x + 60,
    y: display.workArea.y + 40,
  });
  await bar.loadURL("data:text/html,Open%20Sky%20Next%20wheel%20test");
  bar.showInactive();
  const above = screen.dipToScreenPoint({
    x: bar.getBounds().x + 120,
    y: bar.getBounds().y + 25,
  });
  const original = driver.cursorPixels();
  const child = spawn(
    process.execPath,
    [__filename, process.argv[2], "--document"],
    { stdio: ["ignore", "inherit", "inherit", "ipc"] },
  );
  const closed = once(child, "exit");
  try {
    const id = BigInt((await once(child, "message"))[0]);
    await wait(450);
    assert.equal(os.snapshot(id)?.pid, child.pid);
    // Renderer-only tests can run while somebody else works. Never
    // change foreground focus on a personal desktop.
    if (!hosted) os.foreground = () => id;
    assert.equal(os.foreground(), id);
    const barId = bar.getNativeWindowHandle().readBigUInt64LE();
    assert.equal(os.rootAt(above), barId);
    let pos = above,
      sent = 0;
    const cursor = hosted ? driver.cursorPixels : () => pos;
    const input = {
      ...driver,
      cursorPixels: cursor,
      pin: hosted ? driver.pin : undefined,
      unpin: hosted ? driver.unpin : undefined,
      move: hosted
        ? driver.move
        : (p) => {
            pos = p;
          },
      click: () => assert.fail("Unexpected click"),
      scroll: (dy) => {
        assert.equal(os.rootAt(cursor()), id);
        assert.equal(os.snapshot(id)?.pid, child.pid);
        assert.equal(os.foreground(), id);
        sent++;
        if (hosted) driver.scroll(dy);
        else child.send(dy);
      },
    };
    const pointer = new Pointer({ driver: input, cursor });
    const read = async () => {
      const reply = once(child, "message");
      child.send("read");
      return (await reply)[0];
    };
    input.move(above);
    let before = await read();
    assert.equal(before.y, 4800);
    for (const [text, language, dy] of [
      ["往上滑", "zh", -600],
      ["往下滑", "zh", 600],
      ["Прокрути вверх", "ru", -600],
      ["Прокрути вниз", "ru", 600],
    ]) {
      assert.deepEqual(cursor(), above);
      assert.equal(os.rootAt(above), barId);
      const step = local(text, language);
      assert.deepEqual(step, { action: "scroll", dy });
      const run = bindWheel(os, id, bounds, input);
      await run(pointer, () => assert.equal(child.exitCode, null), step.dy);
      await wait(450);
      const after = await read();
      assert.equal(after.click, 0);
      assert.equal(after.mousedown, 0);
      assert.ok(after.wheel > before.wheel);
      assert.ok((after.y - before.y) * dy > 0, "Wrong scroll direction");
      assert.deepEqual(cursor(), above);
      console.log(
        hosted ? "Native" : "Renderer",
        language,
        "wheel",
        dy,
        before.y,
        "to",
        after.y,
        "no clicks",
      );
      before = after;
    }
    assert.equal(sent, 4);
  } finally {
    if (hosted) driver.move(original);
    if (child.connected) child.send("close");
    bar.destroy();
  }
  assert.equal((await closed)[0], 0);
}
app.on("window-all-closed", () => {});
app
  .whenReady()
  .then(process.argv[3] === "--document" ? documentWindow : check)
  .then(() => {
    clearTimeout(timeout);
    app.quit();
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
