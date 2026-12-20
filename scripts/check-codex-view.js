// Opt-in check for a signed-in Codex CLI. The model sees only two generated
// PNGs and a random test receipt. No real desktop, clipboard or input driver.
const { randomInt } = require("node:crypto");
const assert = require("node:assert/strict");
const { Subscription } = require("../app/codex");
const { button } = require("./check-local-action");

async function checkView(model) {
  const palette = [
    ["red", [241, 28, 20]],
    ["yellow", [252, 230, 12]],
    ["green", [12, 180, 28]],
    ["purple", [154, 12, 230]],
  ];
  const [name, rgb] = palette[randomInt(palette.length)];
  const frames = [button([12, 48, 250]), button(rgb)];
  const receipt = "AMBER-" + randomInt(1000, 10000);
  const completed = Promise.withResolvers();
  let requests = 0,
    clicks = 0;
  const client = new Subscription("", {
    model,
    localVoice: true,
    preferences: "",
    arm() {},
    status() {},
    cancel() {},
    selected(id) {
      console.log("Selected model", id);
    },
    // Leave out the optional decoder, so only the second image can tell
    // the model which of four colours was selected.
    async frame() {
      assert.equal(requests, clicks);
      return frames[requests++];
    },
    async act(steps) {
      assert.equal(clicks, 0);
      assert.equal(steps.length, 1);
      const [step] = steps;
      assert.equal(step.action, "click");
      assert.equal(step.effect, "none");
      assert.ok(Math.abs(step.x - 500) <= 80 && Math.abs(step.y - 500) <= 90);
      clicks++;
      return (
        "Simulated click on the synthetic test rectangle. Receipt identifier " +
        receipt +
        "."
      );
    },
    done: completed.resolve,
    error: (message) => completed.reject(Error(message)),
  });
  const timer = setTimeout(
    () => completed.reject(Error("Timed out waiting for the result.")),
    90000,
  );
  try {
    const [, reply] = await Promise.all([
      client.ask(
        "Click the center of the blue rectangle once in this software test. After the click, answer with the receipt identifier in the desktop result and the new rectangle color in English.",
      ),
      completed.promise,
    ]);
    assert.equal(clicks, 1);
    assert.equal(requests, 2);
    assert.ok(reply.includes(receipt), "The status did not reach the answer.");
    const words = reply.toLowerCase().split(/[^a-z]+/);
    assert.deepEqual(
      palette.map(([color]) => color).filter((color) => words.includes(color)),
      [name],
    );
    console.log(
      "One simulated click, two generated frames, status and changed color verified:",
      name,
    );
  } finally {
    clearTimeout(timer);
    client.close();
  }
}
if (require.main === module)
  checkView(process.argv[2]).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
