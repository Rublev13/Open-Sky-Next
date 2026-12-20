// Opt-in integration test. Use previously verified weights and a synthetic
// two-colour picture. Reject desktop actions, real frames and external URLs.
const { app, BrowserWindow, desktopCapturer } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { tmpdir } = require("node:os");
const assert = require("node:assert/strict");
const { OnDevice } = require("../app/on-device");
const { testPicture } = require("../app/connections");
const folder = process.argv[2];
if (!folder || process.platform === "linux")
  throw Error("Supply a local model directory on Windows or macOS.");
const profile = fs.mkdtempSync(path.join(tmpdir(), "open-sky-test-"));
app.setPath("userData", profile);
fs.writeFileSync(
  path.join(profile, "preferences.json"),
  JSON.stringify({
    provider: "here",
    onboarded: true,
    voice: false,
    autoListen: false,
    automaticUpdates: false,
    language: "ru",
  }),
);
const start = OnDevice.prototype.start;
const resume = process.argv.includes("--resume");
const keepFocus = process.argv.includes("--keep-focus");
if (keepFocus && process.platform !== "win32")
  throw Error("--keep-focus requires Windows.");
const question =
  "What colors do you see on my screen from left to right? Do not click or type.";
let generations = 0;
const cold = Promise.withResolvers();
let interrupt = false;
let starts = 0;
OnDevice.prototype.start = function () {
  this.server.models = this.folder = path.resolve(folder);
  const ready = start.call(this);
  if (resume && !starts++) {
    interrupt = true;
    return Promise.all([ready, cold.promise]).then(([url]) => url);
  }
  return ready;
};
const native = require("../app/native");
if (resume) native.typing = () => interrupt;
const denied = () => {
  throw Error("Real screen and input are disabled in this test.");
};
require("../app/commands").validate = denied;
desktopCapturer.getSources = denied;
const request = global.fetch;
global.fetch = (url, init) => {
  if (new URL(url).hostname !== "127.0.0.1")
    return Promise.reject(Error("Only loopback allowed"));
  if (init?.method === "POST" && url.endsWith("/v1/chat/completions")) {
    generations++;
    const body = JSON.parse(init.body);
    assert.equal(body.response_format, undefined);
    assert.equal(
      body.messages.at(-1).content.find((part) => part.type === "text").text,
      question,
    );
  }
  return request(url, init);
};
require("../app/main");
app
  .whenReady()
  .then(async () => {
    await wait(1000);
    const win = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith("bar.html"),
    );
    const run = (script) => win.webContents.executeJavaScript(script);
    if (keepFocus) {
      // Simulate the shell refusing the original focus handoff. Leave
      // real keyboard and click detection in place during the request.
      win.blur = win.hide = win.showInactive = () => {};
      win.isFocused = () => true;
      native.focus = () => false;
      console.log("Simulated retained bar focus");
    }
    assert.equal(
      await run('sky.invoke("settings").then(p=>p.provider)'),
      "here",
    );
    await run(
      "globalThis.frameCount=0;media=async()=>{frameCount++;return " +
        JSON.stringify(testPicture) +
        "};0",
    );
    const began = Date.now();
    await run('sky.send("command",' + JSON.stringify(question) + ")");
    if (resume) {
      for (let step = 0; step < 125 && !(await run('mode==="paused"')); step++)
        await wait(80);
      assert.equal(
        await run('mode==="paused" && !$("carry").hidden && frameCount===0'),
        true,
        "Pause during cold start",
      );
      interrupt = false;
      cold.resolve();
      await run('$("carry").click()');
      console.log("Resumed before first capture");
    }
    for (let i = 0; i < 600; i++) {
      await wait(150);
      if (i % 40 === 0)
        console.log(
          "Elapsed",
          Date.now() - began,
          "ms",
          await run('({mode,voice,busy,frameCount,paused:!$("carry").hidden})'),
          "generations",
          generations,
        );
      if (await run('mode==="paused"'))
        throw Error("Input takeover during the model request.");
      const text = await run('$("sheet").innerText');
      if (/(?:красн|red)[\s\S]*?(?:син|blue)/i.test(text)) {
        assert.equal(await run("frameCount"), 1);
        assert.equal(generations, 1);
        console.log("One synthetic frame. Elapsed", Date.now() - began, "ms.");
        console.log(
          "The local model answered the bar in the correct colour order.",
        );
        await run('sky.send("stop")');
        await wait(150);
        app.quit();
        return;
      }
      if (i > 10 && text && (await run('mode==="idle"'))) throw Error(text);
    }
    throw Error("No matching answer in 90s.");
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
