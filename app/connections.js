const { serviceName } = require("./ai");
const { routerRoot } = require("./openrouter-region");
const { wholeMessage } = require("./chat-stream");
const {
  localModel,
  endpoint,
  verifyOllama,
  discover,
} = require("./local-services");
const {
  normalizeBaseUrl,
  chatCompletionsPath,
  isLoopback,
} = require("./gateway-url");

// Prove that a key works before replacing the connection someone already has.
// These reads cost nothing and carry no voice, screen or request.
const anthropicRoot = "https://api.anthropic.com/v1";
const checks = {
  anthropic: (model) => [anthropicRoot + "/models/" + model, "x-api-key"],
  openai: (model) => ["https://api.openai.com/v1/models/" + model],
  gemini: (model) => [
    "https://generativelanguage.googleapis.com/v1beta/models/" + model,
    "x-goog-api-key",
  ],
  openrouter: () => [routerRoot() + "/key"],
  routerlive: () => [routerRoot(true) + "/key"],
  vercel: () => ["https://ai-gateway.vercel.sh/v1/credits"],
  deepseek: () => ["https://api.deepseek.com/models"],
};
checks.api = checks.openai;
checks.google = checks.gemini;

class Refused extends Error {
  constructor(text, values) {
    super(text.replace(/\{(\w+)\}/g, (match, name) => values?.[name] ?? match));
    Object.assign(this, { text, values });
  }
}
class Unusable extends Error {}
async function checkKey(id, model, key, request = fetch) {
  const response = await checkAccess(id, model, key, request);
  response.body?.cancel().catch(() => {});
}
async function checkAccess(id, model, key, request) {
  const service = serviceName(id);
  const values = { service };
  // TrustedRouter lists its models to anyone, so only a real request can tell.
  const [url, header] =
    id === "anthropic" && model === null
      ? [anthropicRoot + "/models", "x-api-key"]
      : checks[id]?.(encodeURIComponent(model)) || [
          "https://api.trustedrouter.com/v1/chat/completions",
        ];
  const init = checks[id]
    ? {}
    : {
        method: "POST",
        body: JSON.stringify({
          model,
          max_tokens: 1,
          messages: [{ role: "user", content: "Hi" }],
        }),
      };
  const response = await request(url, {
    ...init,
    headers: {
      ...(header ? { [header]: key } : { Authorization: "Bearer " + key }),
      ...(id === "anthropic" ? { "anthropic-version": "2023-06-01" } : {}),
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  }).catch(() => {
    throw new Refused(
      "Couldn’t reach {service}. Check your internet connection, then try again.",
      values,
    );
  });
  const { status } = response;
  if (status >= 200 && status < 300) return response;
  response.body?.cancel().catch(() => {});
  if (status === 401 || status === 403 || (header && status === 400))
    throw new Refused(
      "{service} didn’t accept this key. Copy the whole key and try again.",
      values,
    );
  if (status === 404)
    throw new Refused(
      "This key can’t use that model. Choose another one.",
      values,
    );
  if (status === 402 || status === 429)
    throw new Refused(
      "{service} accepted the key, but the account is out of credit or over its limit.",
      values,
    );
  if (status >= 500)
    throw new Refused("{service} isn’t answering. Try again soon.", values);
  throw new Refused(
    "{service} didn’t accept the request. Check your access or try again.",
    values,
  );
}

// 512 × 256, one bit per pixel. A 64 × 32 image could be smaller than
// the vision encoder's patch grid and make a working model miss one half.
const testPicture =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAgAAAAEAAQMAAAD/XlwkAAAABlBMVEX/AAAAAP9sof2OAAAAVUlEQVR42u3MMQEAAAwCIPuX3iJ4+EIAkuKKCAQCgUAgEAgEAoFAIBAIBAKBQCAQCAQCgUAgEAgEAoFAIBAIBAKBQCAQCAQCgUAgEAgEAoFAIBBswQPZsuHSiBhGhgAAAABJRU5ErkJggg==";
const likelySighted = (id) =>
  /vl|vision|llava|gemma|pixtral|mini-?cpm|gpt-|claude|gemini|moondream|internvl|glm.*v|llama-?4|qwen3\.5|omni/i.test(
    id,
  );
const unlikely = (id) =>
  /embed|whisper|tts|rerank|moderation|dall-e|speech|guard/i.test(id);

const modelId = /^[^\p{Cc}]{1,256}$/u;

async function serverRequest(root, path, key, request, data, ms = 8000) {
  const response = await request(root + path, {
    ...(data ? { method: "POST", body: JSON.stringify(data) } : {}),
    headers: {
      ...(key ? { Authorization: "Bearer " + key } : {}),
      ...(data ? { "Content-Type": "application/json" } : {}),
    },
    redirect: "error",
    signal: AbortSignal.timeout(ms),
  });
  if (response.status === 401 || response.status === 403)
    throw new Refused(
      "This server needs a key, or didn’t accept the one you entered.",
    );
  if (!response.ok)
    throw Object.assign(Error("The server returned " + response.status), {
      status: response.status,
    });
  return response.json().catch(() => {
    throw new Unusable();
  });
}
async function look(root, model, key, request) {
  const prompt =
    "This picture has two colors side by side. Name the color on the left, then the color on the right. Answer with two words.";
  if (!key && root === ollamaOrigin() + "/v1") {
    let info;
    try {
      info = await verifyOllama(model, request);
    } catch {
      throw new Unusable();
    }
    const reply = await serverRequest(
      ollamaOrigin(),
      "/api/chat",
      "",
      request,
      {
        model,
        stream: false,
        think: false,
        options: {
          temperature: 0,
          num_predict: info.capabilities.includes("thinking") ? 2048 : 300,
        },
        messages: [
          {
            role: "user",
            content: prompt,
            images: [testPicture.split(",")[1]],
          },
        ],
      },
      120000,
    );
    if (
      reply?.done !== true ||
      (reply.done_reason !== undefined && reply.done_reason !== "stop") ||
      typeof reply.message?.content !== "string" ||
      !reply.message.content.trim() ||
      reply.message.tool_calls?.length
    )
      throw new Unusable();
    return /red\b[\s\S]*\bblue/i.test(reply.message.content);
  }
  const ask = (limit) =>
    serverRequest(
      root,
      chatCompletionsPath(root),
      key,
      request,
      {
        model,
        ...limit,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: prompt,
              },
              { type: "image_url", image_url: { url: testPicture } },
            ],
          },
        ],
      },
      60000,
    );
  // Newer OpenAI and Azure models refuse this way of limiting a reply.
  let limited = true;
  let reply = await ask({ max_tokens: 300 }).catch((error) => {
    if (error.status !== 400) throw error;
    limited = false;
    return ask();
  });
  // A model that thinks before it answers may need more room than that.
  if (limited && reply?.choices?.[0]?.finish_reason === "length")
    reply = await ask({ max_tokens: 4000 });
  const text = answer(reply);
  return /red\b[\s\S]*\bblue/i.test(text);
}
// The same rules as for a real request. Anything else would fail later, after
// replacing a connection that worked.
function answer(reply) {
  let message;
  try {
    message = wholeMessage(reply);
  } catch {}
  const text = message?.content;
  if (typeof text !== "string" || !text.trim() || message.tool_calls?.length)
    throw new Unusable();
  return text;
}
async function sees(root, model, key, request) {
  try {
    return await look(root, model, key, request);
  } catch (error) {
    if (error instanceof Refused) throw error;
    return false;
  }
}
function ollamaOrigin() {
  try {
    return endpoint("ollama");
  } catch {
    return null;
  }
}
function localPaths() {
  const routes = { 1234: "/api/v1/models" };
  const origin = ollamaOrigin();
  if (origin) routes[new URL(origin).port] = "/api/ps";
  return routes;
}
// Metadata only, when the user opens the server form. Don't guess when
// multiple servers are running. Never send a saved key during discovery.
async function localServer(request = fetch) {
  const found = await Promise.all(
    Object.entries(localPaths()).map(async ([port, path]) => {
      const origin = "http://127.0.0.1:" + port;
      const data = await serverRequest(
        origin,
        path,
        "",
        request,
        null,
        1500,
      ).catch(() => null);
      return Array.isArray(data?.models) ? origin + "/v1" : null;
    }),
  );
  const available = found.filter(Boolean);
  return available.length === 1 ? available[0] : null;
}

async function runningModels(url, request) {
  const path = localPaths()[url.port];
  if (!path || !isLoopback(url.hostname) || url.pathname !== "/v1") return;
  const data = await serverRequest(
    url.origin,
    path,
    "",
    request,
    null,
    3000,
  ).catch((error) => {
    if (error instanceof Refused) throw error;
    if ([404, 405, 501].includes(error.status)) return;
    throw new Refused("No answer from this address.");
  });
  if (!Array.isArray(data?.models)) return;
  // LM Studio's OpenAI catalogue includes unloaded models. Probing those
  // can evict the user's current model or exhaust memory. Use instance IDs.
  if (path === "/api/v1/models")
    return data.models
      .filter(
        (m) =>
          m?.type === "llm" &&
          m.capabilities?.vision !== false &&
          Array.isArray(m.loaded_instances),
      )
      .flatMap((m) => m.loaded_instances.map((instance) => instance?.id));
  return data.models
    .filter((m) => localModel(m?.name) && !m.remote_host && !m.remote_model)
    .map((m) => m.name);
}
// /api/ps lists only loaded weights. If the last vision model timed out,
// offer installed local checkpoints after metadata checks. Don't wake up
// a large model or evict another one to populate the picker.
async function installedVision(request, known) {
  const { models } = await discover("ollama", request, false);
  const ids = [...new Set(models)].filter(
    (id) => !known.has(id) && !unlikely(id),
  );
  ids.sort((a, b) => Number(likelySighted(b)) - Number(likelySighted(a)));
  const found = [];
  const deadline = AbortSignal.timeout(6000);
  for (
    let i = 0;
    i < ids.length && found.length < 40 && !deadline.aborted;
    i += 4
  ) {
    const batch = ids.slice(i, i + 4);
    const valid = await Promise.allSettled(
      batch.map((id) => verifyOllama(id, request, deadline)),
    );
    for (let n = 0; n < batch.length; n++)
      if (valid[n].status === "fulfilled")
        found.push({ id: batch[n], sees: null, installed: true });
  }
  return found.slice(0, 40);
}
// The general server page is also used for pasted Claude API URLs. The
// official endpoint uses the same provider and key store as the API page.
// Verify only metadata. A subscription credential never goes to this API.
async function inspectAnthropic(key, request, name) {
  if (typeof key !== "string" || !/^sk-ant-api[^\s]+$/.test(key))
    throw new Refused("Use an Anthropic API key only with Anthropic.");
  const result = { root: anthropicRoot, open: false, connection: "anthropic" };
  const valid = (id) =>
    typeof id === "string" && /^claude-[a-zA-Z0-9._-]{1,153}$/.test(id);
  if (name) {
    if (typeof name !== "string" || !valid(name.trim()))
      throw new Refused("That model name can’t be used.");
    const id = name.trim();
    await checkKey("anthropic", id, key, request);
    return { ...result, models: [{ id, sees: null, named: true }] };
  }
  const response = await checkAccess("anthropic", null, key, request);
  const list = await response.json().catch(() => null);
  const seen = new Set(),
    models = [];
  if (Array.isArray(list?.data))
    for (const model of list.data) {
      if (
        !valid(model?.id) ||
        seen.has(model.id) ||
        model.capabilities?.image_input?.supported === false
      )
        continue;
      seen.add(model.id);
      models.push({ id: model.id, sees: null });
      if (models.length === 40) break;
    }
  if (!models.length)
    throw new Refused(
      "This server didn’t list any models. Load one, or type its name.",
    );
  return { ...result, models };
}
// Find out what a server has and which models can see. Sends only a tiny test
// picture, one model at a time, since loading one can fill the memory.
// Azure lists its base models, not the names people gave their own copies, so
// a typed name is tested by itself.
async function inspectServer(address, key, request = fetch, name = "") {
  const parsed = new URL(normalizeBaseUrl(address));
  if (
    parsed.origin === "https://api.anthropic.com" &&
    ["/", "/v1"].includes(parsed.pathname)
  )
    return inspectAnthropic(key, request, name);
  if (typeof key === "string" && key.trim().startsWith("sk-ant-"))
    throw new Refused("Use an Anthropic API key only with Anthropic.");
  // An explicit numeric IPv6 address, path, key or TLS endpoint can name a
  // different service. Only canonicalize a keyless local Ollama alias.
  if (
    !key &&
    parsed.hostname === "localhost" &&
    ["/", "/v1"].includes(parsed.pathname) &&
    parsed.protocol === "http:" &&
    "http://127.0.0.1:" + parsed.port === ollamaOrigin()
  )
    parsed.hostname = "127.0.0.1";
  const knownLocal =
    isLoopback(parsed.hostname) && Object.hasOwn(localPaths(), parsed.port);
  if (knownLocal && parsed.pathname === "/") parsed.pathname = "/v1";
  const root = parsed.href.replace(/\/$/, "");
  const native =
    !key && root === ollamaOrigin() + "/v1" ? { connection: "ollama" } : {};
  const open = root.startsWith("http:") && !isLoopback(new URL(root).hostname);
  if (name) {
    if (typeof name !== "string" || !modelId.test(name.trim()))
      throw new Refused("That model name can’t be used.");
    const id = name.trim();
    try {
      const passed = await look(root, id, key, request);
      return {
        root,
        open,
        models: [{ id, sees: passed || null, named: true }],
        ...native,
      };
    } catch (error) {
      if (error instanceof Refused) throw error;
      throw new Refused(
        error instanceof Unusable
          ? "“{name}” didn’t give a usable answer. Check the name, or try another model."
          : error.status
            ? "The server didn’t accept “{name}”. Check the name."
            : "No answer from this address.",
        { name: id },
      );
    }
  }
  const listPath = chatCompletionsPath(root).replace(
    "/chat/completions",
    "/models",
  );
  const active = !key ? await runningModels(parsed, request) : undefined;
  const list = active
    ? { data: active.map((id) => ({ id })) }
    : await serverRequest(root, listPath, key, request).catch((error) => {
        if (error instanceof Refused) throw error;
        if ([404, 405, 501].includes(error.status)) return {};
        throw new Refused("No answer from this address.");
      });
  const ids = [
    ...new Set(
      (Array.isArray(list?.data) ? list.data : [])
        .map((m) => m?.id)
        .filter((id) => typeof id === "string" && modelId.test(id))
        .filter((id) => !unlikely(id)),
    ),
  ];
  ids.sort((a, b) => Number(likelySighted(b)) - Number(likelySighted(a)));
  // A hosted catalogue can have hundreds. Test a few and leave the rest open.
  const test = ids.slice(0, 4);
  const models = [];
  for (const id of test)
    models.push({ id, sees: await sees(root, id, key, request) });
  for (const id of ids.slice(4, 200)) models.push({ id, sees: null });
  if (native.connection && !models.some((m) => m.sees === true))
    models.push(...(await installedVision(request, new Set(ids))));
  if (!models.length)
    throw new Refused(
      "This server didn’t list any models. Load one, or type its name.",
    );
  models.sort(
    (a, b) =>
      Number(b.sees ?? 0.5) - Number(a.sees ?? 0.5) || a.id.localeCompare(b.id),
  );
  return { root, models, open, ...native };
}
module.exports = { checkKey, inspectServer, localServer, Refused, testPicture };
