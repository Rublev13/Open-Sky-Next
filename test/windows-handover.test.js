const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const guard = require("../app/input-guard");
const visibility = require("../app/visibility");
const { Subscription } = require("../app/codex");
const { setImmediate: tick } = require("node:timers/promises");

// Run the real request, review and input code on a simulated desktop.
// The Linux fixtures below share the clock and the voice provider stubs.
// Time only passes while Opensky waits, so every race here happens every time.
const [ENTER, SHIFT, CTRL, A, N] = [13, 16, 17, 65, 78];
function desktop(t, { locale = "en", gap = 8, session } = {}) {
  const state = {
    now: 0,
    gap, // How long Windows names no window while another one takes over.
    front: "bar",
    barFocused: true,
    down: new Set(),
    strokes: 0,
    clicks: 0, // How often the person pressed a mouse button.
    frame: 1,
    sent: [],
    opened: [],
    ended: [],
    marks: [],
    frames: 0,
    remote: 0,
  };
  const events = [];
  // Something that happens on the desktop, `ms` from now.
  state.later = (ms, run) => {
    events.push({ at: state.now + ms, run });
    events.sort((a, b) => a.at - b.at);
  };
  const pass = async (ms = 0) => {
    const until = state.now + ms;
    while (events[0]?.at <= until) {
      const { at, run } = events.shift();
      state.now = Math.max(state.now, at);
      run();
    }
    state.now = Math.max(state.now, until);
  };
  t.mock.method(performance, "now", () => state.now);
  // Windows names no window until the new one has taken the keyboard, except
  // for the taskbar, which has it for a moment in between.
  state.switchTo = (window) => {
    state.front = null;
    state.barFocused = false;
    const turn = (state.turn = {});
    const passes = (window, ms) =>
      state.later(ms, () => {
        if (state.turn === turn) state.front = window;
      });
    if (state.gap < Infinity) {
      passes("taskbar", state.gap / 3);
      passes(null, (state.gap * 2) / 3);
    }
    state.later(state.gap, () => {
      if (state.turn === turn) state.front = window;
    });
    return 1;
  };
  const held = guard.windowsKeyboard((key) =>
    state.down.has(key) ? -32768 : 0,
  );
  const time = { delay: pass, now: () => state.now };
  const driver = {
    active: () => state.front,
    passing: (window) => window === "taskbar",
    // A press that brought another window to the front shows only while it's down.
    clicks: () => {
      if (state.down.has(1) && !state.counted) state.clicks++;
      state.counted = state.down.has(1);
      return state.clicks;
    },
    strokes: () => state.strokes,
    focus: (window) => state.switchTo(state.lands ?? window),
    typing: () => guard.windowsTyping(held),
    beginInput: held.begin,
    pressing: () => [1, 2, 4].some((button) => held(button) < 0),
    enterHeld: () => held(ENTER) < 0,
    heldKeys: () => [...guard.windowsKeys(held)],
    waitForEnterRelease: (options) =>
      guard.waitForEnterRelease(held, { ...time, ...options }),
    waitForApprovalRelease: (options) =>
      guard.waitForApprovalRelease(held, { ...time, ...options }),
    press: (key) => state.sent.push([state.front, key]),
    media: (name) => (state.media ??= []).push(name),
    type: (text) => {
      state.sent.push([state.front, text]);
      state.onType?.(text);
    },
    cursorPixels: () => ({ x: 500, y: 500 }),
    move() {},
    click: () => {
      state.sent.push(["click"]);
      state.clicks++; // Windows counts Open Sky Next's own presses too.
      state.onClick?.();
    },
  };
  const bar = {
    isDestroyed: () => false,
    isFocused: () => state.barFocused,
    isVisible: () => true,
    blur() {
      // Windows can leave the bar focused after this.
      if (!state.stubborn) state.switchTo("next");
    },
    hide: () => state.switchTo("next"),
    showInactive() {},
    webContents: {
      send(_, name, data) {
        if (name === "end") state.ended.push({ ...data.notice, ...data });
      },
    },
  };
  const ipcMain = new EventEmitter();
  const handlers = new Map();
  ipcMain.handle = (name, fn) => handlers.set(name, fn);
  const event = { sender: bar.webContents };
  state.send = (name, ...args) => ipcMain.emit(name, event, ...args);
  state.invoke = (name, ...args) => handlers.get(name)(event, ...args);
  const bounds = { x: 0, y: 0, width: 1000, height: 1000 };
  const position = () => ({ x: state.x ?? 500, y: 500 });
  const mocks = {
    electron: {
      app: {
        requestSingleInstanceLock: () => false,
        commandLine: { appendSwitch() {} },
        quit() {},
        on() {},
      },
      shell: { openExternal: async (url) => state.opened.push(url) },
      ipcMain,
      globalShortcut: {
        register() {},
        unregister() {},
        isRegistered: () => false,
      },
      screen: {
        getPrimaryDisplay: () => ({ id: 1, bounds }),
        getAllDisplays: () => state.displays ?? [{ id: 1, bounds }],
        getCursorScreenPoint: position,
        dipToScreenPoint: (point) => point,
        dipToScreenRect: (_, rect) => state.toPixels?.(rect) ?? rect,
      },
    },
    // Nothing really opens.
    "node:child_process": {
      ...require("node:child_process"),
      spawn(file) {
        (state.launched ??= []).push(require("node:path").win32.basename(file));
        const child = new EventEmitter();
        child.unref = () => {};
        queueMicrotask(() => child.emit("spawn"));
        return child;
      },
    },
    "./native": driver,
    "./linux": {
      linux: () =>
        Object.assign(driver, {
          gnome: session === "GNOME",
          portal: { bounds },
          cursor: position,
          ready: () => true,
          monitor: async () => bounds,
          async release() {},
          async open() {},
        }),
    },
    "./windows-state": {
      native: () => {
        const snap = (id) => ({
          id,
          pid: state.wheelPid ?? 188,
          display: 1,
          app: state.windowApp || "calculator",
          state: state.windowState || "normal",
          max: true,
          min: true,
        });
        return {
          display: () => 1,
          bounds: (rect) => (state.monitor ? state.monitor(rect) : rect),
          foreground: () => (state.window ? state.front : "calc"),
          client: () => state.window,
          rootAt: (at) => state.over?.(at),
          snapshot: snap,
          windows: () => [snap("calc")],
          close(id, pid) {
            assert.equal(id, "calc");
            assert.equal(pid, 188);
            (state.changed ??= []).push("close");
            return true;
          },
          closeStatus: () => state.closeStatus || "closed",
          show(id, action) {
            assert.equal(id, "calc");
            (state.changed ??= []).push(action);
            state.windowState = {
              minimize: "minimized",
              maximize: "maximized",
              restore: "normal",
            }[action];
            return true;
          },
        };
      },
    },
    "./windows-apps": {
      systemProgram: require("../app/windows-apps").systemProgram,
      windowsApps: require("../app/windows-apps").windowsApps,
      openWindowsApp: async (name) => state.opened.push(name),
    },
    "./windows-calculator": {
      activeCalculatorWindow: (w) => w,
      async useCalculator(math) {
        (state.calculations ??= []).push([
          math.expression,
          math.foregroundOnly,
        ]);
        return true;
      },
    },
    "./visibility": {
      ...visibility,
      letGo: (...args) => visibility.letGo(...args, "win32"),
    },
    "./updates": { Updates: class {} },
    "./codex": {
      Subscription: class {
        constructor(key, options) {
          if (!state.realSpeech) return;
          class FakeCodex {
            account() {
              return true;
            }
            async request(method) {
              if (method === "model/list")
                return {
                  data: [{ model: "test", inputModalities: ["image"] }],
                };
              if (method === "thread/start") return { thread: { id: "test" } };
              state.remote++;
              throw Error("Unexpected provider turn");
            }
            close() {}
          }
          return new Subscription(
            key,
            { ...options, selected: undefined },
            FakeCodex,
          );
        }
        async ask(text) {
          state.question = text;
        }
      },
    },
    "./controls/platform": {
      platformAccess: () => ({
        close() {},
        run: async (op, args) => state[op]?.(args) ?? null,
      }),
    },
    "./controls/front": {
      ...require("../app/controls/front"),
      frontApp: () =>
        state.front && {
          id: state.app ?? state.front,
          name: state.front,
        },
    },
    "./controls/review": {
      reviewing: () => false,
      patchMatches: (a, b) => a === b,
      async approve(proposal, __, { onShortcut }) {
        state.proposal = proposal;
        state.asked = true;
        if (state.answer === "keys") onShortcut();
        state.onAnswer?.();
        return true;
      },
    },
    "node:timers/promises": { setTimeout: pass },
  };
  const filename = require.resolve("../app/main");
  const load = createRequire(filename);
  const boot = compileFunction(
    readFileSync(filename, "utf8") +
      `\nconfig = { provider: "google", reviewMode: "all" };
      bar = state.bar;
      locale = state.locale;
      previous = "editor";
      visibility = { park: () => false, restore() {} };
      overlay = { isDestroyed: () => false, isVisible: () => true, hide() {},
        setBounds() {}, showInactive() {}, setContentProtection() {},
        webContents: { send: (_, mark) => {if(mark){ state.marks.push(mark.text); (state.marked??=[]).push(mark); }} } };
      guard.read = async () => String(state.frame);
      guard.delay = delay;
      live = { rate: 16000, interrupt: cancel, close() {},
        async ask(text) { state.question = text; arm(); } };
      return {
        run, act, stop, arm, finish, rested, choose,
        aliases(phrases){config.commandPhrases=phrases;},
        reviews(level){config.reviewMode=level;},
        screenProbe() {
          refreshSettings=()=>{state.screens=workScreen.options()};
          refreshSettings();
          const create=connect;
          connect=()=>{
            if(live)return live;
            const client=create();
            const ask=client.ask.bind(client);
            client.ask=async(text,...args)=>{
              if(text==null)return ask(text,...args);
              state.query={screen:workScreen.display().id,text};
              client.done("Screen checked");
            };
            client.voiceReady=async()=>client.ready;
            if(client.speech)client.speech.recognize=async()=>state.transcript;
            return client;
          };
        },
        workOn(id) {
          workScreen.choose(id);
          guard.access.focus = async () => state.focused?.();
        },
        pointerClock() { pointer.delay = delay; },
        screenOptions: () => workScreen.options(),
        runDisconnected(text) {
          live = null;
          config.provider = "chatgpt";
          return run(text);
        },
        // The AI gets a picture first.
        async look() {
          const frame = await guard.read();
          guard.saw(frame, guard.hands());
          await guard.observe(frame);
        },
        listen: (automatic = false) => startListening(epoch, automatic),
        async visionOnly(){
          state.realSpeech=true;
          config={provider:"chatgpt",voice:true,localVoice:false};
          live=null;
          return startListening(epoch,false);
        },
        async startSpeech(provider, automatic = true) {
          state.realSpeech = true;
          config = {provider, language:"ru", localVoice:true, autoListen:true,
            customBaseUrl:"http://127.0.0.1:1234/v1", reviewMode:"matters" };
          live = null;
          const client = connect();
          await client.ready;
          client.voiceReady = async () => {};
          client.frame = async () => {
            state.frames++;
            throw Error("Unexpected screenshot");
          };
          client.server = provider === "chatgpt" ? client.server :
            async () => { state.remote++; throw Error("Unexpected model request") };
          client.request = async () => { state.remote++; throw Error("Unexpected network request") };
          client.speech.recognize = async () => state.transcript;
          await startListening(epoch, automatic);
          return client;
        },
        audio: (bytes) => ipcMain.emit("audio", {}, bytes),
        barFocused: () => barFocused(),
        barTyped: (input) => barTyped(input),
        barMouse: (type) => barMouse(null, { type }),
        set busy(value) { busy = value; },
        get voice() { return voice; },
        get pending() { return busy && !request; },
        get resumeId(){return typedVoice?.id;},
        disableAutomatic(){config.autoListen=false;},
      };`,
    [
      "require",
      "process",
      "state",
      "setTimeout",
      "setInterval",
      "clearInterval",
    ],
    { filename },
  );
  const api = boot(
    (name) => mocks[name] ?? load(name),
    {
      platform: session ? "linux" : "win32",
      env: {},
      argv: session === "GNOME" ? ["--ozone-platform=x11"] : [],
    },
    Object.assign(state, { bar, locale }),
    () => {},
    (tick, ms) => {
      const timer = {};
      // The slow ones only run when a test says so.
      if (ms > 10) state.tick = tick;
      else
        (function next() {
          state.later(ms, () => timer.over || (tick(), next()));
        })();
      return timer;
    },
    (timer) => timer && (timer.over = true),
  );
  return Object.assign(state, { driver, api, pass });
}
// Press Enter in the bar and hold it as long as people do.
function submit(desk, text, { hold = 90, keys = [ENTER] } = {}) {
  for (const key of keys) desk.down.add(key);
  desk.later(hold, () => desk.down.delete(ENTER));
  return desk.api.run(text);
}
const ends = (desk) => desk.ended.map(({ kind }) => kind);

// Exercise the real speech detector, client callbacks, app and input guard.
// Only the transcript, provider transport and desktop are synthetic.
async function say(desk, transcript, quiet = 13) {
  desk.transcript = transcript;
  for (let i = 0; i < 10; i++) desk.api.audio(Buffer.alloc(640, 12));
  await desk.pass(60);
  for (let i = 0; i < quiet; i++) desk.api.audio(Buffer.alloc(640));
  await tick();
  await tick();
}

// Windows can activate the bar between speech onset and the local
// transcript when a different window closes. No person clicked the bar.
async function focusDuringSpeech(desk, transcript, input = "") {
  const recognition = Promise.withResolvers();
  desk.transcript = recognition.promise;
  for (let i = 0; i < 10; i++) desk.api.audio(Buffer.alloc(640, 12));
  await desk.pass(60);
  desk.barFocused = true;
  desk.front = "bar";
  desk.api.barFocused();
  if (input === "click") desk.clicks++;
  if (input === "stroke") desk.strokes++;
  if (input.startsWith("mouse")) desk.api.barMouse(input);
  if (input === "key") desk.api.barTyped({ type: "keyDown" });
  if (input === "held") desk.down.add(A);
  for (let i = 0; i < 45; i++) desk.api.audio(Buffer.alloc(640));
  await tick();
  if (input === "stop") desk.api.stop();
  if (input === "slow") await desk.tick();
  recognition.resolve(transcript);
  await tick();
  await tick();
}
for (const provider of ["here", "ollama", "custom", "chatgpt"]) {
  for (const session of ["GNOME", "X11"])
    test(
      session +
        " " +
        provider +
        " can listen after an interrupted first transcript",
      async (t) => {
        const d = desktop(t, { session, locale: "ru" });
        const client = await d.api.startSpeech(provider);
        const recognition = Promise.withResolvers();
        let started = false;
        const recognize = client.speech.recognize;
        client.speech.recognize = (...args) => {
          started = true;
          return recognize(...args);
        };
        await say(d, recognition.promise, 45);
        await d.pass(200);
        assert.ok(started && d.api.pending);
        assert.equal(d.barFocused, false);
        await d.tick();
        d.x = 700;
        await d.tick();
        await tick();
        assert.deepEqual(ends(d), ["note"]);
        assert.match(d.ended[0].text, /Слушаю/i);
        assert.ok(d.api.voice && !d.api.pending && !client.closed);
        // The late result must not operate on the document. Only the two
        // fresh utterances below are allowed to send page keys.
        recognition.resolve("Страница вниз.");
        await tick();
        await tick();
        assert.deepEqual(d.sent, []);
        await say(d, "Страница вниз.", 45);
        await say(d, "Страница вверх.", 45);
        assert.deepEqual(d.sent, [
          ["next", "pagedown"],
          ["next", "pageup"],
        ]);
        assert.equal(d.remote + d.frames, 0);
        assert.equal(d.api.voice, true);
        d.api.stop();
        assert.equal(d.api.voice, false);
      },
    );

  test(
    provider +
      " asks for the missing voice target and accepts the next complete request",
    async (t) => {
      const d = twoScreens(t);
      d.windowApp = "chrome";
      await d.api.startSpeech(provider);
      // A synthesized “Разверни WhatsApp” lost the entire application name.
      // An active browser must never inherit that instruction.
      for (const phrase of [
        "Разверни.",
        "Разверни окно.",
        "Сверни окно.",
        "Восстанови окно.",
        "Закрой окно.",
        "Закрой приложение.",
        "Сверни, пожалуйста!",
        "Восстанови",
        "Опен Скай Некст, закрой.",
        "Открой",
        "Переключись на",
        "Please maximize.",
        "Close",
        "Close the window.",
      ]) {
        await say(d, phrase, 45);
        assert.equal(d.ended.at(-1)?.kind, "reply", phrase);
        assert.match(d.ended.at(-1)?.text, /current window|программ|окно/u);
        assert.equal(d.changed, undefined, phrase);
        assert.equal(d.launched, undefined, phrase);
        assert.deepEqual(d.opened, [], phrase);
        assert.deepEqual(d.sent, [], phrase);
        assert.equal(d.frames + d.remote, 0);
        assert.equal(d.api.voice, true);
      }
      await say(d, "Разверни окно Хрома.", 45);
      assert.deepEqual(d.changed, ["maximize"]);
      assert.equal(d.api.voice, true);
      d.api.stop();
    },
  );
  test(
    provider +
      " accepts a spoken Russian launch after automatic bar activation",
    async (t) => {
      for (const [phrase, id] of [
        ["Открой Гугл Хром.", "chrome"],
        ["Открой Хром.", "chrome"],
        ["Открой приложение Калькулятор", "calc.exe"],
        ["Открой Блокнот.", "notepad.exe"],
      ]) {
        const d = twoScreens(t);
        await d.api.startSpeech(provider);
        await focusDuringSpeech(d, phrase);
        assert.deepEqual([...d.opened, ...(d.launched ?? [])], [id], phrase);
        assert.deepEqual(d.sent, []);
        assert.equal(d.frames + d.remote, 0);
        assert.equal(d.api.voice, true);
        d.api.stop();
      }
    },
  );
  test(
    provider +
      " still reviews an explicit window close after silent activation",
    async (t) => {
      const d = twoScreens(t);
      d.windowApp = "chrome";
      await d.api.startSpeech(provider);
      d.api.reviews("all");
      await focusDuringSpeech(d, "Закрой Google Chrome.");
      assert.equal(d.asked, true);
      assert.equal(d.proposal.step.action, "close_window");
      assert.deepEqual(d.changed, ["close"]);
      assert.equal(d.api.voice, true);
      d.api.stop();
    },
  );
  test(
    provider +
      " accepts a named app command after a Windows focus event alone during speech",
    async (t) => {
      for (const [request, result, input] of [
        ["Сверни калькулятор.", "minimize", "mouseMove"],
        ["Разверни калькулятор.", "maximize", "slow"],
        ["Открой Google Chrome.", "open", ""],
        ["Закрой Google Chrome.", "close", "slow"],
      ]) {
        const d = twoScreens(t);
        if (result === "close") d.windowApp = "chrome";
        await d.api.startSpeech(provider);
        await focusDuringSpeech(d, request, input);
        if (result === "open") assert.deepEqual(d.opened, ["chrome"]);
        else assert.deepEqual(d.changed, [result], request);
        assert.equal(d.api.voice, true);
        assert.deepEqual(d.sent, []);
        assert.equal(d.frames + d.remote, 0);
        d.api.stop();
      }
    },
  );
  test(
    provider +
      " preserves Stop, real takeover and target checks after a returning focus",
    async (t) => {
      for (const [phrase, input] of [
        ["Сверни окно.", ""],
        ["Открой новую вкладку.", ""],
        ["Закрой Google Chrome.", "click"],
        ["Закрой Google Chrome.", "stroke"],
        ["Закрой Google Chrome.", "mouseDown"],
        ["Закрой Google Chrome.", "mouseWheel"],
        ["Закрой Google Chrome.", "key"],
        ["Сверни калькулятор.", "held"],
        ["Закрой Google Chrome.", "stop"],
      ]) {
        const d = twoScreens(t);
        if (phrase.includes("Chrome")) d.windowApp = "chrome";
        await d.api.startSpeech(provider);
        await focusDuringSpeech(d, phrase, input);
        assert.equal(d.api.voice, input !== "stop", input || phrase);
        assert.equal(d.changed, undefined);
        assert.deepEqual(d.opened, []);
        assert.deepEqual(d.sent, []);
        d.api.stop();
      }
    },
  );
}

for (const provider of ["here", "ollama", "custom", "chatgpt"]) {
  test(
    provider +
      " closes Chrome by name, accepts a personal phrase and keeps listening",
    async (t) => {
      const desk = twoScreens(t);
      desk.windowApp = "chrome";
      await desk.api.startSpeech(provider);
      desk.api.aliases({
        "close.chrome": ["Финиш браузера"],
        "open.chrome": ["Время интернета"],
      });
      await say(desk, "Закрой Google Chrome.", 45);
      await say(desk, "Финиш браузера!", 45);
      assert.deepEqual(desk.changed, ["close", "close"]);
      assert.equal(desk.asked, undefined);
      desk.closeStatus = "dialog";
      await say(desk, "Закрой окно Хрома.", 45);
      assert.match(desk.ended.at(-1)?.text, /ответа/);
      await say(desk, "Время интернета.", 45);
      assert.deepEqual(desk.opened, ["chrome"]);
      assert.deepEqual(desk.sent, []);
      assert.equal(desk.frames + desk.remote, 0);
      assert.equal(desk.api.voice, true);
      desk.api.stop();
    },
  );
  test(
    provider +
      " accepts named actions locally without keying a different application",
    async (t) => {
      const desk = desktop(t);
      await desk.api.startSpeech(provider);
      desk.api.aliases({ "tabs.close": ["Убери страницу"] });
      desk.app = "notepad.exe";
      await say(desk, "Убери страницу.", 45);
      assert.deepEqual(desk.sent, []);
      assert.equal(desk.api.voice, true);
      desk.app = "chrome.exe";
      await say(desk, "Закрой вкладку.", 45);
      await say(desk, "Убери страницу.", 45);
      await say(desk, "Переключись на третью вкладку.", 45);
      assert.deepEqual(
        desk.sent.map((pair) => pair[1]),
        ["primary+w", "primary+w", "primary+3"],
      );
      desk.app = "powershell.exe";
      await say(desk, "Вставь текст.", 45);
      assert.equal(desk.sent.length, 3);
      await say(desk, "Следующий трек.", 45);
      assert.deepEqual(desk.media, ["next"]);
      desk.down.add(A);
      await say(desk, "Сделай тише.", 45);
      assert.deepEqual(desk.media, ["next"]);
      assert.equal(desk.frames + desk.remote, 0);
      assert.ok(desk.api.voice);
      desk.api.stop();
    },
  );
  test(
    provider +
      " can show one follow-up sum in a Calculator just requested by voice",
    async (t) => {
      const desk = desktop(t);
      await desk.api.startSpeech(provider);
      await say(desk, "Открой калькулятор.");
      await say(desk, "Сколько будет восемь плюс девять?", 45);
      assert.deepEqual(desk.calculations, [["8+9", true]]);
      assert.equal(desk.ended.at(-1)?.text, "8 + 9 = 17");
      await say(desk, "Сколько будет восемь плюс девять?", 45);
      await say(desk, "Открой калькулятор.");
      await say(desk, "Открой Хром.");
      await say(desk, "Сколько будет восемь плюс девять?", 45);
      assert.equal(desk.calculations.length, 1);
      assert.equal(desk.frames + desk.remote, 0);
      assert.ok(desk.api.voice);
      desk.api.stop();
    },
  );
  test(
    provider +
      " resizes a window on a spoken request without remote inference, screen or keyboard input",
    async (t) => {
      const desk = twoScreens(t);
      await desk.api.startSpeech(provider);
      await say(desk, "Сверни окно калькулятора.", 45);
      await say(desk, "Разверни калькулятор на весь экран.", 45);
      await say(desk, "Восстанови размер окна.", 45);
      assert.deepEqual(desk.changed, ["minimize", "maximize", "restore"]);
      assert.deepEqual(ends(desk), ["done", "done", "done"]);
      assert.equal(desk.api.voice, true);
      desk.down.add(A);
      await say(desk, "Сверни калькулятор.", 45);
      assert.equal(desk.changed.length, 3);
      assert.equal(desk.api.voice, true);
      assert.equal(desk.frames + desk.remote, 0);
      assert.equal(desk.question, undefined);
      assert.deepEqual(desk.sent, []);
      desk.api.stop();
    },
  );
  test(
    provider +
      " forgets the previous display and answers a spoken question on a specifically requested screen",
    async (t) => {
      const desk = twoScreens(t);
      const old = await desk.api.startSpeech(provider);
      desk.api.screenProbe();
      await say(desk, "Переключись на основной экран.", 45);
      assert.ok(old.closed);
      assert.ok(desk.screens[0].selected);
      assert.equal(desk.query, undefined);
      assert.equal(desk.frames + desk.remote, 0);
      await say(desk, "Что видно на втором мониторе?", 45);
      assert.ok(desk.screens[1].selected);
      assert.deepEqual(desk.query, { screen: 2, text: "Что видно на экране?" });
      assert.equal(desk.api.voice, true);
      assert.deepEqual(desk.sent, []);
      assert.deepEqual(ends(desk), ["note", "reply"]);
      desk.api.stop();
    },
  );
  test(
    provider +
      " handles repeated spoken arithmetic offline even without a keyboard target",
    async (t) => {
      const desk = twoScreens(t);
      await desk.api.startSpeech(provider);
      desk.focused = () => null;
      desk.down.add(A);
      await say(desk, "Посчитай 222 + 33.", 45);
      assert.equal(desk.ended.at(-1)?.text, "222 + 33 = 255");
      desk.down.delete(A);
      await say(desk, "Сколько будет 8 умножить на 7?", 45);
      assert.equal(desk.ended.at(-1).text, "8 × 7 = 56");
      assert.deepEqual(ends(desk), ["reply", "reply"]);
      assert.deepEqual(desk.opened, []);
      assert.deepEqual(desk.sent, []);
      assert.equal(desk.remote + desk.frames, 0);
      assert.equal(desk.api.voice, true);
      desk.api.stop();
    },
  );
  test(
    provider +
      " opens Chrome by voice twice with no focused window on the shared display",
    async (t) => {
      const desk = twoScreens(t);
      const client = await desk.api.startSpeech(provider);
      assert.equal(desk.api.voice, true);
      await say(desk, "Открой Хром.");
      assert.deepEqual(desk.opened, ["chrome"]);
      desk.focused = () => null;
      await say(desk, "Открой Гугл Хром.");
      assert.deepEqual(desk.opened, ["chrome", "chrome"]);
      assert.deepEqual(ends(desk), ["done", "done"]);
      assert.equal(desk.frames + desk.remote, 0);
      assert.deepEqual(desk.sent, []);
      assert.equal(desk.api.voice, true);
      assert.ok(!client.closed);
      desk.api.stop();
      await say(desk, "Открой Хром.");
      assert.equal(desk.api.voice, false);
      assert.equal(desk.opened.length, 2);
    },
  );

  test(
    provider +
      " cancels conflicting voice input, keeps listening and never replays the blocked step",
    async (t) => {
      const desk = twoScreens(t);
      const client = await desk.api.startSpeech(provider);
      await say(desk, "Открой новую вкладку.");
      assert.deepEqual(desk.sent, []);
      assert.equal(desk.ended.length, 1);
      assert.deepEqual(ends(desk), ["note"]);
      assert.match(desk.ended[0].text, /Слушаю/i);
      assert.ok(!desk.ended[0].right);
      assert.equal(desk.api.voice, true);
      assert.ok(!client.closed);
      desk.api.workOn(1);
      await say(desk, "Открой Хром.");
      assert.deepEqual(desk.opened, ["chrome"]);
      assert.deepEqual(desk.sent, []);
      assert.equal(desk.remote + desk.frames, 0);
      assert.equal(desk.api.voice, true);
      desk.api.stop();
    },
  );

  test(
    provider +
      " continues listening if Windows never released the original bar focus",
    async (t) => {
      const desk = desktop(t);
      // A shell without another foreground app can leave the initially
      // focused bar in front even after blur + showInactive. No re-focus.
      desk.bar.blur = desk.bar.hide = () => {};
      desk.driver.focus = () => 0;
      await desk.api.startSpeech(provider);
      const recognition = Promise.withResolvers();
      await say(desk, recognition.promise);
      for (let i = 13; i < 45; i++) desk.api.audio(Buffer.alloc(640));
      await tick();
      await desk.tick();
      recognition.resolve("Открой Хром.");
      await tick();
      assert.deepEqual(desk.opened, ["chrome"]);
      assert.deepEqual(ends(desk), ["done"]);
      assert.equal(desk.api.voice, true);
      desk.api.stop();
    },
  );

  test(
    provider +
      " handles a failed manual handoff without sending any keys to the unexpected window",
    async (t) => {
      const desk = desktop(t);
      desk.stubborn = true;
      desk.driver.focus = () =>
        desk.barFocused ? 0 : desk.switchTo("foreign");
      await desk.api.startSpeech(provider, false);
      assert.equal(desk.api.voice, true);
      assert.equal(desk.front, "foreign");
      await say(desk, "Открой новую вкладку.");
      assert.deepEqual(ends(desk), ["note"]);
      assert.deepEqual(desk.sent, []);
      await say(desk, "Открой Google Chrome!");
      assert.deepEqual(desk.opened, ["chrome"]);
      assert.equal(desk.api.voice, true);
      desk.api.stop();
    },
  );

  test(
    provider +
      " can take a fresh command after a failed provider turn and a locally spoken stop releases the session",
    async (t) => {
      const desk = desktop(t);
      const client = await desk.api.startSpeech(provider);
      await say(desk, "Опиши содержимое экрана.", 45);
      assert.ok(desk.frames + desk.remote > 0);
      assert.deepEqual(ends(desk), ["note"]);
      assert.equal(desk.api.voice, true);
      assert.ok(!client.closed);
      await say(desk, "Запусти Гугл Хром.");
      assert.deepEqual(desk.opened, ["chrome"]);
      await say(desk, "Перестань слушать.", 45);
      assert.equal(desk.api.voice, false);
      assert.equal(client.closed, true);
      await say(desk, "Открой Хром.");
      assert.deepEqual(desk.opened, ["chrome"]);
    },
  );

  test(
    provider +
      " makes takeover a single cancelled turn without blocking the next utterance",
    async (t) => {
      const desk = desktop(t);
      await desk.api.startSpeech(provider);
      const pending = Promise.withResolvers();
      await say(desk, pending.promise, 45);
      // A real user click must cancel a spoken launch. A focus event
      // alone is covered above with the exact same recognized phrase.
      desk.clicks++;
      desk.barFocused = true;
      desk.api.barFocused();
      await desk.tick();
      pending.resolve("Открой Хром.");
      await tick();
      assert.deepEqual(desk.opened, []);
      assert.equal(desk.api.voice, true);
      assert.deepEqual(ends(desk), ["note"]);
      assert.ok(!desk.ended[0].right);
      await say(desk, "Открой Google Chrome.");
      assert.deepEqual(desk.opened, ["chrome"]);
      assert.deepEqual(ends(desk), ["note", "done"]);
      desk.api.stop();
    },
  );

  test(
    provider +
      " does not resend a key when the model repeats it on an unchanged screen",
    async (t) => {
      const desk = desktop(t);
      const client = await desk.api.startSpeech(provider);
      desk.barFocused = false;
      desk.front = "editor";
      await desk.api.look();
      const press = [{ action: "press", text: "right" }];
      await client.act(press);
      await desk.api.look();
      await client.act(press);
      assert.deepEqual(desk.sent, [["editor", "right"]]);
      assert.equal(desk.api.voice, true);
      assert.deepEqual(ends(desk), ["note"]);
      assert.match(desk.ended[0].text, /повтор/i);
      assert.ok(!desk.ended[0].right);
      await say(desk, "Открой Хром.");
      assert.deepEqual(desk.opened, ["chrome"]);
      assert.equal(desk.sent.length, 1);
      desk.api.stop();
    },
  );
}

test("a second Codex tool request after one permitted click ends just the voice turn", async (t) => {
  const desk = desktop(t);
  const client = await desk.api.startSpeech("chatgpt");
  await client.ensureConnection();
  const actions = [];
  const requests = [];
  client.server.request = async (method) => {
    requests.push(method);
    if (method === "turn/start") return { turn: { id: "one" } };
  };
  const answers = [];
  client.server.send = (reply) => answers.push(reply);
  client.frame = async () => (actions.length ? "changed" : "original");
  client.observe = async () => "";
  client.act = async (steps) => actions.push(...steps);
  await say(desk, "Нажми на синюю кнопку один раз.", 45);
  const click = { action: "click", x: 640, y: 641 };
  const send = async (id) => {
    client.server.onEvent({
      id,
      method: "item/tool/call",
      params: {
        threadId: "test",
        turnId: "one",
        tool: "desktop",
        arguments: { steps: [click] },
      },
    });
    await tick();
  };
  await send(1);
  assert.equal(answers[0].result.success, true);
  await send(2);
  assert.deepEqual(requests, ["turn/start", "turn/interrupt"]);
  assert.deepEqual(ends(desk), ["note"]);
  assert.match(desk.ended[0].text, /одно нажатие.*Слушаю/i);
  assert.ok(!desk.ended[0].right);
  assert.ok(!client.closed);
  assert.equal(desk.api.voice, true);
  await send(3); // A late event for the cancelled turn must never replay it.
  assert.equal(answers.at(-1).result.success, false);
  await say(desk, "Открой Google Chrome.", 45);
  assert.deepEqual(ends(desk), ["note", "done"]);
  assert.deepEqual(desk.opened, ["chrome"]);
  assert.deepEqual(actions, [click]);
  desk.api.stop();
});

test("the exact Polish request opens the fixed YouTube homepage without model-provided URLs", async (t) => {
  const desk = desktop(t);
  await desk.api.run("Otwórz YouTube.");
  assert.deepEqual(desk.opened, ["https://www.youtube.com/"]);
  await desk.api.run("Otwórz YouTube i wyślij wiadomość");
  assert.deepEqual(desk.opened, ["https://www.youtube.com/"]);
});
test("only submitting an active auto-listen draft offers to resume and Stop always revokes it", async (t) => {
  for (const reason of ["typing", "manual", "settings", "disabled"]) {
    const desk = desktop(t);
    await desk.api.startSpeech("here");
    if (reason === "disabled") desk.api.disableAutomatic();
    desk.send("stop", reason === "manual" ? undefined : "typing");
    assert.equal(desk.api.voice, false);
    assert.equal(desk.api.resumeId, undefined);
    if (reason === "settings") desk.send("stop", "settings");
    desk.send("command", "9*9");
    await tick();
    const id = desk.api.resumeId;
    assert.equal(typeof id, reason === "typing" ? "number" : "undefined");
    assert.equal(desk.ended.at(-1).text, "9 × 9 = 81");
    desk.send("stop");
    assert.equal(
      await desk.invoke("voice", true, undefined, id ?? 1),
      undefined,
    );
    assert.equal(desk.api.voice, false);
  }
});
test("a vision-only ChatGPT model offers Voice settings even after resetting the failed session", async (t) => {
  const desk = desktop(t);
  assert.equal(await desk.api.visionOnly(), undefined);
  assert.equal(desk.api.voice, false);
  assert.deepEqual(ends(desk), ["notice"]);
  const last = desk.ended.at(-1);
  assert.match(last.text, /speech into text/);
  assert.equal(last.right.act, "settings");
  assert.equal(last.right.page, "voice");
  assert.equal(desk.remote + desk.frames, 0);
});
test("a typed monitor command changes only the work screen, and ambiguous requests cannot send a frame", async (t) => {
  const desk = twoScreens(t);
  desk.api.screenProbe();
  assert.ok(desk.screens[1].selected);
  await desk.api.run("Use the primary screen");
  assert.ok(desk.screens[0].selected);
  await desk.api.run("Что видно на экране 8?");
  assert.ok(desk.screens[0].selected);
  assert.equal(desk.ended.at(-1).kind, "note");
  assert.equal(desk.frames + desk.remote, 0);
  assert.equal(desk.question, undefined);
  assert.deepEqual(desk.opened, []);
  assert.deepEqual(desk.sent, []);
});
test("the bar can calculate without a connection or a shared screen", async (t) => {
  const desk = desktop(t);
  await desk.api.runDisconnected("4 * (2+5)");
  assert.deepEqual(ends(desk), ["reply"]);
  assert.equal(desk.ended.at(-1).text, "4 × (2 + 5) = 28");
  assert.equal(desk.frames + desk.remote, 0);
  assert.deepEqual(desk.sent, []);
});

test("a standalone local Windows app needs no target, typing and multi-step actions still do", async (t) => {
  const desk = twoScreens(t);
  const launch = { action: "open", text: "chrome" };
  await desk.api.run("open Google Chrome");
  assert.deepEqual(desk.opened, ["chrome"]);
  await assert.rejects(
    desk.api.act([launch, { action: "press", text: "enter" }], true),
    /Paused/,
  );
  await assert.rejects(
    desk.api.act([{ action: "type", text: "text" }], true),
    /Paused/,
  );
  assert.deepEqual(desk.opened, ["chrome"]);
  assert.deepEqual(desk.sent, []);
});

test("Enter can submit a standalone launch from the taskbar without a foreground target", async (t) => {
  for (const stop of ["none", "key", "click", "stop"]) {
    const desk = desktop(t);
    desk.stubborn = true;
    desk.gap = Infinity;
    desk.front = null;
    desk.barFocused = true;
    if (stop === "key") desk.later(20, () => desk.down.add(A));
    if (stop === "click") desk.later(20, () => desk.down.add(1));
    if (stop === "stop") desk.later(20, () => desk.api.stop());
    await submit(desk, "Запусти Гугл Хром");
    assert.deepEqual(desk.opened, stop === "none" ? ["chrome"] : []);
    assert.deepEqual(desk.sent, []);
    assert.equal(desk.frames + desk.remote, 0);
    if (stop === "none") assert.deepEqual(ends(desk), ["done"]);
  }
});
test("a paused local lookup cannot start a new AI request", async (t) => {
  const text = "point to Save";
  for (const pause of [false, true]) {
    const desk = desktop(t);
    desk.snapshot = async () => {
      if (pause) desk.barFocused = true;
      await desk.tick();
      return null;
    };
    await desk.api.runDisconnected(text);
    assert.deepEqual(ends(desk), pause ? ["paused"] : []);
    assert.equal(desk.question, pause ? undefined : text);
  }
});

for (const [name, key] of [
  ["Hangul", 0x15],
  ["Play/Pause", 0xb3],
  ["Mute", 0xad],
  ["Volume", 0xaf],
  ["Media next", 0xb0],
]) {
  test(`a latched ${name} key allows a typed request, a fresh press pauses it`, async (t) => {
    const desk = desktop(t);
    desk.down.add(key);
    const question = "Describe this window. Do not click or type.";
    await submit(desk, question);
    assert.deepEqual(desk.ended, []);
    assert.equal(desk.question, question);
    await desk.tick();
    desk.down.delete(key);
    await desk.tick();
    assert.deepEqual(desk.ended, []);
    desk.down.add(key);
    await desk.tick();
    assert.deepEqual(ends(desk), ["paused"]);
    assert.deepEqual(desk.sent, []);
  });

  test(`a latched ${name} key does not hide typing during voice requests`, async (t) => {
    for (const pressed of [A, SHIFT, 27]) {
      const desk = desktop(t);
      desk.down.add(key);
      await desk.api.listen();
      await desk.pass(50);
      desk.api.arm();
      await desk.tick();
      assert.deepEqual(desk.ended, []);
      desk.down.add(pressed);
      await desk.tick();
      assert.deepEqual(ends(desk), ["paused"]);
      assert.deepEqual(desk.sent, []);
    }
  });
}

for (const gap of [0, 8, 60, 250])
  test(`a typed command survives ${gap} ms without a foreground window`, async (t) => {
    const desk = desktop(t, { gap });
    await submit(desk, "label test");
    assert.deepEqual(ends(desk), ["done"]);
    assert.deepEqual(desk.marks, ["test"]);
    const keys = desktop(t, { gap });
    await submit(keys, "zoom in");
    assert.deepEqual(ends(keys), ["done"]);
    assert.deepEqual(keys.sent, [["editor", "primary+="]]);
  });

test("typed personal phrases work offline and recheck the selected Chrome window after mandatory review", async (t) => {
  const desk = desktop(t);
  desk.windowApp = "chrome";
  desk.api.aliases({ "close.chrome": ["Заканчиваем обзор"] });
  await submit(desk, "Заканчиваем обзор");
  assert.equal(desk.asked, true);
  assert.equal(desk.proposal.step.action, "close_window");
  assert.equal(desk.proposal.step.text, "Google Chrome");
  assert.deepEqual(desk.changed, ["close"]);
  assert.deepEqual(desk.sent, []);
  assert.equal(desk.question, undefined);
});
test("Stop during window review prevents close", async (t) => {
  const desk = desktop(t);
  desk.windowApp = "chrome";
  desk.onAnswer = () => desk.api.stop();
  await submit(desk, "Закрой Гугл Хром");
  assert.ok(desk.asked);
  assert.equal(desk.changed, undefined);
  assert.deepEqual(desk.sent, []);
});
test("a key command sent with the arrow waits for its window too", async (t) => {
  const desk = desktop(t, { gap: 60 });
  await desk.api.run("zoom in");
  assert.deepEqual(ends(desk), ["done"]);
  assert.deepEqual(desk.sent, [["editor", "primary+="]]);
  // Any other window than the one people came from still stops it.
  const other = desktop(t, { gap: 60 });
  other.lands = "chat";
  await other.api.run("zoom in");
  assert.equal(other.ended.length, 1);
  assert.notEqual(other.ended[0].kind, "done");
  assert.deepEqual(other.sent, []);
});

for (const via of ["arrow", "Enter"]) {
  test(
    "observation via " +
      via +
      " tolerates original Windows bar focus, never a new click or typing",
    async (t) => {
      for (const change of ["click", "type", "refocus", "key"]) {
        const desk = desktop(t);
        desk.bar.blur = desk.bar.hide = () => {};
        desk.driver.focus = () => 0;
        const question = "Describe my screen. Do not click or type.";
        if (via === "arrow") await desk.api.run(question);
        else await submit(desk, question);
        assert.equal(desk.question, question);
        await desk.tick();
        assert.deepEqual(ends(desk), []);
        if (change === "click") desk.clicks++;
        if (change === "type") desk.api.barTyped({ type: "keyDown" });
        if (change === "refocus") desk.api.barFocused();
        if (change === "key") desk.down.add(A);
        await desk.tick();
        assert.deepEqual(ends(desk), ["paused"]);
        assert.deepEqual(desk.sent, []);
        desk.api.stop();
      }
    },
  );
}

test("permission to observe is not permission to type into the retained bar", async (t) => {
  const desk = desktop(t);
  desk.bar.blur = desk.bar.hide = () => {};
  desk.driver.focus = () => 0;
  await submit(desk, "What is in this window?");
  await desk.tick();
  assert.deepEqual(ends(desk), []);
  await assert.rejects(
    desk.api.act([{ action: "type", text: "test" }]),
    /Paused/,
  );
  assert.deepEqual(desk.sent, []);
  desk.api.stop();
});

test("a bar that Windows won’t let go of still hands over", async (t) => {
  const desk = desktop(t);
  desk.stubborn = true;
  desk.driver.focus = () => {
    if (!desk.barFocused) return desk.switchTo("editor");
    return 0;
  };
  await submit(desk, "zoom in");
  assert.deepEqual(desk.sent, [["editor", "primary+="]]);
});

// What really is a takeover, during the moment without a window and after it.
for (const [name, happen] of Object.entries({
  "another window": (desk) => desk.switchTo("chat"),
  "another key": (desk) => desk.down.add(A),
  "a mouse button": (desk) => desk.down.add(1),
  "opening the bar": (desk) => {
    desk.turn = null;
    desk.front = "bar";
    desk.barFocused = true;
  },
  Stop: (desk) => desk.api.stop(),
}))
  for (const [at, hold] of [
    [4, 90],
    [30, 90],
    [60, 20], // Enter is up already, but no window has arrived.
  ])
    test(`${name} after ${at} ms stops a typed command`, async (t) => {
      const desk = desktop(t, { gap: hold === 20 ? 200 : 20 });
      desk.later(at, () => happen(desk));
      await submit(desk, "zoom in", { hold });
      assert.deepEqual(desk.sent, []);
      assert(!ends(desk).includes("done"));
      assert.equal(desk.ended.length, name === "Stop" ? 0 : 1);
    });

test("the taskbar only gets keys that were meant for it", async (t) => {
  // It keeps the keyboard, such as after the last window closed.
  const stays = desktop(t);
  stays.lands = "taskbar";
  await submit(stays, "zoom in");
  assert.deepEqual(stays.sent, []);
  assert.equal(stays.ended.length, 1);
  // People really were there. Then nobody has to wait for another window.
  const meant = working(t);
  meant.front = "taskbar";
  await meant.api.act([type], true);
  assert.deepEqual(
    meant.sent.map(([window]) => window).join(),
    "taskbar,taskbar",
  );
  assert(meant.now < 900, "waited " + meant.now + " ms");
});

test("a window that never arrives stops a typed command in time", async (t) => {
  const desk = desktop(t, { gap: Infinity });
  await submit(desk, "zoom in");
  assert.deepEqual(desk.sent, []);
  assert.equal(desk.ended[0].title, "Paused");
  assert(desk.now <= 1000, "waited " + desk.now + " ms");
});

test("the last letter may still be lifting when Enter is pressed", async (t) => {
  const desk = desktop(t);
  desk.later(40, () => desk.down.delete(N));
  await submit(desk, "zoom in", { keys: [N, ENTER] });
  assert.deepEqual(desk.sent, [["editor", "primary+="]]);
  // Pressing it again, or never letting go, isn't.
  const again = desktop(t);
  again.later(40, () => again.down.delete(N));
  again.later(60, () => again.down.add(N));
  await submit(again, "zoom in", { keys: [N, ENTER] });
  const stuck = desktop(t);
  await submit(stuck, "zoom in", { keys: [N, ENTER] });
  assert.deepEqual([...again.sent, ...stuck.sent], []);
});

const type = { action: "type", text: "hi" };
const press = { action: "press", text: "enter" };
const click = { action: "click", x: 500, y: 500 };
// A request whose answer arrives long after the bar let go of the keyboard.
function working(t, options) {
  const desk = desktop(t, options);
  desk.front = "editor";
  desk.barFocused = false;
  return desk;
}

// A video editor fills the display to the left. Someone is typing in the
// foreground app on the right. No real pointer, keyboard or display is used.
function twoScreens(t) {
  const desk = working(t);
  const bounds = { x: 0, y: 0, width: 1000, height: 1000 };
  desk.displays = [
    { id: 1, bounds },
    { id: 2, bounds: { ...bounds, x: -1000 } },
  ];
  desk.focused = () => ({
    window: "notes",
    frame: bounds,
    field: { ...bounds, id: "draft" },
  });
  desk.front = "notes";
  desk.api.workOn(2);
  desk.snapshot = ({ at } = {}) => {
    desk.anchor = at;
    return {
      window: "video",
      controls: [
        {
          role: "button",
          id: "play",
          name: "Play",
          x: -550,
          y: 450,
          width: 100,
          height: 100,
        },
      ],
    };
  };
  desk.pressed = [];
  desk.press = (target) => {
    desk.pressed.push(target);
    desk.frame++;
    return true;
  };
  desk.driver.move = () => assert.fail("must not borrow the mouse");
  return desk;
}

test("voice can press a verified button while I type on the other screen", async (t) => {
  const desk = twoScreens(t);
  await desk.api.listen();
  await desk.api.look();
  desk.down.add(A);
  desk.api.arm();
  await desk.tick();
  assert.deepEqual(ends(desk), []);
  await desk.api.act([click]);
  assert.deepEqual(desk.anchor, { x: -500, y: 500 });
  assert.equal(desk.proposal.item.name, "Play");
  assert.ok(!desk.proposal.app, "the app I am typing in is not the editor");
  assert.equal(desk.pressed.length, 1);
  assert.equal(desk.pressed[0].window, "video");
  assert.deepEqual(desk.pressed[0].at, desk.anchor);
  assert.equal(desk.front, "notes");
  assert.deepEqual(desk.sent, []);
});

test("voice can answer and press a button in another visible app on a single screen", async (t) => {
  const desk = twoScreens(t);
  desk.api.workOn(1);
  desk.displays.pop();
  desk.focused = () => ({
    window: "notes",
    frame: { x: 0, y: 0, width: 350, height: 800 },
  });
  desk.snapshot = ({ at } = {}) =>
    at
      ? {
          window: "video",
          controls: [
            {
              role: "button",
              id: "play",
              name: "Play",
              x: 450,
              y: 450,
              width: 100,
              height: 100,
            },
          ],
        }
      : { window: "notes", controls: [] };
  await desk.api.listen();
  await desk.api.look();
  desk.down.add(A);
  desk.api.arm();
  await desk.tick();
  assert.deepEqual(ends(desk), []);
  await desk.api.act([{ action: "wait" }, click]);
  assert.equal(desk.pressed.length, 1);
  assert.equal(desk.pressed[0].window, "video");
  assert.deepEqual(desk.pressed[0].at, { x: 500, y: 500 });
  // A later picture in this turn must keep looking at the editor.
  let stayed;
  desk.snapshot = ({ at }) => {
    stayed = at;
    return { window: "replacement", controls: [] };
  };
  await desk.api.look();
  await assert.rejects(desk.api.act([click]), /Paused/);
  assert.deepEqual(stayed, { x: 500, y: 500 });
  assert.equal(desk.pressed.length, 1);
  // Lifting a key momentarily does not free up the keyboard for the model.
  desk.down.delete(A);
  await assert.rejects(desk.api.act([type]), /Paused/);
  assert.deepEqual(desk.sent, []);
});

test("a voice request never clicks where I am typing or launches an app between keystrokes", async (t) => {
  const desk = twoScreens(t);
  desk.api.workOn(1);
  desk.displays.pop();
  desk.snapshot = () => ({ window: "notes", controls: [] });
  await desk.api.listen();
  await desk.api.look();
  desk.down.add(A);
  desk.api.arm();
  await desk.tick();
  desk.down.delete(A);
  await assert.rejects(desk.api.act([click]), /Paused/);
  await assert.rejects(
    desk.api.act([{ action: "open", text: "notes" }]),
    /Paused/,
  );
  assert.deepEqual([...desk.pressed, ...desk.sent, ...desk.opened], []);
});

test("a foreground button without InvokePattern gets one guarded click only when focus is unchanged", async (t) => {
  for (const outcome of ["unsent", "moved", "unknown"]) {
    const desk = twoScreens(t);
    desk.api.workOn(1);
    const current = desk.focused;
    desk.focused = () => ({ ...current(), window: desk.front });
    desk.driver.move = () => {};
    desk.onClick = () => void desk.frame++;
    const view = desk.snapshot();
    view.window = "notes";
    view.controls[0].x = 450;
    desk.snapshot = () => view;
    desk.press = (target) => {
      desk.pressed.push(target);
      if (outcome === "moved") desk.front = "elsewhere";
      return outcome === "unknown" ? false : "unsent";
    };
    await desk.api.look();
    if (outcome === "unsent") await desk.api.act([click]);
    else await assert.rejects(desk.api.act([click]), /Paused/, outcome);
    assert.equal(desk.pressed.length, 1);
    assert.equal(desk.pressed[0].window, "notes");
    assert.equal(desk.pressed[0].at, undefined);
    assert.deepEqual(desk.sent, outcome === "unsent" ? [["click"]] : []);
  }
});

test("off-screen keys, unknown buttons and pointer fallbacks never reach my app", async (t) => {
  for (const step of [
    type,
    press,
    click,
    { ...click, x: 900 },
    { action: "scroll", dy: 100 },
    { action: "open", text: "notes" },
  ]) {
    const desk = twoScreens(t);
    desk.press = () => "unsent";
    await desk.api.look();
    await assert.rejects(desk.api.act([step]), /Paused/);
    assert.deepEqual([...desk.sent, ...desk.opened], []);
  }
});

test("a brief keystroke between voice checks reserves the keyboard until the next request", async (t) => {
  const desk = twoScreens(t);
  desk.api.workOn(1);
  desk.displays.pop();
  await desk.api.listen();
  desk.api.arm();
  desk.strokes++;
  await assert.rejects(desk.api.act([press], true), /Paused/);
  assert.deepEqual(desk.sent, []);
  desk.api.finish("Done");
  desk.api.arm();
  await desk.api.act([press], true);
  assert.deepEqual(desk.sent, [["notes", "enter"]]);
});

test("a foreground click uses the chosen screen, even with a negative origin", async (t) => {
  const desk = twoScreens(t);
  desk.focused = () => ({ window: "video", frame: desk.displays[1].bounds });
  desk.driver.move = () => {};
  desk.driver.click = (point) => desk.sent.push(point);
  await desk.api.act([click], true);
  assert.deepEqual(desk.sent, [{ x: -500, y: 500 }]);
});

test("the foreground driver, label and moving pointer agree at 150%", async (t) => {
  const desk = working(t);
  const native = { x: 0, y: 0, width: 2560, height: 1440 };
  desk.toPixels = () => ({ ...native, width: 2561 });
  desk.monitor = () => native;
  const point = { x: 790, y: 10 };
  const expected = { x: 2022, y: 14 };
  const moved = [];
  let pos = { x: 1000, y: 720 };
  desk.driver.cursorPixels = () => pos;
  desk.driver.move = (p) => {
    moved.push(p);
    pos = p;
  };
  desk.driver.click = (p) => desk.sent.push(p);
  await desk.api.act([{ action: "label", text: "Here", ...point }], true);
  await desk.api.act([{ action: "click", ...point }], true);
  assert.deepEqual(desk.sent, [expected]);
  assert.deepEqual(moved, [expected, { x: 1000, y: 720 }]);
  assert.deepEqual(
    desk.marked.filter((m) => m.action !== "tap").map((m) => m.anchor),
    [expected, expected],
  );
  desk.monitor = () => null;
  await assert.rejects(
    desk.api.act([{ action: "click", ...point }], true),
    /Paused/,
  );
  assert.deepEqual(desk.sent, [expected]);
});

test("an implicit click retains the exact foreground pixel across review", async (t) => {
  const desk = working(t);
  const target = { x: 1001, y: 799 };
  let pos = target;
  const approval = { x: 512, y: 318 };
  desk.toPixels = () => ({ x: 0, y: 0, width: 1500, height: 1500 });
  desk.driver.cursorPixels = () => pos;
  desk.driver.move = (p) => {
    pos = p;
  };
  desk.driver.click = (p) => {
    desk.sent.push(p);
    desk.frame++;
  };
  desk.onAnswer = () => {
    pos = approval;
  };
  await desk.api.look();
  await desk.api.act([{ action: "click" }]);
  assert.equal(desk.asked, true);
  assert.deepEqual(desk.sent, [target]);
  assert.deepEqual(pos, approval);
});

test("a stale physical monitor rectangle blocks an approved pointer action", async (t) => {
  const desk = working(t);
  desk.monitor = (rect) => rect;
  desk.onAnswer = () => {
    desk.monitor = (rect) => ({ ...rect, x: rect.x + 1 });
  };
  await desk.api.look();
  await assert.rejects(desk.api.act([click]), /Paused/);
  assert.deepEqual(desk.sent, []);
});

function scrolling(t) {
  const desk = working(t);
  desk.api.pointerClock();
  desk.panel = { x: 22, y: 15 };
  desk.here = desk.panel;
  desk.window = { x: 40, y: 100, width: 800, height: 640 };
  desk.driver.cursorPixels = () => desk.here;
  desk.driver.move = (p) => {
    desk.here = p;
    desk.onMove?.();
  };
  desk.driver.scroll = (dy) => desk.sent.push([dy, desk.here]);
  desk.over = (at) =>
    at.x === desk.panel.x && at.y === desk.panel.y ? "bar" : "editor";
  return desk;
}
test("a local wheel over the bar scrolls the shared foreground client with no click", async (t) => {
  const desk = scrolling(t);
  for (const dy of [-600, 600]) {
    await desk.api.act([{ action: "scroll", dy }], true);
    assert.deepEqual(desk.here, desk.panel);
  }
  assert.deepEqual(desk.sent, [
    [-600, { x: 440, y: 420 }],
    [600, { x: 440, y: 420 }],
  ]);
});
test("local scroll preserves the chosen pane when the pointer is over it", async (t) => {
  const desk = scrolling(t);
  const pane = { x: 130, y: 404 };
  desk.here = pane;
  desk.onMove = () => assert.fail("the cursor was already in the document");
  await desk.api.act([{ action: "scroll", dy: -200 }], true);
  assert.deepEqual(desk.sent, [[-200, pane]]);
});
test("a local scroll clips the window to the shared screen", async (t) => {
  const desk = scrolling(t);
  desk.window = { x: -300, y: 100, width: 800, height: 640 };
  await desk.api.act([{ action: "scroll", dy: -600 }], true);
  assert.deepEqual(desk.sent, [[-600, { x: 250, y: 420 }]]);
});
for (const event of [
  "covered",
  "offscreen",
  "switch",
  "occluded",
  "relocated",
  "new pid",
  "drag",
  "stop",
  "missed move",
]) {
  test("a local wheel sends nothing on " + event, async (t) => {
    const desk = scrolling(t);
    if (event === "covered") desk.over = () => "dialog";
    if (event === "offscreen") desk.window.x = -1020;
    if (event === "drag") desk.driver.pressing = () => true;
    if (event === "missed move") desk.driver.move = () => {};
    desk.onMove = () => {
      desk.onMove = null;
      if (event === "switch") desk.front = "other";
      if (event === "occluded") desk.over = () => "menu";
      if (event === "relocated") desk.window = { ...desk.window, y: 90 };
      if (event === "new pid") desk.wheelPid = 321;
      if (event === "stop") desk.api.stop();
    };
    await assert.rejects(desk.api.act([{ action: "scroll", dy: -600 }], true));
    assert.deepEqual(desk.sent, []);
  });
}

for (const provider of ["here", "ollama", "custom", "chatgpt"]) {
  test(
    provider +
      " scrolls a spoken request in the foreground without a model, click or microphone restart",
    async (t) => {
      const desk = scrolling(t);
      await desk.api.startSpeech(provider);
      await say(desk, "Прокрути вверх.", 45);
      await say(desk, "Прокрути вниз.", 45);
      assert.deepEqual(desk.sent, [
        [-600, { x: 440, y: 420 }],
        [600, { x: 440, y: 420 }],
      ]);
      assert.deepEqual(ends(desk), ["done", "done"]);
      assert.equal(desk.api.voice, true);
      assert.equal(desk.frames + desk.remote, 0);
      desk.api.stop();
    },
  );
}

test("typing a short Mandarin wheel phrase routes locally after focus returns", async (t) => {
  const desk = scrolling(t);
  await submit(desk, "往上滑");
  assert.deepEqual(desk.sent, [[-600, { x: 440, y: 420 }]]);
  assert.equal(desk.question, undefined);
});

// A 4K monitor at 225% cannot be represented by an integer DIP width.
// Converting both edges to physical pixels can lose or gain a pixel.
function scaledScreens(t, delta) {
  const desk = working(t);
  const first = { x: 0, y: 0, width: 3840, height: 2160 };
  const second = { x: -1920, y: 537, width: 1920, height: 1080 };
  desk.displays = [
    {
      id: 1,
      scaleFactor: 2.25,
      bounds: { x: 0, y: 0, width: 1707, height: 960 },
    },
    {
      id: 2,
      scaleFactor: 1.25,
      bounds: { x: -1536, y: 430, width: 1536, height: 865 },
    },
  ];
  desk.toPixels = (rect) =>
    rect.x < 0
      ? { ...second, y: second.y + delta, height: second.height - delta }
      : { ...first, width: first.width + delta };
  desk.monitor = (rect) => (rect.x < 0 ? second : first);
  desk.useScreen = (id) => {
    const frame = id === 1 ? first : second;
    desk.api.workOn(id);
    desk.focused = () => ({
      window: desk.front,
      frame,
      field: {
        id: "address",
        x: frame.x + 64,
        y: frame.y + 88,
        width: 450,
        height: 45,
      },
    });
  };
  return desk;
}
test("225% + 125% show the actual 4K and Full HD sizes and accept a focused browser on either screen", async (t) => {
  for (const delta of [-1, 1]) {
    const desk = scaledScreens(t, delta);
    for (const id of [1, 2]) {
      desk.useScreen(id);
      await desk.api.act([type], true);
    }
    assert.deepEqual(
      desk.sent,
      [..."hihi"].map((char) => ["editor", char]),
    );
    assert.deepEqual(
      desk.api.screenOptions().map(({ width, height }) => [width, height]),
      [
        [3840, 2160],
        [1920, 1080],
      ],
    );
  }
});
test("DIP rounding never authorizes a field or window that crosses the physical screen edge", async (t) => {
  const desk = scaledScreens(t, 1);
  for (const problem of ["window", "field", "removed"]) {
    desk.useScreen(1);
    const focus = desk.focused();
    if (problem === "window") focus.frame = { ...focus.frame, width: 3841 };
    if (problem === "field") focus.field = { ...focus.field, x: 3391 };
    if (problem === "removed") desk.monitor = () => null;
    desk.focused = () => focus;
    await assert.rejects(desk.api.act([type], true), /Paused/);
  }
  assert.deepEqual(desk.sent, []);
});
test("a window spanning both screens cannot receive a shortcut", async (t) => {
  const desk = twoScreens(t);
  desk.focused = () => ({
    window: "ambiguous",
    frame: { x: -300, y: 40, width: 800, height: 700 },
  });
  await assert.rejects(desk.api.act([press], true), /Paused/);
  assert.deepEqual(desk.sent, []);
});

test("Stop, returning to the editor or losing the screen during review cancels background input", async (t) => {
  for (const change of ["stop", "focus", "remove"]) {
    const desk = twoScreens(t);
    await desk.api.look();
    desk.onAnswer = () => {
      if (change === "stop") desk.api.stop();
      if (change === "focus")
        desk.focused = () => ({
          window: "video",
          frame: desk.displays[1].bounds,
        });
      if (change === "remove") desk.displays.pop();
    };
    await assert.rejects(desk.api.act([click]));
    assert.ok(desk.asked);
    assert.deepEqual([...desk.pressed, ...desk.sent], []);
  }
});
const chord = (desk) => {
  for (const key of [CTRL, 0xa2, SHIFT, 0xa0, ENTER]) desk.down.add(key);
  desk.later(120, () => desk.down.delete(ENTER));
  desk.later(140, () => desk.down.clear());
};
for (const answer of ["click", "keys"]) {
  // The gap can open as the question closes, or right before Opensky looks.
  for (const at of [0, 80, 130, 220])
    test(`allowing with ${answer} isn’t a takeover when no window is named at ${at} ms`, async (t) => {
      for (const step of [type, press, click]) {
        const desk = working(t);
        desk.answer = answer;
        desk.onAnswer = () => {
          if (answer === "keys") chord(desk);
          if (at) desk.later(at, () => desk.switchTo("editor"));
          else desk.switchTo("editor");
        };
        await desk.api.act([step]);
        assert(desk.asked);
        if (step === click) assert.deepEqual(desk.sent, [["click"]]);
        else {
          assert(desk.sent.every(([window]) => window === "editor"));
          assert.equal(desk.sent.map(([, text]) => text).join(""), step.text);
        }
      }
    });
  test(`keys allowed with ${answer} only go to the window from before the question`, async (t) => {
    for (const step of [type, press])
      for (const change of [
        (desk) => (desk.front = "chat"),
        (desk) => desk.switchTo("chat"),
        (desk) => ((desk.gap = Infinity), desk.switchTo("editor")),
        (desk) =>
          desk.later(answer === "keys" ? 110 : 40, () => desk.switchTo("chat")),
        (desk) =>
          desk.later(answer === "keys" ? 180 : 40, () => desk.down.add(A)),
        (desk) => (
          desk.switchTo("editor"),
          desk.later(4, () => (desk.barFocused = true))
        ),
        (desk) => (desk.switchTo("editor"), desk.later(4, desk.api.stop)),
      ]) {
        const desk = working(t);
        desk.answer = answer;
        desk.onAnswer = () => {
          if (answer === "keys") chord(desk);
          change(desk);
        };
        await assert.rejects(desk.api.act([step]));
        assert.deepEqual(desk.sent, []);
        assert(desk.now < 1500, "waited " + desk.now + " ms");
      }
  });
}

test("typing carries on after a moment without a window, and never elsewhere", async (t) => {
  for (const [next, text] of [
    ["editor", "hi"],
    ["chat", "h"],
  ]) {
    const desk = working(t);
    // Longer than the pause between two letters.
    desk.gap = 30;
    desk.onType = (letter) => letter === "h" && desk.switchTo(next);
    const result = desk.api.act([type]);
    if (next === "editor") await result;
    else await assert.rejects(result, /target changed/);
    assert.deepEqual(
      desk.sent,
      [...text].map((letter) => ["editor", letter]),
    );
  }
});

test("a click while Windows names no window stops a key press too", async (t) => {
  for (const step of [press, type]) {
    const desk = working(t);
    // Right after the last picture, the window is away for a moment and comes
    // back. The person clicks meanwhile.
    let reads = 0;
    Object.defineProperty(desk, "frame", {
      get() {
        if (++reads === 2) {
          desk.switchTo("editor");
          desk.later(2, () => desk.clicks++);
        }
        return 1;
      },
    });
    await assert.rejects(desk.api.act([step]), /took control/);
    assert.deepEqual(desk.sent, []);
  }
});

test("opening Settings from the menu ends listening first", async (t) => {
  const desk = desktop(t);
  Object.assign(desk.bar, { show() {}, focus() {} });
  await desk.api.listen();
  assert.equal(desk.api.voice, true);
  // Or the first sound would give the keyboard to another app, while somebody
  // is about to type a key into Settings.
  desk.api.choose("settings");
  assert.equal(desk.api.voice, false);
});

test("a sentence never follows the person into another window or box", async (t) => {
  const go = async (change) => {
    const desk = working(t);
    change(desk);
    await desk.api.act([click, type, press]).catch(() => {});
    return desk.sent;
  };
  const chooses = (desk, window) => {
    desk.clicks++;
    desk.front = window;
    desk.frame++;
  };
  // Nobody touches anything. Opensky's own click doesn't count.
  const alone = await go((desk) => {
    desk.onClick = desk.onType = () => void desk.frame++;
  });
  assert.equal(alone.length, 4);
  // Another window, or another box in the same one, right after the click.
  for (const window of ["chat", "editor"])
    for (const ms of [5, 60, 150])
      assert.deepEqual(
        await go((desk) => {
          desk.onClick = () => desk.later(ms, () => chooses(desk, window));
        }),
        [["click"]],
      );
  // A shortcut, such as the one for the next chat.
  for (const ms of [5, 60, 150])
    assert.deepEqual(
      await go((desk) => {
        desk.onClick = () =>
          desk.later(ms, () => {
            desk.strokes++;
            desk.frame++;
          });
      }),
      [["click"]],
    );
  // A quick press, which Windows forgets as the other window comes forward.
  assert.deepEqual(
    await go((desk) => {
      desk.onClick = () => {
        desk.later(40, () => desk.down.add(1));
        desk.later(41, () => desk.switchTo("chat"));
        desk.later(70, () => desk.down.delete(1));
      };
    }),
    [["click"]],
  );
  // And in the middle of the sentence.
  assert.deepEqual(
    await go((desk) => {
      desk.onClick = () => desk.frame++;
      desk.onType = (letter) => letter === "h" && chooses(desk, "editor");
    }),
    [["click"], ["editor", "h"]],
  );
});

test("the first picture waits until the window has drawn its ring again", async (t) => {
  const desk = desktop(t);
  // Nobody waits if the bar didn't have the keyboard.
  await desk.api.rested();
  assert.equal(desk.now, 0);
  await submit(desk, "label test");
  await desk.api.rested();
  assert(desk.now >= 250 && desk.now < 300, "waited " + desk.now + " ms");
  await desk.api.rested();
  assert(desk.now < 300);
});

test("opening the bar during a wait prevents the next app launch", async (t) => {
  for (const pause of [false, true]) {
    const desk = working(t);
    if (pause) desk.later(200, () => (desk.barFocused = true));
    const pending = desk.api.act([
      { action: "wait" },
      { action: "open", text: "spotify" },
    ]);
    if (pause) await assert.rejects(pending, /You took control/);
    else await pending;
    assert.deepEqual(desk.opened, pause ? [] : ["spotify:"]);
  }
});

test("text for an app waits for its new window, not the one that's open", async (t) => {
  // Another document is in front, and a clock moves. Windows opens a new one.
  const desk = working(t);
  desk.app = "notepad.exe";
  desk.later(300, () => desk.frame++);
  desk.later(1500, () => {
    desk.switchTo("new note");
    desk.frame++;
  });
  await desk.api.look();
  await desk.api.act([{ action: "open", text: "notes" }, type]);
  assert.deepEqual(desk.sent, [
    ["new note", "h"],
    ["new note", "i"],
  ]);
  // This one comes back with the window it had.
  const music = working(t);
  music.app = "Spotify.exe";
  music.later(300, () => music.frame++);
  await music.api.look();
  await music.api.act([{ action: "open", text: "spotify" }, type]);
  assert.equal(music.sent.length, 2);
  assert(music.now < 1500, "waited " + music.now + " ms");
});

test("held back text is explained as a pause, not as a click", async (t) => {
  const desk = working(t);
  desk.onClick = () => {
    desk.frame++;
    desk.later(60, () => desk.clicks++);
  };
  await desk.api.act([click, type]);
  desk.api.finish("All done");
  assert.equal(desk.ended[0].title, "Paused");
  assert.match(desk.ended[0].text, /target changed/);
  assert.equal(desk.ended[0].right.act, "carry");
});

test("voice starts although Windows names no window right after the bar lets go", async (t) => {
  for (const [lands, starts] of [
    ["editor", true],
    ["chat", false],
    [null, false],
  ]) {
    const desk = desktop(t);
    desk.stubborn = true;
    desk.driver.focus = () => (desk.barFocused ? 0 : desk.switchTo(lands));
    // The shortcut that opened the bar may still be down. That's fine here.
    desk.down.add(CTRL);
    const session = await desk.api.listen();
    assert.equal(!!session, starts);
    assert.equal(desk.api.voice, starts);
    if (!starts) assert.match(desk.ended[0].text, /Click the window/);
  }
});

test("clicking the bar between two spoken requests isn’t a takeover", async (t) => {
  const desk = desktop(t);
  await desk.api.listen();
  await desk.pass(50);
  const focusBar = () => {
    desk.turn = null;
    desk.front = "bar";
    desk.barFocused = true;
    desk.api.barFocused();
  };
  focusBar();
  // They speak. The request starts, and the keyboard goes back first.
  desk.api.arm();
  await desk.pass(45);
  await desk.tick();
  assert.deepEqual(desk.ended, []);
  assert.equal(desk.front, "editor");
  // What they said may arrive before the window does.
  focusBar();
  desk.api.arm();
  await desk.api.act([{ action: "press", text: "primary+=" }], true);
  assert.deepEqual(desk.sent, [["editor", "primary+="]]);
  // Someone typing in the bar keeps the keyboard. Their letters must not go to
  // another app.
  focusBar();
  desk.api.barTyped({ type: "keyDown" });
  desk.api.arm();
  await desk.tick();
  assert.equal(desk.front, "bar");
  assert.deepEqual(ends(desk), ["paused"]);
  desk.ended.length = 0;
  // Opening the bar while Opensky works still pauses, also between steps.
  desk.api.busy = true;
  focusBar();
  desk.api.arm();
  await desk.tick();
  assert.deepEqual(ends(desk), ["paused"]);
});

test("refocusing the bar pauses this request only, unless the person types there", async (t) => {
  for (const editing of [false, true]) {
    const desk = desktop(t);
    await desk.api.listen();
    await desk.pass(50);
    desk.api.busy = true;
    desk.api.arm();
    desk.front = "bar";
    desk.barFocused = true;
    desk.api.barFocused();
    if (editing) desk.api.barTyped({ type: "keyDown" });
    await desk.tick();
    assert.deepEqual(ends(desk), ["paused"]);
    assert.equal(desk.front, "bar");
    desk.ended.length = 0;
    desk.api.arm();
    await desk.pass(50);
    await desk.tick();
    assert.deepEqual(ends(desk), editing ? ["paused"] : []);
    assert.equal(desk.front, editing ? "bar" : "editor");
    assert.deepEqual(desk.sent, []);
  }
});

test("a pause reads the same in every language", async (t) => {
  const { translate } = require("../app/i18n");
  for (const locale of ["zh-Hans", "zh-Hant", "ko"]) {
    const desk = working(t, { locale });
    desk.front = null;
    const error = await desk.api.act([press], true).catch((e) => e);
    desk.api.stop(error.message);
    const [notice] = desk.ended;
    // It's a pause with a way to carry on, not a failure.
    assert.equal(notice.title, translate(locale, "Paused"));
    assert.equal(notice.right.act, "carry");
    assert.doesNotMatch(notice.text, /target|Ask again/);
  }
});
