const test = require("node:test");
const assert = require("node:assert/strict");
const { checkButton } = require("../scripts/check-local-action");

const flush = () => new Promise((resolve) => setImmediate(resolve));
const ok = (body) => ({ ok: true, status: 200, json: async () => body });

async function run(t, scenario) {
  const timers = t.mock.timers;
  timers.enable({ apis: ["Date", "setTimeout"] });
  const logs = [];
  t.mock.method(console, "log", (...parts) => logs.push(parts.join(" ")));
  // AbortSignal.timeout uses Node's own clock. Run it on the same virtual
  // clock as fetch so the real LocalVision deadline can win the race.
  const deadlines = [];
  t.mock.method(AbortSignal, "timeout", (ms) => {
    deadlines.push(ms);
    const controller = new AbortController();
    setTimeout(
      () => controller.abort(new DOMException("Timed out", "TimeoutError")),
      ms,
    );
    return controller.signal;
  });
  const replies = [
    { kind: "task" },
    { steps: [{ action: "click", x: 500, y: 500, effect: "none" }] },
    { answer: "Done" },
  ];
  let requests = 0;
  t.mock.method(global, "fetch", async (url, { signal }) => {
    if (url.endsWith("/api/show"))
      return ok({ capabilities: ["vision"], details: { family: "qwen3vl" } });
    assert.ok(url.endsWith("/api/chat"));
    const n = requests++;
    await new Promise((resolve, reject) => {
      if (n === 2 && scenario === "stalled") return;
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
      if (n < 2 || scenario === "slow")
        setTimeout(resolve, [3100, 50000, 61000][n]);
    });
    return ok({ message: { content: JSON.stringify(replies[n]) } });
  });

  // One intent request and two frames. The test's 100s threshold falls
  // during the last frame, 46.9s into a request with its own 120s deadline.
  let error;
  const done = checkButton(["ollama", "qwen3-vl:2b-instruct"]).catch((e) => {
    error = e;
  });
  await flush();
  for (const ms of [3100, 50000, 46900]) {
    timers.tick(ms);
    await flush();
  }
  assert.equal(requests, 3);
  assert.equal(deadlines.filter((n) => n === 120000).length, 3);
  assert.ok(
    logs.some((l) => l.includes("still waiting for result after 100s")),
  );
  assert.ifError(error);
  timers.tick({ slow: 14100, expired: 73100, stalled: 260000 }[scenario]);
  await flush();
  await done;
  return { logs, error };
}

test("Ollama desktop check reports a slow CPU and verifies both frames", async (t) => {
  const { logs, error } = await run(t, "slow");
  assert.ifError(error);
  assert.ok(logs.some((l) => l.includes("114100 ms: Model turn completed")));
});

test("Ollama desktop check preserves each 120s production deadline", async (t) => {
  const { error } = await run(t, "expired");
  assert.match(error.message, /120 seconds/);
});

test("Ollama desktop check fails if a transport ignores cancellation", async (t) => {
  const { error } = await run(t, "stalled");
  assert.match(error.message, /No completed model turn in 360s/);
});
