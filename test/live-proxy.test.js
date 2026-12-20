const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { once } = require("node:events");
const WebSocket = require("ws");
const { liveAgent } = require("../app/codex-proxy");

test(
  "cloud live sockets tunnel the TLS handshake, keeping keys and paths out of CONNECT",
  { timeout: 5000 },
  async (t) => {
    for (const manual of [true, false]) {
      let request = "";
      const proxy = net.createServer((socket) => {
        socket.on("data", (chunk) => {
          request += chunk;
          if (request.includes("\r\n\r\n"))
            socket.end(
              "HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n",
            );
        });
      });
      t.after(() => proxy.close());
      proxy.listen(0, "127.0.0.1");
      await once(proxy, "listening");
      const server = "127.0.0.1:" + proxy.address().port;
      const env = manual ? {} : { https_proxy: "http://" + server };
      let read = 0;
      const agent = liveAgent(env, () => {
        read++;
        return { server };
      });
      assert.equal(read, manual ? 1 : 0);
      assert.deepEqual(env, manual ? {} : { https_proxy: "http://" + server });
      assert.ok(agent);
      t.after(() => agent.destroy());
      const ws = new WebSocket(
        "wss://service.invalid/fixture?key=private-data",
        {
          agent,
          headers: { Authorization: "Bearer private-data" },
          handshakeTimeout: 2000,
        },
      );
      await once(ws, "error");
      assert.match(request, /^CONNECT service\.invalid:443 HTTP\/1\.1\r\n/);
      assert.doesNotMatch(request, /fixture|private-data|authorization|key=/i);
    }
  },
);
test("manual and environment proxy choices never change global agents or forward credentials", () => {
  const agent = require("node:https").globalAgent;
  for (const name of [
    "",
    "http://alice:pw@127.0.0.1:8080",
    "socks://127.0.0.1:1080",
    "http://host.invalid:8012/link",
  ]) {
    assert.equal(
      liveAgent({ HTTPS_PROXY: name }, () => {
        throw Error("unexpected lookup");
      }),
      undefined,
    );
  }
  assert.equal(
    liveAgent({}, () => ({ server: "127.0.0.1:1200", bypass: "*" })),
    undefined,
  );
  assert.equal(require("node:https").globalAgent, agent);
});
