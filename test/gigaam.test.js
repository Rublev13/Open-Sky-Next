const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { setImmediate: tick } = require("node:timers/promises");
const { join } = require("node:path");
const {
  GigaAM,
  selected,
  supports,
  samples,
  program,
} = require("../app/gigaam");
const {
  usePackagedWhisper,
  ready,
  transcribe,
} = require("../app/local-services");
const { wave } = require("../app/speech");
const { setOption } = require("../app/options");

const wav = wave(Buffer.alloc(640, 3), 16000);
function harness(t) {
  const processes = [];
  const spawn = (path, args, options) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => {
      child.killed = true;
    };
    child.sent = [];
    child.stdin.on("data", (chunk) => child.sent.push(chunk));
    child.reply = (text) => {
      const body = Buffer.from(text);
      const header = Buffer.alloc(4);
      header.writeUInt32LE(body.length);
      child.stdout.write(header.subarray(0, 2));
      child.stdout.write(Buffer.concat([header.subarray(2), body]));
    };
    processes.push(Object.assign(child, { path, args, options }));
    return child;
  };
  const engine = new GigaAM("private", spawn);
  t.after(() => engine.close());
  return { engine, processes };
}

test("Russian selects GigaAM on a supported build and voice settings persist explicit choices", () => {
  assert.equal(selected({ language: "ru" }), true);
  assert.equal(selected({ language: "ru", gigaam: false }), false);
  assert.equal(selected({ language: "en" }), false);
  assert.equal(selected({ language: "auto" }), false);
  assert.equal(selected({ language: "auto" }, "auto", "ru"), true);
  assert.equal(selected({}, undefined, "ru"), true);
  assert.equal(
    selected({ language: "auto", gigaam: false }, "auto", "ru"),
    false,
  );
  assert.equal(selected({ language: "en" }, "en", "ru"), false);
  assert.equal(selected({ language: "de", gigaam: true }, "de", "ru"), false);
  for (const language of ["en", "auto", "ru"]) {
    assert.ok(supports(language));
    assert.ok(selected(setOption({ language }, "gigaam", true)));
  }
  assert.equal(selected({ language: "de", gigaam: true }), false);
  assert.throws(() => setOption({}, "gigaam", "yes"));
});

test("bounded mono PCM, downsampling for local reviews and strict rejection of invalid WAV", () => {
  assert.deepEqual(samples(wav), Buffer.alloc(640, 3));
  const pcm = Buffer.alloc(960);
  pcm.writeInt16LE(-300, 0);
  pcm.writeInt16LE(0, 2);
  pcm.writeInt16LE(300, 4);
  const clip = samples(wave(pcm, 24000));
  assert.equal(clip.length, 640);
  assert.equal(clip.readInt16LE(), -200);
  assert.equal(clip.readInt16LE(2), 200);
  for (const bad of [
    null,
    "",
    wav.slice(0, -8),
    wave(Buffer.alloc(0), 16000),
    wave(Buffer.alloc(61), 16000),
    wave(Buffer.alloc(4), 24000),
    wave(Buffer.alloc(640), 48000),
    wave(Buffer.alloc(960002), 16000),
  ])
    assert.throws(() => samples(bad), /GigaAM/);
  for (const offset of [0, 4, 8, 12, 16, 20, 22, 28, 32, 34, 36, 40]) {
    const bytes = Buffer.from(wav.split(",")[1], "base64");
    bytes[offset] ^= 1;
    assert.throws(
      () => samples("data:audio/wav;base64," + bytes.toString("base64")),
      /GigaAM/,
    );
  }
});

test("one child receives only bounded PCM and has no provider environment", async (t) => {
  const { engine, processes } = harness(t);
  const a = engine.start(),
    b = engine.start();
  assert.equal(processes.length, 1);
  const [child] = processes;
  assert.equal(child.path, join("private", program));
  assert.deepEqual(child.args, []);
  assert.equal(child.options.shell, false);
  assert.equal(child.options.windowsHide, true);
  assert.equal(child.options.cwd, "private");
  assert.deepEqual(child.options.stdio, ["pipe", "pipe", "ignore"]);
  for (const name of Object.keys(child.options.env))
    assert.ok(
      ["SystemRoot", "WINDIR", "TEMP", "TMP", "NUMBER_OF_PROCESSORS"].includes(
        name,
      ),
    );
  child.stdout.write("OS");
  child.stdout.write("N1");
  await Promise.all([a, b]);
  const first = engine.transcribe(wav),
    second = engine.transcribe(wav);
  await tick();
  assert.equal(child.sent.length, 1);
  assert.equal(child.sent[0].readUInt32LE(), 640);
  assert.deepEqual(child.sent[0].subarray(4), samples(wav));
  child.reply("Открой Хром.");
  assert.equal(await first, "Открой Хром.");
  assert.equal(child.sent.length, 2);
  child.reply("");
  assert.equal(await second, "");
  engine.close();
  assert.ok(child.killed);
  await assert.rejects(engine.start(), /stopped/);
});

test("cancelled queued audio is removed and an old response can never become a fresh command", async (t) => {
  const { engine, processes } = harness(t);
  const start = engine.start();
  const [child] = processes;
  child.stdout.write("OSN1");
  await start;
  const controller = new AbortController();
  const old = engine.transcribe(wav, controller.signal);
  const queued = engine.transcribe(wav, controller.signal);
  const next = engine.transcribe(wav);
  await tick();
  controller.abort();
  for (const result of [old, queued])
    await assert.rejects(result, { name: "AbortError" });
  assert.equal(child.sent.length, 1);
  child.reply("stale");
  assert.equal(child.sent.length, 2);
  child.reply("fresh");
  assert.equal(await next, "fresh");
  await assert.rejects(engine.transcribe(wav, controller.signal), {
    name: "AbortError",
  });
  assert.equal(child.sent.length, 2);
});

test("inference failure, malformed handshake, oversized response and child exit clean up pending jobs", async (t) => {
  const { engine, processes } = harness(t);
  let p = engine.start();
  processes[0].stdout.write("FAIL");
  await assert.rejects(p, /stopped/);
  assert.ok(processes[0].killed);
  p = engine.start();
  const child = processes[1];
  child.stdout.write("OSN1");
  await p;
  const failed = engine.transcribe(wav);
  await tick();
  child.stdout.write(Buffer.alloc(4, 255));
  await assert.rejects(failed, /recognize/);
  const huge = engine.transcribe(wav);
  await tick();
  child.stdout.write(Buffer.from([1, 0, 1, 0]));
  await assert.rejects(huge, /stopped/);
  assert.ok(child.killed);
  p = engine.start();
  const last = processes[2];
  last.stdout.write("OSN1");
  await p;
  const jobs = Array.from({ length: 5 }, () => engine.transcribe(wav));
  await assert.rejects(engine.transcribe(wav), /stopped/);
  last.emit("exit", 1);
  for (const pending of jobs) await assert.rejects(pending, /stopped/);
  assert.ok(last.killed);
});

test("the selected local recognizer cannot silently fall through to HTTP", async (t) => {
  t.after(() => usePackagedWhisper(null));
  let attempts = 0;
  const network = async () => {
    attempts++;
    throw Error("No connections");
  };
  const signal = new AbortController().signal;
  const backend = {
    start: async () => {},
    transcribe: async () => " Открой Хром! ",
  };
  usePackagedWhisper({ start: network }, (language) =>
    language === "ru" ? backend : null,
  );
  await ready("whisper", network, signal, "ru");
  assert.equal(await transcribe(wav, network, signal, "ru"), "Открой Хром");
  backend.transcribe = async () => {
    throw Error("Worker closed");
  };
  await assert.rejects(transcribe(wav, network, signal, "ru"), /Worker closed/);
  backend.incomplete = true;
  await assert.rejects(ready("whisper", network, signal, "ru"), /missing/);
  assert.equal(attempts, 0);
});
