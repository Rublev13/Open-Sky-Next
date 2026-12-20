// Electron loads entry points via its own bootstrap. Use the same image
// decoder and rectangle measurements as the application, in a fresh profile.
// On hosts that only permit the installed app, an explicit server check
// uses the two PNGs directly. It never starts an unsandboxed Electron.
const app = process.versions.electron ? require("electron").app : null;
const { spawn } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const { createInterface } = require("node:readline");
const { availableParallelism, tmpdir } = require("node:os");
const { join } = require("node:path");
const { checkButton } = require("./check-local-action");

// Distinguish the startup deadline from the three completion deadlines.
// Never log the full server output. It includes a private route and paths.
function observe() {
  return {
    spawn(program, args, options) {
      const start = Date.now();
      const child = spawn(program, args, {
        ...options,
        env: { ...process.env, LLAMA_ARG_LOG_VERBOSITY: "4" },
        stdio: ["pipe", "ignore", "pipe"],
      });
      const markers = new Map([
        [/Metal.*(?:device|GPU)/i, "Metal setup"],
        [/loading model /i, "Loading model"],
        [/load_tensors|loading model tensors/i, "Reading weights"],
        [/llama_context|llama_new_context/i, "Creating inference context"],
        [/warming up/i, "Warmup"],
        [/clip_model|clip_ctx|mmproj|mtmd_init/i, "Image encoder"],
        [/loaded multimodal model/i, "Loaded multimodal model"],
        [/initializing, n_slots/i, "Initializing slots"],
        [/server is listening|server listening/i, "Listening"],
      ]);
      createInterface({ input: child.stderr }).on("line", (line) => {
        for (const [pattern, name] of markers) {
          if (pattern.test(line)) {
            console.log(Date.now() - start, "ms after spawn:", name);
            markers.delete(pattern);
          }
        }
      });
      return child;
    },
  };
}

async function check(folder, programs) {
  console.log("CPUs available:", availableParallelism());
  await checkButton(["here", folder, programs], undefined, observe());
}

async function downloadAndCheck(programs) {
  const { OnDevice, total } = require("../app/on-device");
  const assert = require("node:assert/strict");
  const folder = mkdtempSync(join(tmpdir(), "osn-weights-"));
  const device = new OnDevice({ programs, folder });
  try {
    assert.ok(device.state().supported, "Missing packaged server");
    assert.equal(device.state().done, 0);
    await device.download();
    const state = device.state();
    assert.equal(state.state, "ready", JSON.stringify(state));
    assert.equal(state.done, total);
    console.log(
      "Both Qwen3-VL files verified by the application:",
      total,
      "bytes",
    );
    await check(folder, programs);
  } finally {
    device.close();
    rmSync(folder, {
      recursive: true,
      force: true,
      maxRetries: 6,
      retryDelay: 200,
    });
  }
}

async function main(args) {
  if (app) {
    app.setPath("userData", mkdtempSync(join(tmpdir(), "osn-vision-")));
    app.dock?.hide();
    await app.whenReady();
  } else if (args.shift() !== "--server-only") {
    throw Error("Use Electron for desktop decoding or request --server-only.");
  }
  const [folder, programs] = args;
  if (!folder || !programs || args.length !== 2)
    throw Error("Supply model and llama folders.");
  if (folder === "--download") await downloadAndCheck(programs);
  else await check(folder, programs);
  if (!app) console.log("Verified both server frames without desktop decoding");
}
main(process.argv.slice(2)).then(
  () => app?.exit(0),
  (error) => {
    console.error(error);
    if (app) app.exit(1);
    else process.exitCode = 1;
  },
);
