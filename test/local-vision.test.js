const test = require("node:test");
const assert = require("node:assert/strict");
const LocalVision = require("../app/local-vision");

const ok = (data) => ({ ok: true, json: async () => data });
const studioInfo = () =>
  ok({
    data: [
      {
        id: "Qwen 4+test",
        owned_by: "monstarx-studio",
        capabilities: { vision: true },
      },
    ],
  });

function setup(overrides = {}, request) {
  const errors = [];
  const done = [];
  const client = new LocalVision(
    null,
    {
      provider: "studio",
      model: "Qwen 4+test",
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,YWJj",
      act: async () => {},
      done: (text) => done.push(text),
      error: (text) => errors.push(text),
      ...overrides,
    },
    request,
  );
  return { client, errors, done };
}

test("clear visual questions avoid an expensive reasoning-only sort on Ollama", async () => {
  for (const text of [
    "Какие цвета на картинке?",
    "Что на экране?",
    "Which tab is active?",
    "What color is that label?",
  ]) {
    const calls = [];
    const { client, errors, done } = setup(
      { provider: "ollama", model: "qwen3-vl:2b", act: assert.fail },
      async (url, init) => {
        if (url.endsWith("/api/show"))
          return ok({
            capabilities: ["vision", "thinking"],
            details: { family: "qwen3vl" },
          });
        const request = JSON.parse(init.body);
        calls.push(request);
        return ok({
          done: true,
          done_reason: "stop",
          message: { content: "Red and blue" },
        });
      },
    );
    await client.ask(text);
    assert.deepEqual(errors, []);
    assert.deepEqual(done, ["Red and blue"]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].format, undefined);
    assert.deepEqual(calls[0].messages.at(-1).images, ["YWJj"]);
  }
});

test("Ollama Qwen vision sorts locally and never treats an image answer as an action", async () => {
  const calls = [];
  const example = JSON.stringify({
    steps: [{ action: "click", x: 400, y: 400, effect: "none" }],
  });
  const { client, errors, done } = setup(
    { provider: "ollama", model: "local-vision", act: assert.fail },
    async (url, init) => {
      if (url.endsWith("/api/show"))
        return ok({ capabilities: ["vision"], details: { family: "qwen3vl" } });
      const request = JSON.parse(init.body);
      calls.push(request);
      const content =
        calls.length === 1 ? JSON.stringify({ kind: "question" }) : example;
      return ok({ done: true, done_reason: "stop", message: { content } });
    },
  );
  await client.ask("What does this button say?");
  assert.deepEqual(errors, []);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].format.properties.kind.enum, ["question", "task"]);
  assert.equal(calls[0].messages.at(-1).images, undefined);
  assert.equal(calls[1].format, undefined);
  assert.deepEqual(calls[1].messages.at(-1).images, ["YWJj"]);
  assert.deepEqual(done, [example]);
});

test("Ollama Qwen requires a full plan, rechecks before image upload and stops repeated clicks", async () => {
  for (const remote of [false, true]) {
    const calls = [],
      actions = [];
    let captured = false;
    const { client, errors, done } = setup(
      {
        provider: "ollama",
        model: "qwen3-vl:2b",
        frame: async () => {
          captured = true;
          return "data:image/jpeg;base64,YWJj";
        },
        act: async (steps) => actions.push(...steps),
      },
      async (url, init) => {
        if (url.endsWith("/api/show"))
          return ok({
            capabilities: ["vision", "thinking"],
            details: { family: "qwen3vl" },
            remote_host: remote && captured ? "cloud" : undefined,
          });
        const request = JSON.parse(init.body);
        calls.push(request);
        const content =
          calls.length === 1
            ? { kind: "task" }
            : { steps: [{ action: "click", x: 300, y: 700, effect: "none" }] };
        return ok({
          done: true,
          done_reason: "stop",
          message: { content: JSON.stringify(content) },
        });
      },
    );
    await client.ask("Click the blue button");
    if (remote) {
      assert.equal(calls.length, 1);
      assert.match(errors[0], /cloud/);
      assert.deepEqual(actions, []);
      continue;
    }
    assert.deepEqual(errors, []);
    assert.equal(calls.length, 3);
    assert.ok(calls[1].format.anyOf);
    assert.equal(calls[1].think, false);
    assert.ok(calls[1].options.num_predict > 384);
    assert.ok(calls[1].options.num_predict >= 4096);
    assert.equal(calls[1].options.temperature, 0);
    assert.equal(calls[2].options.temperature, undefined);
    assert.deepEqual(actions, [
      { action: "click", x: 300, y: 700, effect: "none" },
    ]);
    assert.match(done[0], /can’t tell/);
  }
});

test("LocalVision surfaces clean errors for JSON null and non-JSON 200 responses", async () => {
  for (const [label, response, expected] of [
    ["null json", ok(null), /Missing local model response/],
    [
      "invalid json",
      {
        ok: true,
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      },
      /Invalid local model response/,
    ],
  ]) {
    const { client, errors, done } = setup({}, async (url) =>
      url.endsWith("/v1/models") ? studioInfo() : response,
    );
    await client.ask("describe");
    assert.equal(errors.length, 1, label);
    assert.match(errors[0], expected, label);
    assert.deepEqual(done, []);
  }
});

test("LocalVision explains a local model timeout instead of the abort message", async () => {
  const { client, errors, done } = setup({}, async (url) => {
    if (url.endsWith("/v1/models")) return studioInfo();
    throw new DOMException(
      "The operation was aborted due to timeout",
      "TimeoutError",
    );
  });
  await client.ask("describe");
  assert.equal(errors.length, 1);
  assert.match(errors[0], /local model took more than 120 seconds/);
  assert.deepEqual(done, []);
});

for (const provider of ["ollama", "studio"]) {
  test(
    provider + " reports a timeout while reading a typed reply",
    async (t) => {
      const deadline = new AbortController();
      const timeout = AbortSignal.timeout;
      t.mock.method(AbortSignal, "timeout", (ms) =>
        ms === 120000 ? deadline.signal : timeout(ms),
      );
      let requestSignal;
      const { client, errors, done } = setup(
        { provider, model: provider === "studio" ? "Qwen 4+test" : "test" },
        async (url, options) => {
          if (url.endsWith("/v1/models")) return studioInfo();
          if (url.endsWith("/api/show"))
            return ok({ capabilities: ["vision"] });
          requestSignal = options.signal;
          return {
            ok: true,
            async json() {
              // The body reader can throw AbortError even when the combined
              // request signal still carries the original timeout reason.
              deadline.abort(new DOMException("deadline", "TimeoutError"));
              throw new DOMException("aborted", "AbortError");
            },
          };
        },
      );
      await client.ask("Describe this page");
      assert.equal(requestSignal.reason, deadline.signal.reason);
      assert.equal(errors.length, 1);
      assert.match(errors[0], /local model took more than 120 seconds/);
      assert.deepEqual(done, []);
    },
  );
}

test("LocalVision accepts completed replies with or without a stop reason", async () => {
  const message = { content: "[120,190]" };
  for (const reply of [
    { message, done: true, done_reason: "stop" },
    { message, done: true },
    { choices: [{ message, finish_reason: "stop" }] },
    { choices: [{ message }] },
  ]) {
    const provider = reply.choices ? "studio" : "ollama";
    const { client } = setup({ provider, model: "test" }, async (url) =>
      url.endsWith("/api/show") ? ok({ capabilities: ["vision"] }) : ok(reply),
    );
    const result = await client.complete(
      [],
      true,
      new AbortController().signal,
    );
    assert.equal(result, message.content);
  }
});

test("LocalVision ignores parseable steps when generation stopped early", async () => {
  const message = {
    content: JSON.stringify({
      answer: "",
      steps: [{ action: "scroll", dy: 90 }],
    }),
  };
  for (const reply of [
    { message, done: false },
    { message, done: true, done_reason: "length" },
    { choices: [{ message, finish_reason: "length" }] },
    { choices: [{ message, finish_reason: null }] },
    { choices: [{ message, finish_reason: "content_filter" }] },
  ]) {
    const actions = [];
    let frames = 0;
    const { client, errors, done } = setup(
      {
        ...(reply.choices ? {} : { provider: "ollama", model: "test" }),
        frame: async () => {
          frames++;
          return "data:image/jpeg;base64,YWJj";
        },
        act: async (steps) => actions.push(steps),
      },
      async (url) => {
        if (url.endsWith("/v1/models")) return studioInfo();
        if (url.endsWith("/api/show")) return ok({ capabilities: ["vision"] });
        return frames === 1 ? ok(reply) : ok(null);
      },
    );
    await client.ask("show more");
    assert.deepEqual(actions, []);
    assert.equal(frames, 1);
    assert.deepEqual(done, []);
    assert.deepEqual(errors, [
      "The local model stopped before finishing its reply.",
    ]);
  }
});

test("a local model that wants to move away after one click finishes without extra input", async () => {
  const click = { action: "click", x: 400, y: 400, effect: "none" };
  const actions = [];
  let frames = 0;
  const f = setup(
    {
      provider: "ollama",
      model: "test",
      frame: async () =>
        ++frames === 1
          ? "data:image/jpeg;base64,AAAA"
          : "data:image/jpeg;base64,BBBB",
      act: async (steps) => {
        actions.push(...steps);
      },
    },
    async (url) => {
      if (url.endsWith("/api/show")) return ok({ capabilities: ["vision"] });
      const content = JSON.stringify({
        answer: "",
        steps: [frames === 1 ? click : { action: "move", x: 700, y: 800 }],
      });
      return ok({ message: { content }, done: true, done_reason: "stop" });
    },
  );
  await f.client.ask("Click the blue button once.");
  assert.deepEqual(f.errors, []);
  assert.deepEqual(actions, [click]);
  assert.equal(frames, 2);
  assert.equal(f.done.length, 1);
  assert.match(f.done[0], /clicked once.*check/i);
  assert.ok(!f.client.closed);
  f.client.close();
});
test("LocalVision rejects missing or malformed screen frames cleanly", async () => {
  for (const badFrame of [null, "", "not-a-data-url"]) {
    const { client, errors } = setup(
      {
        provider: "ollama",
        model: "qwen3-vl:2b-instruct",
        frame: async () => badFrame,
      },
      async (url) => {
        if (url.endsWith("/api/show")) return ok({ capabilities: ["vision"] });
        assert.fail("should not call /api/chat without a valid screen image");
      },
    );
    await client.ask("describe");
    assert.equal(errors.length, 1);
    assert.match(errors[0], /Missing screen image/);
  }
});

test("closed LocalVision client ignores ask, audio, and repeated fail calls", async () => {
  let requests = 0;
  const { client, errors } = setup({}, async () => {
    requests++;
    return studioInfo();
  });
  client.close();
  await client.ask("describe");
  for (let i = 0; i < 20; i++) client.audio(Buffer.alloc(640, 20));
  client.fail("late error");
  assert.equal(requests, 0);
  assert.deepEqual(errors, []);
});

test("LocalVision gives the model one retry when Opensky rejects its steps", async () => {
  const replies = [
    { answer: "", steps: [{ action: "open", text: "YouTube" }] },
    { answer: "", steps: [{ action: "open", text: "Safari" }] },
    { answer: "Opened", steps: [] },
  ];
  const prompts = [];
  const acted = [];
  const { client, errors, done } = setup(
    {
      provider: "ollama",
      model: "qwen3-vl:2b-instruct",
      act: async (steps) => acted.push(steps),
    },
    async (url, init) => {
      if (url.endsWith("/api/show")) return ok({ capabilities: ["vision"] });
      const { messages } = JSON.parse(init.body);
      prompts.push(messages.at(-1).content);
      return ok({ message: { content: JSON.stringify(replies.shift()) } });
    },
  );
  await client.ask("open youtube");
  assert.deepEqual(errors, []);
  assert.deepEqual(done, ["Opened"]);
  assert.deepEqual(acted, [[{ action: "open", text: "browser" }]]);
  assert.match(
    prompts[1],
    /rejected those steps before running them: Unsupported app/,
  );
});

test("LocalVision stops after a second rejected batch without acting", async () => {
  const acted = [];
  const { client, errors } = setup(
    {
      provider: "ollama",
      model: "qwen3-vl:2b-instruct",
      act: async (steps) => acted.push(steps),
    },
    async (url) => {
      if (url.endsWith("/api/show")) return ok({ capabilities: ["vision"] });
      return ok({
        message: {
          content: JSON.stringify({
            answer: "",
            steps: [{ action: "open", text: "YouTube" }],
          }),
        },
      });
    },
  );
  await client.ask("open youtube");
  assert.deepEqual(acted, []);
  assert.deepEqual(errors, ["Unsupported app"]);
});

test("LocalVision keeps a cancelled turn silent and translates timeouts", async () => {
  const timedOut = async (url) => {
    if (url.endsWith("/v1/models")) return studioInfo();
    throw new DOMException(
      "The operation was aborted due to timeout",
      "TimeoutError",
    );
  };
  const { translate } = require("../app/i18n");
  const zh = setup(
    { tr: (text, values) => translate("zh-Hans", text, values) },
    timedOut,
  );
  await zh.client.ask("describe");
  assert.deepEqual(zh.errors, [
    "本地模型超过 120 秒未回复。请换用更小的模型或缩短请求。",
  ]);

  const { client, errors, done } = setup({}, async (url, options) => {
    if (url.endsWith("/v1/models")) return studioInfo();
    client.interrupt();
    assert.equal(options.signal.aborted, true);
    return timedOut(url);
  });
  await client.ask("describe");
  assert.deepEqual(errors, []);
  assert.deepEqual(done, []);
});

// The private model on this computer, with scripted replies and no server.
function onDevice(replies, overrides) {
  const requests = [];
  const actions = [];
  const { client, errors, done } = setup(
    {
      provider: "here",
      model: "qwen3-vl-2b",
      server: async () => "http://127.0.0.1:1/secret",
      act: async (steps) => void actions.push(...steps),
      ...overrides,
    },
    async (url, options) => {
      requests.push({ url, ...JSON.parse(options.body) });
      const content = replies.shift();
      assert.notEqual(content, undefined, "One request too many");
      return ok({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content:
                typeof content === "string" ? content : JSON.stringify(content),
            },
          },
        ],
      });
    },
  );
  return { client, errors, done, requests, actions };
}

test("unchanged pixels after a single click never get reported as a verified result", async () => {
  const action = { action: "click", x: 500, y: 300, effect: "none" };
  const f = onDevice([
    { kind: "task" },
    { steps: [action] },
    { answer: "Done" },
  ]);
  await f.client.ask("Click the blue button once.");
  assert.deepEqual(f.actions, [action]);
  assert.deepEqual(f.errors, []);
  assert.match(f.done[0], /couldn.t confirm/i);
  assert.equal(f.requests.length, 2);
});
test("one requested click forbids a double click, another target or a batch, even when the server ignores the schema", async () => {
  const first = { action: "click", x: 252, y: 422, effect: "none" };
  const second = { ...first, x: 511 };
  for (const [plans, sent] of [
    [[[{ ...first, action: "double_click" }]], []],
    [[[first, second]], []],
    [[[first], [second]], [first]],
  ]) {
    let frames = 0;
    const f = onDevice(
      [
        { kind: "task" },
        ...plans.map((steps) => ({ steps })),
        { answer: "Done" },
      ],
      {
        frame: async () =>
          frames++
            ? "data:image/jpeg;base64,ZWZnaA=="
            : "data:image/jpeg;base64,YWJj",
      },
    );
    await f.client.ask("Один раз нажми в центр кнопки.");
    assert.deepEqual(f.actions, sent);
    assert.equal(f.errors.length, 1);
    assert.deepEqual(f.done, []);
  }
});
test("a read-only label is not an instruction to disable desktop actions", async () => {
  const action = { action: "click", x: 500, y: 300, effect: "none" };
  const f = onDevice([
    { kind: "task" },
    { steps: [action] },
    { answer: "Done" },
  ]);
  await f.client.ask("Click the read-only profile.");
  assert.deepEqual(f.actions, [action]);
});
test("a cold private model reports loading, then explicit observation-only requests cannot become actions", async () => {
  for (const prompt of [
    "Describe this window. Do not click or type.",
    "Опиши окно. Не нажимай и ничего не вводи.",
    "What can you see here? Don't use the mouse or keyboard.",
    "Read-only. Which tab is selected?",
  ]) {
    const boot = Promise.withResolvers(),
      states = [];
    let frames = 0;
    const fake = JSON.stringify({
      steps: [{ action: "click", x: 510, y: 220, effect: "none" }],
    });
    const f = onDevice([fake], {
      server: () => boot.promise,
      status: (s) => states.push(s),
      frame: async () => {
        frames++;
        return "data:image/jpeg;base64,YWJj";
      },
    });
    const pending = f.client.ask(prompt);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(frames, 0);
    assert.equal(states.at(-1), "Loading the local model…");
    boot.resolve("http://127.0.0.1:1/secret");
    await pending;
    assert.deepEqual(states, [
      "Loading the local model…",
      "Looking…",
      "Thinking locally…",
    ]);
    assert.equal(frames, 1);
    assert.deepEqual(f.actions, []);
    assert.deepEqual(f.done, [fake]);
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].response_format, undefined);
  }
});
test("Stop during cold start must not read the screen or send a classification", async () => {
  const boot = Promise.withResolvers();
  const f = onDevice([{ kind: "task" }], {
    server: () => boot.promise,
    frame: assert.fail,
  });
  const pending = f.client.ask("Click the blue button");
  await new Promise((resolve) => setImmediate(resolve));
  f.client.interrupt();
  boot.resolve("http://127.0.0.1:1/secret");
  await pending;
  assert.deepEqual(f.requests, []);
  assert.deepEqual(f.actions, []);
  assert.deepEqual(f.errors, []);
});
test("a question to the private model is answered and can never click", async () => {
  // Even a reply that looks like an action stays words on the screen.
  const click = '{"steps":[{"action":"click","x":500,"y":500}]}';
  const { client, errors, done, requests, actions } = onDevice([
    { kind: "question" },
    click,
  ]);
  await client.ask("Where did I go over budget?");
  assert.deepEqual(errors, []);
  assert.deepEqual(done, [click]);
  assert.deepEqual(actions, []);
  // Sorting the words doesn't need a picture. Answering does.
  const pictures = requests.map((r) =>
    JSON.stringify(r.messages).includes("image_url"),
  );
  assert.deepEqual(pictures, [false, true]);
  assert(requests.every((r) => r.url.startsWith("http://127.0.0.1:1/secret/")));
});

test("the private model never repeats a click, or claims that it worked", async () => {
  const step = {
    steps: [{ action: "click", x: 500, y: 500, effect: "none" }],
  };
  const { client, errors, done, actions } = onDevice([
    { kind: "task" },
    step,
    { steps: [{ ...step.steps[0], x: 510, y: 495 }] },
  ]);
  await client.ask("Open the Share menu");
  assert.deepEqual(errors, []);
  assert.equal(actions.length, 1);
  assert.match(done[0], /can’t tell if it’s finished/);
});

test("a constrained local model keeps its lower limit when it overestimates scroll distance", async () => {
  const { client, done, actions, errors } = onDevice([
    { kind: "task" },
    { steps: [{ action: "scroll", dy: "3500.2", effect: "none" }] },
    { answer: "Done" },
  ]);
  await client.ask("Go down to the next chapter");
  assert.deepEqual(errors, []);
  assert.deepEqual(actions, [{ action: "scroll", dy: 1500, effect: "none" }]);
  assert.deepEqual(done, ["Done"]);
});

test("the private model finishes when it says so", async () => {
  const { client, done, actions } = onDevice([
    { kind: "task" },
    { steps: [{ action: "scroll", dy: 600, effect: "none" }] },
    { answer: "Done" },
  ]);
  await client.ask("Go down a bit on this page");
  assert.equal(actions.length, 1);
  assert.deepEqual(done, ["Done"]);
});

test("stopping the private model while it sorts prevents everything after it", async () => {
  let client;
  const setupResult = onDevice([{ kind: "task" }], {
    server: async () => {
      if (client.stopNow) client.close();
      client.stopNow = true;
      return "http://127.0.0.1:1/secret";
    },
  });
  ({ client } = setupResult);
  await client.ask("Open the Share menu");
  assert.deepEqual(setupResult.actions, []);
  assert.deepEqual(setupResult.done, []);
  assert.deepEqual(setupResult.errors, []);
});
