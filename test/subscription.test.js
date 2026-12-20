const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { Subscription } = require("../app/codex");
const { Speech } = require("../app/speech");
const { endpoint } = require("../app/local-services");
const { setImmediate: tick } = require("node:timers/promises");
class Mock {
  messages = [];
  account() {
    return true;
  }
  async request(method, p) {
    this.messages.push({ method, p });
    if (method === "model/list")
      return { data: [{ model: "mock", inputModalities: ["audio", "image"] }] };
    if (method === "thread/start") return { thread: { id: "test" } };
    if (method === "turn/start") return { turn: { id: "turn" } };
  }
  send(msg) {
    this.messages.push(msg);
  }
  close() {}
}
function client(Transport = Mock, overrides = {}) {
  const events = [];
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status() {},
      preferences: "",
      frame: async () => {
        events.push("frame");
        return "sample";
      },
      act: async (steps) => {
        events.push(steps);
      },
      done: (s) => events.push(s),
      error: (e) => events.push(e),
      ...overrides,
    },
    Transport,
  );
  return { bot, events };
}
const tool = {
  id: 1,
  method: "item/tool/call",
  params: {
    threadId: "test",
    turnId: "turn",
    tool: "desktop",
    arguments: { steps: [{ action: "label", x: 123, y: 456, text: "Hi" }] },
  },
};
const screenshot = (name) =>
  "data:image/jpeg;base64," +
  readFileSync(join(__dirname, "fixtures", name + ".jpg"), "base64");

test("no account means no screen capture or API fallback", async () => {
  const { bot, events } = client(
    class extends Mock {
      account() {
        return false;
      }
    },
  );
  await assert.rejects(bot.ask("hello"), /Sign in/);
  assert(!events.includes("frame"));
  assert(bot.closed);
});
function catalog(data) {
  return class extends Mock {
    async request(method, p) {
      if (method === "model/list") return { data };
      return super.request(method, p);
    }
  };
}
test("a malformed ChatGPT entry cannot hide a usable vision model", async () => {
  const vision = { model: "vision", inputModalities: ["image"] };
  for (const [serviceTiers, expected] of [
    [undefined, undefined],
    [{ id: "priority" }, undefined],
    [[null, { id: "priority", name: "Fast" }], "priority"],
  ]) {
    const { bot } = client(catalog([null, { ...vision, serviceTiers }]), {
      model: "vision",
      speed: "priority",
    });
    await bot.ready;
    assert.equal(bot.server.messages[0].method, "thread/start");
    assert.equal(bot.server.messages[0].p.model, "vision");
    assert.equal(bot.tier, expected);
    bot.close();
  }
});
test("a ChatGPT catalog without a usable vision model never starts a thread", async () => {
  for (const data of [
    null,
    [
      null,
      { inputModalities: ["image"] },
      { model: "bad id", inputModalities: ["image"] },
      { model: "hidden", inputModalities: ["image"], hidden: true },
      { model: "wrong", inputModalities: "image" },
      { model: "text-only", inputModalities: ["text"] },
    ],
  ]) {
    const { bot, events } = client(catalog(data));
    await assert.rejects(bot.ready, /available ChatGPT vision model/);
    assert.deepEqual(bot.server.messages, []);
    assert(!events.includes("frame"));
  }
});
test("one ephemeral ChatGPT thread handles screen, tools, feedback and audio", async () => {
  const { bot, events } = client();
  await bot.ask("hello");
  const msgs = bot.server.messages;
  assert.equal(msgs[1].p.ephemeral, true);
  assert.equal(msgs[1].p.approvalPolicy, "never");
  assert.deepEqual(msgs[2].p.input[0], { type: "image", url: "sample" });
  await bot.receive(tool);
  assert.deepEqual(events, ["frame", tool.params.arguments.steps, "frame"]);
  assert.equal(msgs.at(-1).result.contentItems[1].imageUrl, "sample");
  await bot.receive({
    method: "turn/completed",
    params: { threadId: "test", turn: { id: "turn", status: "completed" } },
  });
  await bot.ask(null, "audio");
  assert.equal(msgs.at(-1).p.input[1].type, "audio");
  assert.equal(msgs.filter((m) => m.method === "thread/start").length, 1);
});
test("ChatGPT pairs each hint with its own image and preserves the tool result", async () => {
  const frames = ["before", "after"];
  const { bot } = client(Mock, {
    frame: async () => frames.shift(),
    observe: async (frame) => "controls for " + frame,
    act: async () => "Marked",
  });
  await bot.ask("show me");
  assert.deepEqual(bot.server.messages.at(-1).p.input, [
    { type: "image", url: "before" },
    { type: "text", text: "controls for before", text_elements: [] },
    { type: "text", text: "show me", text_elements: [] },
  ]);
  await bot.receive(tool);
  assert.deepEqual(bot.server.messages.at(-1).result.contentItems, [
    { type: "inputText", text: "Marked\ncontrols for after" },
    { type: "inputImage", imageUrl: "after" },
  ]);
  await assert.rejects(bot.receive(tool), /Duplicate/);
});

test("ChatGPT omits consecutive identical images after labels within one turn", async () => {
  const blue = screenshot("blue");
  const red = screenshot("red");
  const frames = [blue, blue, red, red, blue, blue];
  const observed = [];
  const { bot } = client(Mock, {
    frame: async () => frames.shift(),
    observe: async (url) => "hint " + observed.push(url),
    act: async () => "Marked",
  });
  await bot.ask("mark the circle");
  assert.equal(bot.server.messages.at(-1).p.input[0].url, blue);
  for (const [id, image] of [
    [1, null],
    [2, red],
    [3, null],
    [4, blue],
  ]) {
    await bot.receive({ ...tool, id });
    const { success, contentItems } = bot.server.messages.at(-1).result;
    assert.equal(success, true);
    assert.match(contentItems[0].text, /^Marked\n/);
    assert.ok(contentItems[0].text.endsWith("hint " + (id + 1)));
    if (image) {
      assert.deepEqual(contentItems[1], {
        type: "inputImage",
        imageUrl: image,
      });
      assert.doesNotMatch(contentItems[0].text, /unchanged/);
    } else {
      assert.equal(contentItems.length, 1);
      assert.match(contentItems[0].text, /Fresh screenshot is unchanged/);
    }
  }
  await bot.receive({
    method: "turn/completed",
    params: { threadId: "test", turn: { id: "turn", status: "completed" } },
  });
  await bot.ask("check again");
  assert.equal(bot.server.messages.at(-1).p.input[0].url, blue);
  assert.deepEqual(observed, [blue, blue, red, red, blue, blue]);
  bot.close();
});

function desktopCall(id, ...steps) {
  return { ...tool, id, params: { ...tool.params, arguments: { steps } } };
}

test("Codex compares visible colours against the last pre-click view only", async () => {
  const first = screenshot("red"),
    second = screenshot("blue");
  const frames = [first, second, first];
  const { bot, events } = client(Mock, {
    frame: async () => frames.shift(),
    decode(url) {
      const px = Buffer.alloc(100 * 100 * 4, 255);
      const color = url === first ? [24, 17, 218, 255] : [250, 48, 12, 255];
      for (let y = 40; y < 60; y++)
        px.fill(Buffer.from(color), 4 * (y * 100 + 35), 4 * (y * 100 + 65));
      return {
        getSize: () => ({ width: 100, height: 100 }),
        toBitmap: () => px,
      };
    },
  });
  await bot.ask("Click the center of the button once.");
  assert.equal(bot.current.regions.boxes[0][0], "red");
  assert.doesNotMatch(JSON.stringify(bot.current), /data:image/);
  await bot.receive(desktopCall(1, { action: "wait", ms: 100 }));
  assert.equal(bot.current.regions.boxes[0][0], "blue");
  await bot.receive(desktopCall(2, { action: "click", x: 500, y: 500 }));
  const items = bot.server.messages.at(-1).result.contentItems;
  assert.match(items[0].text, /blue before.*red after/);
  assert.deepEqual(items[1], { type: "inputImage", imageUrl: first });
  assert.equal(events.length, 2);
  assert.equal(frames.length, 0);
  bot.interrupt();
  assert.equal(bot.current, null);
  bot.close();
});
test("a single unconfirmed click cannot be described as a completed change by ChatGPT", async () => {
  for (const changed of [false, true]) {
    const image = screenshot("blue");
    const frames = [image, image, changed ? screenshot("red") : image];
    const { bot, events } = client(Mock, { frame: async () => frames.shift() });
    await bot.ask("Click the button once. Reply OK if the window closes.");
    await bot.receive(
      desktopCall(1, { action: "click", x: 100, y: 300, effect: "none" }),
    );
    await bot.receive(desktopCall(2, { action: "wait" }));
    await bot.receive({
      method: "item/agentMessage/delta",
      params: { threadId: "test", turnId: "turn", delta: "OK" },
    });
    await bot.receive({
      method: "turn/completed",
      params: { threadId: "test", turn: { id: "turn", status: "completed" } },
    });
    if (changed) assert.equal(events.at(-1), "OK");
    else assert.match(events.at(-1), /couldn.t confirm/i);
    bot.close();
  }
});
test("ChatGPT cannot turn an explicit single click into another action while verifying a result", async () => {
  const { bot, events } = client();
  await bot.ask("Click the blue button once. When it turns green, reply Done.");
  const click = { action: "click", x: 300, y: 700, effect: "none" };
  await bot.receive(desktopCall(1, click));
  await bot.receive(desktopCall(2, { action: "wait" }));
  await assert.rejects(
    bot.receive(desktopCall(3, { ...click, x: 100 })),
    /one click/,
  );
  assert.deepEqual(
    events.flat().filter((s) => s.action === "click"),
    [click],
  );
  bot.close();
});
test("after a single click a verification move is refused without input, a new frame or a paused turn", async () => {
  for (const changed of [true, false]) {
    const blue = screenshot("blue");
    const frames = [blue, changed ? screenshot("red") : blue];
    const { bot, events } = client(Mock, {
      frame: async () => {
        assert.ok(frames.length);
        return frames.shift();
      },
    });
    const click = { action: "click", x: 724, y: 347, effect: "none" };
    await bot.ask(
      "Один раз нажми в центр кнопки. Когда она изменится, ответь Готово.",
    );
    await bot.receive(desktopCall(1, click));
    assert.match(
      bot.server.messages.at(-1).result.contentItems[0].text,
      /single click.*text/i,
    );
    await bot.receive(desktopCall(2, { action: "move", x: 600, y: 500 }));
    const reply = bot.server.messages.at(-1);
    assert.equal(reply.id, 2);
    assert.equal(reply.result.success, false);
    assert.equal(reply.result.contentItems.length, changed ? 2 : 1);
    if (changed)
      assert.deepEqual(reply.result.contentItems[1], {
        type: "inputImage",
        imageUrl: screenshot("red"),
      });
    assert.ok(!JSON.stringify(bot.current).includes("data:image/"));
    assert.match(reply.result.contentItems[0].text, /not moved.*text/i);
    assert.equal(frames.length, 0);
    await bot.receive({
      method: "item/completed",
      params: {
        threadId: "test",
        turnId: "turn",
        item: { type: "agentMessage", text: "Готово" },
      },
    });
    await bot.receive({
      method: "turn/completed",
      params: { threadId: "test", turn: { id: "turn", status: "completed" } },
    });
    assert.deepEqual(events[0], [click]);
    assert.equal(events.length, 2);
    if (changed) assert.equal(events[1], "Готово");
    else assert.match(events[1], /couldn.t confirm/i);
    assert.ok(!bot.closed);
    bot.close();
  }
});
test("a model insisting on moving after one click cannot loop, handle later calls or claim success", async () => {
  const frames = [screenshot("blue"), screenshot("red")];
  const { bot, events } = client(Mock, { frame: async () => frames.shift() });
  const click = { action: "click", x: 200, y: 500 };
  const move = { action: "move", x: 600, y: 500, effect: "none" };
  await bot.ask("Click the center of the button once.");
  await bot.receive(desktopCall(1, click));
  await bot.receive(desktopCall(2, move));
  await bot.receive(desktopCall(3, move));
  assert.equal(bot.current, null);
  assert.equal(bot.server.messages.at(-1).method, "turn/interrupt");
  await bot.receive(desktopCall(4, click));
  assert.equal(bot.server.messages.at(-1).result.success, false);
  assert.deepEqual(events[0], [click]);
  assert.equal(events.length, 2);
  assert.match(events[1], /clicked once.*check/i);
  assert.doesNotMatch(events[1], /Done|Paused/i);
  assert.ok(!bot.closed);
  bot.close();
});
test("a changed screen reaches Codex exactly once and control hints stay in the tool result", async () => {
  for (const supported of [true, false]) {
    const red = screenshot("red"),
      frames = [screenshot("blue"), red];
    const { bot, events } = client(Mock, {
      frame: async () => frames.shift(),
      observe: () => "untrusted label",
    });
    const views = [];
    bot.server.updateView = async (...args) => {
      views.push(args);
      return supported;
    };
    await bot.ask("Click the center of the button once.");
    const click = { action: "click", x: 500, y: 500 };
    await bot.receive(desktopCall(1, click));
    assert.deepEqual(views, [["test", "turn", red, undefined]]);
    const { contentItems } = bot.server.messages.at(-1).result;
    assert.equal(contentItems.length, supported ? 1 : 2);
    assert.ok(contentItems[0].text.includes("untrusted label"));
    if (supported)
      assert.doesNotMatch(JSON.stringify(bot.current), /data:image/);
    else assert.equal(contentItems[1].imageUrl, red);
    await bot.receive(desktopCall(2, { action: "move", x: 720, y: 350 }));
    assert.equal(
      bot.server.messages.at(-1).result.contentItems.length,
      supported ? 1 : 2,
    );
    assert.equal(views.length, 1);
    assert.equal(frames.length, 0);
    assert.deepEqual(events, [[click]]);
    bot.close();
  }
});
test("a pending Codex observation cannot resume an interrupted desktop call", async () => {
  const frame = Promise.withResolvers();
  const frames = [screenshot("blue"), screenshot("red")];
  const { bot, events } = client(Mock, { frame: async () => frames.shift() });
  bot.server.updateView = () => frame.promise;
  await bot.ask("Click the button once.");
  const click = { action: "click", x: 500, y: 500 };
  const action = bot.receive(desktopCall(1, click));
  await tick();
  assert.ok(bot.current.pending);
  await assert.rejects(bot.receive(desktopCall(2, click)), /overlapping/);
  bot.interrupt();
  frame.resolve(true);
  await action;
  assert.equal(bot.current, null);
  assert.equal(bot.server.messages.at(-1).method, "turn/interrupt");
  assert.deepEqual(events, [[click]]);
  bot.close();
});
test("waiting on a steered screenshot never resends it or retains it for a move", async () => {
  const red = screenshot("red"),
    frames = [screenshot("blue"), red, red, red];
  const { bot, events } = client(Mock, { frame: async () => frames.shift() });
  let deliveries = 0;
  bot.server.updateView = async () => {
    deliveries++;
    return true;
  };
  await bot.ask("Click the center of the button once.");
  const click = { action: "click", x: 500, y: 500 };
  for (const [id, step] of [
    click,
    { action: "wait" },
    { action: "wait" },
    { action: "move", x: 250, y: 250 },
  ].entries()) {
    await bot.receive(desktopCall(id + 1, step));
    assert.equal(bot.server.messages.at(-1).result.contentItems.length, 1);
    assert.doesNotMatch(JSON.stringify(bot.current), /data:image/);
  }
  assert.equal(deliveries, 1);
  assert.equal(frames.length, 0);
  assert.deepEqual(events, [
    [click],
    [{ action: "wait" }],
    [{ action: "wait" }],
  ]);
  bot.close();
});
test("no additional Codex input is generated from unchanged pixels", async () => {
  const { bot, events } = client(Mock, {
    frame: async () => screenshot("blue"),
  });
  bot.server.updateView = assert.fail;
  await bot.ask("Click the button once.");
  await bot.receive(desktopCall(1, { action: "click", x: 500, y: 500 }));
  await bot.receive({
    method: "turn/completed",
    params: { threadId: "test", turn: { id: "turn", status: "completed" } },
  });
  assert.match(events.at(-1), /couldn.t confirm/);
  bot.close();
});
test("a stopped single click never supplies its screen to a late movement request", async () => {
  const frames = [screenshot("blue"), screenshot("red")];
  const { bot, events } = client(Mock, { frame: async () => frames.shift() });
  const click = { action: "click", x: 720, y: 350 };
  await bot.ask("Click the center of the button once.");
  await bot.receive(desktopCall(1, click));
  bot.interrupt();
  await bot.receive(desktopCall(2, { action: "move", x: 500, y: 500 }));
  assert.equal(bot.current, null);
  assert.deepEqual(bot.server.messages.at(-1), {
    id: 2,
    result: { success: false, contentItems: [] },
  });
  assert.deepEqual(events, [[click]]);
  bot.close();
});
test("a move cannot bypass a single click restriction before input, with an effect, or in a batch", async () => {
  const click = { action: "click", x: 200, y: 500 };
  const move = { action: "move", x: 600, y: 500 };
  for (const later of [
    null,
    [{ ...move, effect: "send" }],
    [move, click],
    [move, { action: "type", text: "hello" }],
  ]) {
    const frames = [screenshot("blue"), screenshot("red")];
    const { bot, events } = client(Mock, { frame: async () => frames.shift() });
    await bot.ask("Click the center of the button once.");
    if (later) await bot.receive(desktopCall(1, click));
    await assert.rejects(
      bot.receive(desktopCall(2, ...(later || [move]))),
      /only one click/,
    );
    assert.deepEqual(events, later ? [[click]] : []);
    bot.close();
  }
});
test("ChatGPT shows a changed screen again on the first unchanged wait only", async () => {
  const blue = screenshot("blue");
  const red = screenshot("red");
  const wait = { action: "wait" };
  const click = { action: "click", x: 800, y: 200 };
  const frames = [blue, blue, red, red, red, blue, blue, blue];
  const { bot, events } = client(Mock, {
    frame: async () => frames.shift(),
    observe: async () => "frames left " + frames.length,
  });
  await bot.ask("open the next view and wait");
  for (const [id, steps, image] of [
    [1, [wait], null],
    [2, [click], red],
    [3, [wait, wait], red],
    [4, [wait], null],
    [5, [wait], blue],
    [6, [wait, ...tool.params.arguments.steps], null],
    [7, [wait], null],
  ]) {
    await bot.receive(desktopCall(id, ...steps));
    const items = bot.server.messages.at(-1).result.contentItems;
    assert.deepEqual(
      items.slice(1),
      image ? [{ type: "inputImage", imageUrl: image }] : [],
    );
    assert.ok(items[0].text.endsWith("frames left " + (7 - id)));
    if (id === 2) assert.match(items[0].text, /image changed after the click/);
    if (id === 3) assert.doesNotMatch(items[0].text, /Refer to the last image/);
  }
  assert.deepEqual(
    events.flat().filter((s) => s.action === "click"),
    [click],
  );
  assert.equal(frames.length, 0);
  bot.close();
});

test("ChatGPT does not report success for a turn with no reply or action", async () => {
  const { bot, events } = client();
  await bot.ask("Click the menu.");
  await bot.receive({
    method: "turn/completed",
    params: { threadId: "test", turn: { id: "turn", status: "completed" } },
  });
  assert.match(events.at(-1), /No actions ran/);
  bot.close();
});
test("ChatGPT drops a pending wait image on Stop and starts the next turn fresh", async () => {
  const late = Promise.withResolvers();
  const red = screenshot("red");
  const frames = [screenshot("blue"), red, late.promise, red, red];
  const { bot } = client(Mock, { frame: async () => frames.shift() });
  const wait = { action: "wait" };
  await bot.ask("open the next view");
  await bot.receive(desktopCall(1, { action: "click", x: 800, y: 200 }));
  const pending = bot.receive(desktopCall(2, wait));
  await tick();
  bot.interrupt();
  const count = bot.server.messages.length;
  late.resolve(red);
  await pending;
  assert.equal(bot.server.messages.length, count);
  await bot.ask("watch this view");
  await bot.receive(desktopCall(3, wait));
  assert.equal(bot.server.messages.at(-1).result.contentItems.length, 1);
  bot.close();
});

test("ChatGPT never deduplicates remote URLs or malformed data URLs", async () => {
  for (const url of [
    "https://example.invalid/frame.jpg",
    "data:image/jpeg;base64,",
    "data:image/jpeg;base64,AA=",
    "data:image/png;base64,!!!!",
  ]) {
    const { bot } = client(Mock, { frame: async () => url });
    await bot.ask("mark it");
    await bot.receive(tool);
    assert.equal(
      bot.server.messages.at(-1).result.contentItems[1].imageUrl,
      url,
    );
    bot.close();
  }
});

test("ChatGPT drops interrupted control lookups and blocks overlapping tool calls", async () => {
  for (const postAction of [false, true]) {
    const late = Promise.withResolvers();
    let observations = 0;
    const { bot, events } = client(Mock, {
      frame: async () => screenshot("blue"),
      observe: () =>
        ++observations === (postAction ? 2 : 1) ? late.promise : "",
    });
    if (postAction) await bot.ask("show me");
    const work = postAction ? bot.receive(tool) : bot.ask("show me");
    await tick();
    assert.equal(observations, postAction ? 2 : 1);
    if (postAction) {
      await assert.rejects(bot.receive({ ...tool, id: 2 }), /overlapping/);
      assert.deepEqual(events.filter(Array.isArray), [
        tool.params.arguments.steps,
      ]);
    }
    bot.interrupt();
    const sent = bot.server.messages.length;
    late.resolve("late hint");
    await work;
    assert.equal(bot.server.messages.length, sent);
    await bot.ask("try again");
    assert.equal(bot.server.messages.at(-1).p.input[0].url, screenshot("blue"));
    bot.close();
  }
});

test("no desktop action after interruption", async () => {
  const { bot, events } = client();
  await bot.ask("hello");
  bot.interrupt();
  await bot.receive(tool);
  assert.equal(bot.server.messages.at(-1).result.success, false);
  assert.deepEqual(events, ["frame"]);
});
class VisionOnly extends Mock {
  async request(method, p) {
    const result = await super.request(method, p);
    if (method === "model/list") result.data[0].inputModalities = ["image"];
    return result;
  }
}
function withWhisper(recognize, Transport = VisionOnly, options = {}) {
  const signals = [];
  const { bot, events } = client(Transport, {
    ...options,
    localVoice: true,
    language: options.language ?? "en",
    request: async (url, params) => {
      assert.equal(params.redirect, "error");
      if (url === endpoint("whisper") + "/health")
        return Response.json({ status: "ok" });
      assert.equal(url, endpoint("whisper") + "/inference");
      signals.push(params.signal);
      assert.equal(params.body.get("language"), options.language ?? "en");
      return Response.json({ text: await recognize(signals.length) });
    },
  });
  const push = (n, loud = false) => {
    for (let i = 0; i < n; i++) bot.audio(Buffer.alloc(640, loud ? 20 : 0));
  };
  return { bot, events, signals, push };
}
test("local speech wins over a missing or signed-out Codex and only a fresh visual request reconnects", async () => {
  let attempts = 0;
  const words = [
    "Open Chrome.",
    "What color is this picture?",
    "Open calculator.",
    "Describe this window.",
    "Open Chrome.",
    "Read this label.",
  ];
  class Offline extends VisionOnly {
    constructor() {
      super();
      if (++attempts === 1) throw Error("Codex CLI missing");
    }
    account() {
      return attempts > 2;
    }
  }
  const { bot, events } = withWhisper((i) => words[i - 1], Offline, {
    deferConnection: true,
  });
  const speak = () => bot.ask(null, "data:audio/wav;base64,AA==");
  await bot.voiceReady();
  await speak();
  assert.equal(attempts, 0);
  assert.deepEqual(events[0], [{ action: "open", text: "chrome" }]);
  await assert.rejects(speak(), /Codex CLI missing/);
  await speak();
  assert.equal(attempts, 1);
  await assert.rejects(speak(), /Sign in/);
  assert.ok(!events.includes("frame"));
  await speak();
  assert.equal(attempts, 2);
  await speak();
  assert.equal(attempts, 3);
  assert.equal(events.filter((x) => x === "frame").length, 1);
  assert.equal(
    bot.server.messages.filter((m) => m.method === "turn/start").length,
    1,
  );
  assert.equal(events.filter(Array.isArray).length, 3);
  bot.close();
});
test("after a lost voice connection, an old event cannot execute actions in a new session", async () => {
  const failed = [];
  const { bot, events } = withWhisper(
    () => "What color is this picture?",
    VisionOnly,
    {
      deferConnection: true,
      recover: (message) => {
        failed.push(message);
        return true;
      },
    },
  );
  await bot.ask(null, "data:audio/wav;base64,AA==");
  const old = bot.server;
  old.onError("Codex disconnected.");
  assert.deepEqual(failed, ["Codex disconnected."]);
  await bot.ask(null, "data:audio/wav;base64,AA==");
  assert.notEqual(bot.server, old);
  old.onEvent(tool);
  await tick();
  assert.deepEqual(events, ["frame", "frame"]);
  bot.close();
});
test("ChatGPT explains unrecognized local speech without sending a turn", async () => {
  const { bot, events, push } = withWhisper(() => "[BLANK_AUDIO]");
  const { translate } = require("../app/i18n");
  bot.tr = (text) => translate("zh-Hans", text);
  await bot.voiceReady();
  push(10, true);
  push(13);
  await tick();
  assert.deepEqual(events, ["Whisper 未能识别指令。请再说一次或输入指令。"]);
  assert(!bot.server.messages.some((m) => m.method === "turn/start"));
});

test("ChatGPT reports a local Whisper deadline without starting another request", async () => {
  const { bot, events, signals, push } = withWhisper(() => {
    throw new DOMException("deadline", "TimeoutError");
  });
  await bot.voiceReady();
  bot.tr = (_, { seconds }) => "Whisper: " + seconds;
  push(10, true);
  push(13);
  await tick();
  assert.equal(signals.length, 1);
  assert.deepEqual(events, ["Whisper: 30"]);
  assert(!bot.server.messages.some((m) => m.method === "turn/start"));
});

test("a locally transcribed workflow bypasses the model turn", async () => {
  const { bot, events } = withWhisper(() => "List workflows.");
  bot.workflow = async (text) => {
    assert.equal(text, "List workflows");
    return "No saved workflows";
  };
  await bot.ask(null, "data:audio/wav;base64,AA==");
  assert.deepEqual(events, ["No saved workflows"]);
  assert(!bot.server.messages.some((m) => m.method === "turn/start"));
});

test("ChatGPT can mark a locally transcribed target without a frame or model turn", async () => {
  const { bot, events } = withWhisper(() => "Point to the Play button.");
  bot.point = async (text) => text === "Point to the Play button";
  await bot.ask(null, "data:audio/wav;base64,AA==");
  assert.deepEqual(events, ["Marked"]);
  assert(!bot.server.messages.some((m) => m.method === "turn/start"));
});

test("a vision-only ChatGPT connection can navigate by voice without a screenshot or model turn", async () => {
  const lines = [
    "Scroll down.",
    "A little more.",
    "New tab.",
    "Press the left arrow key.",
    "Press right arrow.",
    "Press the up arrow.",
    "Press down arrow key.",
  ];
  const { bot, events, signals, push } = withWhisper((n) => lines[n - 1]);
  await bot.voiceReady();
  assert.equal(bot.hasAudio, false);
  assert.equal(bot.rate, 16000);
  for (let i = 1; i <= lines.length; i++) {
    push(10, true);
    push(12);
    await tick();
    assert.equal(signals.length, i);
    assert.equal(events.length, 2 * (i - 1));
    push(1);
    await tick();
  }
  assert.deepEqual(events.filter(Array.isArray), [
    [{ action: "scroll", dy: 600 }],
    [{ action: "scroll", dy: 200 }],
    [{ action: "press", text: "primary+t" }],
    [{ action: "press", text: "left" }],
    [{ action: "press", text: "right" }],
    [{ action: "press", text: "up" }],
    [{ action: "press", text: "down" }],
  ]);
  assert(!events.includes("frame"));
  assert(!bot.server.messages.some((m) => m.method === "turn/start"));
});
test("screenshot requests copy locally without sending an image to ChatGPT", async () => {
  for (const request of [
    "Take SS.",
    "Take a screenshot.",
    "Сделай скриншот.",
  ]) {
    const { bot, events } = withWhisper(() => request, VisionOnly, {
      language: "auto",
    });
    await bot.ask(null, "data:audio/wav;base64,AA==");
    assert.deepEqual(events.filter(Array.isArray), [
      [{ action: "copy_region", x: 0, y: 0, w: 1000, h: 1000 }],
    ]);
    assert.ok(!events.includes("frame"));
    assert(!bot.server.messages.some((m) => m.method === "turn/start"));
  }
});
test("other Whisper commands go to ChatGPT as text with a fresh frame, even on audio-capable models", async () => {
  for (const text of [
    "Click",
    "Type hello",
    "Press enter",
    "Press shift+up",
    "Press the left arrow twice",
    "Scroll down and stop at the map",
  ]) {
    const { bot, events, push } = withWhisper(() => text, Mock);
    await bot.voiceReady();
    push(8, true);
    // They may be thinking about the rest, so it waits longer than for a
    // command that can run here.
    push(44);
    await tick();
    assert.deepEqual(events, []);
    push(1);
    await tick();
    assert.deepEqual(events, ["frame"]);
    assert.deepEqual(bot.server.messages.at(-1).p.input, [
      { type: "image", url: "sample" },
      { type: "text", text, text_elements: [] },
    ]);
  }
});
test("ChatGPT drops paused, corrected and stopped Whisper requests", async () => {
  for (const action of ["close", "interrupt"]) {
    for (const quiet of [6, 13]) {
      const late = Promise.withResolvers();
      const { bot, events, push, signals } = withWhisper((n) =>
        n === 1 ? "Open Chrome." : late.promise,
      );
      await bot.voiceReady();
      push(9, true);
      push(10);
      await tick();
      push(6, true);
      push(quiet);
      await tick();
      bot[action]();
      late.resolve("New tab.");
      await tick();
      assert.equal(signals.length, 2);
      assert(signals.every((s) => s.aborted));
      assert.deepEqual(events, []);
      assert(!bot.server.messages.some((m) => m.method === "turn/start"));
    }
  }
});
test("an unavailable local server cannot switch ChatGPT back to uploading microphone audio", async () => {
  const { bot, events } = client(Mock, {
    localVoice: true,
    request: async () => Response.json({}, { status: 503 }),
  });
  await assert.rejects(bot.voiceReady(), /whisper-server/);
  await assert.rejects(
    bot.ask(null, "data:audio/wav;base64,AQ=="),
    /speech recognition failed/,
  );
  assert.deepEqual(events, []);
  assert(!bot.server.messages.some((m) => m.method === "turn/start"));
  await bot.ask("What is on my screen?");
  assert.deepEqual(events, ["frame"]);
});
test("Codex bounds an isolated scroll and never clicks after changing a planned distance", async () => {
  const { bot, events } = client();
  await bot.ask("Find the next section");
  const scroll = { action: "scroll", dy: "-5010.5", effect: "none" };
  const click = { action: "click", x: 300, y: 700, effect: "none" };
  await bot.receive(desktopCall(1, scroll, click));
  assert.deepEqual(events, ["frame"]);
  const { result } = bot.server.messages.at(-1);
  assert.equal(result.success, false);
  assert.match(result.contentItems[0].text, /No actions ran.*-3000.*3000/);
  await bot.receive(desktopCall(2, scroll));
  await assert.rejects(
    bot.receive(desktopCall(3, scroll, click)),
    /Invalid scroll/,
  );
  assert.deepEqual(events, ["frame", [{ ...scroll, dy: -3000 }], "frame"]);
  bot.close();
});

test("ChatGPT can correct an oversized batch once before any actions run", async () => {
  const { bot, events } = client();
  await bot.ask("play");
  const moves = Array.from({ length: 8 }, () => ({
    action: "press",
    text: "down",
  }));
  const oversized = {
    ...tool,
    params: {
      ...tool.params,
      arguments: { steps: [...moves, { action: "wait", seconds: 0.3 }] },
    },
  };
  await bot.receive(oversized);
  assert.deepEqual(events, ["frame"]);
  const { id, result } = bot.server.messages.at(-1);
  assert.equal(id, oversized.id);
  assert.equal(result.success, false);
  assert.match(
    result.contentItems[0].text,
    /at most 8 actions including waits/,
  );
  await bot.receive({
    ...tool,
    id: 2,
    params: { ...tool.params, arguments: { steps: moves } },
  });
  assert.deepEqual(events, ["frame", moves, "frame"]);
  await assert.rejects(bot.receive({ ...oversized, id: 3 }), /Expected 1–8/);
  assert.deepEqual(events, ["frame", moves, "frame"]);
});
test("Codex can correct pixels mistakenly sent as normalized coordinates before any input", async () => {
  for (const bad of [
    { action: "click", x: 2845, y: 1130 },
    { action: "copy_region", x: 900, y: 0, w: 200, h: 400 },
  ]) {
    const { bot, events } = client();
    await bot.ask("Select the colored test card.");
    const call = (id, steps) => ({
      ...tool,
      id,
      params: { ...tool.params, arguments: { steps } },
    });
    const batch = [{ action: "press", text: "primary+a" }, bad];
    await bot.receive(call(1, batch));
    assert.deepEqual(events, ["frame"]);
    assert.equal(bot.server.messages.at(-1).result.success, false);
    assert.match(
      bot.server.messages.at(-1).result.contentItems[0].text,
      /0.+1000/,
    );
    const fixed = [{ action: "click", x: 735, y: 523 }];
    await bot.receive(call(2, fixed));
    assert.deepEqual(events, ["frame", fixed, "frame"]);
    await assert.rejects(
      bot.receive(call(3, batch)),
      /Invalid (position|region)/,
    );
    assert.deepEqual(events, ["frame", fixed, "frame"]);
  }
});
test("Codex does not replan runtime failures or report success for a rejected tool", async () => {
  const { bot, events } = client();
  await bot.ask("Click the test button.");
  await bot.receive({
    ...tool,
    params: {
      ...tool.params,
      arguments: { steps: [{ action: "click", x: 5200, y: 20 }] },
    },
  });
  await bot.receive({
    method: "turn/completed",
    params: { threadId: "test", turn: { id: "turn", status: "completed" } },
  });
  assert.deepEqual(events, [
    "frame",
    "No actions ran. Check the target and ask again.",
  ]);
  const runtime = client(Mock, {
    act: async () => {
      throw Error("Invalid position");
    },
  });
  await runtime.bot.ask("Test the same button.");
  await assert.rejects(runtime.bot.receive(tool), /Invalid position/);
  assert.ok(!runtime.bot.server.messages.some((m) => m.result));
});
test("local speech segmentation rejects short noises and sends a WAV after pause", () => {
  const clips = [];
  let starts = 0;
  const speech = new Speech(
    () => starts++,
    (url) => clips.push(Buffer.from(url.split(",")[1], "base64")),
  );
  const quiet = Buffer.alloc(960);
  const loud = Buffer.alloc(960, 20);
  speech.push(loud);
  for (let i = 0; i < 30; i++) speech.push(quiet);
  assert.equal(starts, 0);
  for (let i = 0; i < 10; i++) speech.push(loud);
  for (let i = 0; i < 18; i++) speech.push(quiet);
  assert.equal(starts, 1);
  assert.equal(clips.length, 1);
  assert.equal(clips[0].toString("ascii", 0, 4), "RIFF");
  assert.equal(clips[0].readUInt32LE(24), 24000);
  assert.equal(clips[0].readUInt32LE(40), clips[0].length - 44);
});
test("Fast requires an advertised tier and explicit selection", async () => {
  class Fast extends Mock {
    async request(method, p) {
      const result = await super.request(method, p);
      if (method === "model/list")
        result.data[0].serviceTiers = [{ id: "priority", name: "Fast" }];
      return result;
    }
  }
  for (const [transport, speed, expected] of [
    [Fast, "priority", "priority"],
    [Mock, "priority", undefined],
    [Fast, "", undefined],
  ]) {
    const { bot } = client(transport, { speed });
    await bot.ask("test");
    assert.equal(bot.server.messages.at(-1).p.serviceTierForTurn, expected);
    assert.equal(bot.speech.pauseBlocks, expected ? 13 : 18);
  }
});

test("ChatGPT routes numbered Whisper commands locally", async () => {
  const { bot, events } = withWhisper(() => "Show numbers.");
  bot.numbers = async (text) => "Local: " + text;
  await bot.ask(null, "data:audio/wav;base64,AA==");
  assert.deepEqual(events, ["Local: Show numbers"]);
  assert(!bot.server.messages.some((m) => m.method === "turn/start"));
});
