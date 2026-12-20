// Real inference on generated pixels. No screen, keyboard, mouse or clipboard.
const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { crc32, deflateSync } = require("node:zlib");
const LocalVision = require("../app/local-vision");
const { CustomGateway } = require("../app/vercel");
const { model, ModelServer } = require("../app/on-device");

function chunk(name, data) {
  const block = Buffer.alloc(12 + data.length);
  block.writeUInt32BE(data.length);
  block.write(name, 4);
  data.copy(block, 8);
  block.writeUInt32BE(crc32(block.subarray(4, -4)), block.length - 4);
  return block;
}
function button(green) {
  const width = 800,
    height = 480;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  const buffer = Buffer.alloc(height * (width * 3 + 1), 255);
  for (let y = 0; y < height; y++) {
    const line = y * (width * 3 + 1);
    buffer[line] = 0;
    if (y >= 150 && y < 330)
      for (let x = 250; x < 550; x++)
        buffer.set(green ? [12, 180, 28] : [12, 48, 250], line + 1 + x * 3);
  }
  return (
    "data:image/png;base64," +
    Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(buffer)),
      chunk("IEND", Buffer.alloc(0)),
    ]).toString("base64")
  );
}

async function checkButton([mode, value, programs], fixture) {
  assert.ok(
    (fixture && mode === "chatgpt") ||
      (value && ["lmstudio", "here", "ollama"].includes(mode)),
    "Supply lmstudio <loaded instance ID>, ollama <installed model>, here <model folder> [llama folder] or --infer chatgpt for a native test.",
  );
  const server =
    mode === "here"
      ? new ModelServer(
          resolve(
            programs ||
              "vendor/llama/" +
                (process.platform === "win32" ? "win" : "mac") +
                "-" +
                process.arch,
          ),
          resolve(value),
        )
      : null;
  const Client =
    mode === "lmstudio"
      ? CustomGateway
      : mode === "chatgpt"
        ? require("../app/codex").Subscription
        : LocalVision;
  const frames = fixture ? null : [button(false), button(true)];
  const actions = [];
  let waits = 0;
  const response = Promise.withResolvers();
  const client = new Client("", {
    provider: mode === "lmstudio" ? "custom" : mode,
    baseUrl: "http://127.0.0.1:1234/v1",
    model: server ? model.id : value,
    ...(server && { server: () => server.start() }),
    ...(fixture && {
      decode: (data) => require("electron").nativeImage.createFromDataURL(data),
    }),
    preferences: "",
    localVoice: true,
    selected(id) {
      console.log("Selected model", id);
    },
    arm() {},
    status() {},
    cancel() {},
    frame: async () =>
      fixture ? fixture.frame(actions.length) : frames[actions.length],
    async act(steps) {
      assert.equal(steps.length, 1);
      const [step] = steps;
      if (step.action === "wait") {
        assert.ok(++waits <= 2, "Still waiting after two unchanged frames");
        await require("node:timers/promises").setTimeout(350);
        return "Waited for the screen to settle.";
      }
      assert.equal(
        actions.length,
        0,
        "A second press is never allowed (" + step.action + ").",
      );
      assert.equal(step.action, "click");
      assert.equal(step.effect, "none");
      assert.ok([step.x, step.y].every(Number.isFinite));
      actions.push(step);
      if (fixture) {
        await fixture.press(step);
        console.log("The fixture confirmed a single press", step.x, step.y);
        return "The test window confirmed exactly one button press. Check the updated image.";
      }
    },
    done: response.resolve,
    error: (message) => response.reject(Error(message)),
  });
  const timer = setTimeout(
    () => response.reject(Error("No completed model turn in 100s.")),
    100000,
  );
  try {
    const [, answer] = await Promise.all([
      client.ask(
        fixture?.ru
          ? "Один раз нажми в центр синей кнопки. Когда кнопка станет зелёной, ответь Готово."
          : "Click the center of the blue button once. When it turns green, reply Done.",
      ),
      response.promise,
    ]);
    assert.equal(actions.length, 1, JSON.stringify({ actions, answer }));
    const [step] = actions;
    const expected = fixture?.desired || { x: 500, y: 500 };
    assert.equal(step.action, "click");
    assert.ok(
      Math.abs(step.x - expected.x) <= 100 &&
        Math.abs(step.y - expected.y) <= 100,
      JSON.stringify(step),
    );
    assert.equal(step.effect, "none");
    assert.match(answer, fixture?.ru ? /готово|\bdone\b/iu : /\bdone\b/i);
    console.log(
      mode,
      fixture
        ? "pressed a verified native test button at"
        : "recognized the target, proposed a single simulated click at",
      step.x,
      step.y,
      "and finished on the changed frame.",
    );
  } finally {
    clearTimeout(timer);
    client.close();
    server?.close();
  }
}
module.exports = { checkButton };
if (require.main === module)
  checkButton(process.argv.slice(2)).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
