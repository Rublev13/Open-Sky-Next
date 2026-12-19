const test = require("node:test");
const assert = require("node:assert/strict");
const { createBridge } = require("../app/mcp");
function setup() {
  const calls = [];
  let epoch = 0;
  const bridge = createBridge({
    current: () => epoch,
    cancel: () => epoch++,
    capture: async () => {
      calls.push("capture");
      return "data:image/jpeg;base64,YQ==";
    },
    act: async (step) => calls.push(step),
  });
  let seq = 0;
  const send = (method, params = {}) =>
    bridge({ id: ++seq, jsonrpc: "2.0", method, params });
  const call = (name, args = {}) =>
    send("tools/call", { name, arguments: args });
  const start = async () => {
    const reply = await send("initialize", { protocolVersion: "2025-06-18" });
    assert.equal(reply.result.protocolVersion, "2025-06-18");
    await bridge({ jsonrpc: "2.0", method: "notifications/initialized" });
  };
  return { start, calls, bridge, send, call, stop: () => epoch++ };
}
test("MCP handshake never captures and a frame authorizes at most one reviewed step", async () => {
  const { start, calls, send, call } = setup();
  await call("screen");
  await start();
  assert.equal((await send("tools/list")).result.tools.length, 2);
  const click = { action: "click", x: 400, y: 800 };
  assert.equal((await call("desktop", click)).result.isError, true);
  assert.deepEqual(calls, []);
  assert.equal((await call("screen")).result.content[0].type, "image");
  await call("desktop", click);
  assert.equal((await call("desktop", click)).result.isError, true);
  assert.deepEqual(calls, ["capture", click]);
});
test("MCP rejects stale displays, malformed input, unattended commands and extra fields", async () => {
  const { start, calls, call, stop } = setup();
  await start();
  await call("screen");
  stop();
  assert.equal(
    (await call("desktop", { action: "type", text: "hello" })).result.isError,
    true,
  );
  for (const step of [
    { action: "record", seconds: 2 },
    { action: "open", text: "chrome" },
    { action: "press", text: "ctrl++a" },
    { action: "click" },
    { action: "click", x: 0, y: 500, confirmed: true },
  ]) {
    await call("screen");
    assert.equal((await call("desktop", step)).result.isError, true);
  }
  assert.ok(calls.every((v) => v === "capture"));
});
