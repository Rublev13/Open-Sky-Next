const test = require("node:test");
const assert = require("node:assert/strict");
const { target, bundlesGiga, speechProgram } = require("../app/local-files");
const { keepsSession } = require("../app/voice-turn");

test("development and installed helpers use the same OS, CPU and program name", () => {
  for (const [platform, arch, folder] of [
    ["win32", "x64", "win-x64"],
    ["linux", "x64", "linux-x64"],
    ["darwin", "x64", "mac-x64"],
    ["darwin", "arm64", "mac-arm64"],
  ]) {
    assert.equal(target(platform, arch), folder);
    assert.ok(bundlesGiga(platform, arch));
    assert.equal(
      speechProgram(platform),
      platform === "win32" ? "gigaam.exe" : "gigaam",
    );
  }
  assert.equal(bundlesGiga("linux", "arm64"), false);
  assert.equal(bundlesGiga("win32", "ia32"), false);
  assert.equal(bundlesGiga("freebsd", "x64"), false);
});

test("local transcription can recover one failed turn on every desktop", () => {
  for (const os of ["win32", "darwin", "linux"]) {
    for (const id of ["here", "ollama", "custom", "chatgpt"]) {
      assert.equal(keepsSession({ recognize() {} }, id, os), true);
      assert.equal(keepsSession(undefined, id, os), false);
    }
    assert.equal(keepsSession({}, "gemini", os), false);
    assert.equal(keepsSession({}, "chatgpt", os), os === "win32");
  }
});
