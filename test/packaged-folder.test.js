const test = require("node:test");
const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { packagedFolder } = require("../scripts/packaged-folder");

test("Mac CI checks the renamed app's packaged binaries and refuses missing or ambiguous bundles", () => {
  for (const program of ["llama", "whisper"]) {
    const legacy = "dist/mac*/Opensky.app/Contents/Resources/" + program;
    const found =
      "dist/mac-arm64/Open Sky Next.app/Contents/Resources/" + program;
    assert.equal(
      packagedFolder(legacy, "darwin", (pattern) => {
        assert.equal(
          pattern,
          "dist/mac*/Open Sky Next.app/Contents/Resources/" + program,
        );
        return [found];
      }),
      resolve(found),
    );
    for (const files of [[], [found, found.replace("mac-arm64", "mac")]])
      assert.throws(
        () => packagedFolder(legacy, "darwin", () => files),
        /one packaged/,
      );
    assert.equal(packagedFolder(found, "darwin", assert.fail), resolve(found));
    assert.equal(
      packagedFolder(
        "dist/win-unpacked/resources/" + program,
        "win32",
        assert.fail,
      ),
      resolve("dist/win-unpacked/resources/" + program),
    );
  }
});
