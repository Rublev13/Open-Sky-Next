// Exercise the real bar and takeover monitor while a simulated model
// considers a generated image. Never capture the desktop or send clicks.
// A physical pointer may move only on a disposable hosted desktop.
const {
  app,
  BrowserWindow,
  desktopCapturer,
  screen,
  systemPreferences,
} = require("electron");
const assert = require("node:assert/strict");
const { mkdtempSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { setTimeout: wait } = require("node:timers/promises");
const { testPicture } = require("../app/connections");
const { OnDevice } = require("../app/on-device");
const driver = require("../app/native");

const mac = process.platform === "darwin";
assert.ok(mac || process.platform === "win32");
const hosted = process.argv[2] === "--hosted";
if (hosted) {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(process.env.GITHUB_REPOSITORY, "Rublev13/Open-Sky-Next");
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(process.env.GITHUB_REF, "refs/heads/main");
} else assert.equal(process.argv[2], "--virtual");

const profile = mkdtempSync(join(tmpdir(), "osn-drift-"));
app.setPath("userData", profile);
writeFileSync(
  join(profile, "preferences.json"),
  JSON.stringify({
    onboarded: true,
    provider: "here",
    pointerMode: "sensitive",
    voice: false,
    autoListen: false,
    automaticUpdates: false,
    language: "en",
  }),
);
const move = driver.move;
const typing = driver.typing;
let samples = 0;
driver.typing = () => {
  samples++;
  return typing();
};
let forbidden = 0;
function deny() {
  forbidden++;
  throw Error("Real frames and input are disabled");
}
desktopCapturer.getSources = deny;
require("../app/commands").validate = deny;
for (const name of ["move", "click", "type", "press", "key", "scroll"])
  driver[name] = deny;
const request = Promise.withResolvers();
const finish = Promise.withResolvers();
const question =
  "Which colors are on my screen from left to right? Do not click or type.";
OnDevice.prototype.start = async () => "http://127.0.0.1:1234";
let calls = 0;
global.fetch = async (url, init) => {
  try {
    assert.equal(++calls, 1);
    assert.equal(url, "http://127.0.0.1:1234/v1/chat/completions");
    const content = JSON.parse(init.body).messages.at(-1).content;
    assert.equal(content.find((p) => p.type === "text").text, question);
    assert.ok(content.some((p) => p.type === "image_url"));
  } catch (error) {
    request.reject(error);
    throw error;
  }
  request.resolve(init.signal);
  await finish.promise;
  init.signal.throwIfAborted();
  return Response.json({
    choices: [
      { message: { content: "Red then blue." }, finish_reason: "stop" },
    ],
  });
};
const timeout = setTimeout(() => {
  console.error("Timed out waiting for a single frame and answer", {
    calls,
    samples,
  });
  app.exit(1);
}, 30000);
require("../app/main");

async function check() {
  if (hosted && mac)
    assert.ok(systemPreferences.isTrustedAccessibilityClient(false));
  const home = screen.getCursorScreenPoint();
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
  const origin = {
    x: x + Math.floor(width / 2),
    y: y + Math.floor(height / 2),
  };
  let virtual = origin;
  if (!hosted) screen.getCursorScreenPoint = () => virtual;
  const place = (p) => {
    if (hosted) move(mac ? p : screen.dipToScreenPoint(p));
    else virtual = p;
  };
  let win;
  for (let retry = 0; retry < 120; retry++) {
    win = BrowserWindow.getAllWindows().find(
      (w) =>
        w.webContents.getURL().endsWith("bar.html") &&
        !w.webContents.isLoading() &&
        w.isVisible(),
    );
    if (win) break;
    await wait(100);
  }
  assert.ok(win, "The bar did not finish loading");
  await wait(150);
  const run = (script) => win.webContents.executeJavaScript(script);
  await run(
    "globalThis.framesSeen=0;media=async()=>{framesSeen++;return " +
      JSON.stringify(testPicture) +
      "};0",
  );
  assert.ok(!driver.pressing());
  try {
    place(origin);
    await wait(150);
    await run('sky.send("command",' + JSON.stringify(question) + ")");
    const signal = await request.promise;
    const before = samples;
    await wait(150);
    assert.deepEqual(screen.getCursorScreenPoint(), origin);
    for (let dx = 3; dx <= 24; dx += 3) {
      place({ ...origin, x: origin.x + dx });
      await wait(100);
      assert.equal(await run('mode==="paused"'), false);
      signal.throwIfAborted();
    }
    const change = screen.getCursorScreenPoint().x - origin.x;
    assert.ok(Math.abs(change - 24) <= 1, "Expected 24 pixels of drift");
    assert.ok(
      samples - before >= 6,
      "The takeover monitor must run during drift",
    );
    finish.resolve();
    for (let i = 0; i < 50; i++) {
      if (await run('$("sheet").innerText.includes("Red then blue")')) {
        assert.equal(await run("framesSeen"), 1);
        assert.equal(forbidden, 0);
        console.log(
          "Pointer drift during a pending answer:",
          change,
          "points,",
          samples - before,
          "input checks, one frame and one answer.",
          hosted ? "Native" : "Simulated",
        );
        await run('sky.send("stop")');
        return;
      }
      await wait(100);
    }
    throw Error("No answer after pointer drift");
  } finally {
    place(home);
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
