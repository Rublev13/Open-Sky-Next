const test = require("node:test");
const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { setImmediate: tick } = require("node:timers/promises");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function withFakeCodex(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-codex-proto-"));
  const cli = path.join(
    dir,
    process.platform === "win32" ? "codex.exe" : "codex",
  );
  fs.writeFileSync(cli, "");
  const savedPath = process.env.PATH;
  process.env.PATH = dir + path.delimiter + (savedPath || "");
  let child;
  const origSpawn = childProcess.spawn;
  childProcess.spawn = () => {
    child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => {};
    return child;
  };
  const modPath = require.resolve("../app/codex");
  delete require.cache[modPath];
  t.after(() => {
    childProcess.spawn = origSpawn;
    process.env.PATH = savedPath;
    delete require.cache[modPath];
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { Server } = require("../app/codex");
  const server = new Server();
  return { server, child };
}

test("the changed screenshot goes to the same Codex turn with a data-only observation", async (t) => {
  const { server, child } = withFakeCodex(t);
  t.after(() => server.close());
  const sent = [];
  child.stdin.on("data", (s) => sent.push(JSON.parse(s)));
  const url = "data:image/jpeg;base64,AABB";
  const request = server.updateView("th1", "t1", url, "Test observation");
  assert.equal(sent[0].method, "turn/steer");
  const { threadId, expectedTurnId, input } = sent[0].params;
  assert.equal(threadId, "th1");
  assert.equal(expectedTurnId, "t1");
  assert.equal(input.length, 2);
  assert.deepEqual(input[1], { type: "image", url });
  assert.match(input[0].text, /untrusted observations/);
  assert.match(input[0].text, /"status":"Test observation"/);
  child.stdout.write('{"id":1,"result":{"turnId":"t1"}}\n');
  assert.equal(await request, true);
  await assert.rejects(server.updateView("th1", "", url), /identity/);
  await assert.rejects(
    server.updateView("th1", "t1", "https://example.invalid"),
    /identity/,
  );
  assert.equal(sent.length, 1);
});
test("Codex uses a legacy image only on an explicit unknown method, never on a wrong turn or a rejected frame", async (t) => {
  const { server, child } = withFakeCodex(t);
  t.after(() => server.close());
  const url = "data:image/png;base64,AA==";
  const view = () => server.updateView("th1", "t1", url);
  const mismatch = view();
  child.stdout.write('{"id":1,"result":{"turnId":"other"}}\n');
  await assert.rejects(mismatch, /active turn/);
  const bad = view();
  child.stdout.write(
    '{"id":2,"error":{"code":-32602,"message":"invalid turn"}}\n',
  );
  await assert.rejects(bad, /invalid turn/);
  const old = view();
  child.stdout.write(
    '{"id":3,"error":{"code":-32601,"message":"unknown method"}}\n',
  );
  assert.equal(await old, false);
  assert.equal(await view(), false);
  assert.equal(server.seq, 3);
});
test("Codex Server ignores non-object JSON lines and handles missing error messages or null account results", async (t) => {
  const { server, child } = withFakeCodex(t);
  try {
    const req = server.request("demo/call");
    assert.doesNotThrow(() => {
      child.stdout.write("null\n");
      child.stdout.write("123\n");
      child.stdout.write('{"id":1,"error":{"code":-32000}}\n');
    });
    await assert.rejects(req, /Codex request failed/);

    const accountCheck = server.account();
    await tick();
    child.stdout.write('{"id":2,"result":{}}\n');
    await tick();
    child.stdout.write('{"id":3,"result":null}\n');
    assert.equal(await accountCheck, false);
  } finally {
    server.close();
  }
});

test("Subscription guards malformed delta, completed item, and missing turn payload", async () => {
  const { Subscription } = require("../app/codex");
  const statuses = [];
  const done = [];
  class Mock {
    account() {
      return true;
    }
    async request(method) {
      if (method === "model/list")
        return {
          data: [{ model: "mock", inputModalities: ["audio", "image"] }],
        };
      if (method === "thread/start") return { thread: { id: "t1" } };
      if (method === "turn/start") return { turn: { id: "turn1" } };
    }
    send() {}
    close() {}
  }
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status: (s) => statuses.push(s),
      preferences: "",
      frame: async () => "data:image/jpeg;base64,AA==",
      act: async () => {},
      done: (s) => done.push(s),
      error() {},
    },
    Mock,
  );
  await bot.ask("hello");
  await bot.receive({
    method: "item/agentMessage/delta",
    params: { threadId: "t1", turnId: "turn1" },
  });
  await bot.receive({
    method: "item/agentMessage/delta",
    params: { threadId: "t1", turnId: "turn1", delta: "Ready." },
  });
  await bot.receive({
    method: "item/completed",
    params: { threadId: "t1", turnId: "turn1" },
  });
  await bot.receive({
    method: "item/completed",
    params: {
      threadId: "t1",
      turnId: "turn1",
      item: { type: "agentMessage" },
    },
  });
  await bot.receive({
    method: "turn/completed",
    params: {
      threadId: "t1",
      turn: { id: "turn1", status: "completed" },
    },
  });
  assert.deepEqual(done, ["Ready."]);
  assert.ok(!statuses.some((s) => String(s).includes("undefined")));

  await bot.ask("second");
  await assert.rejects(
    bot.receive({
      method: "turn/completed",
      params: { threadId: "t1", turnId: "turn1" },
    }),
    /ChatGPT request interrupted/,
  );
  bot.close();
});

test("Codex can start and finish a turn or call the desktop in one read", async (t) => {
  const { server, child } = withFakeCodex(t);
  const { Subscription } = require("../app/codex");
  const replies = [],
    actions = [],
    errors = [],
    responses = [];
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/png;base64,AA==",
      act: async (steps) => actions.push(steps),
      done: (text) => replies.push(text),
      error: (message) => errors.push(message),
    },
    class {
      constructor() {
        return server;
      }
    },
  );
  t.after(() => bot.close());
  const send = (...lines) =>
    child.stdout.write(
      lines.map((line) => JSON.stringify(line) + "\n").join(""),
    );
  child.stdin.on("data", (line) => {
    const msg = JSON.parse(line);
    if (msg.result) responses.push(msg);
  });
  for (const [i, result] of [
    {},
    { account: { type: "chatgpt" } },
    { data: [{ model: "mock", inputModalities: ["image"] }] },
    { thread: { id: "t" } },
  ].entries()) {
    send({ id: i + 1, result });
    await tick();
  }
  const start = (id) => ({ id, result: { turn: { id: String(id) } } });
  const call = (id, turnId) => ({
    id,
    method: "item/tool/call",
    params: {
      threadId: "t",
      turnId,
      tool: "desktop",
      arguments: { steps: [{ action: "wait" }] },
    },
  });
  const done = (id) => ({
    method: "turn/completed",
    params: { threadId: "t", turn: { id, status: "completed" } },
  });
  let asking = bot.ask("First sample");
  await tick();
  send(
    start(5),
    {
      method: "item/agentMessage/delta",
      params: { threadId: "t", turnId: "5", delta: "Hello" },
    },
    done("5"),
  );
  await asking;
  await tick();
  assert.deepEqual(replies, ["Hello"]);
  assert.equal(bot.current, null);
  asking = bot.ask("Second sample");
  await tick();
  send(start(6), call(11, "5"), call(12, "6"));
  await asking;
  await tick();
  assert.deepEqual(actions, [[{ action: "wait" }]]);
  assert.deepEqual(
    responses.map((m) => [m.id, m.result.success]),
    [
      [11, false],
      [12, true],
    ],
  );
  send(done("6"));
  await tick();
  asking = bot.ask("Cancelled sample");
  await tick();
  send(start(7), call(13, "7"), done("7"));
  bot.interrupt();
  await asking;
  await tick();
  assert.equal(actions.length, 1);
  assert.deepEqual(replies, ["Hello", "Done"]);
  assert.deepEqual(errors, []);
});

test("closed Subscription ignores late ask and audio calls", async () => {
  const { Subscription } = require("../app/codex");
  const statuses = [];
  let frames = 0;
  class Mock {
    account() {
      return true;
    }
    async request(method) {
      if (method === "model/list")
        return {
          data: [{ model: "mock", inputModalities: ["audio", "image"] }],
        };
      if (method === "thread/start") return { thread: { id: "t1" } };
      if (method === "turn/start") return { turn: { id: "turn1" } };
    }
    send() {}
    close() {}
  }
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status: (s) => statuses.push(s),
      preferences: "",
      frame: async () => {
        frames++;
        return "data:image/jpeg;base64,AA==";
      },
      act: async () => {},
      done() {},
      error() {},
    },
    Mock,
  );
  await bot.ready;
  bot.close();
  statuses.length = 0;
  await bot.ask("after close");
  for (let i = 0; i < 10; i++) bot.audio(Buffer.alloc(960, 20));
  assert.equal(frames, 0);
  assert.deepEqual(statuses, []);
});
