const test = require("node:test");
const assert = require("node:assert/strict");
const { speechSample } = require("../scripts/speech-sample");

const url = "https://example.invalid/fixture.wav";
function timeout() {
  return new TypeError("fetch failed", {
    cause: { code: "UND_ERR_CONNECT_TIMEOUT" },
  });
}

test("a connection timeout and a gateway error retry only the same public sample", async () => {
  const calls = [],
    waits = [];
  const signal = new AbortController().signal;
  const bytes = Buffer.from([82, 73, 70, 70]);
  let cancelled = false;
  const result = await speechSample(url, {
    signal,
    get: async (s, options) => {
      assert.equal(s, url);
      assert.deepEqual(options, { signal, redirect: "error" });
      calls.push(s);
      if (calls.length === 1) throw timeout();
      if (calls.length === 2)
        return {
          ok: false,
          status: 503,
          body: {
            cancel() {
              cancelled = true;
            },
          },
        };
      return new Response(bytes);
    },
    wait: async (ms, _, opts) => {
      assert.equal(opts.signal, signal);
      waits.push(ms);
    },
  });
  assert.equal(cancelled, true);
  assert.deepEqual(result, bytes);
  assert.equal(calls.length, 3);
  assert.deepEqual(waits, [1000, 2000]);
});

test("speech samples have a finite retry budget and reject permanent errors immediately", async () => {
  for (const [get, pattern, count] of [
    [
      async () => {
        throw timeout();
      },
      /fetch failed/,
      3,
    ],
    [async () => new Response(null, { status: 504 }), /504/, 3],
    [async () => new Response(null, { status: 403 }), /403/, 1],
    [async () => new Response(null, { status: 302 }), /302/, 1],
    [
      async () => {
        throw Error("certificate error");
      },
      /certificate error/,
      1,
    ],
  ]) {
    let calls = 0;
    await assert.rejects(
      speechSample(url, {
        get: () => {
          calls++;
          return get();
        },
        wait: async () => {},
      }),
      pattern,
    );
    assert.equal(calls, count);
  }
});

test("cancellation prevents further requests even during a sample download retry", async () => {
  const controller = new AbortController();
  let calls = 0;
  const opts = {
    signal: controller.signal,
    get: async () => {
      calls++;
      throw timeout();
    },
    wait: async () => {
      controller.abort();
    },
  };
  await assert.rejects(speechSample(url, opts), { name: "AbortError" });
  await assert.rejects(speechSample(url, opts), { name: "AbortError" });
  assert.equal(calls, 1);
});
