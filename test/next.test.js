const test = require("node:test");
const assert = require("node:assert/strict");
const { BarBounds, compact, placeWindow } = require("../app/bar-bounds");
const { WorkScreen, screenPoint } = require("../app/share");
const { inspectServer, localServer } = require("../app/connections");
const { OnDevice, model } = require("../app/on-device");
const { openWindowsApp } = require("../app/windows-apps");
const { local } = require("../app/commands");
const { EventEmitter } = require("node:events");
test("a review cannot inherit the location of a bar on a different monitor", () => {
  const layout = new BarBounds();
  const left = { x: -1920, y: 358, width: 1920, height: 1032 };
  layout.place(left, null);
  assert.equal(
    layout.anchor({ x: 0, y: 0, width: 2560, height: 1392 }),
    undefined,
  );
  assert.equal(layout.anchor(left).center, -960);
});
test("idle Ollama lists installed local vision models without loading weights or sending a picture", async (t) => {
  const old = process.env.OPENSKY_OLLAMA_PORT;
  t.after(() => {
    if (old === undefined) delete process.env.OPENSKY_OLLAMA_PORT;
    else process.env.OPENSKY_OLLAMA_PORT = old;
  });
  process.env.OPENSKY_OLLAMA_PORT = "19437";
  const queried = [];
  const request = async (url, init) => {
    assert.ok(url.startsWith("http://127.0.0.1:19437/"));
    assert.equal(init.redirect, "error");
    assert.equal(init.headers?.Authorization, undefined);
    if (url.endsWith("/api/ps")) return Response.json({ models: [] });
    if (url.endsWith("/api/tags"))
      return Response.json({
        models: [
          { name: "chat-only" },
          { name: "qwen3-vl:2b-instruct" },
          { name: "qwen3-vl:2b-instruct" },
          { name: "remote", remote_model: "hosted" },
          { name: "remote-hidden" },
          { name: "bad cloud" },
        ],
      });
    assert.ok(url.endsWith("/api/show"));
    const body = JSON.parse(init.body);
    assert.deepEqual(Object.keys(body), ["model"]);
    queried.push(body.model);
    return Response.json({
      capabilities: body.model === "chat-only" ? ["completion"] : ["vision"],
      remote_host: body.model === "remote-hidden" ? "cloud" : undefined,
    });
  };
  const result = await inspectServer("http://localhost:19437", "", request);
  assert.equal(result.connection, "ollama");
  assert.equal(result.root, "http://127.0.0.1:19437/v1");
  assert.deepEqual(result.models, [
    { id: "qwen3-vl:2b-instruct", sees: null, installed: true },
  ]);
  assert.deepEqual(queried.sort(), [
    "chat-only",
    "qwen3-vl:2b-instruct",
    "remote-hidden",
  ]);
});
test("the native Ollama probe uses images with no key and checks a finished reply", async () => {
  for (const reason of ["stop", "length"]) {
    const result = await inspectServer(
      "http://localhost:11434/v1",
      "",
      async (url, init) => {
        if (url.endsWith("/api/ps"))
          return Response.json({ models: [{ name: "qlocal" }] });
        if (url.endsWith("/api/show"))
          return Response.json({ capabilities: ["vision"] });
        if (url.endsWith("/api/tags")) return Response.json({ models: [] });
        assert.equal(url, "http://127.0.0.1:11434/api/chat");
        const body = JSON.parse(init.body);
        assert.equal(body.think, false);
        assert.equal(body.stream, false);
        assert.ok(body.messages[0].images[0]);
        return Response.json({
          done: true,
          done_reason: reason,
          message: { content: "Red blue" },
        });
      },
    );
    assert.equal(result.connection, "ollama");
    assert.equal(result.models[0].sees, reason === "stop");
  }
});
test("Ollama checks vision support and skips cloud instances before testing", async () => {
  const result = await inspectServer(
    "http://127.0.0.1:11434",
    "",
    async (url, init) => {
      if (url.endsWith("/api/ps"))
        return Response.json({
          models: [
            { name: "remote", remote_host: "cloud.example" },
            { name: "local-vl" },
          ],
        });
      assert.equal(JSON.parse(init.body).model, "local-vl");
      if (url.endsWith("/api/show"))
        return Response.json({ capabilities: ["vision"] });
      assert.equal(url, "http://127.0.0.1:11434/api/chat");
      return Response.json({
        done: true,
        done_reason: "stop",
        message: { content: "Red blue" },
      });
    },
  );
  assert.equal(result.connection, "ollama");
  assert.deepEqual(result.models, [{ id: "local-vl", sees: true }]);
});
test("Anthropic uses its own HTTPS endpoint and the normal desktop tool", async () => {
  const { Anthropic } = require("../app/vercel");
  const { testPicture } = require("../app/connections");
  let answer;
  const client = new Anthropic(
    "example",
    {
      model: "claude-sonnet-5-5",
      preferences: "",
      arm() {},
      status() {},
      frame: async () => testPicture,
      done: (v) => (answer = v),
      error: assert.fail,
    },
    async (url, init) => {
      assert.equal(url, "https://api.anthropic.com/v1/chat/completions");
      assert.equal(init.redirect, "error");
      const data = JSON.parse(init.body);
      assert.equal(data.tools[0].function.name, "desktop");
      assert.equal(data.max_tokens, 2048);
      return vision();
    },
  );
  await client.ask("What colors do you see on my screen?");
  assert.equal(answer, "Red blue");
  client.close();
});

const monitor = (id, x, y, w, h, scaleFactor) => {
  const bounds = {
    x,
    y,
    width: Math.round(w / scaleFactor),
    height: Math.round(h / scaleFactor),
  };
  return {
    id,
    bounds,
    workArea: { ...bounds, height: bounds.height - 48 },
    scaleFactor,
  };
};
test("4K and Full HD retain physical labels and independent logical coordinates", () => {
  for (const scale of [1, 1.25, 1.5, 1.75, 2]) {
    const main = monitor(1, 0, 0, 3840, 2160, scale);
    for (const [x, y] of [
      [-1920, 358],
      [0, -1080],
      [main.bounds.width, 0],
      [0, main.bounds.height],
    ]) {
      const other = monitor(2, x, y, 1920, 1080, 1);
      let primary = main;
      const work = new WorkScreen({
        getPrimaryDisplay: () => primary,
        getAllDisplays: () => [other, main],
      });
      const label = work.options()[0];
      assert.equal(label.scale, scale * 100);
      assert.ok(
        Math.abs(label.width - 3840) <= 1 && Math.abs(label.height - 2160) <= 1,
      );
      work.choose(2);
      assert.deepEqual(screenPoint(work.display().bounds, { x: 500, y: 500 }), {
        x: x + 960,
        y: y + 540,
      });
      assert.deepEqual(screenPoint(other.bounds, { x: 1000, y: 1000 }), {
        x: x + 1919,
        y: y + 1079,
      });
      assert.deepEqual(screenPoint(other.bounds, { x: 0, y: 0 }), { x, y });
      primary = other;
      assert.equal(work.display(), other);
      work.removed(2);
      assert.throws(() => work.display());
    }
    const bar = new BarBounds();
    const first = bar.place(main.workArea, null, compact, main);
    assert.ok(Number.isInteger(first.y * scale));
    assert.deepEqual(bar.fit({ getDisplayMatching: () => main }, first), first);
  }
});
test("a cross-DPI move corrects the old scale once and never loops", () => {
  const wanted = { x: -1200, y: 360, ...compact };
  let moves = 0;
  const win = {
    getBounds: () => (moves === 1 ? { ...wanted, width: 160 } : wanted),
    setBounds: () => moves++,
  };
  placeWindow(win, wanted, "win32");
  assert.equal(moves, 2);
  moves = 0;
  placeWindow(
    { ...win, getBounds: () => ({ ...wanted, height: 43 }) },
    wanted,
    "win32",
  );
  assert.equal(moves, 1);
});
test("Windows can identify the other unnamed capture only with two distinct displays and a confirmed primary", () => {
  const displays = [
    monitor(1, 0, 0, 3840, 2160, 1.5),
    monitor(2, -1920, 358, 1920, 1080, 1),
  ];
  const work = new WorkScreen({
    getPrimaryDisplay: () => displays[0],
    getAllDisplays: () => displays,
  });
  const sources = [{ id: "screen:3:0" }, { id: "screen:1:0" }];
  work.choose(2);
  assert.equal(
    work.source(sources, () => 1),
    sources[0],
  );
  assert.equal(
    work.source(sources, () => 9),
    null,
  );
  assert.equal(
    work.source([sources[1], sources[1]], () => 1),
    null,
  );
  assert.equal(
    work.source([sources[0], { ...sources[1], display_id: "1" }], () => 1),
    null,
  );
  displays.push(monitor(3, 2560, 0, 1920, 1080, 1));
  assert.equal(
    work.source(sources, () => 1),
    null,
  );
});

const vision = () =>
  Response.json({
    choices: [{ message: { role: "assistant", content: "Red blue" } }],
  });
const studio = "http://127.0.0.1:1234";
const loaded = {
  type: "llm",
  key: "gemma",
  capabilities: { vision: true },
  loaded_instances: [{ id: "my-instance" }],
};
test("detect one loopback server without a secret, loading weights or following redirects", async () => {
  const request = async (url, init) => {
    assert.equal(init.redirect, "error");
    assert.equal(init.body, undefined);
    assert.ok(!init.headers?.Authorization);
    if (url === studio + "/api/v1/models")
      return Response.json({ models: [loaded] });
    assert.equal(url, "http://127.0.0.1:11434/api/ps");
    throw Error("offline");
  };
  assert.equal(await localServer(request), studio + "/v1");
  assert.equal(
    await localServer(async () => Response.json({ models: [loaded] })),
    null,
  );
});
test("LM Studio selects loaded vision instances only and accepts a bare server URL", async () => {
  const tried = [];
  const result = await inspectServer(studio, "", async (url, init) => {
    if (url === studio + "/api/v1/models")
      return Response.json({
        models: [
          { ...loaded, loaded_instances: [] },
          { ...loaded, type: "embedding" },
          { ...loaded, capabilities: { vision: false } },
          loaded,
        ],
      });
    assert.equal(url, studio + "/v1/chat/completions");
    tried.push(JSON.parse(init.body).model);
    return vision();
  });
  assert.equal(result.root, studio + "/v1");
  assert.deepEqual(tried, ["my-instance"]);
  assert.equal(result.models[0].sees, true);
  await assert.rejects(
    inspectServer(studio, "", async () =>
      Response.json({ models: [{ ...loaded, loaded_instances: [] }] }),
    ),
    /Load one/,
  );
});
test("repeated IDs never crowd a vision model out of the four probes", async () => {
  const tried = [];
  const result = await inspectServer(
    "https://example.org/v1",
    "",
    async (url, init) => {
      if (!init.body)
        return Response.json({
          data: ["a", "a", "a", "a", "b"].map((id) => ({ id })),
        });
      tried.push(JSON.parse(init.body).model);
      return vision();
    },
  );
  assert.deepEqual(tried, ["a", "b"]);
  assert.equal(result.models.length, 2);
});
test("only reusable bytes reduce the storage check on resume", () => {
  const device = new OnDevice({
    folder: "unused",
    server: { available: () => true },
  });
  const file = model.files[0];
  device.size = (name) => (name === file.name ? file.size : 0);
  assert.ok(device.state().needs.storage <= 1.9);
  device.size = (name) => (name === file.name + ".part" ? file.size + 1 : 0);
  assert.equal(device.have(), 0);
});
test("Chrome and Firefox use fixed Windows paths even when absent from PATH", async () => {
  for (const [name, path] of [
    ["chrome", "Google\\Chrome\\Application\\chrome.exe"],
    ["firefox", "Mozilla Firefox\\firefox.exe"],
  ]) {
    const file = "C:\\Programs\\" + path;
    await openWindowsApp(name, {
      env: { ProgramFiles: "C:\\Programs" },
      exists: (f) => f === file,
      run: (command, args, options) => {
        assert.equal(command, file);
        assert.deepEqual(args, []);
        assert.equal(options.shell, false);
        const child = new EventEmitter();
        child.unref = () => {};
        queueMicrotask(() => child.emit("spawn"));
        return child;
      },
    });
  }
});
test("Polish and Russian local commands require a complete, affirmative phrase", () => {
  for (const [lang, phrase] of [
    ["pl", "Otwórz nową kartę."],
    ["ru", "Открой новую вкладку"],
  ]) {
    assert.deepEqual(local(phrase, lang, "win32"), {
      action: "press",
      text: "primary+t",
    });
    assert.ok(!local("нет " + phrase, lang, "win32"));
  }
  assert.deepEqual(local("Открой Firefox", "auto", "win32"), {
    action: "open",
    text: "firefox",
  });
});
test("Windows function keys stop at F24", () => {
  assert.deepEqual(local("press ctrl+f24", "auto", "win32"), {
    action: "press",
    text: "ctrl+f24",
  });
  for (const key of ["f0", "f25", "f100"])
    assert.ok(!local("press " + key, "auto", "win32"));
  assert.ok(!local("press f24", "auto", "darwin"));
});
