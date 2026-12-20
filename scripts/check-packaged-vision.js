// Electron loads entry points via its own bootstrap. Use the same image
// decoder and rectangle measurements as the application, in a fresh profile.
const { app } = require("electron");
const { spawn } = require("node:child_process");
const { mkdtempSync } = require("node:fs");
const { createInterface } = require("node:readline");
const { availableParallelism, tmpdir } = require("node:os");
const { join } = require("node:path");
const { checkButton } = require("./check-local-action");

// Distinguish the startup deadline from the three completion deadlines.
// Never log the full server output. It includes a private route and paths.
function observe(extra = []) {
  return {
    spawn(program, args, options) {
      const start = Date.now();
      const child = spawn(program, [...args, ...extra], {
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
  const request = ["here", folder, programs];
  const intel = process.platform === "darwin" && process.arch === "x64";
  console.log("CPUs available:", availableParallelism());
  try {
    await checkButton(request, undefined, observe());
  } catch (error) {
    // When the Intel VM misses its cold start deadline, collect a comparison
    // with warmup disabled. A diagnostic never passes a failed test.
    if (intel && /aborted due to timeout/.test(error.message)) {
      console.error("Cold start timed out. Diagnostic run without warmup:");
      try {
        await checkButton(request, undefined, observe(["--no-warmup"]));
      } catch (cause) {
        console.error("Diagnostic:", cause.message);
        // Keep a core free for the host and avoid virtual GPU initialization.
        if (/aborted due to timeout/.test(cause.message)) {
          console.error("Diagnostic run on two CPU threads:");
          const cpu = [
            "--threads",
            "2",
            "--threads-batch",
            "2",
            "--gpu-layers",
            "0",
            "--no-mmproj-offload",
          ];
          await checkButton(request, undefined, observe(cpu)).catch((reason) =>
            console.error("CPU diagnostic:", reason.message),
          );
        }
      }
    }
    throw error;
  }
}

app.setPath("userData", mkdtempSync(join(tmpdir(), "osn-vision-")));
app.dock?.hide();
app
  .whenReady()
  .then(async () => {
    const [folder, programs] = process.argv.slice(2);
    if (!folder || !programs) throw Error("Supply model and llama folders.");
    await check(folder, programs);
  })
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
