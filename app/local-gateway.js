const LocalVision = require("./local-vision");
const { isLoopback } = require("./gateway-url");
const { endpoint } = require("./local-services");

// Keep transcription, guard ownership, history and cancellation on the
// original client. This planner only receives the final text for one turn.
async function localTurn(client, options, text, turn) {
  const planner = new LocalVision(
    null,
    {
      ...options,
      frame: (...args) => client.frame(...args),
      act: (...args) => client.act(...args),
    },
    client.request,
  );
  planner.fail = (message) => client.fail(message);
  planner.history = client.history;
  await planner.ask(text, null, { controller: turn });
  if (!turn.signal.aborted && !client.closed) client.history = planner.history;
  return true;
}

function attachLocal(client, options, root) {
  const url = new URL(root);
  if (client.key || !isLoopback(url.hostname)) return;
  // Old profiles may still store Ollama as an OpenAI-compatible server.
  // Only the same local root as in the picker can use /api/chat. LocalVision
  // validates /api/show before capture and rechecks before every generation.
  if (
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(url.hostname) &&
    ["/", "/v1"].includes(url.pathname)
  ) {
    let origin;
    try {
      origin = endpoint("ollama");
    } catch {
      /* Invalid port disables native routing. */
    }
    if (origin && origin === "http://127.0.0.1:" + url.port) {
      client.localPlan = (text, turn) =>
        localTurn(client, { ...options, provider: "ollama" }, text, turn);
      return;
    }
  }
  if (url.port === "1234" && url.pathname === "/v1")
    attachStudio(client, options, url);
}

// Only the native inventory can tell us whether this particular loaded
// instance supports tools. The OpenAI catalogue includes unloaded models.
function attachStudio(client, options, url) {
  const request = client.request;
  let mode;
  async function check(signal) {
    const response = await client
      .request(url.origin + "/api/v1/models", {
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
      })
      .catch(() => {
        throw Error("Check your local server and try again.");
      });
    signal.throwIfAborted();
    if (!mode && [404, 405, 501].includes(response.status)) return "gateway";
    const data = response.ok && (await response.json().catch(() => null));
    if (!Array.isArray(data?.models))
      throw Error("Check your local server and try again.");
    const entries = data.models.filter(
      (m) =>
        m?.type === "llm" &&
        Array.isArray(m.loaded_instances) &&
        m.loaded_instances.some((i) => i?.id === client.model),
    );
    const [instance] = entries;
    if (
      entries.length !== 1 ||
      instance.capabilities?.vision === false ||
      instance.remote_host ||
      instance.remote_model ||
      instance.cloud
    )
      throw Error(
        "Load the selected vision model in LM Studio, then try again.",
      );
    const next =
      instance.capabilities?.vision === true &&
      instance.capabilities.trained_for_tool_use === false
        ? "schema"
        : "tools";
    if (mode && mode !== next)
      throw Error(
        "The Studio model changed. Refresh your connection in Settings.",
      );
    signal.throwIfAborted();
    mode = next;
    return mode;
  }

  // Recheck immediately before a POST as the instance may have expired
  // while obtaining a frame. Never send a key, redirect or switch models.
  client.request = async (target, init) => {
    if (target === client.endpoint && mode) await check(init.signal);
    return request(target, init);
  };
  client.localPlan = async (text, turn) => {
    const selected = await check(turn.signal);
    if (turn.signal.aborted) return true;
    if (selected !== "schema") return false;
    return localTurn(
      client,
      { ...options, provider: "lmstudio", server: () => url.origin },
      text,
      turn,
    );
  };
}

module.exports = { attachLocal };
