// Manual release check on clean runners. Use only a newly created connector
// folder and a blank Codex home. No sign-in, screenshots or model calls.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { once } = require("node:events");
const {
  useConnectorFolder,
  installConnector,
  connectorPath,
} = require("../app/connector");
const { command, Server } = require("../app/codex");
const hosted =
  process.env.RUNNER_ENVIRONMENT === "github-hosted" &&
  process.env.GITHUB_ACTIONS === "true";

async function check() {
  assert.ok(hosted, "Use a fresh GitHub-hosted runner.");
  assert.ok(["win32", "darwin"].includes(process.platform));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "open sky connector "));
  process.env.CODEX_HOME = path.join(root, "profile");
  fs.mkdirSync(process.env.CODEX_HOME, { mode: 0o700 });
  for (const key of [
    "CODEX_API_KEY",
    "OPENAI_API_KEY",
    "CODEX_ACCESS_TOKEN",
    "CHATGPT_TOKEN",
  ])
    delete process.env[key];
  useConnectorFolder(path.join(root, "client"));
  assert.equal(connectorPath(), "");
  const cli = await installConnector({ signal: AbortSignal.timeout(240000) });
  assert.ok(cli);
  assert.equal(cli, connectorPath());
  const host = path.join(
    path.dirname(cli),
    "codex-code-mode-host" + path.extname(cli),
  );
  for (const file of [cli, host]) {
    const stat = fs.lstatSync(file);
    assert.ok(stat.isFile() && stat.size > 0);
    fs.accessSync(file, fs.constants.X_OK);
    if (process.platform === "darwin") {
      const arch = execFileSync("lipo", ["-archs", file], { encoding: "utf8" })
        .trim()
        .split(/\s+/);
      assert.ok(arch.includes(process.arch === "x64" ? "x86_64" : "arm64"));
    }
  }
  assert.deepEqual(command({ requireHost: true }), [cli, []]);
  const version = execFileSync(cli, ["--version"], {
    encoding: "utf8",
    timeout: 30000,
    windowsHide: true,
  }).trim();
  assert.ok(version.includes(path.basename(path.dirname(cli))));
  assert.equal(
    await installConnector({
      request: () => assert.fail("Unexpected repeat download"),
    }),
    cli,
  );
  console.log(
    version,
    "and companion found on",
    process.platform,
    process.arch,
  );
  const api = new Server();
  const closed = once(api.child, "close");
  try {
    assert.equal(
      await api.account(),
      false,
      "Unexpected authenticated account on a fresh machine.",
    );
    console.log(
      "The application initialized Codex with a blank profile and read a signed-out state.",
    );
  } finally {
    api.close();
    await closed;
  }
}
check().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
