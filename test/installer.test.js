const test = require("node:test");
const assert = require("node:assert/strict");
const { spec } = require("../scripts/installer");
const { version } = require("../package.json");
const { findUpdate } = require("../app/updates");
test("the Linux desktop launcher never requests an unsandboxed browser or depends on legacy FUSE2", () => {
  const { build } = require("../package.json");
  assert.equal(build.toolsets.appimage, "1.0.3");
  assert.deepEqual(build.appImage.executableArgs, []);
});
test("manual packages match the public release feed on each native architecture", () => {
  for (const [platform, arch, target, n] of [
    ["win32", "x64", "win-x64", 2],
    ["linux", "x64", "linux-x64", 3],
    ["darwin", "arm64", "mac-arm64", 1],
    ["darwin", "x64", "mac-x64", 1],
  ]) {
    const { name, args, files } = spec(platform, arch, target);
    assert.equal(name, target);
    assert.equal(files.length, n);
    assert.ok(
      files.every((f) => f.startsWith("Open-Sky-Next-" + version + "-")),
    );
    assert.equal(args[args.indexOf("--publish") + 1], "never");
    assert.ok(args.includes("--" + arch));
    const update = findUpdate(
      [
        {
          tag_name: "v" + version,
          assets: files.map((name) => ({ name, state: "uploaded" })),
        },
      ],
      "0.9.6",
      platform,
      arch,
    );
    assert.equal(update?.version, version);
    assert.equal(update.automatic, false);
  }
  assert.throws(() => spec("darwin", "x64", "mac-arm64"));
  assert.throws(() => spec("linux", "ia32"));
  assert.throws(() => spec("win32", "x64", "../dev"));
});
