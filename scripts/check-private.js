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
OnDevice.prototype.start = function () {
  this.server.models = this.folder = path.resolve(folder);
  return start.call(this);
};
const denied = () => {
  throw Error("Real screen and input are disabled in this test.");
};
require("../app/commands").validate = denied;
desktopCapturer.getSources = denied;
const request = global.fetch;
global.fetch = (url, init) => {
  if (new URL(url).hostname !== "127.0.0.1")
    return Promise.reject(Error("Only loopback allowed"));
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
    assert.equal(
      await run('sky.invoke("settings").then(p=>p.provider)'),
      "here",
    );
    await run("media=async()=>" + JSON.stringify(testPicture) + ";0");
    await run(
      'sky.send("command","What colors do you see on my screen from left to right?")',
    );
    for (let i = 0; i < 600; i++) {
      await wait(150);
      const text = await run('$("sheet").innerText');
      if (/(?:красн|red)[\s\S]*?(?:син|blue)/i.test(text)) {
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
