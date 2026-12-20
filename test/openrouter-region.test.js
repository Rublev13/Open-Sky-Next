const test = require("node:test");
const assert = require("node:assert/strict");
const { OpenRouter, OpenRouterText, catalog } = require("../app/openrouter");
const { checkKey } = require("../app/connections");
const { router } = require("../app/gemini-wire");

function region(t, value) {
  const before = process.env.OPENSKY_OPENROUTER_REGION;
  process.env.OPENSKY_OPENROUTER_REGION = value;
  t.after(() => {
    if (before === undefined) delete process.env.OPENSKY_OPENROUTER_REGION;
    else process.env.OPENSKY_OPENROUTER_REGION = before;
  });
}
test("a region-pinned OpenRouter never sends keys, catalog or model requests to the global host", async (t) => {
  region(t, "EU");
  const calls = [];
  const request = async (url, init) => {
    assert.equal(init.redirect, "error");
    calls.push(url);
    return Response.json({
      data: [],
      choices: [{ message: { content: "Ready." }, finish_reason: "stop" }],
    });
  };
  await checkKey("openrouter", "openai/gpt-6.1-terra", "sample", request);
  await catalog(request);
  for (const Client of [OpenRouterText, OpenRouter]) {
    let reply;
    const client = new Client(
      "sample",
      {
        model: "openai/gpt-6.1-terra",
        preferences: "",
        arm() {},
        status() {},
        cancel() {},
        frame: async () => "data:image/jpeg;base64,AA==",
        act: assert.fail,
        error: assert.fail,
        done: (a) => {
          reply = a;
        },
      },
      request,
    );
    await client.ask("Describe this screen.");
    assert.equal(reply, "Ready.");
  }
  assert.deepEqual(
    calls,
    ["key", "models", "chat/completions", "chat/completions"].map(
      (x) => "https://eu.openrouter.ai/api/v1/" + x,
    ),
  );
  assert.throws(
    () => router("sample", "google/gemini-3.8-live", ""),
    /OpenRouter EU/,
  );
  await assert.rejects(
    checkKey("routerlive", "model", "sample", assert.fail),
    /OpenRouter EU/,
  );
});
test("an invalid region cannot create a custom key destination and never falls back to global", async (t) => {
  region(t, "https://other.invalid");
  await assert.rejects(catalog(assert.fail), /OPENSKY_OPENROUTER_REGION/);
  await assert.rejects(
    checkKey("openrouter", "model", "sample", assert.fail),
    /OPENSKY_OPENROUTER_REGION/,
  );
  assert.throws(
    () => router("sample", "model", ""),
    /OPENSKY_OPENROUTER_REGION/,
  );
});
