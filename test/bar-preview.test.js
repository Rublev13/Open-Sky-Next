const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const { translate } = require("../app/i18n");

// The real bar script with just enough of a page around it.
function loadBar(options = {}) {
  const elements = new Map();
  const sent = [];
  const processors = [];
  let emit;
  function element(id, children = []) {
    const classes = new Set();
    const attributes = {};
    return {
      id,
      value: "",
      placeholder: "",
      textContent: "",
      children,
      dataset: {},
      style: {
        setProperty(name, value) {
          this[name] = value;
        },
      },
      offsetHeight: 42,
      offsetWidth: 80,
      scrollTop: 0,
      hidden: ["sheet", "settings"].includes(id),
      classList: {
        toggle: (name, on) => classes[on ? "add" : "delete"](name),
        contains: (name) => classes.has(name),
      },
      get firstChild() {
        return this.children[0];
      },
      append(...nodes) {
        this.children.push(...nodes);
      },
      replaceChildren(...nodes) {
        this.children = nodes;
      },
      setAttribute: (name, value) => (attributes[name] = value),
      matches: () => false,
      querySelector() {
        return this.children.find((c) => c?.id?.startsWith?.(".prog"))
          ?.children[0];
      },
      getContext: () => ({ measureText: (t) => ({ width: t.length * 7 }) }),
      focus() {},
      async play() {},
    };
  }
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, element(id));
    return elements.get(id);
  };
  const h = (tag, all, ...children) => {
    const { style: _, ...props } = all || {};
    const localName = tag.split(/[.#]/)[0];
    const node = element(tag, children.flat().filter(Boolean));
    return Object.assign(node, { localName }, props);
  };
  const stream = {
    getAudioTracks: () => [{ onended: null }],
    getTracks: () => [],
  };
  const sandbox = {
    document: {
      getElementById: get,
      querySelector: () => null,
      createElement: (tag) => element(tag),
    },
    screen: { availHeight: 900 },
    getComputedStyle: () => ({ font: "14px sans-serif" }),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance: { now: () => Date.now() },
    ResizeObserver: class {
      observe() {}
    },
    navigator: {
      mediaDevices: {
        getUserMedia: options.getUserMedia || (async () => stream),
        getDisplayMedia: options.getDisplayMedia || (async () => stream),
      },
    },
    AudioContext: class {
      currentTime = 1;
      createBuffer(channels, length, rate) {
        const samples = new Float32Array(length);
        return {
          channels,
          rate,
          duration: length / rate,
          samples,
          getChannelData: () => samples,
        };
      }
      createBufferSource() {
        const source = {
          connect: (destination) => assert.equal(destination, this.destination),
          start(start) {
            this.startTime = start;
          },
          stop() {
            this.stopped = true;
          },
          disconnect() {},
        };
        options.played?.push(source);
        return source;
      }
      audioWorklet = { addModule: async () => {} };
      destination = {};
      createMediaStreamSource() {
        return { connect: () => ({ connect: () => ({}) }) };
      }
      async resume() {}
      async close() {}
    },
    AudioWorkletNode: class {
      port = {};
      constructor() {
        processors.push(this);
      }
    },
    Wave: class {
      start() {}
      stop() {}
      set() {}
    },
    loudness: () => 0,
    draw: (name) => element(name),
    h,
    btn: (kind, label, onclick) => h("button." + kind, { onclick }, label),
    two: (...buttons) => h(".two", null, ...buttons),
    reason: (error) => error.message,
    sky: {
      send: (name, ...args) => name !== "resize" && sent.push([name, ...args]),
      invoke:
        options.invoke ||
        (async (name) =>
          name === "voice" ? { rate: 24000, capture: false } : {}),
      on: (name, fn) => {
        if (name === "ui") emit = fn;
      },
    },
    tr: (text, values) => translate("en", text, values),
    closeSettings() {},
    openSettings() {
      sandbox.closeSheet();
    },
  };
  const source = fs.readFileSync(path.join(__dirname, "../app/bar.js"), "utf8");
  vm.runInNewContext(source, sandbox, { filename: "bar.js" });
  if (options.windows) vm.runInContext('prefs={platform:"win32"}', sandbox);
  const text = (node) =>
    typeof node === "string"
      ? node
      : node.textContent + node.children.map(text).join("");
  return {
    get,
    sent,
    processors,
    setPreferences: (preferences) => {
      sandbox.testPrefs = preferences;
      vm.runInContext("prefs=testPrefs", sandbox);
    },
    returned: () => vm.runInContext("resumeChoice()", sandbox),
    text: (id) => text(get(id)),
    // The two buttons under a message.
    buttons: () => get("sheet").children.at(-1).children,
    ui: (name, data) => emit(name, data),
    key: (event) => sandbox.document.onkeydown(event),
    submit: () => get("command").onsubmit({ preventDefault() {} }),
  };
}

test("settings and replies use the new work area even before Chromium refreshes screen.availHeight", () => {
  const bar = loadBar();
  const room = () => bar.get("bar").style["--settings-room"];
  assert.equal(room(), "876px");
  bar.ui("room", 320);
  assert.equal(room(), "296px");
  assert.equal(bar.get("sheet").style.maxHeight, "254px");
  bar.get("bar").classList.toggle("paged", true);
  bar.ui("room", 320);
  assert.equal(room(), "296px");
  bar.ui("room", 1040);
  assert.equal(room(), "1016px");
  assert.equal(bar.get("sheet").style.maxHeight, "974px");
  bar.get("bar").classList.toggle("paged", false);
  bar.ui("room", 1040);
  assert.equal(room(), "1016px");
  assert.equal(bar.get("settings").style.maxHeight, undefined);
});
test("returning from model selection starts one visible local session only when permitted", async (t) => {
  for (const reason of [
    "allowed",
    "stop",
    "typing",
    "disabled",
    "live",
    "notice",
    "hidden",
  ]) {
    const calls = [];
    const bar = loadBar({
      invoke: async (...args) => {
        calls.push(args);
      },
    });
    bar.setPreferences({
      autoListen: reason !== "disabled",
      onboarded: true,
      configured: true,
      platform: "win32",
      voice: true,
      hears: reason === "live" ? "ai" : "here",
      permissions: { mic: "ready" },
    });
    bar.get("settings").hidden = false;
    await bar.ui("modelChosen", 123);
    assert.deepEqual(calls, []);
    if (reason === "typing") bar.get("prompt").value = "writing";
    if (reason === "stop") await bar.ui("reset");
    if (reason === "notice") bar.get("sheet").hidden = false;
    if (reason !== "hidden") bar.get("settings").hidden = true;
    await bar.returned();
    await bar.returned();
    assert.deepEqual(
      calls,
      reason === "allowed" ? [["voice", true, undefined, 123]] : [],
      reason,
    );
  }
});
test("Live reply PCM is bounded and stopped on review, interruption and mic loss", async (t) => {
  const played = [];
  const { submit, ui, processors, sent } = loadBar({ played });
  const bytes = new Uint8Array(48000);
  bytes.set([0, 128, 255, 127]);
  t.after(() => ui("reset"));
  await ui("play", bytes);
  await submit();
  await ui("play", bytes);
  processors[0].port.onmessage({ data: new ArrayBuffer(960) });
  await ui("play", new Uint8Array(7));
  await ui("play", new Uint8Array(96002));
  await ui("play", bytes);
  await ui("play", bytes);
  assert.equal(played.length, 2);
  assert.equal(played[0].buffer.channels, 1);
  assert.equal(played[0].buffer.rate, 24000);
  assert.equal(played[0].buffer.samples[0], -1);
  assert.equal(played[0].buffer.samples[1], 32767 / 32768);
  assert.equal(played[1].startTime, played[0].startTime + 1);
  for (let i = 0; i < 30; i++) await ui("play", bytes);
  assert.ok(played.length <= 6);
  const total = played.length;
  await ui("review", true);
  await ui("play", bytes);
  assert.equal(played.length, total);
  assert.ok(played.every((s) => s.stopped));
  await ui("review", false);
  await ui("play", bytes);
  await ui("play", null);
  assert.equal(played.at(-1).stopped, true);
  await ui("play", bytes);
  processors[0].onprocessorerror();
  assert.equal(played.length, total + 2);
  assert.ok(played.every((s) => s.stopped));
  assert.deepEqual(
    sent.map((s) => s[0]),
    ["audio", "stop"],
  );
});
test("leaving an update notice settles just that check, once", async () => {
  const { ui, sent, key, buttons, submit, get } = loadBar();
  const notice = (id) =>
    ui("end", {
      kind: "notice",
      notice: {
        title: "New version",
        text: "Download?",
        updateRequest: id,
        left: { label: "Later", act: "dismiss" },
        right: { label: "Download", act: "update" },
      },
    });
  await notice(1);
  await ui("open", "main");
  await ui("open", "main");
  assert.deepEqual(sent.splice(0), [["next", "dismiss", 1]]);
  await notice(2);
  await notice(3);
  buttons()[1].onclick();
  assert.deepEqual(sent.splice(0), [
    ["next", "dismiss", 2],
    ["next", "update", 3],
  ]);
  await notice(4);
  key({ key: "Escape", preventDefault() {} });
  await notice(5);
  get("prompt").value = "sample";
  await submit();
  assert.deepEqual(sent, [
    ["next", "dismiss", 4],
    ["next", "dismiss", 5],
    ["command", "sample"],
  ]);
});

test("spoken words show in the bar and never land in the typed draft", async () => {
  const { get, sent, ui, submit } = loadBar();
  await submit();
  assert.equal(get("wave").hidden, false);
  assert.equal(get("stop").hidden, false);
  await ui("partial", "open calculator");
  assert.equal(get("words").textContent, "open calculator");
  assert.equal(get("prompt").value, "");
  await submit();
  assert.deepEqual(sent, [["stop"]]);
  await ui("reset");
  assert.equal(get("words").hidden, true);
  assert.equal(get("prompt").hidden, false);
});

test("a typed draft survives a voice session and submits as typed", async () => {
  const { get, sent, ui, submit } = loadBar();
  await submit();
  get("prompt").value = "my draft";
  await ui("partial", "click save");
  assert.equal(get("words").textContent, "click save");
  // A preview can turn out to be nothing.
  await ui("partial", "");
  assert.equal(get("words").hidden, true);
  await ui("reset");
  assert.equal(get("prompt").value, "my draft");
  await submit();
  assert.deepEqual(sent, [["command", "my draft"]]);
  assert.equal(get("prompt").value, "");
});

test("Windows points remote viewers to the protected local review without any approval action on the bar", async () => {
  const { get, ui, sent } = loadBar({ windows: true });
  await ui("busy", true);
  await ui("review", true);
  assert.equal(get("words").textContent, "Review on this PC");
  assert.match(get("words").title, /hidden.*stream/i);
  assert.equal(get("stop").hidden, false);
  assert.equal(get("carry").hidden, true);
  assert.deepEqual(sent, []);
  await ui("review", false);
  assert.equal(get("words").title, "");
});
test("the bar waits while a question is open, whatever else arrives", async () => {
  const { get, ui, sent } = loadBar();
  await ui("busy", true);
  await ui("status", "Clicking");
  await ui("review", true);
  await ui("status", "Typing");
  assert.equal(get("words").textContent, "Waiting for you");
  assert.equal(get("stop").hidden, false);
  await ui("review", false);
  await ui("status", "Typing");
  assert.equal(get("words").textContent, "Typing");
  await ui("busy", false);
  assert.equal(get("prompt").hidden, false);
  // Nothing the bar can send answers the question.
  assert.deepEqual(sent, []);
});

test("a message names its way out and the bar only reports which button it was", async () => {
  const { get, ui, sent, buttons, text } = loadBar();
  await ui("end", {
    kind: "notice",
    notice: {
      title: "Not sent",
      text: "Everything is still as it was.",
      left: { label: "Discard", act: "dismiss" },
      right: { label: "Try again", act: "carry" },
    },
  });
  assert.equal(get("sheet").hidden, false);
  assert.match(text("sheet"), /Not sent.*DiscardTry again/);
  buttons()[1].onclick();
  assert.equal(get("sheet").hidden, true);
  assert.deepEqual(sent, [["next", "carry"]]);
});

test("a reply is shown as text, with only bold, lists and web addresses formatted", async () => {
  const { get, ui } = loadBar();
  await ui("end", {
    kind: "reply",
    text: "**Over** by 142\n- <img src=x onerror=alert(1)>\n- https://example.com/a.\nhttp://example.com",
  });
  const [reply] = get("sheet").children;
  const [first, list, last] = reply.children;
  assert.equal(first.children[0].localName, "b");
  assert.equal(list.localName, "ul");
  assert.deepEqual(
    [...list.children[0].children],
    ["<img src=x onerror=alert(1)>"],
  );
  assert.equal(list.children[1].children[0].localName, "a");
  assert.equal(list.children[1].children[1], ".");
  assert.deepEqual([...last.children], ["http://example.com"]);
});

test("download progress doesn't cover a reply or come back after it is closed", async () => {
  const { get, ui, text } = loadBar();
  const update = (percent) =>
    ui("update", { title: "Getting Open Sky Next 0.10", text: "", percent });
  await update(0);
  await update(40);
  assert.equal(get("sheet").querySelector(".prog i").style.width, "40%");
  await ui("end", { kind: "reply", text: "Here it is" });
  await update(80);
  assert.equal(text("sheet"), "Here it is");
});

test("voice stops if a microphone opens but never delivers audio", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const permission = Promise.withResolvers();
  const requested = Promise.withResolvers();
  let stopped = 0;
  const track = { stop: () => stopped++ };
  const { submit, sent, ui, get } = loadBar({
    getUserMedia: () => {
      requested.resolve();
      return permission.promise;
    },
  });
  const opening = submit();
  await requested.promise;
  t.mock.timers.tick(10000);
  assert.equal(get("stop").hidden, false);
  assert.deepEqual(sent, []);
  permission.resolve({
    getTracks: () => [track],
    getAudioTracks: () => [track],
  });
  await opening;
  t.mock.timers.tick(5000);
  assert.deepEqual(sent, [["stop", "microphone"]]);
  await ui("reset");
  assert.equal(stopped, 1);
});

test("silent PCM keeps voice active until the audio stream stalls", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { submit, processors, sent, ui } = loadBar({
    invoke: async () => ({ rate: 16000, capture: false }),
  });
  await submit();
  const data = new ArrayBuffer(640);
  t.mock.timers.tick(4000);
  processors[0].port.onmessage({ data });
  t.mock.timers.tick(4999);
  assert.deepEqual(sent, [["audio", data]]);
  t.mock.timers.tick(1);
  assert.deepEqual(sent, [
    ["audio", data],
    ["stop", "microphone"],
  ]);
  await ui("reset");
  t.mock.timers.tick(10000);
  assert.equal(sent.length, 2);
});

test("only the current worklet can report audio or stop a restarted session", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { submit, processors, sent, ui } = loadBar();
  await submit();
  t.mock.timers.tick(3000);
  await ui("reset");
  await submit();
  const data = new ArrayBuffer(960);
  processors[0].onprocessorerror?.();
  processors[0].port.onmessage({ data });
  t.mock.timers.tick(2000);
  processors[1].port.onmessage({ data });
  assert.deepEqual(sent, [["audio", data]]);
  processors[1].onprocessorerror?.();
  processors[1].port.onmessage({ data });
  await ui("reset");
  assert.deepEqual(sent, [
    ["audio", data],
    ["stop", "microphone"],
  ]);
});

test("voice reports a lost track or mismatched PCM without forwarding it", async () => {
  for (const reason of ["ended", "wrongRate"]) {
    const track = { stop() {} };
    const { submit, processors, sent, ui } = loadBar({
      getUserMedia: async () => ({
        getTracks: () => [track],
        getAudioTracks: () => [track],
      }),
    });
    await submit();
    if (reason === "ended") track.onended();
    else processors[0].port.onmessage({ data: new ArrayBuffer(640) });
    await ui("reset");
    assert.deepEqual(sent, [["stop", "microphone"]]);
  }
});

test("only the current voice startup error reaches the bar after reset", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  for (const [next, shown] of [
    ["none", true],
    ["retry", false],
    ["typed", false],
    ["working", false],
  ]) {
    let starts = 0;
    const { get, sent, submit, ui } = loadBar({
      invoke: async (name) => {
        if (name !== "voice") return {};
        if (++starts === 1) throw Error("Failed to start");
        return { rate: 24000, capture: false };
      },
    });
    await submit();
    assert.deepEqual(sent, [["stop"]]);
    await ui("reset");
    if (next === "retry") await submit();
    if (next === "typed") {
      get("prompt").value = "List workflows";
      await submit();
    }
    if (next === "working") await ui("status", "Thinking");
    t.mock.timers.tick(60);
    assert.equal(get("sheet").dataset.kind === "notice", shown, next);
    await ui("reset");
  }
});

test("the bar keeps setup's trial number with the microphone request", async () => {
  const requests = [];
  const { ui } = loadBar({
    invoke: async (name, ...args) => {
      if (name === "voice") requests.push(args);
    },
  });
  await ui("listen", 42);
  assert.deepEqual(requests, [[false, 42]]);
});

for (const phase of ["connecting", "listening"])
  test("releasing the display keeps voice " + phase, async (t) => {
    const connecting = Promise.withResolvers();
    const track = { stop: t.mock.fn() };
    const screen = { stop: t.mock.fn() };
    const { sent, ui, submit, processors } = loadBar({
      invoke: (name) =>
        name === "voice" ? connecting.promise : Promise.resolve({}),
      getUserMedia: async () => ({
        getAudioTracks: () => [track],
        getTracks: () => [track],
      }),
      getDisplayMedia: async () => ({
        getVideoTracks: () => [screen],
        getTracks: () => [screen],
      }),
    });
    t.after(() => ui("reset"));
    const start = submit();
    if (phase === "connecting") await ui("release");
    connecting.resolve({ rate: 24000, capture: true });
    await start;
    if (phase === "listening") await ui("release");
    assert.equal(processors.length, 1);
    assert.equal(track.stop.mock.callCount(), 0);
    assert.equal(screen.stop.mock.callCount(), phase === "listening" ? 1 : 0);
    const data = new ArrayBuffer(960);
    processors[0].port.onmessage({ data });
    track.onended();
    assert.deepEqual(sent, [
      ["audio", data],
      ["stop", "microphone"],
    ]);
    assert.equal(track.stop.mock.callCount(), 1);
    assert.equal(screen.stop.mock.callCount(), 1);
  });

test("a second press while voice connects opens no extra microphone", async () => {
  const connecting = Promise.withResolvers();
  let opened = 0;
  let stopped = 0;
  const { sent, ui, submit } = loadBar({
    invoke: (name) =>
      name === "voice" ? connecting.promise : Promise.resolve({}),
    getUserMedia: async () => {
      opened++;
      const track = { stop: () => stopped++ };
      return { getAudioTracks: () => [track], getTracks: () => [track] };
    },
  });
  const first = submit();
  const second = submit();
  connecting.resolve({ rate: 24000, capture: false });
  await Promise.all([first, second]);
  assert.equal(opened, 1);
  assert.deepEqual(sent, []);
  await ui("reset");
  assert.equal(stopped, 1);
});

test("Carry on before the first transcript keeps the current microphone and waits for fresh speech", async () => {
  const { get, ui, sent, submit, processors } = loadBar();
  await submit();
  await ui("busy", true);
  await ui("end", { kind: "paused", text: "Paused. You took over." });
  await ui("busy", false);
  assert.equal(get("carry").hidden, false);
  sent.length = 0;
  get("carry").onclick();
  assert.deepEqual(sent, [["next", "carry"]]);
  // The main process has no earlier request to replay.
  await ui("listen");
  assert.equal(get("carry").hidden, true);
  assert.equal(get("wave").hidden, false);
  assert.equal(get("stop").hidden, false);
  assert.equal(processors.length, 1);
  await ui("partial", "new request");
  await ui("listen");
  assert.equal(get("words").textContent, "new request");
  assert.equal(processors.length, 1);
  assert.deepEqual(sent, [["next", "carry"]]);
  await ui("reset");
});

test("a listen signal never dismisses a review or a busy request on an active microphone", async () => {
  const { get, ui, submit, processors } = loadBar();
  await submit();
  await ui("busy", true);
  await ui("status", "Reading");
  await ui("listen");
  assert.equal(get("words").textContent, "Reading");
  await ui("review", true);
  await ui("listen");
  assert.equal(get("wave").hidden, true);
  assert.equal(get("carry").hidden, true);
  assert.equal(processors.length, 1);
  await ui("reset");
});

test("the bar takes a new request after someone took over", async () => {
  const pause = async () => {
    const bar = loadBar();
    await bar.ui("end", { kind: "paused", text: "Paused. You took over." });
    assert.equal(bar.get("carry").hidden, false);
    assert.equal(bar.get("prompt").hidden, true);
    return bar;
  };
  // Opening it again.
  const opened = await pause();
  await opened.ui("opened");
  assert.equal(opened.get("carry").hidden, true);
  assert.equal(opened.get("prompt").hidden, false);
  // Typing. The first letter counts, and nothing has to be stopped.
  const typed = await pause();
  typed.key({ key: "h", target: {}, preventDefault() {} });
  assert.equal(typed.get("prompt").hidden, false);
  assert.equal(typed.get("prompt").value, "h");
  assert.deepEqual(typed.sent, []);
  // With the microphone still on, typing turns it off, as it does while
  // Opensky listens.
  const heard = loadBar();
  await heard.submit();
  await heard.ui("end", { kind: "paused", text: "Paused. You took over." });
  assert.equal(heard.get("carry").hidden, false);
  heard.sent.length = 0;
  heard.key({ key: "h", target: {}, preventDefault() {} });
  assert.equal(heard.get("prompt").value, "h");
  assert.deepEqual(heard.sent, [["stop"]]);
});
