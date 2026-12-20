const test = require("node:test");
const assert = require("node:assert/strict");
const { CustomGateway } = require("../app/vercel");

const base = "http://127.0.0.1:1234";
const model = {
  type: "llm",
  key: "vision-model",
  capabilities: { vision: true, trained_for_tool_use: false },
  loaded_instances: [{ id: "local-instance" }],
};
const point = { action: "click", x: 500, y: 500, effect: "none" };
const plan = { steps: [point] };
const question = { kind: "question" },
  task = { kind: "task" };
function fixture(
  replies,
  { models = () => [model], baseUrl = base + "/v1", key = "", ...hooks } = {},
) {
  const calls = [],
    error = [],
    actions = [],
    done = [],
    frames = [];
  let reads = 0;
  const client = new CustomGateway(
    key,
    {
      model: "local-instance",
      baseUrl,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      async frame() {
        frames.push(1);
        return "data:image/jpeg;base64,AA==";
      },
      act(steps, localOnly) {
        assert.equal(this, client);
        assert.ok(!localOnly, "model steps never use the built-in exception");
        actions.push(...steps);
      },
      done: (v) => done.push(v),
      error: (v) => error.push(v),
      ...hooks,
    },
    async (url, init) => {
      assert.equal(init.redirect, "error");
      assert.ok(!init.signal.aborted);
      if (url === base + "/api/v1/models") {
        assert.equal(init.body, undefined);
        assert.ok(!key && !init.headers?.Authorization);
        const result = await models(++reads, init.signal);
        return result instanceof Response
          ? result
          : Response.json({ models: result });
      }
      assert.equal(url, baseUrl + "/chat/completions");
      calls.push(JSON.parse(init.body));
      const reply = replies.shift();
      assert.notEqual(reply, undefined, "unexpected generation");
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content:
                typeof reply === "string" ? reply : JSON.stringify(reply),
            },
          },
        ],
      });
    },
  );
  return { client, calls, error, actions, done, frames, reads: () => reads };
}
test("a loaded LM Studio vision model without tool training plans against an explicit schema", async () => {
  const f = fixture([task, plan, { answer: "Done" }]);
  await f.client.ask("Click the blue button");
  assert.deepEqual(f.error, []);
  assert.deepEqual(f.actions, [point]);
  assert.deepEqual(f.done, ["Done"]);
  assert.equal(f.frames.length, 2);
  assert.ok(f.reads() >= 3);
  assert.equal(f.calls[0].messages.length, 2);
  assert.ok(!JSON.stringify(f.calls[0]).includes("image_url"));
  for (const body of f.calls) {
    assert.equal(body.model, "local-instance");
    assert.equal(body.response_format.type, "json_schema");
    assert.equal(body.response_format.json_schema.strict, true);
    assert.ok(!body.tools);
  }
  assert.equal(f.client.history.at(-1).content, "Done");
});
test("Gemma receives action feedback with the new image and alternating user and assistant messages", async () => {
  const f = fixture([task, plan, { answer: "Done" }], {
    act() {
      return "Test button acknowledged";
    },
  });
  await f.client.ask("Click the blue button");
  assert.deepEqual(f.error, []);
  const { messages } = f.calls[2];
  assert.deepEqual(
    messages.map((m) => m.role),
    ["system", "user", "assistant", "user"],
  );
  const [image, prompt] = messages.at(-1).content;
  assert.equal(image.type, "image_url");
  assert.match(prompt.text, /Test button acknowledged/);
  assert.match(prompt.text, /NEW screen/);
  assert.ok(
    !JSON.stringify(f.client.history).includes("Test button acknowledged"),
  );
});
test("a screen question, even with a JSON-looking answer, never runs steps", async () => {
  const f = fixture([question, plan]);
  await f.client.ask("Where is the menu?");
  assert.deepEqual(f.error, []);
  assert.deepEqual(f.done, [JSON.stringify(plan)]);
  assert.deepEqual(f.actions, []);
  assert.ok(!f.calls[1].response_format);
});
test("a rejected action is never counted as completed", async () => {
  const bad = {
    steps: [{ action: "open", text: "unknown app", effect: "none" }],
  };
  const f = fixture([task, bad, bad]);
  await f.client.ask("Open the app");
  assert.deepEqual(f.actions, []);
  assert.deepEqual(f.done, []);
  assert.match(f.error[0], /Unsupported app/);
});
test("LM Studio bounds a standalone scroll and observes again before doing anything else", async () => {
  for (const [dy, expected] of [
    [1800, 1500],
    ["-6000.5", -1500],
  ]) {
    const scroll = { action: "scroll", dy, effect: "none" };
    const f = fixture([task, { steps: [scroll] }, { answer: "Done" }]);
    await f.client.ask("Scroll the list");
    assert.deepEqual(f.actions, [{ ...scroll, dy: expected }]);
    assert.equal(f.frames.length, 2);
    assert.deepEqual(f.error, []);
    assert.deepEqual(f.done, ["Done"]);
  }
});
test("the entire structured reply has to match its schema before sending input", async () => {
  for (const item of [
    { answer: "done", ...plan },
    { steps: [point, { action: "click", effect: "none" }] },
    { steps: [{ ...point, z: 0 }] },
    { steps: [{ ...point, effect: "skip" }] },
    { steps: [{ ...point, x: 0.4 }] },
    { steps: Array(5).fill(point) },
    { steps: [{ action: "record", seconds: 3, effect: "none" }] },
    { steps: [{ action: "scroll", dy: 1800, effect: "none" }, point] },
    { steps: [{ action: "scroll", dy: "down", effect: "none" }] },
    { steps: [] },
  ]) {
    const f = fixture([task, item, item]);
    await f.client.ask("Click the blue button");
    assert.deepEqual(f.actions, []);
    assert.deepEqual(f.done, []);
    assert.equal(f.error.length, 1);
  }
  const f = fixture([{ kind: "act" }, plan]);
  await f.client.ask("What am I looking at?");
  assert.deepEqual(f.frames, []);
  assert.deepEqual(f.actions, []);
  assert.equal(f.error.length, 1);
});
test("a missing instance, remote, or text-only model stops before capturing or auto-loading", async () => {
  for (const entry of [
    [],
    [{ ...model, loaded_instances: [] }],
    [{ ...model, remote_host: "other" }],
    [{ ...model, capabilities: { vision: false } }],
  ]) {
    const f = fixture([task], { models: () => entry });
    await f.client.ask("Click the menu");
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.frames, []);
    assert.equal(f.error.length, 1);
  }
});
test("if an instance changes after the frame, no screenshot is posted", async () => {
  let changed = false;
  const f = fixture([task, plan], {
    models: () => (changed ? [] : [model]),
    async frame() {
      changed = true;
      return "data:image/jpeg;base64,AA==";
    },
  });
  await f.client.ask("Click the blue button");
  assert.equal(f.calls.length, 1);
  assert.ok(!JSON.stringify(f.calls).includes("image_url"));
  assert.deepEqual(f.actions, []);
  assert.equal(f.error.length, 1);
});
test("cancel while inspecting a loaded instance wins over a late reply", async () => {
  const f = fixture([task, plan], {
    models: (_, signal) => {
      f.client.interrupt();
      assert.ok(signal.aborted);
      return [model];
    },
  });
  await f.client.ask("Click the blue button");
  for (const key of ["frames", "actions", "done", "error", "calls"])
    assert.deepEqual(f[key], []);
});
test("only explicit non-tool capability on a keyless loopback instance switches protocols", async () => {
  for (const options of [
    { key: "sample" },
    { baseUrl: "https://api.example.com:1234/v1" },
    { baseUrl: base + "/account/v1" },
    { baseUrl: "http://localhost:3456/v1" },
    {
      models: () => [
        {
          ...model,
          capabilities: { vision: true, trained_for_tool_use: true },
        },
      ],
    },
    { models: () => new Response(null, { status: 404 }) },
  ]) {
    const f = fixture([plan], options);
    await f.client.ask("Click on the blue button");
    assert.deepEqual(f.error, []);
    assert.deepEqual(f.actions, []);
    assert.ok(f.calls[0].tools);
    assert.match(f.done[0], /didn’t run/);
    if (!options.models) assert.equal(f.reads(), 0);
  }
});
