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
function button(rgb) {
  return buttonFrame(rgb).url;
}
function buttonFrame(rgb) {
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
      for (let x = 250; x < 550; x++) buffer.set(rgb, line + 1 + x * 3);
  }
  const url =
    "data:image/png;base64," +
    Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(buffer)),
      chunk("IEND", Buffer.alloc(0)),
    ]).toString("base64");
  return {
    url,
    getSize: () => ({ width, height }),
    // The test server can run without an Electron window. Feed the app's
    // landmark code the same opaque BGRA pixels as nativeImage. Read the
    // actual RGB scanlines used by the PNG encoder, never a target position.
    toBitmap() {
      const bitmap = Buffer.alloc(width * height * 4, 255);
      let dest = 0;
      for (let y = 0; y < height; y++) {
        let src = y * (width * 3 + 1) + 1;
        for (let x = 0; x < width; x++, src += 3, dest += 4) {
          bitmap[dest] = buffer[src + 2];
          bitmap[dest + 1] = buffer[src + 1];
          bitmap[dest + 2] = buffer[src];
        }
      }
      return bitmap;
    },
  };
}

async function checkButton([mode, value, programs], fixture, serverOptions) {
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
              "vendor/llama/" + require("../app/local-files").target(),
          ),
          resolve(value),
          serverOptions,
        )
      : null;
  const Client =
    mode === "lmstudio"
      ? CustomGateway
      : mode === "chatgpt"
        ? require("../app/codex").Subscription
        : LocalVision;
  const desktop = !fixture && !!process.versions.electron;
  const packaged = !fixture && mode === "here" && !!programs;
  const generated = fixture
    ? null
    : [buttonFrame([12, 48, 250]), buttonFrame([12, 180, 28])];
  const frames = generated?.map(({ url }) => url);
  const seen = new Set();
  const decoded = new Set();
  const start = Date.now();
  function report(message) {
    if (!fixture) console.log(Date.now() - start, "ms:", message);
  }
  const actions = [];
  let waits = 0;
  const response = Promise.withResolvers();
  const client = new Client("", {
    provider: mode === "lmstudio" ? "custom" : mode,
    baseUrl: "http://127.0.0.1:1234/v1",
    model: server ? model.id : value,
    ...(server && {
      server: async () => {
        const ready = !!server.url;
        const url = await server.start();
        if (!ready) report("Server healthy");
        return url;
      },
    }),
    ...((fixture || desktop || packaged) && {
      decode: (data) => {
        if (fixture)
          return require("electron").nativeImage.createFromDataURL(data);
        const index = frames.indexOf(data);
        assert.ok(index >= 0);
        const source = generated[index];
        if (!desktop) {
          decoded.add(index);
          return source;
        }
        const image = require("electron").nativeImage.createFromDataURL(data);
        assert.deepEqual(image.getSize(), source.getSize());
        assert.ok(image.toBitmap().equals(source.toBitmap()));
        decoded.add(index);
        return image;
      },
    }),
    preferences: "",
    localVoice: true,
    selected(id) {
      console.log("Selected model", id);
    },
    arm() {},
    status(message) {
      if (message === "Checking the request…")
        report("Classifying the request");
    },
    cancel() {},
    frame: async () => {
      if (fixture) return fixture.frame(actions.length);
      report(
        actions.length ? "Verifying the changed image" : "Reading the target",
      );
      seen.add(actions.length);
      return frames[actions.length];
    },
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
      // Do not turn the fixture green for a click too far from the centre.
      const expected = fixture?.desired || { x: 500, y: 500 };
      assert.ok(
        Math.abs(step.x - expected.x) <= 100 &&
          Math.abs(step.y - expected.y) <= 100,
        JSON.stringify(step),
      );
      report("Accepted one simulated click at " + step.x + ", " + step.y);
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
  // The standalone CPU check makes three independent requests (intent,
  // target and result). Keep reporting slow runs at the old 100s mark,
  // but let LocalVision enforce its 120s deadline on each request. The
  // packaged check also has a separate server startup deadline.
  const cpu = !fixture && mode === "ollama";
  const seconds = desktop ? 480 : cpu ? 360 : 100;
  const slow = cpu
    ? setTimeout(() => {
        const stage = actions.length
          ? "result"
          : seen.size
            ? "target"
            : "intent";
        report("Slow CPU run: still waiting for " + stage + " after 100s");
      }, 100000)
    : null;
  const timer = setTimeout(
    () =>
      response.reject(Error("No completed model turn in " + seconds + "s.")),
    seconds * 1000,
  );
  try {
    report("Starting local vision");
    const [, answer] = await Promise.all([
      client.ask(
        fixture?.ru
          ? "Один раз нажми в центр синей кнопки. Когда кнопка станет зелёной, ответь Готово."
          : "Click the center of the blue button once. When it turns green, reply Done.",
      ),
      response.promise,
    ]);
    report("Model turn completed");
    assert.equal(actions.length, 1, JSON.stringify({ actions, answer }));
    if (!fixture) assert.deepEqual([...seen], [0, 1]);
    if (desktop || packaged) {
      assert.deepEqual(
        [...decoded],
        [0, 1],
        "Expected the app to measure both images with matching pixels",
      );
      if (desktop) report("Verified both desktop image decodes");
      else report("Verified both generated bitmaps for the packaged server");
    }
    const [step] = actions;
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
    clearTimeout(slow);
    clearTimeout(timer);
    client.close();
    server?.close();
  }
}
module.exports = { checkButton, button };
if (require.main === module)
  checkButton(process.argv.slice(2)).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
