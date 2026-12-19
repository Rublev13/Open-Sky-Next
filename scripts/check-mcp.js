// Real stdio exchange with a source or packaged build. No screen is shared.
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const assert = require("node:assert/strict");
const exe = process.execPath;
const args = [process.argv[2] || require.resolve("../bin/open-sky-mcp.cjs")];
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(exe, args, {
  env,
  windowsHide: true,
  stdio: ["pipe", "pipe", "inherit"],
});
let verified = false;
const timer = setTimeout(() => {
  child.kill();
  process.exitCode = 1;
  console.error("MCP timeout");
}, 18000);
const send = (method, id, params) =>
  child.stdin.write(
    JSON.stringify({ jsonrpc: "2.0", method, id, params }) + "\n",
  );
const lines = createInterface({ input: child.stdout });
lines.on("line", (line) => {
  if (!line.trim()) return;
  const { id, result } = JSON.parse(line);
  if (id === 1) {
    assert.equal(result.serverInfo.name, "open-sky-next");
    send("notifications/initialized");
    send("tools/list", 2);
  } else if (id === 2) {
    assert.deepEqual(
      result.tools.map((t) => t.name),
      ["screen", "desktop"],
    );
    send("tools/call", 3, {
      name: "desktop",
      arguments: { action: "press", text: "tab" },
    });
  } else if (id === 3) {
    assert.equal(result.isError, true);
    verified = true;
    console.log(
      "MCP handshake, tools and refusal without an approved frame passed",
    );
    child.stdin.end();
  }
});
child.on("exit", (code) => {
  clearTimeout(timer);
  assert.ok(verified && code === 0);
});
send("initialize", 1, {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "check", version: "1" },
});
