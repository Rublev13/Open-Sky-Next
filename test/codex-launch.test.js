const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { applyProxy } = require("../app/codex-proxy");
const { findProgram } = require("../app/codex");

for (const windows of [true, false]) {
  test(
    (windows ? "Windows" : "POSIX") +
      " Codex prefers the first complete tool installation over an orphan CLI",
    (t) => {
      const temp = fs.mkdtempSync(path.join(os.tmpdir(), "sky-cli-"));
      t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
      const dirs = ["orphan", "empty", "full", "last"].map((d) =>
        path.join(temp, d),
      );
      const cli = windows ? "codex.exe" : "codex";
      const host = windows
        ? "codex-code-mode-host.exe"
        : "codex-code-mode-host";
      for (const dir of dirs) {
        fs.mkdirSync(dir);
        fs.writeFileSync(path.join(dir, cli), "fixture");
      }
      fs.writeFileSync(path.join(dirs[1], host), "");
      assert.equal(findProgram(dirs, windows), undefined);
      assert.deepEqual(findProgram(dirs, windows, false), [
        path.join(dirs[0], cli),
        [],
      ]);
      for (const dir of dirs.slice(2))
        fs.writeFileSync(path.join(dir, host), "fixture");
      assert.deepEqual(findProgram([".", ...dirs], windows), [
        path.join(dirs[2], cli),
        [],
      ]);
      if (windows) {
        const js = path.join(
          dirs[0],
          "node_modules",
          "@openai",
          "codex",
          "bin",
          "codex.js",
        );
        fs.mkdirSync(path.dirname(js), { recursive: true });
        fs.writeFileSync(js, "fixture");
        assert.deepEqual(findProgram([dirs[0]], windows), ["node.exe", [js]]);
        assert.deepEqual(findProgram(dirs, windows), [
          path.join(dirs[2], cli),
          [],
        ]);
      }
    },
  );
}
test("a manual proxy is scoped to the child, respecting local addresses and bypass rules", () => {
  const child = { no_proxy: "internal.invalid" };
  applyProxy(child, () => ({
    server: "127.0.0.1:17891",
    bypass: "<local>;*.test.invalid",
  }));
  assert.deepEqual(child, {
    HTTP_PROXY: "http://127.0.0.1:17891",
    HTTPS_PROXY: "http://127.0.0.1:17891",
    no_proxy: "localhost,127.0.0.1,::1,.test.invalid,internal.invalid",
  });
  const split = {};
  applyProxy(split, () => ({
    server: "http=proxy.invalid:1080;https=https://[::1]:1200",
  }));
  assert.equal(split.HTTP_PROXY, "http://proxy.invalid:1080");
  assert.equal(split.HTTPS_PROXY, "https://[::1]:1200");
});
test("Codex preserves explicit settings and skips unsupported or credentialed proxies", () => {
  for (const key of ["HTTPS_PROXY", "http_proxy", "All_Proxy"]) {
    const env = { [key]: "" };
    let reads = 0;
    applyProxy(env, () => {
      reads++;
      return { server: "proxy.invalid:3128" };
    });
    assert.equal(reads, 0);
    assert.deepEqual(env, { [key]: "" });
  }
  for (const manual of [
    undefined,
    {},
    ...[
      "",
      "http=127.0.0.1:3000",
      "socks5://proxy.invalid:1080",
      "user:pass@proxy.invalid:1234",
      "http://host.invalid:4000/path",
      "proxy.invalid:600000",
      "https=a:1;https=b:2",
      "127.0.0.1:0",
      "a:1;b:2",
    ].map((server) => ({ server })),
    { server: "proxy.invalid:3128", bypass: "*" },
  ]) {
    const env = {};
    applyProxy(env, () => manual);
    assert.deepEqual(env, {});
  }
  const env = {};
  applyProxy(env, () => {
    throw Error("unavailable");
  });
  assert.deepEqual(env, {});
});
