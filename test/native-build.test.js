const test = require("node:test");
const assert = require("node:assert/strict");
const { macOptions } = require("../scripts/native-build");
const { WhisperServer } = require("../app/whisper");

test("Intel Mac builds keep Accelerate and skip Metal for both servers", () => {
  const intel = macOptions("x64");
  assert.ok(intel.includes("-DGGML_METAL=OFF"));
  assert.ok(intel.includes("-DGGML_ACCELERATE=ON"));
  assert.ok(intel.includes("-DCMAKE_OSX_ARCHITECTURES=x86_64"));
  assert.ok(!intel.some((flag) => flag.includes("METAL_EMBED")));
  const speech = new WhisperServer(".", { platform: "darwin" });
  assert.equal(speech.timeout, 60000);
});

test("Apple Silicon still embeds Metal in both servers", () => {
  const arm = macOptions("arm64");
  assert.ok(arm.includes("-DCMAKE_OSX_ARCHITECTURES=arm64"));
  assert.ok(arm.includes("-DGGML_METAL=ON"));
  assert.ok(arm.includes("-DGGML_METAL_EMBED_LIBRARY=ON"));
});
