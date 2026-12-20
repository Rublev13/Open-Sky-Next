// Opt-in Windows integration test. Start an isolated instance, feed a real
// renderer AudioWorklet from synthetic local TTS and exercise GigaAM, a
// provider's image answer, guarded input, continued listening and Stop.
const { app, BrowserWindow, desktopCapturer, shell } = require("electron");
const { join, resolve } = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { tmpdir } = require("node:os");
const { setTimeout: wait } = require("node:timers/promises");
const { synthetic } = require("./check-gigaam");
const { inspectServer } = require("../app/connections");
const { OnDevice } = require("../app/on-device");
const [provider, model] = process.argv.slice(2);
if (process.argv.includes("--auto"))
  app.getPreferredSystemLanguages = () => ["ru-RU"];
if (
  !["here", "chatgpt", "custom", "ollama"].includes(provider) ||
  (provider !== "chatgpt" && !model)
)
  throw Error(
    "Use here <model folder>, custom <loaded LM Studio ID>, ollama <installed model> or chatgpt.",
  );
const profile = fs.mkdtempSync(join(tmpdir(), "sky-voice-"));
app.setPath("userData", profile);
const customBaseUrl = "http://127.0.0.1:1234/v1";
fs.writeFileSync(
  join(profile, "preferences.json"),
  JSON.stringify({
    provider,
    language: process.argv.includes("--auto") ? "auto" : "ru",
    voice: true,
    localVoice: true,
    autoListen: false,
    onboarded: true,
    automaticUpdates: false,
    reviewMode: "matters",
    ...(provider === "custom"
      ? { customBaseUrl, models: { custom: model } }
      : {}),
    ...(provider === "ollama" ? { models: { ollama: model } } : {}),
  }),
);
delete process.env.OPENSKY_WHISPER_PORT;
require("../app/providers").takeProviderEnvironment(process.env);
const start = OnDevice.prototype.start;
OnDevice.prototype.start = function () {
  assert.equal(provider, "here");
  this.server.models = this.folder = resolve(model);
  return start.call(this);
};
const request = global.fetch;
global.fetch = (url, options) => {
  if (new URL(url).hostname !== "127.0.0.1")
    throw Error("External HTTP is disabled");
  return request(url, options);
};
let denied = 0,
  typing = false;
const blocked = () => {
  denied++;
  throw Error("Real desktop disabled");
};
const driver = require("../app/native");
Object.assign(driver, {
  active: () => null,
  focus: () => 0,
  beginInput() {},
  clicks: () => 0,
  strokes: () => 0,
  typing: () => typing,
  pressing: () => false,
});
for (const key of [
  "click",
  "move",
  "type",
  "press",
  "scroll",
  "pin",
  "unpin",
  "media",
])
  driver[key] = blocked;
desktopCapturer.getSources = blocked;
shell.openExternal = shell.openPath = blocked;
require("../app/controls/front").frontApp = () => null;
require("../app/controls/platform").platformAccess = () => ({
  close() {},
  run: async () => null,
  focus: async () => null,
});
const opened = [];
const states = [];
let stateOfWindow = "normal";
let windowApp = "calculator",
  closedWindows = 0;
const fakeWindow = () => ({
  id: 42,
  pid: 101,
  display: 1,
  app: windowApp,
  state: stateOfWindow,
  min: true,
  max: true,
});
require("../app/windows-state").native = () => ({
  bounds: (rect) => rect,
  foreground: () => 42,
  display: () => 1,
  windows: () => [fakeWindow()],
  snapshot: fakeWindow,
  close(id, pid) {
    if (id !== 42 || pid !== 101 || windowApp !== "chrome") return blocked();
    closedWindows++;
    return true;
  },
  closeStatus: () => "closed",
  show(id, action) {
    if (id !== 42) return blocked();
    stateOfWindow = {
      minimize: "minimized",
      maximize: "maximized",
      restore: "normal",
    }[action];
    states.push(action);
    return true;
  },
});
require("../app/windows-apps").openWindowsApp = async (name) => {
  assert.equal(name, "chrome");
  opened.push(name);
};
const commands = require("../app/commands"),
  validate = commands.validate;
commands.validate = (steps) => {
  if (
    steps.length !== 1 ||
    !["open", "press"].includes(steps[0].action) ||
    !["chrome", "primary+t"].includes(steps[0].text)
  )
    return blocked();
  return validate(steps);
};
const clips = synthetic();
require("../app/main");
app
  .whenReady()
  .then(async () => {
    await wait(1000);
    const win = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith("bar.html"),
    );
    const run = (script) => win.webContents.executeJavaScript(script);
    if (provider === "custom") {
      const discovered = await inspectServer(customBaseUrl, "");
      assert.ok(
        discovered.models.some((m) => m.id === model && m.sees === true),
        "Load an LM Studio vision model first",
      );
      console.log("LM Studio returned a valid image answer for", model);
    }
    if (provider === "ollama") {
      const { discover, verifyOllama } = require("../app/local-services");
      const local = await discover("ollama", fetch, false);
      assert.ok(
        local.models.includes(model),
        "Install a local Ollama vision model first",
      );
      await verifyOllama(model);
      console.log("Ollama discovered a local vision model", model);
    }
    const settings = await run('sky.invoke("settings")');
    assert.equal(settings.hears, "here");
    assert.equal(settings.provider, provider);
    assert.equal(settings.gigaam, true);
    // Use the real renderer capture, downsampling and JPEG path. A test card
    // takes the place of DesktopCapturer, blocked above at the source as well.
    await run(`{
    window.framesUsed=0;
    window.framesChecked=0;
    navigator.mediaDevices.getDisplayMedia=async()=>{
      const source=document.createElement("canvas");
      window.syntheticScreen=source;
      source.width=3840;source.height=2160;
      const ctx=source.getContext("2d");
      ctx.fillStyle="#ff0000";ctx.fillRect(0,0,1920,2160);
      ctx.fillStyle="#0000ff";ctx.fillRect(1920,0,1920,2160);
      const s=source.captureStream(4);
      window.sharedTrack=s.getVideoTracks()[0];
      sharedTrack.requestFrame();
      return s;
    };
    const grab=media;
    media=async(...args)=>{
      framesUsed++;
      const frame=await grab(...args).catch(error=>{window.captureError=error.message;throw error});
      const bytes=Uint8Array.from(atob(frame.split(",")[1]),c=>c.charCodeAt(0));
      const img=await createImageBitmap(new Blob([bytes],{type:"image/jpeg"}));
      window.frameSize=[img.width,img.height];
      if(img.width!==1440 || img.height!==810)throw Error("Wrong frame size");
      const check=document.createElement("canvas");
      check.width=2;check.height=1;
      const ctx=check.getContext("2d");
      ctx.drawImage(img,360,405,1,1,0,0,1,1);
      ctx.drawImage(img,1080,405,1,1,1,0,1,1);
      img.close();
      const p=ctx.getImageData(0,0,2,1).data;
      window.testPixels=Array.from(p);
      if(p[0]<230 || p[2]>25 || p[4]>25 || p[6]<230)throw Error("Wrong pixels");
      framesChecked++;
      return frame;
    };
    window.synth=new AudioContext({sampleRate:16000});
    window.micCount=0;
    navigator.mediaDevices.getUserMedia=async()=>{
      window.fake=synth.createMediaStreamDestination();
      micCount++;
      return fake.stream;
    };
    0
  }`);
    await run("beginVoice(true)");
    const state =
      '({mode,voice,busy,audioReady,framesUsed,stop:!$("stop").hidden,carry:!$("carry").hidden,reply:$("sheet").innerText})';
    async function until(predicate, duration = 15000) {
      const limit = Date.now() + duration;
      let data;
      do {
        await wait(80);
        data = await run(state);
        if (predicate(data)) return data;
        if (data.carry || data.mode === "paused") break;
      } while (Date.now() < limit);
      throw Error("Unexpected voice UI: " + JSON.stringify(data).slice(0, 320));
    }
    await until((s) => s.voice && s.audioReady && s.stop);
    async function say(index) {
      const b64 = clips[index].toString("base64");
      await run(
        '(async()=>{await synth.resume();const pcm=new Int16Array(Uint8Array.from(atob("' +
          b64 +
          '"),c=>c.charCodeAt(0)).buffer);const samples=synth.createBuffer(1,pcm.length,16000);samples.copyToChannel(Float32Array.from(pcm,n=>n/32768),0);const src=synth.createBufferSource();src.buffer=samples;src.connect(fake);return new Promise(done=>{src.onended=()=>done(true);src.start()})})()',
      );
    }
    await say(0);
    await until((s) => s.voice && s.stop && !s.busy && opened.length === 1);
    for (const index of [12, 13, 14]) {
      await say(index);
      await until(
        (s) =>
          s.voice &&
          s.stop &&
          !s.busy &&
          !s.carry &&
          states.length === index - 11,
      );
    }
    assert.deepEqual(states, ["minimize", "maximize", "restore"]);
    windowApp = "chrome";
    // A clipped name must never be treated as an instruction to operate
    // on that other window. The following full commands must still work.
    for (const index of [58, 59]) {
      await say(index);
      await until(
        (s) =>
          s.voice &&
          s.stop &&
          !s.busy &&
          !s.carry &&
          /Повторите команду/.test(s.reply) &&
          s.framesUsed === 0,
      );
      assert.equal(closedWindows, 0);
      assert.deepEqual(states, ["minimize", "maximize", "restore"]);
    }
    console.log(
      "Incomplete window commands prompted for a target without input or a pause",
    );
    await run(
      'sky.invoke("set","commandPhrases",{id:"close.chrome",phrases:["Закончи просмотр"]})',
    );
    for (const [index, count] of [
      [33, 1],
      [50, 2],
    ]) {
      await say(index);
      await until(
        (s) =>
          s.voice &&
          s.stop &&
          !s.busy &&
          !s.carry &&
          closedWindows === count &&
          s.framesUsed === 0,
      );
    }
    console.log(
      "Close Chrome and a personal phrase ran locally, with no screen requested",
    );
    windowApp = "calculator";
    typing = true;
    await say(5);
    await until(
      (s) =>
        s.voice &&
        !s.busy &&
        s.mode === "listening" &&
        s.stop &&
        !s.carry &&
        /Слушаю/i.test(s.reply),
    );
    await say(2);
    const answer = await until(
      (s) => s.voice && s.stop && !s.busy && /222 \+ 33 = 255/.test(s.reply),
    );
    assert.equal(answer.framesUsed, 0);
    typing = false;
    if (settings.screens.length > 1) {
      await say(7);
      await until(
        (s) =>
          s.voice &&
          s.stop &&
          !s.busy &&
          s.framesUsed === 0 &&
          /Экран 2/.test(s.reply),
      );
      const second = (await run('sky.invoke("settings")')).screens[1];
      assert.ok(second.selected);
      assert.equal(
        require("electron").screen.getDisplayMatching(win.getBounds()).id,
        second.id,
      );
    }
    await say(4);
    const vision = await until(
      (s) => s.voice && s.stop && !s.busy && s.framesUsed > 0 && s.reply,
      120000,
    );
    assert.equal(
      await run("framesChecked"),
      vision.framesUsed,
      JSON.stringify([
        vision,
        await run("[window.frameSize,window.testPixels,window.captureError]"),
      ]),
    );
    assert.match(vision.reply, /(?:красн|red)[\s\S]*?(?:син|blue)/i);
    assert.equal(vision.carry, false);
    if (settings.screens.length > 1) {
      await say(8);
      await until(
        (s) => s.voice && s.stop && !s.busy && /Основной экран/.test(s.reply),
      );
      assert.ok((await run('sky.invoke("settings")')).screens[0].selected);
      assert.ok(
        await run(
          'sharedTrack.readyState==="ended" && !display && context.state==="running"',
        ),
      );
      assert.equal(
        require("electron").screen.getDisplayMatching(win.getBounds()).id,
        settings.screens[0].id,
      );
      console.log("Switched displays twice without restarting the microphone");
      if (process.argv.includes("--layout")) {
        const { screen } = require("electron");
        const [main, second] = settings.screens;
        const layout = screen.getAllDisplays();
        assert.equal(layout.length, 2, "--layout needs exactly two displays");
        const a = layout.find((d) => d.id === main.id).bounds;
        const b = layout.find((d) => d.id === second.id).bounds;
        const change = async (clip, target) => {
          await say(clip);
          await until(
            (s) =>
              s.voice &&
              !s.busy &&
              !s.carry &&
              s.stop &&
              (target.main ? /Основной экран/ : /Экран 2/).test(s.reply),
          );
          assert.equal(
            screen.getDisplayMatching(win.getBounds()).id,
            target.id,
          );
          const prefs = await run('sky.invoke("settings")');
          assert.deepEqual(
            prefs.screens.filter((d) => d.selected).map((d) => d.id),
            [target.id],
          );
          assert.equal(await run("framesUsed"), vision.framesUsed);
          assert.equal(await run("micCount"), 1);
        };
        const [go, back] =
          b.x + b.width <= a.x
            ? [21, 22]
            : a.x + a.width <= b.x
              ? [22, 21]
              : b.y + b.height <= a.y
                ? [31, 32]
                : a.y + a.height <= b.y
                  ? [32, 31]
                  : [];
        assert.ok(go && back, "Display edges overlap");
        await change(go, second);
        await change(back, main);
        console.log("Directional screen selection verified", go, back);
        const resolution = (d) => {
          const [w, h] = [d.width, d.height].sort((a, b) => b - a);
          if (Math.abs(w - 3840) <= 1 && Math.abs(h - 2160) <= 1) return 24;
          if (Math.abs(w - 1920) <= 1 && Math.abs(h - 1080) <= 1) return 25;
        };
        if (
          resolution(main) &&
          resolution(second) &&
          resolution(main) !== resolution(second)
        ) {
          await change(resolution(second), second);
          await change(resolution(main), main);
          console.log("4K and Full HD voice selection verified");
        }
      }
    }
    await say(0);
    await until((s) => s.voice && s.stop && !s.busy && opened.length === 2);
    assert.equal(await run("micCount"), 1);
    await run('sky.invoke("set","autoListen",true)');
    await until((s) => s.voice && !s.busy && s.mode === "listening");
    await run(
      'document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"8",bubbles:true}))',
    );
    await until((s) => !s.voice && !s.busy && !s.stop);
    assert.ok(await run('input.value==="8" && !context && !stream'));
    await run('input.value+="*7";$("command").requestSubmit();0');
    await until(
      (s) =>
        s.voice &&
        s.audioReady &&
        s.stop &&
        !s.busy &&
        /8 × 7 = 56/.test(s.reply),
      30000,
    );
    assert.equal(await run("micCount"), 2);
    // Help is a local command. Release the microphone while editing, then
    // resume only the already running automatic local session on return.
    const beforeHelp = await run("framesUsed");
    await say(49);
    await until((s) => !s.voice && !s.stop && !s.busy);
    assert.ok(
      await run(
        'page === "commands" && !stream && !context && !$("settings").hidden',
      ),
    );
    await run("closeSettings();0");
    await until((s) => s.voice && s.stop && s.audioReady && !s.busy);
    assert.equal(await run("framesUsed"), beforeHelp);
    assert.equal(await run("micCount"), 3);
    console.log(
      "Voice help released audio during editing and listened again on return",
    );
    await say(6);
    await until((s) => !s.voice && !s.busy && !s.stop && !s.carry);
    assert.equal(await run("!stream && !context && !display"), true);
    await run('input.value="8*7";$("command").requestSubmit();0');
    await until((s) => !s.voice && !s.busy && /8 × 7 = 56/.test(s.reply));
    assert.equal(await run("micCount"), 3);
    if (provider === "here") {
      const before = await run("framesUsed");
      await run(
        `openSettings("voice");[...$("settings").querySelectorAll("button, .ln")].find(b=>b.textContent.startsWith(tr("Test my microphone"))).click()`,
      );
      await until((s) => s.voice && s.audioReady && s.stop);
      const trial = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith("setup.html"),
      );
      assert.ok(trial);
      await say(0);
      const untilHeard = Date.now() + 9000;
      while (
        !(await trial.webContents.executeJavaScript(
          '/хром|chrome/i.test(document.getElementById("sub").textContent)',
        ))
      ) {
        if (Date.now() > untilHeard)
          throw Error("No recognized words in local trial");
        await wait(100);
      }
      assert.equal(await run("framesUsed"), before);
      assert.equal(opened.length, 2);
      trial.close();
      await until((s) => !s.voice && !s.busy && !s.stop);
      assert.ok(await run('!stream && !context && !display && page==="voice"'));
      console.log(
        "Settings microphone test transcribed a shortcut without executing it",
      );
    }
    assert.deepEqual(opened, ["chrome", "chrome"]);
    // Choosing an on-device or subscription model should leave the visible
    // bar listening locally again without clicking the microphone. Never
    // start it while editing Settings or after an explicit opt-out.
    const switchTo =
      provider === "here"
        ? { connection: "chatgpt", model: "gpt-6.1-terra" }
        : { connection: "here", model: "qwen3-vl-2b" };
    const count = await run("micCount");
    const frames = await run("framesUsed");
    await run('closeSheet();show("idle");openSettings("ai");0');
    await run('sky.invoke("connect",' + JSON.stringify(switchTo) + ")");
    assert.ok(await run('!voice && !stream && !$("settings").hidden'));
    await run("closeSettings();0");
    await until((s) => s.voice && s.audioReady && s.stop && !s.busy);
    await say(12);
    await until((s) => s.voice && !s.busy && states.length === 4);
    assert.equal(states[3], "minimize");
    await say(6);
    await until((s) => !s.voice && !s.busy && !s.stop && !s.carry);
    assert.equal(await run("micCount"), count + 1);
    assert.equal(await run("framesUsed"), frames);
    await run('sky.invoke("set","autoListen",false)');
    const back =
      provider === "here"
        ? { connection: "here", model: "qwen3-vl-2b" }
        : { connection: "chatgpt", model: "gpt-6.1-terra" };
    await run('sky.invoke("connect",' + JSON.stringify(back) + ")");
    await wait(350);
    assert.ok(await run("!voice && !stream && !context"));
    assert.equal(await run("micCount"), count + 1);
    console.log(
      "Switching providers resumes local listening on return and respects opt-out",
    );
    assert.equal(denied, 0);
    console.log(
      "Voice integration passed",
      provider,
      "GigaAM, Chrome twice, minimize/maximize/restore, blocked keys, math, 4K test card, spoken Stop",
    );
    await run("synth.close()");
    app.quit();
  })
  .catch((e) => {
    console.error(e.stack);
    app.exit(1);
  });
