const test = require("node:test");
const assert = require("node:assert/strict");
const { validate, modelSteps, tool, local } = require("../app/commands");
const { CustomGateway } = require("../app/vercel");

test("models see the signed scroll range, and local and CLI requests stay strict", () => {
  const { dy } = tool.parameters.properties.steps.items.properties;
  assert.equal(dy.type, "integer");
  assert.equal(dy.minimum, -3000);
  assert.equal(dy.maximum, 3000);
  assert.match(dy.description, /-3000.*3000.*[Pp]ositive.*down/);
  assert.throws(() => validate([local("scroll down 3001")]), /Invalid scroll/);
  for (const dy of [5000, -3001, 21.3, "1400"])
    assert.throws(() => validate([{ action: "scroll", dy }]), /Invalid scroll/);
});

test("one model scroll tolerates decimal strings, rounds symmetrically and stays bounded", () => {
  for (const [dy, expected] of [
    [5000, 3000],
    [-5000.2, -3000],
    [-3000, -3000],
    [3000, 3000],
    [120.3, 120],
    [-120.5, -121],
    ["  +180.5 ", 181],
    ["-360.7", -361],
    ["2999.9", 3000],
    ["-8000", -3000],
    [0, 0],
  ]) {
    const scroll = { action: "scroll", x: 123, y: 456, effect: "none", dy };
    const plan = [{ action: "wait" }, scroll, { action: "wait" }];
    const checked = modelSteps(plan);
    assert.deepEqual(checked, [plan[0], { ...scroll, dy: expected }, plan[2]]);
    assert.equal(scroll.dy, dy);
    assert.deepEqual(validate(checked), checked);
  }
  assert.throws(
    () => modelSteps([{ action: "scroll", dy: "5000", x: 1001, y: 0 }]),
    /Invalid position/,
  );
});

test("scroll coercion never admits a second action, junk amounts, or an invalid plan", () => {
  for (const dy of [
    null,
    true,
    false,
    NaN,
    Infinity,
    -Infinity,
    undefined,
    [],
    [200],
    {},
    "",
    "  ",
    "true",
    "0x1ff",
    "2e3",
    "100 pixels",
    "3,200",
    "0; wait",
    "9".repeat(900),
  ]) {
    assert.throws(
      () => modelSteps([{ action: "scroll", dy }]),
      /Invalid scroll/,
    );
  }
  for (const other of [
    { action: "click", x: 44, y: 22 },
    { action: "press", text: "enter" },
    { action: "scroll", dy: 10 },
  ])
    assert.throws(
      () => modelSteps([{ action: "scroll", dy: 9000 }, other]),
      /Invalid scroll/,
    );
  for (const rejected of [
    null,
    [],
    Array(9).fill({ action: "scroll", dy: 600 }),
  ])
    assert.throws(() => modelSteps(rejected), /Expected/);
});

function gateway(replies) {
  const actions = [],
    answers = [],
    requests = [],
    errors = [];
  let frames = 0;
  const assistant = new CustomGateway(
    "",
    {
      model: "test",
      baseUrl: "https://example.com/v1",
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () =>
        "data:image/jpeg;base64," + (++frames === 1 ? "AAAA" : "BBBB"),
      act: async (steps) => {
        actions.push(steps);
        return "Executed";
      },
      done: (text) => answers.push(text),
      error: (text) => errors.push(text),
    },
    async (url, options) => {
      requests.push(JSON.parse(options.body));
      const steps = replies.shift();
      const message = steps
        ? {
            role: "assistant",
            tool_calls: [
              {
                type: "function",
                id: "turn-" + requests.length,
                function: {
                  name: "desktop",
                  arguments: JSON.stringify({ steps }),
                },
              },
            ],
          }
        : { role: "assistant", content: "At the next heading" };
      return Response.json({ choices: [{ message }] });
    },
  );
  return {
    assistant,
    actions,
    answers,
    requests,
    errors,
    frames: () => frames,
  };
}

test("a custom gateway can inspect a fresh frame after one oversize scroll", async () => {
  for (const [dy, expected] of [
    [9000, 3000],
    ["-330.6", -331],
  ]) {
    const g = gateway([[{ action: "scroll", dy }]]);
    await g.assistant.ask("Look further down this page");
    assert.deepEqual(g.errors, []);
    assert.deepEqual(g.actions, [[{ action: "scroll", dy: expected }]]);
    assert.deepEqual(g.answers, ["At the next heading"]);
    assert.equal(g.frames(), 2);
    assert.equal(g.requests.length, 2);
  }
});
test("a batch with a bad scroll and a click must be corrected before any input", async () => {
  const mixed = [
    { action: "scroll", dy: 5200 },
    { action: "click", x: 240, y: 100 },
  ];
  for (const retry of [mixed, [{ action: "scroll", dy: 1000 }]]) {
    const g = gateway([mixed, retry]);
    await g.assistant.ask("Find the next section");
    assert.equal(g.requests.length, retry === mixed ? 2 : 3);
    const feedback = g.requests[1].messages.at(-1);
    assert.equal(feedback.role, "tool");
    assert.match(feedback.content, /No actions ran.*-3000.*3000/);
    if (retry === mixed) {
      assert.deepEqual(g.actions, []);
      assert.equal(g.frames(), 1);
      assert.match(g.errors[0], /Invalid scroll/);
    } else {
      assert.deepEqual(g.errors, []);
      assert.deepEqual(g.actions, [retry]);
      assert.equal(g.frames(), 2);
    }
  }
});
