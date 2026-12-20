#!/usr/bin/env node
// Windows GUI applications don't inherit a readable stdin. Keep stdio
// in this small Node launcher and use a private parent/child IPC channel.
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const path = require("node:path");
const fs = require("node:fs");
const packaged =
  process.platform === "darwin"
    ? path.join(__dirname, "../MacOS/Open Sky Next")
    : path.join(
        __dirname,
        "..",
        process.platform === "win32" ? "Open Sky Next.exe" : "open-sky-next",
      );
const binary = fs.existsSync(packaged) ? packaged : null;
// Create an isolated project for the official clients. No global settings
// or existing project files are changed. Logins stay in the clients.
if (process.argv[2] === "--configure") {
  const dir = path.resolve(process.argv[3] || "Open Sky Clients");
  fs.mkdirSync(dir, { mode: 0o700 });
  const config =
    JSON.stringify(
      {
        mcpServers: {
          "open-sky-next": { command: process.execPath, args: [__filename] },
        },
      },
      null,
      2,
    ) + "\n";
  fs.mkdirSync(path.join(dir, ".gemini"), { mode: 0o700 });
  fs.mkdirSync(path.join(dir, ".agents"), { mode: 0o700 });
  for (const name of [
    ".mcp.json",
    ".gemini/settings.json",
    ".agents/mcp_config.json",
  ])
    fs.writeFileSync(path.join(dir, name), config, { flag: "wx", mode: 0o600 });
  console.log(
    "Open this directory in Claude Code, Antigravity CLI or Gemini CLI",
    dir,
  );
  return;
}
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
for (const name of Object.keys(env))
  if (/_API_KEY$|_AUTH_TOKEN$|_OAUTH_TOKEN$/i.test(name)) delete env[name];
const child = spawn(
  binary || require("electron"),
  binary ? ["--mcp"] : [path.join(__dirname, ".."), "--mcp"],
  {
    env,
    windowsHide: true,
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  },
);
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", (line) => {
  if (child.connected) child.send(line.length > 65536 ? "" : line);
});
child.on("message", (line) => process.stdout.write(line + "\n"));
lines.once("close", () => {
  if (child.connected) child.disconnect();
});
child.on("exit", (code) => process.exit(code ?? 1));
child.on("error", () => {
  process.exitCode = 1;
  lines.close();
});
