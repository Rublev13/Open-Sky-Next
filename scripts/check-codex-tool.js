// Opt-in check of both the ChatGPT account and the Codex dynamic desktop
// tool. The callback has no access to the mouse, keyboard or real screen.
const assert = require("node:assert/strict");
const { Subscription } = require("../app/codex");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
async function main() {
  const image =
    "data:image/png;base64," +
    readFileSync(join(__dirname, "../assets/icon.png")).toString("base64");
  const calls = [];
  const response = Promise.withResolvers();
  let selected;
  const client = new Subscription(null, {
    selected: (model) => {
      selected = model;
    },
    localVoice: true,
    arm() {},
    cancel() {},
    status() {},
    frame: async () => image,
    act: async (steps) => {
      calls.push(steps);
      assert.equal(steps.length, 1);
      const [step] = steps;
      assert.equal(step.action, "label");
      assert.equal(step.text, "TEST");
      return "The test label was recorded in the simulator. No further steps are needed.";
    },
    done: response.resolve,
    error: (message) => response.reject(Error(message)),
  });
  const timer = setTimeout(
    () => response.reject(Error("No completed Codex turn in 90s.")),
    90000,
  );
  try {
    await Promise.all([
      client.ask(
        "In this isolated UI test use the desktop tool once to place a label with the exact text TEST at the center (500,500). Do not click, type or take any other action. After the tool result reply with the dominant background color of the icon in English.",
      ),
      response.promise,
    ]);
    const result = await response.promise;
    assert.equal(calls.length, 1);
    assert.deepEqual([calls[0][0].x, calls[0][0].y], [500, 500]);
    assert.match(result, /blue/i);
    console.log(
      "ChatGPT via Codex",
      selected,
      "returned the correct color and completed one validated desktop tool call.",
    );
  } finally {
    clearTimeout(timer);
    client.close();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
