// Run the real speech server from a build or an unpacked app. It transcribes a
// public recording and never opens the microphone.
//   npm run test:whisper -- [path to the whisper folder]
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { createHash } = require("node:crypto");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { WhisperServer, programs } = require("../app/whisper");
const { packagedFolder } = require("./packaged-folder");
const { speechSample } = require("./speech-sample");
const { transcribe, usePackagedWhisper } = require("../app/local-services");

const sample = {
  // President Kennedy's inaugural address, from the pinned whisper.cpp source.
  url: "https://raw.githubusercontent.com/ggml-org/whisper.cpp/96ec4d9823e9d0211944172da35f9f29134af990/samples/jfk.wav",
  sha256: "59dfb9a4acb36fe2a2affc14bacbee2920ff435cb13cc314a08c13f66ba7860e",
};
const folder = packagedFolder(
  process.argv[2] ||
    path.join(
      __dirname,
      "../vendor/whisper",
      require("../app/local-files").target(),
    ),
);

async function main() {
  const data = await speechSample(sample.url);
  assert.equal(createHash("sha256").update(data).digest("hex"), sample.sha256);
  const clip = "data:audio/wav;base64," + data.toString("base64");
  for (const program of programs(process.platform)) {
    const server = new WhisperServer(folder, { list: [program] });
    assert(server.available(), "Incomplete speech files in " + folder);
    usePackagedWhisper(server);
    try {
      const { signal } = new AbortController();
      let start = performance.now();
      console.log(
        program,
        "checking startup and warmup within",
        server.timeout,
        "ms",
      );
      const url = await server.start();
      const startup = Math.round(performance.now() - start);
      console.log(program, "ready after warmup in", startup, "ms");
      // Anything that doesn't know the address must not reach the server.
      const root = new URL("/", url);
      for (const name of ["health", "inference", "load"])
        assert.equal((await fetch(new URL(name, root))).status, 404);
      start = performance.now();
      const text = await transcribe(clip, fetch, signal, "en");
      const elapsed = Math.round(performance.now() - start);
      assert.match(text, /ask not what your country can do for you/i);
      console.log(
        `${program} started in ${startup} ms and transcribed 11 s in ${elapsed} ms`,
      );
      // Exercise restart after the helper stops without closing the app.
      // A standalone SIGTERM can leave the native HTTP listener draining
      // on Linux. The packaged app also closes the parent pipe on shutdown.
      const child = server.child;
      console.log(program, "checking restart after termination");
      child.kill();
      if (!(await stopped(child))) {
        console.warn(program, "still running after SIGTERM, closing stdin");
        child.stdin.end();
        await requireExit(child, "closing the input pipe");
      }
      assert.equal(server.url, null);
      assert.equal(server.child, null);
      assert.match(await transcribe(clip, fetch, signal, "en"), /ask not/i);
      assert.notEqual(server.child.pid, child.pid);
      console.log(program, "transcribed again after a restart");
    } finally {
      const running = server.child;
      server.close();
      if (running) {
        await requireExit(running, "closing the app");
        console.log(program, "exited on normal close");
      }
    }
  }
  console.log("A stopped server restarts on the next request");

  // Simulate a crash. The parent gets no chance to clean up after itself.
  const parent = fork(__filename, [folder], {
    env: { ...process.env, OPENSKY_WHISPER_PARENT: "1" },
  });
  const pid = await new Promise((resolve, reject) => {
    parent.once("message", resolve);
    parent.once("exit", () => reject(Error("The test app exited early.")));
  });
  parent.kill("SIGKILL");
  for (let wait = 0; alive(pid); wait++) {
    if (wait > 100) {
      process.kill(pid);
      throw Error("The speech server outlived Opensky.");
    }
    await delay(50);
  }
  console.log("The server exits when Opensky is force quit");
}
async function stopped(child) {
  const end = performance.now() + 5000;
  while (child.exitCode === null && child.signalCode === null) {
    if (performance.now() >= end) return false;
    await delay(20);
  }
  return true;
}
async function requireExit(child, step) {
  if (await stopped(child)) return;
  // Only clean up the child process launched by this check. A timeout is
  // still a failure, even if the emergency cleanup succeeds.
  child.kill("SIGKILL");
  throw Error("The speech server did not exit after " + step + ".");
}
function alive(pid) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}
async function parent() {
  const server = new WhisperServer(folder);
  await server.start();
  process.send(server.child.pid);
  setInterval(() => {}, 1000);
}
(process.env.OPENSKY_WHISPER_PARENT ? parent() : main()).catch((e) => {
  console.error(e);
  process.exit(1);
});
