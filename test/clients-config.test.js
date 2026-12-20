const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");

test("client configuration is project-only, has no keys, and refuses to replace a project", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sky-clients-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, "test project");
  const file = require.resolve("../bin/open-sky-mcp.cjs");
  const run = () =>
    spawnSync(process.execPath, [file, "--configure", project], {
      cwd: root,
      windowsHide: true,
      env: { ...process.env, OPENAI_API_KEY: "fake-key" },
    });
  assert.equal(run().status, 0);
  assert.deepEqual(fs.readdirSync(root), ["test project"]);
  for (const name of [
    ".mcp.json",
    ".gemini/settings.json",
    ".agents/mcp_config.json",
  ]) {
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(project, name), "utf8")),
      {
        mcpServers: {
          "open-sky-next": { command: process.execPath, args: [file] },
        },
      },
    );
  }
  fs.writeFileSync(path.join(project, ".mcp.json"), "preserve");
  assert.notEqual(run().status, 0);
  assert.equal(
    fs.readFileSync(path.join(project, ".mcp.json"), "utf8"),
    "preserve",
  );
});
