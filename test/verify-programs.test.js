const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { verifyPrograms } = require("../scripts/verify-programs");
const { files, model } = require("../app/whisper");
const { program } = require("../app/on-device");
const { build } = require("../package.json");
const { checksums, checkFiles } = require("../scripts/gigaam");
const { program: speechProgram } = require("../app/gigaam");

const digest = createHash("sha256").update("model").digest("hex");
for (const [platform, key] of [
  ["darwin", "mac"],
  ["win32", "win"],
  ["linux", "linux"],
]) {
  const folders = {
    whisper: files(platform),
    llama: [program(platform), "LICENSE"],
  };
  test(`${key} packages only the expected speech and model files`, (t) => {
    const root = fs.mkdtempSync(join(tmpdir(), "opensky-programs-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const check = () => verifyPrograms(root, platform, digest);
    for (const [name, expected] of Object.entries(folders)) {
      fs.mkdirSync(join(root, name));
      for (const file of expected)
        fs.writeFileSync(
          join(root, name, file),
          file === model ? "model" : "fixture",
        );
    }
    check();
    for (const [name, expected] of Object.entries(folders)) {
      const stale = join(root, name, "old-server");
      fs.writeFileSync(stale, "fixture");
      assert.throws(check, /Unexpected file in/);
      fs.unlinkSync(stale);
      const needed = join(root, name, expected[0]);
      fs.unlinkSync(needed);
      assert.throws(check, /Missing (?:whisper|llama) component/);
      fs.writeFileSync(needed, "fixture");
    }
    fs.writeFileSync(join(root, "whisper", model), "other");
    assert.throws(check, /does not match its checksum/);
  });
  test(`${key} copies nothing else from the build folders`, () => {
    const exe = platform === "win32" ? "gigaam.exe" : "gigaam";
    const expected = { ...folders, gigaam: [exe, ...Object.keys(checksums)] };
    const helpers = build[key].extraResources.filter(
      (r) => typeof r !== "string",
    );
    assert.deepEqual(
      helpers.map(({ to }) => to).sort(),
      Object.keys(expected).sort(),
    );
    for (const { from, to, filter } of helpers) {
      assert.equal(from, "vendor/" + to + "/" + key + "-${arch}");
      assert.deepEqual([...filter].sort(), [...expected[to]].sort());
    }
    if (platform === process.platform) assert.equal(speechProgram, exe);
  });
}

test("the GigaAM package rejects extra files, changed weights and a missing helper", (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), "sky-voices-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const weights = "test.gguf";
  const check = () => checkFiles(dir, { [weights]: digest });
  fs.writeFileSync(join(dir, weights), "model");
  assert.throws(check, /Missing gigaam/);
  fs.writeFileSync(join(dir, speechProgram), "helper");
  check();
  fs.writeFileSync(join(dir, weights), "wrong model");
  assert.throws(check, /checksum/);
  fs.writeFileSync(join(dir, "extra.dll"), "extra");
  assert.throws(check, /Unexpected file/);
});
